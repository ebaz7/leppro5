import { getDb, saveDb } from './db-manager.js';
import { querySayanDirect } from './sayan-parts-service.js';
import {
  getFyCodeForGregorianDate,
  getTodayTehranGregorian,
  gregorianToShamsiStr
} from './sayan-goods-turnover-service.js';
import {
  isGuidLike,
  isValidSayanItemCode,
  isValidSayanItemName,
  isDefaultTemplateSeedProductionLine,
  isDefaultTemplateSeedProductionVoucher,
  isDefaultTemplateSeedProductionOrder,
  isDefaultTemplateSeedBom,
  prunePollutedAndUnusedSeedData
} from './erp-state-sanitizer.js';
import { buildSayanFormulaGraph } from './sayan-formula-parser.js';

/**
 * Sayan Production (برنامه‌ریزی و تولید) -> Delkam Industrial Accounting ERP
 * Stage-1 Full Converter + Unified Single-Stage Card Consolidator + Live Incremental Auto-Sync Engine.
 *
 * Strictly READ-ONLY against Sayan SQL Server (never modifies Sayan tables or Sayan Reports).
 * Dynamically discovers ALL real production operations from STR_TBL_006 & STR_TBL_010,
 * resolves the exact active fiscal year in Sayan without dropping valid docs,
 * purges legacy template seed lines/vouchers (PL-01..PL-04 / TMT-01 / مهندس اکبری...) on fresh reset,
 * and builds 100% authentic production lines, unified cards, orders, and verified BOMs from Sayan.
 */

export const SAYAN_PRODUCTION_OP_DEFS = {
  '60': { code: '60', title: 'درخواست مواد', kind: 'MATERIAL_REQUEST', lineKey: null, direction: 0 },
  '61': { code: '61', title: 'سند تولید کارت POY', kind: 'OUTPUT', lineKey: 'POY', direction: 1 },
  '62': { code: '62', title: 'سند مصرف کارت POY', kind: 'CONSUMPTION', lineKey: 'POY', direction: -1 },
  '63': { code: '63', title: 'اعلامیه ضایعات', kind: 'WASTE', lineKey: null, direction: 1 },
  '65': { code: '65', title: 'تحویل کالای تولید شده به انبار', kind: 'DELIVERY', lineKey: null, direction: -1 },
  '67': { code: '67', title: 'سند تولید کارت DTY', kind: 'OUTPUT', lineKey: 'DTY', direction: 1 },
  '68': { code: '68', title: 'سند مصرف کارت DTY', kind: 'CONSUMPTION', lineKey: 'DTY', direction: -1 },
  '70': { code: '70', title: 'سند تولید کارت شوایتر', kind: 'OUTPUT', lineKey: 'SCHWEITER', direction: 1 },
  '71': { code: '71', title: 'سند مصرف کارت شوایتر', kind: 'CONSUMPTION', lineKey: 'SCHWEITER', direction: -1 },
  '73': { code: '73', title: 'سند تولید کارت اسپاندکس', kind: 'OUTPUT', lineKey: 'SPANDEX', direction: 1 },
  '74': { code: '74', title: 'سند مصرف کارت اسپاندکس', kind: 'CONSUMPTION', lineKey: 'SPANDEX', direction: -1 },
  '76': { code: '76', title: 'سند تولید کارت ساپورت', kind: 'OUTPUT', lineKey: 'SUPPORT', direction: 1 },
  '77': { code: '77', title: 'سند مصرف کارت ساپورت', kind: 'CONSUMPTION', lineKey: 'SUPPORT', direction: -1 },
  '79': { code: '79', title: 'سند تولید کارت کش', kind: 'OUTPUT', lineKey: 'ELASTIC', direction: 1 },
  '80': { code: '80', title: 'سند مصرف کارت کش', kind: 'CONSUMPTION', lineKey: 'ELASTIC', direction: -1 }
};

export const SAYAN_PRODUCTION_OP_CODES = Object.keys(SAYAN_PRODUCTION_OP_DEFS);

const NON_PRODUCTION_OP_CODES = new Set([
  '1', '2', '3', '4', '5', '6', '7', '8', '9',
  '10', '11', '12', '13', '14', '15', '16', '17', '18', '19',
  '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30',
  '40', '41', '42', '50', '51', '52', '57'
]);

const NON_PRODUCTION_TITLE_KEYWORDS = [
  'فاکتور فروش',
  'برگشت از فروش',
  'حواله فروش',
  'پیش فاکتور',
  'سفارش فروش',
  'فاکتور خرید',
  'رسید خرید',
  'برگشت از خرید',
  'سفارش خرید',
  'موجودی اول دوره',
  'اول دوره',
  'انتقال بین انبار',
  'تعدیل',
  'انبارگردانی',
  'امانی'
];

const PRODUCTION_TITLE_KEYWORDS = [
  'تولید',
  'کارت',
  'مصرف',
  'ضایعات',
  'پرت',
  'تحویل کالای تولید',
  'درخواست مواد',
  'بسته‌بندی',
  'بسته بندی',
  'بافندگی',
  'تابندگی',
  'تکسچره',
  'تکسچرایز',
  'رنگرزی',
  'چله',
  'اسپاندکس',
  'شوایتر',
  'ساپورت',
  'قیطان',
  'لاکرا',
  'poy',
  'dty',
  'fdy'
];

export const CANONICAL_SAYAN_PRODUCTION_LINES = {
  POY: {
    id: 'pl_sayan_poy',
    code: 'SY-POY',
    name: 'خط تولید POY',
    referencePrefix: 'POY',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  },
  DTY: {
    id: 'pl_sayan_dty',
    code: 'SY-DTY',
    name: 'خط تولید DTY',
    referencePrefix: 'DTY',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  },
  SCHWEITER: {
    id: 'pl_sayan_sch',
    code: 'SY-SCH',
    name: 'خط تولید شوایتر',
    referencePrefix: 'SCH',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  },
  SPANDEX: {
    id: 'pl_sayan_spx',
    code: 'SY-SPX',
    name: 'خط تولید اسپاندکس (کاور)',
    referencePrefix: 'SPX',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  },
  SUPPORT: {
    id: 'pl_sayan_sup',
    code: 'SY-SUP',
    name: 'خط تولید ساپورت (اسپاندکس جوشی)',
    referencePrefix: 'SUP',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  },
  ELASTIC: {
    id: 'pl_sayan_ksh',
    code: 'SY-KSH',
    name: 'خط تولید کش',
    referencePrefix: 'KSH',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  },
  GENERAL: {
    id: 'pl_sayan_gen',
    code: 'SY-PRD',
    name: 'عملیات عمومی تولید سایان',
    referencePrefix: 'PRD',
    machineType: '',
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    notes: ''
  }
};

const toEnDigits = (s) =>
  String(s ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const normalizePersian = (s) =>
  toEnDigits(String(s ?? ''))
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());
const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

const sanitizeSqlOpCode = (raw) => {
  const c = toEnDigits(safeTrim(raw));
  return /^[0-9A-Za-z_-]{1,16}$/.test(c) ? c : '';
};

const yieldEventLoop = () => new Promise((resolve) => setImmediate(resolve));
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DISCOVERY_CACHE_TTL_MS = 10 * 60 * 1000;
const linesDiscoveryCache = new Map(); // cacheKey -> { expiresAt, value }
const bomsDiscoveryCache = new Map();  // cacheKey -> { expiresAt, value }

const getSayanDiscoveryCacheKey = (db) => {
  const s = db?.settings || {};
  return String(s.sayanApiUrl || process.env.SAYAN_API_URL || 'default').trim().toLowerCase();
};

const runWithConcurrency = async (items, concurrency, workerFn) => {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  const limit = Math.max(1, Math.min(concurrency || 4, list.length || 1));
  let cursor = 0;
  const workers = [];
  for (let w = 0; w < limit; w++) {
    workers.push((async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= list.length) break;
        try {
          results[idx] = await workerFn(list[idx], idx);
        } catch {
          results[idx] = null;
        }
      }
    })());
  }
  await Promise.all(workers);
  return results;
};

const isRetryableSayanError = (err) => {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.name === 'TimeoutError' ||
    err?.name === 'AbortError' ||
    msg.includes('مهلت زمان') ||
    msg.includes('429') ||
    msg.includes('too many') ||
    msg.includes('rate') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('abort') ||
    msg.includes('econnreset') ||
    msg.includes('socket hang up') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504')
  );
};

const querySayanSafe = async (db, sql, timeoutMs = 45000, maxAttempts = 3) => {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await querySayanDirect(db, sql, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isRetryableSayanError(err)) {
        await sleepMs(1500 * attempt);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
};

const getShamsiYearForFyCode = (fyCode) => {
  const n = parseInt(toEnDigits(String(fyCode || '')).trim(), 10);
  if (Number.isInteger(n) && n >= 1 && n <= 30) {
    return String(1401 + n);
  }
  const todayFy = getFyCodeForGregorianDate(getTodayTehranGregorian());
  return String(1401 + todayFy);
};

const extractShamsiYear = (dateJalali = '') => {
  const m = toEnDigits(String(dateJalali || '')).match(/^(1[34]\d{2})\//);
  return m ? m[1] : '';
};

const formatDateTimeFromSayan = (rawDate) => {
  if (!rawDate) return { dateJalali: '', timeExact: '00:00:00' };
  const s = String(rawDate).trim();
  let dateJalali = '';
  let timeExact = '00:00:00';

  const timeMatch = s.match(/(\d{2}:\d{2}:\d{2})/);
  if (timeMatch) {
    timeExact = timeMatch[1];
  }

  const jalaliMatch = toEnDigits(s).match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
  if (jalaliMatch && Number(jalaliMatch[1]) >= 1300 && Number(jalaliMatch[1]) <= 1500) {
    dateJalali = `${jalaliMatch[1]}/${jalaliMatch[2].padStart(2, '0')}/${jalaliMatch[3].padStart(2, '0')}`;
    return { dateJalali, timeExact };
  }

  try {
    const shamsi = gregorianToShamsiStr(s);
    if (shamsi) {
      dateJalali = toEnDigits(shamsi);
    }
  } catch {
    // fallback below
  }

  if (!dateJalali) {
    try {
      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) {
        dateJalali = toEnDigits(
          new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
          }).format(d)
        );
      }
    } catch {
      dateJalali = '';
    }
  }
  return { dateJalali, timeExact };
};

/**
 * Classifies a Sayan STR_TBL_006 operation row as a real production operation or non-production.
 * Discovers ALL production operations dynamically (not limited to the old hardcoded 15 codes).
 */
export const classifySayanProductionOp = (rawOpCode, rawTitle = '', rawDirection = 0, usedInProdWarehouse = false) => {
  const code = sanitizeSqlOpCode(rawOpCode);
  if (!code) return null;

  const title = safeTrim(rawTitle);
  const titleNorm = normalizePersian(title);
  const titleLower = titleNorm.toLowerCase();
  const dir = safeNum(rawDirection, 0);

  // Known canonical production operations always qualify
  if (SAYAN_PRODUCTION_OP_DEFS[code]) {
    const base = SAYAN_PRODUCTION_OP_DEFS[code];
    return {
      ...base,
      title: title || base.title,
      direction: dir !== 0 ? dir : base.direction,
      discoveredFromSayan: true
    };
  }

  // Strictly exclude pure sales/purchase/opening/inter-warehouse operations
  if (NON_PRODUCTION_OP_CODES.has(code)) return null;
  if (titleNorm && NON_PRODUCTION_TITLE_KEYWORDS.some((kw) => titleNorm.includes(normalizePersian(kw)))) {
    return null;
  }

  const numCode = parseInt(code, 10);
  const isProdCodeRange = Number.isInteger(numCode) && numCode >= 60 && numCode <= 199;
  const hasProdKeyword = titleLower
    ? PRODUCTION_TITLE_KEYWORDS.some((kw) => titleLower.includes(normalizePersian(kw).toLowerCase()))
    : false;

  if (!isProdCodeRange && !hasProdKeyword && !usedInProdWarehouse) {
    return null;
  }

  // Infer kind from authentic Persian operation title & direction
  let kind = 'OTHER';
  if (titleNorm.includes('ضایعات') || titleNorm.includes('پرت')) {
    kind = 'WASTE';
  } else if (titleNorm.includes('تحویل') && titleNorm.includes('انبار')) {
    kind = 'DELIVERY';
  } else if (titleNorm.includes('درخواست مواد') || (titleNorm.includes('درخواست') && !titleNorm.includes('تولید'))) {
    kind = 'MATERIAL_REQUEST';
  } else if (titleNorm.includes('مصرف') || titleNorm.includes('برگشت مواد') || dir === -1 || dir === 2) {
    kind = 'CONSUMPTION';
  } else if (titleNorm.includes('تولید') || titleNorm.includes('کارت') || dir === 1) {
    kind = 'OUTPUT';
  } else if (usedInProdWarehouse) {
    kind = dir === -1 || dir === 2 ? 'CONSUMPTION' : 'OUTPUT';
  }

  // Infer canonical lineKey OR derive a real dynamic Sayan line key from the authentic Sayan op title
  let lineKey = null;
  let dynamicLineName = '';
  if (kind === 'OUTPUT' || kind === 'CONSUMPTION') {
    if (/poy/i.test(titleLower)) lineKey = 'POY';
    else if (/dty/i.test(titleLower)) lineKey = 'DTY';
    else if (titleNorm.includes('شوایتر')) lineKey = 'SCHWEITER';
    else if (titleNorm.includes('ساپورت') || titleNorm.includes('جوشی')) lineKey = 'SUPPORT';
    else if (titleNorm.includes('اسپاندکس') || titleNorm.includes('کاور')) lineKey = 'SPANDEX';
    else if (titleNorm.includes('کش') || titleNorm.includes('قیطان')) lineKey = 'ELASTIC';
    else {
      // Strip standard prefixes ("سند تولید کارت", "سند مصرف کارت", "رسید تولید", ...) to extract authentic line name
      const stripped = titleNorm
        .replace(/^(?:سند|برگه|رسید|حواله|کارت)\s+/g, '')
        .replace(/^(?:تولید|مصرف|برگشت)\s+/g, '')
        .replace(/^(?:کارت|خط|سالن|ماشین|بخش)\s+/g, '')
        .trim();
      if (stripped && stripped.length >= 2 && stripped !== 'تولید' && stripped !== 'مصرف') {
        const slug = stripped
          .replace(/[^0-9A-Za-z\u0600-\u06FF]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32);
        lineKey = `DYN_${slug || code}`;
        dynamicLineName = stripped.startsWith('خط ') ? stripped : `خط تولید ${stripped}`;
      } else {
        lineKey = `DYN_OP_${code}`;
        dynamicLineName = title || `خط تولید (عملیات ${code})`;
      }
    }
  }

  return {
    code,
    title: title || `عملیات تولید ${code}`,
    kind,
    lineKey,
    dynamicLineName,
    direction: dir !== 0 ? dir : kind === 'CONSUMPTION' || kind === 'DELIVERY' ? -1 : kind === 'OUTPUT' ? 1 : 0,
    discoveredFromSayan: true
  };
};

/**
 * Extracts canonical Sayan Production Card number from Reference / Notes text
 * e.g. "کارت تولید شماره 299739" -> "299739"
 */
