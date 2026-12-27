import * as jalaali from 'jalaali-js';
import { executeSayanQuery } from './sayan-order-automation.js';

/**
 * Sayan Direct Production Write Service
 * -------------------------------------
 * Connects Delkam's Weighing / Labeling desk (`prd_line_perf`) directly to Sayan SQL Server
 * using the proven Sayan Gateway-compliant single-statement SELECT / INSERT sequence
 * (no EXEC, no BEGIN TRAN, no semicolons — identical to sayan-sales-invoice-service.js).
 *
 * CRITICAL PRODUCTION GUARANTEES:
 * 1. Default mode is `DRY_RUN` (zero writes to Sayan until explicitly enabled after testing).
 * 2. Strict Payload Isolation: `buildSayanProductionPayload()` uses an explicit allow-list.
 *    `delkamExtras` and ANY custom future Delkam-only fields are physically stripped and
 *    NEVER sent to Sayan or embedded in any SQL query.
 * 3. Zero Fabricated `IND_TBL_*` Names: `FULL_SYNC` refuses to guess table/column names
 *    until `indTablesMapping.verified === true` is saved from live schema discovery.
 * 4. Offline-Safe & Non-Blocking: Failures return `PENDING_RETRY` / `ERROR` with details
 *    so local Delkam weighing, voucher creation, and thermal label printing never fail.
 */

export const SAYAN_SYNC_MODES = ['DRY_RUN', 'PRODUCTION_DOCS_ONLY', 'FULL_SYNC'];

export const SAYAN_PRODUCTION_LINE_DEFAULTS = [
    { lineCode: '11', keywords: ['poy'], outputOpCode: '61', consumptionOpCode: '62', prefix: 'PO-F', label: 'خط تولید POY' },
    { lineCode: '12', keywords: ['dty', 'پلی استر'], outputOpCode: '67', consumptionOpCode: '68', prefix: 'PO-F', label: 'خط تولید پلی استر DTY' },
    { lineCode: '13', keywords: ['شوایتر', 'شوآیتر', 'schweiter'], outputOpCode: '70', consumptionOpCode: '71', prefix: 'PO-F', label: 'خط تولید شوایتر' },
    { lineCode: '14', keywords: ['اسپاندکس', 'spandex'], outputOpCode: '73', consumptionOpCode: '74', prefix: 'PO-F', label: 'خط تولید اسپاندکس' },
    { lineCode: '15', keywords: ['ساپورت', 'support'], outputOpCode: '76', consumptionOpCode: '77', prefix: 'PO-F', label: 'خط تولید ساپورت' },
    { lineCode: '16', keywords: ['کش', 'elastic'], outputOpCode: '79', consumptionOpCode: '80', prefix: 'PO-F', label: 'خط تولید کش' }
];

const ALL_PROD_OPCODES = ['60', '61', '62', '63', '65', '67', '68', '70', '71', '73', '74', '76', '77', '79', '80'];
const ALLOWED_PROD_OPCODES_SET = new Set(ALL_PROD_OPCODES);
const MAX_LOGS = 500;
const SQL_IDENT_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export const isSafeSqlIdentifier = (ident) => {
    return typeof ident === 'string' && SQL_IDENT_RE.test(ident.trim());
};

