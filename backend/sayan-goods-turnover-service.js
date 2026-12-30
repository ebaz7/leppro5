import * as jalaali from 'jalaali-js';
import { getDb } from './db-manager.js';
import { querySayanDirect } from './sayan-parts-service.js';

/**
 * Sayan ERP Active Goods Turnover Service (مرور گردش کالاهای فعال انبارها)
 * - Strictly excludes Spare Parts warehouses (انبار ملزومات و قطعات: codes 14, 18, and any warehouse named قطعات/ملزومات)
 * - Defaults to Factory Warehouse (11 - انبار کارخانه) & Production Warehouse (12 - انبار تولید)
 * - Supports selecting any single warehouse or any combination of active non-parts warehouses
 */

export const EXCLUDED_PARTS_WAREHOUSE_CODES = new Set(['14', '18']);
export const DEFAULT_TURNOVER_WAREHOUSE_CODES = ['11', '12'];

// Shared canonical Sayan warehouse operation code sets (verified against STR_TBL_006 / Lepan Baft Sayan DB)
export const SAYAN_OPENING_OP_CODES = ['10', '81'];
export const SAYAN_CLOSING_OP_CODES = ['19', '82'];
export const SAYAN_NEUTRAL_OP_CODES = ['20'];
export const SAYAN_INFLOW_OP_CODES = ['24', '26', '27', '29', '40', '44', '46', '48', '83'];
export const SAYAN_OUTFLOW_OP_CODES = ['22', '23', '25', '28', '30', '31', '37', '42', '62', '68', '71', '74', '77', '80'];

const sqlCodeList = (codes) => codes.map((c) => `'${String(c).replace(/[^0-9]/g, '')}'`).join(', ');

/**
 * Shared T-SQL expressions for classifying Sayan STR_TBL_010 / STR_TBL_011 lines
 * consistently across Stage 4 preview, full ERP import, and live goods turnover.
 *
 * Key rules:
 * - Opening docs (10, 81, ابتدای دوره, اول دوره) -> +1 (OpeningQty & NetStockQty)
 * - Closing docs (19, 82, پایان دوره, اختتامیه) -> 0 in movement/net balance; tracked separately in ClosingQty (never double-counted)
 * - Neutral/draft/permit docs (20, مجوز خروج, درخواست, سفارش, پیش فاکتور, پیش نویس) -> 0
 * - STR_TBL_006.Field_010 convention: 1 = inflow (+1), -1 or 2 = outflow (-1)
 * - Falls back to verified opCodes and Persian titles when Field_010 is 0/NULL or STR_TBL_006 row is missing (use LEFT JOIN!)
 */
export const buildSayanWarehouseSqlClassification = ({
    opCodeCol = 't10.Field_009',
    dirCol = 's06.Field_010',
    titleCol = 's06.Field_004',
    qtyCol = 't11.Field_006',
    titleAlreadyNormalized = false,
    opCodeAlreadyTrimmed = false,
    dirAlreadyInt = false
} = {}) => {
    const opCodeExpr = opCodeAlreadyTrimmed ? opCodeCol : `RTRIM(LTRIM(CAST(${opCodeCol} AS NVARCHAR(16))))`;
    const dirExpr = dirAlreadyInt ? `ISNULL(${dirCol}, 0)` : `ISNULL(TRY_CAST(${dirCol} AS INT), 0)`;
    const titleExpr = titleAlreadyNormalized
        ? `ISNULL(${titleCol}, N'')`
        : `REPLACE(REPLACE(ISNULL(CAST(${titleCol} AS NVARCHAR(200)), N''), N'ي', N'ی'), N'ك', N'ک')`;
    const qtyExpr = `ISNULL(TRY_CAST(${qtyCol} AS FLOAT), 0)`;

    const isOpeningSql = `(${opCodeExpr} IN (${sqlCodeList(SAYAN_OPENING_OP_CODES)}) OR ${titleExpr} LIKE N'%ابتدای دوره%' OR ${titleExpr} LIKE N'%اول دوره%')`;
    const isClosingSql = `(${opCodeExpr} IN (${sqlCodeList(SAYAN_CLOSING_OP_CODES)}) OR ${titleExpr} LIKE N'%پایان دوره%' OR ${titleExpr} LIKE N'%اختتامیه%')`;
    const isNeutralSql = `(${opCodeExpr} IN (${sqlCodeList(SAYAN_NEUTRAL_OP_CODES)}) OR ${titleExpr} LIKE N'%مجوز خروج%' OR ${titleExpr} LIKE N'%درخواست%' OR (${titleExpr} LIKE N'%سفارش%' AND ${titleExpr} NOT LIKE N'%سفارشی%') OR ${titleExpr} LIKE N'%پیش فاکتور%' OR ${titleExpr} LIKE N'%پیش نویس%')`;

    const effectiveDirSql = `(CASE
        WHEN ${isOpeningSql} THEN 1
        WHEN ${isClosingSql} THEN 0
        WHEN ${isNeutralSql} THEN 0
        WHEN ${dirExpr} = 1 THEN 1
        WHEN ${dirExpr} IN (-1, 2) THEN -1
        WHEN ${opCodeExpr} IN (${sqlCodeList(SAYAN_INFLOW_OP_CODES)}) THEN 1
        WHEN ${opCodeExpr} IN (${sqlCodeList(SAYAN_OUTFLOW_OP_CODES)}) THEN -1
        WHEN ${titleExpr} LIKE N'%رسید%' OR ${titleExpr} LIKE N'%ورود%' OR ${titleExpr} LIKE N'%اضافات%' OR ${titleExpr} LIKE N'%مرجوعی فروش%' OR ${titleExpr} LIKE N'%کنسلی%' THEN 1
        WHEN ${titleExpr} LIKE N'%حواله%' OR ${titleExpr} LIKE N'%خروج%' OR ${titleExpr} LIKE N'%مصرف%' OR ${titleExpr} LIKE N'%تحویل کالا به تولید%' OR ${titleExpr} LIKE N'%برگشت از خرید%' OR ${titleExpr} LIKE N'%برگشت کالا از تولید%' THEN -1
        ELSE 0
    END)`;

    return {
        opCodeExpr,
        dirExpr,
        titleExpr,
        qtyExpr,
        isOpeningSql,
        isClosingSql,
        isNeutralSql,
        effectiveDirSql
    };
};

/**
 * Builds compact T-SQL CTEs (OpDict + OpFlags) that classify each distinct Sayan
 * warehouse operation code ONCE (~30-50 rows) instead of pasting 3KB+ of nested
 * REPLACE/LIKE/CASE expressions inline across 100k+ STR_TBL_011 rows.
 * Also deduplicates STR_TBL_006 by OpCode so duplicate rows never double-count.
 */
