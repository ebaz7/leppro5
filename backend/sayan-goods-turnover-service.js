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

const STANDARD_GROUP_NAMES = {
    '0101': 'چیپس',
    '0102': 'POY',
    '0103': 'DTY / پلی‌استر',
    '0104': 'لاستیک',
    '0105': 'لاکرا',
    '0106': 'پلی‌استر اسپان',
    '0107': 'مستربچ',
    '0108': 'نایلون اولیه',
    '0401': 'اسپاندکس (کاور)',
    '0402': 'کش',
    '0403': 'اسپاندکس جوشی (ساپورت)',
    '0405': 'پلی‌استر شوایتر',
    '0407': 'نایلون تولیدی',
    '0408': 'نخ ملت',
    '0409': 'الیاف',
    '0410': 'FDY'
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

export const sanitizeWarehouseCodes = (input) => {
    let rawList = [];
    if (Array.isArray(input)) {
        rawList = input;
    } else if (typeof input === 'string' && input.trim()) {
        rawList = input.split(/[,،;\s]+/);
    }
    const cleaned = Array.from(
        new Set(
            rawList
                .map((x) => toEnDigits(String(x || '')).trim())
                .filter((x) => /^\d{1,6}$/.test(x) && !EXCLUDED_PARTS_WAREHOUSE_CODES.has(x))
        )
    );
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
    const warehouseCodes = sanitizeWarehouseCodes(options.warehouses);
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

    const openingExpr = hasDateFrom
        ? `SUM(CASE
            WHEN t10.Field_008 < '${safeDateFromSql}' OR RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN
                CASE
                    WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0)
                    WHEN s06.Field_010 = 1 THEN ISNULL(t11.Field_006, 0)
                    WHEN s06.Field_010 = -1 THEN -ISNULL(t11.Field_006, 0)
                    ELSE 0
                END
            ELSE 0
        END)`
        : `SUM(CASE
            WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0)
            ELSE 0
        END)`;

    const inflowExpr = hasDateFrom
        ? `SUM(CASE
            WHEN t10.Field_008 >= '${safeDateFromSql}'
                 AND RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81')
                 AND s06.Field_010 = 1
            THEN ISNULL(t11.Field_006, 0)
            ELSE 0
        END)`
        : `SUM(CASE
            WHEN RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81')
                 AND s06.Field_010 = 1
            THEN ISNULL(t11.Field_006, 0)
            ELSE 0
        END)`;

    const outflowExpr = hasDateFrom
        ? `SUM(CASE
            WHEN t10.Field_008 >= '${safeDateFromSql}'
                 AND RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81')
                 AND s06.Field_010 = -1
            THEN ISNULL(t11.Field_006, 0)
            ELSE 0
        END)`
        : `SUM(CASE
            WHEN RTRIM(LTRIM(t10.Field_009)) NOT IN ('10', '81')
                 AND s06.Field_010 = -1
            THEN ISNULL(t11.Field_006, 0)
            ELSE 0
        END)`;

    const stockExpr = `SUM(CASE
        WHEN RTRIM(LTRIM(t10.Field_009)) IN ('10', '81') THEN ISNULL(t11.Field_006, 0)
        WHEN s06.Field_010 = 1 THEN ISNULL(t11.Field_006, 0)
        WHEN s06.Field_010 = -1 THEN -ISNULL(t11.Field_006, 0)
        ELSE 0
    END)`;

    const partsItemFilterSql = excludePartsItems
        ? `AND RTRIM(LTRIM(t11.Field_005)) NOT LIKE '03%'`
        : '';

    const sql = `
        WITH TurnoverBase AS (
            SELECT
                RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
                RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
                ${openingExpr} AS OpeningQty,
                ${inflowExpr} AS InflowQty,
                ${outflowExpr} AS OutflowQty,
                ${stockExpr} AS StockQty,
                COUNT(DISTINCT t10.Field_005) AS DocsCount,
                MAX(t10.Field_008) AS LastMoveDate
            FROM STR_TBL_011 t11 WITH (NOLOCK)
            INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
                ON t11.Field_004 = t10.Field_005
                AND t11.Field_003 = t10.Field_004
                AND t11.Field_012 = t10.Field_018
            INNER JOIN STR_TBL_006 s06 WITH (NOLOCK)
                ON RTRIM(LTRIM(t10.Field_009)) = RTRIM(LTRIM(s06.Field_003))
            WHERE t11.Field_003 = ${fyCode}
              AND t10.Field_004 = ${fyCode}
              AND t10.Field_018 = 1
              AND t11.Field_012 = 1
              AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) IN (${inWarehousesSql})
              AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) NOT IN ('14', '18')
              AND RTRIM(LTRIM(t10.Field_009)) NOT IN ('19', '82')
              AND t10.Field_008 <= '${safeDateToSql}'
              ${partsItemFilterSql}
            GROUP BY
                RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))),
                RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
            HAVING
                ABS(${openingExpr}) > 0.0001
                OR ABS(${inflowExpr}) > 0.0001
                OR ABS(${outflowExpr}) > 0.0001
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
            tb.OpeningQty,
            tb.InflowQty,
            tb.OutflowQty,
            tb.StockQty,
            tb.DocsCount,
            tb.LastMoveDate
        FROM TurnoverBase tb
        LEFT JOIN STR_TBL_001 w WITH (NOLOCK) ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = tb.WarehouseCode
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = tb.ItemCode
        LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = tb.ItemCode
        LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = tb.ItemCode
        ORDER BY tb.WarehouseCode ASC, tb.StockQty DESC, tb.ItemCode ASC
    `;

    const rawRows = await querySayanSql(db, sql, 25000);
    const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

    let items = (rawRows || [])
        .filter((r) => !isPartsWarehouse(r.WarehouseCode, r.WarehouseName))
        .map((r) => {
            const warehouseCode = toEnDigits(String(r.WarehouseCode || '')).trim();
            const warehouseName = String(r.WarehouseName || `انبار ${warehouseCode}`).trim();
            const itemCode = String(r.ItemCode || '').trim();
            const itemName = String(r.ItemName || itemCode || 'کالای بدون نام').trim();
            const groupCode = itemCode.substring(0, 4);
            const groupName = STANDARD_GROUP_NAMES[groupCode] || (groupCode ? `گروه ${groupCode}` : 'سایر');
            const openingQty = round3(r.OpeningQty);
            const inflowQty = round3(r.InflowQty);
            const outflowQty = round3(r.OutflowQty);
            const netChangeQty = round3(inflowQty - outflowQty);
            const stockQty = round3(r.StockQty);
            const docsCount = Number(r.DocsCount || 0);
            const lastMoveDate = r.LastMoveDate ? String(r.LastMoveDate) : '';
            const lastMoveShamsi = gregorianToShamsiStr(r.LastMoveDate);

            return {
                warehouseCode,
                warehouseName,
                itemCode,
                itemName,
                groupCode,
                groupName,
                openingQty,
                inflowQty,
                outflowQty,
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
            normalizePersian(it.warehouseName).includes(searchNorm)
        );
    }

    // Build per-warehouse rollups
    const whMap = new Map();
    items.forEach((it) => {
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
                totalNetChange: 0,
                totalStock: 0,
                positiveStockSum: 0,
                negativeStockSum: 0
            });
        }
        const agg = whMap.get(it.warehouseCode);
        agg.activeItemsCount += 1;
        agg.totalOpening = round3(agg.totalOpening + it.openingQty);
        agg.totalInflow = round3(agg.totalInflow + it.inflowQty);
        agg.totalOutflow = round3(agg.totalOutflow + it.outflowQty);
        agg.totalNetChange = round3(agg.totalNetChange + it.netChangeQty);
        agg.totalStock = round3(agg.totalStock + it.stockQty);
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

    const byWarehouse = Array.from(whMap.values()).sort((a, b) => a.warehouseCode.localeCompare(b.warehouseCode));

    const summary = {
        activeItemsCount: items.length,
        positiveItemsCount: items.filter((i) => i.stockQty > 0.0001).length,
        negativeItemsCount: items.filter((i) => i.stockQty < -0.0001).length,
        zeroItemsCount: items.filter((i) => Math.abs(i.stockQty) <= 0.0001).length,
        totalOpening: round3(items.reduce((s, i) => s + i.openingQty, 0)),
        totalInflow: round3(items.reduce((s, i) => s + i.inflowQty, 0)),
        totalOutflow: round3(items.reduce((s, i) => s + i.outflowQty, 0)),
        totalNetChange: round3(items.reduce((s, i) => s + i.netChangeQty, 0)),
        totalStock: round3(items.reduce((s, i) => s + i.stockQty, 0)),
        positiveStockSum: round3(items.filter((i) => i.stockQty > 0.0001).reduce((s, i) => s + i.stockQty, 0)),
        negativeStockSum: round3(items.filter((i) => i.stockQty < -0.0001).reduce((s, i) => s + i.stockQty, 0))
    };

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
        byWarehouse,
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
    const { meta, summary, byWarehouse, items } = report;
    const whTitle = (meta.selectedWarehouses || []).map((w) => `${w.name} (${w.code})`).join(' + ');

    let msg = `📦 *گزارش مرور گردش کالاهای فعال انبارها (سایان ERP)*\n`;
    msg += `🏭 *انبارهای انتخابی:* ${whTitle || 'انبار کارخانه + انبار تولید'}\n`;
    msg += `🚫 *مستثنی شده:* انبار ملزومات و قطعات (کد ۱۴ و ۱۸)\n`;
    msg += `📅 *بازه گزارش:* ${meta.dateFromShamsi} تا ${meta.dateToShamsi} (سال مالی ${fmtFa(meta.fiscalYear, 0)})\n`;
    msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
    msg += `⚖️ *تاکید وزنی گزارش مرور گردش:*\n`;
    msg += `🔹 *موجودی نهایی کل (تراز وزنی):* *${fmtSignedWeight(summary.totalStock)}*\n`;
    msg += `🔄 *خالص گردش دوره (وارده منهای صادره):* *${fmtSignedWeight(summary.totalNetChange)}*\n`;
    msg += `📥 جمع وارده: *+${fmtFa(summary.totalInflow)} کیلوگرم* | 📤 جمع صادره: *-${fmtFa(summary.totalOutflow)} کیلوگرم*\n`;
    msg += `📊 *تعداد کالاهای فعال:* *${fmtFa(summary.activeItemsCount, 0)} قلم* (🟢 مثبت: ${fmtFa(summary.positiveItemsCount, 0)} | 🔴 منفی: ${fmtFa(summary.negativeItemsCount, 0)})\n`;

    if (byWarehouse.length > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `🏢 *تفکیک به تفکیک هر انبار:*\n`;
        byWarehouse.forEach((w) => {
            msg += `▪️ *${w.warehouseName} (کد ${w.warehouseCode}):*\n`;
            msg += `   • اقلام فعال: ${fmtFa(w.activeItemsCount, 0)} | وارده: +${fmtFa(w.totalInflow)} | صادره: -${fmtFa(w.totalOutflow)}\n`;
            msg += `   • مانده نهایی: *${fmtSignedWeight(w.totalStock)}*\n`;
        });
    }

    const negItems = items.filter((i) => i.stockQty < -0.0001).sort((a, b) => a.stockQty - b.stockQty);
    if (negItems.length > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `🚨 *اقلام دارای مانده منفی (نیازمند بررسی فوری):*\n`;
        negItems.slice(0, 6).forEach((it, idx) => {
            msg += `  ${fmtFa(idx + 1, 0)}. *${it.itemName}* [${it.warehouseName}]: *${fmtSignedWeight(it.stockQty)}*\n`;
        });
        if (negItems.length > 6) {
            msg += `  ... و ${fmtFa(negItems.length - 6, 0)} قلم منفی دیگر در فایل PDF پیوست.\n`;
        }
    }

    const topPos = items.filter((i) => i.stockQty > 0.0001).sort((a, b) => b.stockQty - a.stockQty).slice(0, 5);
    if (topPos.length > 0) {
        msg += `➖➖➖➖➖➖➖➖➖➖➖➖\n`;
        msg += `🔝 *شاخص‌ترین موجودی‌های مثبت فعال:*\n`;
        topPos.forEach((it, idx) => {
            msg += `  ${fmtFa(idx + 1, 0)}. *${it.itemName}* [${it.warehouseName}]: *+${fmtFa(it.stockQty)} ک‌گ*\n`;
        });
    }

    msg += `\n📎 جدول کامل مرور گردش تمامی کالاهای فعال در فایل PDF پیوست ارسال گردید.\n`;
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
 */
export const buildSayanGoodsTurnoverPdfHtml = (report) => {
    const { meta, summary, byWarehouse, items } = report;
    const whTitle = (meta.selectedWarehouses || []).map((w) => `${w.name} (${w.code})`).join(' ، ');

    const rowsHtml = items.slice(0, 800).map((it, idx) => {
        const stockClass = it.stockQty < -0.0001 ? 'neg' : (it.stockQty > 0.0001 ? 'pos' : 'zero');
        const netClass = it.netChangeQty < -0.0001 ? 'neg' : (it.netChangeQty > 0.0001 ? 'pos' : 'zero');
        return `
            <tr>
                <td class="c">${fmtFa(idx + 1, 0)}</td>
                <td><span class="wh-badge">${escapeHtml(it.warehouseName)} (${escapeHtml(it.warehouseCode)})</span></td>
                <td class="mono">${escapeHtml(it.itemCode)}</td>
                <td class="name">${escapeHtml(it.itemName)}</td>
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

    const whSummaryHtml = byWarehouse.map((w) => `
        <div class="wh-card">
            <div class="wh-card-title">${escapeHtml(w.warehouseName)} (کد ${escapeHtml(w.warehouseCode)})</div>
            <div class="wh-card-metrics">
                <span>اقلام فعال: <b>${fmtFa(w.activeItemsCount, 0)}</b></span>
                <span>وارده: <b class="pos">+${fmtFa(w.totalInflow)}</b></span>
                <span>صادره: <b class="neg">-${fmtFa(w.totalOutflow)}</b></span>
                <span>مانده نهایی: <b class="${w.totalStock < 0 ? 'neg' : 'pos'}">${w.totalStock > 0 ? '+' : ''}${fmtFa(w.totalStock)} ک‌گ</b></span>
            </div>
        </div>
    `).join('');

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
    .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 10px; }
    .kpi { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 9px; text-align: center; }
    .kpi .lbl { font-size: 9px; color: #64748b; font-weight: 700; }
    .kpi .val { font-size: 12px; font-weight: 900; margin-top: 3px; }
    .wh-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin-bottom: 10px; }
    .wh-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 10px; background: #f1f5f9; }
    .wh-card-title { font-weight: 900; font-size: 10.5px; margin-bottom: 4px; color: #1e293b; }
    .wh-card-metrics { display: flex; flex-wrap: wrap; gap: 10px; font-size: 9.5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th { background: #1e293b; color: #fff; padding: 6px 5px; font-size: 9.5px; border: 1px solid #334155; text-align: right; }
    td { padding: 4.5px 5px; border: 1px solid #e2e8f0; font-size: 9.5px; }
    tr:nth-child(even) td { background: #f8fafc; }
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
            <h1>گزارش مرور گردش کالاهای فعال انبارها (سایان ERP)</h1>
            <div class="sub">انبارهای مشمول گزارش: <b>${escapeHtml(whTitle)}</b> | بدون انبار ملزومات و قطعات (کد ۱۴ و ۱۸)</div>
        </div>
        <div class="meta-right">
            <div>بازه گزارش: <b>${escapeHtml(meta.dateFromShamsi)}</b> تا <b>${escapeHtml(meta.dateToShamsi)}</b></div>
            <div>سال مالی سایان: <b>${fmtFa(meta.fiscalYear, 0)}</b> | زمان تهیه: ${escapeHtml(meta.generatedAtShamsi)}</div>
        </div>
    </div>

    <div class="kpi-grid">
        <div class="kpi">
            <div class="lbl">تعداد کالاهای فعال</div>
            <div class="val">${fmtFa(summary.activeItemsCount, 0)} قلم</div>
        </div>
        <div class="kpi">
            <div class="lbl">جمع وارده دوره</div>
            <div class="val pos">+${fmtFa(summary.totalInflow)} ک‌گ</div>
        </div>
        <div class="kpi">
            <div class="lbl">جمع صادره دوره</div>
            <div class="val neg">-${fmtFa(summary.totalOutflow)} ک‌گ</div>
        </div>
        <div class="kpi">
            <div class="lbl">خالص گردش وزنی دوره</div>
            <div class="val ${summary.totalNetChange < 0 ? 'neg' : 'pos'}">${summary.totalNetChange > 0 ? '+' : ''}${fmtFa(summary.totalNetChange)} ک‌گ</div>
        </div>
        <div class="kpi">
            <div class="lbl">تراز نهایی وزنی (موجودی)</div>
            <div class="val ${summary.totalStock < 0 ? 'neg' : 'pos'}">${summary.totalStock > 0 ? '+' : ''}${fmtFa(summary.totalStock)} ک‌گ</div>
        </div>
    </div>

    ${whSummaryHtml ? `<div class="wh-grid">${whSummaryHtml}</div>` : ''}

    <table>
        <thead>
            <tr>
                <th class="c" style="width:32px;">ردیف</th>
                <th style="width:125px;">انبار</th>
                <th style="width:85px;">کد کالا</th>
                <th>نام کالا</th>
                <th class="num" style="width:72px;">اول دوره</th>
                <th class="num" style="width:72px;">وارده (+)</th>
                <th class="num" style="width:72px;">صادره (-)</th>
                <th class="num" style="width:78px;">خالص گردش</th>
                <th class="num" style="width:82px;">مانده نهایی</th>
                <th class="c" style="width:48px;">اسناد</th>
                <th class="c" style="width:68px;">آخرین گردش</th>
            </tr>
        </thead>
        <tbody>
            ${rowsHtml || '<tr><td colspan="11" class="c" style="padding:18px;color:#64748b;">هیچ کالای فعالی با فیلتر انتخابی یافت نشد.</td></tr>'}
        </tbody>
    </table>

    <div class="footer">
        <span>اقلام مثبت: ${fmtFa(summary.positiveItemsCount, 0)} قلم (+${fmtFa(summary.positiveStockSum)} ک‌گ) | اقلام منفی: ${fmtFa(summary.negativeItemsCount, 0)} قلم (${fmtFa(summary.negativeStockSum)} ک‌گ)</span>
        <span>${items.length > 800 ? `نمایش ۸۰۰ ردیف اول از ${fmtFa(items.length, 0)} ردیف` : `جمع کل ردیف‌ها: ${fmtFa(items.length, 0)}`}</span>
    </div>
</body>
</html>`;
};