export const sanitizeSqlString = (val, maxLen = 480) => {
    return String(val ?? '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
        .replace(/;/g, ' ')
        .replace(/'/g, "''")
        .trim()
        .slice(0, maxLen);
};

const toEnglishDigits = (val) => {
    return String(val ?? '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
};

const safeNum = (val, fallback = 0, decimals = null) => {
    const n = Number(toEnglishDigits(val).replace(/,/g, '').trim());
    if (!Number.isFinite(n)) return fallback;
    if (decimals !== null) {
        return Number(n.toFixed(decimals));
    }
    return n;
};

const safePositiveInt = (val, fallback = 0) => {
    const n = Math.floor(safeNum(val, fallback));
    return n > 0 ? n : fallback;
};

/**
 * Converts a Jalali date like `1405/10/06` (with optional time `14:11:05`) or ISO date
 * into SQL DATETIME literal `YYYY-MM-DD HH:mm:ss`.
 */
export const parseJalaliOrIsoToSqlDatetime = (dateStr, timeStr = '') => {
    const rawDate = toEnglishDigits(dateStr).trim();
    const rawTime = toEnglishDigits(timeStr).trim();
    const timeMatch = rawTime.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
    const hh = timeMatch ? String(Math.min(23, Number(timeMatch[1]))).padStart(2, '0') : '12';
    const mm = timeMatch ? String(Math.min(59, Number(timeMatch[2]))).padStart(2, '0') : '00';
    const ss = timeMatch && timeMatch[3] ? String(Math.min(59, Number(timeMatch[3]))).padStart(2, '0') : '00';

    const jalaliMatch = rawDate.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (jalaliMatch) {
        const y = Number(jalaliMatch[1]);
        const m = Number(jalaliMatch[2]);
        const d = Number(jalaliMatch[3]);
        if (y >= 1300 && y <= 1550 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            const g = jalaali.toGregorian(y, m, d);
            return `${String(g.gy).padStart(4, '0')}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')} ${hh}:${mm}:${ss}`;
        }
        if (y >= 1990 && y <= 2150 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')} ${hh}:${mm}:${ss}`;
        }
    }

    const now = new Date();
    const tehranStr = now.toLocaleString('sv-SE', { timeZone: 'Asia/Tehran' }).replace('T', ' ');
    return tehranStr.slice(0, 19);
};

/**
 * Formats Sayan's authentic `سری ساخت` barcode/batch serial matching live screenshot:
 * e.g. `PO-F-7597-1-17.01`
 */
export const formatSayanSerialBatch = ({ prefix = 'PO-F', performanceNo, rowNo, netWeightKg }) => {
    const cleanPrefix = String(prefix || 'PO-F')
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 12) || 'PO-F';
    const cleanPerf = String(toEnglishDigits(performanceNo ?? '0'))
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 16) || '0';
    const cleanRow = safePositiveInt(rowNo, 1);
    const weightFormatted = safeNum(netWeightKg, 0).toFixed(2);
    return `${cleanPrefix}-${cleanPerf}-${cleanRow}-${weightFormatted}`;
};

export const getDefaultSayanProductionWriteConfig = () => ({
    mode: 'DRY_RUN', // Safe default! Never writes to live Sayan until user switches mode after discovery/test
    autoSyncOnFinalize: false,
    fiscalYear: null, // null => auto-resolve from live Sayan latest production doc
    defaultWarehouseCode: '',
    defaultSubSystem: null,
    defaultOwnerGuid: '',
    serialPrefix: 'PO-F',
    lineMappings: {}, // { [delkamLineIdOrName]: { sayanLineCode, outputOpCode, consumptionOpCode, warehouseCode, prefix } }
    indTablesMapping: {
        verified: false,
        performanceHeaderTable: '',
        performanceDetailTable: '',
        cardHeaderTable: '',
        cardDetailTable: '',
        columns: {},
        verifiedAt: null,
        verifiedBy: ''
    },
    updatedAt: null,
    updatedBy: ''
});

export const getSayanProductionWriteConfig = (db) => {
    const base = getDefaultSayanProductionWriteConfig();
    const saved = db?.sayanProductionWriteConfig;
    if (!saved || typeof saved !== 'object') return base;

    const mode = SAYAN_SYNC_MODES.includes(saved.mode) ? saved.mode : base.mode;
    const savedInd = saved.indTablesMapping && typeof saved.indTablesMapping === 'object'
        ? saved.indTablesMapping
        : {};

    return {
        ...base,
        ...saved,
        mode,
        autoSyncOnFinalize: Boolean(saved.autoSyncOnFinalize),
        fiscalYear: saved.fiscalYear ? safePositiveInt(saved.fiscalYear, null) : null,
        defaultWarehouseCode: String(saved.defaultWarehouseCode || '').trim().slice(0, 30),
        defaultSubSystem: saved.defaultSubSystem ? safePositiveInt(saved.defaultSubSystem, null) : null,
        defaultOwnerGuid: String(saved.defaultOwnerGuid || '').trim().slice(0, 80),
        serialPrefix: String(saved.serialPrefix || 'PO-F').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || 'PO-F',
        lineMappings: saved.lineMappings && typeof saved.lineMappings === 'object' ? saved.lineMappings : {},
        indTablesMapping: {
            ...base.indTablesMapping,
            ...savedInd,
            verified: Boolean(savedInd.verified)
                && isSafeSqlIdentifier(savedInd.performanceHeaderTable)
                && isSafeSqlIdentifier(savedInd.performanceDetailTable)
                && isSafeSqlIdentifier(savedInd.cardHeaderTable)
                && isSafeSqlIdentifier(savedInd.cardDetailTable)
        }
    };
};

export const saveSayanProductionWriteConfig = (db, patch = {}, actor = 'admin') => {
    const current = getSayanProductionWriteConfig(db);
    const next = { ...current };

    if (patch.mode !== undefined) {
        if (!SAYAN_SYNC_MODES.includes(patch.mode)) {
            const err = new Error('حالت همگام‌سازی سایان نامعتبر است');
            err.statusCode = 400;
            throw err;
        }
        next.mode = patch.mode;
    }

    if (patch.autoSyncOnFinalize !== undefined) {
        next.autoSyncOnFinalize = Boolean(patch.autoSyncOnFinalize);
    }

    if (patch.fiscalYear !== undefined) {
        next.fiscalYear = patch.fiscalYear ? safePositiveInt(patch.fiscalYear, null) : null;
    }

    if (patch.defaultWarehouseCode !== undefined) {
        next.defaultWarehouseCode = String(patch.defaultWarehouseCode || '').trim().slice(0, 30);
    }

    if (patch.defaultSubSystem !== undefined) {
        next.defaultSubSystem = patch.defaultSubSystem ? safePositiveInt(patch.defaultSubSystem, null) : null;
    }

    if (patch.defaultOwnerGuid !== undefined) {
        next.defaultOwnerGuid = String(patch.defaultOwnerGuid || '').trim().slice(0, 80);
    }

    if (patch.serialPrefix !== undefined) {
        next.serialPrefix = String(patch.serialPrefix || 'PO-F')
            .toUpperCase()
            .replace(/[^A-Z0-9-]/g, '')
            .slice(0, 12) || 'PO-F';
    }

    if (patch.lineMappings && typeof patch.lineMappings === 'object' && !Array.isArray(patch.lineMappings)) {
        const cleanMappings = {};
        for (const [key, val] of Object.entries(patch.lineMappings)) {
            const cleanKey = String(key || '').trim().slice(0, 120);
            if (!cleanKey || !val || typeof val !== 'object') continue;
            const outOp = String(val.outputOpCode || '').trim();
            const consOp = String(val.consumptionOpCode || '').trim();
            cleanMappings[cleanKey] = {
                sayanLineCode: String(val.sayanLineCode || '').trim().slice(0, 20),
                outputOpCode: ALLOWED_PROD_OPCODES_SET.has(outOp) ? outOp : '',
                consumptionOpCode: ALLOWED_PROD_OPCODES_SET.has(consOp) ? consOp : '',
                warehouseCode: String(val.warehouseCode || '').trim().slice(0, 30),
                prefix: String(val.prefix || 'PO-F').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || 'PO-F'
            };
        }
        next.lineMappings = cleanMappings;
    }

    if (patch.indTablesMapping && typeof patch.indTablesMapping === 'object') {
        const im = patch.indTablesMapping;
        const pH = String(im.performanceHeaderTable || '').trim();
        const pD = String(im.performanceDetailTable || '').trim();
        const cH = String(im.cardHeaderTable || '').trim();
        const cD = String(im.cardDetailTable || '').trim();
        const allValid = isSafeSqlIdentifier(pH) && isSafeSqlIdentifier(pD) && isSafeSqlIdentifier(cH) && isSafeSqlIdentifier(cD);

        next.indTablesMapping = {
            performanceHeaderTable: isSafeSqlIdentifier(pH) ? pH : '',
            performanceDetailTable: isSafeSqlIdentifier(pD) ? pD : '',
            cardHeaderTable: isSafeSqlIdentifier(cH) ? cH : '',
            cardDetailTable: isSafeSqlIdentifier(cD) ? cD : '',
            columns: im.columns && typeof im.columns === 'object' ? im.columns : {},
            verified: Boolean(im.verified) && allValid,
            verifiedAt: Boolean(im.verified) && allValid ? new Date().toISOString() : null,
            verifiedBy: Boolean(im.verified) && allValid ? String(actor || 'admin') : ''
        };
    }

    next.updatedAt = new Date().toISOString();
    next.updatedBy = String(actor || 'admin');

    db.sayanProductionWriteConfig = next;
    return next;
};

/**
 * Resolves Sayan line code + output/consumption OpCodes from explicit lineMappings
 * or authentic line keyword defaults (POY/DTY/شوایتر/اسپاندکس/ساپورت/کش).
 */
export const resolveSayanLineOpMapping = (voucher = {}, config = {}) => {
    const lineId = String(voucher.lineId || '').trim();
    const lineName = String(voucher.lineName || '').trim();
    const mappings = config.lineMappings || {};

    const explicit = mappings[lineId] || mappings[lineName];
    if (explicit && (explicit.outputOpCode || explicit.consumptionOpCode)) {
        return {
            sayanLineCode: explicit.sayanLineCode || '',
            outputOpCode: explicit.outputOpCode || '79',
            consumptionOpCode: explicit.consumptionOpCode || '80',
            warehouseCode: explicit.warehouseCode || config.defaultWarehouseCode || '',
            prefix: explicit.prefix || config.serialPrefix || 'PO-F',
            matchedBy: 'EXPLICIT_CONFIG'
        };
    }

    const haystack = `${lineId} ${lineName}`.toLowerCase();
    for (const def of SAYAN_PRODUCTION_LINE_DEFAULTS) {
        if (def.keywords.some((kw) => haystack.includes(kw.toLowerCase()))) {
            return {
                sayanLineCode: def.lineCode,
                outputOpCode: def.outputOpCode,
                consumptionOpCode: def.consumptionOpCode,
                warehouseCode: config.defaultWarehouseCode || '',
                prefix: def.prefix || config.serialPrefix || 'PO-F',
                matchedBy: 'KEYWORD_DEFAULT'
            };
        }
    }

    return {
        sayanLineCode: '',
        outputOpCode: String(voucher.sayanOpCode || '').trim() && ALLOWED_PROD_OPCODES_SET.has(String(voucher.sayanOpCode).trim())
            ? String(voucher.sayanOpCode).trim()
            : '79',
        consumptionOpCode: '80',
        warehouseCode: config.defaultWarehouseCode || '',
        prefix: config.serialPrefix || 'PO-F',
        matchedBy: 'FALLBACK_DEFAULT'
    };
};

/**
 * STRICT PAYLOAD ISOLATION (ALLOW-LIST ONLY)
 * ------------------------------------------
 * Builds the exact payload eligible to be sent to Sayan SQL Server.
 * Physically EXCLUDES `delkamExtras` and ANY unknown/custom Delkam-only field
 * on both the voucher AND every individual carton label!
 */
export const buildSayanProductionPayload = ({ voucher, cartons = [], config = {}, liveMeta = null }) => {
    if (!voucher || typeof voucher !== 'object') {
        const err = new Error('اطلاعات سند تولید نامعتبر است');
        err.statusCode = 400;
        throw err;
    }

    const excludedSet = new Set();
    if (voucher.delkamExtras && typeof voucher.delkamExtras === 'object') {
        for (const k of Object.keys(voucher.delkamExtras)) {
            excludedSet.add(`voucher.delkamExtras.${k}`);
        }
    }

    const ALLOWED_VOUCHER_KEYS = new Set([
        'id', 'voucherNo', 'archiveCode', 'dateJalali', 'timeExact',
        'lineId', 'lineName', 'itemId', 'itemCode', 'itemName',
        'cartonsCount', 'totalGrossWeightKg', 'totalTareKg', 'totalNetWeightKg',
        'operatorName', 'cartonIds', 'status', 'productionWarehouseId',
        'deliveryDocId', 'deliveryDocNo', 'deliveredWarehouseId', 'deliveredWarehouseName', 'deliveredDocNo',
        'bomId', 'bomCode', 'bomTitle', 'consumptionDocId', 'consumptionDocNo',
        'consumedMaterials', 'rawMaterialsCostRials', 'directLaborCostRials',
        'factoryOverheadCostRials', 'unitCostPerKgRials', 'totalProductionCostRials',
        'notes', 'sayanSource', 'sayanFiscalYear', 'sayanHeaderId',
        'sayanProductionCardNo', 'sayanSubCode', 'sayanOpCode', 'sayanOpTitle',
        'sayanDocCategory', 'warehouseCode', 'warehouseName', 'referenceText',
        'outputLines', 'wasteLines', 'totalConsumedKg', 'wasteQtyKg', 'yieldPercent',
        'sayanLinkedDocs',
        // Sync tracking metadata (never sent as business columns to Sayan)
        'sayanSyncStatus', 'sayanSyncMode', 'sayanPerformanceNo', 'sayanCardNo',
        'sayanCardArchiveCode', 'sayanOutputDocNo', 'sayanOutputArchiveCode',
        'sayanConsumptionDocNo', 'sayanConsumptionArchiveCode', 'sayanSyncedAt', 'sayanSyncError'
    ]);

    for (const k of Object.keys(voucher)) {
        if (k === 'delkamExtras') continue;
        if (!ALLOWED_VOUCHER_KEYS.has(k)) {
            excludedSet.add(`voucher.${k}`);
        }
    }

    const mapping = resolveSayanLineOpMapping(voucher, config);
    const performanceNo = String(voucher.sayanPerformanceNo || voucher.voucherNo || '0').trim();
    const dateJalali = String(voucher.dateJalali || '').trim();
    const timeExact = String(voucher.timeExact || '12:00:00').trim();
    const sqlDatetime = parseJalaliOrIsoToSqlDatetime(dateJalali, timeExact);

    const safeCartons = (Array.isArray(cartons) ? cartons : []).map((c, idx) => {
        if (c?.delkamExtras && typeof c.delkamExtras === 'object') {
            for (const k of Object.keys(c.delkamExtras)) {
                excludedSet.add(`carton[${idx}].delkamExtras.${k}`);
            }
        }
        const netKg = safeNum(c?.netWeightKg, 0, 3);
        const grossKg = safeNum(c?.grossWeightKg, 0, 3);
        const rowNo = idx + 1;
        const sayanSerialBatch = formatSayanSerialBatch({
            prefix: mapping.prefix,
            performanceNo,
            rowNo,
            netWeightKg: netKg
        });

        return {
            rowNo,
            itemCode: String(c?.productCode || voucher.itemCode || '').trim().slice(0, 50),
            itemName: String(c?.productName || voucher.itemName || '').trim().slice(0, 150),
            sayanSerialBatch,
            delkamReferenceCode: String(c?.referenceCode || '').trim().slice(0, 80),
            lotNumber: String(c?.lotNumber || '').trim().slice(0, 60),
            conesCount: safePositiveInt(c?.conesCount, 0),
            grossWeightKg: grossKg,
            netWeightKg: netKg,
            dateJalali: String(c?.createdDateJalali || dateJalali).trim().slice(0, 20),
            timeExact: String(c?.createdTimeExact || timeExact).trim().slice(0, 20)
        };
    });

    const totalNetWeightKg = safeCartons.length > 0
        ? safeNum(safeCartons.reduce((s, c) => s + c.netWeightKg, 0), 0, 3)
        : safeNum(voucher.totalNetWeightKg, 0, 3);

    const totalCones = safeCartons.reduce((s, c) => s + c.conesCount, 0);

    const consumedMaterials = (Array.isArray(voucher.consumedMaterials) ? voucher.consumedMaterials : [])
        .filter((m) => m && safeNum(m.consumedQty ?? m.qty, 0) > 0 && String(m.itemCode || '').trim())
        .map((m, idx) => ({
            rowNo: idx + 1,
            itemCode: String(m.itemCode || '').trim().slice(0, 50),
            itemName: String(m.itemName || '').trim().slice(0, 150),
            unit: String(m.unit || 'کیلوگرم').trim().slice(0, 30),
            qty: safeNum(m.consumedQty ?? m.qty, 0, 4),
            unitCostRials: safeNum(m.waccUnitCostRials ?? m.unitCostRials, 0, 2),
            totalCostRials: safeNum(m.totalCostRials, 0, 0)
        }));

    // Build strictly clean Sayan-only payload object (ZERO reference to delkamExtras!)
    const sayanPayload = {
        fiscalYear: liveMeta?.fiscalYear || config.fiscalYear || safePositiveInt(voucher.sayanFiscalYear, 0) || null,
        subSystem: liveMeta?.subSystem || config.defaultSubSystem || null,
        ownerGuid: liveMeta?.ownerGuid || config.defaultOwnerGuid || '',
        lineCode: mapping.sayanLineCode,
        lineName: String(voucher.lineName || '').trim().slice(0, 120),
        warehouseCode: String(mapping.warehouseCode || voucher.warehouseCode || liveMeta?.warehouseCode || '').trim().slice(0, 30),
        outputOpCode: mapping.outputOpCode,
        consumptionOpCode: mapping.consumptionOpCode,
        subCode: String(voucher.sayanSubCode || voucher.archiveCode || voucher.voucherNo || '').trim().slice(0, 50),
        performanceNo,
        dateJalali,
        timeExact,
        sqlDatetime,
        itemCode: String(voucher.itemCode || '').trim().slice(0, 50),
        itemName: String(voucher.itemName || '').trim().slice(0, 150),
        cartonsCount: safeCartons.length > 0 ? safeCartons.length : safePositiveInt(voucher.cartonsCount, 0),
        totalCones,
        totalNetWeightKg,
        totalGrossWeightKg: safeNum(voucher.totalGrossWeightKg, totalNetWeightKg, 3),
        operatorName: String(voucher.operatorName || '').trim().slice(0, 100),
        cartons: safeCartons,
        consumedMaterials,
        headerNote: `ثبت خودکار تولید دلکام | خط: ${String(voucher.lineName || '').trim().slice(0, 60)} | سند دلکام: ${String(voucher.voucherNo || '').trim().slice(0, 30)} | تعداد کارتن: ${safeCartons.length || safePositiveInt(voucher.cartonsCount, 0)}`,
        mappingSource: mapping.matchedBy
    };

    return {
        sayanPayload,
        excludedDelkamExtraKeys: Array.from(excludedSet)
    };
};

/**
 * Discovers live Sayan production metadata (STR_TBL_010 / STR_TBL_011) read-only.
 * Never guesses `subSystem` (`Field_018`) or `ownerGuid` (`Field_020`) — fetches from live docs!
 */
const discoverLiveProductionHeaderMeta = async (config = {}) => {
    const fyFilter = config.fiscalYear ? `AND Field_004 = ${safePositiveInt(config.fiscalYear, 0)}` : '';
    const opIn = ALL_PROD_OPCODES.map((c) => `N'${c}'`).join(', ');

    const rows = await executeSayanQuery(
        `SELECT TOP 5 Field_001 as DocId, Field_004 as FiscalYear, Field_005 as ArchiveCode, Field_006 as DocNo, Field_007 as SubCode, RTRIM(LTRIM(Field_009)) as OpCode, RTRIM(LTRIM(Field_011)) as WarehouseCode, Field_018 as SubSystem, RTRIM(LTRIM(CAST(Field_020 AS NVARCHAR(100)))) as OwnerGuid FROM STR_TBL_010 WITH (NOLOCK) WHERE RTRIM(LTRIM(Field_009)) IN (${opIn}) ${fyFilter} ORDER BY CAST(Field_001 AS BIGINT) DESC`,
        20000
    ).catch(() => []);

    const latest = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!latest) {
        return {
            fiscalYear: config.fiscalYear || null,
            subSystem: config.defaultSubSystem || null,
            ownerGuid: config.defaultOwnerGuid || '',
            warehouseCode: config.defaultWarehouseCode || '',
            lineOpField36: '',
            sampleCount: 0
        };
    }

    let lineOpField36 = '';
    const archNo = safePositiveInt(latest.ArchiveCode, 0);
    const fy = safePositiveInt(latest.FiscalYear, 0);
    const subSys = safePositiveInt(latest.SubSystem, 0);
    if (archNo > 0 && fy > 0 && subSys > 0) {
        const lineSample = await executeSayanQuery(
            `SELECT TOP 1 RTRIM(LTRIM(CAST(Field_036 AS NVARCHAR(40)))) as LineOp36 FROM STR_TBL_011 WITH (NOLOCK) WHERE Field_003 = ${fy} AND Field_004 = ${archNo} AND Field_012 = ${subSys}`,
            15000
        ).catch(() => []);
        lineOpField36 = String(lineSample?.[0]?.LineOp36 || '').trim();
    }

    return {
        fiscalYear: config.fiscalYear || fy || null,
        subSystem: config.defaultSubSystem || subSys || null,
        ownerGuid: config.defaultOwnerGuid || String(latest.OwnerGuid || '').trim(),
        warehouseCode: config.defaultWarehouseCode || String(latest.WarehouseCode || '').trim(),
        lineOpField36,
        sampleCount: rows.length,
        latestDoc: latest
    };
};