export const buildSayanOpFlagsCte = (fyCode) => {
    const safeFy = Math.max(1, parseInt(String(fyCode ?? 1), 10) || 1);
    const {
        isOpeningSql,
        isClosingSql,
        isNeutralSql,
        effectiveDirSql
    } = buildSayanWarehouseSqlClassification({
        opCodeCol: 'c.OpCode',
        dirCol: 'd.RawDir',
        titleCol: 'd.OpTitle',
        qtyCol: '0',
        titleAlreadyNormalized: true,
        opCodeAlreadyTrimmed: true,
        dirAlreadyInt: true
    });

    return `OpDict AS (
        SELECT
            RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS OpCode,
            MAX(ISNULL(TRY_CAST(Field_010 AS INT), 0)) AS RawDir,
            MAX(REPLACE(REPLACE(ISNULL(CAST(Field_004 AS NVARCHAR(200)), N''), N'ي', N'ی'), N'ك', N'ک')) AS OpTitle
        FROM STR_TBL_006 WITH (NOLOCK)
        GROUP BY RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16))))
    ),
    OpFlags AS (
        SELECT
            c.OpCode,
            ISNULL(d.RawDir, 0) AS RawDir,
            CASE WHEN ${isOpeningSql} THEN 1 ELSE 0 END AS IsOpening,
            CASE WHEN ${isClosingSql} THEN 1 ELSE 0 END AS IsClosing,
            CASE WHEN ${isNeutralSql} THEN 1 ELSE 0 END AS IsNeutral,
            ${effectiveDirSql} AS EffectiveDir
        FROM (
            SELECT DISTINCT RTRIM(LTRIM(CAST(Field_009 AS NVARCHAR(16)))) AS OpCode
            FROM STR_TBL_010 WITH (NOLOCK)
            WHERE Field_004 = ${safeFy} AND Field_018 = 1
        ) c
        LEFT JOIN OpDict d ON d.OpCode = c.OpCode
    )`;
};

const MAJOR_CATEGORY_NAMES = {
    '01': 'مواد اولیه',
    '04': 'محصولات',
    '02': 'مواد کمکی و بسته‌بندی',
    '05': 'ضایعات',
    '06': 'عمرانی'
};

const STANDARD_GROUP_NAMES = {
    '0101': 'چیپس',
    '0102': 'POY',
    '0103': 'DTY / پلی‌استر',
    '0104': 'لاستیک',
    '0105': 'لاکرا',
    '0106': 'پلی‌استر اسپان',
    '0107': 'مستربچ',
    '0108': 'نایلون اولیه',
    '0201': 'کارتن',
    '0202': 'دوک و آداپتور',
    '0203': 'روغن',
    '0204': 'نایلون بسته‌بندی',
    '0205': 'پالت',
    '0206': 'شرینگ',
    '0207': 'تسمه بسته‌بندی',
    '0208': 'سرپالت',
    '0209': 'آب و ملزومات',
    '0401': 'اسپاندکس (کاور)',
    '0402': 'کش',
    '0403': 'اسپاندکس جوشی (ساپورت)',
    '0405': 'پلی‌استر شوایتر',
    '0407': 'نایلون تولیدی',
    '0408': 'نخ ملت',
    '0409': 'الیاف',
    '0410': 'FDY',
    '0501': 'ضایعات POY',
    '0502': 'ضایعات تولید'
};

const DEFAULT_FALLBACK_WAREHOUSES = [
    { code: '11', name: 'انبار کارخانه', isDefault: true },
    { code: '12', name: 'انبار تولید', isDefault: true },
    { code: '13', name: 'انبار ضایعات', isDefault: false },
    { code: '15', name: 'انبار تهران', isDefault: false },
    { code: '16', name: 'انبار تک', isDefault: false },
    { code: '17', name: 'انبار تلاش', isDefault: false }
];

const toEnDigits = (s) => String(s || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const normalizePersian = (s) => toEnDigits(String(s || ''))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/‌/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

export const isPackagingAuxiliaryItem = (itemCode = '', groupCode = '', majorTitleSql = '') => {
    const code = toEnDigits(String(itemCode || '')).trim();
    const grp = toEnDigits(String(groupCode || '')).trim();
    if (code.startsWith('02') || grp.startsWith('02')) return true;
    const normMajor = normalizePersian(majorTitleSql);
    if (normMajor.includes('بسته بندی') || normMajor.includes('مواد کمکی')) return true;
    return false;
};

const getSectionMeta = (majorCode, isPackaging, majorTitleSql = '') => {
    if (isPackaging) {
        return {
            sectionKey: 'packaging',
            sectionTitle: 'مواد کمکی و بسته‌بندی',
            sectionOrder: 4
        };
    }
    if (majorCode === '01') {
        return {
            sectionKey: 'raw',
            sectionTitle: MAJOR_CATEGORY_NAMES['01'],
            sectionOrder: 1
        };
    }
    if (majorCode === '04') {
        return {
            sectionKey: 'product',
            sectionTitle: MAJOR_CATEGORY_NAMES['04'],
            sectionOrder: 2
        };
    }
    const cleanSqlTitle = String(majorTitleSql || '').trim();
    return {
        sectionKey: 'other',
        sectionTitle: MAJOR_CATEGORY_NAMES[majorCode] || cleanSqlTitle || 'سایر گروه‌ها',
        sectionOrder: 3
    };
};

const inferDefaultUnit = (groupCode = '', isPackaging = false) => {
    if (groupCode === '0203' || groupCode === '0209') return 'لیتر';
    if (groupCode === '0204' || groupCode === '0206' || groupCode === '0207') return 'کیلوگرم';
    if (isPackaging) return 'عدد';
    return 'کیلوگرم';
};

export const isPartsWarehouse = (code, name = '') => {
    const c = toEnDigits(String(code || '')).trim();
    if (EXCLUDED_PARTS_WAREHOUSE_CODES.has(c)) return true;
    const normName = normalizePersian(name);
    if (normName.includes('قطعات') || normName.includes('ملزومات')) return true;
    return false;
};

const querySayanSql = async (db, sqlQuery, timeoutMs = 20000) => {
    const rows = await querySayanDirect(db, sqlQuery, timeoutMs);
    return Array.isArray(rows) ? rows : [];
};

export const parseInputDateToGregorian = (input) => {
    const raw = toEnDigits(String(input || '')).trim();
    if (!raw) return '';
    // Already YYYY-MM-DD (Gregorian)
    if (/^20\d{2}-\d{2}-\d{2}$/.test(raw)) return raw;
    // Shamsi YYYY/MM/DD or YYYY-MM-DD or YYYY.MM.DD
    const m = raw.match(/^(1[34]\d{2})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})$/);
    if (m) {
        const jy = parseInt(m[1], 10);
        const jm = parseInt(m[2], 10);
        const jd = parseInt(m[3], 10);
        if (jm >= 1 && jm <= 12 && jd >= 1 && jd <= 31) {
            const g = jalaali.toGregorian(jy, jm, jd);
            if (g && g.gy) {
                return `${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}`;
            }
        }
    }
    return '';
};

export const gregorianToShamsiStr = (isoOrDate) => {
    if (!isoOrDate) return '-';
    try {
        const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
        if (isNaN(d.getTime())) return '-';
        const tehranYmd = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });
        const [gy, gm, gd] = tehranYmd.split('-').map(Number);
        const j = jalaali.toJalaali(gy, gm, gd);
        return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
    } catch {
        return '-';
    }
};

export const getTodayTehranGregorian = () => {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tehran' });
};

export const getTodayTehranShamsi = () => {
    return gregorianToShamsiStr(new Date());
};

export const getFyCodeForGregorianDate = (gregDateStr) => {
    const d = String(gregDateStr || getTodayTehranGregorian());
    if (d <= '2025-03-20') return 2;
    if (d <= '2026-03-20') return 3;
    if (d <= '2027-03-20') return 4;
    if (d <= '2028-03-20') return 5;
    if (d <= '2029-03-20') return 6;
    const year = parseInt(d.substring(0, 4), 10) || 2026;
    return Math.max(2, year - 2022);
};

