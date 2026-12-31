import { getDb, saveDb } from './db-manager.js';
import { querySayanDirect } from './sayan-parts-service.js';
import {
  getFyCodeForGregorianDate,
  getTodayTehranGregorian,
  gregorianToShamsiStr,
  isPackagingAuxiliaryItem,
  isPartsWarehouse,
  buildSayanWarehouseSqlClassification,
  buildSayanOpFlagsCte,
  SAYAN_OPENING_OP_CODES,
  SAYAN_CLOSING_OP_CODES,
  SAYAN_NEUTRAL_OP_CODES,
  SAYAN_INFLOW_OP_CODES,
  SAYAN_OUTFLOW_OP_CODES
} from './sayan-goods-turnover-service.js';

export {
  buildSayanWarehouseSqlClassification,
  buildSayanOpFlagsCte,
  SAYAN_OPENING_OP_CODES,
  SAYAN_CLOSING_OP_CODES,
  SAYAN_NEUTRAL_OP_CODES,
  SAYAN_INFLOW_OP_CODES,
  SAYAN_OUTFLOW_OP_CODES
};
import {
  sanitizeErpStateCollections,
  isGuidLike,
  isValidSayanItemCode,
  isValidSayanItemName
} from './erp-state-sanitizer.js';

/**
 * Sayan Reports & Warehouse Archive -> Delkam Industrial Accounting ERP
 * Complete Multi-Warehouse, Multi-Level Commodity Groups, All Warehouse Operations Archive & Live Continuous Auto-Sync Engine.
 *
 * Strictly READ-ONLY against Sayan SQL Server (`STR_TBL_001/004/006/008/009/010/011`, `GNR_TBL_001/002/003`, `IND_TBL_002/021/022`).
 * Strictly enforces ACTIVE CURRENT FISCAL YEAR isolation (e.g. FyCode 4 = 1405 ONLY — NEVER pulls 1404 documents into 1405!)
 * while preserving 100% of manual Delkam records.
 */

export const MAJOR_CATEGORY_NAMES = {
  '00': 'عمومی / متفرقه',
  '01': 'مواد اولیه',
  '02': 'مواد کمکی و بسته‌بندی',
  '03': 'قطعات یدکی و ماشین‌آلات',
  '04': 'محصولات',
  '05': 'ضایعات',
  '06': 'عمرانی',
  '07': 'دارایی و تجهیزات',
  '08': 'سایر اقلام'
};