export const extractSayanProductionCardNo = (referenceText = '', notesText = '') => {
  const combined = toEnDigits(`${safeTrim(referenceText)} ${safeTrim(notesText)}`);
  if (!combined) return '';
  const m1 = combined.match(/کارت\s*تولید\s*(?:شماره|ش)?\s*[:#-]?\s*(\d{3,12})/);
  if (m1) return m1[1];
  const m2 = combined.match(/(?:card|prd|کارت)\s*[:#-]?\s*(\d{4,12})/i);
  if (m2) return m2[1];
  return '';
};

const inferLineKeyFromItemOrOp = (opCode, itemCode = '', itemName = '', opMetaByCode = null) => {
  const opDef = (opMetaByCode && opMetaByCode.get(opCode)) || SAYAN_PRODUCTION_OP_DEFS[opCode];
  if (opDef?.lineKey) return opDef.lineKey;
  const code = toEnDigits(itemCode).replace(/[^0-9]/g, '');
  const name = safeTrim(itemName);
  if (code.startsWith('0401') || name.includes('کاور') || (name.includes('اسپاندکس') && !name.includes('جوش'))) return 'SPANDEX';
  if (code.startsWith('0402') || name.includes('کش') || name.includes('قیطان')) return 'ELASTIC';
  if (code.startsWith('0403') || name.includes('ساپورت') || name.includes('جوشی')) return 'SUPPORT';
  if (code.startsWith('0405') || name.includes('شوایتر')) return 'SCHWEITER';
  if (code.startsWith('0102') || /POY/i.test(name)) return 'POY';
  if (code.startsWith('0103') || /DTY/i.test(name)) return 'DTY';
  return 'GENERAL';
};

const resolveFiscalYearCode = (db, requestedFy = null) => {
  if (String(requestedFy || '').trim().toUpperCase() === 'ALL') return 'ALL';
  const parsedReq = parseInt(toEnDigits(String(requestedFy || '')).trim(), 10);
  if (Number.isInteger(parsedReq) && parsedReq >= 1 && parsedReq <= 30) {
    return parsedReq;
  }
  const fromSettings = parseInt(toEnDigits(String(db?.settings?.sayanActivePeriodCode || '')).trim(), 10);
  if (Number.isInteger(fromSettings) && fromSettings >= 1 && fromSettings <= 30) {
    return fromSettings;
  }
  return getFyCodeForGregorianDate(getTodayTehranGregorian());
};

/**
 * Dynamically discovers Sayan's authentic Production Lines Master table (`IND_TBL_*` -> تعریف خطوط تولید)
 * and related child/assignment tables (`تخصیص عملیات`, `تخصیص کالا`, ...) using strictly read-only WITH (NOLOCK) SQL.
 * Zero occurrences of the SQL keyword `TABLE` (rejected by Sayan SQL gateway).
 */
export const discoverRealSayanProductionLinesFromSql = async (db, { forceRefresh = false } = {}) => {
  const emptyResult = {
    sourceTable: '',
    columns: [],
    rawSampleRows: [],
    lines: [],
    opToLineCode: {},
    assignmentTables: []
  };
  if (!db) return emptyResult;

  const cacheKey = getSayanDiscoveryCacheKey(db);
  if (!forceRefresh) {
    const cached = linesDiscoveryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  try {
    const candidateObjectsSql = `
      SELECT
        RTRIM(LTRIM(o.name)) AS ObjName,
        SCHEMA_NAME(o.schema_id) AS SchemaName,
        ISNULL(SUM(CASE WHEN p.index_id IN (0, 1) THEN p.row_count ELSE 0 END), 0) AS RowTotal
      FROM sys.objects o WITH (NOLOCK)
      LEFT JOIN sys.dm_db_partition_stats p WITH (NOLOCK) ON p.object_id = o.object_id
      WHERE o.type = 'U'
        AND o.is_ms_shipped = 0
        AND (
          o.name LIKE 'IND[_]TBL[_]%'
          OR o.name LIKE 'PRD[_]%'
          OR o.name LIKE 'PLN[_]%'
        )
        AND o.name NOT IN ('IND_TBL_002', 'IND_TBL_021', 'IND_TBL_022')
      GROUP BY o.object_id, o.name, o.schema_id
      HAVING ISNULL(SUM(CASE WHEN p.index_id IN (0, 1) THEN p.row_count ELSE 0 END), 0) BETWEEN 1 AND 2500
      ORDER BY o.name
    `;
    const candidateColsSql = `
      SELECT
        RTRIM(LTRIM(o.name)) AS ObjName,
        c.column_id AS ColOrder,
        RTRIM(LTRIM(c.name)) AS ColName,
        TYPE_NAME(c.user_type_id) AS DataType
      FROM sys.columns c WITH (NOLOCK)
      INNER JOIN sys.objects o WITH (NOLOCK) ON o.object_id = c.object_id
      WHERE o.type = 'U'
        AND o.is_ms_shipped = 0
        AND (
          o.name LIKE 'IND[_]TBL[_]%'
          OR o.name LIKE 'PRD[_]%'
          OR o.name LIKE 'PLN[_]%'
        )
        AND o.name NOT IN ('IND_TBL_002', 'IND_TBL_021', 'IND_TBL_022')
      ORDER BY o.name, c.column_id
    `;

    const [candObjs, candCols] = await Promise.all([
      querySayanSafe(db, candidateObjectsSql, 25000).catch(() => []),
      querySayanSafe(db, candidateColsSql, 25000).catch(() => [])
    ]);
    if (!Array.isArray(candObjs) || candObjs.length === 0) return emptyResult;

    const colsByObj = new Map();
    for (const c of candCols || []) {
      const tn = safeTrim(c.ObjName);
      if (!tn) continue;
      if (!colsByObj.has(tn)) colsByObj.set(tn, []);
      colsByObj.get(tn).push({
        name: safeTrim(c.ColName),
        dataType: safeTrim(c.DataType)
      });
    }

    const lineSampleResults = await runWithConcurrency(
      candObjs.slice(0, 40),
      6,
      async (obj) => {
        const objName = safeTrim(obj.ObjName);
        if (!/^[A-Za-z0-9_]{1,128}$/.test(objName)) return null;
        const schemaName = /^[A-Za-z0-9_]{1,64}$/.test(safeTrim(obj.SchemaName)) ? safeTrim(obj.SchemaName) : 'dbo';
        const cols = (colsByObj.get(objName) || [])
          .filter((c) => !/image|varbinary|binary|xml|text/i.test(c.dataType))
          .slice(0, 24);
        const colListSql =
          cols.length > 0
            ? cols.map((c) => `CAST([${c.name.replace(/[\[\]]/g, '')}] AS NVARCHAR(200)) AS [${c.name.replace(/[\[\]]/g, '')}]`).join(', ')
            : '*';
        const rows = await querySayanSafe(
          db,
          `SELECT TOP 80 ${colListSql} FROM [${schemaName}].[${objName}] WITH (NOLOCK)`,
          5500
        );
        if (Array.isArray(rows) && rows.length > 0) {
          return {
            objName,
            rowTotal: Number(obj.RowTotal || rows.length),
            columns: cols,
            rows
          };
        }
        return null;
      }
    );
    const sampledTables = lineSampleResults.filter(Boolean);

    // Score candidate tables to pinpoint Sayan's authentic Production Lines master (`تعریف خطوط تولید`)
    let bestMaster = null;
    let bestScore = 0;

    for (const st of sampledTables) {
      if (st.rows.length < 2 || st.rows.length > 150) continue;
      const colNames = Object.keys(st.rows[0] || {});
      if (colNames.length < 2) continue;

      let bestNameCol = '';
      let bestNameHits = 0;
      for (const cn of colNames) {
        let hits = 0;
        for (const r of st.rows) {
          const valNorm = normalizePersian(r[cn]);
          if (!valNorm || valNorm.length < 3 || /^\d+$/.test(valNorm)) continue;
          if (valNorm.includes('خط تولید') || (/^خط\s+/.test(valNorm) && /(poy|dty|شوانتر|شوایتر|اسپندکس|اسپاندکس|ساپورت|کش|تابندگی|بافندگی)/i.test(valNorm))) {
            hits++;
          }
        }
        if (hits > bestNameHits) {
          bestNameHits = hits;
          bestNameCol = cn;
        }
      }

      if (bestNameHits >= 2) {
        const ratio = bestNameHits / st.rows.length;
        const score = bestNameHits * 10 + Math.round(ratio * 50) - (st.rows.length > 60 ? 20 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestMaster = { ...st, nameCol: bestNameCol, colNames };
        }
      }
    }

    if (!bestMaster) {
      return {
        ...emptyResult,
        assignmentTables: sampledTables.map((t) => ({
          tableName: t.objName,
          rowCount: t.rowTotal,
          columns: t.columns.map((c) => c.name),
          sampleRows: t.rows.slice(0, 3)
        }))
      };
    }

    const masterRows = bestMaster.rows;
    const colNames = bestMaster.colNames;
    const nameCol = bestMaster.nameCol;

    // Detect code column (prefer Field_003/Code-like distinct short integer/string column different from Field_001 PK if possible)
    let codeCol = '';
    const nonNameCols = colNames.filter((c) => c !== nameCol);
    const preferredCodeCols = nonNameCols.filter((c) => /^(Field_003|Field_002|Code|LineCode|PrdLineCode)$/i.test(c));
    const orderedCodeCands = [...preferredCodeCols, ...nonNameCols];
    for (const cn of orderedCodeCands) {
      const vals = masterRows.map((r) => toEnDigits(safeTrim(r[cn]))).filter(Boolean);
      const uniqueVals = new Set(vals);
      if (
        vals.length >= Math.max(2, Math.floor(masterRows.length * 0.8)) &&
        uniqueVals.size === vals.length &&
        vals.every((v) => /^[0-9A-Za-z_-]{1,20}$/.test(v))
      ) {
        // Avoid picking Field_001 when Field_003/Field_002 is also valid unique codes
        if (cn === 'Field_001' && nonNameCols.some((alt) => /^(Field_003|Field_002|Code|LineCode)$/i.test(alt))) {
          const altCol = nonNameCols.find((alt) => /^(Field_003|Field_002|Code|LineCode)$/i.test(alt));
          const altVals = masterRows.map((r) => toEnDigits(safeTrim(r[altCol]))).filter(Boolean);
          if (new Set(altVals).size === masterRows.length && altVals.every((v) => /^[0-9A-Za-z_-]{1,20}$/.test(v))) {
            codeCol = altCol;
            break;
          }
        }
        codeCol = cn;
        break;
      }
    }
    if (!codeCol) codeCol = nonNameCols[0] || nameCol;

    // Detect optional Status (وضعیت), Basis (مبنا), BasisControl (کنترل مبنا), Notes (توضیحات) columns
    const findColBySamples = (pred) => {
      for (const cn of colNames) {
        if (cn === nameCol || cn === codeCol || cn === 'Field_001') continue;
        const sampleVals = masterRows.map((r) => normalizePersian(r[cn])).filter(Boolean);
        if (sampleVals.some(pred)) return cn;
      }
      return '';
    };

    const basisCol = findColBySamples((v) => v.includes('اختیاری') || v.includes('اجباری'));
    const basisControlCol = findColBySamples((v) => v.includes('کوچکتر') || v.includes('بزرگتر') || v.includes('مساوی') || v.includes('کنترل'));
    const statusCol =
      findColBySamples((v) => v === 'فعال' || v === 'غیرفعال' || v === 'true' || v === 'false') ||
      colNames.find((cn) => {
        if (cn === nameCol || cn === codeCol || cn === 'Field_001' || cn === basisCol || cn === basisControlCol) return false;
        const meta = bestMaster.columns.find((c) => c.name === cn);
        return /bit/i.test(meta?.dataType || '');
      }) ||
      '';
    const notesCol = colNames.find(
      (cn) =>
        cn !== nameCol &&
        cn !== codeCol &&
        cn !== 'Field_001' &&
        cn !== basisCol &&
        cn !== basisControlCol &&
        cn !== statusCol &&
        /^(Field_008|Field_009|Field_010|Notes|Description|Desc)$/i.test(cn)
    ) || '';

    const realLines = [];
    const headerIdToLineCode = new Map();
    const sortedRows = masterRows.slice().sort((a, b) => {
      const ca = toEnDigits(safeTrim(a[codeCol]));
      const cb = toEnDigits(safeTrim(b[codeCol]));
      const na = Number(ca);
      const nb = Number(cb);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return ca.localeCompare(cb);
    });

    for (const r of sortedRows) {
      const code = toEnDigits(safeTrim(r[codeCol]));
      const name = safeTrim(r[nameCol]);
      if (!code || !name) continue;
      const rawHeaderId = safeNum(r.Field_001 ?? r.Id ?? r.ID, 0);
      if (rawHeaderId > 0) headerIdToLineCode.set(String(rawHeaderId), code);
      headerIdToLineCode.set(code, code);

      const basisRaw = basisCol ? safeTrim(r[basisCol]) : '';
      const basisCtrlRaw = basisControlCol ? safeTrim(r[basisControlCol]) : '';
      const notesRaw = notesCol ? safeTrim(r[notesCol]) : '';
      let isActive = true;
      if (statusCol) {
        const sv = normalizePersian(r[statusCol]).toLowerCase();
        if (sv === '0' || sv === 'false' || sv.includes('غیرفعال') || sv.includes('غیر فعال')) {
          isActive = false;
        }
      }

      const nameNorm = normalizePersian(name).toLowerCase();
      let refPrefix = code;
      if (nameNorm.includes('poy') && nameNorm.includes('مصرف')) refPrefix = 'POYM';
      else if (nameNorm.includes('poy')) refPrefix = 'POY';
      else if (nameNorm.includes('dty') || (nameNorm.includes('پلی استر') && !nameNorm.includes('مصرف'))) refPrefix = nameNorm.includes('مصرف') ? 'DTYM' : 'DTY';
      else if (nameNorm.includes('شوانتر') || nameNorm.includes('شوایتر')) refPrefix = 'SCH';
      else if (nameNorm.includes('اسپندکس') || nameNorm.includes('اسپاندکس')) refPrefix = 'SPX';
      else if (nameNorm.includes('ساپورت')) refPrefix = 'SUP';
      else if (nameNorm.includes('کش')) refPrefix = 'KSH';

      realLines.push({
        id: `pl_sayan_line_${code.replace(/[^0-9A-Za-z_-]+/g, '_')}`,
        code,
        name,
        referencePrefix: refPrefix,
        machineType: '',
        supervisorName: '',
        isActive,
        basisMode: basisRaw || undefined,
        basisControl: basisCtrlRaw || undefined,
        notes: notesRaw,
        sayanOrigin: true,
        sayanSourceTable: bestMaster.objName,
        sayanHeaderId: rawHeaderId || undefined
      });
    }

    // Attempt to discover any assignment table (`تخصیص عملیات`) linking line codes/IDs with STR_TBL_006 opCodes (e.g. 60..85)
    const opToLineCode = {};
    const validLineCodes = new Set(realLines.map((l) => l.code));
    for (const st of sampledTables) {
      if (st.objName === bestMaster.objName) continue;
      const cNames = Object.keys(st.rows[0] || {});
      if (cNames.length < 2 || st.rows.length > 500) continue;
      let lineRefCol = '';
      let opRefCol = '';
      for (const cn of cNames) {
        if (cn === 'Field_001') continue;
        const vals = st.rows.map((r) => toEnDigits(safeTrim(r[cn]))).filter(Boolean);
        if (vals.length === 0) continue;
        const lineMatches = vals.filter((v) => headerIdToLineCode.has(v) || validLineCodes.has(v)).length;
        const opMatches = vals.filter((v) => SAYAN_PRODUCTION_OP_DEFS[v] || /^(6[0-9]|7[0-9]|8[0-9])$/.test(v)).length;
        if (!lineRefCol && lineMatches >= Math.max(2, Math.floor(vals.length * 0.7))) {
          lineRefCol = cn;
        } else if (!opRefCol && opMatches >= Math.max(2, Math.floor(vals.length * 0.6))) {
          opRefCol = cn;
        }
      }
      if (lineRefCol && opRefCol && lineRefCol !== opRefCol) {
        for (const r of st.rows) {
          const lRaw = toEnDigits(safeTrim(r[lineRefCol]));
          const opRaw = sanitizeSqlOpCode(r[opRefCol]);
          const mappedCode = headerIdToLineCode.get(lRaw) || (validLineCodes.has(lRaw) ? lRaw : '');
          if (mappedCode && opRaw) {
            opToLineCode[opRaw] = mappedCode;
          }
        }
      }
    }

    const finalResult = {
      sourceTable: bestMaster.objName,
      columns: colNames,
      detectedMapping: {
        codeCol,
        nameCol,
        basisCol,
        basisControlCol,
        statusCol,
        notesCol
      },
      rawSampleRows: sortedRows.slice(0, 12),
      lines: realLines,
      opToLineCode,
      assignmentTables: sampledTables
        .filter((t) => t.objName !== bestMaster.objName)
        .map((t) => ({
          tableName: t.objName,
          rowCount: t.rowTotal,
          columns: t.columns.map((c) => c.name),
          sampleRows: t.rows.slice(0, 3)
        }))
    };
    if (realLines.length > 0) {
      linesDiscoveryCache.set(cacheKey, {
        expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
        value: finalResult
      });
    }
    return finalResult;
  } catch (err) {
    console.warn('[Sayan Production Lines Discovery] Fallback warning:', err?.message || err);
    return emptyResult;
  }
};

/**
 * Dynamically discovers Sayan's authentic Production Formula Master (`تعریف فرمول های تولید`)
 * and BOM Materials Detail (`لیست مواد (BOM)`) tables from live SQL Server (`IND_TBL_*` / `PRD_*` / `BOM_*` / `MFG_*` / `PLN_*`).
 * Strictly read-only `WITH (NOLOCK)` and NEVER uses the SQL keyword `TABLE`.
 */
export const discoverRealSayanBomsFromSql = async (
  dbArg = null,
  { excludeTables = [], knownItemCodes = new Set(), forceRefresh = false } = {}
) => {
  const db = dbArg || getDb();
  const emptyResult = {
    sourceTable: '',
    detailTable: '',
    formulas: [],
    flatBomRows: [],
    groupsCount: 0,
    diagnostics: {
      scannedTables: 0,
      sampledCount: 0,
      failedCount: 0,
      matchedFpTables: 0,
      reason: ''
    }
  };
  if (!db) return emptyResult;

  const cacheKey = getSayanDiscoveryCacheKey(db);
  if (!forceRefresh) {
    const cached = bomsDiscoveryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
  }

  try {
    // FAST PATH (Priority 1 — Live-verified LepanBaft / Sayan exact schema):
    // Directly read IND_TBL_002 (formula master tree), IND_TBL_003 (BOM materials + SETVALUE),
    // IND_TBL_004 ([FP*] parameters), IND_TBL_021 (finished item links), IND_TBL_022 (slot names),
    // plus line/card-type/tare config tables (IND_TBL_011/015/037/020/007) & unit lookups (GNR_TBL_029/002).
    // Runs in < 2s instead of timing out scanning 140 unrelated tables.
    const [
      ind02Rows,
      ind03Rows,
      ind04Rows,
      ind21Rows,
      ind22Rows,
      gnr29Rows,
      gnr02Rows,
      ind11Rows,
      ind15Rows,
      ind37Rows,
      ind20Rows,
      ind07Rows
    ] = await Promise.all([
      querySayanSafe(db, `
        SELECT
          CAST(Field_001 AS NVARCHAR(32)) AS FormulaPk,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(300)))) AS Title,
          Field_006 AS IsActive,
          RTRIM(LTRIM(CAST(ISNULL(Field_007, '') AS NVARCHAR(500)))) AS Notes,
          RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(64)))) AS FormulaCode,
          RTRIM(LTRIM(CAST(ISNULL(Field_009, '') AS NVARCHAR(64)))) AS ParentCode,
          RTRIM(LTRIM(CAST(ISNULL(Field_010, '') AS NVARCHAR(32)))) AS RootCode,
          Field_011 AS IsGroup,
          RTRIM(LTRIM(CAST(ISNULL(Field_012, '') AS NVARCHAR(300)))) AS FormulaQtyExpr,
          RTRIM(LTRIM(CAST(ISNULL(Field_013, '') AS NVARCHAR(300)))) AS FormulaSerialExpr,
          RTRIM(LTRIM(CAST(ISNULL(Field_014, '') AS NVARCHAR(64)))) AS UnitGuid
        FROM IND_TBL_002 WITH (NOLOCK)
        ORDER BY Field_008
      `, 20000, 2).catch(() => []),
      querySayanSafe(db, `
        SELECT
          CAST(Field_001 AS NVARCHAR(32)) AS BomRowPk,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS FormulaCode,
          ISNULL(TRY_CAST(Field_004 AS INT), 1) AS DirectionType,
          RTRIM(LTRIM(CAST(ISNULL(Field_006, '') AS NVARCHAR(400)))) AS FormulaExpr,
          RTRIM(LTRIM(CAST(ISNULL(Field_008, '') AS NVARCHAR(32)))) AS SlotId,
          RTRIM(LTRIM(CAST(ISNULL(Field_009, '') AS NVARCHAR(64)))) AS CompItemCode,
          ISNULL(TRY_CAST(Field_012 AS INT), 0) AS SortOrder,
          Field_013 AS IsActive
        FROM IND_TBL_003 WITH (NOLOCK)
        ORDER BY Field_003, Field_012
      `, 25000, 2).catch(() => []),
      querySayanSafe(db, `
        SELECT
          CAST(Field_001 AS NVARCHAR(32)) AS ParamPk,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS FormulaCode,
          RTRIM(LTRIM(CAST(ISNULL(Field_004, '') AS NVARCHAR(200)))) AS ParamTitle,
          RTRIM(LTRIM(CAST(ISNULL(CAST(Field_005 AS NVARCHAR(200)), '') AS NVARCHAR(200)))) AS DefaultValue,
          RTRIM(LTRIM(CAST(ISNULL(CAST(Field_006 AS NVARCHAR(300)), '') AS NVARCHAR(300)))) AS Expr,
          ISNULL(TRY_CAST(Field_007 AS INT), 0) AS FpCode,
          Field_009 AS IsOutput,
          ISNULL(TRY_CAST(Field_010 AS INT), 0) AS DataType,
          Field_011 AS IsVisible,
          ISNULL(TRY_CAST(Field_013 AS INT), 0) AS Role
        FROM IND_TBL_004 WITH (NOLOCK)
      `, 25000, 2).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS FormulaCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS FinishedItemCode
        FROM IND_TBL_021 WITH (NOLOCK)
      `, 15000, 2).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS SlotId,
          RTRIM(LTRIM(CAST(ISNULL(Field_004, '') AS NVARCHAR(200)))) AS SlotName,
          RTRIM(LTRIM(CAST(ISNULL(Field_005, '') AS NVARCHAR(64)))) AS FormulaCode,
          ISNULL(TRY_CAST(Field_010 AS INT), 0) AS SortOrder
        FROM IND_TBL_022 WITH (NOLOCK)
      `, 20000, 2).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS UnitGuid,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(32)))) AS UnitCode
        FROM GNR_TBL_029 WITH (NOLOCK)
      `, 10000, 1).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(100)))) AS UnitName
        FROM GNR_TBL_002 WITH (NOLOCK)
      `, 10000, 1).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS LineCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS LineName,
          Field_005 AS IsActive,
          RTRIM(LTRIM(CAST(ISNULL(Field_009, '') AS NVARCHAR(32)))) AS CardTypeCode
        FROM IND_TBL_011 WITH (NOLOCK)
      `, 10000, 1).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS LineCode,
          RTRIM(LTRIM(CAST(ISNULL(Field_004, '') AS NVARCHAR(200)))) AS Title,
          ISNULL(TRY_CAST(Field_006 AS INT), 0) AS DataType,
          Field_007 AS IsOutput,
          ISNULL(TRY_CAST(Field_009 AS INT), 0) AS InCode,
          RTRIM(LTRIM(CAST(ISNULL(CAST(Field_013 AS NVARCHAR(100)), '') AS NVARCHAR(100)))) AS DefaultValue,
          ISNULL(TRY_CAST(Field_014 AS INT), 0) AS Role,
          RTRIM(LTRIM(CAST(ISNULL(CAST(Field_015 AS NVARCHAR(600)), '') AS NVARCHAR(600)))) AS Expr,
          Field_016 AS IsReadOnly,
          Field_017 AS IsVisible
        FROM IND_TBL_015 WITH (NOLOCK)
      `, 15000, 1).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS LineCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(32)))) AS ItemGroupPrefix
        FROM IND_TBL_037 WITH (NOLOCK)
      `, 10000, 1).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS CardTypeCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(32)))) AS ItemGroupPrefix
        FROM IND_TBL_020 WITH (NOLOCK)
      `, 10000, 1).catch(() => []),
      querySayanSafe(db, `
        SELECT
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS CardTypeCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS CardTypeName,
          RTRIM(LTRIM(CAST(ISNULL(Field_020, '') AS NVARCHAR(16)))) AS OutputOpCode,
          RTRIM(LTRIM(CAST(ISNULL(Field_021, '') AS NVARCHAR(16)))) AS ConsumeOpCode
        FROM IND_TBL_007 WITH (NOLOCK)
      `, 10000, 1).catch(() => [])
    ]);

    if (Array.isArray(ind02Rows) && ind02Rows.length > 0 && Array.isArray(ind03Rows) && ind03Rows.length > 0) {
      // Resolve exact Persian item names from GNR_TBL_003 for all referenced finished & component codes
      const itemNameMap = new Map();
      const neededCodes = new Set();
      for (const r of ind03Rows) {
        const c = toEnDigits(safeTrim(r.CompItemCode));
        if (c) neededCodes.add(c);
      }
      for (const r of ind21Rows || []) {
        const c = toEnDigits(safeTrim(r.FinishedItemCode));
        if (c) neededCodes.add(c);
      }
      if (neededCodes.size > 0) {
        // Query item names in safe chunks (GNR_TBL_003.Field_003 = code, Field_008 = name)
        const safeCodes = Array.from(neededCodes).filter((c) => /^[0-9A-Za-z._-]{1,48}$/.test(c));
        const CHUNK_SIZE = 250;
        const chunks = [];
        for (let i = 0; i < safeCodes.length; i += CHUNK_SIZE) {
          chunks.push(safeCodes.slice(i, i + CHUNK_SIZE));
        }
        await runWithConcurrency(chunks, 3, async (chunk) => {
          const inList = chunk.map((c) => `'${c.replace(/'/g, "''")}'`).join(',');
          const rows = await querySayanSafe(
            db,
            `SELECT RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS ItemCode, RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(300)))) AS ItemName FROM GNR_TBL_003 WITH (NOLOCK) WHERE RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) IN (${inList})`,
            15000,
            1
          ).catch(() => []);
          for (const row of rows || []) {
            const ic = toEnDigits(safeTrim(row.ItemCode));
            const nm = safeTrim(row.ItemName);
            if (ic && nm) itemNameMap.set(ic, nm);
          }
          return null;
        });
      }

      const graph = buildSayanFormulaGraph({
        ind02Rows,
        ind03Rows,
        ind04Rows: Array.isArray(ind04Rows) ? ind04Rows : [],
        ind21Rows: Array.isArray(ind21Rows) ? ind21Rows : [],
        ind22Rows: Array.isArray(ind22Rows) ? ind22Rows : [],
        gnr29Rows: Array.isArray(gnr29Rows) ? gnr29Rows : [],
        gnr02Rows: Array.isArray(gnr02Rows) ? gnr02Rows : [],
        ind11Rows: Array.isArray(ind11Rows) ? ind11Rows : [],
        ind15Rows: Array.isArray(ind15Rows) ? ind15Rows : [],
        ind37Rows: Array.isArray(ind37Rows) ? ind37Rows : [],
        ind20Rows: Array.isArray(ind20Rows) ? ind20Rows : [],
        ind07Rows: Array.isArray(ind07Rows) ? ind07Rows : [],
        itemNameMap
      });

      const exactResult = {
        ...graph,
        flatBomRows: [],
        diagnostics: {
          scannedTables: graph.relatedTables.length,
          sampledCount: graph.relatedTables.length,
          failedCount: 0,
          matchedFpTables: 3,
          directSchema: true,
          reason: 'ok_exact_sayan_ind_schema'
        }
      };

      if (exactResult.formulas.length > 0) {
        bomsDiscoveryCache.set(cacheKey, {
          expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
          value: exactResult
        });
        return exactResult;
      }
    }

    // FALLBACK HEURISTIC (only for non-LepanBaft / custom Sayan databases without IND_TBL_002 + IND_TBL_003)
    const excludedSet = new Set(
      (Array.isArray(excludeTables) ? excludeTables : [])
        .map((x) => safeTrim(x).toUpperCase())
        .filter(Boolean)
    );

    const candidateObjectsSql = `
      SELECT
        RTRIM(LTRIM(o.name)) AS ObjName,
        SCHEMA_NAME(o.schema_id) AS SchemaName,
        ISNULL(SUM(CASE WHEN p.index_id IN (0, 1) THEN p.rows ELSE 0 END), 0) AS RowTotal
      FROM sys.objects o WITH (NOLOCK)
      LEFT JOIN sys.partitions p WITH (NOLOCK) ON p.object_id = o.object_id
      WHERE o.type = 'U'
        AND o.is_ms_shipped = 0
        AND (
          o.name LIKE 'IND[_]TBL[_]%'
          OR o.name LIKE 'BOM[_]%'
          OR o.name LIKE 'PRD[_]%'
          OR o.name LIKE 'MFG[_]%'
          OR o.name LIKE 'PLN[_]%'
          OR o.name LIKE 'FRM[_]%'
          OR o.name LIKE 'PRO[_]%'
          OR o.name LIKE 'MAN[_]%'
          OR o.name LIKE 'MRP[_]%'
          OR o.name LIKE 'COST[_]%'
          OR o.name LIKE 'BAS[_]%'
          OR o.name LIKE 'DEF[_]%'
          OR o.name LIKE 'GEN[_]%'
        )
      GROUP BY o.object_id, o.name, o.schema_id
      HAVING ISNULL(SUM(CASE WHEN p.index_id IN (0, 1) THEN p.rows ELSE 0 END), 0) BETWEEN 1 AND 50000
      ORDER BY
        CASE
          WHEN o.name LIKE 'IND[_]TBL[_]%' THEN 1
          WHEN o.name LIKE 'BOM[_]%' THEN 2
          WHEN o.name LIKE 'FRM[_]%' THEN 3
          WHEN o.name LIKE 'PRD[_]%' THEN 4
          WHEN o.name LIKE 'MFG[_]%' OR o.name LIKE 'PLN[_]%' THEN 5
          ELSE 6
        END,
        o.name
    `;
    const candidateColsSql = `
      SELECT
        RTRIM(LTRIM(o.name)) AS ObjName,
        c.column_id AS ColOrder,
        RTRIM(LTRIM(c.name)) AS ColName,
        TYPE_NAME(c.user_type_id) AS DataType
      FROM sys.columns c WITH (NOLOCK)
      INNER JOIN sys.objects o WITH (NOLOCK) ON o.object_id = c.object_id
      WHERE o.type = 'U'
        AND o.is_ms_shipped = 0
        AND (
          o.name LIKE 'IND[_]TBL[_]%'
          OR o.name LIKE 'BOM[_]%'
          OR o.name LIKE 'PRD[_]%'
          OR o.name LIKE 'MFG[_]%'
          OR o.name LIKE 'PLN[_]%'
          OR o.name LIKE 'FRM[_]%'
          OR o.name LIKE 'PRO[_]%'
          OR o.name LIKE 'MAN[_]%'
          OR o.name LIKE 'MRP[_]%'
          OR o.name LIKE 'COST[_]%'
          OR o.name LIKE 'BAS[_]%'
          OR o.name LIKE 'DEF[_]%'
          OR o.name LIKE 'GEN[_]%'
        )
      ORDER BY o.name, c.column_id
    `;

    const [candObjs, candCols] = await Promise.all([
      querySayanSafe(db, candidateObjectsSql, 20000).catch(() => []),
      querySayanSafe(db, candidateColsSql, 20000).catch(() => [])
    ]);
    if (!Array.isArray(candObjs) || candObjs.length === 0) return emptyResult;

    const colsByObj = new Map();
    for (const c of candCols || []) {
      const tn = safeTrim(c.ObjName);
      if (!tn) continue;
      if (!colsByObj.has(tn)) colsByObj.set(tn, []);
      colsByObj.get(tn).push({
        name: safeTrim(c.ColName),
        dataType: safeTrim(c.DataType)
      });
    }

    const buildColSelectSql = (cols) =>
      cols.length > 0
        ? cols.map((c) => `CAST([${c.name.replace(/[\[\]]/g, '')}] AS NVARCHAR(200)) AS [${c.name.replace(/[\[\]]/g, '')}]`).join(', ')
        : '*';

    const looksLikeItemCodeVal = (val) => {
      const s = toEnDigits(safeTrim(val));
      if (!s) return false;
      if (knownItemCodes && knownItemCodes.size > 0 && knownItemCodes.has(s)) return true;
      return /^(0[1-9]|1[0-9]|2[0-9])\d{4,12}$/.test(s);
    };

    const filteredCandidates = candObjs
      .filter((obj) => {
        const objName = safeTrim(obj.ObjName);
        return /^[A-Za-z0-9_]{1,128}$/.test(objName) && !excludedSet.has(objName.toUpperCase());
      })
      .slice(0, 140);

    let failedSamplesCount = 0;
    const UNCASTABLE_SQL_TYPE_RE = /image|varbinary|binary|xml|text|ntext|geography|geometry|hierarchyid|sql_variant|timestamp|rowversion/i;

    const bomSampleResults = await runWithConcurrency(
      filteredCandidates,
      3,
      async (obj) => {
        const objName = safeTrim(obj.ObjName);
        const schemaName = /^[A-Za-z0-9_]{1,64}$/.test(safeTrim(obj.SchemaName)) ? safeTrim(obj.SchemaName) : 'dbo';
        const cols = (colsByObj.get(objName) || [])
          .filter((c) => !UNCASTABLE_SQL_TYPE_RE.test(c.dataType))
          .slice(0, 48);
        const sampleLimit = Number(obj.RowTotal || 0) <= 5000 ? 250 : 120;
        try {
          const rows = await querySayanSafe(
            db,
            `SELECT TOP ${sampleLimit} ${buildColSelectSql(cols)} FROM [${schemaName}].[${objName}] WITH (NOLOCK)`,
            10000,
            1
          );
          if (Array.isArray(rows) && rows.length > 0) {
            return {
              objName,
              schemaName,
              rowTotal: Number(obj.RowTotal || rows.length),
              columns: cols,
              rows
            };
          }
        } catch {
          failedSamplesCount += 1;
        }
        return null;
      }
    );
    const sampledTables = bomSampleResults.filter(Boolean);
    const baseDiagnostics = {
      scannedTables: filteredCandidates.length,
      sampledCount: sampledTables.length,
      failedCount: failedSamplesCount,
      matchedFpTables: 0,
      reason: ''
    };

    if (sampledTables.length === 0) {
      return {
        ...emptyResult,
        diagnostics: {
          ...baseDiagnostics,
          reason: failedSamplesCount > 0 ? 'timeout_or_query_error' : 'no_candidate_rows'
        }
      };
    }

    // 1. Score candidate Formula Master / Tree table (`تعریف فرمول های تولید`)
    const FP_EXPR_RE = /\[FP\s*\d+\]/i;
    let bestMaster = null;
    let bestMasterScore = 0;
    let matchedFpTables = 0;

    for (const st of sampledTables) {
      if (st.rows.length < 1 || st.rowTotal > 15000) continue;
      const colNames = Object.keys(st.rows[0] || {});
      if (colNames.length < 3) continue;

      let bestTitleCol = '';
      let bestTitleHits = 0;
      let prodLineHits = 0;
      let itemCodeCol = '';
      let itemCodeHits = 0;
      const fpCols = [];

      for (const cn of colNames) {
        let titleHits = 0;
        let lineHits = 0;
        let codeHits = 0;
        let fpHits = 0;
        for (const r of st.rows) {
          const raw = safeTrim(r[cn]);
          if (!raw) continue;
          if (FP_EXPR_RE.test(raw)) fpHits++;
          const norm = normalizePersian(raw).toLowerCase();
          if (norm.includes('خط تولید')) lineHits++;
          if (
            norm.length >= 2 &&
            !/^\d+$/.test(norm) &&
            (norm.includes('گروه poy') ||
              norm.includes('پلی استر') ||
              norm.includes('اسپندکس') ||
              norm.includes('اسپاندکس') ||
              norm.includes('شوانتر') ||
              norm.includes('شوایتر') ||
              norm.includes('ساپورت') ||
              norm.includes('کاور') ||
              norm.includes('فرمول') ||
              norm.includes('مصرفی') ||
              norm.includes('dty') ||
              norm.includes('poy') ||
              norm.includes('fdy') ||
              norm.includes('نارنجی') ||
              norm.includes('لیمویی') ||
              /(^|\s)کش(\s|$)/.test(norm) ||
              norm.includes('نخ'))
          ) {
            titleHits++;
          }
          if (looksLikeItemCodeVal(raw)) codeHits++;
        }
        if (fpHits > 0) fpCols.push({ col: cn, hits: fpHits });
        if (lineHits > prodLineHits) prodLineHits = lineHits;
        if (titleHits > bestTitleHits) {
          bestTitleHits = titleHits;
          bestTitleCol = cn;
        }
        if (codeHits > itemCodeHits) {
          itemCodeHits = codeHits;
          itemCodeCol = cn;
        }
      }

      if (fpCols.length > 0) matchedFpTables++;

      // Bonus for explicit Sayan Formula tree markers (`گروه`/`فرمول` and `فعال`/`غیرفعال`)
      let hasTypeMarker = false;
      let hasStatusMarker = false;
      for (const cn of colNames) {
        if (cn === bestTitleCol) continue;
        const vals = st.rows.slice(0, 60).map((r) => normalizePersian(r[cn])).filter(Boolean);
        if (!hasTypeMarker && vals.some((v) => v === 'گروه' || v === 'فرمول')) hasTypeMarker = true;
        if (!hasStatusMarker && vals.some((v) => v === 'فعال' || v === 'غیرفعال')) hasStatusMarker = true;
      }

      // Skip if this is actually the production lines table (unless it literally has [FP*] formula expressions!)
      if (fpCols.length === 0 && prodLineHits >= Math.max(2, Math.floor(st.rows.length * 0.45))) continue;

      const hasFpSignature = fpCols.length > 0;
      if (
        hasFpSignature ||
        bestTitleHits >= 3 ||
        (bestTitleHits >= 2 && (itemCodeHits >= 2 || hasTypeMarker || hasStatusMarker))
      ) {
        const hasFormulaKeyword = /bom|frm|form|prd/i.test(st.objName) ? 18 : 0;
        const fpBonus = hasFpSignature ? 120 + fpCols.length * 25 : 0;
        const markerBonus = (hasTypeMarker ? 25 : 0) + (hasStatusMarker ? 12 : 0);
        const score = fpBonus + bestTitleHits * 8 + itemCodeHits * 5 + hasFormulaKeyword + markerBonus + (st.rowTotal <= 2500 ? 15 : 0);
        if (score > bestMasterScore) {
          bestMasterScore = score;
          fpCols.sort((a, b) => b.hits - a.hits);
          bestMaster = {
            ...st,
            titleCol: bestTitleCol || colNames.find((c) => !fpCols.some((fc) => fc.col === c) && c !== 'Field_001') || colNames[0],
            itemCodeCol: itemCodeHits >= 2 ? itemCodeCol : '',
            formulaQtyCol: fpCols[0]?.col || '',
            formulaSerialCol: fpCols[1]?.col || '',
            colNames
          };
        }
      }
    }
    baseDiagnostics.matchedFpTables = matchedFpTables;

    // 2. Also detect any direct Flat BOM table (has 2 distinct item-code columns + positive numeric qty column)
    let bestFlat = null;
    let bestFlatScore = 0;
    for (const st of sampledTables) {
      if (bestMaster && st.objName === bestMaster.objName) continue;
      const colNames = Object.keys(st.rows[0] || {});
      if (colNames.length < 3) continue;
      const itemCols = [];
      for (const cn of colNames) {
        let hits = 0;
        for (const r of st.rows) {
          if (looksLikeItemCodeVal(r[cn])) hits++;
        }
        if (hits >= Math.max(2, Math.floor(st.rows.length * 0.45))) {
          itemCols.push({ col: cn, hits });
        }
      }
      if (itemCols.length >= 2) {
        itemCols.sort((a, b) => b.hits - a.hits);
        const finCol = itemCols[0].col;
        const compCol = itemCols[1].col;
        let qtyCol = '';
        for (const cn of colNames) {
          if (cn === finCol || cn === compCol || cn === 'Field_001') continue;
          let posNums = 0;
          for (const r of st.rows) {
            const v = safeNum(r[cn], -1);
            if (v > 0 && v < 100000) posNums++;
          }
          if (posNums >= Math.max(2, Math.floor(st.rows.length * 0.45))) {
            qtyCol = cn;
            break;
          }
        }
        if (qtyCol) {
          const score = itemCols[0].hits + itemCols[1].hits + Math.min(50, st.rowTotal);
          if (score > bestFlatScore) {
            bestFlatScore = score;
            bestFlat = { ...st, finCol, compCol, qtyCol };
          }
        }
      }
    }

    const flatBomRows = [];
    if (bestFlat) {
      let fullFlatRows = bestFlat.rows;
      if (bestFlat.rowTotal > bestFlat.rows.length) {
        fullFlatRows = await querySayanSafe(
          db,
          `SELECT TOP 25000 ${buildColSelectSql(bestFlat.columns)} FROM [${bestFlat.schemaName}].[${bestFlat.objName}] WITH (NOLOCK)`,
          35000
        ).catch(() => bestFlat.rows);
      }
      for (const r of fullFlatRows || []) {
        const finCode = toEnDigits(safeTrim(r[bestFlat.finCol]));
        const compCode = toEnDigits(safeTrim(r[bestFlat.compCol]));
        const qty = safeNum(r[bestFlat.qtyCol], 0);
        if (finCode && compCode && finCode !== compCode && qty > 0) {
          flatBomRows.push({
            FinishedItemCode: finCode,
            ComponentItemCode: compCode,
            ComponentQty: qty,
            WastePercent: 0,
            SourceTable: bestFlat.objName
          });
        }
      }
    }

    if (!bestMaster) {
      const flatOnlyResult = {
        ...emptyResult,
        sourceTable: bestFlat?.objName || '',
        flatBomRows,
        diagnostics: {
          ...baseDiagnostics,
          reason: flatBomRows.length > 0 ? 'flat_bom_only' : 'no_formula_master_matched'
        }
      };
      if (flatBomRows.length > 0) {
        bomsDiscoveryCache.set(cacheKey, {
          expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
          value: flatOnlyResult
        });
      }
      return flatOnlyResult;
    }

    // Fetch ALL rows of Formula Master if table has more than 200 rows
    let masterRows = bestMaster.rows;
    if (bestMaster.rowTotal > bestMaster.rows.length) {
      masterRows = await querySayanSafe(
        db,
        `SELECT TOP 5000 ${buildColSelectSql(bestMaster.columns)} FROM [${bestMaster.schemaName}].[${bestMaster.objName}] WITH (NOLOCK)`,
        30000
      ).catch(() => bestMaster.rows);
    }

    const colNames = bestMaster.colNames;
    const titleCol = bestMaster.titleCol;
    const pkCol = colNames.includes('Field_001') ? 'Field_001' : colNames[0];

    // Detect Formula Code column (prefer Field_003/Field_002/Code)
    let codeCol = '';
    const nonTitleCols = colNames.filter((c) => c !== titleCol);
    const preferredCodeCols = nonTitleCols.filter((c) => /^(Field_003|Field_002|Code|FormulaCode|BomCode)$/i.test(c));
    for (const cn of [...preferredCodeCols, ...nonTitleCols]) {
      const vals = masterRows.map((r) => toEnDigits(safeTrim(r[cn]))).filter(Boolean);
      if (vals.length >= Math.max(2, Math.floor(masterRows.length * 0.7)) && vals.every((v) => /^[0-9A-Za-z._-]{1,32}$/.test(v))) {
        if (cn === pkCol && preferredCodeCols.some((alt) => alt !== pkCol)) continue;
        codeCol = cn;
        break;
      }
    }
    if (!codeCol) codeCol = pkCol;

    // Detect optional parent column (self-reference to PK or Code)
    const pkSet = new Set(masterRows.map((r) => toEnDigits(safeTrim(r[pkCol]))).filter(Boolean));
    const codeSet = new Set(masterRows.map((r) => toEnDigits(safeTrim(r[codeCol]))).filter(Boolean));
    let parentCol = '';
    for (const cn of colNames) {
      if (cn === pkCol || cn === codeCol || cn === titleCol || cn === bestMaster.itemCodeCol) continue;
      let parentHits = 0;
      let selfHits = 0;
      for (const r of masterRows) {
        const pv = toEnDigits(safeTrim(r[cn]));
        if (!pv || pv === '0') continue;
        if (pv === toEnDigits(safeTrim(r[pkCol])) || pv === toEnDigits(safeTrim(r[codeCol]))) {
          selfHits++;
          continue;
        }
        if (pkSet.has(pv) || codeSet.has(pv)) parentHits++;
      }
      if (parentHits >= 2 && selfHits === 0) {
        parentCol = cn;
        break;
      }
    }

    // Detect optional status column & unit column
    let statusCol = '';
    let typeCol = '';
    for (const cn of colNames) {
      if (cn === pkCol || cn === codeCol || cn === titleCol || cn === parentCol) continue;
      const sampleVals = masterRows.slice(0, 40).map((r) => normalizePersian(r[cn])).filter(Boolean);
      if (!typeCol && sampleVals.some((v) => v === 'گروه' || v === 'فرمول')) {
        typeCol = cn;
      } else if (!statusCol && sampleVals.some((v) => v === 'فعال' || v === 'غیرفعال')) {
        statusCol = cn;
      }
    }

    // 3. Discover BOM Materials Detail table (`لیست مواد (BOM)`) linked to Formula Master
    let bestDetail = null;
    let bestDetailScore = 0;
    for (const st of sampledTables) {
      if (st.objName === bestMaster.objName) continue;
      const dCols = Object.keys(st.rows[0] || {});
      if (dCols.length < 3) continue;

      let fkCol = '';
      let fkHits = 0;
      let compCol = '';
      let compHits = 0;
      for (const cn of dCols) {
        if (cn === 'Field_001') continue;
        let fHits = 0;
        let cHits = 0;
        for (const r of st.rows) {
          const v = toEnDigits(safeTrim(r[cn]));
          if (!v) continue;
          if (pkSet.has(v) || codeSet.has(v)) fHits++;
          if (looksLikeItemCodeVal(v)) cHits++;
        }
        if (cHits > compHits) {
          compHits = cHits;
          compCol = cn;
        }
        if (fHits > fkHits) {
          fkHits = fHits;
          fkCol = cn;
        }
      }
      if (!fkCol || !compCol || fkCol === compCol) continue;
      if (fkHits < Math.max(2, Math.floor(st.rows.length * 0.4)) || compHits < Math.max(2, Math.floor(st.rows.length * 0.4))) {
        continue;
      }
      let qtyCol = '';
      let wasteCol = '';
      for (const cn of dCols) {
        if (cn === 'Field_001' || cn === fkCol || cn === compCol) continue;
        let posNums = 0;
        let smallPct = 0;
        for (const r of st.rows) {
          const n = safeNum(r[cn], -1);
          if (n > 0 && n <= 100000) posNums++;
          if (n >= 0 && n <= 35) smallPct++;
        }
        if (!qtyCol && posNums >= Math.max(2, Math.floor(st.rows.length * 0.4))) {
          qtyCol = cn;
        } else if (qtyCol && !wasteCol && smallPct >= Math.max(2, Math.floor(st.rows.length * 0.5)) && posNums > 0) {
          wasteCol = cn;
        }
      }
      if (!qtyCol) continue;
      const score = fkHits * 4 + compHits * 5 + Math.min(60, st.rowTotal);
      if (score > bestDetailScore) {
        bestDetailScore = score;
        bestDetail = { ...st, fkCol, compCol, qtyCol, wasteCol };
      }
    }

    const detailByFormulaRef = new Map();
    if (bestDetail) {
      let detailRows = bestDetail.rows;
      if (bestDetail.rowTotal > bestDetail.rows.length) {
        detailRows = await querySayanSafe(
          db,
          `SELECT TOP 25000 ${buildColSelectSql(bestDetail.columns)} FROM [${bestDetail.schemaName}].[${bestDetail.objName}] WITH (NOLOCK)`,
          35000
        ).catch(() => bestDetail.rows);
      }
      for (const r of detailRows || []) {
        const refVal = toEnDigits(safeTrim(r[bestDetail.fkCol]));
        const compCode = toEnDigits(safeTrim(r[bestDetail.compCol]));
        const qty = safeNum(r[bestDetail.qtyCol], 0);
        const wastePercent = bestDetail.wasteCol ? Math.max(0, Math.min(50, safeNum(r[bestDetail.wasteCol], 0))) : 0;
        if (!refVal || !compCode || qty <= 0) continue;
        if (!detailByFormulaRef.has(refVal)) detailByFormulaRef.set(refVal, []);
        const list = detailByFormulaRef.get(refVal);
        if (!list.some((x) => x.compCode === compCode)) {
          list.push({ compCode, qty, wastePercent });
        }
      }
    }

    // Build normalized formulas list with group hierarchy metadata
    const rowByPk = new Map();
    const rowByCode = new Map();
    const childParentRefs = new Set();
    for (const r of masterRows) {
      const pk = toEnDigits(safeTrim(r[pkCol]));
      const code = toEnDigits(safeTrim(r[codeCol])) || pk;
      const title = safeTrim(r[titleCol]);
      if (!code || !title) continue;
      const parentRef = parentCol ? toEnDigits(safeTrim(r[parentCol])) : '';
      if (parentRef && parentRef !== '0') childParentRefs.add(parentRef);
      const rec = {
        pk,
        code,
        title,
        parentRef,
        finishedItemCode: bestMaster.itemCodeCol ? toEnDigits(safeTrim(r[bestMaster.itemCodeCol])) : '',
        formulaQtyExpr: bestMaster.formulaQtyCol ? safeTrim(r[bestMaster.formulaQtyCol]) : '',
        formulaSerialExpr: bestMaster.formulaSerialCol ? safeTrim(r[bestMaster.formulaSerialCol]) : '',
        rawType: typeCol ? normalizePersian(r[typeCol]) : '',
        rawStatus: statusCol ? normalizePersian(r[statusCol]) : 'فعال'
      };
      if (pk) rowByPk.set(pk, rec);
      rowByCode.set(code, rec);
    }

    const formulas = [];
    let groupsCount = 0;
    for (const rec of rowByCode.values()) {
      const components = detailByFormulaRef.get(rec.pk) || detailByFormulaRef.get(rec.code) || [];
      const isExplicitGroup = rec.rawType === 'گروه';
      const hasChildren = childParentRefs.has(rec.pk) || childParentRefs.has(rec.code);
      if (isExplicitGroup || (hasChildren && components.length === 0 && !looksLikeItemCodeVal(rec.finishedItemCode) && !rec.formulaQtyExpr)) {
        groupsCount++;
        // If there are child formulas in the table, skip pure folder/group rows; otherwise keep group row as formula anchor
        if (hasChildren) continue;
      }
      const parentRec = rec.parentRef ? (rowByPk.get(rec.parentRef) || rowByCode.get(rec.parentRef)) : null;
      const inferredFinishedCode = looksLikeItemCodeVal(rec.finishedItemCode)
        ? rec.finishedItemCode
        : looksLikeItemCodeVal(rec.code)
          ? rec.code
          : '';
      formulas.push({
        pk: rec.pk,
        code: rec.code,
        title: rec.title,
        rawType: rec.rawType || (isExplicitGroup ? 'گروه' : 'فرمول'),
        formulaGroupCode: parentRec?.code || (rec.code.length <= 2 ? rec.code : rec.code.slice(0, 2)),
        formulaGroupName: parentRec?.title || '',
        finishedItemCode: inferredFinishedCode,
        formulaQtyExpr: rec.formulaQtyExpr || '',
        formulaSerialExpr: rec.formulaSerialExpr || '',
        isActive: rec.rawStatus !== 'غیرفعال' && rec.rawStatus !== '0' && rec.rawStatus !== 'false',
        sourceTable: bestMaster.objName,
        detailTable: bestDetail?.objName || '',
        components
      });
    }

    const discoveredValue = {
      sourceTable: bestMaster.objName,
      detailTable: bestDetail?.objName || '',
      formulas,
      flatBomRows,
      groupsCount,
      diagnostics: {
        ...baseDiagnostics,
        masterScore: bestMasterScore,
        detailScore: bestDetailScore,
        reason: formulas.length > 0 ? 'ok' : 'master_found_zero_rows'
      }
    };
    if (formulas.length > 0 || flatBomRows.length > 0) {
      bomsDiscoveryCache.set(cacheKey, {
        expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS,
        value: discoveredValue
      });
    }
    return discoveredValue;
  } catch (err) {
    console.warn('[Sayan BOM Discovery] Fallback warning:', err?.message || err);
    return emptyResult;
  }
};