export const sanitizeWarehouseCodes = (input, { strict = false } = {}) => {
    let rawList = [];
    const hasExplicitInput = Array.isArray(input)
        ? input.some((x) => String(x ?? '').trim().length > 0)
        : (typeof input === 'string' && input.trim().length > 0);
    if (Array.isArray(input)) {
        rawList = input;
    } else if (typeof input === 'string' && input.trim()) {
        rawList = input.split(/[,،;\n\r\s]+/);
    }
    const cleaned = Array.from(
        new Set(
            rawList
                .map((x) => toEnDigits(String(x || '')).trim())
                .filter((x) => /^\d{1,6}$/.test(x) && !EXCLUDED_PARTS_WAREHOUSE_CODES.has(x))
        )
    );
    if (strict && hasExplicitInput && cleaned.length === 0) {
        throw new Error('انبار انتخاب‌شده معتبر نیست یا جزو انبارهای مستثنی‌شده قطعات (کد ۱۴ و ۱۸) است.');
    }
    return cleaned.length > 0 ? cleaned : [...DEFAULT_TURNOVER_WAREHOUSE_CODES];
};

/**
 * Fetch active Sayan ERP warehouses excluding Spare Parts warehouses (14, 18, قطعات/ملزومات)
 */
export const getSayanTurnoverWarehouses = async (dbArg = null) => {
    const db = dbArg || getDb();
    try {
        const sql = `
            SELECT
                RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS WarehouseCode,
                RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS WarehouseName,
                ISNULL(Field_006, 1) AS IsActive
            FROM STR_TBL_001 WITH (NOLOCK)
            WHERE (Field_006 = 1 OR Field_006 IS NULL)
            ORDER BY Field_003
        `;
        const rows = await querySayanSql(db, sql, 12000);
        const filtered = (rows || [])
            .map((r) => ({
                code: toEnDigits(String(r.WarehouseCode || '')).trim(),
                name: String(r.WarehouseName || '').trim()
            }))
            .filter((w) => /^\d{1,6}$/.test(w.code) && !isPartsWarehouse(w.code, w.name))
            .map((w) => ({
                code: w.code,
                name: w.name || `انبار ${w.code}`,
                isDefault: DEFAULT_TURNOVER_WAREHOUSE_CODES.includes(w.code)
            }));

        if (filtered.length > 0) {
            return { warehouses: filtered, source: 'sayan_live' };
        }
    } catch (err) {
        console.warn('[Sayan Goods Turnover] Fallback warehouses list used:', err?.message);
    }
    return { warehouses: DEFAULT_FALLBACK_WAREHOUSES, source: 'fallback' };
};

/**
 * Fetch Active Goods Turnover (مرور گردش کالاهای فعال) across selected non-parts Sayan warehouses
 */