export const STANDARD_GROUP_NAMES = {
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
  '0310': 'قطعات و ملزومات کارخانه',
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

export const PARTS_SUBGROUP_NAMES = {
  '031001': 'کاورینگ',
  '031002': 'برق و الکتریکال',
  '031003': 'استرج',
  '031004': 'تسمه و پولی',
  '031005': 'لوازم لوله‌کشی و تاسیسات',
  '031006': 'خط تولید POY',
  '031007': 'بسته‌بندی و ملزومات',
  '031008': 'قطعات شوایتر جدید',
  '031009': 'بلبرینگ و یاتاقان',
  '031010': 'کمپرسور و پنوماتیک',
  '031011': 'پولی و اتصالات دنده‌ای',
  '031012': 'قطعات لیفتراک و خودرویی',
  '031013': 'الکتروموتور، دینام و پمپ',
  '031014': 'چسب و عایق',
  '031015': 'ابزارآلات کارگاهی',
  '031016': 'تجهیزات ایمنی و HSE',
  '031017': 'حراست و انتظامات',
  '031018': 'ملزومات رفاهی و عمومی',
  '031019': 'لوازم اداری و مصرفی',
  '031020': 'فرم‌ها و اوراق',
  '031021': 'سوخت و مواد شیمیایی',
  '031022': 'وسایل رفاهی',
  '031023': 'قطعات کرکره برقی',
  '031024': 'قطعات درب و قفل',
  '031025': 'ملزومات سالن تولید',
  '031026': 'تاسیسات عمرانی و ساختمانی',
  '031027': 'خدمات و نظافت',
  '031028': 'کپسول و آتش‌نشانی',
  '031030': 'دوربین و قطعات شبکه',
  '031031': 'قطعات دیزل ژنراتور',
  '031032': 'لوازم و قطعات هوا برش',
  '031034': 'انبار قطعات و ملزومات کارخانه'
};

export const WAREHOUSE_GROUP_DEFS = {
  FINISHED_YARN: { id: 'whg_sayan_finished', code: 'WHG-FIN', name: 'انبارهای کارخانه، محصول و فروش' },
  PRODUCTION_FLOOR: { id: 'whg_sayan_prod', code: 'WHG-PRD', name: 'انبارهای تولید و پای خط' },
  RAW_MATERIAL: { id: 'whg_sayan_raw', code: 'WHG-RAW', name: 'انبارهای مواد اولیه' },
  WASTE: { id: 'whg_sayan_waste', code: 'WHG-WST', name: 'انبارهای ضایعات' },
  PACKAGING: { id: 'whg_sayan_pkg', code: 'WHG-PKG', name: 'انبارهای ملزومات، قطعات و بسته‌بندی' },
  GENERAL: { id: 'whg_sayan_general', code: 'WHG-GEN', name: 'سایر انبارها' }
};

export const SAYAN_WAREHOUSE_OP_DEFS = {
  '10': { code: '10', title: 'موجودی ابتدای دوره', direction: 1, docType: 'OPENING_BALANCE', periodType: 'اول دوره' },
  '19': { code: '19', title: 'موجودی پایان دوره', direction: 0, docType: 'CLOSING_BALANCE', periodType: 'پایان دوره' },
  '20': { code: '20', title: 'مجوز خروج', direction: 0, docType: 'EXIT_PERMIT', periodType: 'موقت / غیر موثر' },
  '22': { code: '22', title: 'حواله فروش', direction: -1, docType: 'SALES_REMITTANCE', periodType: 'دوره جاری' },
  '23': { code: '23', title: 'حواله فروش', direction: -1, docType: 'SALES_REMITTANCE', periodType: 'دوره جاری' },
  '24': { code: '24', title: 'رسید مرجوعی فروش', direction: 1, docType: 'SALES_RETURN', periodType: 'دوره جاری' },
  '25': { code: '25', title: 'حواله بین انبار', direction: -1, docType: 'INTER_WH_TRANSFER', periodType: 'دوره جاری' },
  '26': { code: '26', title: 'رسید بین انبار', direction: 1, docType: 'INTER_WH_RECEIPT', periodType: 'دوره جاری' },
  '27': { code: '27', title: 'رسید خرید قطعات و لوازم مصرفی', direction: 1, docType: 'RECEIPT_PURCHASE', periodType: 'دوره جاری' },
  '28': { code: '28', title: 'حواله مصرف لوازم و قطعات مصرفی', direction: -1, docType: 'ISSUE_PRODUCTION', periodType: 'دوره جاری' },
  '29': { code: '29', title: 'رسید خرید انبار', direction: 1, docType: 'RECEIPT_PURCHASE', periodType: 'دوره جاری' },
  '30': { code: '30', title: 'حواله مرجوعی انبار', direction: -1, docType: 'STOCK_ADJUSTMENT_OUT', periodType: 'دوره جاری' },
  '31': { code: '31', title: 'حواله مرجوعی لوازم و قطعات یدکی مصرفی', direction: -1, docType: 'STOCK_ADJUSTMENT_OUT', periodType: 'دوره جاری' },
  '37': { code: '37', title: 'تحویل کالا به تولید', direction: -1, docType: 'ISSUE_PRODUCTION', periodType: 'دوره جاری' },
  '40': { code: '40', title: 'رسید تحویل کالا از انبار', direction: 1, docType: 'RECEIPT_PRODUCTION', periodType: 'دوره جاری' },
  '42': { code: '42', title: 'برگشت کالا از تولید به انبار', direction: -1, docType: 'INTER_WH_TRANSFER', periodType: 'دوره جاری' },
  '44': { code: '44', title: 'رسید کالای برگشتی از تولید', direction: 1, docType: 'RECEIPT_PRODUCTION', periodType: 'دوره جاری' },
  '46': { code: '46', title: 'رسید کالای تولید شده از تولید', direction: 1, docType: 'RECEIPT_PRODUCTION', periodType: 'دوره جاری' },
  '48': { code: '48', title: 'رسید حواله فروش کنسلی', direction: 1, docType: 'SALES_RETURN', periodType: 'دوره جاری' },
  '81': { code: '81', title: 'ابتدای دوره لوازم و قطعات مصرفی', direction: 1, docType: 'OPENING_BALANCE', periodType: 'اول دوره' },
  '82': { code: '82', title: 'پایان دوره لوازم و قطعات مصرفی', direction: 0, docType: 'CLOSING_BALANCE', periodType: 'پایان دوره' },
  '83': { code: '83', title: 'کسری انبار(ورود)', direction: 1, docType: 'STOCK_ADJUSTMENT_IN', periodType: 'دوره جاری' }
};

const toEnDigits = (s) =>
  String(s ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());
const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const normalizePersian = (s) =>
  toEnDigits(String(s || ''))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200C/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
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

const querySayanSafe = async (db, sql, timeoutMs = 50000, maxAttempts = 3) => {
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

export const getShamsiYearForFyCode = (fyCode) => {
  const n = parseInt(toEnDigits(String(fyCode || '')).trim(), 10);
  if (Number.isInteger(n) && n >= 1 && n <= 30) {
    return String(1401 + n);
  }
  const todayFy = getFyCodeForGregorianDate(getTodayTehranGregorian());
  return String(1401 + todayFy);
};

export const resolveActiveFiscalYearCode = (db, requestedFy = null) => {
  // STRICT: Warehouse converter ALWAYS operates on a single active fiscal year (NEVER 'ALL')
  const reqStr = safeTrim(requestedFy).toUpperCase();
  if (reqStr && reqStr !== 'ALL') {
    const parsedReq = parseInt(toEnDigits(reqStr), 10);
    if (Number.isInteger(parsedReq) && parsedReq >= 1 && parsedReq <= 30) {
      return parsedReq;
    }
  }
  const fromSettings = parseInt(toEnDigits(String(db?.settings?.sayanActivePeriodCode || '')).trim(), 10);
  if (Number.isInteger(fromSettings) && fromSettings >= 1 && fromSettings <= 30) {
    return fromSettings;
  }
  return getFyCodeForGregorianDate(getTodayTehranGregorian());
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
    if (shamsi && shamsi !== '-') {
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

const inferWarehouseType = (code, name = '') => {
  const c = toEnDigits(String(code || '')).trim();
  const norm = normalizePersian(name);
  if (isPartsWarehouse(c, name) || norm.includes('کارتن') || norm.includes('دوک') || norm.includes('بسته')) {
    return 'PACKAGING';
  }
  if (c === '12' || norm.includes('تولید') || norm.includes('سالن') || norm.includes('پای خط')) {
    return 'PRODUCTION_FLOOR';
  }
  if (c === '13' || norm.includes('ضایعات')) {
    return 'WASTE';
  }
  if (norm.includes('مواد اولیه') || norm.includes('مواد')) {
    return 'RAW_MATERIAL';
  }
  return 'FINISHED_YARN';
};

const inferItemCategory = (itemCode = '', majorTitleSql = '') => {
  const c = toEnDigits(String(itemCode || '')).trim();
  if (c.startsWith('01')) return 'RAW_MATERIAL';
  if (c.startsWith('04')) return 'FINISHED_YARN';
  if (c.startsWith('05')) return 'WASTE';
  if (c.startsWith('02') || c.startsWith('03') || isPackagingAuxiliaryItem(c, c.slice(0, 4), majorTitleSql)) {
    return 'PACKAGING';
  }
  return 'FINISHED_YARN';
};

const inferItemUnit = (itemCode = '', groupCode = '', sqlUnit = '', itemName = '') => {
  const cleanSql = String(sqlUnit || '').trim();
  if (cleanSql) return cleanSql;
  if (itemCode.startsWith('03')) {
    if (/کیلو|گرم|وزن/i.test(itemName)) return 'کیلوگرم';
    if (/متر|طاقه/i.test(itemName)) return 'متر';
    if (/لیتر|گالن/i.test(itemName)) return 'لیتر';
    return 'عدد';
  }
  if (groupCode === '0203' || groupCode === '0209') return 'لیتر';
  if (groupCode === '0204' || groupCode === '0206' || groupCode === '0207') return 'کیلوگرم';
  if (isPackagingAuxiliaryItem(itemCode, groupCode)) return 'عدد';
  return 'کیلوگرم';
};

/**
 * Normalizes Sayan group/subgroup codes including 3-digit shorthand codes visible in older reports
 * (e.g., 101 -> 0101, 208 -> 0208 سرپالت, 401 -> 0401, 501 -> 0501).
 */
export const normalizeSayanGroupCode = (rawCode) => {
  const c = toEnDigits(safeTrim(rawCode)).replace(/[^0-9]/g, '');
  if (!c) return '';
  if (c.length === 3 && ['1', '2', '4', '5'].includes(c[0])) {
    return `0${c}`;
  }
  return c;
};

export const resolveSayanWarehouseOpMeta = (opCodeRaw, rawDirection = 0, rawTitle = '') => {
  const opCode = toEnDigits(safeTrim(opCodeRaw));
  const title = safeTrim(rawTitle);
  const normTitle = normalizePersian(title);
  const known = SAYAN_WAREHOUSE_OP_DEFS[opCode];

  const isOpening =
    SAYAN_OPENING_OP_CODES.includes(opCode) ||
    normTitle.includes('ابتدای دوره') ||
    normTitle.includes('اول دوره');
  const isClosing =
    SAYAN_CLOSING_OP_CODES.includes(opCode) ||
    normTitle.includes('پایان دوره') ||
    normTitle.includes('اختتامیه');
  const isNeutral =
    !isOpening &&
    !isClosing &&
    (SAYAN_NEUTRAL_OP_CODES.includes(opCode) ||
      normTitle.includes('درخواست') ||
      (normTitle.includes('سفارش') && !normTitle.includes('سفارشی')) ||
      normTitle.includes('پیش فاکتور') ||
      normTitle.includes('پیش نویس') ||
      normTitle.includes('مجوز خروج'));

  if (isOpening) {
    return {
      opCode,
      opTitle: title || known?.title || 'موجودی ابتدای دوره',
      direction: 1,
      docType: 'OPENING_BALANCE',
      periodType: 'اول دوره',
      isOpening: true,
      isClosing: false,
      isNeutral: false
    };
  }

  if (isClosing) {
    return {
      opCode,
      opTitle: title || known?.title || 'موجودی پایان دوره',
      direction: 0,
      docType: 'CLOSING_BALANCE',
      periodType: 'پایان دوره',
      isOpening: false,
      isClosing: true,
      isNeutral: false
    };
  }

  if (isNeutral) {
    return {
      opCode,
      opTitle: title || known?.title || `عملیات ${opCode}`,
      direction: 0,
      docType: known?.docType || 'INTER_WH_TRANSFER',
      periodType: 'موقت / غیر موثر',
      isOpening: false,
      isClosing: false,
      isNeutral: true
    };
  }

  const f10 = Number(rawDirection);
  let dir = 0;
  if (f10 === 1) {
    dir = 1;
  } else if (f10 === -1 || f10 === 2) {
    dir = -1;
  } else if (known) {
    dir = known.direction;
  } else if (SAYAN_INFLOW_OP_CODES.includes(opCode)) {
    dir = 1;
  } else if (SAYAN_OUTFLOW_OP_CODES.includes(opCode)) {
    dir = -1;
  } else if (
    normTitle.includes('رسید') ||
    normTitle.includes('ورود') ||
    normTitle.includes('اضافات') ||
    normTitle.includes('مرجوعی فروش') ||
    normTitle.includes('کنسلی')
  ) {
    dir = 1;
  } else if (
    normTitle.includes('حواله') ||
    normTitle.includes('خروج') ||
    normTitle.includes('مصرف') ||
    normTitle.includes('تحویل کالا به تولید') ||
    normTitle.includes('برگشت از خرید') ||
    normTitle.includes('برگشت کالا از تولید')
  ) {
    dir = -1;
  }

  if (known) {
    return {
      opCode,
      opTitle: title || known.title,
      direction: dir,
      docType: known.docType,
      periodType: dir === 0 ? 'موقت / غیر موثر' : known.periodType,
      isOpening: false,
      isClosing: false,
      isNeutral: dir === 0
    };
  }

  let docType = 'RECEIPT_PURCHASE';
  let periodType = 'دوره جاری';
  if (dir === 0) {
    docType = 'INTER_WH_TRANSFER';
    periodType = 'موقت / غیر موثر';
  } else if (dir === 1) {
    if (normTitle.includes('بین انبار')) docType = 'INTER_WH_RECEIPT';
    else if (normTitle.includes('مرجوع') || normTitle.includes('برگشت از فروش')) docType = 'SALES_RETURN';
    else if (normTitle.includes('تولید')) docType = 'RECEIPT_PRODUCTION';
    else if (normTitle.includes('اضافات') || normTitle.includes('انبارگردانی') || normTitle.includes('تعدیل')) docType = 'STOCK_ADJUSTMENT_IN';
    else docType = 'RECEIPT_PURCHASE';
  } else {
    if (normTitle.includes('فروش')) docType = 'SALES_REMITTANCE';
    else if (normTitle.includes('بین انبار')) docType = 'INTER_WH_TRANSFER';
    else if (normTitle.includes('مصرف') || normTitle.includes('تولید')) docType = 'ISSUE_PRODUCTION';
    else docType = 'STOCK_ADJUSTMENT_OUT';
  }

  return {
    opCode,
    opTitle: title || `عملیات ${opCode}`,
    direction: dir,
    docType,
    periodType,
    isOpening: false,
    isClosing: false,
    isNeutral: dir === 0
  };
};

const parseSayanGrade = (raw = '') => {
  const val = safeTrim(raw);
  const up = val.toUpperCase();
  if (up === 'A' || up === 'B' || up === 'C') return up;
  if (val.includes('1002') || val === '1' || val.includes('ممتاز') || val.includes('یک')) return 'A';
  if (val.includes('1003') || val === '2' || val.includes('دو')) return 'B';
  if (val.includes('1004') || val === '3' || val.includes('سه')) return 'C';
  return 'A';
};

/**
 * Pure deterministic mapper: applies exact Sayan Reports stock rows, multi-level commodity groups,
 * and ALL SubSystem=1 warehouse archive documents (strictly filtered to active FY) onto `erpState`.
 * Exported for direct unit testing & verification.
 */
export const applySayanReportsRowsToErpState = ({
  erpState,
  warehouseRows = [],
  turnoverRows = [],
  barcodeRows = [],
  gnr03GroupRows = [],
  gnr02UnitRows = [],
  ind02GroupRows = [],
  headerRows = [],
  lineRows = [],
  opRows = [],
  paramDefRows = [],
  paramValRows = [],
  fallbackNameMap = {},
  fyCode = 4,
  activeShamsiYear = null,
  incremental = false,
  includeDocuments = true
}) => {
  if (!erpState || typeof erpState !== 'object') {
    throw new Error('erpState نامعتبر است.');
  }

  const effectiveShamsiYear = safeTrim(activeShamsiYear) || getShamsiYearForFyCode(fyCode);

  erpState.warehouseGroups = Array.isArray(erpState.warehouseGroups) ? erpState.warehouseGroups : [];
  erpState.warehouses = Array.isArray(erpState.warehouses) ? erpState.warehouses : [];
  erpState.commodityGroups = Array.isArray(erpState.commodityGroups) ? erpState.commodityGroups : [];
  erpState.items = Array.isArray(erpState.items) ? erpState.items : [];
  erpState.cartonLabels = Array.isArray(erpState.cartonLabels) ? erpState.cartonLabels : [];
  erpState.warehouseDocuments = Array.isArray(erpState.warehouseDocuments) ? erpState.warehouseDocuments : [];

  // Lock ERP active fiscal year to active current Sayan FY (e.g. 1405) without dropping user's fiscalYears array
  erpState.activeFiscalYear = effectiveShamsiYear;
  const existingFys = Array.isArray(erpState.fiscalYears) ? erpState.fiscalYears : ['1405', '1404', '1403'];
  if (!existingFys.includes(effectiveShamsiYear)) {
    erpState.fiscalYears = [effectiveShamsiYear, ...existingFys];
  }

  // 1. Measurement units lookup from GNR_TBL_002
  const unitNameByCode = new Map([
    ['11', 'عدد'],
    ['12', 'کیلوگرم'],
    ['13', 'متر'],
    ['14', 'لیتر'],
    ['15', 'بسته']
  ]);
  for (const u of gnr02UnitRows || []) {
    const uCode = toEnDigits(safeTrim(u.UnitCode ?? u.Field_006 ?? u.Field_001));
    const uName = safeTrim(u.UnitName ?? u.Field_003 ?? u.Field_004);
    if (uCode && uName && !isGuidLike(uName)) {
      unitNameByCode.set(uCode, uName);
    }
  }

  // 2. Authoritative warehouses & warehouseGroups from STR_TBL_001 + turnover + doc headers
  const whByCode = new Map();
  const whGroupById = new Map();

  const ensureWhGroup = (whType) => {
    const def = WAREHOUSE_GROUP_DEFS[whType] || WAREHOUSE_GROUP_DEFS.GENERAL;
    if (!whGroupById.has(def.id)) {
      whGroupById.set(def.id, {
        id: def.id,
        code: def.code,
        name: def.name,
        parentId: null,
        isActive: true,
        description: 'گروه‌بندی انبارهای رسمی سایان (STR_TBL_001)'
      });
    }
    return def.id;
  };

  const upsertWhCode = (rawCode, rawName) => {
    const code = toEnDigits(String(rawCode || '')).trim();
    if (!code || !/^[A-Za-z0-9_-]{1,16}$/.test(code) || isGuidLike(code)) return null;
    const cleanName = String(rawName || '').trim();
    const effectiveName = cleanName && !isGuidLike(cleanName) ? cleanName : `انبار ${code}`;
    const existing = whByCode.get(code);
    if (existing) {
      if (cleanName && existing.name === `انبار ${code}`) existing.name = effectiveName;
      return existing;
    }
    const whType = inferWarehouseType(code, effectiveName);
    const wgId = ensureWhGroup(whType);
    const rec = {
      id: `wh_sayan_${code}`,
      code,
      name: effectiveName,
      type: whType,
      warehouseGroupId: wgId,
      location: '',
      managerName: '',
      assignedGroupIds: [],
      assignedItemIds: [],
      sayanOrigin: true
    };
    whByCode.set(code, rec);
    return rec;
  };

  for (const w of warehouseRows || []) {
    upsertWhCode(w.WarehouseCode ?? w.code ?? w.Field_003, w.WarehouseName ?? w.name ?? w.Field_004);
  }
  for (const r of turnoverRows || []) {
    upsertWhCode(r.WarehouseCode ?? r.warehouseCode, r.WarehouseName ?? r.warehouseName);
  }
  for (const h of headerRows || []) {
    if (h.WarehouseCode) upsertWhCode(h.WarehouseCode, h.WarehouseName);
    if (h.TargetWarehouseCode) upsertWhCode(h.TargetWarehouseCode, h.TargetWarehouseName);
  }

  const existingWhGroupsById = new Map(erpState.warehouseGroups.map((g) => [String(g.id || ''), g]));
  for (const wg of whGroupById.values()) {
    const prev = existingWhGroupsById.get(wg.id);
    if (prev) {
      Object.assign(prev, wg, { name: prev.name || wg.name });
    } else {
      erpState.warehouseGroups.push(wg);
      existingWhGroupsById.set(wg.id, wg);
    }
  }

  // 3. Multi-level Commodity Groups & Subgroups (GNR_TBL_003 + IND_TBL_002 + Canonical hierarchy)
  const commGroupById = new Map();
  const sqlGroupInfoByCode = new Map();

  for (const g of gnr03GroupRows || []) {
    const normCode = normalizeSayanGroupCode(g.GroupCode ?? g.Field_003);
    const title = safeTrim(g.GroupName ?? g.Field_008 ?? g.Field_004);
    const uCode = toEnDigits(safeTrim(g.UnitCode ?? g.Field_007));
    const uName = safeTrim(g.UnitName) || unitNameByCode.get(uCode) || '';
    if (!normCode || isGuidLike(normCode) || !title || isGuidLike(title)) continue;
    sqlGroupInfoByCode.set(normCode, { name: title, unitCode: uCode, unitName: uName });
  }
  for (const g of ind02GroupRows || []) {
    const normCode = normalizeSayanGroupCode(g.GroupCode ?? g.Field_008);
    const title = safeTrim(g.GroupName ?? g.Field_003);
    if (!normCode || !title || isGuidLike(title)) continue;
    if (!sqlGroupInfoByCode.has(normCode)) {
      sqlGroupInfoByCode.set(normCode, { name: title, unitCode: '', unitName: '' });
    }
  }

  const ensureCommodityGroup = (rawCode, fallbackName = '', parentCode = null, unitCode = '', unitName = '') => {
    const cleanCode = normalizeSayanGroupCode(rawCode);
    if (!cleanCode || isGuidLike(cleanCode)) return null;
    const id = `grp_sayan_${cleanCode}`;
    const sqlInfo = sqlGroupInfoByCode.get(cleanCode);
    const resolvedName =
      PARTS_SUBGROUP_NAMES[cleanCode] ||
      STANDARD_GROUP_NAMES[cleanCode] ||
      (cleanCode.length === 2 ? MAJOR_CATEGORY_NAMES[cleanCode] : '') ||
      sqlInfo?.name ||
      fallbackName ||
      `گروه ${cleanCode}`;
    const effUnitCode = unitCode || sqlInfo?.unitCode || '';
    const effUnitName = unitName || sqlInfo?.unitName || unitNameByCode.get(effUnitCode) || '';
    const levelDepth = cleanCode.length <= 2 ? 1 : cleanCode.length <= 4 ? 2 : 3;

    if (!commGroupById.has(id)) {
      commGroupById.set(id, {
        id,
        code: cleanCode,
        name: String(resolvedName).trim(),
        parentId: parentCode ? `grp_sayan_${normalizeSayanGroupCode(parentCode)}` : null,
        levelDepth,
        unitCode: effUnitCode || undefined,
        unitName: effUnitName || undefined,
        sayanOrigin: true,
        isActive: true,
        description: 'گروه کالایی همگام‌سازی‌شده از سایان (GNR_TBL_003)'
      });
    } else {
      const cur = commGroupById.get(id);
      if (effUnitName && !cur.unitName) {
        cur.unitName = effUnitName;
        cur.unitCode = effUnitCode || cur.unitCode;
      }
      if (parentCode && !cur.parentId) {
        cur.parentId = `grp_sayan_${normalizeSayanGroupCode(parentCode)}`;
      }
    }
    return commGroupById.get(id);
  };

  // Seed multi-level hierarchy from GNR_TBL_003 group rows + standard hierarchy
  for (const [gCode, info] of sqlGroupInfoByCode.entries()) {
    if (gCode.length === 2) {
      ensureCommodityGroup(gCode, info.name, null, info.unitCode, info.unitName);
    } else if (gCode.length === 4) {
      const major = gCode.slice(0, 2);
      ensureCommodityGroup(major, MAJOR_CATEGORY_NAMES[major] || '', null);
      ensureCommodityGroup(gCode, info.name, major, info.unitCode, info.unitName);
    } else if (gCode.length >= 6) {
      const major = gCode.slice(0, 2);
      const mid = gCode.slice(0, 4);
      ensureCommodityGroup(major, MAJOR_CATEGORY_NAMES[major] || '', null);
      ensureCommodityGroup(mid, STANDARD_GROUP_NAMES[mid] || '', major);
      ensureCommodityGroup(gCode.slice(0, 6), info.name, mid, info.unitCode, info.unitName);
    }
  }

  // 4. Latest barcode/referenceCode lookup per itemCode from active-year STR_TBL_011/STR_TBL_009
  const latestBarcodeByItemCode = new Map();
  for (const b of barcodeRows || []) {
    const itemCode = toEnDigits(String(b.ItemCode || b.itemCode || '')).trim();
    const rawBc = String(b.Barcode || b.barcode || '').trim();
    if (!itemCode || !rawBc || rawBc.length < 3 || /^0+$/.test(rawBc) || isGuidLike(rawBc)) continue;
    if (!latestBarcodeByItemCode.has(itemCode)) {
      latestBarcodeByItemCode.set(itemCode, rawBc);
    }
  }

  // 5. Aggregate exact per-item & per-warehouse turnover rows (Active FY ONLY)
  const itemAggByCode = new Map();
  const whAssignedGroups = new Map();
  const whAssignedItems = new Map();

  for (const r of turnoverRows || []) {
    const whCode = toEnDigits(String(r.WarehouseCode ?? r.warehouseCode ?? '')).trim();
    const itemCode = toEnDigits(String(r.ItemCode ?? r.itemCode ?? '')).trim();
    if (!whCode || !isValidSayanItemCode(itemCode)) continue;

    const whRec = upsertWhCode(whCode, r.WarehouseName ?? r.warehouseName);
    const whId = whRec?.id || `wh_sayan_${whCode}`;

    const rawNameSql = String(r.ItemName ?? r.itemName ?? '').trim();
    const fb = fallbackNameMap?.[itemCode] || {};
    const resolvedName = isValidSayanItemName(rawNameSql, itemCode)
      ? rawNameSql
      : (isValidSayanItemName(fb.name, itemCode) ? String(fb.name).trim() : itemCode);

    const majorCode = itemCode.slice(0, 2);
    const groupCode4 = itemCode.slice(0, 4);
    const groupCode6 = itemCode.startsWith('0310') && itemCode.length >= 6 ? itemCode.slice(0, 6) : '';
    const majorTitleSql = String(r.MajorGroupTitleSql ?? r.majorCategoryName ?? '').trim();
    const subGroupTitleSql = String(r.SubGroupTitleSql ?? r.groupName ?? '').trim();
    const itemUnitCode = toEnDigits(safeTrim(r.UnitCode ?? r.unitCode));
    const unitName = inferItemUnit(itemCode, groupCode4, r.UnitName ?? r.unitName ?? unitNameByCode.get(itemUnitCode), resolvedName);

    const majorName = MAJOR_CATEGORY_NAMES[majorCode] || majorTitleSql || `گروه ${majorCode}`;
    const majorGrp = ensureCommodityGroup(majorCode, majorName, null);

    let leafGroup = majorGrp;
    if (groupCode6 && (PARTS_SUBGROUP_NAMES[groupCode6] || sqlGroupInfoByCode.has(groupCode6))) {
      ensureCommodityGroup('0310', STANDARD_GROUP_NAMES['0310'], '03');
      leafGroup = ensureCommodityGroup(groupCode6, PARTS_SUBGROUP_NAMES[groupCode6] || '', '0310', itemUnitCode, unitName);
    } else if (groupCode4 && groupCode4.length === 4) {
      const subName =
        STANDARD_GROUP_NAMES[groupCode4] ||
        subGroupTitleSql ||
        (fb.group && !isGuidLike(fb.group) ? String(fb.group).trim() : '') ||
        `گروه ${groupCode4}`;
      leafGroup = ensureCommodityGroup(groupCode4, subName, majorCode, itemUnitCode, unitName);
    }

    const openingQty = round3(r.OpeningQty ?? r.openingQty);
    const inflowQty = round3(r.InflowQty ?? r.inflowQty);
    const outflowQty = round3(r.OutflowQty ?? r.outflowQty);
    const closingQty = round3(r.ClosingQty ?? r.closingQty);
    const closingDocsCount = Number(r.ClosingDocsCount ?? r.closingDocsCount ?? 0);
    const hasClosingDoc = closingDocsCount > 0;
    const stockQty = round3(r.StockQty ?? r.stockQty);
    const closingVariance = hasClosingDoc ? round3(closingQty - stockQty) : 0;
    const docsCount = Number(r.DocsCount ?? r.docsCount ?? 0);
    const lastPrice = Number(r.LastUnitPrice ?? r.lastUnitPrice ?? 0) || 0;
    const lastMoveShamsi = r.lastMoveShamsi || gregorianToShamsiStr(r.LastMoveDate ?? r.lastMoveDate);
    const category = inferItemCategory(itemCode, majorTitleSql);

    let agg = itemAggByCode.get(itemCode);
    if (!agg) {
      agg = {
        id: `itm_sayan_${itemCode}`,
        code: itemCode,
        name: resolvedName,
        category,
        groupId: leafGroup?.id || null,
        groupCode: leafGroup?.code || groupCode6 || groupCode4 || majorCode,
        groupName: leafGroup?.name || majorName,
        unit: unitName,
        unitCode: itemUnitCode || undefined,
        isSayanParts: itemCode.startsWith('03'),
        stockQty: 0,
        stockByWarehouse: {},
        openingQty: 0,
        inflowQty: 0,
        outflowQty: 0,
        closingQty: 0,
        closingDocsCount: 0,
        docsCount: 0,
        lastMoveShamsi: '-',
        byWarehouseTurnover: {},
        lastPrice: 0,
        primaryWhId: whId,
        primaryWhAbsWeight: -1,
        barcode: latestBarcodeByItemCode.get(itemCode) || ''
      };
      itemAggByCode.set(itemCode, agg);
    }

    if (agg.name === itemCode && resolvedName !== itemCode) {
      agg.name = resolvedName;
    }
    agg.stockByWarehouse[whId] = stockQty;
    agg.stockQty = round3(agg.stockQty + stockQty);
    agg.openingQty = round3(agg.openingQty + openingQty);
    agg.inflowQty = round3(agg.inflowQty + inflowQty);
    agg.outflowQty = round3(agg.outflowQty + outflowQty);
    agg.closingQty = round3(agg.closingQty + closingQty);
    agg.closingDocsCount += closingDocsCount;
    agg.docsCount += docsCount;
    if (lastMoveShamsi && lastMoveShamsi !== '-' && (agg.lastMoveShamsi === '-' || lastMoveShamsi > agg.lastMoveShamsi)) {
      agg.lastMoveShamsi = lastMoveShamsi;
    }
    if (lastPrice > 0 && agg.lastPrice === 0) agg.lastPrice = lastPrice;
    agg.byWarehouseTurnover[whId] = {
      warehouseCode: whCode,
      warehouseName: whRec?.name || `انبار ${whCode}`,
      openingQty,
      inflowQty,
      outflowQty,
      closingQty,
      closingDocsCount,
      hasClosingDoc,
      closingVariance,
      stockQty,
      docsCount,
      lastMoveShamsi
    };

    const score = stockQty > 0 ? stockQty + 1000000 : Math.abs(stockQty) + Math.abs(inflowQty) + Math.abs(outflowQty) + Math.abs(closingQty);
    if (score > agg.primaryWhAbsWeight) {
      agg.primaryWhAbsWeight = score;
      agg.primaryWhId = whId;
    }

    if (!whAssignedGroups.has(whCode)) whAssignedGroups.set(whCode, new Set());
    if (!whAssignedItems.has(whCode)) whAssignedItems.set(whCode, new Set());
    if (leafGroup?.id) whAssignedGroups.get(whCode).add(leafGroup.id);
    whAssignedItems.get(whCode).add(agg.id);
  }

  // Merge commodityGroups preserving manual user groups
  const existingCommGroupsById = new Map(erpState.commodityGroups.map((g) => [String(g.id || ''), g]));
  const existingCommGroupsByCode = new Map(erpState.commodityGroups.map((g) => [normalizeSayanGroupCode(g.code), g]));
  for (const grp of commGroupById.values()) {
    const prev = existingCommGroupsById.get(grp.id) || existingCommGroupsByCode.get(grp.code);
    if (prev) {
      prev.name = grp.name;
      prev.parentId = grp.parentId;
      prev.levelDepth = grp.levelDepth;
      prev.unitCode = grp.unitCode || prev.unitCode;
      prev.unitName = grp.unitName || prev.unitName;
      prev.sayanOrigin = true;
      prev.isActive = true;
    } else {
      erpState.commodityGroups.push(grp);
      existingCommGroupsById.set(grp.id, grp);
      existingCommGroupsByCode.set(grp.code, grp);
    }
  }

  // Merge warehouses preserving manual user warehouses & custom fields
  const existingWhById = new Map(erpState.warehouses.map((w) => [String(w.id || ''), w]));
  const existingWhByCode = new Map(erpState.warehouses.map((w) => [toEnDigits(String(w.code || '')).trim(), w]));
  const whIdRemap = new Map();

  for (const wh of whByCode.values()) {
    const assignedGroups = Array.from(whAssignedGroups.get(wh.code) || []);
    const assignedItems = Array.from(whAssignedItems.get(wh.code) || []);
    const prev = existingWhById.get(wh.id) || existingWhByCode.get(wh.code);
    if (prev) {
      whIdRemap.set(wh.id, prev.id);
      prev.code = wh.code;
      prev.name = wh.name;
      prev.type = prev.type || wh.type;
      prev.warehouseGroupId = prev.warehouseGroupId || wh.warehouseGroupId;
      prev.assignedGroupIds = Array.from(new Set([...(prev.assignedGroupIds || []), ...assignedGroups]));
      prev.assignedItemIds = Array.from(new Set([...(prev.assignedItemIds || []), ...assignedItems]));
      prev.sayanOrigin = true;
    } else {
      wh.assignedGroupIds = assignedGroups;
      wh.assignedItemIds = assignedItems;
      erpState.warehouses.push(wh);
      existingWhById.set(wh.id, wh);
      existingWhByCode.set(wh.code, wh);
      whIdRemap.set(wh.id, wh.id);
    }
  }

  const remapWhKey = (whId) => whIdRemap.get(whId) || whId;

  // 6. Merge authoritative items & exact per-warehouse stock balances into erpState.items
  const existingItemsByCode = new Map(erpState.items.map((it) => [toEnDigits(String(it.code || '')).trim(), it]));
  const seenSayanItemCodes = new Set();
  let addedItems = 0;
  let updatedItems = 0;

  for (const agg of itemAggByCode.values()) {
    seenSayanItemCodes.add(agg.code);
    const remappedStockByWh = {};
    for (const [wid, qty] of Object.entries(agg.stockByWarehouse)) {
      remappedStockByWh[remapWhKey(wid)] = qty;
    }
    const remappedTurnoverByWh = {};
    for (const [wid, tRec] of Object.entries(agg.byWarehouseTurnover)) {
      remappedTurnoverByWh[remapWhKey(wid)] = tRec;
    }
    const primaryWhId = remapWhKey(agg.primaryWhId);

    const sayanTurnover = {
      fiscalYear: fyCode,
      openingQty: agg.openingQty,
      inflowQty: agg.inflowQty,
      outflowQty: agg.outflowQty,
      closingQty: agg.closingQty,
      closingDocsCount: agg.closingDocsCount,
      hasClosingDoc: agg.closingDocsCount > 0,
      closingVariance: agg.closingDocsCount > 0 ? round3(agg.closingQty - agg.stockQty) : 0,
      stockQty: agg.stockQty,
      docsCount: agg.docsCount,
      lastMoveShamsi: agg.lastMoveShamsi,
      byWarehouse: remappedTurnoverByWh
    };

    const existing = existingItemsByCode.get(agg.code);
    if (existing) {
      existing.name = agg.name;
      existing.category = agg.category;
      existing.groupId = agg.groupId;
      existing.groupCode = agg.groupCode;
      existing.groupName = agg.groupName;
      existing.unit = agg.unit;
      existing.unitCode = agg.unitCode || existing.unitCode;
      existing.isSayanParts = agg.isSayanParts;
      existing.warehouseId = primaryWhId;
      existing.stockQty = agg.stockQty;
      existing.stockByWarehouse = remappedStockByWh;
      existing.sayanOrigin = true;
      existing.sayanStockAuthoritative = true;
      existing.sayanFiscalYear = fyCode;
      existing.sayanTurnover = sayanTurnover;
      if (agg.barcode) {
        existing.referenceCode = existing.referenceCode || agg.barcode;
        existing.barcode = existing.barcode || agg.barcode;
      }
      const existingCost = Number(existing.unitCost || 0);
      const isAggPriceSane = agg.lastPrice >= 1000 && agg.lastPrice < 50000000;
      const isLikelyCorruptedCost =
        existing.sayanOrigin && (existingCost > 50000000 || (existingCost > 0 && existingCost < 1000));
      if (isAggPriceSane && (!existingCost || existingCost === 0 || isLikelyCorruptedCost)) {
        existing.unitCost = Math.round(agg.lastPrice);
        if (!existing.salesPrice || isLikelyCorruptedCost) {
          existing.salesPrice = Math.round(agg.lastPrice * 1.15);
        }
      }
      existing.isActive = true;
      updatedItems++;
    } else {
      const newItem = {
        id: agg.id,
        code: agg.code,
        name: agg.name,
        category: agg.category,
        groupId: agg.groupId,
        groupCode: agg.groupCode,
        groupName: agg.groupName,
        unit: agg.unit,
        unitCode: agg.unitCode,
        isSayanParts: agg.isSayanParts,
        warehouseId: primaryWhId,
        stockQty: agg.stockQty,
        stockByWarehouse: remappedStockByWh,
        referenceCode: agg.barcode || undefined,
        barcode: agg.barcode || undefined,
        unitCost: Math.round(agg.lastPrice || 0),
        salesPrice: Math.round((agg.lastPrice || 0) * 1.15),
        yarnCount: agg.code,
        colorName: 'سایان',
        grade: 'A',
        coneWeightGrams: 110,
        cartonWeightGrams: 1450,
        defaultConesPerCarton: 6,
        isActive: true,
        sayanOrigin: true,
        sayanStockAuthoritative: true,
        sayanFiscalYear: fyCode,
        sayanTurnover
      };
      erpState.items.push(newItem);
      existingItemsByCode.set(agg.code, newItem);
      addedItems++;
    }
  }

  // Zero out Sayan items not active in current FY (when full turnover ran)
  if (!incremental) {
    for (const it of erpState.items) {
      const code = toEnDigits(String(it?.code || '')).trim();
      const isSayanItem = String(it?.id || '').startsWith('itm_sayan_') || it?.sayanOrigin === true;
      if (isSayanItem && !seenSayanItemCodes.has(code)) {
        it.stockQty = 0;
        it.stockByWarehouse = {};
        it.sayanStockAuthoritative = true;
        it.sayanFiscalYear = fyCode;
      }
    }
  }

  // 7. Warehouse Documents Archive Converter (STRICT Active FY ONLY — zero 1404 docs in 1405!)
  let docsConvertedCount = 0;
  let docsPurgedNonActiveFy = 0;
  let skippedWrongYearDocs = 0;
  let maxHeaderIdSeen = 0;

  if (includeDocuments) {
    // 7A. Purge ALL existing Sayan docs belonging to non-active fiscal year (e.g. 1404 docs), while preserving 100% of manual Delkam docs
    const isSayanDoc = (d) =>
      Boolean(d && (String(d.id || '').startsWith('whd_sayan_') || d.createdBy === 'SAYAN_MIRROR' || d.sayanOrigin === true));

    const keptDocs = [];
    for (const d of erpState.warehouseDocuments) {
      if (!d) continue;
      if (!isSayanDoc(d)) {
        keptDocs.push(d);
        continue;
      }
      const docYear = extractShamsiYear(d.dateJalali);
      const wrongFy = d.sayanFiscalYear !== undefined && d.sayanFiscalYear !== null && Number(d.sayanFiscalYear) !== fyCode;
      const wrongShamsiYear = Boolean(docYear && docYear !== effectiveShamsiYear);
      if (wrongFy || wrongShamsiYear) {
        docsPurgedNonActiveFy++;
        continue;
      }
      if (Number(d.sayanHeaderId || 0) > maxHeaderIdSeen) {
        maxHeaderIdSeen = Number(d.sayanHeaderId || 0);
      }
      keptDocs.push(d);
    }

    // Build STR_TBL_006 operation dictionary
    const opDictByCode = new Map();
    for (const r of opRows || []) {
      const opC = toEnDigits(safeTrim(r.OpCode ?? r.Field_003));
      const title = safeTrim(r.OpTitle ?? r.Field_004);
      const dirRaw = safeNum(r.Direction ?? r.Field_010, 0);
      if (opC) {
        opDictByCode.set(opC, resolveSayanWarehouseOpMeta(opC, dirRaw, title));
      }
    }

    // Build STR_TBL_008 parameter definition lookup + STR_TBL_009 line param map
    const hambaftParamIds = new Set(['239', '304', '314']);
    const bobbinParamIds = new Set(['271', '309', '318']);
    const cartonParamIds = new Set(['272', '310', '319']);
    const gradeParamIds = new Set(['273', '311', '320']);
    const grossParamIds = new Set(['275', '313', '322']);

    for (const pr of paramDefRows || []) {
      const pId = toEnDigits(safeTrim(pr.ParamId ?? pr.Field_001 ?? pr.Field_003));
      const normTitle = normalizePersian(pr.ParamTitle ?? pr.Field_004 ?? '');
      if (!pId || !normTitle) continue;
      if (normTitle.includes('همبافت') || normTitle.includes('سری ساخت') || normTitle.includes('بچ') || normTitle.includes('بارکد') || normTitle.includes('کد ارجاع')) {
        hambaftParamIds.add(pId);
      } else if (normTitle.includes('دوک') || normTitle.includes('بوبین')) {
        bobbinParamIds.add(pId);
      } else if (normTitle.includes('کارتن')) {
        cartonParamIds.add(pId);
      } else if (normTitle.includes('درجه') || normTitle.includes('گرید')) {
        gradeParamIds.add(pId);
      } else if (normTitle.includes('ناخالص')) {
        grossParamIds.add(pId);
      }
    }

    const lineParamsByLineId = new Map();
    for (const pv of paramValRows || []) {
      const lId = safeTrim(pv.LineId ?? pv.Field_005);
      const pId = toEnDigits(safeTrim(pv.ParamId ?? pv.Field_006));
      const pVal = safeTrim(pv.ParamVal ?? pv.Field_007);
      if (!lId || !pId || !pVal) continue;
      if (!lineParamsByLineId.has(lId)) lineParamsByLineId.set(lId, {});
      lineParamsByLineId.get(lId)[pId] = pVal;
    }

    // Group SQL lines by (fy|arch) and (headerId)
    const linesByFyArch = new Map();
    for (const l of lineRows || []) {
      const lFy = parseInt(toEnDigits(safeTrim(l.FyCode ?? l.Field_003 ?? fyCode)), 10);
      if (Number.isInteger(lFy) && lFy !== fyCode) continue;
      const arch = safeTrim(l.ArchiveCode ?? l.Field_004);
      if (!arch) continue;
      const key = `${fyCode}|${arch}`;
      if (!linesByFyArch.has(key)) linesByFyArch.set(key, []);
      linesByFyArch.get(key).push(l);
    }

    const convertedDocsById = new Map();
    for (const h of headerRows || []) {
      const hFy = parseInt(toEnDigits(safeTrim(h.FyCode ?? h.Field_004 ?? fyCode)), 10);
      if (Number.isInteger(hFy) && hFy !== fyCode) {
        skippedWrongYearDocs++;
        continue;
      }
      const headerId = safeNum(h.HeaderId ?? h.Field_001, 0);
      if (headerId > maxHeaderIdSeen) maxHeaderIdSeen = headerId;

      const { dateJalali, timeExact } = formatDateTimeFromSayan(h.DocDate ?? h.Field_008);
      const docShamsiYear = extractShamsiYear(dateJalali);
      if (docShamsiYear && docShamsiYear !== effectiveShamsiYear) {
        // STRICT RULE: Never pull 1404 or non-current fiscal year documents into 1405!
        skippedWrongYearDocs++;
        continue;
      }

      const archCode = toEnDigits(safeTrim(h.ArchiveCode ?? h.Field_005));
      const docNo = toEnDigits(safeTrim(h.DocNo ?? h.Field_006)) || archCode;
      const subCode = toEnDigits(safeTrim(h.SubCode ?? h.Field_007));
      const opCode = toEnDigits(safeTrim(h.OpCode ?? h.Field_009));
      const opMeta = opDictByCode.get(opCode) || resolveSayanWarehouseOpMeta(opCode, 0, '');

      const srcWhCode = toEnDigits(safeTrim(h.WarehouseCode ?? h.Field_011)) || '11';
      const tgtWhCode = toEnDigits(safeTrim(h.TargetWarehouseCode ?? h.Field_012 ?? h.Field_013)) || '';
      const srcWhId = remapWhKey(`wh_sayan_${srcWhCode}`);
      const srcWhName =
        safeTrim(h.WarehouseName) ||
        whByCode.get(srcWhCode)?.name ||
        existingWhByCode.get(srcWhCode)?.name ||
        `انبار ${srcWhCode}`;

      let resolvedSourceWhId;
      let resolvedSourceWhName;
      let resolvedTargetWhId;
      let resolvedTargetWhName;

      if (opMeta.direction === -1) {
        resolvedSourceWhId = srcWhId;
        resolvedSourceWhName = srcWhName;
        if (tgtWhCode && tgtWhCode !== '0') {
          resolvedTargetWhId = remapWhKey(`wh_sayan_${tgtWhCode}`);
          resolvedTargetWhName =
            safeTrim(h.TargetWarehouseName) || whByCode.get(tgtWhCode)?.name || `انبار ${tgtWhCode}`;
        }
      } else {
        resolvedTargetWhId = srcWhId;
        resolvedTargetWhName = srcWhName;
        if (tgtWhCode && tgtWhCode !== '0') {
          resolvedSourceWhId = remapWhKey(`wh_sayan_${tgtWhCode}`);
          resolvedSourceWhName =
            safeTrim(h.TargetWarehouseName) || whByCode.get(tgtWhCode)?.name || `انبار ${tgtWhCode}`;
        }
      }

      const sqlLines = linesByFyArch.get(`${fyCode}|${archCode}`) || [];
      const docItems = [];
      let sumCartons = 0;
      let sumGross = 0;
      let sumNet = 0;
      let sumCost = 0;

      for (let liIdx = 0; liIdx < sqlLines.length; liIdx++) {
        const l = sqlLines[liIdx];
        const lineId = safeTrim(l.LineId ?? l.Field_001) || `${headerId}_${liIdx + 1}`;
        const itemCode = toEnDigits(safeTrim(l.ItemCode ?? l.Field_005));
        if (!isValidSayanItemCode(itemCode)) continue;

        const existingIt = existingItemsByCode.get(itemCode);
        const rawItName = safeTrim(l.ItemName);
        const itemName = isValidSayanItemName(rawItName, itemCode)
          ? rawItName
          : existingIt?.name || fallbackNameMap[itemCode]?.name || itemCode;
        const itemId = existingIt?.id || `itm_sayan_${itemCode}`;

        const lineUnitCode = toEnDigits(safeTrim(l.UnitCode ?? l.Field_036));
        const itemUnitCode = toEnDigits(safeTrim(l.ItemUnitCode));
        const unitName =
          safeTrim(l.UnitName) ||
          unitNameByCode.get(lineUnitCode) ||
          unitNameByCode.get(itemUnitCode) ||
          existingIt?.unit ||
          inferItemUnit(itemCode, itemCode.slice(0, 4), '', itemName);
        const unitFactor = safeNum(l.UnitFactor, 0) > 0 ? safeNum(l.UnitFactor, 1) : 1;

        const qty = round3(l.Quantity ?? l.Field_006);
        const rawField007 = safeNum(l.Field007Val ?? l.Field_007, 0);
        const rawField009 = safeNum(l.UnitPrice ?? l.Field_009, 0);
        const explicitTotal = safeNum(l.LineTotal, 0);
        let unitPrice = 0;
        let lineTotal = 0;
        if (rawField007 > 0 && qty > 0) {
          if (rawField009 > 10 && Math.abs(rawField009 * qty - rawField007) / rawField007 < 0.05) {
            unitPrice = Math.round(rawField009);
            lineTotal = Math.round(rawField007);
          } else {
            lineTotal = Math.round(rawField007);
            unitPrice = Math.round(rawField007 / qty);
          }
        } else if (rawField009 > 10) {
          unitPrice = Math.round(rawField009);
          lineTotal = explicitTotal > 0 ? Math.round(explicitTotal) : Math.round(qty * unitPrice);
        } else if (explicitTotal > 0 && qty > 0) {
          lineTotal = Math.round(explicitTotal);
          unitPrice = Math.round(explicitTotal / qty);
        }

        const pMap = lineParamsByLineId.get(lineId) || {};
        let hambaft = '';
        let cartonCount = 0;
        let grossWeight = 0;
        let grade = 'A';

        for (const [pId, pVal] of Object.entries(pMap)) {
          if (!hambaft && hambaftParamIds.has(pId) && !/^0+$/.test(pVal)) {
            hambaft = pVal;
          } else if (!cartonCount && cartonParamIds.has(pId)) {
            cartonCount = Math.max(0, parseInt(toEnDigits(pVal), 10) || 0);
          } else if (!grossWeight && grossParamIds.has(pId)) {
            grossWeight = Math.max(0, parseFloat(toEnDigits(pVal)) || 0);
          } else if (gradeParamIds.has(pId)) {
            grade = parseSayanGrade(pVal);
          }
        }

        const rawBarcode = safeTrim(l.Barcode ?? l.Field_028 ?? l.Field_011);
        const refCode = rawBarcode && rawBarcode !== '0' && !isGuidLike(rawBarcode) ? rawBarcode : '';
        // Only record hambaft when Sayan actually has an explicit non-barcode hambaft parameter
        const isHambaftSameAsBarcode =
          Boolean(hambaft && refCode && hambaft.toUpperCase() === refCode.toUpperCase()) ||
          /^[A-Z]{1,4}\d?-[A-Z0-9]{1,4}-\d{3,}-\d+-\d+(?:\.\d+)?$/i.test(hambaft);
        const effectiveHambaft = !isHambaftSameAsBarcode ? hambaft : '';
        const effectiveGross = grossWeight > 0 ? round3(grossWeight) : qty;

        sumCartons += cartonCount;
        sumGross = round3(sumGross + effectiveGross);
        sumNet = round3(sumNet + qty);
        sumCost += lineTotal;

        docItems.push({
          id: `whdi_sayan_${lineId}`,
          itemId,
          itemCode,
          itemName,
          grade,
          unit: unitName,
          unitFactor,
          cartonsCount: cartonCount,
          grossWeightKg: effectiveGross,
          netWeightKg: qty,
          unitCostRials: Math.round(unitPrice),
          totalCostRials: lineTotal,
          referenceCode: refCode || undefined,
          barcode: refCode || undefined,
          hambaft: effectiveHambaft || undefined,
          notes: safeTrim(l.DetailNote ?? l.Field_031) || undefined
        });
      }

      const docId = `whd_sayan_${fyCode}_${headerId > 0 ? headerId : archCode}`;
      const personCode = toEnDigits(safeTrim(h.PersonCode ?? h.Field_010));
      const partyName = safeTrim(h.PartyName) || (personCode ? `طرف‌حساب ${personCode}` : '');
      const refText = safeTrim(h.HeaderDesc ?? h.ReferenceText ?? h.Field_029);
      const baseNote = safeTrim(h.Notes ?? h.Field_017);
      const notesCombined = [baseNote, refText].filter(Boolean).join(' — ');
      const headerTotal = safeNum(h.TotalAmount ?? h.Field_037, 0);
      const docStatus =
        opCode === '82' || opCode === '19' || opCode === '20'
          ? 'PENDING_RECEIPT'
          : 'COMPLETED';
      const approvalStatus = opMeta.direction === 0 ? 'موقت / منتظر اقدام' : 'تایید و ثبت نهایی';
      const sendStatus = opCode === '22' || opCode === '23' ? 'آماده / ارسال به فروش' : opMeta.direction === 0 ? 'ثبت اولیه' : 'ارسال‌شده به موجودی';

      convertedDocsById.set(docId, {
        id: docId,
        docNo,
        archiveCode: archCode || docNo,
        docType: opMeta.docType,
        dateJalali: dateJalali || `${effectiveShamsiYear}/01/01`,
        timeExact: timeExact || '00:00:00',
        sourceWarehouseId: resolvedSourceWhId,
        sourceWarehouseName: resolvedSourceWhName,
        targetWarehouseId: resolvedTargetWhId,
        targetWarehouseName: resolvedTargetWhName,
        partyName: partyName || undefined,
        partyCode: personCode || undefined,
        cartonIds: [],
        docItems,
        cartonsCount: sumCartons,
        totalGrossWeightKg: sumGross > 0 ? sumGross : sumNet,
        totalNetWeightKg: sumNet,
        unitCostRials: sumNet > 0 ? Math.round((sumCost || headerTotal) / sumNet) : 0,
        totalCostRials: sumCost > 0 ? Math.round(sumCost) : Math.round(headerTotal),
        status: docStatus,
        createdBy: 'SAYAN_MIRROR',
        notes: notesCombined || opMeta.opTitle,
        sayanOrigin: true,
        sayanHeaderId: headerId,
        sayanFiscalYear: fyCode,
        fiscalYearShamsi: effectiveShamsiYear,
        sayanSubSystem: 1,
        sayanOpCode: opMeta.opCode,
        sayanOpTitle: opMeta.opTitle,
        sayanDirection: opMeta.direction,
        periodType: opMeta.periodType,
        approvalStatus,
        sendStatus,
        subCode: subCode || undefined,
        referenceText: refText || undefined
      });
    }

    docsConvertedCount = convertedDocsById.size;

    // ZERO-DATA-LOSS MERGE: Always merge active-FY converted docs into keptDocs (which already purged wrong-FY 1404 docs and kept 100% of manual Delkam + active-FY Sayan docs!)
    if (convertedDocsById.size > 0) {
      const byId = new Map(keptDocs.map((d) => [d.id, d]));
      for (const [docId, docObj] of convertedDocsById.entries()) {
        byId.set(docId, docObj);
      }
      erpState.warehouseDocuments = Array.from(byId.values()).sort((a, b) => {
        const da = String(b.dateJalali || '').localeCompare(String(a.dateJalali || ''));
        if (da !== 0) return da;
        const ta = String(b.timeExact || '').localeCompare(String(a.timeExact || ''));
        if (ta !== 0) return ta;
        return Number(b.sayanHeaderId || 0) - Number(a.sayanHeaderId || 0);
      });
    } else {
      erpState.warehouseDocuments = keptDocs;
    }
  }

  // 8. Prune polluted STR_TBL_008 warehouseGroups, GUID rows & unused template seed data
  sanitizeErpStateCollections(erpState, {
    hasRealSayanWarehouses: whByCode.size > 0,
    hasRealSayanItems: itemAggByCode.size > 0,
    pruneTemplateSeeds: true
  });

  erpState.cutoverConfig = erpState.cutoverConfig || {};
  erpState.cutoverConfig.lastSayanWarehouseStockSyncAt = new Date().toISOString();
  erpState.cutoverConfig.lastSayanWarehouseStockFy = fyCode;
  erpState.cutoverConfig.lastSayanWarehouseStockFyShamsi = effectiveShamsiYear;
  erpState.cutoverConfig.lastSayanWarehouseStockCount = itemAggByCode.size;

  const totalNetStock = round3(Array.from(itemAggByCode.values()).reduce((s, it) => s + it.stockQty, 0));
  const positiveCount = Array.from(itemAggByCode.values()).filter((it) => it.stockQty > 0.0001).length;
  const negativeCount = Array.from(itemAggByCode.values()).filter((it) => it.stockQty < -0.0001).length;

  return {
    fiscalYear: fyCode,
    fiscalYearShamsi: effectiveShamsiYear,
    incremental: Boolean(incremental),
    warehousesSynced: whByCode.size,
    commodityGroupsSynced: commGroupById.size,
    itemsSynced: itemAggByCode.size,
    itemsAdded: addedItems,
    itemsUpdated: updatedItems,
    barcodesMapped: latestBarcodeByItemCode.size,
    docsConverted: docsConvertedCount,
    docsTotalInActiveFy: (erpState.warehouseDocuments || []).filter(
      (d) => d && (String(d.id || '').startsWith('whd_sayan_') || d.createdBy === 'SAYAN_MIRROR')
    ).length,
    docsPurgedNonActiveFy,
    skippedWrongYearDocs,
    maxHeaderId: maxHeaderIdSeen,
    positiveItemsCount: positiveCount,
    negativeItemsCount: negativeCount,
    totalNetStock
  };
};

/**
 * Live Paginated SQL Importer:
 * Fetches ALL active warehouses (STR_TBL_001), ALL multi-level commodity groups (GNR_TBL_003 + GNR_TBL_002 + IND_TBL_002),
 * EXACT active fiscal year item stock & turnover, AND ALL active-FY warehouse archive documents (STR_TBL_010 + STR_TBL_011 + STR_TBL_006 + STR_TBL_008 + STR_TBL_009 + GNR_TBL_001).
 * Strictly enforces current active FY (1405 ONLY — never pulls 1404 documents!).
 */
export const importSayanReportsWarehousesAndStockIntoErp = async ({
  db: dbArg = null,
  erpState,
  fiscalYear = null,
  includePartsWarehouses = true,
  includeBarcodes = true,
  includeDocuments = true,
  incremental = false,
  sinceHeaderId = 0,
  warehouseCodesFilter = null,
  skipGroupsMetadata = false,
  onProgress = null
}) => {
  const reportProgress = (msg) => {
    try {
      if (typeof onProgress === 'function' && msg) onProgress(msg);
    } catch {
      // ignore progress callback errors
    }
  };
  const db = dbArg || getDb();
  const fyCode = resolveActiveFiscalYearCode(db, fiscalYear);
  const activeShamsiYear = getShamsiYearForFyCode(fyCode);
  const todayGreg = getTodayTehranGregorian();
  const safeDateToSql = `${todayGreg}T23:59:59.000`;

  const safeSinceId =
    incremental && Number.isFinite(Number(sinceHeaderId)) && Number(sinceHeaderId) > 30
      ? Math.floor(Number(sinceHeaderId)) - 30
      : 0;

  if (incremental && includeDocuments && safeSinceId > 0) {
    // Fast incremental check first: see if any new SubSystem=1 warehouse headers exist
    const probeSql = `
      SELECT TOP 1 CAST(Field_001 AS BIGINT) AS MaxId
      FROM STR_TBL_010 WITH (NOLOCK)
      WHERE Field_004 = ${fyCode}
        AND Field_018 = 1
        AND CAST(Field_001 AS BIGINT) > ${Number(sinceHeaderId)}
    `;
    const probeRows = await querySayanSafe(db, probeSql, 20000, 2).catch(() => null);
    if (Array.isArray(probeRows) && probeRows.length === 0) {
      return {
        fiscalYear: fyCode,
        fiscalYearShamsi: activeShamsiYear,
        incremental: true,
        noChanges: true,
        warehousesSynced: 0,
        commodityGroupsSynced: 0,
        itemsSynced: 0,
        docsConverted: 0,
        maxHeaderId: Number(sinceHeaderId)
      };
    }
  }

  // 1. All warehouses from STR_TBL_001 (never drop real warehouses due to Field_006 flag differences)
  const warehousesSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS WarehouseCode,
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS WarehouseName,
      ISNULL(TRY_CAST(Field_006 AS INT), 1) AS IsActive
    FROM STR_TBL_001 WITH (NOLOCK)
    ORDER BY TRY_CAST(Field_003 AS INT), Field_003
  `;

  // 2. Multi-level Commodity Groups & Units from GNR_TBL_003 + GNR_TBL_002 + IND_TBL_002
  const gnr03GroupsSql = `
    SELECT
      RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64)))) AS GroupCode,
      RTRIM(LTRIM(CAST(g.Field_008 AS NVARCHAR(250)))) AS GroupName,
      RTRIM(LTRIM(CAST(g.Field_007 AS NVARCHAR(32)))) AS UnitCode
    FROM GNR_TBL_003 g WITH (NOLOCK)
    WHERE LEN(RTRIM(LTRIM(CAST(g.Field_003 AS NVARCHAR(64))))) IN (2, 3, 4, 6)
  `;

  const gnr02UnitsSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS UnitCode,
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(64)))) AS UnitName
    FROM GNR_TBL_002 WITH (NOLOCK)
  `;

  // 3. Exact Sayan Reports active goods turnover SQL per (WarehouseCode, ItemCode) in STRICT active FY
  const safeWarehouseCodes = Array.isArray(warehouseCodesFilter)
    ? Array.from(
        new Set(
          warehouseCodesFilter
            .map((c) => toEnDigits(String(c || '')).trim())
            .filter((c) => /^[A-Za-z0-9_-]{1,32}$/.test(c))
        )
      )
    : [];
  const warehouseFilterHeaderSql =
    safeWarehouseCodes.length > 0
      ? `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) IN (${safeWarehouseCodes.map((c) => `'${c}'`).join(', ')})`
      : '';

  const excludePartsHeaderSql = includePartsWarehouses
    ? warehouseFilterHeaderSql
    : `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) NOT IN ('14', '18') ${warehouseFilterHeaderSql}`;

  const excludePartsLineSql = includePartsWarehouses
    ? warehouseFilterHeaderSql
    : `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) NOT IN ('14', '18') AND RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) NOT LIKE '03%' ${warehouseFilterHeaderSql}`;

  const qtyExpr = `ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0)`;
  const opFlagsCte = buildSayanOpFlagsCte(fyCode);
  const isOpeningFlag = `ISNULL(op.IsOpening, 0) = 1`;
  const isClosingFlag = `ISNULL(op.IsClosing, 0) = 1`;
  const effectiveDirFlag = `ISNULL(op.EffectiveDir, 0)`;
  const inDateRangeSql = `t10.Field_008 <= '${safeDateToSql}'`;

  const buildTurnoverSqlForWhere = (extraWhereSql) => `
    WITH ${opFlagsCte},
    TurnoverBase AS (
      SELECT
        RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
        SUM(CASE
          WHEN ${inDateRangeSql} AND ${isOpeningFlag} THEN ${qtyExpr}
          ELSE 0
        END) AS OpeningQty,
        SUM(CASE
          WHEN ${inDateRangeSql}
               AND NOT (${isOpeningFlag})
               AND NOT (${isClosingFlag})
               AND ${effectiveDirFlag} = 1
          THEN ${qtyExpr}
          ELSE 0
        END) AS InflowQty,
        SUM(CASE
          WHEN ${inDateRangeSql}
               AND NOT (${isOpeningFlag})
               AND NOT (${isClosingFlag})
               AND ${effectiveDirFlag} = -1
          THEN ${qtyExpr}
          ELSE 0
        END) AS OutflowQty,
        SUM(CASE
          WHEN ${isClosingFlag} THEN ${qtyExpr}
          ELSE 0
        END) AS ClosingQty,
        COUNT(DISTINCT CASE
          WHEN ${isClosingFlag} THEN t10.Field_005
          ELSE NULL
        END) AS ClosingDocsCount,
        SUM(CASE
          WHEN ${inDateRangeSql} THEN ${effectiveDirFlag} * ${qtyExpr}
          ELSE 0
        END) AS StockQty,
        CASE
          WHEN SUM(CASE
            WHEN ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0
                 AND ${qtyExpr} > 0
                 AND ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) = 0
                 AND (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) / ${qtyExpr}) >= 1000
                 AND (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) / ${qtyExpr}) < 50000000
            THEN ${qtyExpr}
            ELSE 0
          END) > 0
          THEN SUM(CASE
            WHEN ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0
                 AND ${qtyExpr} > 0
                 AND ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) = 0
                 AND (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) / ${qtyExpr}) >= 1000
                 AND (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) / ${qtyExpr}) < 50000000
            THEN ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0)
            ELSE 0
          END) / SUM(CASE
            WHEN ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) > 0
                 AND ${qtyExpr} > 0
                 AND ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) = 0
                 AND (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) / ${qtyExpr}) >= 1000
                 AND (ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) / ${qtyExpr}) < 50000000
            THEN ${qtyExpr}
            ELSE 0
          END)
          ELSE 0
        END AS LastUnitPrice,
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
        AND (${inDateRangeSql} OR ${isClosingFlag})
        ${extraWhereSql}
      GROUP BY
        RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))),
        RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
      HAVING
        ABS(SUM(CASE WHEN ${inDateRangeSql} AND ${isOpeningFlag} THEN ${qtyExpr} ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE WHEN ${inDateRangeSql} AND NOT (${isOpeningFlag}) AND NOT (${isClosingFlag}) AND ${effectiveDirFlag} = 1 THEN ${qtyExpr} ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE WHEN ${inDateRangeSql} AND NOT (${isOpeningFlag}) AND NOT (${isClosingFlag}) AND ${effectiveDirFlag} = -1 THEN ${qtyExpr} ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE WHEN ${isClosingFlag} THEN ${qtyExpr} ELSE 0 END)) > 0.0001
        OR ABS(SUM(CASE WHEN ${inDateRangeSql} THEN ${effectiveDirFlag} * ${qtyExpr} ELSE 0 END)) > 0.0001
    )
    SELECT
      tb.WarehouseCode,
      COALESCE(NULLIF(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), ''), N'انبار ' + tb.WarehouseCode) AS WarehouseName,
      tb.ItemCode,
      COALESCE(
        NULLIF(RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))), ''),
        NULLIF(RTRIM(LTRIM(CAST(t22.Field_004 AS NVARCHAR(250)))), ''),
        tb.ItemCode
      ) AS ItemName,
      RTRIM(LTRIM(CAST(grp2.Field_008 AS NVARCHAR(200)))) AS MajorGroupTitleSql,
      RTRIM(LTRIM(CAST(grp4.Field_008 AS NVARCHAR(200)))) AS SubGroupTitleSql,
      RTRIM(LTRIM(CAST(g03.Field_007 AS NVARCHAR(32)))) AS UnitCode,
      tb.OpeningQty,
      tb.InflowQty,
      tb.OutflowQty,
      tb.ClosingQty,
      tb.ClosingDocsCount,
      tb.StockQty,
      tb.LastUnitPrice,
      tb.DocsCount,
      tb.LastMoveDate
    FROM TurnoverBase tb
    LEFT JOIN STR_TBL_001 w WITH (NOLOCK) ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = tb.WarehouseCode
    LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = tb.ItemCode
    LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = tb.ItemCode
    LEFT JOIN GNR_TBL_003 grp2 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(grp2.Field_003 AS NVARCHAR(64)))) = LEFT(tb.ItemCode, 2)
    LEFT JOIN GNR_TBL_003 grp4 WITH (NOLOCK) ON RTRIM(LTRIM(CAST(grp4.Field_003 AS NVARCHAR(64)))) = LEFT(tb.ItemCode, 4)
    ORDER BY tb.WarehouseCode ASC, tb.StockQty DESC, tb.ItemCode ASC
  `;

  const fallbackNamesSql = `
    SELECT
      RTRIM(LTRIM(CAST(t21.Field_004 AS NVARCHAR(64)))) AS ItemCode,
      RTRIM(LTRIM(CAST(t02.Field_003 AS NVARCHAR(200)))) AS ItemName,
      RTRIM(LTRIM(CAST(COALESCE(t02_parent.Field_003, t02.Field_003) AS NVARCHAR(200)))) AS GroupName
    FROM IND_TBL_021 t21 WITH (NOLOCK)
    INNER JOIN IND_TBL_002 t02 WITH (NOLOCK) ON RTRIM(LTRIM(t21.Field_003)) = RTRIM(LTRIM(t02.Field_008))
    LEFT JOIN IND_TBL_002 t02_parent WITH (NOLOCK) ON RTRIM(LTRIM(t02.Field_009)) = RTRIM(LTRIM(t02_parent.Field_008))
  `;

  const ind02GroupsSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_008 AS NVARCHAR(64)))) AS GroupCode,
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(200)))) AS GroupName
    FROM IND_TBL_002 WITH (NOLOCK)
    WHERE Field_008 IS NOT NULL
  `;

  const barcodesSql = `
    SELECT
      RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
      MAX(
        COALESCE(
          NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), ''),
          NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '')
        )
      ) AS Barcode
    FROM STR_TBL_011 t11 WITH (NOLOCK)
    WHERE t11.Field_003 = ${fyCode}
      AND t11.Field_012 = 1
      AND (
        NULLIF(RTRIM(LTRIM(CAST(t11.Field_028 AS NVARCHAR(100)))), '') IS NOT NULL
        OR NULLIF(RTRIM(LTRIM(CAST(t11.Field_011 AS NVARCHAR(100)))), '') IS NOT NULL
      )
    GROUP BY RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
  `;

  const opSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(32)))) AS OpCode,
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS OpTitle,
      ISNULL(TRY_CAST(Field_010 AS INT), 0) AS Direction
    FROM STR_TBL_006 WITH (NOLOCK)
  `;

  const paramDefSql = `
    SELECT
      RTRIM(LTRIM(CAST(Field_001 AS NVARCHAR(32)))) AS ParamId,
      RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(200)))) AS ParamTitle
    FROM STR_TBL_008 WITH (NOLOCK)
  `;

  // Execute metadata & turnover queries in paced pairs (max 2 concurrent) so Sayan Gateway NEVER hits 429 or timeouts!
  reportProgress('در حال خواندن ساختار انبارها و واحدهای سنجش از سایان...');
  const [warehouseRows, gnr02UnitRows] = await Promise.all([
    querySayanSafe(db, warehousesSql, 35000).catch(() => []),
    querySayanSafe(db, gnr02UnitsSql, 30000).catch(() => [])
  ]);

  const [gnr03GroupRows, ind02GroupRows] = await Promise.all([
    incremental || skipGroupsMetadata ? Promise.resolve([]) : querySayanSafe(db, gnr03GroupsSql, 35000).catch(() => []),
    incremental || skipGroupsMetadata ? Promise.resolve([]) : querySayanSafe(db, ind02GroupsSql, 30000).catch(() => [])
  ]);

  // Split heavy TurnoverBase query per warehouse so SQL Server never exceeds the gateway timeout on 5,000+ docs!
  const discoveredWhCodes = Array.from(
    new Set(
      (warehouseRows || [])
        .map((r) => toEnDigits(String(r.WarehouseCode || '')).trim())
        .filter((c) => /^[A-Za-z0-9_-]{1,32}$/.test(c))
    )
  ).filter((c) => includePartsWarehouses || (c !== '14' && c !== '18'));
  const turnoverWhCodes = safeWarehouseCodes.length > 0 ? safeWarehouseCodes : discoveredWhCodes;

  const turnoverRows = [];
  if (turnoverWhCodes.length > 1) {
    for (let wi = 0; wi < turnoverWhCodes.length; wi++) {
      const whCode = turnoverWhCodes[wi];
      reportProgress(`در حال محاسبه گردش و موجودی انبار کد ${whCode} (${wi + 1} از ${turnoverWhCodes.length})...`);
      const singleWhWhere = includePartsWarehouses
        ? `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) = '${whCode}'`
        : `AND RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) = '${whCode}' AND RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) NOT LIKE '03%'`;
      const whTurnoverRows = await querySayanSafe(db, buildTurnoverSqlForWhere(singleWhWhere), 120000, 3);
      if (Array.isArray(whTurnoverRows) && whTurnoverRows.length > 0) {
        turnoverRows.push(...whTurnoverRows);
      }
      await yieldEventLoop();
      await sleepMs(80);
    }
  } else {
    reportProgress('در حال محاسبه گردش و موجودی کالاهای انبار در سایان...');
    const singleRows = await querySayanSafe(db, buildTurnoverSqlForWhere(excludePartsLineSql), 120000, 3);
    if (Array.isArray(singleRows)) turnoverRows.push(...singleRows);
  }

  const [fallbackRows, barcodeRows] = await Promise.all([
    incremental || skipGroupsMetadata ? Promise.resolve([]) : querySayanSafe(db, fallbackNamesSql, 35000).catch(() => []),
    includeBarcodes ? querySayanSafe(db, barcodesSql, 60000).catch(() => []) : Promise.resolve([])
  ]);

  const [opRows, paramDefRows] = await Promise.all([
    includeDocuments ? querySayanSafe(db, opSql, 30000).catch(() => []) : Promise.resolve([]),
    includeDocuments && !incremental ? querySayanSafe(db, paramDefSql, 30000).catch(() => []) : Promise.resolve([])
  ]);

  const fallbackNameMap = {};
  for (const r of fallbackRows || []) {
    const c = toEnDigits(String(r.ItemCode || '')).trim();
    if (c && !fallbackNameMap[c]) {
      fallbackNameMap[c] = { name: r.ItemName, group: r.GroupName };
    }
  }

  // 4. Paginated fetch of ALL Warehouse Archive Headers & Lines (SubSystem = 1, active FY ONLY)
  const allHeaders = [];
  const allLines = [];
  const allParamVals = [];

  if (includeDocuments) {
    const PAGE_SIZE_HEADERS = 1200;
    const MAX_HEADER_PAGES = 100;
    let cursorHeaderId = safeSinceId;

    for (let page = 0; page < MAX_HEADER_PAGES; page++) {
      reportProgress(`در حال استخراج سرفصل اسناد انبار از سایان (${allHeaders.length.toLocaleString('fa-IR')} سند)...`);
      const headerSql = `
        SELECT TOP ${PAGE_SIZE_HEADERS}
          CAST(t10.Field_001 AS BIGINT) AS HeaderId,
          t10.Field_004 AS FyCode,
          RTRIM(LTRIM(CAST(t10.Field_005 AS NVARCHAR(32)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(t10.Field_006 AS NVARCHAR(32)))) AS DocNo,
          RTRIM(LTRIM(CAST(t10.Field_007 AS NVARCHAR(64)))) AS SubCode,
          t10.Field_008 AS DocDate,
          RTRIM(LTRIM(CAST(t10.Field_009 AS NVARCHAR(16)))) AS OpCode,
          RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64)))) AS PersonCode,
          COALESCE(
            NULLIF(RTRIM(LTRIM(COALESCE(g01.Field_006, '') + ' ' + COALESCE(g01.Field_007, ''))), ''),
            NULLIF(RTRIM(LTRIM(ISNULL(g01.Field_008, ''))), ''),
            ''
          ) AS PartyName,
          RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32)))) AS WarehouseCode,
          COALESCE(NULLIF(RTRIM(LTRIM(CAST(w.Field_004 AS NVARCHAR(200)))), ''), N'انبار ' + RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))) AS WarehouseName,
          RTRIM(LTRIM(CAST(t10.Field_017 AS NVARCHAR(500)))) AS Notes,
          t10.Field_018 AS SubSystem,
          RTRIM(LTRIM(CAST(t10.Field_029 AS NVARCHAR(500)))) AS HeaderDesc,
          ISNULL(TRY_CAST(t10.Field_037 AS FLOAT), 0) AS TotalAmount
        FROM STR_TBL_010 t10 WITH (NOLOCK)
        LEFT JOIN STR_TBL_001 w WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(w.Field_003 AS NVARCHAR(32)))) = RTRIM(LTRIM(CAST(t10.Field_011 AS NVARCHAR(32))))
        LEFT JOIN GNR_TBL_001 g01 WITH (NOLOCK)
          ON RTRIM(LTRIM(CAST(g01.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t10.Field_010 AS NVARCHAR(64))))
        WHERE t10.Field_004 = ${fyCode}
          AND t10.Field_018 = 1
          AND CAST(t10.Field_001 AS BIGINT) > ${cursorHeaderId}
          ${excludePartsHeaderSql}
        ORDER BY CAST(t10.Field_001 AS BIGINT) ASC
      `;
      const batch = await querySayanSafe(db, headerSql, 90000, 3);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allHeaders.push(...batch);
      const lastId = safeNum(batch[batch.length - 1]?.HeaderId, cursorHeaderId);
      if (lastId <= cursorHeaderId || batch.length < PAGE_SIZE_HEADERS) break;
      cursorHeaderId = lastId;
      await yieldEventLoop();
      await sleepMs(100);
    }

    if (allHeaders.length > 0) {
      const minHeaderIdInBatch = safeNum(allHeaders[0].HeaderId, 0);
      const maxHeaderIdInBatch = safeNum(allHeaders[allHeaders.length - 1].HeaderId, 0);
      const PAGE_SIZE_LINES = 1500;
      const MAX_LINE_PAGES = 240;
      let cursorLineId = 0;

      for (let page = 0; page < MAX_LINE_PAGES; page++) {
        reportProgress(
          `در حال استخراج ردیف‌های اسناد و بارکدها از سایان (${allLines.length.toLocaleString('fa-IR')} ردیف از ${allHeaders.length.toLocaleString('fa-IR')} سند)...`
        );
        const lineSql = `
          SELECT TOP ${PAGE_SIZE_LINES}
            CAST(t11.Field_001 AS BIGINT) AS LineId,
            t11.Field_003 AS FyCode,
            RTRIM(LTRIM(CAST(t11.Field_004 AS NVARCHAR(32)))) AS ArchiveCode,
            t11.Field_012 AS SubSystem,
            RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64)))) AS ItemCode,
            COALESCE(
              NULLIF(RTRIM(LTRIM(CAST(g03.Field_008 AS NVARCHAR(250)))), ''),
              NULLIF(RTRIM(LTRIM(CAST(t22.Field_004 AS NVARCHAR(250)))), ''),
              RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
            ) AS ItemName,
            RTRIM(LTRIM(CAST(t11.Field_036 AS NVARCHAR(32)))) AS UnitCode,
            RTRIM(LTRIM(CAST(g03.Field_007 AS NVARCHAR(32)))) AS ItemUnitCode,
            ISNULL(TRY_CAST(t11.Field_006 AS FLOAT), 0) AS Quantity,
            ISNULL(TRY_CAST(t11.Field_007 AS FLOAT), 0) AS Field007Val,
            ISNULL(TRY_CAST(t11.Field_009 AS FLOAT), 0) AS UnitPrice,
            CAST(0 AS FLOAT) AS LineTotal,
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
            AND t11.Field_012 = t10.Field_018
          LEFT JOIN GNR_TBL_003 g03 WITH (NOLOCK)
            ON RTRIM(LTRIM(CAST(g03.Field_003 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
          LEFT JOIN IND_TBL_022 t22 WITH (NOLOCK)
            ON RTRIM(LTRIM(CAST(t22.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(t11.Field_005 AS NVARCHAR(64))))
          WHERE t11.Field_003 = ${fyCode}
            AND t10.Field_004 = ${fyCode}
            AND t10.Field_018 = 1
            AND t11.Field_012 = 1
            AND CAST(t10.Field_001 AS BIGINT) >= ${minHeaderIdInBatch}
            AND CAST(t10.Field_001 AS BIGINT) <= ${maxHeaderIdInBatch}
            AND CAST(t11.Field_001 AS BIGINT) > ${cursorLineId}
            ${excludePartsLineSql}
          ORDER BY CAST(t11.Field_001 AS BIGINT) ASC
        `;
        const batch = await querySayanSafe(db, lineSql, 90000, 3);
        if (!Array.isArray(batch) || batch.length === 0) break;
        allLines.push(...batch);
        const lastLineId = safeNum(batch[batch.length - 1]?.LineId, cursorLineId);
        if (lastLineId <= cursorLineId || batch.length < PAGE_SIZE_LINES) break;
        cursorLineId = lastLineId;
        await yieldEventLoop();
        await sleepMs(100);
      }

      // Fetch hambaft/grade/carton STR_TBL_009 line params paginated on unique PK Field_001 (never drops sibling params!)
      if (allLines.length > 0) {
        const minLineId = safeNum(allLines[0].LineId, 0);
        const maxLineId = safeNum(allLines[allLines.length - 1].LineId, 0);
        const PAGE_SIZE_PARAMS = 3500;
        let cursorParamRowId = 0;
        for (let page = 0; page < 140; page++) {
          reportProgress(`در حال دریافت پارامترهای همبافت، درجه و کارتن از سایان (${allParamVals.length.toLocaleString('fa-IR')} ردیف)...`);
          const pSql = `
            SELECT TOP ${PAGE_SIZE_PARAMS}
              CAST(Field_001 AS BIGINT) AS ParamRowId,
              CAST(Field_005 AS BIGINT) AS LineId,
              RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS ParamId,
              RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(200)))) AS ParamVal
            FROM STR_TBL_009 WITH (NOLOCK)
            WHERE Field_003 = ${fyCode}
              AND Field_008 = 1
              AND CAST(Field_005 AS BIGINT) >= ${minLineId}
              AND CAST(Field_005 AS BIGINT) <= ${maxLineId}
              AND CAST(Field_001 AS BIGINT) > ${cursorParamRowId}
            ORDER BY CAST(Field_001 AS BIGINT) ASC
          `;
          const pBatch = await querySayanSafe(db, pSql, 60000, 3).catch(() => []);
          if (!Array.isArray(pBatch) || pBatch.length === 0) break;
          allParamVals.push(...pBatch);
          const lastPRowId = safeNum(pBatch[pBatch.length - 1]?.ParamRowId, cursorParamRowId);
          if (lastPRowId <= cursorParamRowId || pBatch.length < PAGE_SIZE_PARAMS) break;
          cursorParamRowId = lastPRowId;
          await yieldEventLoop();
          await sleepMs(80);
        }
      }
    }
  }
  reportProgress(`در حال پردازش ${allHeaders.length.toLocaleString('fa-IR')} سند انبار و ذخیره در دیتابیس مرکزی PostgreSQL...`);

  return applySayanReportsRowsToErpState({
    erpState,
    warehouseRows: Array.isArray(warehouseRows) ? warehouseRows : [],
    turnoverRows: Array.isArray(turnoverRows) ? turnoverRows : [],
    barcodeRows: Array.isArray(barcodeRows) ? barcodeRows : [],
    gnr03GroupRows: Array.isArray(gnr03GroupRows) ? gnr03GroupRows : [],
    gnr02UnitRows: Array.isArray(gnr02UnitRows) ? gnr02UnitRows : [],
    ind02GroupRows: Array.isArray(ind02GroupRows) ? ind02GroupRows : [],
    headerRows: allHeaders,
    lineRows: allLines,
    opRows: Array.isArray(opRows) ? opRows : [],
    paramDefRows: Array.isArray(paramDefRows) ? paramDefRows : [],
    paramValRows: allParamVals,
    fallbackNameMap,
    fyCode,
    activeShamsiYear,
    incremental,
    includeDocuments
  });
};

