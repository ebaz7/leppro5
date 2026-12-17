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
export const discoverRealSayanProductionLinesFromSql = async (db) => {
  const emptyResult = {
    sourceTable: '',
    columns: [],
    rawSampleRows: [],
    lines: [],
    opToLineCode: {},
    assignmentTables: []
  };
  if (!db) return emptyResult;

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

    const sampledTables = [];
    for (const obj of candObjs.slice(0, 35)) {
      const objName = safeTrim(obj.ObjName);
      if (!/^[A-Za-z0-9_]{1,128}$/.test(objName)) continue;
      const schemaName = /^[A-Za-z0-9_]{1,64}$/.test(safeTrim(obj.SchemaName)) ? safeTrim(obj.SchemaName) : 'dbo';
      const cols = (colsByObj.get(objName) || [])
        .filter((c) => !/image|varbinary|binary|xml|text/i.test(c.dataType))
        .slice(0, 24);
      const colListSql =
        cols.length > 0
          ? cols.map((c) => `CAST([${c.name.replace(/[\[\]]/g, '')}] AS NVARCHAR(250)) AS [${c.name.replace(/[\[\]]/g, '')}]`).join(', ')
          : '*';
      try {
        const rows = await querySayanSafe(
          db,
          `SELECT TOP 150 ${colListSql} FROM [${schemaName}].[${objName}] WITH (NOLOCK)`,
          12000
        );
        if (Array.isArray(rows) && rows.length > 0) {
          sampledTables.push({
            objName,
            rowTotal: Number(obj.RowTotal || rows.length),
            columns: cols,
            rows
          });
        }
      } catch {
        // skip unreadable helper table
      }
    }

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
          if (valNorm.includes('خط تولید') || (/^خط\s+/.test(valNorm) && /(poy|dty|شوایتر|اسپندکس|اسپاندکس|ساپورت|کش|تابندگی|بافندگی)/i.test(valNorm))) {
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
      else if (nameNorm.includes('شوایتر')) refPrefix = 'SCH';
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

    return {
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
  } catch (err) {
    console.warn('[Sayan Production Lines Discovery] Fallback warning:', err?.message || err);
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
  if (opNorm.includes('شوایتر') || String(itemCode || '').startsWith('0405')) {
    return findByPred((n) => n.includes('شوایتر')) || null;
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
 * Pure deterministic converter:
 * Takes raw Sayan Production headers (STR_TBL_010), lines (STR_TBL_011), op definitions (STR_TBL_006),
 * optional BOM rows (IND_TBL_021), and fallback item names, and cleanly registers:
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
      const unitPrice = Math.round(safeNum(l.UnitPrice ?? l.Field_009 ?? l.Field007Val ?? l.Field_007, 0));
      const explicitTotal = Math.round(safeNum(l.LineTotal, 0));
      const rawUnitCode = toEnDigits(safeTrim(l.UnitCode ?? l.Field_036 ?? l.ItemUnitCode));
      const resolvedUnitName = safeTrim(l.UnitName) || unitNameByCode.get(rawUnitCode) || '';
      const itemRef = ensureItemRef(itemCode, l.ItemName, resolvedUnitName, whObj.id);
      const effectiveUnitCost = unitPrice > 0 ? unitPrice : Math.round(safeNum(itemRef.unitCost, 0));
      const lineTotal = explicitTotal > 0 ? explicitTotal : Math.round(qty * effectiveUnitCost);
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

  // 9. Upsert or cleanly replace Sayan BOMs (IND_TBL_021) purging template seed BOMs while preserving genuine manual Delkam BOMs
  let bomsSynced = 0;
  let purgedFakeBoms = 0;
  const isSayanBom = (b) => b && (String(b.id || '').startsWith('bom_sayan_') || b.createdBy === 'SAYAN_PRODUCTION_SYNC' || b.createdBy === 'SAYAN_MIRROR');
  if (effectiveReset || (Array.isArray(ind21Rows) && ind21Rows.length > 0)) {
    const mappedBoms = Array.isArray(ind21Rows) && ind21Rows.length > 0
      ? buildSayanBomsFromInd21(ind21Rows, itemByCode, fallbackNameMap)
      : [];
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
  resetBeforeSync = false
}) => {
  const db = dbArg || getDb();
  let fyCode = resolveFiscalYearCode(db, fiscalYear);

  // For incremental live sync, step back 40 header IDs to catch late-paired consumption/output docs of the latest cards
  const safeSinceId = incremental && Number.isFinite(Number(sinceHeaderId)) && Number(sinceHeaderId) > 40
    ? Math.floor(Number(sinceHeaderId)) - 40
    : 0;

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

  const ind21Sql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS FinishedItemCode,
      RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS ComponentItemCode,
      ISNULL(TRY_CAST(Field_007 AS FLOAT), 0) AS ComponentQty,
      ISNULL(TRY_CAST(Field_009 AS FLOAT), 0) AS WastePercent
    FROM IND_TBL_021 WITH (NOLOCK)
    WHERE Field_005 IS NOT NULL AND ISNULL(TRY_CAST(Field_007 AS FLOAT), 0) > 0
  `;

  // Also discover any production-warehouse op codes actually used in STR_TBL_010 (so zero real production ops are missed!)
  const prodWhOpsSql = `
    SELECT DISTINCT
      RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode
    FROM STR_TBL_010 t10 WITH (NOLOCK)
    LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
      ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
    WHERE RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) = '12'
       OR w.Field_004 LIKE N'%تولید%'
       OR w.Field_004 LIKE N'%سالن%'
  `;

  const [rawAllOpRows, gnr02UnitRows, realLinesDiscovery] = await Promise.all([
    querySayanSafe(db, allOpsSql, 25000).catch(() => []),
    querySayanSafe(db, gnr02UnitsSql, 20000).catch(() => []),
    discoverRealSayanProductionLinesFromSql(db).catch(() => ({ lines: [], opToLineCode: {} }))
  ]);

  const [prodWhOpRows, fallbackRows] = await Promise.all([
    incremental ? Promise.resolve([]) : querySayanSafe(db, prodWhOpsSql, 25000).catch(() => []),
    incremental ? Promise.resolve([]) : querySayanSafe(db, fallbackNamesSql, 25000).catch(() => [])
  ]);

  const ind21Rows = includeBoms && !incremental
    ? await querySayanSafe(db, ind21Sql, 25000).catch(() => [])
    : [];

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
    const batch = await querySayanSafe(db, headerSql, 90000);
    if (!Array.isArray(batch) || batch.length === 0) break;
    allHeaders.push(...batch);
    const lastId = safeNum(batch[batch.length - 1]?.HeaderId, cursorHeaderId);
    if (lastId <= cursorHeaderId || batch.length < PAGE_SIZE_HEADERS) break;
    cursorHeaderId = lastId;
    await yieldEventLoop();
    await sleepMs(100);
  }

  // If incremental tick found zero new/changed docs, short-circuit cleanly with zero DB writes!
  if (incremental && allHeaders.length === 0) {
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
            NULLIF(RTRIM(LTRIM(CAST(s04.Field_003 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t22.Field_004 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(t02.Field_003 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(c01.Field_003 AS NVARCHAR(250)))), ''),
            NULLIF(RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))), ''),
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
        LEFT JOIN STR_TBL_004 s04 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(s04.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN IND_TBL_002 t02 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(t02.Field_008 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN COM_TBL_001 c01 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(c01.Field_004 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
        WHERE ${fyFilterStr11}
          AND ${fyFilterStr10}
          AND RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) IN (${dynamicOpSqlList})
          AND CAST(t10.Field_001 AS BIGINT) >= ${minHeaderIdInBatch}
          AND CAST(t10.Field_001 AS BIGINT) <= ${maxHeaderIdInBatch}
          AND CAST(t11.Field_001 AS BIGINT) > ${cursorLineId}
        ORDER BY CAST(t11.Field_001 AS BIGINT) ASC
      `;
      const batch = await querySayanSafe(db, lineSql, 90000);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allLines.push(...batch);
      const lastLineId = safeNum(batch[batch.length - 1]?.LineId, cursorLineId);
      if (lastLineId <= cursorLineId || batch.length < PAGE_SIZE_LINES) break;
      cursorLineId = lastLineId;
      await yieldEventLoop();
      await sleepMs(120);
    }
  }

  const applied = applySayanProductionRowsToErpState({
    erpState,
    headerRows: allHeaders,
    lineRows: allLines,
    opRows: discoveredOpRows,
    gnr02UnitRows: Array.isArray(gnr02UnitRows) ? gnr02UnitRows : [],
    ind21Rows: Array.isArray(ind21Rows) ? ind21Rows : [],
    realSayanLines: realLinesDiscovery?.lines || [],
    opToLineCode: realLinesDiscovery?.opToLineCode || {},
    fallbackNameMap,
    fyCode,
    incremental,
    resetBeforeSync
  });
  return {
    ...applied,
    discoveredLinesSourceTable: realLinesDiscovery?.sourceTable || null,
    discoveredLinesCount: Array.isArray(realLinesDiscovery?.lines) ? realLinesDiscovery.lines.length : 0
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

    const { erpState, companyId: resolvedCompanyId, companyName, settingsCompany } =
      await effectiveHooks.loadCompanyState(db, targetCompanyId);

    const existingWatermark = wantsFreshReset
      ? 0
      : Math.max(
          safeNum(liveCfg.lastHeaderId, 0),
          safeNum(erpState?.cutoverConfig?.sayanProductionLiveSync?.lastHeaderId, 0)
        );

    // Self-healing guard: if archive is empty or severely depleted vs watermark, promote incremental sync to FULL sync automatically!
    const existingActiveSayanVouchers = (Array.isArray(erpState?.productionVouchers) ? erpState.productionVouchers : []).filter(
      (v) =>
        v &&
        (String(v.id || '').startsWith('prdv_sayan_') || v.sayanSource === true) &&
        (resolvedFyCode === 'ALL' || !v.sayanFiscalYear || String(v.sayanFiscalYear) === String(resolvedFyCode))
    ).length;

    const needsSelfHealFullSync =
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

    const syncRes = await importSayanProductionIntoErp({
      db,
      erpState,
      fiscalYear: resolvedFyCode,
      incremental: effectiveIncremental,
      sinceHeaderId: effectiveSinceHeaderId,
      includeBoms: !effectiveIncremental,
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
  let lastTickMs = 0;
  productionLiveTimer = setInterval(async () => {
    try {
      if (productionSyncInFlight) return;
      const db = getDb();
      const cfg = getSayanProductionLiveConfig(db);
      if (!cfg.enabled) return;
      const hasSayanApi = Boolean(db?.settings?.sayanApiUrl || process.env.SAYAN_API_URL);
      if (!hasSayanApi) return;
      const now = Date.now();
      if (now - lastTickMs < cfg.intervalSeconds * 1000) return;
      lastTickMs = now;
      await runProductionSyncWithLock({
        companyId: cfg.companyId,
        fiscalYear: cfg.fiscalYear,
        incremental: true,
        hooks: productionLiveHooks
      });
    } catch (err) {
      // Quietly capture transient network errors in liveRuntimeStatus without crashing server
      liveRuntimeStatus.lastError = err?.message || String(err);
    }
  }, 15000);
};