export const fetchSayanActiveGoodsTurnover = async (dbArg = null, options = {}) => {
    const db = dbArg || getDb();
    const warehouseCodes = sanitizeWarehouseCodes(options.warehouses, { strict: options.strict === true });
    const normalizeWhCode = (val) => {
        const cleaned = toEnDigits(String(val ?? '')).trim();
        return /^\d+$/.test(cleaned) ? String(parseInt(cleaned, 10)) : cleaned;
    };
    const allowedWarehouseSet = new Set(warehouseCodes.map(normalizeWhCode));
    const excludePartsItems = options.excludePartsItems !== false;
    const onlyWithStock = options.onlyWithStock === true;
    const onlyNegative = options.onlyNegative === true;
    const searchNorm = normalizePersian(options.search || '');

    const todayGreg = getTodayTehranGregorian();
    const parsedTo = parseInputDateToGregorian(options.dateTo) || todayGreg;
    const parsedFrom = parseInputDateToGregorian(options.dateFrom) || '';

    let fyCode = parseInt(toEnDigits(String(options.fiscalYear || '')), 10);
    if (!Number.isInteger(fyCode) || fyCode < 1 || fyCode > 30) {
        fyCode = getFyCodeForGregorianDate(parsedTo);
    }

    // Strict SQL literal construction: warehouseCodes are verified /^\d{1,6}$/ and dates are /^\d{4}-\d{2}-\d{2}$/
    const inWarehousesSql = warehouseCodes.map((c) => `'${c}'`).join(', ');
    const safeDateToSql = `${parsedTo}T23:59:59.000`;
    const hasDateFrom = Boolean(parsedFrom && parsedFrom <= parsedTo);
    const safeDateFromSql = hasDateFrom ? `${parsedFrom}T00:00:00.000` : '';

    const qtyExpr = `ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)`;
    const opFlagsCte = buildSayanOpFlagsCte(fyCode);
    const isOpeningFlag = `ISNULL(op.IsOpening, 0) = 1`;
    const isClosingFlag = `ISNULL(op.IsClosing, 0) = 1`;
    const effectiveDirFlag = `ISNULL(op.EffectiveDir, 0)`;

    const inDateRangeSql = `t10.Field_008 <= '${safeDateToSql}'`;

    const openingExpr = hasDateFrom
        ? `SUM(CASE
            WHEN ${inDateRangeSql} AND (${isOpeningFlag} OR (t10.Field_008 < '${safeDateFromSql}' AND NOT (${isClosingFlag}))) THEN
                ${effectiveDirFlag} * ${qtyExpr}
            ELSE 0
        END)`
        : `SUM(CASE
            WHEN ${inDateRangeSql} AND ${isOpeningFlag} THEN ${qtyExpr}
            ELSE 0
        END)`;

    const inflowExpr = hasDateFrom
        ? `SUM(CASE
            WHEN ${inDateRangeSql}
                 AND t10.Field_008 >= '${safeDateFromSql}'
                 AND NOT (${isOpeningFlag})
                 AND NOT (${isClosingFlag})
                 AND ${effectiveDirFlag} = 1
            THEN ${qtyExpr}
            ELSE 0
        END)`
        : `SUM(CASE
            WHEN ${inDateRangeSql}
                 AND NOT (${isOpeningFlag})
                 AND NOT (${isClosingFlag})
                 AND ${effectiveDirFlag} = 1
            THEN ${qtyExpr}
            ELSE 0
        END)`;

    const outflowExpr = hasDateFrom
        ? `SUM(CASE
            WHEN ${inDateRangeSql}
                 AND t10.Field_008 >= '${safeDateFromSql}'
                 AND NOT (${isOpeningFlag})
                 AND NOT (${isClosingFlag})
                 AND ${effectiveDirFlag} = -1
            THEN ${qtyExpr}
            ELSE 0
        END)`
        : `SUM(CASE
            WHEN ${inDateRangeSql}
                 AND NOT (${isOpeningFlag})
                 AND NOT (${isClosingFlag})
                 AND ${effectiveDirFlag} = -1
            THEN ${qtyExpr}
            ELSE 0
        END)`;

    const closingExpr = `SUM(CASE
        WHEN ${isClosingFlag} THEN ${qtyExpr}
        ELSE 0
    END)`;

    const closingDocsCountExpr = `COUNT(DISTINCT CASE
        WHEN ${isClosingFlag} THEN t10.Field_005
        ELSE NULL
    END)`;

    const stockExpr = `SUM(CASE
        WHEN ${inDateRangeSql} THEN ${effectiveDirFlag} * ${qtyExpr}
        ELSE 0
    END)`;

    const partsItemFilterSql = excludePartsItems
        ? `AND RTRIM(LTRIM(t11.Field_005)) NOT LIKE '03%'`
        : '';

    const sql = `
        WITH ${opFlagsCte},
        TurnoverBase AS (
            SELECT
                RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
                RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
                ${openingExpr} AS OpeningQty,
                ${inflowExpr} AS InflowQty,
                ${outflowExpr} AS OutflowQty,
                ${closingExpr} AS ClosingQty,
                ${closingDocsCountExpr} AS ClosingDocsCount,
                ${stockExpr} AS StockQty,
                COUNT(DISTINCT t10.Field_005) AS DocsCount,
                MAX(t10.Field_008) AS LastMoveDate
            FROM STR_TBL_011 t11 WITH (NOLOCK)
            INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
                ON t11.Field_004 = t10.Field_005
                AND t11.Field_003 = t10.Field_004
                AND t11.Field_012 = t10.Field_018
            LEFT JOIN OpFlags op
                ON op.OpCode = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16))))
            WHERE t11.Field_003 = ${fyCode}
              AND t10.Field_004 = ${fyCode}
              AND t10.Field_018 = 1
              AND t11.Field_012 = 1
              AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) IN (${inWarehousesSql})
              AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) NOT IN ('14', '18')
              AND (${inDateRangeSql} OR ${isClosingFlag})
              ${partsItemFilterSql}
            GROUP BY
                RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))),
                RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
            HAVING
                ABS(${openingExpr}) > 0.0001
                OR ABS(${inflowExpr}) > 0.0001
                OR ABS(${outflowExpr}) > 0.0001
                OR ABS(${closingExpr}) > 0.0001
                OR ABS(${stockExpr}) > 0.0001
        )
        SELECT
            tb.WarehouseCode,
            COALESCE(NULLIF(RTRIM(LTRIM(w.Field_004)), ''), N'انبار ' + tb.WarehouseCode) AS WarehouseName,
            tb.ItemCode,
            COALESCE(
                NULLIF(RTRIM(LTRIM(s04.Field_003)), ''),
                NULLIF(RTRIM(LTRIM(t22.Field_004)), ''),
                NULLIF(RTRIM(LTRIM(g03.Field_008)), ''),
                tb.ItemCode
            ) AS ItemName,
            RTRIM(LTRIM(CAST(grp2.Field_008 AS NVARCHAR(200)))) AS MajorGroupTitleSql,
            RTRIM(LTRIM(CAST(grp4.Field_008 AS NVARCHAR(200)))) AS SubGroupTitleSql,
            RTRIM(LTRIM(CAST(u.Field_003 AS NVARCHAR(64)))) AS UnitName,
            tb.OpeningQty,
            tb.InflowQty,
            tb.OutflowQty,
            tb.ClosingQty,
            tb.ClosingDocsCount,
            tb.StockQty,
            tb.DocsCount,
            tb.LastMoveDate
        FROM TurnoverBase tb
        LEFT JOIN STR_TBL_001 w WITH (NOLOCK) ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = tb.WarehouseCode
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = tb.ItemCode
        LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = tb.ItemCode
        LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = tb.ItemCode
        LEFT JOIN GNR_TBL_003 grp2 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(grp2.Field_003 AS NVARCHAR(64)))) = LEFT(tb.ItemCode, 2)
        LEFT JOIN GNR_TBL_003 grp4 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(grp4.Field_003 AS NVARCHAR(64)))) = LEFT(tb.ItemCode, 4)
        OUTER APPLY (
            SELECT TOP 1 u0.Field_003
            FROM GNR_TBL_002 u0 WITH (NOLOCK)
            WHERE RTRIM(LTRIM(CAST(u0.Field_006 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(g03.Field_007 AS NVARCHAR(32))))
        ) u
        ORDER BY tb.WarehouseCode ASC, tb.StockQty DESC, tb.ItemCode ASC
    `;

    const rawRows = await querySayanSql(db, sql, 25000);
    const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

    let items = (rawRows || [])
        .filter((r) => {
            const normWh = normalizeWhCode(r.WarehouseCode);
            return allowedWarehouseSet.has(normWh) && !isPartsWarehouse(normWh, r.WarehouseName);
        })
        .map((r) => {
            const warehouseCode = normalizeWhCode(r.WarehouseCode);
            const warehouseName = String(r.WarehouseName || `انبار ${warehouseCode}`).trim();
            const itemCode = toEnDigits(String(r.ItemCode || '')).trim();
            const itemName = String(r.ItemName || itemCode || 'کالای بدون نام').trim();
            const majorCode = itemCode.substring(0, 2);
            const groupCode = itemCode.substring(0, 4);
            const majorTitleSql = String(r.MajorGroupTitleSql || '').trim();
            const subGroupTitleSql = String(r.SubGroupTitleSql || '').trim();
            const isPackaging = isPackagingAuxiliaryItem(itemCode, groupCode, majorTitleSql);
            const sectionMeta = getSectionMeta(majorCode, isPackaging, majorTitleSql);
            const groupName = STANDARD_GROUP_NAMES[groupCode]
                || subGroupTitleSql
                || (groupCode ? `گروه ${groupCode}` : 'سایر');
            const unitName = String(r.UnitName || '').trim() || inferDefaultUnit(groupCode, isPackaging);
            const openingQty = round3(r.OpeningQty);
            const inflowQty = round3(r.InflowQty);
            const outflowQty = round3(r.OutflowQty);
            const closingQty = round3(r.ClosingQty);
            const closingDocsCount = Number(r.ClosingDocsCount || 0);
            const hasClosingDoc = closingDocsCount > 0;
            const netChangeQty = round3(inflowQty - outflowQty);
            const stockQty = round3(r.StockQty);
            const closingVariance = hasClosingDoc ? round3(closingQty - stockQty) : 0;
            const docsCount = Number(r.DocsCount || 0);
            const lastMoveDate = r.LastMoveDate ? String(r.LastMoveDate) : '';
            const lastMoveShamsi = gregorianToShamsiStr(r.LastMoveDate);

            return {
                warehouseCode,
                warehouseName,
                itemCode,
                itemName,
                majorCode,
                majorCategoryName: sectionMeta.sectionTitle,
                sectionKey: sectionMeta.sectionKey,
                sectionOrder: sectionMeta.sectionOrder,
                isPackaging,
                groupCode: groupCode || 'other',
                groupName,
                unitName,
                openingQty,
                inflowQty,
                outflowQty,
                closingQty,
                closingDocsCount,
                hasClosingDoc,
                closingVariance,
                netChangeQty,
                stockQty,
                docsCount,
                lastMoveDate,
                lastMoveShamsi
            };
        });

    if (onlyWithStock) {
        items = items.filter((it) => Math.abs(it.stockQty) > 0.0001);
    }
    if (onlyNegative) {
        items = items.filter((it) => it.stockQty < -0.0001);
    }
    if (searchNorm) {
        items = items.filter((it) =>
            normalizePersian(it.itemName).includes(searchNorm) ||
            normalizePersian(it.itemCode).includes(searchNorm) ||
            normalizePersian(it.groupName).includes(searchNorm) ||
            normalizePersian(it.majorCategoryName).includes(searchNorm) ||
            normalizePersian(it.warehouseName).includes(searchNorm)
        );
    }

    // Deterministic grouped ordering: Main categories first (01, 04, other), Packaging (02) strictly at the end
    items.sort((a, b) => {
        if (a.sectionOrder !== b.sectionOrder) return a.sectionOrder - b.sectionOrder;
        const gCmp = a.groupCode.localeCompare(b.groupCode);
        if (gCmp !== 0) return gCmp;
        const sCmp = (Number(b.stockQty) || 0) - (Number(a.stockQty) || 0);
        if (Math.abs(sCmp) > 0.0001) return sCmp;
        const wCmp = a.warehouseCode.localeCompare(b.warehouseCode);
        if (wCmp !== 0) return wCmp;
        return a.itemCode.localeCompare(b.itemCode);
    });

    const computeUnitTotals = (list) => {
        const uMap = new Map();
        for (const i of list) {
            const unitName = String(i.unitName || 'کیلوگرم').trim() || 'کیلوگرم';
            if (!uMap.has(unitName)) {
                uMap.set(unitName, {
                    unitName,
                    itemsCount: 0,
                    totalOpening: 0,
                    totalInflow: 0,
                    totalInflowWithOpening: 0,
                    totalOutflow: 0,
                    totalClosing: 0,
                    totalStock: 0
                });
            }
            const u = uMap.get(unitName);
            u.itemsCount += 1;
            u.totalOpening = round3(u.totalOpening + i.openingQty);
            u.totalInflow = round3(u.totalInflow + i.inflowQty);
            u.totalInflowWithOpening = round3(u.totalOpening + u.totalInflow);
            u.totalOutflow = round3(u.totalOutflow + i.outflowQty);
            u.totalClosing = round3(u.totalClosing + (i.closingQty || 0));
            u.totalStock = round3(u.totalStock + i.stockQty);
        }
        return Array.from(uMap.values()).sort((a, b) => {
            const aKg = a.unitName === 'کیلوگرم';
            const bKg = b.unitName === 'کیلوگرم';
            if (aKg !== bKg) return aKg ? -1 : 1;
            return Math.abs(b.totalStock) - Math.abs(a.totalStock);
        });
    };

    const computeSummary = (list) => ({
        activeItemsCount: list.length,
        positiveItemsCount: list.filter((i) => i.stockQty > 0.0001).length,
        negativeItemsCount: list.filter((i) => i.stockQty < -0.0001).length,
        zeroItemsCount: list.filter((i) => Math.abs(i.stockQty) <= 0.0001).length,
        totalOpening: round3(list.reduce((s, i) => s + i.openingQty, 0)),
        totalInflow: round3(list.reduce((s, i) => s + i.inflowQty, 0)),
        totalOutflow: round3(list.reduce((s, i) => s + i.outflowQty, 0)),
        totalClosing: round3(list.reduce((s, i) => s + (i.closingQty || 0), 0)),
        closingItemsCount: list.filter((i) => i.hasClosingDoc).length,
        totalNetChange: round3(list.reduce((s, i) => s + i.netChangeQty, 0)),
        totalStock: round3(list.reduce((s, i) => s + i.stockQty, 0)),
        positiveStockSum: round3(list.filter((i) => i.stockQty > 0.0001).reduce((s, i) => s + i.stockQty, 0)),
        negativeStockSum: round3(list.filter((i) => i.stockQty < -0.0001).reduce((s, i) => s + i.stockQty, 0)),
        unitTotals: computeUnitTotals(list)
    });

    // Build per-warehouse rollups
    const whMap = new Map();
    const whItemsMap = new Map();
    items.forEach((it) => {
        if (!whItemsMap.has(it.warehouseCode)) whItemsMap.set(it.warehouseCode, []);
        whItemsMap.get(it.warehouseCode).push(it);
        if (!whMap.has(it.warehouseCode)) {
            whMap.set(it.warehouseCode, {
                warehouseCode: it.warehouseCode,
                warehouseName: it.warehouseName,
                activeItemsCount: 0,
                positiveItemsCount: 0,
                negativeItemsCount: 0,
                zeroItemsCount: 0,
                totalOpening: 0,
                totalInflow: 0,
                totalOutflow: 0,
                totalClosing: 0,
                closingItemsCount: 0,
                totalNetChange: 0,
                totalStock: 0,
                positiveStockSum: 0,
                negativeStockSum: 0,
                mainItemsCount: 0,
                mainTotalStock: 0,
                packagingItemsCount: 0,
                packagingTotalStock: 0,
                unitTotals: []
            });
        }
        const agg = whMap.get(it.warehouseCode);
        agg.activeItemsCount += 1;
        agg.totalOpening = round3(agg.totalOpening + it.openingQty);
        agg.totalInflow = round3(agg.totalInflow + it.inflowQty);
        agg.totalOutflow = round3(agg.totalOutflow + it.outflowQty);
        agg.totalClosing = round3(agg.totalClosing + (it.closingQty || 0));
        if (it.hasClosingDoc) agg.closingItemsCount += 1;
        agg.totalNetChange = round3(agg.totalNetChange + it.netChangeQty);
        agg.totalStock = round3(agg.totalStock + it.stockQty);
        if (it.isPackaging) {
            agg.packagingItemsCount += 1;
            agg.packagingTotalStock = round3(agg.packagingTotalStock + it.stockQty);
        } else {
            agg.mainItemsCount += 1;
            agg.mainTotalStock = round3(agg.mainTotalStock + it.stockQty);
        }
        if (it.stockQty > 0.0001) {
            agg.positiveItemsCount += 1;
            agg.positiveStockSum = round3(agg.positiveStockSum + it.stockQty);
        } else if (it.stockQty < -0.0001) {
            agg.negativeItemsCount += 1;
            agg.negativeStockSum = round3(agg.negativeStockSum + it.stockQty);
        } else {
            agg.zeroItemsCount += 1;
        }
    });

    for (const [code, agg] of whMap.entries()) {
        agg.unitTotals = computeUnitTotals(whItemsMap.get(code) || []);
    }

    const byWarehouse = Array.from(whMap.values()).sort((a, b) => a.warehouseCode.localeCompare(b.warehouseCode));

    // Build per-group buckets (ordered Main Groups first, Packaging Groups last)
    const grpMap = new Map();
    items.forEach((it) => {
        const key = `${it.sectionOrder}_${it.groupCode}`;
        if (!grpMap.has(key)) {
            grpMap.set(key, {
                groupCode: it.groupCode,
                groupName: it.groupName,
                majorCode: it.majorCode,
                majorCategoryName: it.majorCategoryName,
                sectionKey: it.sectionKey,
                sectionOrder: it.sectionOrder,
                isPackaging: it.isPackaging,
                unitCounts: {},
                items: []
            });
        }
        const bucket = grpMap.get(key);
        bucket.unitCounts[it.unitName] = (bucket.unitCounts[it.unitName] || 0) + 1;
        bucket.items.push(it);
    });

    const groups = Array.from(grpMap.values())
        .sort((a, b) => {
            if (a.sectionOrder !== b.sectionOrder) return a.sectionOrder - b.sectionOrder;
            return a.groupCode.localeCompare(b.groupCode);
        })
        .map((g) => {
            const unitEntries = Object.entries(g.unitCounts).sort((a, b) => b[1] - a[1]);
            const primaryUnit = unitEntries.length === 1
                ? unitEntries[0][0]
                : (unitEntries[0]?.[0] || 'کیلوگرم');
            const gSum = computeSummary(g.items);
            return {
                groupCode: g.groupCode,
                groupName: g.groupName,
                majorCode: g.majorCode,
                majorCategoryName: g.majorCategoryName,
                sectionKey: g.sectionKey,
                sectionOrder: g.sectionOrder,
                isPackaging: g.isPackaging,
                primaryUnit,
                hasMixedUnits: unitEntries.length > 1,
                ...gSum,
                items: g.items
            };
        });

    const mainItems = items.filter((i) => !i.isPackaging);
    const packagingItems = items.filter((i) => i.isPackaging);
    const mainGroups = groups.filter((g) => !g.isPackaging);
    const packagingGroups = groups.filter((g) => g.isPackaging);

    const summary = computeSummary(items);
    const mainSummary = computeSummary(mainItems);
    const packagingSummary = computeSummary(packagingItems);

    const { warehouses: availableWarehouses } = await getSayanTurnoverWarehouses(db);
    const selectedWarehouseDetails = warehouseCodes.map((code) => {
        const found = availableWarehouses.find((w) => w.code === code) || byWarehouse.find((w) => w.warehouseCode === code);
        return {
            code,
            name: found?.name || found?.warehouseName || `انبار ${code}`
        };
    });

    return {
        success: true,
        meta: {
            fiscalYear: fyCode,
            dateFromGreg: parsedFrom || null,
            dateToGreg: parsedTo,
            dateFromShamsi: parsedFrom ? gregorianToShamsiStr(`${parsedFrom}T12:00:00Z`) : 'ابتدای دوره مالی',
            dateToShamsi: gregorianToShamsiStr(`${parsedTo}T12:00:00Z`),
            generatedAtShamsi: new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' }),
            selectedWarehouses: selectedWarehouseDetails,
            excludedWarehouses: ['14 (انبار ملزومات و قطعات)', '18 (انبار ملزومات و قطعات جدید)']
        },
        summary,
        mainSummary,
        packagingSummary,
        byWarehouse,
        groups,
        mainGroups,
        packagingGroups,
        items
    };
};