const matchRealSayanLineForOpOrDoc = (realLines = [], opCode = '', opTitle = '', itemName = '', itemCode = '', opToLineCode = {}) => {
  if (!Array.isArray(realLines) || realLines.length === 0) return null;
  const byCode = new Map(realLines.map((l) => [String(l.code), l]));
  if (opCode && opToLineCode && opToLineCode[opCode] && byCode.has(String(opToLineCode[opCode]))) {
    return byCode.get(String(opToLineCode[opCode]));
  }
  const opNorm = normalizePersian(`${opTitle || ''} ${itemName || ''}`).toLowerCase();
  const findByPred = (pred) => realLines.find((l) => pred(normalizePersian(l.name).toLowerCase(), String(l.code)));

  if (opNorm.includes('مصرف') && opNorm.includes('poy')) {
    return findByPred((n) => n.includes('poy') && n.includes('مصرف')) || findByPred((n) => n.includes('poy')) || null;
  }
  if (opNorm.includes('poy') || String(itemCode || '').startsWith('0102')) {
    return findByPred((n) => n.includes('poy') && !n.includes('مصرف')) || findByPred((n) => n.includes('poy')) || null;
  }
  if (opNorm.includes('مصرف') && (opNorm.includes('dty') || opNorm.includes('پلی استر'))) {
    return findByPred((n) => (n.includes('dty') || n.includes('پلی استر')) && n.includes('مصرف')) || findByPred((n) => n.includes('dty') || n.includes('پلی استر')) || null;
  }
  if (opNorm.includes('dty') || opNorm.includes('پلی استر') || String(itemCode || '').startsWith('0103')) {
    return findByPred((n) => (n.includes('dty') || n.includes('پلی استر')) && !n.includes('مصرف')) || findByPred((n) => n.includes('dty') || n.includes('پلی استر')) || null;
  }
  if (opNorm.includes('شوانتر') || opNorm.includes('شوایتر') || String(itemCode || '').startsWith('0405')) {
    return findByPred((n) => n.includes('شوانتر') || n.includes('شوایتر')) || null;
  }
  if (opNorm.includes('ساپورت') || opNorm.includes('جوشی') || String(itemCode || '').startsWith('0403')) {
    return findByPred((n) => n.includes('ساپورت')) || null;
  }
  if (opNorm.includes('اسپندکس') || opNorm.includes('اسپاندکس') || opNorm.includes('کاور') || String(itemCode || '').startsWith('0401')) {
    return findByPred((n) => n.includes('اسپندکس') || n.includes('اسپاندکس')) || null;
  }
  if (opNorm.includes('کش') || opNorm.includes('قیطان') || String(itemCode || '').startsWith('0402')) {
    return findByPred((n) => n.includes('کش')) || null;
  }
  return null;
};