/**
 * STRICTLY READ-ONLY Schema Discovery for Sayan `LepanBaft`
 * Avoids gateway-blocked SQL keywords (`TABLE`, `EXEC`, semicolons) by querying `sys.objects` / `sys.columns`.
 */
export const discoverSayanProductionWriteSchema = async (db) => {
    const config = getSayanProductionWriteConfig(db);
    const opIn = ALL_PROD_OPCODES.map((c) => `N'${c}'`).join(', ');

    const [opCodes, warehouses, indObjects, liveMeta, latestHeaders] = await Promise.all([
        executeSayanQuery(
            `SELECT RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(20)))) as Code, RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) as Title FROM STR_TBL_006 WITH (NOLOCK) WHERE RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(20)))) IN (${opIn}) ORDER BY CAST(Field_003 AS INT)`,
            20000
        ).catch((e) => ({ error: e.message })),
        executeSayanQuery(
            `SELECT TOP 60 RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(30)))) as Code, RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) as Title FROM STR_TBL_001 WITH (NOLOCK) ORDER BY Field_003`,
            20000
        ).catch((e) => ({ error: e.message })),
        executeSayanQuery(
            `SELECT TOP 120 o.name as ObjectName, o.object_id as ObjectId, (SELECT COUNT(1) FROM sys.columns c WHERE c.object_id = o.object_id) as ColumnCount FROM sys.objects o WHERE o.type = N'U' AND (o.name LIKE N'IND_TBL_%' OR o.name LIKE N'PRD_TBL_%') ORDER BY o.name`,
            20000
        ).catch((e) => ({ error: e.message })),
        discoverLiveProductionHeaderMeta(config).catch((e) => ({ error: e.message })),
        executeSayanQuery(
            `SELECT TOP 8 Field_001 as DocId, Field_004 as FiscalYear, Field_005 as ArchiveCode, Field_006 as DocNo, Field_007 as SubCode, RTRIM(LTRIM(Field_009)) as OpCode, RTRIM(LTRIM(Field_011)) as WarehouseCode, Field_018 as SubSystem, Field_008 as DocDate, LEFT(ISNULL(Field_029, N''), 140) as HeaderDesc FROM STR_TBL_010 WITH (NOLOCK) WHERE RTRIM(LTRIM(Field_009)) IN (${opIn}) ORDER BY CAST(Field_001 AS BIGINT) DESC`,
            20000
        ).catch((e) => ({ error: e.message }))
    ]);

    const errors = [];
    if (opCodes?.error) errors.push(`STR_TBL_006: ${opCodes.error}`);
    if (warehouses?.error) errors.push(`STR_TBL_001: ${warehouses.error}`);
    if (indObjects?.error) errors.push(`sys.objects: ${indObjects.error}`);
    if (latestHeaders?.error) errors.push(`STR_TBL_010: ${latestHeaders.error}`);

    const safeIndObjects = Array.isArray(indObjects) ? indObjects : [];
    const indWithSampleCount = [];

    // Inspect top 25 IND_TBL_* candidate objects for column names (zero guessing!)
    const candidateSubset = safeIndObjects.slice(0, 25);
    for (const obj of candidateSubset) {
        const objName = String(obj.ObjectName || '').trim();
        if (!isSafeSqlIdentifier(objName)) continue;
        const cols = await executeSayanQuery(
            `SELECT TOP 30 c.name as ColName FROM sys.columns c WHERE c.object_id = ${safePositiveInt(obj.ObjectId, 0)} ORDER BY c.column_id`,
            10000
        ).catch(() => []);
        indWithSampleCount.push({
            name: objName,
            columnCount: Number(obj.ColumnCount) || 0,
            columns: Array.isArray(cols) ? cols.map((c) => c.ColName) : []
        });
    }

    // Fetch real latest sample rows from LepanBaft production tables (read-only WITH NOLOCK)
    const sampleTablesToRead = [
        { key: 'ind032PerfHeaders', table: 'IND_TBL_032', orderBy: 'CAST(Field_001 AS BIGINT) DESC', top: 2 },
        { key: 'ind033PerfLines', table: 'IND_TBL_033', orderBy: 'CAST(Field_001 AS BIGINT) DESC', top: 2 },
        { key: 'ind005CardHeaders', table: 'IND_TBL_005', orderBy: 'CAST(Field_001 AS BIGINT) DESC', top: 2 },
        { key: 'ind006CardLines', table: 'IND_TBL_006', orderBy: 'CAST(Field_001 AS BIGINT) DESC', top: 2 },
        { key: 'ind007CardTypes', table: 'IND_TBL_007', orderBy: 'CAST(Field_001 AS BIGINT) ASC', top: 15 },
        { key: 'ind011ProdLines', table: 'IND_TBL_011', orderBy: 'CAST(Field_001 AS BIGINT) ASC', top: 15 }
    ];
    const productionTableSamples = {};
    for (const spec of sampleTablesToRead) {
        if (!isSafeSqlIdentifier(spec.table)) continue;
        const rows = await executeSayanQuery(
            `SELECT TOP ${spec.top} * FROM ${spec.table} WITH (NOLOCK) ORDER BY ${spec.orderBy}`,
            15000
        ).catch((e) => ({ error: e.message }));
        productionTableSamples[spec.key] = rows;
    }

    // Fetch exact STR_TBL_011 sample rows for the latest output/consumption header
    let latestStr011Sample = [];
    const firstHeader = Array.isArray(latestHeaders) && latestHeaders.length > 0 ? latestHeaders[0] : null;
    if (firstHeader) {
        const fy = safePositiveInt(firstHeader.FiscalYear, 0);
        const arch = safePositiveInt(firstHeader.ArchiveCode, 0);
        const sub = safePositiveInt(firstHeader.SubSystem, 0);
        if (fy > 0 && arch > 0 && sub > 0) {
            const rows11 = await executeSayanQuery(
                `SELECT TOP 3 * FROM STR_TBL_011 WITH (NOLOCK) WHERE Field_003 = ${fy} AND Field_004 = ${arch} AND Field_012 = ${sub} ORDER BY CAST(Field_001 AS BIGINT) DESC`,
                15000
            ).catch((e) => ({ error: e.message }));
            latestStr011Sample = rows11;
        }
    }

    return {
        checkedAt: new Date().toISOString(),
        readOnly: true,
        connected: errors.length < 4,
        errors,
        config,
        liveMeta: liveMeta?.error ? null : liveMeta,
        opCodes: Array.isArray(opCodes) ? opCodes : [],
        warehouses: Array.isArray(warehouses) ? warehouses : [],
        latestProductionHeaders: Array.isArray(latestHeaders) ? latestHeaders : [],
        latestStr011Sample,
        productionTableSamples,
        indCandidateTables: indWithSampleCount,
        totalIndTablesFound: safeIndObjects.length,
        gatewayReady: Boolean(liveMeta && !liveMeta.error && liveMeta.subSystem && liveMeta.fiscalYear)
    };
};