const fmtFa = (val, maxDec = 1) => {
    const n = Number(val) || 0;
    return n.toLocaleString('fa-IR', { maximumFractionDigits: maxDec });
};

const fmtSignedWeight = (val, unit = 'کیلوگرم') => {
    const n = Number(val) || 0;
    const absStr = Math.abs(n).toLocaleString('fa-IR', { maximumFractionDigits: 1 });
    if (n > 0.0001) return `+${absStr} ${unit} (مثبت 🟢)`;
    if (n < -0.0001) return `-${absStr} ${unit} (منفی 🔴)`;
    return `۰ ${unit} (صفر ⚪)`;
};

/**
 * Build Telegram / Bale / WhatsApp caption for Sayan Active Goods Turnover Report
 */
export const buildSayanGoodsTurnoverCaption = (report) => {
    const {
        meta,
        summary,
        mainSummary,
        packagingSummary,
        byWarehouse = [],
        mainGroups = [],
        packagingGroups = [],
        items = []
    } = report;
    const mSum = mainSummary || summary;
    const pSum = packagingSummary || { activeItemsCount: 0 };
    const whTitle = (meta.selectedWarehouses || []).map((w) => `${w.name} (${w.code})`).join(' + ');

    let msg = `📦 *گزارش مرور گردش کالاهای فعال انبارها (سایان ERP)*\n`;
    msg += `🏭 *انبارهای انتخابی:* ${whTitle || '-'}\n`;
    msg += `🚫 *مستثنی شده:* انبار ملزومات و قطعات (کد ۱۴ و ۱۸)\n`;
    msg += `📅 *بازه گزارش:* ${meta.dateFromShamsi} تا ${meta.dateToShamsi} (سال مالی ${fmtFa(meta.fiscalYear, 0)})\n`;
    msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
    msg += `⚖️ *تراز وزنی مواد اولیه و محصولات (بدون بسته‌بندی):*\n`;
    msg += `🔹 *موجودی نهایی اصلی:* *${fmtSignedWeight(mSum.totalStock, 'کیلوگرم')}*\n`;
    msg += `🔄 *خالص گردش دوره:* *${fmtSignedWeight(mSum.totalNetChange, 'کیلوگرم')}*\n`;
    msg += `📥 وارده: *+${fmtFa(mSum.totalInflow)} ک‌گ* | 📤 صادره: *-${fmtFa(mSum.totalOutflow)} ک‌گ*\n`;
    msg += `📊 *تعداد اقلام اصلی:* *${fmtFa(mSum.activeItemsCount, 0)} قلم* (🟢 مثبت: ${fmtFa(mSum.positiveItemsCount, 0)} | 🔴 منفی: ${fmtFa(mSum.negativeItemsCount, 0)})\n`;

    if (byWarehouse.length > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `🏢 *خلاصه به تفکیک هر انبار:*\n`;
        byWarehouse.forEach((w) => {
            const whMainStock = w.mainTotalStock !== undefined ? w.mainTotalStock : w.totalStock;
            msg += `▪️ *${w.warehouseName} (${w.warehouseCode}):* اقلام ${fmtFa(w.activeItemsCount, 0)} | مانده اصلی: *${fmtSignedWeight(whMainStock, 'ک‌گ')}*\n`;
        });
    }

    if (mainGroups.length > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `🗂️ *دسته‌بندی گروه‌های مواد اولیه و محصولات:*\n`;
        mainGroups.forEach((g) => {
            msg += `▫️ *${g.groupName}* (${g.majorCategoryName} · ${fmtFa(g.activeItemsCount, 0)} قلم): مانده *${g.totalStock > 0 ? '+' : ''}${fmtFa(g.totalStock)} ${g.primaryUnit}*\n`;
        });
    }

    const negItems = items.filter((i) => i.stockQty < -0.0001).sort((a, b) => a.stockQty - b.stockQty);
    if (negItems.length > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `🚨 *اقلام دارای مانده منفی (نیازمند بررسی فوری):*\n`;
        negItems.slice(0, 6).forEach((it, idx) => {
            msg += `  ${fmtFa(idx + 1, 0)}. *${it.itemName}* [${it.warehouseName}]: *${fmtSignedWeight(it.stockQty, it.unitName || 'ک‌گ')}*\n`;
        });
        if (negItems.length > 6) {
            msg += `  ... و ${fmtFa(negItems.length - 6, 0)} قلم منفی دیگر در فایل PDF پیوست.\n`;
        }
    }

    if (packagingGroups.length > 0 || pSum.activeItemsCount > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `📦 *بخش جداگانه مواد کمکی و بسته‌بندی (کارتن، دوک و ... — ${fmtFa(pSum.activeItemsCount, 0)} قلم):*\n`;
        packagingGroups.forEach((g) => {
            msg += `▫️ *${g.groupName}* (${fmtFa(g.activeItemsCount, 0)} قلم): مانده *${g.totalStock > 0 ? '+' : ''}${fmtFa(g.totalStock)} ${g.primaryUnit}*\n`;
        });
    }

    msg += `\n📎 جدول کامل گروه‌بندی‌شده (مواد اولیه و محصولات، و بخش جداگانه مواد کمکی بسته‌بندی در انتها) در فایل PDF پیوست ارسال گردید.\n`;
    msg += `🤖 *سامانه جامع گزارشات انبار سایان ERP*`;
    return msg;
};