const buildSayanLineDescriptor = (lineKey, opMetaByCode, lineStatsMap) => {
  const canonical = CANONICAL_SAYAN_PRODUCTION_LINES[lineKey];
  const relatedOps = [];
  for (const meta of opMetaByCode.values()) {
    if (lineKey === 'GENERAL') {
      if (!meta.lineKey && (meta.kind === 'DELIVERY' || meta.kind === 'WASTE' || meta.kind === 'MATERIAL_REQUEST')) {
        relatedOps.push(meta);
      }
    } else if (meta.lineKey === lineKey) {
      relatedOps.push(meta);
    }
  }
  relatedOps.sort((a, b) => Number(a.code) - Number(b.code));
  const opCodes = relatedOps.map((o) => o.code);
  const opTitlesSummary = relatedOps.map((o) => `${o.code}: ${o.title}`).join(' • ');
  const stats = lineStatsMap?.get(lineKey) || { docsCount: 0, cardsCount: 0, producedKg: 0 };

  const statsNote =
    stats.docsCount > 0
      ? `${stats.docsCount.toLocaleString('fa-IR')} سند سایان${stats.producedKg > 0 ? ` • ${round3(stats.producedKg).toLocaleString('fa-IR')} کیلوگرم تولید` : ''}`
      : 'تعریف‌شده در جدول عملیات سایان (STR_TBL_006)';

  if (canonical) {
    return {
      ...canonical,
      machineType: opTitlesSummary || `عملیات سایان (${opCodes.join(' / ')})`,
      supervisorName: '',
      notes: statsNote,
      sayanOrigin: true,
      sayanOpCodes: opCodes,
      sayanDocCount: stats.docsCount,
      sayanProducedKg: round3(stats.producedKg)
    };
  }

  const firstDynamic = relatedOps[0];
  const dynamicName = firstDynamic?.dynamicLineName || firstDynamic?.title || `خط تولید سایان (${opCodes[0] || lineKey})`;
  const primaryOp = opCodes[0] || lineKey.replace(/^DYN_/, '').slice(0, 6);
  const safeIdSuffix = String(lineKey)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || primaryOp;

  return {
    id: `pl_sayan_${safeIdSuffix}`,
    code: `SY-${primaryOp}`.toUpperCase().slice(0, 14),
    name: dynamicName,
    referencePrefix: `OP${primaryOp}`.slice(0, 6),
    machineType: opTitlesSummary || `عملیات سایان (${opCodes.join(' / ')})`,
    supervisorName: '',
    isActive: true,
    sayanOrigin: true,
    sayanOpCodes: opCodes,
    sayanDocCount: stats.docsCount,
    sayanProducedKg: round3(stats.producedKg),
    notes: statsNote
  };
};

const rebuildSayanProductionLines = (erpState, usedLineKeys = new Set(), options = {}) => {
  const {
    resetBeforeSync = false,
    discoveredOpLineKeys = new Set(),
    opMetaByCode = new Map(),
    lineStatsMap = new Map(),
    realSayanLines = [],
    realLineStatsById = new Map()
  } = options;
  erpState.productionLines = Array.isArray(erpState.productionLines) ? erpState.productionLines : [];

  const purgedSeedLineIds = new Set();
  let purgedLinesCount = 0;

  if (resetBeforeSync) {
    const beforeLen = erpState.productionLines.length;
    erpState.productionLines = erpState.productionLines.filter((l) => {
      if (!l) return false;
      const lid = String(l.id || '');
      const lcode = String(l.code || '').trim().toUpperCase();
      // ALWAYS remove legacy fake template seed lines (PL-01..PL-04 / TMT-01 / Barmag / مهندس اکبری...) — NEVER protect them!
      if (isDefaultTemplateSeedProductionLine(l)) {
        if (lid) purgedSeedLineIds.add(lid);
        return false;
      }
      // Remove all previous Sayan-generated lines so they are rebuilt 100% fresh from real live Sayan data
      if (lid.startsWith('pl_sayan_') || lcode.startsWith('SY-') || l.sayanOrigin === true) return false;
      return true;
    });
    purgedLinesCount = Math.max(0, beforeLen - erpState.productionLines.length);
  } else {
    // Even on incremental sync, strip unmistakable fake template seed lines once real Sayan lines exist
    const beforeLen = erpState.productionLines.length;
    erpState.productionLines = erpState.productionLines.filter((l) => {
      if (!l) return false;
      if (isDefaultTemplateSeedProductionLine(l)) {
        if (l.id) purgedSeedLineIds.add(String(l.id));
        return false;
      }
      return true;
    });
    purgedLinesCount = Math.max(0, beforeLen - erpState.productionLines.length);
  }

  const byId = new Map(erpState.productionLines.map((l) => [String(l.id || ''), l]));
  const byCode = new Map(erpState.productionLines.map((l) => [String(l.code || '').trim().toUpperCase(), l]));

  let addedLines = 0;
  const descriptorByLineKey = new Map();

  // PRIORITY 1: Authentic Sayan Production Lines discovered from IND_TBL_* (exact codes 11..18, real titles, basis & active status!)
  if (Array.isArray(realSayanLines) && realSayanLines.length > 0) {
    for (const rl of realSayanLines) {
      const stats = realLineStatsById.get(rl.id) || { docsCount: 0, producedKg: 0, opTitles: [], opCodes: [] };
      const desc = {
        ...rl,
        machineType:
          stats.opTitles.length > 0
            ? stats.opTitles.join(' • ')
            : rl.machineType || (rl.sayanSourceTable ? `تعریف‌شده در ${rl.sayanSourceTable}` : ''),
        sayanOpCodes: stats.opCodes,
        sayanDocCount: stats.docsCount,
        sayanProducedKg: round3(stats.producedKg),
        notes:
          rl.notes ||
          (stats.docsCount > 0
            ? `${stats.docsCount.toLocaleString('fa-IR')} سند سایان${stats.producedKg > 0 ? ` • ${round3(stats.producedKg).toLocaleString('fa-IR')} کیلوگرم تولید` : ''}`
            : '')
      };
      descriptorByLineKey.set(`REAL_${rl.code}`, desc);
      const existing = byId.get(desc.id) || byCode.get(String(desc.code || '').trim().toUpperCase());
      if (existing) {
        existing.code = desc.code;
        existing.name = desc.name;
        existing.referencePrefix = desc.referencePrefix;
        existing.isActive = desc.isActive;
        existing.basisMode = desc.basisMode;
        existing.basisControl = desc.basisControl;
        existing.sayanSourceTable = desc.sayanSourceTable;
        existing.machineType = desc.machineType;
        existing.notes = desc.notes;
        existing.sayanOrigin = true;
        existing.sayanOpCodes = desc.sayanOpCodes;
        existing.sayanDocCount = desc.sayanDocCount;
        existing.sayanProducedKg = desc.sayanProducedKg;
      } else {
        erpState.productionLines.push(desc);
        byId.set(desc.id, desc);
        byCode.set(String(desc.code || '').trim().toUpperCase(), desc);
        addedLines++;
      }
    }
    return { addedLines, purgedLinesCount, purgedSeedLineIds, linesById: byId, descriptorByLineKey };
  }

  // Fallback (offline unit tests or DB without IND_TBL_* lines table): derive from STR_TBL_006 / STR_TBL_010
  const orderedKeys = [];
  const seenKeys = new Set();
  const pushKey = (k) => {
    if (!k || seenKeys.has(k)) return;
    seenKeys.add(k);
    orderedKeys.push(k);
  };

  const canonicalCoreOrder = ['POY', 'DTY', 'SCHWEITER', 'SPANDEX', 'SUPPORT', 'ELASTIC'];
  for (const key of canonicalCoreOrder) {
    if (usedLineKeys.has(key) || discoveredOpLineKeys.has(key)) {
      pushKey(key);
    }
  }
  for (const key of [...usedLineKeys, ...discoveredOpLineKeys]) {
    if (key !== 'GENERAL' && !canonicalCoreOrder.includes(key)) {
      pushKey(key);
    }
  }
  if (usedLineKeys.has('GENERAL')) {
    pushKey('GENERAL');
  }

  for (const key of orderedKeys) {
    const desc = buildSayanLineDescriptor(key, opMetaByCode, lineStatsMap);
    descriptorByLineKey.set(key, desc);
    const existing = byId.get(desc.id) || byCode.get(desc.code);
    if (existing) {
      existing.name = desc.name;
      existing.machineType = desc.machineType;
      if (
        !existing.supervisorName ||
        String(existing.supervisorName).startsWith('سرپرست سالن') ||
        String(existing.supervisorName).startsWith('سرپرست خط') ||
        String(existing.supervisorName) === 'مدیریت تولید'
      ) {
        existing.supervisorName = '';
      }
      existing.notes = desc.notes;
      existing.sayanOrigin = true;
      existing.sayanOpCodes = desc.sayanOpCodes;
      existing.sayanDocCount = desc.sayanDocCount;
      existing.sayanProducedKg = desc.sayanProducedKg;
    } else {
      erpState.productionLines.push(desc);
      byId.set(desc.id, desc);
      byCode.set(desc.code, desc);
      addedLines++;
    }
  }

  return { addedLines, purgedLinesCount, purgedSeedLineIds, linesById: byId, descriptorByLineKey };
};

const buildSayanBomsFromInd21 = (ind21Rows = [], itemByCode = new Map(), fallbackNameMap = {}) => {
  const byFinished = new Map();
  for (const r of ind21Rows || []) {
    const finCode = toEnDigits(safeTrim(r.FinishedItemCode ?? r.Field_004));
    const compCode = toEnDigits(safeTrim(r.ComponentItemCode ?? r.Field_005 ?? r.Field_006));
    const qty = safeNum(r.ComponentQty ?? r.Field_007 ?? r.Field_008, 0);
    const wastePercent = safeNum(r.WastePercent ?? r.Field_009, 0);
    if (!isValidSayanItemCode(finCode) || !isValidSayanItemCode(compCode) || finCode === compCode || qty <= 0) {
      continue;
    }
    // STRICT: Only accept verified real item codes for BOTH finished item and component (never spec/group numbers!)
    const finItem = itemByCode.get(finCode);
    const compItem = itemByCode.get(compCode);
    const finNameCandidate = safeTrim(finItem?.name || fallbackNameMap[finCode]?.name);
    const compNameCandidate = safeTrim(compItem?.name || fallbackNameMap[compCode]?.name);
    if (!isValidSayanItemName(finNameCandidate, finCode) || !isValidSayanItemName(compNameCandidate, compCode)) {
      continue;
    }
    if (!byFinished.has(finCode)) byFinished.set(finCode, []);
    const list = byFinished.get(finCode);
    if (!list.some((x) => x.compCode === compCode)) {
      list.push({ compCode, qty, wastePercent });
    }
  }

  const mappedBoms = [];
  let idx = 1;
  for (const [finCode, comps] of byFinished.entries()) {
    const finItem = itemByCode.get(finCode);
    const finName = finItem?.name || fallbackNameMap[finCode]?.name || finCode;
    const components = comps.map((ce, cIdx) => {
      const cItem = itemByCode.get(ce.compCode);
      const cName = cItem?.name || fallbackNameMap[ce.compCode]?.name || ce.compCode;
      const cCat = cItem?.category === 'PACKAGING' || ce.compCode.startsWith('02') ? 'PACKAGING' : 'RAW_MATERIAL';
      return {
        id: `bomc_sayan_${finCode}_${ce.compCode}_${cIdx + 1}`,
        itemId: cItem?.id || `itm_sayan_${ce.compCode}`,
        itemCode: ce.compCode,
        itemName: cName,
        category: cCat,
        consumptionBasis: 'PER_KG_NET',
        qtyPerKgOutput: Number(ce.qty.toFixed(4)),
        unit: cItem?.unit || 'کیلوگرم',
        unitCostRials: Math.round(safeNum(cItem?.unitCost, 0)),
        wastePercent: ce.wastePercent || 0
      };
    });
    const avgWaste = components.length > 0
      ? Number((components.reduce((s, c) => s + safeNum(c.wastePercent, 0), 0) / components.length).toFixed(2))
      : 0;
    mappedBoms.push({
      id: `bom_sayan_${finCode}`,
      code: `BOM-SY-${String(idx++).padStart(3, '0')}`,
      title: `فرمول ساخت ${finName} (سایان)`,
      finishedItemId: finItem?.id || `itm_sayan_${finCode}`,
      finishedItemCode: finCode,
      finishedItemName: finName,
      finishedItemIds: [finItem?.id || `itm_sayan_${finCode}`],
      finishedItemCodes: [finCode],
      finishedItemNames: [finName],
      version: '1.0-SAYAN',
      wastePercent: avgWaste,
      directLaborPerKg: 0,
      factoryOverheadPerKg: 0,
      components,
      status: 'ACTIVE',
      updatedAt: Date.now(),
      createdAt: Date.now(),
      createdBy: 'SAYAN_PRODUCTION_SYNC',
      notes: 'استخراج‌شده از فرمول‌های ساخت سایان (IND_TBL_021)'
    });
  }
  return mappedBoms;
};

/**
 * Builds Delkam BOMs from dynamically discovered Sayan Formula Master (`تعریف فرمول های تولید`)
 * + BOM Materials Detail (`لیست مواد (BOM)`).
 */
const buildSayanBomsFromDiscoveredFormulas = (
  discoveredBoms = null,
  itemByCode = new Map(),
  fallbackNameMap = {},
  empiricalByFinishedCode = new Map()
) => {
  const formulas = Array.isArray(discoveredBoms?.formulas) ? discoveredBoms.formulas : [];
  if (formulas.length === 0) return [];

  const mappedBoms = [];
  let idx = 1;
  for (const f of formulas) {
    const fCode = toEnDigits(safeTrim(f.code || f.pk));
    const fTitle = safeTrim(f.title);
    if (!fCode || !fTitle) continue;

    const finCode = toEnDigits(safeTrim(f.finishedItemCode));
    const finItem = finCode ? itemByCode.get(finCode) : null;
    const finName = finItem?.name || (finCode ? fallbackNameMap[finCode]?.name : '') || fTitle;

    const finishedList = Array.isArray(f.finishedItems) && f.finishedItems.length > 0
      ? f.finishedItems
      : finCode
        ? [{ itemCode: finCode, itemName: finName }]
        : [];
    const finishedItemIds = [];
    const finishedItemCodes = [];
    const finishedItemNames = [];
    for (const fi of finishedList) {
      const c = toEnDigits(safeTrim(fi?.itemCode));
      if (!c) continue;
      const itm = itemByCode.get(c);
      finishedItemIds.push(itm?.id || `itm_sayan_${c}`);
      finishedItemCodes.push(c);
      finishedItemNames.push(itm?.name || safeTrim(fi?.itemName) || fallbackNameMap[c]?.name || c);
    }

    let rawComponents = Array.isArray(f.components) ? f.components : [];
    let derivedFromCards = false;
    if (rawComponents.length === 0 && finCode && empiricalByFinishedCode.has(finCode)) {
      rawComponents = empiricalByFinishedCode.get(finCode).components || [];
      derivedFromCards = rawComponents.length > 0;
    }

    const components = rawComponents
      .filter((ce) => ce && safeNum(ce.qty, 0) > 0)
      .map((ce, cIdx) => {
        const compCode = toEnDigits(safeTrim(ce.compCode));
        const cItem = itemByCode.get(compCode);
        const cName = cItem?.name || safeTrim(ce.compName) || fallbackNameMap[compCode]?.name || ce.slotName || compCode;
        const cCat = cItem?.category === 'PACKAGING' || compCode.startsWith('02') ? 'PACKAGING' : 'RAW_MATERIAL';
        const basis =
          ce.consumptionBasis === 'PER_CONE' ||
          ce.consumptionBasis === 'PER_CARTON' ||
          ce.consumptionBasis === 'PERCENT_OF_NET' ||
          ce.consumptionBasis === 'PER_KG_NET'
            ? ce.consumptionBasis
            : 'PER_KG_NET';
        return {
          id: `bomc_sayan_frm_${fCode}_${compCode || cIdx}_${cIdx + 1}`,
          itemId: cItem?.id || (compCode ? `itm_sayan_${compCode}` : `itm_sayan_comp_${cIdx + 1}`),
          itemCode: compCode,
          itemName: cName,
          category: cCat,
          consumptionBasis: basis,
          qtyPerKgOutput: Number(safeNum(ce.qty, 0).toFixed(6)),
          unit: cItem?.unit || ce.unit || (basis === 'PER_CONE' || basis === 'PER_CARTON' ? 'عدد' : 'کیلوگرم'),
          unitCostRials: Math.round(safeNum(cItem?.unitCost, 0)),
          wastePercent: Number(safeNum(ce.wastePercent, 0).toFixed(2)),
          ...(ce.rawExpr ? { sayanFormulaExpr: ce.rawExpr } : {}),
          ...(ce.slotName ? { sayanSlotName: ce.slotName } : {}),
          ...(ce.paramCode ? { sayanParamRef: ce.paramCode } : {}),
          ...(ce.paramTitle ? { sayanParamTitle: ce.paramTitle } : {}),
          ...(ce.sortOrder ? { sortOrder: safeNum(ce.sortOrder, cIdx + 1) } : {})
        };
      });

    const avgWaste = components.length > 0
      ? Number((components.reduce((s, c) => s + safeNum(c.wastePercent, 0), 0) / components.length).toFixed(2))
      : 0;

    const finishedItemId = finishedItemIds[0] || finItem?.id || (finCode ? `itm_sayan_${finCode}` : '');
    const safeBomCode = /^BOM-/i.test(fCode) ? fCode : `BOM-SY-${fCode}`;
    const groupPrefix = f.formulaGroupName ? `[${f.formulaGroupName}] ` : '';

    mappedBoms.push({
      id: `bom_sayan_frm_${fCode.replace(/[^A-Za-z0-9_-]/g, '_')}`,
      code: safeBomCode || `BOM-SY-${String(idx).padStart(3, '0')}`,
      title: `${groupPrefix}${fTitle}`,
      finishedItemId,
      finishedItemCode: finishedItemCodes[0] || finCode || fCode,
      finishedItemName: finishedItemNames[0] || finName,
      finishedItemIds,
      finishedItemCodes,
      finishedItemNames,
      formulaGroupCode: f.formulaGroupCode || '',
      formulaGroupName: f.formulaGroupName || '',
      rootGroupCode: f.rootGroupCode || '',
      rootGroupName: f.rootGroupName || '',
      groupPath: f.groupPath || '',
      isGroupTemplate: Boolean(f.isGroupTemplate),
      inheritedFromGroupCode: f.inheritedFromGroupCode || '',
      linkedItemGroupPrefix: f.linkedItemGroupPrefix || '',
      linkedLineCodes: Array.isArray(f.linkedLineCodes) ? f.linkedLineCodes : [],
      linkedCardTypeCode: f.linkedCardTypeCode || '',
      linkedOpCodes: Array.isArray(f.linkedOpCodes) ? f.linkedOpCodes : [],
      sayanFormulaCode: fCode,
      sayanFormulaQtyExpr: f.formulaQtyExpr || '',
      sayanFormulaSerialExpr: f.formulaSerialExpr || '',
      sayanSourceTable: f.sourceTable || discoveredBoms?.sourceTable || '',
      sayanDetailTable: f.detailTable || discoveredBoms?.detailTable || '',
      sayanParameters: Array.isArray(f.parameters) ? f.parameters : [],
      sayanSlots: Array.isArray(f.slots) ? f.slots : [],
      sayanLineDefaults: f.sayanLineDefaults || undefined,
      version: '1.0-SAYAN',
      wastePercent: avgWaste,
      directLaborPerKg: 0,
      factoryOverheadPerKg: 0,
      components,
      status: f.isActive === false ? 'ARCHIVED' : 'ACTIVE',
      updatedAt: Date.now(),
      createdAt: Date.now(),
      createdBy: 'SAYAN_PRODUCTION_SYNC',
      notes: derivedFromCards
        ? `فرمول تولید سایان (${f.sourceTable || 'IND_TBL_002'}${f.formulaQtyExpr ? ` | مقدار: ${f.formulaQtyExpr}` : ''}${f.formulaSerialExpr ? ` | سری: ${f.formulaSerialExpr}` : ''}) — اقلام مصرفی تکمیل‌شده از کارت‌های تولید واقعی سایان`
        : `فرمول تولید سایان (${f.sourceTable || 'IND_TBL_002'}${f.detailTable ? ` + ${f.detailTable}` : ''}${f.formulaQtyExpr ? ` | مقدار: ${f.formulaQtyExpr}` : ''}${f.formulaSerialExpr ? ` | سری: ${f.formulaSerialExpr}` : ''})${f.isGroupTemplate ? ' [الگوی مشترک گروه]' : ''}`
    });
    idx++;
  }
  return mappedBoms;
};

/**
 * Computes accurate empirical BOM consumption ratios per 1kg finished output from active-FY paired Sayan production cards.
 * Used as fallback/enrichment whenever SQL BOM detail rows are absent or incomplete.
 */
const computeEmpiricalBomStatsFromCards = (sayanVoucherById = new Map()) => {
  const aggByFinished = new Map();
  for (const v of sayanVoucherById.values()) {
    if (!v || v.sayanDocCategory !== 'UNIFIED_CARD') continue;
    const finCode = toEnDigits(safeTrim(v.itemCode));
    const netKg = safeNum(v.totalNetWeightKg, 0);
    const consumed = Array.isArray(v.consumedMaterials) ? v.consumedMaterials : [];
    if (!finCode || netKg <= 0.05 || consumed.length === 0) continue;

    let entry = aggByFinished.get(finCode);
    if (!entry) {
      entry = {
        finCode,
        finItemId: v.itemId || '',
        finName: safeTrim(v.itemName) || finCode,
        lineName: safeTrim(v.lineName) || '',
        cardsCount: 0,
        totalOutputKg: 0,
        totalWasteKg: 0,
        compMap: new Map()
      };
      aggByFinished.set(finCode, entry);
    }
    entry.cardsCount += 1;
    entry.totalOutputKg += netKg;
    entry.totalWasteKg += Math.max(0, safeNum(v.wasteQtyKg, 0));
    if (!entry.finName && v.itemName) entry.finName = safeTrim(v.itemName);

    for (const cm of consumed) {
      const cCode = toEnDigits(safeTrim(cm.itemCode));
      const cQty = safeNum(cm.qtyKg ?? cm.quantity, 0);
      if (!cCode || cCode === finCode || cQty <= 0) continue;
      let cAgg = entry.compMap.get(cCode);
      if (!cAgg) {
        cAgg = {
          compCode: cCode,
          compName: safeTrim(cm.itemName) || cCode,
          unit: safeTrim(cm.unit) || 'کیلوگرم',
          totalQty: 0
        };
        entry.compMap.set(cCode, cAgg);
      }
      cAgg.totalQty += cQty;
    }
  }

  const empiricalByFinishedCode = new Map();
  for (const [finCode, entry] of aggByFinished.entries()) {
    if (entry.totalOutputKg <= 0.05 || entry.compMap.size === 0) continue;
    const components = [];
    for (const cAgg of entry.compMap.values()) {
      const ratio = cAgg.totalQty / entry.totalOutputKg;
      if (ratio <= 0.0001 || ratio > 500) continue;
      components.push({
        compCode: cAgg.compCode,
        compName: cAgg.compName,
        unit: cAgg.unit,
        qty: Number(ratio.toFixed(4)),
        wastePercent: 0
      });
    }
    if (components.length === 0) continue;
    components.sort((a, b) => b.qty - a.qty);
    const wastePercent = entry.totalOutputKg > 0
      ? Number(Math.min(35, (entry.totalWasteKg / (entry.totalOutputKg + entry.totalWasteKg)) * 100).toFixed(2))
      : 0;
    empiricalByFinishedCode.set(finCode, {
      ...entry,
      wastePercent,
      components: components.slice(0, 18)
    });
  }
  return empiricalByFinishedCode;
};