// =========================================================================
// LIVE CONTINUOUS WAREHOUSE AUTO-SYNC DAEMON (SINGLE-FLIGHT SAFE, STRICT ACTIVE FY)
// =========================================================================

let warehouseSyncInFlight = false;
let warehouseSyncStartedAtMs = 0;
let warehouseSyncPromise = null;
let warehouseLiveTimer = null;
let warehouseLiveHooks = null;
const WAREHOUSE_SYNC_LOCK_TIMEOUT_MS = 4 * 60 * 1000;

const warehouseLiveRuntimeStatus = {
  running: false,
  lastRunAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastResult: null
};

export const getSayanWarehouseLiveConfig = (dbArg = null) => {
  const db = dbArg || getDb();
  const saved = db?.settings?.sayanWarehouseLiveSync || {};
  const fyCode = resolveActiveFiscalYearCode(db, saved.fiscalYear);
  return {
    enabled: Boolean(saved.enabled),
    companyId: safeTrim(saved.companyId) || null,
    fiscalYear: fyCode,
    fiscalYearShamsi: getShamsiYearForFyCode(fyCode),
    intervalSeconds: Math.max(30, Math.min(3600, parseInt(String(saved.intervalSeconds || 120), 10) || 120)),
    lastHeaderId: Math.max(0, safeNum(saved.lastHeaderId, 0)),
    lastSyncAt: saved.lastSyncAt || null,
    warehousesSynced: safeNum(saved.warehousesSynced, 0),
    commodityGroupsSynced: safeNum(saved.commodityGroupsSynced, 0),
    itemsSynced: safeNum(saved.itemsSynced, 0),
    docsConverted: safeNum(saved.docsConverted, 0)
  };
};