const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Build Official A4 Printable HTML for Sayan Active Goods Turnover PDF
 * Features clear per-group headers & subtotals and strictly separates Packaging/Auxiliary materials at the end.
 */
export const buildSayanGoodsTurnoverPdfHtml = (report) => {
    const {
        meta,
        summary,
        mainSummary,
        packagingSummary,
        byWarehouse = [],
        groups = [],
        items = []
    } = report;
    const mSum = mainSummary || summary;
    const pSum = packagingSummary || { activeItemsCount: 0, totalOpening: 0, totalInflow: 0, totalOutflow: 0, totalNetChange: 0, totalStock: 0 };
    const whTitle = (meta.selectedWarehouses || []).map((w) => `${w.name} (${w.code})`).join(' ، ');

    const resolvedGroups = Array.isArray(groups) && groups.length > 0
        ? groups
        : [];
    const mainGrps = resolvedGroups.filter((g) => !g.isPackaging);
    const pkgGrps = resolvedGroups.filter((g) => g.isPackaging);

    let globalRowIdx = 0;
    const buildGroupRowsHtml = (groupList, isPkgSection = false) => {
        if (!groupList || groupList.length === 0) return '';
        return groupList.map((grp) => {
            const grpNetClass = grp.totalNetChange < -0.0001 ? 'neg' : (grp.totalNetChange > 0.0001 ? 'pos' : 'zero');
            const grpStockClass = grp.totalStock < -0.0001 ? 'neg' : (grp.totalStock > 0.0001 ? 'pos' : 'zero');
            const headerRow = `
                <tr class="grp-hdr ${isPkgSection ? 'grp-hdr-pkg' : ''}">
                    <td colspan="4">
                        <span class="grp-cat">${escapeHtml(grp.majorCategoryName)}</span>
                        <span class="grp-title">${escapeHtml(grp.groupName)}</span>
                        <span class="grp-meta">(کد گروه: ${escapeHtml(grp.groupCode)} · ${fmtFa(grp.activeItemsCount, 0)} قلم · واحد غالب: ${escapeHtml(grp.primaryUnit)})</span>
                    </td>
                    <td class="num bold">${fmtFa(grp.totalOpening)}</td>
                    <td class="num bold pos">+${fmtFa(grp.totalInflow)}</td>
                    <td class="num bold neg">-${fmtFa(grp.totalOutflow)}</td>
                    <td class="num bold ${grpNetClass}">${grp.totalNetChange > 0 ? '+' : ''}${fmtFa(grp.totalNetChange)}</td>
                    <td class="num bold ${grpStockClass}">${grp.totalStock > 0 ? '+' : ''}${fmtFa(grp.totalStock)}</td>
                    <td colspan="2" class="c grp-sub">جمع گروه</td>
                </tr>
            `;

            const itemRows = (grp.items || []).map((it) => {
                globalRowIdx += 1;
                const stockClass = it.stockQty < -0.0001 ? 'neg' : (it.stockQty > 0.0001 ? 'pos' : 'zero');
                const netClass = it.netChangeQty < -0.0001 ? 'neg' : (it.netChangeQty > 0.0001 ? 'pos' : 'zero');
                return `
                    <tr>
                        <td class="c">${fmtFa(globalRowIdx, 0)}</td>
                        <td><span class="wh-badge">${escapeHtml(it.warehouseName)} (${escapeHtml(it.warehouseCode)})</span></td>
                        <td class="mono">${escapeHtml(it.itemCode)}</td>
                        <td class="name">${escapeHtml(it.itemName)} <span class="unit-tag">${escapeHtml(it.unitName || 'کیلوگرم')}</span></td>
                        <td class="num">${fmtFa(it.openingQty)}</td>
                        <td class="num pos">+${fmtFa(it.inflowQty)}</td>
                        <td class="num neg">-${fmtFa(it.outflowQty)}</td>
                        <td class="num ${netClass}">${it.netChangeQty > 0 ? '+' : ''}${fmtFa(it.netChangeQty)}</td>
                        <td class="num bold ${stockClass}">${it.stockQty > 0 ? '+' : ''}${fmtFa(it.stockQty)}</td>
                        <td class="c">${fmtFa(it.docsCount, 0)}</td>
                        <td class="c mono">${escapeHtml(it.lastMoveShamsi)}</td>
                    </tr>
                `;
            }).join('');

            return headerRow + itemRows;
        }).join('');
    };

    const mainRowsHtml = buildGroupRowsHtml(mainGrps, false);
    const pkgRowsHtml = buildGroupRowsHtml(pkgGrps, true);

    const whSummaryHtml = byWarehouse.map((w) => `
        <div class="wh-card">
            <div class="wh-card-title">${escapeHtml(w.warehouseName)} (کد ${escapeHtml(w.warehouseCode)})</div>
            <div class="wh-card-metrics">
                <span>اقلام فعال: <b>${fmtFa(w.activeItemsCount, 0)}</b></span>
                <span>مواد و محصولات: <b class="${(w.mainTotalStock ?? w.totalStock) < 0 ? 'neg' : 'pos'}">${(w.mainTotalStock ?? w.totalStock) > 0 ? '+' : ''}${fmtFa(w.mainTotalStock ?? w.totalStock)} ک‌گ</b></span>
                ${w.packagingItemsCount ? `<span>بسته‌بندی: <b>${fmtFa(w.packagingItemsCount, 0)} قلم</b></span>` : ''}
            </div>
        </div>
    `).join('');

    const tableColsHeader = `
        <thead>
            <tr>
                <th class="c" style="width:32px;">ردیف</th>
                <th style="width:120px;">انبار</th>
                <th style="width:82px;">کد کالا</th>
                <th>نام کالا و واحد</th>
                <th class="num" style="width:72px;">اول دوره</th>
                <th class="num" style="width:72px;">وارده (+)</th>
                <th class="num" style="width:72px;">صادره (-)</th>
                <th class="num" style="width:76px;">خالص گردش</th>
                <th class="num" style="width:82px;">مانده نهایی</th>
                <th class="c" style="width:44px;">اسناد</th>
                <th class="c" style="width:66px;">آخرین گردش</th>
            </tr>
        </thead>
    `;

    return `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head>
<meta charset="utf-8" />
<title>گزارش مرور گردش کالاهای فعال انبارها</title>
<style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: 'Vazirmatn', 'Tahoma', 'Segoe UI', sans-serif; direction: rtl; color: #0f172a; background: #fff; font-size: 10px; margin: 0; padding: 12px; }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end; }
    .header h1 { margin: 0; font-size: 15px; font-weight: 900; color: #0f172a; }
    .header .sub { font-size: 10px; color: #475569; margin-top: 3px; }
    .meta-right { text-align: left; font-size: 9.5px; color: #334155; }
    .kpi-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 10px; }
    .kpi { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 8px; text-align: center; }
    .kpi.kpi-pkg { background: #fffbeb; border-color: #fcd34d; }
    .kpi .lbl { font-size: 8.5px; color: #64748b; font-weight: 700; }
    .kpi.kpi-pkg .lbl { color: #92400e; }
    .kpi .val { font-size: 11.5px; font-weight: 900; margin-top: 3px; }
    .wh-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin-bottom: 10px; }
    .wh-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 10px; background: #f1f5f9; }
    .wh-card-title { font-weight: 900; font-size: 10.5px; margin-bottom: 4px; color: #1e293b; }
    .wh-card-metrics { display: flex; flex-wrap: wrap; gap: 10px; font-size: 9.5px; }
    .section-banner { margin-top: 14px; margin-bottom: 6px; padding: 6px 10px; border-radius: 7px; font-size: 11px; font-weight: 900; display: flex; justify-content: space-between; align-items: center; }
    .section-banner.main { background: #e0e7ff; color: #1e1b4b; border: 1px solid #a5b4fc; }
    .section-banner.pkg { background: #fef3c7; color: #78350f; border: 1px solid #f59e0b; page-break-before: auto; margin-top: 18px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; }
    th { background: #1e293b; color: #fff; padding: 6px 5px; font-size: 9.5px; border: 1px solid #334155; text-align: right; }
    .pkg-table th { background: #78350f; border-color: #92400e; }
    td { padding: 4px 5px; border: 1px solid #e2e8f0; font-size: 9.5px; }
    tr:nth-child(even) td { background: #f8fafc; }
    tr.grp-hdr td { background: #eef2ff !important; border-top: 1.5px solid #818cf8; border-bottom: 1px solid #c7d2fe; padding: 5px 6px; }
    tr.grp-hdr-pkg td { background: #fffbeb !important; border-top: 1.5px solid #f59e0b; border-bottom: 1px solid #fde68a; }
    .grp-cat { font-size: 8.5px; font-weight: 800; color: #4338ca; margin-left: 6px; }
    .grp-hdr-pkg .grp-cat { color: #b45309; }
    .grp-title { font-size: 10.5px; font-weight: 900; color: #0f172a; }
    .grp-meta { font-size: 8.5px; color: #475569; margin-right: 6px; font-weight: 600; }
    .grp-sub { font-size: 8.5px; color: #475569; font-weight: 800; }
    .unit-tag { font-size: 8px; color: #64748b; font-weight: 600; margin-right: 4px; }
    .c { text-align: center; }
    .num { text-align: left; direction: ltr; font-variant-numeric: tabular-nums; }
    .mono { font-family: monospace; font-size: 9px; }
    .name { font-weight: 700; }
    .bold { font-weight: 900; }
    .pos { color: #15803d; }
    .neg { color: #dc2626; }
    .zero { color: #64748b; }
    .wh-badge { display: inline-block; background: #e0e7ff; color: #3730a3; padding: 1px 5px; border-radius: 4px; font-size: 8.5px; font-weight: 700; }
    .footer { margin-top: 10px; font-size: 9px; color: #64748b; display: flex; justify-content: space-between; border-top: 1px solid #e2e8f0; padding-top: 6px; }
</style>
</head>
<body>
    <div class="header">
        <div>
            <h1>گزارش مرور گردش کالاهای فعال انبارها به تفکیک گروه‌ها (سایان ERP)</h1>
            <div class="sub">انبارهای مشمول گزارش: <b>${escapeHtml(whTitle)}</b> | بدون انبار ملزومات و قطعات (کد ۱۴ و ۱۸) · بخش بسته‌بندی در انتها تفکیک شده است</div>
        </div>
        <div class="meta-right">
            <div>بازه گزارش: <b>${escapeHtml(meta.dateFromShamsi)}</b> تا <b>${escapeHtml(meta.dateToShamsi)}</b></div>
            <div>سال مالی سایان: <b>${fmtFa(meta.fiscalYear, 0)}</b> | زمان تهیه: ${escapeHtml(meta.generatedAtShamsi)}</div>
        </div>
    </div>

    <div class="kpi-grid">
        <div class="kpi">
            <div class="lbl">اقلام اصلی (مواد و محصول)</div>
            <div class="val">${fmtFa(mSum.activeItemsCount, 0)} قلم</div>
        </div>
        <div class="kpi">
            <div class="lbl">وارده مواد و محصول</div>
            <div class="val pos">+${fmtFa(mSum.totalInflow)} ک‌گ</div>
        </div>
        <div class="kpi">
            <div class="lbl">صادره مواد و محصول</div>
            <div class="val neg">-${fmtFa(mSum.totalOutflow)} ک‌گ</div>
        </div>
        <div class="kpi">
            <div class="lbl">خالص گردش وزنی اصلی</div>
            <div class="val ${mSum.totalNetChange < 0 ? 'neg' : 'pos'}">${mSum.totalNetChange > 0 ? '+' : ''}${fmtFa(mSum.totalNetChange)} ک‌گ</div>
        </div>
        <div class="kpi">
            <div class="lbl">مانده نهایی مواد و محصول</div>
            <div class="val ${mSum.totalStock < 0 ? 'neg' : 'pos'}">${mSum.totalStock > 0 ? '+' : ''}${fmtFa(mSum.totalStock)} ک‌گ</div>
        </div>
        <div class="kpi kpi-pkg">
            <div class="lbl">مواد کمکی بسته‌بندی (کارتن، دوک...)</div>
            <div class="val">${fmtFa(pSum.activeItemsCount, 0)} قلم</div>
        </div>
    </div>

    ${whSummaryHtml ? `<div class="wh-grid">${whSummaryHtml}</div>` : ''}

    ${mainGrps.length > 0 ? `
        <div class="section-banner main">
            <span>بخش اول: مواد اولیه و محصولات تولیدی (تفکیک بر اساس دسته‌بندی گروه‌ها)</span>
            <span>${fmtFa(mainGrps.length, 0)} گروه · ${fmtFa(mSum.activeItemsCount, 0)} قلم</span>
        </div>
        <table>
            ${tableColsHeader}
            <tbody>
                ${mainRowsHtml}
            </tbody>
        </table>
    ` : ''}

    ${pkgGrps.length > 0 ? `
        <div class="section-banner pkg">
            <span>بخش انتهایی: انبار مواد کمکی و بسته‌بندی (کارتن، دوک، آداپتور و سایر ملزومات بسته‌بندی)</span>
            <span>${fmtFa(pkgGrps.length, 0)} گروه · ${fmtFa(pSum.activeItemsCount, 0)} قلم</span>
        </div>
        <table class="pkg-table">
            ${tableColsHeader}
            <tbody>
                ${pkgRowsHtml}
            </tbody>
        </table>
    ` : ''}

    ${(!mainGrps.length && !pkgGrps.length) ? '<div style="padding:20px;text-align:center;color:#64748b;border:1px dashed #cbd5e1;border-radius:8px;margin-top:12px;">هیچ کالای فعالی با فیلتر انتخابی یافت نشد.</div>' : ''}

    <div class="footer">
        <span>اقلام مثبت مواد/محصول: ${fmtFa(mSum.positiveItemsCount, 0)} قلم (+${fmtFa(mSum.positiveStockSum)} ک‌گ) | اقلام منفی: ${fmtFa(mSum.negativeItemsCount, 0)} قلم (${fmtFa(mSum.negativeStockSum)} ک‌گ)</span>
        <span>جمع کل ردیف‌های گزارش: ${fmtFa(items.length, 0)} قلم</span>
    </div>
</body>
</html>`;
};