const buildEmpiricalBomsFromSayanCards = (
  empiricalByFinishedCode = new Map(),
  itemByCode = new Map(),
  fallbackNameMap = {}
) => {
  if (!empiricalByFinishedCode || empiricalByFinishedCode.size === 0) return [];
  const sortedEntries = Array.from(empiricalByFinishedCode.values()).sort(
    (a, b) => b.totalOutputKg - a.totalOutputKg
  );
  const mappedBoms = [];
  let idx = 1;
  for (const entry of sortedEntries) {
    const finItem = itemByCode.get(entry.finCode);
    const finName = finItem?.name || fallbackNameMap[entry.finCode]?.name || entry.finName || entry.finCode;
    const components = entry.components.map((ce, cIdx) => {
      const cItem = itemByCode.get(ce.compCode);
      const cName = cItem?.name || fallbackNameMap[ce.compCode]?.name || ce.compName || ce.compCode;
      const cCat = cItem?.category === 'PACKAGING' || ce.compCode.startsWith('02') ? 'PACKAGING' : 'RAW_MATERIAL';
      return {
        id: `bomc_sayan_emp_${entry.finCode}_${ce.compCode}_${cIdx + 1}`,
        itemId: cItem?.id || `itm_sayan_${ce.compCode}`,
        itemCode: ce.compCode,
        itemName: cName,
        category: cCat,
        consumptionBasis: 'PER_KG_NET',
        qtyPerKgOutput: Number(ce.qty.toFixed(4)),
        unit: cItem?.unit || ce.unit || 'کیلوگرم',
        unitCostRials: Math.round(safeNum(cItem?.unitCost, 0)),
        wastePercent: entry.wastePercent
      };
    });

    const finId = finItem?.id || entry.finItemId || `itm_sayan_${entry.finCode}`;
    mappedBoms.push({
      id: `bom_sayan_${entry.finCode}`,
      code: `BOM-SY-${String(idx++).padStart(3, '0')}`,
      title: `فرمول تولید ${finName}`,
      finishedItemId: finId,
      finishedItemCode: entry.finCode,
      finishedItemName: finName,
      finishedItemIds: [finId],
      finishedItemCodes: [entry.finCode],
      finishedItemNames: [finName],
      formulaGroupName: entry.lineName || '',
      version: '1.0-SAYAN-CARD',
      wastePercent: entry.wastePercent,
      directLaborPerKg: 0,
      factoryOverheadPerKg: 0,
      components,
      status: 'ACTIVE',
      updatedAt: Date.now(),
      createdAt: Date.now(),
      createdBy: 'SAYAN_PRODUCTION_SYNC',
      notes: `استخراج‌شده از میانگین مصرف واقعی ${entry.cardsCount.toLocaleString('fa-IR')} کارت تولید سایان (${round3(entry.totalOutputKg).toLocaleString('fa-IR')} کیلوگرم)`
    });
  }
  return mappedBoms;
};

/**
 * Pure deterministic converter:
 * Takes raw Sayan Production headers (STR_TBL_010), lines (STR_TBL_011), op definitions (STR_TBL_006),
 * discovered Sayan BOM tables, optional flat BOM rows (IND_TBL_021), and fallback item names, and cleanly registers:
 *  - Unified Single-Stage Production Vouchers (paired Output + Consumption + Scrap per Production Card / SubCode)
 *  - Standalone Production Docs (65 Delivery, 63 Scrap, 60 Material Request, unlinked docs)
 *  - Daily Consolidated Production Orders per Line
 *  - Canonical Production Lines & Sayan BOMs
 *
 * Strictly preserves 100% of manual Delkam records and NEVER mutates authoritative Sayan warehouse stock balances.
 * Exported directly for unit & parity testing!
 */