export const updateSayanWarehouseLiveConfig = (patch = {}, dbArg = null) => {
  const db = dbArg || getDb();
  db.settings = db.settings || {};
  const current = getSayanWarehouseLiveConfig(db);
  const nextFy =
    patch.fiscalYear !== undefined
      ? resolveActiveFiscalYearCode(db, patch.fiscalYear)
      : current.fiscalYear;

  const next = {
    ...current,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.companyId !== undefined ? { companyId: patch.companyId ? String(patch.companyId).trim() : null } : {}),
    fiscalYear: nextFy,
    fiscalYearShamsi: getShamsiYearForFyCode(nextFy),
    ...(patch.intervalSeconds !== undefined
      ? { intervalSeconds: Math.max(30, Math.min(3600, parseInt(String(patch.intervalSeconds), 10) || 120)) }
      : {}),
    ...(patch.lastHeaderId !== undefined ? { lastHeaderId: Math.max(0, safeNum(patch.lastHeaderId, 0)) } : {}),
    ...(patch.lastSyncAt !== undefined ? { lastSyncAt: patch.lastSyncAt } : {}),
    ...(patch.warehousesSynced !== undefined ? { warehousesSynced: safeNum(patch.warehousesSynced, 0) } : {}),
    ...(patch.commodityGroupsSynced !== undefined ? { commodityGroupsSynced: safeNum(patch.commodityGroupsSynced, 0) } : {}),
    ...(patch.itemsSynced !== undefined ? { itemsSynced: safeNum(patch.itemsSynced, 0) } : {}),
    ...(patch.docsConverted !== undefined ? { docsConverted: safeNum(patch.docsConverted, 0) } : {})
  };
  db.settings.sayanWarehouseLiveSync = next;
  saveDb(db);
  return next;
};