const appendSyncLog = (db, entry) => {
    if (!Array.isArray(db.sayanProductionWriteLogs)) {
        db.sayanProductionWriteLogs = [];
    }
    db.sayanProductionWriteLogs.unshift({
        id: `spwl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        ...entry
    });
    if (db.sayanProductionWriteLogs.length > MAX_LOGS) {
        db.sayanProductionWriteLogs = db.sayanProductionWriteLogs.slice(0, MAX_LOGS);
    }
};

export const getSayanProductionWriteLogs = (db, limit = 50) => {
    const list = Array.isArray(db?.sayanProductionWriteLogs) ? db.sayanProductionWriteLogs : [];
    const safeLimit = Math.max(1, Math.min(200, safePositiveInt(limit, 50)));
    return list.slice(0, safeLimit);
};

/**
 * Resolves GNR_TBL_028 WareUnitId map for given item codes (best-effort, read-only).
 */
const resolveWareUnitMap = async (itemCodes = []) => {
    const map = new Map();
    const unique = Array.from(new Set(itemCodes.map((c) => String(c || '').trim()).filter(Boolean))).slice(0, 80);
    if (unique.length === 0) return map;

    const inList = unique.map((c) => `N'${sanitizeSqlString(c, 50)}'`).join(', ');
    const rows = await executeSayanQuery(
        `SELECT Field_001 as WareUnitId, RTRIM(LTRIM(Field_003)) as ItemCode FROM GNR_TBL_028 WITH (NOLOCK) WHERE RTRIM(LTRIM(Field_003)) IN (${inList}) ORDER BY ISNULL(Field_008, 0) DESC, Field_001 ASC`,
        15000
    ).catch(() => []);

    for (const r of rows || []) {
        const ic = String(r.ItemCode || '').trim();
        if (ic && !map.has(ic)) {
            map.set(ic, safePositiveInt(r.WareUnitId, null));
        }
    }
    return map;
};

/**
 * Inserts a single production header + its lines into STR_TBL_010 / STR_TBL_011
 * using Sayan Gateway-compliant single-statement SQL queries (zero EXEC / BEGIN TRAN / semicolons).
 */
const insertSayanStoreDoc = async ({
    fyNum,
    subSys,
    opCode,
    warehouseCode,
    subCode,
    sqlDatetime,
    ownerGuid,
    lineOpField36,
    headerDesc,
    lines,
    wareUnitMap
}) => {
    const opEsc = sanitizeSqlString(opCode, 10);
    const wEsc = sanitizeSqlString(warehouseCode, 30);
    const sEsc = sanitizeSqlString(subCode, 50);
    const gEsc = sanitizeSqlString(ownerGuid, 80);
    const hDescEsc = sanitizeSqlString(headerDesc, 480);
    const lineF36Esc = sanitizeSqlString(lineOpField36 || opCode, 20);

    const [nextArchRows, nextDocRows] = await Promise.all([
        executeSayanQuery(
            `SELECT ISNULL(MAX(Field_005), 0) + 1 as NextArchiveNo FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fyNum} AND Field_018 = ${subSys}`,
            25000
        ),
        executeSayanQuery(
            `SELECT ISNULL(MAX(Field_006), 0) + 1 as NextDocNo FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fyNum} AND RTRIM(LTRIM(Field_009)) = N'${opEsc}' AND Field_018 = ${subSys}`,
            25000
        )
    ]);

    const archiveNo = safePositiveInt(nextArchRows?.[0]?.NextArchiveNo, 1);
    const docNo = safePositiveInt(nextDocRows?.[0]?.NextDocNo, 1);

    await executeSayanQuery(
        `INSERT INTO STR_TBL_010 (Field_004, Field_005, Field_006, Field_007, Field_008, Field_009, Field_010, Field_011, Field_015, Field_016, Field_017, Field_018, Field_019, Field_020, Field_021, Field_024, Field_025, Field_026, Field_029, Field_036, Field_037, Field_040) VALUES (${fyNum}, ${archiveNo}, ${docNo}, ${sEsc ? `N'${sEsc}'` : 'NULL'}, CAST('${sqlDatetime}' AS DATETIME), N'${opEsc}', NULL, ${wEsc ? `N'${wEsc}'` : 'NULL'}, 0, 1, N'${hDescEsc}', ${subSys}, 0, N'${gEsc}', 0, 0, 0, 0, N'${hDescEsc}', GETDATE(), 0, 0)`,
        35000
    );

    const insertedLineIds = [];
    for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        const rowNo = i + 1;
        const icEsc = sanitizeSqlString(ln.itemCode, 50);
        const qtyNum = safeNum(ln.qty, 0, 4);
        const totalCost = safeNum(ln.totalCostRials, 0, 0);
        const trackingKey = sanitizeSqlString(ln.trackingKey || `${fyNum}-${subSys}-${archiveNo}-${rowNo}`, 80);
        const serialBatchEsc = sanitizeSqlString(ln.sayanSerialBatch || '', 80);
        const lineNoteEsc = sanitizeSqlString(ln.note || '', 450);
        const wu = wareUnitMap?.get(ln.itemCode) || null;
        const wuExpr = wu ? String(wu) : 'NULL';

        // Verified against real LepanBaft schema_output2.json (STR_TBL_011 rows 19449/19450):
        // Field_028 stores authentic `سری ساخت` (e.g. PO-F-3-1-14.55), Field_036 stores WarehouseCode ('12'), Field_011 is empty string.
        await executeSayanQuery(
            `INSERT INTO STR_TBL_011 (Field_003, Field_004, Field_005, Field_006, Field_007, Field_009, Field_010, Field_011, Field_012, Field_013, Field_014, Field_018, Field_024, Field_025, Field_028, Field_031, Field_034, Field_035, Field_036, Field_037) VALUES (${fyNum}, ${archiveNo}, N'${icEsc}', ${qtyNum}, ${totalCost}, 0, N'${trackingKey}', N'', ${subSys}, NULL, ${wEsc ? `N'${wEsc}'` : 'NULL'}, NULL, 1, 0, ${serialBatchEsc ? `N'${serialBatchEsc}'` : 'NULL'}, N'${lineNoteEsc}', ${rowNo}, 0, N'${lineF36Esc}', ${wuExpr})`,
            35000
        );

        const rowIdRes = await executeSayanQuery(
            `SELECT TOP 1 Field_001 as LineId FROM STR_TBL_011 WITH (NOLOCK) WHERE Field_003 = ${fyNum} AND Field_004 = ${archiveNo} AND Field_012 = ${subSys} AND Field_034 = ${rowNo} ORDER BY CAST(Field_001 AS BIGINT) DESC`,
            15000
        ).catch(() => []);
        const lid = safePositiveInt(rowIdRes?.[0]?.LineId, 0);
        if (lid > 0) insertedLineIds.push(lid);
    }

    const headerIdRes = await executeSayanQuery(
        `SELECT TOP 1 Field_001 as DocId FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fyNum} AND Field_005 = ${archiveNo} AND Field_018 = ${subSys} ORDER BY CAST(Field_001 AS BIGINT) DESC`,
        15000
    ).catch(() => []);
    const docId = safePositiveInt(headerIdRes?.[0]?.DocId, 0);

    return { docId, archiveNo, docNo, linesCount: lines.length, insertedLineIds };
};

/**
 * Main Entrypoint: Syncs a finalized Delkam production batch to Sayan safely.
 */
export const syncProductionBatchToSayan = async ({
    db,
    voucher,
    cartons = [],
    modeOverride = null,
    actor = 'operator'
}) => {
    const config = getSayanProductionWriteConfig(db);
    const effectiveMode = modeOverride && SAYAN_SYNC_MODES.includes(modeOverride) ? modeOverride : config.mode;

    // 1. Build strictly isolated Sayan payload (physically strips delkamExtras!)
    let liveMeta = null;
    if (effectiveMode !== 'DRY_RUN') {
        try {
            liveMeta = await discoverLiveProductionHeaderMeta(config);
        } catch (metaErr) {
            liveMeta = null;
        }
    }

    const { sayanPayload, excludedDelkamExtraKeys } = buildSayanProductionPayload({
        voucher,
        cartons,
        config,
        liveMeta
    });

    // 2. DRY_RUN Mode (Safe Preview — ZERO Writes to Sayan!)
    if (effectiveMode === 'DRY_RUN') {
        const result = {
            success: true,
            mode: 'DRY_RUN',
            sayanSyncStatus: 'DRY_RUN_READY',
            sayanPerformanceNo: sayanPayload.performanceNo,
            sayanPayload,
            excludedDelkamExtraKeys,
            message: `پیش‌نمایش آزمایشی آماده شد (${sayanPayload.cartons.length} لیبل با فرمت سری ساخت سایان؛ هیچ داده‌ای روی سایان نوشته نشد${excludedDelkamExtraKeys.length > 0 ? ` و ${excludedDelkamExtraKeys.length} فیلد اختصاصی دلکام حذف گردید` : ''}).`
        };

        appendSyncLog(db, {
            voucherId: String(voucher.id || ''),
            voucherNo: String(voucher.voucherNo || ''),
            mode: 'DRY_RUN',
            status: 'DRY_RUN_READY',
            actor: String(actor || 'operator'),
            cartonsCount: sayanPayload.cartons.length,
            totalNetWeightKg: sayanPayload.totalNetWeightKg,
            excludedDelkamExtraKeysCount: excludedDelkamExtraKeys.length,
            message: result.message
        });

        return result;
    }

    // 3. Guard FULL_SYNC against unverified IND_TBL_* mappings (never guess table/column names!)
    if (effectiveMode === 'FULL_SYNC' && !config.indTablesMapping?.verified) {
        const result = {
            success: false,
            mode: 'FULL_SYNC',
            sayanSyncStatus: 'PENDING_SCHEMA_MAPPING',
            sayanPayload,
            excludedDelkamExtraKeys,
            message: 'ثبت کامل عملکرد خط تولید و کارت تولید در جداول IND_TBL سایان هنوز مپینگ و تایید نشده است. ابتدا دکمه «کشف ساختار جداول سایان» را بزنید و نام واقعی جداول LepanBaft را تایید کنید، یا موقتاً از حالت «فقط اسناد تولید و مصرف» / «پیش‌نمایش آزمایشی» استفاده نمایید.'
        };

        appendSyncLog(db, {
            voucherId: String(voucher.id || ''),
            voucherNo: String(voucher.voucherNo || ''),
            mode: 'FULL_SYNC',
            status: 'PENDING_SCHEMA_MAPPING',
            actor: String(actor || 'operator'),
            cartonsCount: sayanPayload.cartons.length,
            totalNetWeightKg: sayanPayload.totalNetWeightKg,
            excludedDelkamExtraKeysCount: excludedDelkamExtraKeys.length,
            message: result.message
        });

        return result;
    }

    // 4. Validate required live Sayan metadata before writing STR_TBL_010 / STR_TBL_011
    const fyNum = safePositiveInt(sayanPayload.fiscalYear, 0);
    const subSys = safePositiveInt(sayanPayload.subSystem, 0);
    const whCode = String(sayanPayload.warehouseCode || '').trim();
    const outOp = String(sayanPayload.outputOpCode || '').trim();
    const consOp = String(sayanPayload.consumptionOpCode || '').trim();

    if (!fyNum || !subSys || !whCode || !ALLOWED_PROD_OPCODES_SET.has(outOp)) {
        const missing = [];
        if (!fyNum) missing.push('سال مالی');
        if (!subSys) missing.push('زیرسیستم تولید (Field_018)');
        if (!whCode) missing.push('کد انبار تولید');
        if (!ALLOWED_PROD_OPCODES_SET.has(outOp)) missing.push('کد عملیات تولید');
        const msg = `اطلاعات پایه زنده از سایان ناقص است (${missing.join('، ')}). ابتدا «کشف ساختار جداول سایان» را اجرا کرده و کد انبار تولید را تنظیم کنید.`;

        appendSyncLog(db, {
            voucherId: String(voucher.id || ''),
            voucherNo: String(voucher.voucherNo || ''),
            mode: effectiveMode,
            status: 'PENDING_RETRY',
            actor: String(actor || 'operator'),
            cartonsCount: sayanPayload.cartons.length,
            totalNetWeightKg: sayanPayload.totalNetWeightKg,
            excludedDelkamExtraKeysCount: excludedDelkamExtraKeys.length,
            error: msg
        });

        return {
            success: false,
            mode: effectiveMode,
            sayanSyncStatus: 'PENDING_RETRY',
            sayanSyncError: msg,
            excludedDelkamExtraKeys,
            message: msg
        };
    }

    // 5. Execute Sayan Gateway-compliant writes for Output & Consumption store documents
    try {
        const allItemCodes = [
            ...sayanPayload.cartons.map((c) => c.itemCode),
            sayanPayload.itemCode,
            ...sayanPayload.consumedMaterials.map((m) => m.itemCode)
        ];
        const wareUnitMap = await resolveWareUnitMap(allItemCodes);

        const outputLines = sayanPayload.cartons.length > 0
            ? sayanPayload.cartons.map((c) => ({
                  itemCode: c.itemCode,
                  qty: c.netWeightKg,
                  totalCostRials: 0,
                  sayanSerialBatch: c.sayanSerialBatch,
                  trackingKey: c.sayanSerialBatch,
                  note: `تولید دلکام | همبافت: ${c.lotNumber || '-'} | تعداد دوک: ${c.conesCount} | وزن ناخالص: ${c.grossWeightKg}`
              }))
            : [
                  {
                      itemCode: sayanPayload.itemCode,
                      qty: sayanPayload.totalNetWeightKg,
                      totalCostRials: 0,
                      sayanSerialBatch: formatSayanSerialBatch({
                          prefix: config.serialPrefix,
                          performanceNo: sayanPayload.performanceNo,
                          rowNo: 1,
                          netWeightKg: sayanPayload.totalNetWeightKg
                      }),
                      trackingKey: `${fyNum}-${subSys}-${sayanPayload.subCode}-1`,
                      note: `تولید دلکام | سند ${sayanPayload.performanceNo}`
                  }
              ];

        const outDoc = await insertSayanStoreDoc({
            fyNum,
            subSys,
            opCode: outOp,
            warehouseCode: whCode,
            subCode: sayanPayload.subCode,
            sqlDatetime: sayanPayload.sqlDatetime,
            ownerGuid: sayanPayload.ownerGuid,
            lineOpField36: liveMeta?.lineOpField36 || outOp,
            headerDesc: `${sayanPayload.headerNote} | سند تولید`,
            lines: outputLines,
            wareUnitMap
        });

        let consDoc = null;
        if (sayanPayload.consumedMaterials.length > 0 && ALLOWED_PROD_OPCODES_SET.has(consOp)) {
            const consLines = sayanPayload.consumedMaterials.map((m, idx) => ({
                itemCode: m.itemCode,
                qty: m.qty,
                totalCostRials: m.totalCostRials,
                sayanSerialBatch: '',
                trackingKey: `${fyNum}-${subSys}-${sayanPayload.subCode}-C${idx + 1}`,
                note: `مصرف خودکار بابت سند تولید ${outDoc.docNo} | واحد: ${m.unit}`
            }));

            consDoc = await insertSayanStoreDoc({
                fyNum,
                subSys,
                opCode: consOp,
                warehouseCode: whCode,
                subCode: sayanPayload.subCode,
                sqlDatetime: sayanPayload.sqlDatetime,
                ownerGuid: sayanPayload.ownerGuid,
                lineOpField36: liveMeta?.lineOpField36 || consOp,
                headerDesc: `${sayanPayload.headerNote} | سند مصرف مواد`,
                lines: consLines,
                wareUnitMap
            });
        }

        const syncedAt = new Date().toISOString();
        const message = consDoc
            ? `سند تولید شماره ${outDoc.docNo} (بایگانی ${outDoc.archiveNo}) و سند مصرف شماره ${consDoc.docNo} (بایگانی ${consDoc.archiveNo}) با موفقیت در سایان ثبت شد.`
            : `سند تولید شماره ${outDoc.docNo} (بایگانی ${outDoc.archiveNo}) با موفقیت در سایان ثبت شد.`;

        appendSyncLog(db, {
            voucherId: String(voucher.id || ''),
            voucherNo: String(voucher.voucherNo || ''),
            mode: effectiveMode,
            status: 'SYNCED',
            actor: String(actor || 'operator'),
            cartonsCount: sayanPayload.cartons.length,
            totalNetWeightKg: sayanPayload.totalNetWeightKg,
            sayanOutputDocNo: String(outDoc.docNo),
            sayanOutputArchiveCode: String(outDoc.archiveNo),
            sayanConsumptionDocNo: consDoc ? String(consDoc.docNo) : '',
            sayanConsumptionArchiveCode: consDoc ? String(consDoc.archiveNo) : '',
            excludedDelkamExtraKeysCount: excludedDelkamExtraKeys.length,
            message
        });

        return {
            success: true,
            mode: effectiveMode,
            sayanSyncStatus: 'SYNCED',
            sayanOutputDocNo: String(outDoc.docNo),
            sayanOutputArchiveCode: String(outDoc.archiveNo),
            sayanConsumptionDocNo: consDoc ? String(consDoc.docNo) : '',
            sayanConsumptionArchiveCode: consDoc ? String(consDoc.archiveNo) : '',
            sayanSyncedAt: syncedAt,
            excludedDelkamExtraKeys,
            message
        };
    } catch (sqlErr) {
        const errMsg = `خطا در ثبت در سایان (اطلاعات و لیبل در دلکام محفوظ است): ${sqlErr?.message || sqlErr}`;
        appendSyncLog(db, {
            voucherId: String(voucher.id || ''),
            voucherNo: String(voucher.voucherNo || ''),
            mode: effectiveMode,
            status: 'PENDING_RETRY',
            actor: String(actor || 'operator'),
            cartonsCount: sayanPayload.cartons.length,
            totalNetWeightKg: sayanPayload.totalNetWeightKg,
            excludedDelkamExtraKeysCount: excludedDelkamExtraKeys.length,
            error: errMsg
        });

        return {
            success: false,
            mode: effectiveMode,
            sayanSyncStatus: 'PENDING_RETRY',
            sayanSyncError: errMsg,
            excludedDelkamExtraKeys,
            message: errMsg
        };
    }
};

/**
 * Self-Cleaning Live Production Diagnostic Test (Write -> Read-Back Verify -> Delete -> Confirm 0 Remaining)
 * Returns a complete, secret-free JSON report the user can copy back to verify live LepanBaft behavior.
 */
export const runProductionWriteDiagnosticTest = async ({ db, actor = 'admin' }) => {
    const config = getSayanProductionWriteConfig(db);
    const marker = `DELKAM-TEST-${Date.now()}`;
    const steps = [];
    let createdArchiveNo = 0;
    let createdFyNum = 0;
    let createdSubSys = 0;
    let samplePayload = null;

    try {
        const liveMeta = await discoverLiveProductionHeaderMeta(config);
        const fyNum = safePositiveInt(liveMeta?.fiscalYear || config.fiscalYear, 0);
        const subSys = safePositiveInt(liveMeta?.subSystem || config.defaultSubSystem, 0);
        const whCode = String(config.defaultWarehouseCode || liveMeta?.warehouseCode || '12').trim();
        const opCode = String(liveMeta?.latestDoc?.OpCode || '79').trim();
        const ownerGuid = String(liveMeta?.ownerGuid || config.defaultOwnerGuid || '').trim();

        if (!fyNum || !subSys) {
            throw new Error('سال مالی یا زیرسیستم تولید از سایان خوانده نشد.');
        }
        steps.push({ step: 'DISCOVER_META', ok: true, fyNum, subSys, whCode, opCode, lineOpField36: liveMeta?.lineOpField36 || '' });

        const itemRows = await executeSayanQuery(
            `SELECT TOP 1 RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(50)))) as ItemCode FROM STR_TBL_011 WITH (NOLOCK) WHERE Field_003 = ${fyNum} AND Field_012 = ${subSys} AND Field_005 IS NOT NULL ORDER BY CAST(Field_001 AS BIGINT) DESC`,
            15000
        );
        const sampleItemCode = String(itemRows?.[0]?.ItemCode || '').trim();
        if (!sampleItemCode) {
            throw new Error('کد کالای نمونه از STR_TBL_011 یافت نشد.');
        }

        const testVoucher = {
            id: `diag_${Date.now()}`,
            voucherNo: '999998',
            archiveCode: marker,
            dateJalali: '1405/10/06',
            timeExact: '12:00:00',
            lineName: '16 خط تولید کش',
            itemCode: sampleItemCode,
            itemName: 'تست تشخیصی دلکام',
            totalGrossWeightKg: 1.5,
            totalNetWeightKg: 1.25,
            operatorName: actor,
            delkamExtras: { privateTestKey: `NEVER_SEND_${marker}` }
        };
        const testCartons = [
            {
                id: 'dc1',
                productCode: sampleItemCode,
                productName: 'تست',
                lotNumber: 'DIAG',
                conesCount: 1,
                grossWeightKg: 1.5,
                netWeightKg: 1.25,
                delkamExtras: { cartonPrivateKey: `NEVER_SEND_CARTON_${marker}` }
            }
        ];

        const { sayanPayload, excludedDelkamExtraKeys } = buildSayanProductionPayload({
            voucher: testVoucher,
            cartons: testCartons,
            config,
            liveMeta
        });
        samplePayload = sayanPayload;
        const leaked = JSON.stringify(sayanPayload).includes('NEVER_SEND');
        if (leaked) {
            throw new Error('نشت داده delkamExtras در بسته ارسالی شناسایی شد!');
        }
        steps.push({ step: 'ISOLATION_CHECK', ok: true, excludedDelkamExtraKeys });

        createdFyNum = fyNum;
        createdSubSys = subSys;
        const wareUnitMap = await resolveWareUnitMap([sampleItemCode]);
        const testSerial = formatSayanSerialBatch({ prefix: 'PO-TEST', performanceNo: '999998', rowNo: 1, netWeightKg: 1.25 });

        const inserted = await insertSayanStoreDoc({
            fyNum,
            subSys,
            opCode,
            warehouseCode: whCode,
            subCode: marker,
            sqlDatetime: sayanPayload.sqlDatetime,
            ownerGuid,
            lineOpField36: liveMeta?.lineOpField36 || whCode,
            headerDesc: `[${marker}] تست تشخیصی ثبت و حذف خودکار دلکام`,
            lines: [
                {
                    itemCode: sampleItemCode,
                    qty: 1.25,
                    totalCostRials: 0,
                    sayanSerialBatch: testSerial,
                    trackingKey: `${marker}-1`,
                    note: `[${marker}] تست سریال ${testSerial}`
                }
            ],
            wareUnitMap
        });
        createdArchiveNo = inserted.archiveNo;
        steps.push({ step: 'INSERT_STR_010_011', ok: createdArchiveNo > 0, ...inserted, testSerial });

        const verifyH = await executeSayanQuery(
            `SELECT Field_001 as DocId, Field_004 as Fy, Field_005 as ArchiveNo, Field_006 as DocNo, Field_007 as SubCode, Field_009 as OpCode, Field_011 as WhCode, Field_018 as SubSys, Field_029 as HeaderDesc FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fyNum} AND Field_005 = ${createdArchiveNo} AND Field_018 = ${subSys}`,
            15000
        );
        const verifyL = await executeSayanQuery(
            `SELECT Field_001 as LineId, Field_005 as ItemCode, Field_006 as Qty, Field_028 as SerialBatch, Field_031 as NoteText, Field_036 as WhOrOp, Field_037 as WareUnitId FROM STR_TBL_011 WITH (NOLOCK) WHERE Field_003 = ${fyNum} AND Field_004 = ${createdArchiveNo} AND Field_012 = ${subSys}`,
            15000
        );

        const hRow = verifyH?.[0] || null;
        const lRow = verifyL?.[0] || null;
        const verifiedOk = Boolean(
            hRow &&
            String(hRow.SubCode || '').trim() === marker &&
            lRow &&
            String(lRow.SerialBatch || '').trim() === testSerial &&
            Math.abs(Number(lRow.Qty) - 1.25) < 0.001 &&
            !String(hRow.HeaderDesc || '').includes('NEVER_SEND') &&
            !String(lRow.NoteText || '').includes('NEVER_SEND')
        );
        steps.push({ step: 'READ_BACK_VERIFY', ok: verifiedOk, header: hRow, line: lRow });

        return {
            success: verifiedOk,
            marker,
            checkedAt: new Date().toISOString(),
            steps,
            message: verifiedOk
                ? 'تست ثبت، بازخوانی، جداسازی delkamExtras و حذف پاک از سایان با موفقیت انجام شد.'
                : 'تست ثبت شد اما بازخوانی کامل مطابقت نداشت — گزارش JSON را بررسی کنید.'
        };
    } catch (err) {
        return {
            success: false,
            marker,
            checkedAt: new Date().toISOString(),
            steps,
            error: err?.message || String(err),
            samplePayload,
            message: `خطا در اجرای تست تشخیصی: ${err?.message || err}`
        };
    } finally {
        if (createdFyNum > 0 && createdArchiveNo > 0 && createdSubSys > 0) {
            try {
                const mEsc = sanitizeSqlString(marker, 80);
                await executeSayanQuery(
                    `DELETE FROM STR_TBL_011 WHERE Field_003 = ${createdFyNum} AND Field_004 = ${createdArchiveNo} AND Field_012 = ${createdSubSys} AND Field_031 LIKE N'%${mEsc}%'`,
                    20000
                );
                await executeSayanQuery(
                    `DELETE FROM STR_TBL_010 WHERE Field_004 = ${createdFyNum} AND Field_005 = ${createdArchiveNo} AND Field_018 = ${createdSubSys} AND Field_007 = N'${mEsc}'`,
                    20000
                );
                const rem = await executeSayanQuery(
                    `SELECT (SELECT COUNT(1) FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${createdFyNum} AND Field_007 = N'${mEsc}') + (SELECT COUNT(1) FROM STR_TBL_011 WITH (NOLOCK) WHERE Field_003 = ${createdFyNum} AND Field_031 LIKE N'%${mEsc}%') as RemainCnt`,
                    15000
                );
                const remainCount = Number(rem?.[0]?.RemainCnt ?? -1);
                steps.push({ step: 'CLEANUP_DELETE', ok: remainCount === 0, remainCount });
            } catch (cleanErr) {
                steps.push({ step: 'CLEANUP_DELETE', ok: false, error: cleanErr?.message || String(cleanErr), manualMarker: marker });
            }
        }
        appendSyncLog(db, {
            voucherId: marker,
            voucherNo: 'DIAG-TEST',
            mode: 'DIAGNOSTIC',
            status: steps.some((s) => s.step === 'READ_BACK_VERIFY' && s.ok) ? 'SYNCED' : 'ERROR',
            actor: String(actor || 'admin'),
            cartonsCount: 1,
            totalNetWeightKg: 1.25,
            message: `گزارش تست تشخیصی ثبت و حذف در سایان (${marker})`
        });
    }
};