export const applySayanProductionRowsToErpState = ({
  erpState,
  headerRows = [],
  lineRows = [],
  opRows = [],
  gnr02UnitRows = [],
  ind21Rows = [],
  discoveredBoms = null,
  realSayanLines = [],
  opToLineCode = {},
  fallbackNameMap = {},
  fyCode = 4,
  incremental = false,
  resetBeforeSync = false,
  isolateFromWarehouses = false
}) => {
  if (!erpState || typeof erpState !== 'object') {
    throw new Error('erpState نامعتبر است.');
  }
  const effectiveReset = Boolean(resetBeforeSync) && !Boolean(incremental);

  erpState.productionLines = Array.isArray(erpState.productionLines) ? erpState.productionLines : [];
  erpState.productionVouchers = Array.isArray(erpState.productionVouchers) ? erpState.productionVouchers : [];
  erpState.productionOrders = Array.isArray(erpState.productionOrders) ? erpState.productionOrders : [];
  erpState.boms = Array.isArray(erpState.boms) ? erpState.boms : [];
  erpState.items = Array.isArray(erpState.items) ? erpState.items : [];
  erpState.warehouses = Array.isArray(erpState.warehouses) ? erpState.warehouses : [];

  // 1. Build operation lookup dynamically from ALL STR_TBL_006 production ops + canonical verified defaults
  const opMetaByCode = new Map();
  const discoveredOpLineKeys = new Set();
  for (const [code, def] of Object.entries(SAYAN_PRODUCTION_OP_DEFS)) {
    opMetaByCode.set(code, { ...def, discoveredFromSayan: false });
  }
  for (const r of opRows || []) {
    const code = sanitizeSqlOpCode(r.OpCode ?? r.Field_003 ?? r.Field_001);
    const title = safeTrim(r.OpTitle ?? r.Field_004 ?? r.Field_002);
    const dir = safeNum(r.Direction ?? r.Field_010, 0);
    const usedInProdWh = Boolean(r.UsedInProdWarehouse);
    if (!code) continue;
    const classified = classifySayanProductionOp(code, title, dir, usedInProdWh);
    if (!classified) continue;
    opMetaByCode.set(code, classified);
    if (classified.lineKey) discoveredOpLineKeys.add(classified.lineKey);
  }

  // 2. Index existing items & warehouses (read-only on stock; add only missing production items with stockQty=0)
  const itemByCode = new Map();
  for (const it of erpState.items) {
    const c = toEnDigits(safeTrim(it?.code));
    if (c) itemByCode.set(c, it);
  }
  const whByCode = new Map();
  for (const w of erpState.warehouses) {
    const c = toEnDigits(safeTrim(w?.code));
    if (c) whByCode.set(c, w);
  }

  const ensureProductionWarehouseRef = (whCode, whNameRaw) => {
    const code = toEnDigits(safeTrim(whCode)) || '12';
    const existing = whByCode.get(code);
    if (existing) return existing;
    const name = safeTrim(whNameRaw) || (code === '12' ? 'انبار تولید' : `انبار ${code}`);
    const wh = {
      id: `wh_sayan_${code}`,
      code,
      name,
      type: code === '12' || name.includes('تولید') ? 'PRODUCTION_FLOOR' : code === '13' || name.includes('ضایعات') ? 'WASTE' : 'FINISHED_YARN',
      location: '',
      managerName: '',
      isProductionFloor: code === '12',
      assignedGroupIds: [],
      assignedItemIds: [],
      sayanOrigin: true
    };
    if (!isolateFromWarehouses) {
      erpState.warehouses.push(wh);
      whByCode.set(code, wh);
    }
    return wh;
  };

  const ensureItemRef = (rawItemCode, rawItemName, rawUnit, whId) => {
    const code = toEnDigits(safeTrim(rawItemCode));
    if (!isValidSayanItemCode(code)) {
      return { id: '', code: '', name: safeTrim(rawItemName) || 'کالای تولیدی', unit: safeTrim(rawUnit) || 'کیلوگرم', unitCost: 0 };
    }
    const existing = itemByCode.get(code);
    if (existing) return existing;
    const candidateName = safeTrim(rawItemName);
    const fbName = safeTrim(fallbackNameMap[code]?.name);
    const finalName = isValidSayanItemName(candidateName, code)
      ? candidateName
      : isValidSayanItemName(fbName, code)
      ? fbName
      : `کالای ${code}`;
    const cat = code.startsWith('01')
      ? 'RAW_MATERIAL'
      : code.startsWith('05')
      ? 'WASTE'
      : code.startsWith('02') || code.startsWith('03')
      ? 'PACKAGING'
      : 'FINISHED_YARN';
    const created = {
      id: `itm_sayan_${code}`,
      code,
      name: finalName,
      category: cat,
      unit: safeTrim(rawUnit) || 'کیلوگرم',
      warehouseId: whId || 'wh_sayan_12',
      stockQty: 0,
      unitCost: 0,
      salesPrice: 0,
      isActive: true,
      sayanOrigin: true
    };
    erpState.items.push(created);
    itemByCode.set(code, created);
    return created;
  };

  // 3. Group STR_TBL_011 line rows by (FyCode | ArchiveCode | SubSystem) & fallback (FyCode | ArchiveCode)
  const linesByExactKey = new Map();
  const linesByFallbackKey = new Map();
  for (const lr of lineRows || []) {
    const fy = toEnDigits(safeTrim(lr.FyCode ?? lr.Field_003));
    const arch = toEnDigits(safeTrim(lr.ArchiveCode ?? lr.Field_004));
    const subSys = toEnDigits(safeTrim(lr.SubSystem ?? lr.Field_012));
    if (!arch) continue;
    const exactKey = `${fy}|${arch}|${subSys}`;
    const fbKey = `${fy}|${arch}`;
    if (!linesByExactKey.has(exactKey)) linesByExactKey.set(exactKey, []);
    linesByExactKey.get(exactKey).push(lr);
    if (!linesByFallbackKey.has(fbKey)) linesByFallbackKey.set(fbKey, []);
    linesByFallbackKey.get(fbKey).push(lr);
  }

  // 4. Normalize every raw Sayan production document header + lines
  //    CRITICAL: Never drop valid Sayan documents fetched for t10.Field_004 = fyCode based on a guessed 1401+fyCode formula!
  //    Instead, detect the authentic Shamsi fiscal year from the actual Sayan document dates themselves.
  const unitNameByCode = new Map([
    ['11', 'عدد'],
    ['12', 'کیلوگرم'],
    ['13', 'متر'],
    ['14', 'لیتر'],
    ['15', 'بسته'],
    ['16', 'کارتن']
  ]);
  for (const ur of gnr02UnitRows || []) {
    const uc = toEnDigits(safeTrim(ur.UnitCode ?? ur.Field_006));
    const un = safeTrim(ur.UnitName ?? ur.Field_003);
    if (uc && un) unitNameByCode.set(uc, un);
  }

  const normalizedDocs = [];
  let maxHeaderId = 0;
  let skippedWrongYearDocs = 0;
  const docShamsiYearCounts = new Map();

  for (const h of headerRows || []) {
    const headerId = safeNum(h.HeaderId ?? h.Field_001, 0);
    if (headerId > maxHeaderId) maxHeaderId = headerId;

    const fy = toEnDigits(safeTrim(h.FyCode ?? h.Field_004)) || (fyCode !== 'ALL' ? String(fyCode) : '4');
    if (fyCode !== 'ALL' && fy && String(fy) !== String(fyCode)) {
      skippedWrongYearDocs++;
      continue;
    }

    const archiveCode = toEnDigits(safeTrim(h.ArchiveCode ?? h.Field_005));
    const docNo = toEnDigits(safeTrim(h.DocNo ?? h.Field_006)) || archiveCode;
    const subCode = toEnDigits(safeTrim(h.SubCode ?? h.Field_007));
    const opCode = sanitizeSqlOpCode(h.OpCode ?? h.Field_009);
    const subSys = toEnDigits(safeTrim(h.SubSystem ?? h.Field_018)) || '1';
    if (!archiveCode || !opCode) continue;

    let opMeta = opMetaByCode.get(opCode);
    if (!opMeta) {
      opMeta = classifySayanProductionOp(opCode, safeTrim(h.OpTitle), 0, true) || {
        code: opCode,
        title: safeTrim(h.OpTitle) || `عملیات تولید ${opCode}`,
        kind: 'OTHER',
        lineKey: `DYN_OP_${opCode}`,
        dynamicLineName: safeTrim(h.OpTitle) || `خط تولید (عملیات ${opCode})`,
        direction: 0,
        discoveredFromSayan: true
      };
      opMetaByCode.set(opCode, opMeta);
      if (opMeta.lineKey) discoveredOpLineKeys.add(opMeta.lineKey);
    }

    const whCode = toEnDigits(safeTrim(h.WarehouseCode ?? h.Field_011)) || '12';
    const whObj = ensureProductionWarehouseRef(whCode, h.WarehouseName);
    const { dateJalali, timeExact } = formatDateTimeFromSayan(h.DocDate ?? h.Field_008);
    const docYr = extractShamsiYear(dateJalali);
    if (docYr) {
      docShamsiYearCounts.set(docYr, (docShamsiYearCounts.get(docYr) || 0) + 1);
    }

    const headerDescText = safeTrim(h.HeaderDesc ?? h.Field_029);
    const referenceText = safeTrim(h.ReferenceText) || headerDescText;
    const notesText = safeTrim(h.Notes ?? h.Field_017);
    const cardNo = extractSayanProductionCardNo(`${referenceText} ${headerDescText}`, notesText);
    const headerAmount = Math.round(safeNum(h.TotalAmount ?? h.Field_037, 0));

    const matchedLines =
      linesByExactKey.get(`${fy}|${archiveCode}|${subSys}`) ||
      linesByFallbackKey.get(`${fy}|${archiveCode}`) ||
      [];

    const parsedLines = [];
    let docTotalQty = 0;
    let docTotalGross = 0;
    let docTotalCartons = 0;
    let docTotalAmount = 0;

    for (let li = 0; li < matchedLines.length; li++) {
      const l = matchedLines[li];
      const itemCode = toEnDigits(safeTrim(l.ItemCode ?? l.Field_005));
      const qty = round3(safeNum(l.Quantity ?? l.Field_006, 0));
      const rawField007 = safeNum(l.Field007Val ?? l.Field_007, 0);
      const rawField009 = safeNum(l.UnitPrice ?? l.Field_009, 0);
      const explicitTotal = Math.round(safeNum(l.LineTotal, 0));
      let unitPrice = 0;
      let resolvedLineTotal = 0;
      if (rawField007 > 0 && qty > 0) {
        if (rawField009 > 10 && Math.abs(rawField009 * qty - rawField007) / rawField007 < 0.05) {
          unitPrice = Math.round(rawField009);
          resolvedLineTotal = Math.round(rawField007);
        } else {
          resolvedLineTotal = Math.round(rawField007);
          unitPrice = Math.round(rawField007 / qty);
        }
      } else if (rawField009 > 10) {
        unitPrice = Math.round(rawField009);
        resolvedLineTotal = explicitTotal > 0 ? explicitTotal : Math.round(qty * unitPrice);
      } else if (explicitTotal > 0 && qty > 0) {
        resolvedLineTotal = explicitTotal;
        unitPrice = Math.round(explicitTotal / qty);
      }
      const rawUnitCode = toEnDigits(safeTrim(l.UnitCode ?? l.Field_036 ?? l.ItemUnitCode));
      const resolvedUnitName = safeTrim(l.UnitName) || unitNameByCode.get(rawUnitCode) || '';
      const itemRef = ensureItemRef(itemCode, l.ItemName, resolvedUnitName, whObj.id);
      const effectiveUnitCost = unitPrice > 0 ? unitPrice : Math.round(safeNum(itemRef.unitCost, 0));
      const lineTotal = resolvedLineTotal > 0 ? resolvedLineTotal : Math.round(qty * effectiveUnitCost);
      const barcode = safeTrim(l.Barcode ?? l.Field_028 ?? l.Field_011);
      const detailNote = safeTrim(l.DetailNote ?? l.Field_031);
      const cartons = Math.max(0, parseInt(String(l.CartonsCount ?? 0), 10) || 0);
      const grossQty = safeNum(l.GrossWeightKg, 0) > qty ? round3(l.GrossWeightKg) : qty;

      docTotalQty = round3(docTotalQty + qty);
      docTotalGross = round3(docTotalGross + grossQty);
      docTotalCartons += cartons;
      docTotalAmount += lineTotal;

      parsedLines.push({
        lineId: safeTrim(l.LineId ?? l.Field_001) || `${archiveCode}_${li + 1}`,
        itemId: itemRef.id,
        itemCode: itemRef.code || itemCode,
        itemName: itemRef.name,
        unit: resolvedUnitName || itemRef.unit || 'کیلوگرم',
        qty,
        grossWeightKg: grossQty,
        cartonsCount: cartons,
        unitCostRials: effectiveUnitCost,
        totalCostRials: lineTotal,
        barcode: barcode && !isGuidLike(barcode) ? barcode : '',
        detailNote
      });
    }

    const effectiveDocAmount = headerAmount > 0 ? headerAmount : docTotalAmount;
    const primaryItem = parsedLines[0] || null;
    const lineKey = inferLineKeyFromItemOrOp(opCode, primaryItem?.itemCode, primaryItem?.itemName, opMetaByCode);

    normalizedDocs.push({
      headerId,
      fy,
      archiveCode,
      docNo,
      subCode,
      subSys,
      opCode,
      opTitle: opMeta.title,
      opKind: opMeta.kind,
      lineKey,
      warehouseId: whObj.id,
      warehouseCode: whObj.code,
      warehouseName: whObj.name,
      dateJalali,
      timeExact,
      referenceText,
      notesText,
      cardNo,
      totalQty: docTotalQty,
      totalGrossKg: docTotalGross,
      cartonsCount: docTotalCartons,
      amountRials: effectiveDocAmount,
      lines: parsedLines
    });
  }

  // Determine authentic active Shamsi year from majority of returned Sayan docs (or fallback to fyCode)
  let activeShamsiYear = fyCode !== 'ALL' ? getShamsiYearForFyCode(fyCode) : null;
  if (fyCode !== 'ALL' && docShamsiYearCounts.size > 0) {
    let bestYr = '';
    let bestCnt = -1;
    for (const [yr, cnt] of docShamsiYearCounts.entries()) {
      if (cnt > bestCnt) {
        bestCnt = cnt;
        bestYr = yr;
      }
    }
    if (bestYr) activeShamsiYear = bestYr;
  }
  if (activeShamsiYear) {
    erpState.activeFiscalYear = activeShamsiYear;
    const existingFys = Array.isArray(erpState.fiscalYears) ? erpState.fiscalYears : ['1405', '1404', '1403'];
    if (!existingFys.includes(activeShamsiYear)) {
      erpState.fiscalYears = [activeShamsiYear, ...existingFys];
    }
  }

  // 5. Consolidate Production Cards into Unified Single-Stage Vouchers + compute real per-line Sayan stats
  const groupsMap = new Map();
  const usedLineKeys = new Set();
  const lineStatsMap = new Map();

  const hasRealLines = Array.isArray(realSayanLines) && realSayanLines.length > 0;
  const realLineStatsById = new Map();
  for (const rl of realSayanLines || []) {
    realLineStatsById.set(rl.id, { docsCount: 0, producedKg: 0, opTitles: [], opCodes: [] });
  }

  for (const doc of normalizedDocs) {
    usedLineKeys.add(doc.lineKey);
    const st = lineStatsMap.get(doc.lineKey) || { docsCount: 0, cardsCount: 0, producedKg: 0 };
    st.docsCount += 1;
    if (doc.opKind === 'OUTPUT') {
      st.producedKg = round3(st.producedKg + safeNum(doc.totalQty, 0));
    }
    lineStatsMap.set(doc.lineKey, st);

    if (hasRealLines) {
      const pItem = doc.lines?.[0];
      const matchedRealLine = matchRealSayanLineForOpOrDoc(
        realSayanLines,
        doc.opCode,
        doc.opTitle,
        pItem?.itemName,
        pItem?.itemCode,
        opToLineCode
      );
      if (matchedRealLine) {
        doc.matchedRealLineId = matchedRealLine.id;
        doc.matchedRealLineName = matchedRealLine.name;
        const rs = realLineStatsById.get(matchedRealLine.id);
        if (rs) {
          rs.docsCount += 1;
          if (doc.opKind === 'OUTPUT') {
            rs.producedKg = round3(rs.producedKg + safeNum(doc.totalQty, 0));
          }
          if (doc.opCode && !rs.opCodes.includes(doc.opCode)) {
            rs.opCodes.push(doc.opCode);
            rs.opTitles.push(`${doc.opCode}: ${doc.opTitle}`);
          }
        }
      }
    }

    const isPairableCardOp =
      doc.opKind === 'OUTPUT' ||
      doc.opKind === 'CONSUMPTION' ||
      (Boolean(doc.cardNo) && (doc.opKind === 'WASTE' || doc.opKind === 'MATERIAL_REQUEST'));

    let groupKey = '';
    if (doc.cardNo && isPairableCardOp) {
      groupKey = `CARD|${doc.fy}|${doc.cardNo}`;
    } else if ((doc.opKind === 'OUTPUT' || doc.opKind === 'CONSUMPTION') && doc.subCode && doc.subCode !== '0') {
      groupKey = `SUB|${doc.fy}|${doc.lineKey}|${doc.subCode}`;
    } else {
      groupKey = `DOC|${doc.fy}|${doc.archiveCode}|${doc.opCode}`;
    }

    if (!groupsMap.has(groupKey)) {
      groupsMap.set(groupKey, {
        groupKey,
        fy: doc.fy,
        cardNo: doc.cardNo,
        subCode: doc.subCode,
        docs: []
      });
    }
    const grp = groupsMap.get(groupKey);
    grp.docs.push(doc);
    if (!grp.cardNo && doc.cardNo) grp.cardNo = doc.cardNo;
    if (!grp.subCode && doc.subCode) grp.subCode = doc.subCode;
  }

  const { addedLines, purgedLinesCount, purgedSeedLineIds, descriptorByLineKey } = rebuildSayanProductionLines(
    erpState,
    usedLineKeys,
    {
      resetBeforeSync: effectiveReset,
      discoveredOpLineKeys,
      opMetaByCode,
      lineStatsMap,
      realSayanLines,
      realLineStatsById
    }
  );

  // 6. Convert each consolidated group into an authoritative ErpProductionVoucher
  const mappedVouchers = [];
  let unifiedCardsCount = 0;
  let deliveryDocsCount = 0;
  let wasteDocsCount = 0;
  let requestDocsCount = 0;
  let totalProducedKg = 0;
  let totalConsumedKgAll = 0;
  let totalWasteKgAll = 0;

  for (const grp of groupsMap.values()) {
    const outputDocs = grp.docs.filter((d) => d.opKind === 'OUTPUT');
    const consumptionDocs = grp.docs.filter((d) => d.opKind === 'CONSUMPTION');
    const wasteDocs = grp.docs.filter((d) => d.opKind === 'WASTE');
    const deliveryDocs = grp.docs.filter((d) => d.opKind === 'DELIVERY');
    const requestDocs = grp.docs.filter((d) => d.opKind === 'MATERIAL_REQUEST');

    const primaryDoc = outputDocs[0] || deliveryDocs[0] || wasteDocs[0] || consumptionDocs[0] || requestDocs[0] || grp.docs[0];
    const resolvedLineKey =
      outputDocs[0]?.lineKey ||
      consumptionDocs[0]?.lineKey ||
      primaryDoc.lineKey ||
      'GENERAL';
    const matchedRealLineId =
      outputDocs[0]?.matchedRealLineId ||
      consumptionDocs[0]?.matchedRealLineId ||
      primaryDoc.matchedRealLineId ||
      '';
    const matchedRealLineObj = matchedRealLineId
      ? realSayanLines.find((l) => l.id === matchedRealLineId)
      : null;
    const lineDef = matchedRealLineObj
      ? {
          id: matchedRealLineObj.id,
          name: matchedRealLineObj.name,
          referencePrefix: matchedRealLineObj.referencePrefix
        }
      : hasRealLines
      ? {
          id: '',
          name: primaryDoc.opTitle || 'عملیات تولید سایان',
          referencePrefix: primaryDoc.opCode || 'PRD'
        }
      : descriptorByLineKey.get(resolvedLineKey) ||
        CANONICAL_SAYAN_PRODUCTION_LINES[resolvedLineKey] ||
        descriptorByLineKey.get('GENERAL') ||
        CANONICAL_SAYAN_PRODUCTION_LINES.GENERAL;

    const isUnifiedCard =
      grp.groupKey.startsWith('CARD|') ||
      grp.groupKey.startsWith('SUB|') ||
      (outputDocs.length > 0 && consumptionDocs.length > 0);

    const sayanDocCategory = isUnifiedCard
      ? 'UNIFIED_CARD'
      : deliveryDocs.length > 0
      ? 'DELIVERY'
      : wasteDocs.length > 0
      ? 'WASTE'
      : requestDocs.length > 0
      ? 'MATERIAL_REQUEST'
      : outputDocs.length > 0
      ? 'STANDALONE_OUTPUT'
      : 'STANDALONE_CONSUMPTION';

    if (sayanDocCategory === 'UNIFIED_CARD' || sayanDocCategory === 'STANDALONE_OUTPUT') unifiedCardsCount++;
    else if (sayanDocCategory === 'DELIVERY') deliveryDocsCount++;
    else if (sayanDocCategory === 'WASTE') wasteDocsCount++;
    else if (sayanDocCategory === 'MATERIAL_REQUEST') requestDocsCount++;

    // Aggregate output lines (or primary lines for Delivery/Waste/Request)
    const primarySourceDocs =
      outputDocs.length > 0
        ? outputDocs
        : deliveryDocs.length > 0
        ? deliveryDocs
        : wasteDocs.length > 0
        ? wasteDocs
        : requestDocs.length > 0
        ? requestDocs
        : consumptionDocs;

    const outputLines = [];
    for (const d of primarySourceDocs) {
      for (const l of d.lines) {
        outputLines.push({
          itemId: l.itemId,
          itemCode: l.itemCode,
          itemName: l.itemName,
          unit: l.unit,
          qty: l.qty,
          grossWeightKg: l.grossWeightKg,
          cartonsCount: l.cartonsCount,
          unitCostRials: l.unitCostRials,
          totalCostRials: l.totalCostRials,
          barcode: l.barcode || undefined
        });
      }
    }

    // Aggregate consumed materials (from paired 62/68/71/74/77/80 docs)
    const consumedMap = new Map();
    for (const d of consumptionDocs) {
      for (const l of d.lines) {
        const key = l.itemCode || l.itemName;
        const prev = consumedMap.get(key);
        if (prev) {
          prev.consumedQty = round3(prev.consumedQty + l.qty);
          prev.totalCostRials = Math.round(prev.totalCostRials + l.totalCostRials);
          if (prev.consumedQty > 0 && prev.totalCostRials > 0) {
            prev.waccUnitCostRials = Math.round(prev.totalCostRials / prev.consumedQty);
          }
        } else {
          consumedMap.set(key, {
            itemId: l.itemId,
            itemCode: l.itemCode,
            itemName: l.itemName,
            unit: l.unit || 'کیلوگرم',
            consumptionBasis: 'PER_KG_NET',
            consumedQty: l.qty,
            waccUnitCostRials: l.unitCostRials,
            totalCostRials: l.totalCostRials
          });
        }
      }
    }
    const consumedMaterials = Array.from(consumedMap.values());

    // Aggregate waste lines (from 63 docs)
    const wasteLines = [];
    for (const d of wasteDocs) {
      for (const l of d.lines) {
        wasteLines.push({
          itemId: l.itemId,
          itemCode: l.itemCode,
          itemName: l.itemName,
          unit: l.unit || 'کیلوگرم',
          qty: l.qty
        });
      }
    }

    const producedNetKg = round3(
      (outputDocs.length > 0 ? outputDocs : primarySourceDocs).reduce((s, d) => s + d.totalQty, 0)
    );
    const producedGrossKg = round3(
      (outputDocs.length > 0 ? outputDocs : primarySourceDocs).reduce((s, d) => s + d.totalGrossKg, 0)
    );
    const totalConsumedKg = round3(consumedMaterials.reduce((s, c) => s + safeNum(c.consumedQty, 0), 0));
    const explicitWasteKg = round3(wasteLines.reduce((s, w) => s + safeNum(w.qty, 0), 0));
    const inferredDiffWasteKg =
      outputDocs.length > 0 && totalConsumedKg > 0 && totalConsumedKg > producedNetKg
        ? round3(totalConsumedKg - producedNetKg)
        : 0;
    const effectiveWasteKg = explicitWasteKg > 0 ? explicitWasteKg : inferredDiffWasteKg;
    const yieldPercent =
      outputDocs.length > 0 && totalConsumedKg > 0
        ? Number(((producedNetKg / totalConsumedKg) * 100).toFixed(2))
        : undefined;

    if (outputDocs.length > 0) totalProducedKg = round3(totalProducedKg + producedNetKg);
    totalConsumedKgAll = round3(totalConsumedKgAll + totalConsumedKg);
    totalWasteKgAll = round3(totalWasteKgAll + explicitWasteKg);

    const rawMaterialsCostRials = Math.round(
      consumedMaterials.reduce((s, c) => s + safeNum(c.totalCostRials, 0), 0)
    );
    const outputExplicitCostRials = Math.round(
      primarySourceDocs.reduce((s, d) => s + safeNum(d.amountRials, 0), 0)
    );
    const totalProductionCostRials =
      outputExplicitCostRials > 0 ? outputExplicitCostRials : rawMaterialsCostRials;
    const unitCostPerKgRials =
      producedNetKg > 0 && totalProductionCostRials > 0
        ? Math.round(totalProductionCostRials / producedNetKg)
        : 0;

    const firstOutputItem = outputLines[0] || consumedMaterials[0] || null;
    const totalCartons = primarySourceDocs.reduce((s, d) => s + (d.cartonsCount || 0), 0);

    // Deterministic canonical ID (zero duplicates on re-sync!)
    const canonicalId = grp.groupKey.startsWith('CARD|')
      ? `prdv_sayan_card_${grp.fy}_${grp.cardNo}`
      : grp.groupKey.startsWith('SUB|')
      ? `prdv_sayan_sub_${grp.fy}_${resolvedLineKey.toLowerCase()}_${grp.subCode}`
      : `prdv_sayan_doc_${grp.fy}_${primaryDoc.archiveCode}_${primaryDoc.opCode}`;

    const linkedDocs = grp.docs
      .slice()
      .sort((a, b) => Number(a.archiveCode) - Number(b.archiveCode))
      .map((d) => ({
        headerId: d.headerId,
        fiscalYear: Number(d.fy) || undefined,
        archiveCode: d.archiveCode,
        docNo: d.docNo,
        subCode: d.subCode || undefined,
        opCode: d.opCode,
        opTitle: d.opTitle,
        opKind: d.opKind,
        warehouseCode: d.warehouseCode,
        warehouseName: d.warehouseName,
        dateJalali: d.dateJalali,
        timeExact: d.timeExact,
        referenceText: d.referenceText || undefined,
        notes: d.notesText || undefined,
        totalQty: d.totalQty,
        amountRials: d.amountRials,
        lines: d.lines.map((l) => ({
          itemCode: l.itemCode,
          itemName: l.itemName,
          unit: l.unit,
          qty: l.qty,
          unitCostRials: l.unitCostRials,
          totalCostRials: l.totalCostRials,
          barcode: l.barcode || undefined
        }))
      }));

    const consumptionDocNo = consumptionDocs.map((d) => d.docNo).filter(Boolean).join('، ') || undefined;
    const displayItemName =
      outputLines.length > 1
        ? `${firstOutputItem?.itemName || primaryDoc.opTitle} (+${outputLines.length - 1} قلم)`
        : firstOutputItem?.itemName || primaryDoc.opTitle;

    const status =
      sayanDocCategory === 'DELIVERY'
        ? 'DELIVERED_TO_WAREHOUSE'
        : 'IN_PRODUCTION_WAREHOUSE';

    mappedVouchers.push({
      id: canonicalId,
      voucherNo: grp.cardNo ? `SY-${primaryDoc.docNo}` : `SY-${primaryDoc.docNo}`,
      archiveCode: primaryDoc.archiveCode,
      dateJalali: primaryDoc.dateJalali || '',
      timeExact: primaryDoc.timeExact || '00:00:00',
      lineId: lineDef.id,
      lineName: lineDef.name,
      itemId: firstOutputItem?.itemId || '',
      itemCode: firstOutputItem?.itemCode || '',
      itemName: displayItemName,
      cartonsCount: totalCartons,
      totalGrossWeightKg: producedGrossKg,
      totalTareKg: round3(Math.max(0, producedGrossKg - producedNetKg)),
      totalNetWeightKg: producedNetKg,
      operatorName: 'ثبت زنده سایان',
      cartonIds: [],
      status,
      productionWarehouseId: primaryDoc.warehouseId,
      deliveredWarehouseName: sayanDocCategory === 'DELIVERY' ? primaryDoc.warehouseName : undefined,
      deliveredDocNo: sayanDocCategory === 'DELIVERY' ? `SY-${primaryDoc.docNo}` : undefined,
      consumptionDocNo,
      consumedMaterials,
      rawMaterialsCostRials,
      directLaborCostRials: 0,
      factoryOverheadCostRials: 0,
      unitCostPerKgRials,
      totalProductionCostRials,
      notes:
        primaryDoc.referenceText ||
        primaryDoc.notesText ||
        `${primaryDoc.opTitle}${grp.subCode ? ` | کد فرعی ${grp.subCode}` : ''}`,
      // Rich Sayan Production Metadata (stored cleanly in PG `extra` JSONB)
      sayanSource: true,
      sayanFiscalYear: Number(grp.fy) || undefined,
      sayanHeaderId: Math.max(...grp.docs.map((d) => d.headerId || 0)),
      sayanProductionCardNo: grp.cardNo || undefined,
      sayanSubCode: grp.subCode || undefined,
      sayanOpCode: primaryDoc.opCode,
      sayanOpTitle:
        sayanDocCategory === 'UNIFIED_CARD' && outputDocs.length > 0 && consumptionDocs.length > 0
          ? `کارت تولید یکپارچه ${lineDef.referencePrefix || ''} (تولید ${outputDocs[0].opCode} + مصرف ${consumptionDocs[0].opCode})`
          : primaryDoc.opTitle,
      sayanDocCategory,
      warehouseCode: primaryDoc.warehouseCode,
      warehouseName: primaryDoc.warehouseName,
      referenceText: primaryDoc.referenceText || undefined,
      outputLines,
      wasteLines: wasteLines.length > 0 ? wasteLines : undefined,
      totalConsumedKg,
      wasteQtyKg: effectiveWasteKg,
      yieldPercent,
      sayanLinkedDocs: linkedDocs
    });
  }

  // 7. Merge or cleanly replace Sayan production vouchers (purging legacy fake/template seed vouchers while preserving genuine manual Delkam weighbridge vouchers)
  const rawNonSayanVouchers = erpState.productionVouchers.filter(
    (v) => v && !String(v.id || '').startsWith('prdv_sayan_') && v.sayanSource !== true && v.operatorName !== 'ثبت زنده سایان'
  );
  const manualVouchers = rawNonSayanVouchers.filter(
    (v) => !isDefaultTemplateSeedProductionVoucher(v, purgedSeedLineIds)
  );
  const purgedFakeVouchers = Math.max(0, rawNonSayanVouchers.length - manualVouchers.length);

  const existingSayanVouchers = erpState.productionVouchers.filter(
    (v) => v && (String(v.id || '').startsWith('prdv_sayan_') || v.sayanSource === true || v.operatorName === 'ثبت زنده سایان')
  );

  const sayanVoucherById = new Map();
  let purgedWrongFyVouchers = 0;
  let purgedOldSayanVouchers = 0;
  if (effectiveReset) {
    // Full clean reset: discard ALL cached/previous Sayan vouchers and rebuild 100% fresh from live Sayan rows!
    purgedOldSayanVouchers = existingSayanVouchers.length;
  } else {
    for (const ev of existingSayanVouchers) {
      if (fyCode !== 'ALL') {
        const evFyMismatch = ev.sayanFiscalYear !== undefined && ev.sayanFiscalYear !== null && String(ev.sayanFiscalYear) !== String(fyCode);
        if (evFyMismatch) {
          purgedWrongFyVouchers++;
          continue;
        }
      }
      sayanVoucherById.set(ev.id, ev);
    }
  }

  let addedVouchers = 0;
  let updatedVouchers = 0;
  for (const mv of mappedVouchers) {
    if (sayanVoucherById.has(mv.id)) {
      if (incremental) {
        const prev = sayanVoucherById.get(mv.id);
        const mergedLinkedMap = new Map();
        for (const ld of prev.sayanLinkedDocs || []) {
          mergedLinkedMap.set(`${ld.archiveCode}|${ld.opCode}`, ld);
        }
        for (const ld of mv.sayanLinkedDocs || []) {
          mergedLinkedMap.set(`${ld.archiveCode}|${ld.opCode}`, ld);
        }
        const mergedLinked = Array.from(mergedLinkedMap.values()).sort(
          (a, b) => Number(a.archiveCode) - Number(b.archiveCode)
        );
        const mergedConsumed =
          mv.consumedMaterials && mv.consumedMaterials.length > 0
            ? mv.consumedMaterials
            : prev.consumedMaterials || [];
        const mergedOutputs =
          mv.outputLines && mv.outputLines.length > 0 && mv.sayanDocCategory !== 'STANDALONE_CONSUMPTION'
            ? mv.outputLines
            : prev.outputLines || mv.outputLines || [];
        sayanVoucherById.set(mv.id, {
          ...prev,
          ...mv,
          outputLines: mergedOutputs,
          consumedMaterials: mergedConsumed,
          sayanLinkedDocs: mergedLinked,
          totalConsumedKg:
            mv.totalConsumedKg > 0 ? mv.totalConsumedKg : safeNum(prev.totalConsumedKg, 0),
          totalNetWeightKg:
            mv.totalNetWeightKg > 0 ? mv.totalNetWeightKg : safeNum(prev.totalNetWeightKg, 0)
        });
      } else {
        sayanVoucherById.set(mv.id, mv);
      }
      updatedVouchers++;
    } else {
      sayanVoucherById.set(mv.id, mv);
      addedVouchers++;
    }
  }

  const allMergedVouchers = [...manualVouchers, ...Array.from(sayanVoucherById.values())].sort((a, b) => {
    const dCmp = String(b.dateJalali || '').localeCompare(String(a.dateJalali || ''));
    if (dCmp !== 0) return dCmp;
    const tCmp = String(b.timeExact || '').localeCompare(String(a.timeExact || ''));
    if (tCmp !== 0) return tCmp;
    return safeNum(b.archiveCode, 0) - safeNum(a.archiveCode, 0);
  });
  erpState.productionVouchers = allMergedVouchers;

  // 8. Build clean consolidated daily Production Orders per (Date + Line) from all Sayan output cards
  const rawManualOrders = erpState.productionOrders.filter(
    (o) => o && !String(o.id || '').startsWith('prdo_sayan_') && !String(o.id || '').startsWith('po_sayan_') && o.sayanSource !== true
  );
  const manualOrders = rawManualOrders.filter(
    (o) => !isDefaultTemplateSeedProductionOrder(o, purgedSeedLineIds)
  );
  const purgedFakeOrders = Math.max(0, rawManualOrders.length - manualOrders.length);

  const dailyOrderAgg = new Map();
  for (const v of sayanVoucherById.values()) {
    if (v.sayanDocCategory !== 'UNIFIED_CARD' && v.sayanDocCategory !== 'STANDALONE_OUTPUT') continue;
    const day = v.dateJalali || 'نامشخص';
    const lineId = v.lineId || 'pl_sayan_gen';
    const key = `${v.sayanFiscalYear || fyCode}|${day}|${lineId}`;
    let ord = dailyOrderAgg.get(key);
    if (!ord) {
      ord = {
        id: `prdo_sayan_${v.sayanFiscalYear || fyCode}_${day.replace(/\//g, '')}_${lineId.replace(/^pl_sayan_/, '')}`,
        orderNo: `PRD-${day.replace(/\//g, '').slice(2)}-${lineId.replace(/^pl_sayan_/, '').toUpperCase()}`,
        dateJalali: day,
        machineCode: v.lineName || 'خط تولید',
        shift: 'کل شبانه‌روز (تجمیعی سایان)',
        supervisorName: 'ثبت زنده سایان',
        productId: v.itemId || '',
        productName: v.itemName || '',
        lotNumber: v.sayanProductionCardNo ? `کارت ${v.sayanProductionCardNo}` : '',
        targetQtyKg: 0,
        producedQtyKg: 0,
        wasteQtyKg: 0,
        status: 'COMPLETED',
        cardsCount: 0,
        sayanSource: true,
        sayanFiscalYear: v.sayanFiscalYear
      };
      dailyOrderAgg.set(key, ord);
    }
    ord.producedQtyKg = round3(ord.producedQtyKg + safeNum(v.totalNetWeightKg, 0));
    ord.targetQtyKg = round3(ord.targetQtyKg + safeNum(v.totalConsumedKg || v.totalNetWeightKg, 0));
    ord.wasteQtyKg = round3(ord.wasteQtyKg + safeNum(v.wasteQtyKg, 0));
    ord.cardsCount += 1;
  }
  const sayanOrders = Array.from(dailyOrderAgg.values()).sort((a, b) =>
    String(b.dateJalali || '').localeCompare(String(a.dateJalali || ''))
  );
  erpState.productionOrders = [...manualOrders, ...sayanOrders];

  // 9. Upsert or cleanly replace Sayan BOMs (Priority 1: Discovered Sayan Formula Master+Detail, Priority 2: Flat BOM / IND_TBL_021, Priority 3: Empirical paired production cards)
  let bomsSynced = 0;
  let purgedFakeBoms = 0;
  const isSayanBom = (b) => b && (String(b.id || '').startsWith('bom_sayan_') || b.createdBy === 'SAYAN_PRODUCTION_SYNC' || b.createdBy === 'SAYAN_MIRROR');
  const existingValidBomsCount = erpState.boms.filter((b) => b && !isDefaultTemplateSeedBom(b)).length;
  const hasDiscoveredSqlBoms =
    (Array.isArray(discoveredBoms?.formulas) && discoveredBoms.formulas.length > 0) ||
    (Array.isArray(discoveredBoms?.flatBomRows) && discoveredBoms.flatBomRows.length > 0);
  const shouldRebuildBoms =
    effectiveReset ||
    hasDiscoveredSqlBoms ||
    (Array.isArray(ind21Rows) && ind21Rows.length > 0) ||
    existingValidBomsCount === 0;

  if (shouldRebuildBoms) {
    const empiricalByFinishedCode = computeEmpiricalBomStatsFromCards(sayanVoucherById);
    const bomById = new Map();

    // Priority 1: Authentic Sayan Formula Master (`تعریف فرمول های تولید`) + BOM Detail (`لیست مواد (BOM)`)
    const formulaBoms = buildSayanBomsFromDiscoveredFormulas(
      discoveredBoms,
      itemByCode,
      fallbackNameMap,
      empiricalByFinishedCode
    );
    for (const fb of formulaBoms) bomById.set(fb.id, fb);

    // Priority 2: Discovered flat BOM rows or legacy IND_TBL_021 BOM rows
    const combinedFlatRows = [
      ...(Array.isArray(discoveredBoms?.flatBomRows) ? discoveredBoms.flatBomRows : []),
      ...(Array.isArray(ind21Rows) ? ind21Rows : [])
    ];
    if (combinedFlatRows.length > 0) {
      const flatBoms = buildSayanBomsFromInd21(combinedFlatRows, itemByCode, fallbackNameMap);
      for (const flb of flatBoms) {
        if (!bomById.has(flb.id)) bomById.set(flb.id, flb);
      }
    }

    // Priority 3: If SQL formula/detail tables yielded 0 recipes with components, derive accurate BOMs from active-FY paired Sayan production cards
    const hasAnySqlRecipeWithComponents = Array.from(bomById.values()).some(
      (b) => Array.isArray(b.components) && b.components.length > 0
    );
    if (bomById.size === 0 || !hasAnySqlRecipeWithComponents) {
      const empiricalBoms = buildEmpiricalBomsFromSayanCards(
        empiricalByFinishedCode,
        itemByCode,
        fallbackNameMap
      );
      for (const eb of empiricalBoms) {
        if (!bomById.has(eb.id)) bomById.set(eb.id, eb);
      }
    }

    const mappedBoms = Array.from(bomById.values());
    const rawManualBoms = erpState.boms.filter((b) => b && !isSayanBom(b));
    const manualBoms = rawManualBoms.filter((b) => !isDefaultTemplateSeedBom(b));
    purgedFakeBoms = Math.max(0, rawManualBoms.length - manualBoms.length);
    const existingSayanBomsById = new Map(
      effectiveReset
        ? []
        : erpState.boms.filter((b) => isSayanBom(b)).map((b) => [b.id, b])
    );
    for (const mb of mappedBoms) {
      existingSayanBomsById.set(mb.id, mb);
    }
    erpState.boms = [...manualBoms, ...Array.from(existingSayanBomsById.values())];
    bomsSynced = mappedBoms.length;
  }

  // Final sanitizer sweep: unconditionally guarantees zero legacy template seed lines/vouchers/orders/BOMs survive
  prunePollutedAndUnusedSeedData(erpState, {
    pruneTemplateSeeds: true,
    hasRealSayanProductionLines: erpState.productionLines.some((l) => String(l?.id || '').startsWith('pl_sayan_') || l?.sayanOrigin === true)
  });

  // 10. Compute total raw converted Sayan docs count across all persisted Sayan vouchers
  let totalRawDocsPersisted = 0;
  let maxPersistedHeaderId = maxHeaderId;
  for (const v of sayanVoucherById.values()) {
    totalRawDocsPersisted += Array.isArray(v.sayanLinkedDocs) && v.sayanLinkedDocs.length > 0 ? v.sayanLinkedDocs.length : 1;
    if (safeNum(v.sayanHeaderId, 0) > maxPersistedHeaderId) {
      maxPersistedHeaderId = safeNum(v.sayanHeaderId, 0);
    }
  }

  const discoveredOpCodes = Array.from(opMetaByCode.values())
    .filter((o) => o.discoveredFromSayan)
    .map((o) => o.code)
    .sort((a, b) => Number(a) - Number(b));

  const purgedFakeRecords = purgedSeedLineIds.size + purgedFakeVouchers + purgedFakeOrders + purgedFakeBoms;

  erpState.cutoverConfig = erpState.cutoverConfig || {};
  erpState.cutoverConfig.sayanProductionLiveSync = {
    ...(erpState.cutoverConfig.sayanProductionLiveSync || {}),
    fiscalYear: fyCode,
    fiscalYearShamsi: activeShamsiYear || undefined,
    lastSyncAt: new Date().toISOString(),
    ...(effectiveReset ? { lastFreshResetAt: new Date().toISOString() } : {}),
    lastHeaderId: maxPersistedHeaderId,
    totalRawDocsConverted: totalRawDocsPersisted,
    totalUnifiedVouchers: sayanVoucherById.size,
    totalDailyOrders: sayanOrders.length,
    totalProductionLines: erpState.productionLines.length,
    totalBoms: erpState.boms.length,
    discoveredOpCodes
  };

  return {
    fiscalYear: fyCode,
    fiscalYearShamsi: activeShamsiYear || undefined,
    incremental: Boolean(incremental),
    resetBeforeSync: effectiveReset,
    discoveredOpCodes,
    purgedOldSayanVouchers,
    purgedLinesCount,
    purgedFakeRecords,
    rawHeadersFetched: headerRows.length,
    rawLinesFetched: lineRows.length,
    rawDocsConvertedTotal: totalRawDocsPersisted,
    unifiedVouchersInBatch: mappedVouchers.length,
    totalSayanVouchers: sayanVoucherById.size,
    vouchersAdded: addedVouchers,
    vouchersUpdated: updatedVouchers,
    purgedWrongFyVouchers,
    skippedWrongYearDocs,
    unifiedCardsCount,
    deliveryDocsCount,
    wasteDocsCount,
    requestDocsCount,
    dailyOrdersCount: sayanOrders.length,
    productionLinesAdded: addedLines,
    productionLinesTotal: erpState.productionLines.length,
    bomsSynced,
    totalProducedKg,
    totalConsumedKg: totalConsumedKgAll,
    totalWasteKg: totalWasteKgAll,
    maxHeaderId: maxPersistedHeaderId
  };
};