export const getSayanWarehouseLiveStatus = (dbArg = null) => {
  const config = getSayanWarehouseLiveConfig(dbArg);
  return {
    config,
    runtime: {
      ...warehouseLiveRuntimeStatus,
      running: warehouseSyncInFlight
    }
  };
};

export const runWarehouseSyncWithLock = async ({
  companyId = null,
  fiscalYear = null,
  incremental = false,
  includePartsWarehouses = true,
  enableLiveAfter = null,
  backgroundAutoTick = false,
  hooks = null
}) => {
  if (warehouseSyncInFlight) {
    if (warehouseSyncStartedAtMs > 0 && Date.now() - warehouseSyncStartedAtMs > WAREHOUSE_SYNC_LOCK_TIMEOUT_MS) {
      console.warn('[Sayan Warehouse Sync] Auto-releasing stale sync lock after timeout.');
      warehouseSyncInFlight = false;
      warehouseSyncPromise = null;
    } else {
      // Coalesce with in-flight sync instead of throwing 409: wait up to 6s in case it is nearly done
      if (warehouseSyncPromise) {
        const sentinel = Symbol('STILL_RUNNING');
        try {
          const raced = await Promise.race([
            warehouseSyncPromise,
            new Promise((resolve) => setTimeout(() => resolve(sentinel), 6000))
          ]);
          if (raced !== sentinel) {
            return raced;
          }
        } catch {
          // If the previous run failed, fall through only if lock was released
        }
      }
      if (warehouseSyncInFlight) {
        const elapsedSeconds = warehouseSyncStartedAtMs > 0 ? Math.max(1, Math.round((Date.now() - warehouseSyncStartedAtMs) / 1000)) : 1;
        return {
          alreadyRunning: true,
          elapsedSeconds,
          runningSince: warehouseSyncStartedAtMs ? new Date(warehouseSyncStartedAtMs).toISOString() : null
        };
      }
    }
  }
  const effectiveHooks = hooks || warehouseLiveHooks;
  if (!effectiveHooks || typeof effectiveHooks.loadCompanyState !== 'function' || typeof effectiveHooks.persistCompanyState !== 'function') {
    throw new Error('سرویس ذخیره‌سازی شرکت ERP هنوز مقداردهی نشده است.');
  }

  warehouseSyncInFlight = true;
  warehouseSyncStartedAtMs = Date.now();
  warehouseLiveRuntimeStatus.running = true;
  warehouseLiveRuntimeStatus.lastRunAt = new Date().toISOString();
  warehouseLiveRuntimeStatus.lastError = null;

  const execPromise = (async () => {
  try {
    const db = getDb();
    const liveCfg = getSayanWarehouseLiveConfig(db);
    const targetCompanyId = companyId || liveCfg.companyId || null;
    const effectiveFy = resolveActiveFiscalYearCode(db, fiscalYear || liveCfg.fiscalYear);

    const loadedStateObj = await effectiveHooks.loadCompanyState(db, targetCompanyId);
    const { erpState, companyId: resolvedCompanyId, companyName, settingsCompany, pgFailed } = loadedStateObj || {};
    if (pgFailed || !erpState) {
      console.warn('[Sayan Warehouse Sync] Skipping tick because authoritative PostgreSQL state is temporarily unavailable.');
      return {
        success: false,
        skippedPgBusy: true,
        noChanges: true,
        message: 'دیتابیس مرکزی موقتاً مشغول است؛ همگام‌سازی انبار در نوبت بعدی انجام می‌شود.'
      };
    }

    const existingWatermark = Math.max(
      safeNum(liveCfg.lastHeaderId, 0),
      safeNum(erpState?.cutoverConfig?.sayanWarehouseLiveSync?.lastHeaderId, 0)
    );

    // Self-healing guard: NEVER trigger full conversion on a transient PG fallback or stub state
    const existingActiveSayanDocs = (Array.isArray(erpState?.warehouseDocuments) ? erpState.warehouseDocuments : []).filter(
      (d) =>
        d &&
        (String(d.id || '').startsWith('whd_sayan_') || d.createdBy === 'SAYAN_MIRROR' || d.sayanOrigin === true) &&
        (!d.sayanFiscalYear || Number(d.sayanFiscalYear) === effectiveFy)
    ).length;

    const isVerifiedAuthoritativeState = !pgFailed && (safeNum(erpState?._revision, 0) > 0 || !erpState?._isTransientFallback);
    const allowSelfHeal = !backgroundAutoTick && isVerifiedAuthoritativeState;
    const needsSelfHealFullSync =
      allowSelfHeal &&
      Boolean(incremental) &&
      (existingActiveSayanDocs === 0 || (existingWatermark > 500 && existingActiveSayanDocs < 20));

    const effectiveIncremental = Boolean(incremental && existingWatermark > 0 && !needsSelfHealFullSync);
    const effectiveSinceHeaderId = effectiveIncremental ? existingWatermark : 0;

    if (needsSelfHealFullSync) {
      console.warn(
        `[Sayan Warehouse Sync] Self-healing triggered (existingDocs=${existingActiveSayanDocs}, watermark=${existingWatermark}) -> running FULL active-FY sync.`
      );
    }

    const syncRes = await importSayanReportsWarehousesAndStockIntoErp({
      db,
      erpState,
      fiscalYear: effectiveFy,
      includePartsWarehouses,
      includeBarcodes: !effectiveIncremental,
      includeDocuments: true,
      incremental: effectiveIncremental,
      sinceHeaderId: effectiveSinceHeaderId
    });

    let finalState = erpState;
    const shouldEnableLive = enableLiveAfter !== null ? Boolean(enableLiveAfter) : liveCfg.enabled;
    const nextWatermark = Math.max(existingWatermark, safeNum(syncRes.maxHeaderId, 0));

    erpState.cutoverConfig = erpState.cutoverConfig || {};
    erpState.cutoverConfig.sayanWarehouseLiveSync = {
      ...(erpState.cutoverConfig.sayanWarehouseLiveSync || {}),
      enabled: shouldEnableLive,
      companyId: resolvedCompanyId,
      fiscalYear: syncRes.fiscalYear,
      fiscalYearShamsi: syncRes.fiscalYearShamsi,
      intervalSeconds: liveCfg.intervalSeconds,
      lastHeaderId: nextWatermark,
      lastSyncAt: new Date().toISOString(),
      ...(syncRes.warehousesSynced ? { warehousesSynced: syncRes.warehousesSynced } : {}),
      ...(syncRes.commodityGroupsSynced ? { commodityGroupsSynced: syncRes.commodityGroupsSynced } : {}),
      ...(syncRes.itemsSynced ? { itemsSynced: syncRes.itemsSynced } : {}),
      ...(syncRes.docsTotalInActiveFy !== undefined ? { docsConverted: syncRes.docsTotalInActiveFy } : {})
    };

    if (!syncRes.noChanges || enableLiveAfter !== null) {
      finalState = await effectiveHooks.persistCompanyState({
        db,
        companyId: resolvedCompanyId,
        companyName,
        settingsCompany,
        erpState
      });
    }

    updateSayanWarehouseLiveConfig(
      {
        enabled: shouldEnableLive,
        companyId: resolvedCompanyId,
        fiscalYear: syncRes.fiscalYear,
        lastHeaderId: nextWatermark,
        lastSyncAt: new Date().toISOString(),
        ...(syncRes.warehousesSynced ? { warehousesSynced: syncRes.warehousesSynced } : {}),
        ...(syncRes.commodityGroupsSynced ? { commodityGroupsSynced: syncRes.commodityGroupsSynced } : {}),
        ...(syncRes.itemsSynced ? { itemsSynced: syncRes.itemsSynced } : {}),
        ...(syncRes.docsTotalInActiveFy !== undefined ? { docsConverted: syncRes.docsTotalInActiveFy } : {})
      },
      db
    );

    warehouseLiveRuntimeStatus.lastSuccessAt = new Date().toISOString();
    warehouseLiveRuntimeStatus.lastResult = syncRes;
    return {
      ...syncRes,
      selfHealedFullSync: needsSelfHealFullSync,
      companyId: resolvedCompanyId,
      companyName,
      liveSyncEnabled: shouldEnableLive,
      state: finalState
    };
  } catch (err) {
    warehouseLiveRuntimeStatus.lastError = err?.message || String(err);
    throw err;
  } finally {
    warehouseSyncInFlight = false;
    warehouseSyncStartedAtMs = 0;
    warehouseSyncPromise = null;
    warehouseLiveRuntimeStatus.running = false;
  }
  })();

  warehouseSyncPromise = execPromise;
  return await execPromise;
};