/**
 * Live Paginated SQL Importer from Sayan SQL Server into Delkam Industrial ERP.
 * Safe against large production datasets (14,527+ docs) via deterministic keyset pagination on Field_001.
 */
export const importSayanProductionIntoErp = async ({
  db: dbArg = null,
  erpState,
  fiscalYear = null,
  incremental = false,
  sinceHeaderId = 0,
  includeBoms = true,
  resetBeforeSync = false,
  onProgress = null
}) => {
  const reportProgress = (msg) => {
    if (typeof onProgress === 'function' && msg) {
      try { onProgress(msg); } catch {}
    }
  };
  const db = dbArg || getDb();
  let fyCode = resolveFiscalYearCode(db, fiscalYear);
  const fyFilterPre = fyCode === 'ALL' ? '1=1' : `t10.Field_004 = ${Number(fyCode)}`;

  // For incremental live sync, step back 40 header IDs to catch late-paired consumption/output docs of the latest cards
  const safeSinceId = incremental && Number.isFinite(Number(sinceHeaderId)) && Number(sinceHeaderId) > 40
    ? Math.floor(Number(sinceHeaderId)) - 40
    : 0;

  reportProgress('در حال کشف خطوط تولید، عملیات‌ها و فرمول‌های BOM از سایان...');

  // 1. Fetch ALL operation definitions from STR_TBL_006 (ZERO hardcoded 15-code cap!) + measurement units
  const allOpsSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS OpCode,
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS OpTitle,
      ISNULL(TRY_CAST(Field_010 AS INT), 0) AS Direction
    FROM STR_TBL_006 WITH (NOLOCK)
  `;

  const gnr02UnitsSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode,
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS UnitName
    FROM GNR_TBL_002 WITH (NOLOCK)
  `;

  const fallbackNamesSql = `
    SELECT
      RTRIM(LTRIM(CAST(t21.Field_004 AS NVARCHAR(64)))) AS ItemCode,
      RTRIM(LTRIM(CAST(t02.Field_003 AS NVARCHAR(200)))) AS ItemName
    FROM IND_TBL_021 t21 WITH (NOLOCK)
    INNER JOIN IND_TBL_002 t02 WITH (NOLOCK) ON RTRIM(LTRIM(t21.Field_003)) = RTRIM(LTRIM(t02.Field_008))
  `;

  // Scoped to active FY so we never full-scan historical years of STR_TBL_010
  const prodWhOpsSql = `
    SELECT DISTINCT
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode
    FROM STR_TBL_010 t10 WITH (NOLOCK)
    LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
      ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
    WHERE ${fyFilterPre}
      AND (
        RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) = '12'
        OR w.Field_004 LIKE N'%تولید%'
        OR w.Field_004 LIKE N'%سالن%'
      )
  `;

  const existingBomsCount = Array.isArray(erpState?.boms)
    ? erpState.boms.filter((b) => b && !isDefaultTemplateSeedBom(b)).length
    : 0;
  const shouldSyncBoms = Boolean(includeBoms && (!incremental || existingBomsCount === 0));
  const knownItemCodes = new Set(
    (Array.isArray(erpState?.items) ? erpState.items : [])
      .map((it) => toEnDigits(safeTrim(it?.code)))
      .filter(Boolean)
  );

  // Run ALL discovery queries in parallel (and reuse cached lines/BOM discovery from Preview!)
  const [rawAllOpRows, gnr02UnitRows, realLinesDiscovery, prodWhOpRows, fallbackRows, discoveredBoms] = await Promise.all([
    querySayanSafe(db, allOpsSql, 20000).catch(() => []),
    querySayanSafe(db, gnr02UnitsSql, 15000).catch(() => []),
    discoverRealSayanProductionLinesFromSql(db).catch(() => ({ lines: [], opToLineCode: {} })),
    incremental ? Promise.resolve([]) : querySayanSafe(db, prodWhOpsSql, 20000).catch(() => []),
    incremental && !shouldSyncBoms ? Promise.resolve([]) : querySayanSafe(db, fallbackNamesSql, 20000).catch(() => []),
    shouldSyncBoms
      ? discoverRealSayanBomsFromSql(db, { knownItemCodes }).catch(() => ({
          sourceTable: '',
          detailTable: '',
          formulas: [],
          flatBomRows: [],
          groupsCount: 0
        }))
      : Promise.resolve(null)
  ]);
  // Note: IND_TBL_021 is item-to-group mapping in Sayan (NOT a BOM table), so ind21Rows is intentionally empty.
  const ind21Rows = [];

  // Dynamically discover ALL real Sayan production op codes
  const prodWhOpSet = new Set();
  for (const r of prodWhOpRows || []) {
    const c = sanitizeSqlOpCode(r.OpCode);
    if (c) prodWhOpSet.add(c);
  }

  const discoveredOpRows = [];
  const discoveredOpCodeSet = new Set(SAYAN_PRODUCTION_OP_CODES);
  const rawOpByCode = new Map();
  for (const r of rawAllOpRows || []) {
    const c = sanitizeSqlOpCode(r.OpCode ?? r.Field_003 ?? r.Field_001);
    if (!c) continue;
    rawOpByCode.set(c, r);
    const classified = classifySayanProductionOp(
      c,
      safeTrim(r.OpTitle ?? r.Field_004 ?? r.Field_002),
      safeNum(r.Direction ?? r.Field_010, 0),
      prodWhOpSet.has(c)
    );
    if (classified) {
      discoveredOpCodeSet.add(c);
      discoveredOpRows.push({
        OpCode: c,
        OpTitle: safeTrim(r.OpTitle ?? r.Field_004 ?? r.Field_002) || classified.title,
        Direction: classified.direction,
        UsedInProdWarehouse: prodWhOpSet.has(c)
      });
    }
  }
  // Include any op code used on production warehouse even if missing from STR_TBL_006
  for (const c of prodWhOpSet) {
    if (rawOpByCode.has(c)) continue;
    const classified = classifySayanProductionOp(c, '', 0, true);
    if (classified) {
      discoveredOpCodeSet.add(c);
      discoveredOpRows.push({
        OpCode: c,
        OpTitle: classified.title,
        Direction: classified.direction,
        UsedInProdWarehouse: true
      });
    }
  }

  const safeOpCodesList = Array.from(discoveredOpCodeSet)
    .map(sanitizeSqlOpCode)
    .filter(Boolean)
    .sort((a, b) => Number(a) - Number(b));
  const dynamicOpSqlList = safeOpCodesList.map((c) => `'${c}'`).join(',');

  const fallbackNameMap = {};
  for (const r of fallbackRows || []) {
    const c = toEnDigits(safeTrim(r.ItemCode));
    if (c && !fallbackNameMap[c]) fallbackNameMap[c] = { name: safeTrim(r.ItemName) };
  }

  // 2. Verify active Sayan Fiscal Year against actual STR_TBL_010 production rows so we NEVER query an empty/wrong Field_004!
  if (fyCode !== 'ALL' && !incremental && fiscalYear === null) {
    try {
      const fySummarySql = `
        SELECT
          t10.Field_004 AS FyCode,
          COUNT(*) AS DocCount,
          MAX(t10.Field_008) AS MaxDate
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        WHERE RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN (${dynamicOpSqlList})
        GROUP BY t10.Field_004
        ORDER BY t10.Field_004 DESC
      `;
      const fyRows = await querySayanSafe(db, fySummarySql, 25000).catch(() => []);
      if (Array.isArray(fyRows) && fyRows.length > 0) {
        const targetShamsiYear = toEnDigits(safeTrim(erpState?.activeFiscalYear || ''));
        const hasDocsForCurrentFy = fyRows.some((r) => String(r.FyCode) === String(fyCode) && safeNum(r.DocCount, 0) > 0);
        if (!hasDocsForCurrentFy) {
          // Match by actual Sayan document Shamsi year first, otherwise pick the latest non-empty Sayan FY
          let matchedFy = null;
          if (targetShamsiYear) {
            for (const r of fyRows) {
              if (safeNum(r.DocCount, 0) <= 0) continue;
              const { dateJalali } = formatDateTimeFromSayan(r.MaxDate);
              if (extractShamsiYear(dateJalali) === targetShamsiYear) {
                matchedFy = parseInt(String(r.FyCode), 10);
                break;
              }
            }
          }
          if (!matchedFy) {
            const latestWithDocs = fyRows.find((r) => safeNum(r.DocCount, 0) > 0);
            if (latestWithDocs) matchedFy = parseInt(String(latestWithDocs.FyCode), 10);
          }
          if (Number.isInteger(matchedFy) && matchedFy >= 1) {
            console.warn(
              `[Sayan Production Sync] Auto-resolved active Sayan Field_004=${matchedFy} (configured=${fyCode} had 0 production docs).`
            );
            fyCode = matchedFy;
          }
        }
      }
    } catch {
      // keep resolved fyCode
    }
  }

  const fyFilterStr10 = fyCode === 'ALL' ? '1=1' : `t10.Field_004 = ${Number(fyCode)}`;
  const fyFilterStr11 = fyCode === 'ALL' ? '1=1' : `t11.Field_003 = ${Number(fyCode)}`;

  // 3. Paginated fetch of ALL STR_TBL_010 production headers (all discovered production ops, NO Field_018 exclusion!)
  const PAGE_SIZE_HEADERS = 1500;
  const MAX_HEADER_PAGES = 80; // Up to 120,000 production documents safely
  const allHeaders = [];
  let cursorHeaderId = safeSinceId;

  for (let page = 0; page < MAX_HEADER_PAGES; page++) {
    const headerSql = `
      SELECT TOP ${PAGE_SIZE_HEADERS}
        CAST(t10.Field_001 AS BIGINT) AS HeaderId,
        t10.Field_004 AS FyCode,
        RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
        RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
        RTRIM(LTRIM(CAST(t10.Field_007 AS NVARCHAR(64)))) AS SubCode,
        t10.Field_008 AS DocDate,
        RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
        RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
        COALESCE(NULLIF(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), ''), N'انبار ' + RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))) AS WarehouseName,
        RTRIM(LTRIM(CAST(t10.Field_017 AS NVARCHAR(500)))) AS Notes,
        t10.Field_018 AS SubSystem,
        RTRIM(LTRIM(CAST(t10.Field_029 AS NVARCHAR(500)))) AS HeaderDesc,
        ISNULL(TRY_CAST(t10.Field_037 AS FLOAT), 0) AS TotalAmount
      FROM STR_TBL_010 t10 WITH (NOLOCK)
      LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
        ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
      WHERE ${fyFilterStr10}
        AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN (${dynamicOpSqlList})
        AND CAST(t10.Field_001 AS BIGINT) > ${cursorHeaderId}
      ORDER BY CAST(t10.Field_001 AS BIGINT) ASC
    `;
    const batch = await querySayanSafe(db, headerSql, 60000);
    if (!Array.isArray(batch) || batch.length === 0) break;
    allHeaders.push(...batch);
    reportProgress(`در حال دریافت هدر اسناد تولید از سایان (${allHeaders.length.toLocaleString('fa-IR')} سند)...`);
    const lastId = safeNum(batch[batch.length - 1]?.HeaderId, cursorHeaderId);
    if (lastId <= cursorHeaderId || batch.length < PAGE_SIZE_HEADERS) break;
    cursorHeaderId = lastId;
    await yieldEventLoop();
    await sleepMs(25);
  }

  // If incremental tick found zero new/changed docs AND BOMs are already populated, short-circuit cleanly with zero DB writes!
  if (incremental && allHeaders.length === 0 && !shouldSyncBoms) {
    return {
      fiscalYear: fyCode,
      incremental: true,
      noChanges: true,
      rawHeadersFetched: 0,
      rawLinesFetched: 0,
      vouchersAdded: 0,
      vouchersUpdated: 0,
      maxHeaderId: sinceHeaderId
    };
  }

  // 4. Paginated fetch of ALL STR_TBL_011 production lines matching those production headers
  //    Uses NULL-safe SubSystem join + 5-table authentic Persian item name resolution (matching live Sayan production reports!)
  const PAGE_SIZE_LINES = 1500;
  const MAX_LINE_PAGES = 240;
  const allLines = [];
  const minHeaderIdInBatch = allHeaders.length > 0 ? safeNum(allHeaders[0].HeaderId, 0) : safeSinceId;
  const maxHeaderIdInBatch = allHeaders.length > 0 ? safeNum(allHeaders[allHeaders.length - 1].HeaderId, 0) : 0;
  let cursorLineId = 0;

  if (allHeaders.length > 0) {
    for (let page = 0; page < MAX_LINE_PAGES; page++) {
      const lineSql = `
        SELECT TOP ${PAGE_SIZE_LINES}
          CAST(t11.Field_001 AS BIGINT) AS LineId,
          t11.Field_003 AS FyCode,
          RTRIM(LTRIM(CAST(t11.Field_004 AS NVARCHAR(32)))) AS ArchiveCode,
          t11.Field_012 AS SubSystem,
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
          COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(c01.Field_003 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t02.Field_003 AS NVARCHAR(250)))), ''),
            RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
          ) AS ItemName,
          RTRIM(LTRIM(CAST(t11.Field_036 AS NVARCHAR(32)))) AS UnitCode,
          RTRIM(LTRIM(CAST(g03.Field_007 AS NVARCHAR(32)))) AS ItemUnitCode,
          ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) AS Quantity,
          ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) AS Field007Val,
          ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) AS UnitPrice,
          ISNULL(TRY_CAST(t11.Field_010 AS FLOAT), 0) AS LineTotal,
          RTRIM(LTRIM(CAST(t11.Field_010 AS NVARCHAR(100)))) AS TrackingCode,
          COALESCE(
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '')
          ) AS Barcode,
          RTRIM(LTRIM(CAST(t11.Field_031 AS NVARCHAR(300)))) AS DetailNote
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
        LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN IND_TBL_002 t02 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(t02.Field_008 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN COM_TBL_001 c01 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(c01.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        WHERE ${fyFilterStr11}
          AND ${fyFilterStr10}
          AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN (${dynamicOpSqlList})
          AND CAST(t10.Field_001 AS BIGINT) >= ${minHeaderIdInBatch}
          AND CAST(t10.Field_001 AS BIGINT) <= ${maxHeaderIdInBatch}
          AND CAST(t11.Field_001 AS BIGINT) > ${cursorLineId}
        ORDER BY CAST(t11.Field_001 AS BIGINT) ASC
      `;
      const batch = await querySayanSafe(db, lineSql, 60000);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allLines.push(...batch);
      reportProgress(`در حال دریافت ردیف‌های اسناد تولید از سایان (${allLines.length.toLocaleString('fa-IR')} ردیف)...`);
      const lastLineId = safeNum(batch[batch.length - 1]?.LineId, cursorLineId);
      if (lastLineId <= cursorLineId || batch.length < PAGE_SIZE_LINES) break;
      cursorLineId = lastLineId;
      await yieldEventLoop();
      await sleepMs(25);
    }
  }

  reportProgress('در حال استخراج بهای تمام‌شده واقعی هر واحد کالا (آخرین فاکتور خرید ۱۴/۱۶، میانگین خرید ۱۴/۱۶، PRC_TBL_008 و انبار سایان)...');
  const [latestPurchaseCostRows, purchaseAvgCostRows, prc08CostRows, str11AvgCostRows] = await Promise.all([
    querySayanSafe(
      db,
      `WITH RankedPurchase AS (
        SELECT
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
          CASE
            WHEN ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0 AND ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0
              THEN TRY_CAST(t11.Field_007 AS FLOAT) / NULLIF(TRY_CAST(t11.Field_006 AS FLOAT), 0)
            WHEN ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) >= 1000
              THEN TRY_CAST(t11.Field_009 AS FLOAT)
            ELSE 0
          END AS UnitCost,
          t10.Field_006 AS DocDate,
          RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
          ROW_NUMBER() OVER (
            PARTITION BY RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
            ORDER BY CAST(t10.Field_001 AS BIGINT) DESC, CAST(t11.Field_001 AS BIGINT) DESC
          ) AS rn
        FROM STR_TBL_011 t11 WITH (NOLOCK)
        INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
          ON t11.Field_004 = t10.Field_005
          AND t11.Field_003 = t10.Field_004
          AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
        WHERE ${fyFilterStr11}
          AND ${fyFilterStr10}
          AND t11.Field_012 = 2
          AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN ('14', '16')
          AND (
            (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0 AND ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0)
            OR ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) >= 1000
          )
      )
      SELECT ItemCode, UnitCost, DocDate, ArchiveCode, OpCode
      FROM RankedPurchase
      WHERE rn = 1 AND UnitCost >= 1000 AND UnitCost < 50000000`,
      30000,
      1
    ).catch((err) => {
      console.warn('[Sayan Cost] latestPurchaseCostRows error:', err?.message || err);
      return [];
    }),
    querySayanSafe(
      db,
      `SELECT
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
        SUM(
          CASE
            WHEN ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0 AND ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0
              THEN TRY_CAST(t11.Field_007 AS FLOAT)
            WHEN ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) >= 1000 AND ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0
              THEN TRY_CAST(t11.Field_009 AS FLOAT) * TRY_CAST(t11.Field_006 AS FLOAT)
            ELSE 0
          END
        ) / NULLIF(SUM(ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)), 0) AS AvgUnitCost,
        COUNT(*) AS RowCount
      FROM STR_TBL_011 t11 WITH (NOLOCK)
      INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
        ON t11.Field_004 = t10.Field_005
        AND t11.Field_003 = t10.Field_004
        AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
      WHERE ${fyFilterStr11}
        AND ${fyFilterStr10}
        AND t11.Field_012 = 2
        AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN ('14', '16')
        AND ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0
        AND (
          ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0
          OR ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) >= 1000
        )
      GROUP BY RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))`,
      30000,
      1
    ).catch((err) => {
      console.warn('[Sayan Cost] purchaseAvgCostRows error:', err?.message || err);
      return [];
    }),
    querySayanSafe(
      db,
      `WITH RankedPrc AS (
        SELECT
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ItemCode,
          TRY_CAST(Field_005 AS FLOAT) AS UnitCost,
          ROW_NUMBER() OVER (
            PARTITION BY RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64))))
            ORDER BY TRY_CAST(Field_001 AS BIGINT) DESC
          ) AS rn
        FROM PRC_TBL_008 WITH (NOLOCK)
        WHERE RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) = '11'
          AND ISNULL(TRY_CAST(Field_005 AS FLOAT), 0) >= 1000
          AND ISNULL(TRY_CAST(Field_005 AS FLOAT), 0) < 50000000
      )
      SELECT ItemCode, UnitCost FROM RankedPrc WHERE rn = 1`,
      25000,
      1
    ).catch((err) => {
      console.warn('[Sayan Cost] prc08CostRows error:', err?.message || err);
      return [];
    }),
    querySayanSafe(
      db,
      `SELECT
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
        SUM(ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0)) / NULLIF(SUM(ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)), 0) AS AvgUnitCost
      FROM STR_TBL_011 t11 WITH (NOLOCK)
      INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
        ON t11.Field_004 = t10.Field_005
        AND t11.Field_003 = t10.Field_004
        AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
      WHERE ${fyFilterStr11}
        AND ${fyFilterStr10}
        AND t11.Field_012 = 1
        AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) NOT IN ('11', '12', '13')
        AND ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0
        AND ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0
      GROUP BY RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))`,
      30000,
      1
    ).catch((err) => {
      console.warn('[Sayan Cost] str11AvgCostRows error:', err?.message || err);
      return [];
    })
  ]);

  // Priority: Latest Real Purchase Invoice (op 14/16) > Purchase Invoice WACC (op 14/16) > Latest PRC_TBL_008 > Safe Warehouse WACC (SubSystem 1)
  const isSaneUnitCost = (c) => Number.isFinite(c) && c >= 1000 && c < 50000000;
  const realUnitCostByCode = new Map();
  const costMetaByCode = new Map();
  const ensureCostMeta = (ic) => {
    let m = costMetaByCode.get(ic);
    if (!m) {
      m = {};
      costMetaByCode.set(ic, m);
    }
    return m;
  };

  for (const r of str11AvgCostRows || []) {
    const ic = toEnDigits(safeTrim(r.ItemCode));
    const c = safeNum(r.AvgUnitCost, 0);
    if (ic && isSaneUnitCost(c)) {
      realUnitCostByCode.set(ic, Math.round(c));
      ensureCostMeta(ic).source = 'WAREHOUSE_SS1';
    }
  }
  for (const r of prc08CostRows || []) {
    const ic = toEnDigits(safeTrim(r.ItemCode));
    const c = safeNum(r.UnitCost, 0);
    if (ic && isSaneUnitCost(c)) {
      realUnitCostByCode.set(ic, Math.round(c));
      const meta = ensureCostMeta(ic);
      meta.prc08UnitCost = Math.round(c);
      meta.source = 'PRC_TBL_008';
    }
  }
  for (const r of purchaseAvgCostRows || []) {
    const ic = toEnDigits(safeTrim(r.ItemCode));
    const c = safeNum(r.AvgUnitCost, 0);
    if (ic && isSaneUnitCost(c)) {
      realUnitCostByCode.set(ic, Math.round(c));
      const meta = ensureCostMeta(ic);
      meta.purchaseWaccUnitCost = Math.round(c);
      meta.source = 'PURCHASE_WACC_OP14_16';
    }
  }
  for (const r of latestPurchaseCostRows || []) {
    const ic = toEnDigits(safeTrim(r.ItemCode));
    const c = safeNum(r.UnitCost, 0);
    if (ic && isSaneUnitCost(c)) {
      realUnitCostByCode.set(ic, Math.round(c));
      const meta = ensureCostMeta(ic);
      meta.latestPurchaseUnitCost = Math.round(c);
      const { dateJalali } = formatDateTimeFromSayan(r.DocDate);
      if (dateJalali) meta.latestPurchaseDate = dateJalali;
      meta.source = 'LATEST_PURCHASE_OP14_16';
    }
  }

  if (Array.isArray(erpState?.items)) {
    for (const it of erpState.items) {
      if (!it) continue;
      const ic = toEnDigits(safeTrim(it.code));
      if (!ic) continue;
      const isSayanItem = String(it.id || '').startsWith('itm_sayan_') || it.sayanOrigin === true;
      const curCost = safeNum(it.unitCost, 0);
      const authCost = realUnitCostByCode.get(ic) || 0;
      const meta = costMetaByCode.get(ic);
      const isCorruptedCost = isSayanItem && (curCost > 50000000 || (curCost > 0 && curCost < 1000));
      const hasLegacyUnverifiedCost =
        isSayanItem &&
        !it.unitCostSource &&
        (meta?.source === 'LATEST_PURCHASE_OP14_16' || meta?.source === 'PURCHASE_WACC_OP14_16');

      if (meta && isSayanItem) {
        if (meta.latestPurchaseUnitCost) it.latestPurchaseUnitCost = meta.latestPurchaseUnitCost;
        if (meta.latestPurchaseDate) it.latestPurchaseDate = meta.latestPurchaseDate;
        if (meta.purchaseWaccUnitCost) it.purchaseWaccUnitCost = meta.purchaseWaccUnitCost;
        if (meta.prc08UnitCost) it.prc08UnitCost = meta.prc08UnitCost;
      }

      if (
        authCost > 0 &&
        (curCost <= 0 || isCorruptedCost || hasLegacyUnverifiedCost || (isSayanItem && resetBeforeSync))
      ) {
        it.unitCost = authCost;
        if (isSayanItem && meta?.source) {
          it.unitCostSource = meta.source;
        }
      } else if (isCorruptedCost && authCost <= 0) {
        it.unitCost = 0;
        if (isSayanItem) it.unitCostSource = 'NONE';
      }
    }
  }

  reportProgress('در حال تطبیق خطوط تولید، فرمول‌های BOM و ذخیره‌سازی نهایی...');

  const applied = applySayanProductionRowsToErpState({
    erpState,
    headerRows: allHeaders,
    lineRows: allLines,
    opRows: discoveredOpRows,
    gnr02UnitRows: Array.isArray(gnr02UnitRows) ? gnr02UnitRows : [],
    ind21Rows: Array.isArray(ind21Rows) ? ind21Rows : [],
    discoveredBoms,
    realSayanLines: realLinesDiscovery?.lines || [],
    opToLineCode: realLinesDiscovery?.opToLineCode || {},
    fallbackNameMap,
    fyCode,
    incremental,
    resetBeforeSync
  });
  return {
    ...applied,
    costStats: {
      latestPurchaseItems: Array.isArray(latestPurchaseCostRows) ? latestPurchaseCostRows.length : 0,
      purchaseWaccItems: Array.isArray(purchaseAvgCostRows) ? purchaseAvgCostRows.length : 0,
      prc08Items: Array.isArray(prc08CostRows) ? prc08CostRows.length : 0,
      warehouseFallbackItems: Array.isArray(str11AvgCostRows) ? str11AvgCostRows.length : 0
    },
    discoveredLinesSourceTable: realLinesDiscovery?.sourceTable || null,
    discoveredLinesCount: Array.isArray(realLinesDiscovery?.lines) ? realLinesDiscovery.lines.length : 0,
    discoveredBomsSourceTable: discoveredBoms?.sourceTable || null,
    discoveredBomsDetailTable: discoveredBoms?.detailTable || null,
    discoveredBomsCount: Array.isArray(discoveredBoms?.formulas) ? discoveredBoms.formulas.length : 0
  };
};