export const registerAndStartSayanWarehouseLiveLoop = (hooks) => {
  warehouseLiveHooks = hooks;
  if (warehouseLiveTimer) {
    clearInterval(warehouseLiveTimer);
    warehouseLiveTimer = null;
  }
  const bootStartedAt = Date.now();
  const BOOT_GRACE_MS = 150000; // Wait 150s after boot and stagger away from Accounting/Production syncs
  const HEAP_GUARD_BYTES = 1800 * 1024 * 1024;
  let lastTickMs = 0;
  warehouseLiveTimer = setInterval(async () => {
    try {
      const now = Date.now();
      if (now - bootStartedAt < BOOT_GRACE_MS) return;
      if (warehouseSyncInFlight) return;
      if (globalThis._sayanHeavySyncActive && globalThis._sayanHeavySyncActive !== 'warehouse') return;
      if (process.memoryUsage().heapUsed > HEAP_GUARD_BYTES) return;
      const db = getDb();
      const cfg = getSayanWarehouseLiveConfig(db);
      if (!cfg.enabled) return;
      const hasSayanApi = Boolean(db?.settings?.sayanApiUrl || process.env.SAYAN_API_URL);
      if (!hasSayanApi) return;
      if (lastTickMs > 0 && now - lastTickMs < cfg.intervalSeconds * 1000) return;
      lastTickMs = now;
      globalThis._sayanHeavySyncActive = 'warehouse';
      try {
        await runWarehouseSyncWithLock({
          companyId: cfg.companyId,
          fiscalYear: cfg.fiscalYear,
          incremental: true,
          includePartsWarehouses: true,
          backgroundAutoTick: true,
          hooks: warehouseLiveHooks
        });
      } finally {
        if (globalThis._sayanHeavySyncActive === 'warehouse') {
          globalThis._sayanHeavySyncActive = null;
        }
      }
    } catch (err) {
      warehouseLiveRuntimeStatus.lastError = err?.message || String(err);
    }
  }, 30000);
  if (typeof warehouseLiveTimer.unref === 'function') {
    warehouseLiveTimer.unref();
  }
};