/**
 * Read-only diagnostic query against live Sayan SQL Server to inspect actual unit prices
 * across purchase invoices (op 14/16), sales invoices (op 12), proformas (op 11), warehouse docs,
 * PRC_TBL_008, and PRC_TBL_003 periods for a given item name or code.
 */
export const diagnoseSayanItemCost = async ({ db: dbArg = null, query = '', fiscalYear = null }) => {
  const db = dbArg || getDb();
  const rawQuery = String(query || '').trim();
  // Strict character allowlist to prevent SQL injection via string-only HTTP SQL bridge
  const safeQuery = rawQuery
    .replace(/[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FFa-zA-Z0-9\s\-/.()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);

  if (safeQuery.length < 2) {
    throw new Error('عبارت جستجو باید حداقل ۲ کاراکتر معتبر (حروف فارسی/انگلیسی یا کد کالا) باشد.');
  }

  const fyCode = resolveFiscalYearCode(db, fiscalYear);
  const fyFilterStr10 = fyCode === 'ALL' ? '1=1' : `t10.Field_004 = ${Number(fyCode)}`;
  const fyFilterStr11 = fyCode === 'ALL' ? '1=1' : `t11.Field_003 = ${Number(fyCode)}`;
  const likeExpr = `N'%${safeQuery}%'`;

  const [matchedItems, opSummary, latestPurchases, latestSales, prc08Rows, prc03Periods] = await Promise.all([
    querySayanSafe(
      db,
      `SELECT TOP 25
        RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) AS ItemCode,
        RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))) AS ItemName,
        RTRIM(LTRIM(CAST(g03.Field_007 AS NVARCHAR(32)))) AS UnitCode
      FROM GNR_TBL_003 g03 WITH (NOLOCK)
      WHERE RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) LIKE ${likeExpr}
         OR CAST(g03.Field_008 AS NVARCHAR(250)) LIKE ${likeExpr}
      ORDER BY g03.Field_003 ASC`,
      25000,
      1
    ).catch(() => []),
    querySayanSafe(
      db,
      `SELECT TOP 40
        ISNULL(t11.Field_012, 0) AS SubSystem,
        RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
        RTRIM(LTRIM(CAST(op.Field_004 AS NVARCHAR(150)))) AS OpTitle,
        COUNT(*) AS RowCount,
        SUM(ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)) AS TotalQty,
        SUM(ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0)) AS TotalField007,
        SUM(ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0)) / NULLIF(SUM(ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)), 0) AS AvgByField007OverQty,
        MIN(CASE WHEN ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0 AND ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0 THEN TRY_CAST(t11.Field_007 AS FLOAT) / NULLIF(TRY_CAST(t11.Field_006 AS FLOAT), 0) END) AS MinUnitBy007,
        MAX(CASE WHEN ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0 AND ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0 THEN TRY_CAST(t11.Field_007 AS FLOAT) / NULLIF(TRY_CAST(t11.Field_006 AS FLOAT), 0) END) AS MaxUnitBy007,
        AVG(CASE WHEN ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) > 0 THEN TRY_CAST(t11.Field_009 AS FLOAT) END) AS AvgField009Positive
      FROM STR_TBL_011 t11 WITH (NOLOCK)
      INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
        ON t11.Field_004 = t10.Field_005
        AND t11.Field_003 = t10.Field_004
        AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
      LEFT JOIN STR_TBL_006 op WITH (NOLOCK)
        ON RTRIM(LTRIM(CAST(op.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(32))))
      LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
        ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
      WHERE ${fyFilterStr11}
        AND ${fyFilterStr10}
        AND (
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) LIKE ${likeExpr}
          OR CAST(g03.Field_008 AS NVARCHAR(250)) LIKE ${likeExpr}
        )
      GROUP BY ISNULL(t11.Field_012, 0), RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))), RTRIM(LTRIM(CAST(op.Field_004 AS NVARCHAR(150))))
      ORDER BY COUNT(*) DESC`,
      30000,
      1
    ).catch(() => []),
    querySayanSafe(
      db,
      `SELECT TOP 15
        CAST(t10.Field_001 AS BIGINT) AS HeaderId,
        t10.Field_006 AS DocDate,
        RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
        RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
        RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))) AS ItemName,
        TRY_CAST(t11.Field_006 AS FLOAT) AS Qty,
        TRY_CAST(t11.Field_007 AS FLOAT) AS Field007,
        TRY_CAST(t11.Field_009 AS FLOAT) AS Field009,
        TRY_CAST(t11.Field_010 AS FLOAT) AS Field010,
        CASE WHEN ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0 THEN TRY_CAST(t11.Field_007 AS FLOAT) / NULLIF(TRY_CAST(t11.Field_006 AS FLOAT), 0) ELSE 0 END AS UnitBy007OverQty
      FROM STR_TBL_011 t11 WITH (NOLOCK)
      INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
        ON t11.Field_004 = t10.Field_005
        AND t11.Field_003 = t10.Field_004
        AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
      LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
        ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
      WHERE ${fyFilterStr11}
        AND ${fyFilterStr10}
        AND t11.Field_012 = 2
        AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN ('14', '16')
        AND (
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) LIKE ${likeExpr}
          OR CAST(g03.Field_008 AS NVARCHAR(250)) LIKE ${likeExpr}
        )
      ORDER BY CAST(t10.Field_001 AS BIGINT) DESC, CAST(t11.Field_001 AS BIGINT) DESC`,
      25000,
      1
    ).catch(() => []),
    querySayanSafe(
      db,
      `SELECT TOP 10
        CAST(t10.Field_001 AS BIGINT) AS HeaderId,
        t10.Field_006 AS DocDate,
        RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
        RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
        RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))) AS ItemName,
        TRY_CAST(t11.Field_006 AS FLOAT) AS Qty,
        TRY_CAST(t11.Field_007 AS FLOAT) AS Field007,
        TRY_CAST(t11.Field_009 AS FLOAT) AS Field009,
        CASE WHEN ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) > 0 THEN TRY_CAST(t11.Field_007 AS FLOAT) / NULLIF(TRY_CAST(t11.Field_006 AS FLOAT), 0) ELSE 0 END AS UnitBy007OverQty
      FROM STR_TBL_011 t11 WITH (NOLOCK)
      INNER JOIN STR_TBL_010 t10 WITH (NOLOCK)
        ON t11.Field_004 = t10.Field_005
        AND t11.Field_003 = t10.Field_004
        AND ISNULL(t11.Field_012, 0) = ISNULL(t10.Field_018, 0)
      LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
        ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
      WHERE ${fyFilterStr11}
        AND ${fyFilterStr10}
        AND t11.Field_012 = 2
        AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) = '12'
        AND (
          RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) LIKE ${likeExpr}
          OR CAST(g03.Field_008 AS NVARCHAR(250)) LIKE ${likeExpr}
        )
      ORDER BY CAST(t10.Field_001 AS BIGINT) DESC, CAST(t11.Field_001 AS BIGINT) DESC`,
      25000,
      1
    ).catch(() => []),
    querySayanSafe(
      db,
      `SELECT TOP 25
        TRY_CAST(p.Field_001 AS BIGINT) AS RowId,
        RTRIM(LTRIM(CAST(p.Field_004 AS NVARCHAR(64)))) AS ItemCode,
        RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))) AS ItemName,
        TRY_CAST(p.Field_005 AS FLOAT) AS UnitCost
      FROM PRC_TBL_008 p WITH (NOLOCK)
      LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
        ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(p.Field_004 AS NVARCHAR(64))))
      WHERE RTRIM(LTRIM(CAST(p.Field_003 AS NVARCHAR(16)))) = '11'
        AND (
          RTRIM(LTRIM(CAST(p.Field_004 AS NVARCHAR(64)))) LIKE ${likeExpr}
          OR CAST(g03.Field_008 AS NVARCHAR(250)) LIKE ${likeExpr}
        )
      ORDER BY TRY_CAST(p.Field_001 AS BIGINT) DESC`,
      25000,
      1
    ).catch(() => []),
    querySayanSafe(
      db,
      `SELECT TOP 6
        Field_001 AS PeriodId,
        Field_003 AS SubSystem,
        Field_004 AS Title,
        Field_005 AS StartDate,
        Field_006 AS EndDate
      FROM PRC_TBL_003 WITH (NOLOCK)
      ORDER BY TRY_CAST(Field_001 AS BIGINT) DESC`,
      15000,
      1
    ).catch(() => [])
  ]);

  return {
    query: safeQuery,
    fiscalYearCode: fyCode,
    matchedItems,
    opSummary,
    latestPurchases,
    latestSales,
    prc08Rows,
    prc03Periods
  };
};

// =========================================================================
// LIVE CONTINUOUS PRODUCTION AUTO-SYNC DAEMON (SINGLE-FLIGHT SAFE)
// =========================================================================

let productionSyncInFlight = false;
let productionSyncStartedAtMs = 0;
let productionSyncPromise = null;
let productionLiveTimer = null;
let productionLiveHooks = null;
const PRODUCTION_SYNC_LOCK_TIMEOUT_MS = 4 * 60 * 1000;

const liveRuntimeStatus = {
  running: false,
  lastRunAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastResult: null
};

export const getSayanProductionLiveConfig = (dbArg = null) => {
  const db = dbArg || getDb();
  const saved = db?.settings?.sayanProductionLiveSync || {};
  return {
    enabled: Boolean(saved.enabled),
    companyId: safeTrim(saved.companyId) || null,
    fiscalYear: saved.fiscalYear || null,
    intervalSeconds: Math.max(30, Math.min(3600, parseInt(String(saved.intervalSeconds || 120), 10) || 120)),
    lastHeaderId: Math.max(0, safeNum(saved.lastHeaderId, 0)),
    lastSyncAt: saved.lastSyncAt || null,
    totalRawDocsConverted: safeNum(saved.totalRawDocsConverted, 0),
    totalUnifiedVouchers: safeNum(saved.totalUnifiedVouchers, 0)
  };
};

export const updateSayanProductionLiveConfig = (patch = {}, dbArg = null) => {
  const db = dbArg || getDb();
  db.settings = db.settings || {};
  const current = getSayanProductionLiveConfig(db);
  const next = {
    ...current,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.companyId !== undefined ? { companyId: patch.companyId ? String(patch.companyId).trim() : null } : {}),
    ...(patch.fiscalYear !== undefined ? { fiscalYear: patch.fiscalYear } : {}),
    ...(patch.intervalSeconds !== undefined
      ? { intervalSeconds: Math.max(30, Math.min(3600, parseInt(String(patch.intervalSeconds), 10) || 120)) }
      : {}),
    ...(patch.lastHeaderId !== undefined ? { lastHeaderId: Math.max(0, safeNum(patch.lastHeaderId, 0)) } : {}),
    ...(patch.lastSyncAt !== undefined ? { lastSyncAt: patch.lastSyncAt } : {}),
    ...(patch.totalRawDocsConverted !== undefined
      ? { totalRawDocsConverted: safeNum(patch.totalRawDocsConverted, 0) }
      : {}),
    ...(patch.totalUnifiedVouchers !== undefined
      ? { totalUnifiedVouchers: safeNum(patch.totalUnifiedVouchers, 0) }
      : {})
  };
  db.settings.sayanProductionLiveSync = next;
  saveDb(db);
  return next;
};

export const getSayanProductionLiveStatus = (dbArg = null) => {
  const config = getSayanProductionLiveConfig(dbArg);
  return {
    config,
    runtime: {
      ...liveRuntimeStatus,
      running: productionSyncInFlight
    }
  };
};

export const runProductionSyncWithLock = async ({
  companyId = null,
  fiscalYear = null,
  incremental = false,
  resetBeforeSync = false,
  enableLiveAfter = null,
  backgroundAutoTick = false,
  hooks = null
}) => {
  const wantsFreshReset = Boolean(resetBeforeSync) && !Boolean(incremental);
  if (productionSyncInFlight) {
    if (productionSyncStartedAtMs > 0 && Date.now() - productionSyncStartedAtMs > PRODUCTION_SYNC_LOCK_TIMEOUT_MS) {
      console.warn('[Sayan Production Sync] Auto-releasing stale sync lock after timeout.');
      productionSyncInFlight = false;
      productionSyncPromise = null;
    } else {
      if (productionSyncPromise) {
        const sentinel = Symbol('STILL_RUNNING');
        try {
          const waitMs = wantsFreshReset ? 20000 : 6000;
          const raced = await Promise.race([
            productionSyncPromise,
            new Promise((resolve) => setTimeout(() => resolve(sentinel), waitMs))
          ]);
          // For a normal/incremental sync, coalescing with the finished in-flight result is fine.
          // For an explicit fresh reset, wait until the lock clears and THEN run the fresh reset from Sayan!
          if (raced !== sentinel && !wantsFreshReset) {
            return raced;
          }
        } catch {
          // If the previous run failed, fall through only if lock was released
        }
      }
      if (productionSyncInFlight) {
        const elapsedSeconds = productionSyncStartedAtMs > 0 ? Math.max(1, Math.round((Date.now() - productionSyncStartedAtMs) / 1000)) : 1;
        return {
          alreadyRunning: true,
          elapsedSeconds,
          runningSince: productionSyncStartedAtMs ? new Date(productionSyncStartedAtMs).toISOString() : null
        };
      }
    }
  }
  const effectiveHooks = hooks || productionLiveHooks;
  if (!effectiveHooks || typeof effectiveHooks.loadCompanyState !== 'function' || typeof effectiveHooks.persistCompanyState !== 'function') {
    throw new Error('سرویس ذخیره‌سازی شرکت ERP هنوز مقداردهی نشده است.');
  }

  productionSyncInFlight = true;
  productionSyncStartedAtMs = Date.now();
  liveRuntimeStatus.running = true;
  liveRuntimeStatus.lastRunAt = new Date().toISOString();
  liveRuntimeStatus.lastError = null;

  const execPromise = (async () => {
  try {
    const db = getDb();
    const liveCfg = getSayanProductionLiveConfig(db);
    const targetCompanyId = companyId || liveCfg.companyId || null;
    const effectiveFy = fiscalYear !== null && fiscalYear !== undefined ? fiscalYear : liveCfg.fiscalYear;
    const resolvedFyCode = resolveFiscalYearCode(db, effectiveFy);

    const loadedStateObj = await effectiveHooks.loadCompanyState(db, targetCompanyId);
    const { erpState, companyId: resolvedCompanyId, companyName, settingsCompany, pgFailed } = loadedStateObj || {};
    if (pgFailed || !erpState) {
      console.warn('[Sayan Production Sync] Skipping tick because authoritative PostgreSQL state is temporarily unavailable.');
      return {
        success: false,
        skippedPgBusy: true,
        noChanges: true,
        message: 'دیتابیس مرکزی موقتاً مشغول است؛ همگام‌سازی تولید در نوبت بعدی انجام می‌شود.'
      };
    }

    const existingWatermark = wantsFreshReset
      ? 0
      : Math.max(
          safeNum(liveCfg.lastHeaderId, 0),
          safeNum(erpState?.cutoverConfig?.sayanProductionLiveSync?.lastHeaderId, 0)
        );

    // Self-healing guard: NEVER trigger full conversion on a transient PG fallback or stub state (_revision <= 0)
    const existingActiveSayanVouchers = (Array.isArray(erpState?.productionVouchers) ? erpState.productionVouchers : []).filter(
      (v) =>
        v &&
        (String(v.id || '').startsWith('prdv_sayan_') || v.sayanSource === true) &&
        (resolvedFyCode === 'ALL' || !v.sayanFiscalYear || String(v.sayanFiscalYear) === String(resolvedFyCode))
    ).length;

    const isVerifiedAuthoritativeState = !pgFailed && (safeNum(erpState?._revision, 0) > 0 || !erpState?._isTransientFallback);
    const allowSelfHeal = !backgroundAutoTick && isVerifiedAuthoritativeState;
    const needsSelfHealFullSync =
      allowSelfHeal &&
      Boolean(incremental) &&
      (existingActiveSayanVouchers === 0 || (existingWatermark > 500 && existingActiveSayanVouchers < 25));

    const effectiveIncremental = wantsFreshReset
      ? false
      : Boolean(incremental && existingWatermark > 0 && !needsSelfHealFullSync);
    const effectiveSinceHeaderId = effectiveIncremental ? existingWatermark : 0;

    if (needsSelfHealFullSync) {
      console.warn(
        `[Sayan Production Sync] Self-healing triggered (existing=${existingActiveSayanVouchers}, watermark=${existingWatermark}) -> running FULL active-FY conversion.`
      );
    }

    const existingRealBomsCount = Array.isArray(erpState?.boms)
      ? erpState.boms.filter((b) => b && !isDefaultTemplateSeedBom(b)).length
      : 0;
    const syncRes = await importSayanProductionIntoErp({
      db,
      erpState,
      fiscalYear: resolvedFyCode,
      incremental: effectiveIncremental,
      sinceHeaderId: effectiveSinceHeaderId,
      includeBoms: !effectiveIncremental || existingRealBomsCount === 0,
      resetBeforeSync: wantsFreshReset
    });

    let finalState = erpState;
    const shouldEnableLive = enableLiveAfter !== null ? Boolean(enableLiveAfter) : liveCfg.enabled;
    const nextWatermark = wantsFreshReset
      ? safeNum(syncRes.maxHeaderId, 0)
      : Math.max(existingWatermark, safeNum(syncRes.maxHeaderId, 0));

    erpState.cutoverConfig = erpState.cutoverConfig || {};
    erpState.cutoverConfig.sayanProductionLiveSync = {
      ...(erpState.cutoverConfig.sayanProductionLiveSync || {}),
      enabled: shouldEnableLive,
      companyId: resolvedCompanyId,
      fiscalYear: syncRes.fiscalYear,
      intervalSeconds: liveCfg.intervalSeconds,
      lastHeaderId: nextWatermark,
      lastSyncAt: new Date().toISOString(),
      ...(wantsFreshReset ? { lastFreshResetAt: new Date().toISOString() } : {}),
      ...(syncRes.rawDocsConvertedTotal !== undefined
        ? { totalRawDocsConverted: syncRes.rawDocsConvertedTotal }
        : {}),
      ...(syncRes.totalSayanVouchers !== undefined
        ? { totalUnifiedVouchers: syncRes.totalSayanVouchers }
        : {})
    };

    if (wantsFreshReset || !syncRes.noChanges || enableLiveAfter !== null) {
      finalState = await effectiveHooks.persistCompanyState({
        db,
        companyId: resolvedCompanyId,
        companyName,
        settingsCompany,
        erpState
      });
    }

    updateSayanProductionLiveConfig(
      {
        enabled: shouldEnableLive,
        companyId: resolvedCompanyId,
        fiscalYear: syncRes.fiscalYear,
        lastHeaderId: nextWatermark,
        lastSyncAt: new Date().toISOString(),
        ...(syncRes.rawDocsConvertedTotal !== undefined
          ? { totalRawDocsConverted: syncRes.rawDocsConvertedTotal }
          : {}),
        ...(syncRes.totalSayanVouchers !== undefined
          ? { totalUnifiedVouchers: syncRes.totalSayanVouchers }
          : {})
      },
      db
    );

    liveRuntimeStatus.lastSuccessAt = new Date().toISOString();
    liveRuntimeStatus.lastResult = syncRes;
    return {
      ...syncRes,
      selfHealedFullSync: needsSelfHealFullSync,
      companyId: resolvedCompanyId,
      companyName,
      liveSyncEnabled: shouldEnableLive,
      state: finalState
    };
  } catch (err) {
    liveRuntimeStatus.lastError = err?.message || String(err);
    throw err;
  } finally {
    productionSyncInFlight = false;
    productionSyncStartedAtMs = 0;
    productionSyncPromise = null;
    liveRuntimeStatus.running = false;
  }
  })();

  productionSyncPromise = execPromise;
  return await execPromise;
};

export const registerAndStartSayanProductionLiveLoop = (hooks) => {
  productionLiveHooks = hooks;
  if (productionLiveTimer) {
    clearInterval(productionLiveTimer);
    productionLiveTimer = null;
  }
  const bootStartedAt = Date.now();
  const BOOT_GRACE_MS = 210000; // Wait 210s after boot & stagger after Accounting/Warehouse syncs
  const HEAP_GUARD_BYTES = 1800 * 1024 * 1024;
  let lastTickMs = 0;
  productionLiveTimer = setInterval(async () => {
    try {
      const now = Date.now();
      if (now - bootStartedAt < BOOT_GRACE_MS) return;
      if (productionSyncInFlight) return;
      if (globalThis._sayanHeavySyncActive && globalThis._sayanHeavySyncActive !== 'production') return;
      if (process.memoryUsage().heapUsed > HEAP_GUARD_BYTES) return;
      const db = getDb();
      const cfg = getSayanProductionLiveConfig(db);
      if (!cfg.enabled) return;
      const hasSayanApi = Boolean(db?.settings?.sayanApiUrl || process.env.SAYAN_API_URL);
      if (!hasSayanApi) return;
      if (lastTickMs > 0 && now - lastTickMs < cfg.intervalSeconds * 1000) return;
      lastTickMs = now;
      globalThis._sayanHeavySyncActive = 'production';
      try {
        await runProductionSyncWithLock({
          companyId: cfg.companyId,
          fiscalYear: cfg.fiscalYear,
          incremental: true,
          backgroundAutoTick: true,
          hooks: productionLiveHooks
        });
      } finally {
        if (globalThis._sayanHeavySyncActive === 'production') {
          globalThis._sayanHeavySyncActive = null;
        }
      }
    } catch (err) {
      // Quietly capture transient network errors in liveRuntimeStatus without crashing server
      liveRuntimeStatus.lastError = err?.message || String(err);
    }
  }, 30000);
  if (typeof productionLiveTimer.unref === 'function') {
    productionLiveTimer.unref();
  }
};
