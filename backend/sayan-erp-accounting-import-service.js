import { getDb, saveDb } from './db-manager.js';
import { querySayanDirect } from './sayan-parts-service.js';
import {
  getFyCodeForGregorianDate,
  getTodayTehranGregorian,
  gregorianToShamsiStr,
  parseInputDateToGregorian
} from './sayan-goods-turnover-service.js';

/**
 * Sayan Financial & Accounting (مالی و حسابداری) -> Delkam Industrial Accounting ERP
 * Full Raw Reset Converter + Live Incremental Auto-Sync Engine.
 *
 * Strictly READ-ONLY against Sayan SQL Server (never modifies Sayan tables or Sayan Reports).
 * Converts 100% authentic active-FY Sayan accounting records into Delkam ERP:
 *   - erpState.chartOfAccounts (ACT_TBL_004 Group -> ACT_TBL_005 Kol -> ACT_TBL_006 Moein + ACT_TBL_007 Tafsili tree)
 *   - erpState.vouchers        (ACT_TBL_008 Headers + ACT_TBL_009 Lines + ACT_TBL_010 Multi-Level Tafsili + ACT_TBL_012 Links)
 *   - erpState.parties         (Enriched with missing ACT_TBL_007 / GNR_TBL_001 tafsilis & cost centers, excluding 17* commodities)
 *   - erpState.bankAccounts    (Enriched with missing ACT_TBL_007 grp 10/12/13 cashboxes & bank accounts)
 *   - erpState.cutoverConfig.accountingSettings.supportingDocs (ACT_TBL_012 module links)
 */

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
const normalizeNumericKey = (v) => {
  const s = toEnDigits(safeTrim(v));
  if (!s) return '';
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;
};
const normalizeJalaliForCompare = (input) => {
  const clean = toEnDigits(safeTrim(input)).replace(/-/g, '/');
  const m = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return '';
  return `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}`;
};
const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const yieldEventLoop = () => new Promise((resolve) => setImmediate(resolve));
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const normalizeSayanQueryRows = (raw) => {
  if (Array.isArray(raw)) return raw;
  if (raw && Array.isArray(raw.recordset)) return raw.recordset;
  if (raw && Array.isArray(raw.rows)) return raw.rows;
  return [];
};

const querySayanSafe = async (db, sql, timeoutMs = 45000, maxRetries = 4) => {
  let attempt = 0;
  let lastErr = null;
  while (attempt <= maxRetries) {
    try {
      const res = await querySayanDirect(db, sql, timeoutMs);
      return normalizeSayanQueryRows(res);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err || '');
      const isRetryable =
        msg.includes('429') ||
        msg.toLowerCase().includes('too many') ||
        msg.toLowerCase().includes('rate') ||
        msg.toLowerCase().includes('timeout') ||
        msg.toLowerCase().includes('econnreset') ||
        msg.toLowerCase().includes('socket hang up') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('504');
      if (!isRetryable || attempt >= maxRetries) throw err;
      const backoffMs = Math.min(8000, 700 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
      await sleepMs(backoffMs);
      attempt++;
    }
  }
  throw lastErr;
};

// Sayan Voucher Type mapping (ACT_TBL_008.Field_010) matching exact Sayan ERP dropdown:
// روزانه | افتتاحیه | اختتامیه | سود و زیان | یادداشت | اصلاحیه
export const SAYAN_VOUCHER_TYPE_MAP = {
  '0': { label: 'روزانه', erpType: 'GENERAL' },
  '1': { label: 'افتتاحیه', erpType: 'OPENING_CUTOVER' },
  '2': { label: 'اختتامیه', erpType: 'CLOSING' },
  '3': { label: 'سود و زیان', erpType: 'CLOSING' },
  '4': { label: 'یادداشت', erpType: 'GENERAL' },
  '5': { label: 'اصلاحیه', erpType: 'ADJUSTMENT' }
};

// Sayan Source Module mapping (ACT_TBL_008.Field_012 & ACT_TBL_012.Field_005):
// صادر شده از: مالی و حسابداری | انبارداری | خرید و فروش | خزانه‌داری | تولید | حقوق و دستمزد
export const SAYAN_SOURCE_MODULE_MAP = {
  '1': { code: 'ACCOUNTING', label: 'مالی و حسابداری', erpTypeHint: 'GENERAL', docType: 'OTHER' },
  '2': { code: 'WAREHOUSE', label: 'انبارداری', erpTypeHint: 'WAREHOUSE', docType: 'WAYBILL' },
  '3': { code: 'SALES_PURCHASE', label: 'خرید و فروش', erpTypeHint: 'SALES', docType: 'INVOICE' },
  '4': { code: 'SALES_PURCHASE', label: 'خرید و فروش', erpTypeHint: 'PURCHASE', docType: 'INVOICE' },
  '5': { code: 'TREASURY', label: 'خزانه‌داری', erpTypeHint: 'TREASURY', docType: 'BANK_RECEIPT' },
  '6': { code: 'PRODUCTION', label: 'تولید', erpTypeHint: 'PRODUCTION', docType: 'WAYBILL' },
  '7': { code: 'PAYROLL', label: 'حقوق و دستمزد', erpTypeHint: 'PAYROLL', docType: 'PAYSLIP' },
  '8': { code: 'FIXED_ASSETS', label: 'دارایی ثابت', erpTypeHint: 'GENERAL', docType: 'OTHER' }
};

export const mapSayanVoucherTypeAndSource = (rawTypeFlag, rawSourceModuleId, act12FirstModuleId = '') => {
  const typeKey = toEnDigits(safeTrim(rawTypeFlag)) || '0';
  const typeInfo = SAYAN_VOUCHER_TYPE_MAP[typeKey] || { label: 'روزانه', erpType: 'GENERAL' };

  const modKey = toEnDigits(safeTrim(rawSourceModuleId)) || toEnDigits(safeTrim(act12FirstModuleId)) || '1';
  const modInfo = SAYAN_SOURCE_MODULE_MAP[modKey] || {
    code: `MODULE_${modKey}`,
    label: modKey === '0' ? 'مالی و حسابداری' : `ماژول ${modKey}`,
    erpTypeHint: 'GENERAL',
    docType: 'OTHER'
  };

  // Special accounting types (افتتاحیه، اختتامیه، سود و زیان، اصلاحیه) keep their dedicated ERP type;
  // Daily vouchers ('0') adopt their source module's ERP category when issued from Treasury/Sales/Warehouse/Production/Payroll
  let erpType = typeInfo.erpType;
  if (typeKey === '0' && modInfo.erpTypeHint && modInfo.erpTypeHint !== 'GENERAL') {
    erpType = modInfo.erpTypeHint;
  }

  return {
    sayanVoucherTypeCode: typeKey,
    sayanVoucherTypeLabel: typeInfo.label,
    sourceModuleId: modKey,
    sourceModuleCode: modInfo.code,
    sourceModuleLabel: modInfo.label,
    supportingDocType: modInfo.docType,
    erpType
  };
};

export const mapSayanApprovalStatus = (rawApprovalFlag) => {
  const flag = parseInt(toEnDigits(safeTrim(rawApprovalFlag)), 10);
  if (flag === 4) return { isDeleted: true, status: 'DRAFT', approvalLabel: 'حذف‌شده' };
  if (flag === 2) return { isDeleted: false, status: 'FINALIZED', approvalLabel: 'تایید نهایی' };
  if (flag === 1) return { isDeleted: false, status: 'FINALIZED', approvalLabel: 'تایید شده' };
  return { isDeleted: false, status: 'TEMPORARY', approvalLabel: 'موقت (تایید نشده)' };
};

/**
 * Classifies Iranian / Sayan standard account group/kol into Delkam ErpAccountCategory + nature.
 * Matches real LepanBaft Sayan Chart of Accounts:
 *   Group 1 (11..18): دارایی‌های جاری -> ASSET (DEBIT)
 *   Group 2 (21..27): دارایی‌های غیرجاری -> ASSET (DEBIT) [except accumulated dep 22 -> CREDIT]
 *   Group 3 (31..38): بدهی‌های جاری -> LIABILITY (CREDIT)
 *   Group 4 (41..49): بدهی‌های غیرجاری -> LIABILITY (CREDIT)
 *   Group 5 (51..59): حقوق صاحبان سهام -> EQUITY (CREDIT)
 *   Group 6 (61..69): درآمدها و فروش -> REVENUE (CREDIT)
 *   Group 7 (71..79): بهای تمام‌شده -> COGS (DEBIT)
 *   Group 8 (81..89): هزینه‌ها -> EXPENSE (DEBIT)
 *   Group 9 (91..99): حساب‌های انتظامی -> DISCIPLINARY (BOTH)
 * Also inspects Persian title of the group/account so custom company charts classify accurately too.
 */
export const classifySayanAccount = (code, groupTitle = '', accountTitle = '') => {
  const c = toEnDigits(safeTrim(code));
  const titleNorm = normalizePersian(`${groupTitle} ${accountTitle}`);
  const firstDigit = c.charAt(0);

  // Explicit contra-asset check (استهلاک انباشته / ذخیره مطالبات مشکوک‌الوصول)
  const isContraAsset =
    titleNorm.includes('استهلاک انباشته') ||
    titleNorm.includes('ذخیره مطالبات مشکوک') ||
    c === '22' ||
    c.startsWith('22');

  // Trust authoritative Sayan account group digit (1..9) first so Balance Sheet accounts
  // like "حساب‌های دریافتنی فروش", "پیش‌دریافت فروش", "پیش‌پرداخت هزینه‌ها", or "هزینه‌های پرداختنی"
  // are never misclassified into Profit & Loss by substring matches.
  switch (firstDigit) {
    case '1':
    case '2':
      return { category: 'ASSET', nature: isContraAsset ? 'CREDIT' : 'DEBIT' };
    case '3':
    case '4':
      return { category: 'LIABILITY', nature: 'CREDIT' };
    case '5':
      return { category: 'EQUITY', nature: 'CREDIT' };
    case '6':
      return {
        category: 'REVENUE',
        nature: titleNorm.includes('برگشت') || titleNorm.includes('تخفیف') ? 'DEBIT' : 'CREDIT'
      };
    case '7':
      return { category: 'COGS', nature: 'DEBIT' };
    case '8':
      return { category: 'EXPENSE', nature: 'DEBIT' };
    case '9':
      return { category: 'DISCIPLINARY', nature: 'BOTH' };
    default:
      break;
  }

  // Fallback for non-numeric / custom codes
  if (titleNorm) {
    if (titleNorm.includes('انتظامی')) return { category: 'DISCIPLINARY', nature: 'BOTH' };
    if (titleNorm.includes('بهای تمام')) return { category: 'COGS', nature: 'DEBIT' };
    if (titleNorm.includes('حقوق صاحبان سهام') || titleNorm.includes('سرمایه و اندوخته')) {
      return { category: 'EQUITY', nature: 'CREDIT' };
    }
    if (titleNorm.includes('پیش پرداخت') || titleNorm.includes('دریافتنی')) {
      return { category: 'ASSET', nature: isContraAsset ? 'CREDIT' : 'DEBIT' };
    }
    if (titleNorm.includes('پیش دریافت') || titleNorm.includes('پرداختنی')) {
      return { category: 'LIABILITY', nature: 'CREDIT' };
    }
    if (titleNorm.includes('درآمد') || titleNorm.includes('فروش')) {
      return { category: 'REVENUE', nature: titleNorm.includes('برگشت') || titleNorm.includes('تخفیف') ? 'DEBIT' : 'CREDIT' };
    }
    if (titleNorm.includes('هزینه')) return { category: 'EXPENSE', nature: 'DEBIT' };
    if (titleNorm.includes('بدهی')) return { category: 'LIABILITY', nature: 'CREDIT' };
    if (titleNorm.includes('دارایی') || titleNorm.includes('دارائی')) {
      return { category: 'ASSET', nature: isContraAsset ? 'CREDIT' : 'DEBIT' };
    }
  }

  return { category: 'ASSET', nature: 'BOTH' };
};

/**
 * Resolves exact Sayan 2-digit Kol code and composite Moein code (e.g. Group=1, Kol=3, Moein=102 -> Kol='13', Moein='13102')
 * Handles BOTH Sayan DB conventions:
 *   - ACT_TBL_005/006 where Kol is already '13' and Moein is '102' or '13102'
 *   - ACT_TBL_009 where Field_005='1' (Group), Field_006='3' (Kol sub-digit), Field_007='102' (Moein)
 */
export const resolveSayanAccountHierarchyCodes = (rawGroup, rawKol, rawMoein, knownKolSet = null) => {
  const grp = toEnDigits(safeTrim(rawGroup));
  const kolRaw = toEnDigits(safeTrim(rawKol));
  const moeinRaw = toEnDigits(safeTrim(rawMoein));

  let fullKol = kolRaw;
  if (grp && kolRaw) {
    if (knownKolSet && knownKolSet.has(kolRaw)) {
      fullKol = kolRaw;
    } else if (knownKolSet && knownKolSet.has(`${grp}${kolRaw}`)) {
      fullKol = `${grp}${kolRaw}`;
    } else if (/^\d+$/.test(grp) && /^\d+$/.test(kolRaw) && kolRaw.length === 1) {
      fullKol = `${grp}${kolRaw}`;
    }
  }

  const effectiveGroup = grp || (fullKol ? fullKol.charAt(0) : '');

  let fullMoein = '';
  if (fullKol && moeinRaw) {
    if (moeinRaw.startsWith(fullKol) && moeinRaw.length > fullKol.length) {
      fullMoein = moeinRaw;
    } else if (/^\d+$/.test(fullKol) && /^\d+$/.test(moeinRaw)) {
      fullMoein = `${fullKol}${moeinRaw}`;
    } else {
      fullMoein = `${fullKol}-${moeinRaw}`;
    }
  } else if (moeinRaw) {
    fullMoein = moeinRaw;
  }

  return {
    groupCode: effectiveGroup,
    kolCode: fullKol,
    moeinRaw,
    moeinCode: fullMoein
  };
};

const isPlaceholderAccountTitle = (title) => {
  const t = safeTrim(title);
  if (!t) return true;
  if (/^\d[\d\-_.\s]*$/.test(toEnDigits(t))) return true;
  return /^(حساب|معین|حساب معین|حساب کل|گروه حساب|گروه)\s+\d+/i.test(t);
};

const isRealPersianOrTextTitle = (val) => {
  const s = safeTrim(val);
  if (!s || s.length < 2) return false;
  const en = toEnDigits(s);
  if (/^\d[\d\-_.:/\s]*$/.test(en)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return false;
  return true;
};

const pickFirstRealTitle = (row, candidateKeys = []) => {
  if (!row || typeof row !== 'object') return '';
  for (const k of candidateKeys) {
    const v = row[k];
    if (isRealPersianOrTextTitle(v)) return safeTrim(v);
  }
  return '';
};

const formatDateTimeFromSayan = (val) => {
  if (!val) return { dateJalali: '', timeExact: '00:00:00' };
  const s = String(val).trim();
  if (!s) return { dateJalali: '', timeExact: '00:00:00' };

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

  const isoDateMatch = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDateMatch) {
    try {
      dateJalali = gregorianToShamsiStr(isoDateMatch[1]) || '';
    } catch {
      dateJalali = '';
    }
    if (dateJalali) return { dateJalali, timeExact };
  }

  try {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      dateJalali = gregorianToShamsiStr(`${yyyy}-${mm}-${dd}`) || '';
      if (timeExact === '00:00:00') {
        const hh = String(d.getUTCHours()).padStart(2, '0');
        const mi = String(d.getUTCMinutes()).padStart(2, '0');
        const ss = String(d.getUTCSeconds()).padStart(2, '0');
        if (hh !== '00' || mi !== '00' || ss !== '00') timeExact = `${hh}:${mi}:${ss}`;
      }
    }
  } catch {
    // ignore
  }
  return { dateJalali, timeExact };
};

const extractShamsiYear = (jalaliStr) => {
  const m = toEnDigits(safeTrim(jalaliStr)).match(/^(\d{4})\//);
  return m && Number(m[1]) >= 1350 && Number(m[1]) <= 1500 ? m[1] : '';
};

const getShamsiYearForFyCode = (fyCode) => {
  const n = Number(fyCode);
  if (!Number.isInteger(n) || n < 1 || n > 30) return null;
  return String(1401 + n);
};

const parseTafsiliSegment = (seg) => {
  const clean = toEnDigits(safeTrim(seg));
  if (!clean) return { group: '', code: '', full: '' };
  if (clean.includes(':')) {
    const [g, c] = clean.split(':');
    return { group: safeTrim(g), code: safeTrim(c), full: clean };
  }
  return { group: '', code: clean, full: clean };
};

const resolveFiscalYearCode = (db, explicitFy) => {
  if (explicitFy === 'ALL') return 'ALL';
  const parsed = parseInt(String(explicitFy ?? ''), 10);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 30) return parsed;
  const savedCfg = db?.settings?.sayanAccountingLiveConfig;
  if (savedCfg?.fiscalYear === 'ALL') return 'ALL';
  const cfgFy = parseInt(String(savedCfg?.fiscalYear ?? ''), 10);
  if (Number.isInteger(cfgFy) && cfgFy >= 1 && cfgFy <= 30) return cfgFy;
  return getFyCodeForGregorianDate(getTodayTehranGregorian());
};

/**
 * Pure deterministic converter: converts fetched Sayan accounting tables (ACT_TBL_004..012 + GNR_TBL_001)
 * directly into Delkam Industrial ERP state (chartOfAccounts, vouchers, parties, bankAccounts, supportingDocs).
 *
 * When resetBeforeSync === true:
 *   - Clears old default Delkam template COA accounts & old Sayan COA/vouchers so Chart of Accounts
 *     reflects 100% authentic Sayan Group -> Kol -> Moein -> Tafsili hierarchy (sets chartOfAccountsCustomized=true).
 *   - Preserves 100% of genuine manual Delkam vouchers (!id.startsWith('vch_sayan_') && !sayanSource).
 */
export const applySayanAccountingRowsToErpState = ({
  erpState,
  act01Rows = [],
  act02Rows = [],
  act03Rows = [],
  act04Rows = [],
  act05Rows = [],
  act06Rows = [],
  act07Rows = [],
  gnr01Rows = [],
  act08Rows = [],
  act09Rows = [],
  act10Rows = [],
  act12Rows = [],
  fyCode = 4,
  incremental = false,
  resetBeforeSync = false,
  deletedVoucherKeys = []
}) => {
  if (!erpState || typeof erpState !== 'object') {
    throw new Error('erpState is required');
  }
  const effectiveReset = Boolean(resetBeforeSync && !incremental);

  erpState.chartOfAccounts = Array.isArray(erpState.chartOfAccounts) ? erpState.chartOfAccounts : [];
  erpState.vouchers = Array.isArray(erpState.vouchers) ? erpState.vouchers : [];
  erpState.parties = Array.isArray(erpState.parties) ? erpState.parties : [];
  erpState.bankAccounts = Array.isArray(erpState.bankAccounts) ? erpState.bankAccounts : [];
  erpState.cutoverConfig = erpState.cutoverConfig || {};
  erpState.cutoverConfig.accountingSettings = erpState.cutoverConfig.accountingSettings || {};

  // 1. Build authentic Group (ACT_TBL_001), Kol (ACT_TBL_002), and Moein (ACT_TBL_003) maps
  //    Verified Sayan schema:
  //      ACT_TBL_001: Field_003=GroupCode, Field_004=GroupTitle ("داراییهای جاری")
  //      ACT_TBL_002: Field_003=GroupCode, Field_004=KolSubCode, Field_005=KolTitle ("موجودی نقد")
  //      ACT_TBL_003: Field_003=GroupCode, Field_004=KolSubCode, Field_005=MoeinCode, Field_006=MoeinTitle ("موجودی نزد صندوقها")
  //    (Fallback to legacy act04/05/06 params ONLY if act01/02/03 are empty — e.g. older unit test fixtures)
  const effectiveGroupRows = Array.isArray(act01Rows) && act01Rows.length > 0 ? act01Rows : act04Rows;
  const effectiveKolRows = Array.isArray(act02Rows) && act02Rows.length > 0 ? act02Rows : act05Rows;
  const effectiveMoeinRows = Array.isArray(act03Rows) && act03Rows.length > 0 ? act03Rows : act06Rows;

  const groupTitleMap = new Map();
  for (const r of effectiveGroupRows || []) {
    const code = toEnDigits(safeTrim(r.GroupCode ?? r.Field_003 ?? r.Field_002 ?? r.Field_001));
    const title = pickFirstRealTitle(r, ['Title', 'GroupTitle', 'Field_004', 'Field_005', 'Field_006']);
    if (code && title) groupTitleMap.set(code, title);
  }

  const kolTitleMap = new Map();
  const kolGroupParentMap = new Map();
  const knownKolSet = new Set();
  for (const r of effectiveKolRows || []) {
    let grpRaw = toEnDigits(safeTrim(r.GroupCode ?? ''));
    let kolRaw = toEnDigits(safeTrim(r.KolCode ?? ''));
    let title = pickFirstRealTitle(r, ['Title', 'KolTitle']);

    if (!kolRaw || !title) {
      const f3 = toEnDigits(safeTrim(r.Field_003));
      const f4Raw = safeTrim(r.Field_004);
      const f4En = toEnDigits(f4Raw);
      const f5Title = pickFirstRealTitle(r, ['Field_005', 'Field_006', 'Field_007']);
      // Primary Sayan ACT_TBL_002 layout: Field_003=GroupCode, Field_004=KolSubCode (numeric), Field_005=KolTitle
      if (f3 && f4En && /^\d+$/.test(f4En) && f5Title) {
        if (!grpRaw) grpRaw = f3;
        if (!kolRaw) kolRaw = f4En;
        if (!title) title = f5Title;
      } else {
        // Alternate layout: Field_002=GroupCode, Field_003=KolCode, Field_004/005=Title
        if (!grpRaw) grpRaw = toEnDigits(safeTrim(r.Field_002));
        if (!kolRaw) kolRaw = f3 || f4En;
        if (!title) title = pickFirstRealTitle(r, ['Field_004', 'Field_005', 'Field_006', 'Field_007']);
      }
    }
    if (!kolRaw) continue;
    const { groupCode, kolCode } = resolveSayanAccountHierarchyCodes(grpRaw, kolRaw, '', null);
    if (!kolCode) continue;
    knownKolSet.add(kolCode);
    if (title) kolTitleMap.set(kolCode, title);
    if (groupCode) kolGroupParentMap.set(kolCode, groupCode);
  }

  const moeinTitleMap = new Map();
  const moeinMetaByCode = new Map();
  for (const r of effectiveMoeinRows || []) {
    let grpRaw = toEnDigits(safeTrim(r.GroupCode ?? ''));
    let kolRaw = toEnDigits(safeTrim(r.KolCode ?? ''));
    let moeinRaw = toEnDigits(safeTrim(r.MoeinCode ?? ''));
    let title = pickFirstRealTitle(r, ['Title', 'MoeinTitle', 'MoeinName']);

    if (!moeinRaw || !title) {
      const f3 = toEnDigits(safeTrim(r.Field_003));
      const f4 = toEnDigits(safeTrim(r.Field_004));
      const f5 = toEnDigits(safeTrim(r.Field_005));
      const f6Title = pickFirstRealTitle(r, ['Field_006', 'Field_007', 'Field_008']);
      // Primary verified Sayan ACT_TBL_003 layout (confirmed by live AccountingReports join):
      //   Field_003 = GroupCode (matches ACT_TBL_009.Field_005)
      //   Field_004 = KolCode   (matches ACT_TBL_009.Field_006)
      //   Field_005 = MoeinCode (matches ACT_TBL_009.Field_007)
      //   Field_006 = MoeinName ("موجودی نزد صندوقها")
      if (f3 && f4 && f5 && /^\d+$/.test(f5) && f6Title) {
        if (!grpRaw) grpRaw = f3;
        if (!kolRaw) kolRaw = f4;
        if (!moeinRaw) moeinRaw = f5;
        if (!title) title = f6Title;
      } else {
        // Legacy fallback layout: Field_002=GroupCode, Field_003=KolCode, Field_004=MoeinCode, Field_005/006=Title
        if (!grpRaw) grpRaw = toEnDigits(safeTrim(r.Field_002));
        if (!kolRaw) kolRaw = f3;
        if (!moeinRaw) moeinRaw = f4 || f5;
        if (!title) title = pickFirstRealTitle(r, ['Field_006', 'Field_005', 'Field_007']);
      }
    }

    if (!kolRaw && !moeinRaw) continue;
    const { groupCode, kolCode, moeinCode } = resolveSayanAccountHierarchyCodes(grpRaw, kolRaw, moeinRaw, knownKolSet);
    if (!moeinCode) continue;
    if (title) {
      moeinTitleMap.set(moeinCode, title);
      if (kolCode && moeinRaw) moeinTitleMap.set(`${kolCode}-${moeinRaw}`, title);
    }
    moeinMetaByCode.set(moeinCode, {
      groupCode: groupCode || kolGroupParentMap.get(kolCode) || (kolCode ? kolCode.charAt(0) : ''),
      kolCode,
      moeinRaw,
      moeinCode,
      title: title || `معین ${moeinCode}`
    });
  }

  // 2. Build Tafsili & Person lookup from GNR_TBL_001 + ACT_TBL_007
  const partyNameByCode = new Map();
  const tafsiliMap = new Map();
  const costCenterByCode = new Map();
  const newParties = [];
  const newBanks = [];

  for (const p of gnr01Rows || []) {
    const code = toEnDigits(safeTrim(p.PersonCode ?? p.Field_003 ?? p.Field_001));
    const name = safeTrim(p.PersonName ?? p.Field_004 ?? p.Field_005);
    if (!code || !name) continue;
    partyNameByCode.set(code, name);
    partyNameByCode.set(`11:${code}`, name);
    newParties.push({
      id: `pty_sayan_${code}`,
      code,
      name,
      type: 'CUSTOMER',
      roleTags: ['11_CUSTOMER'],
      nationalId: toEnDigits(safeTrim(p.NationalId ?? p.Field_005)),
      phone: toEnDigits(safeTrim(p.Phone ?? p.Field_007)),
      city: '',
      creditLimitRials: 0,
      tafziliCode: code,
      sayanAccountCode: code,
      isActive: true,
      sayanOrigin: true,
      createdBy: 'SAYAN_ACCOUNTING_SYNC'
    });
  }

  for (const r of act07Rows || []) {
    const code = toEnDigits(safeTrim(r.Code ?? r.Field_003 ?? r.Field_005));
    const grp = toEnDigits(safeTrim(r.GroupCode ?? r.Field_004));
    const tafCode = toEnDigits(safeTrim(r.TafCode ?? r.Field_005 ?? code));
    const title = safeTrim(r.Title ?? r.Field_006 ?? tafCode ?? code);
    const parentCode = toEnDigits(safeTrim(r.ParentCode ?? r.Field_007 ?? r.Field_008));
    if (!code && !tafCode) continue;

    const entry = { code: code || tafCode, tafCode: tafCode || code, grp, title, parentCode };
    if (code) tafsiliMap.set(code, entry);
    if (tafCode) tafsiliMap.set(tafCode, entry);
    if (grp && code) tafsiliMap.set(`${grp}:${code}`, entry);
    if (grp && tafCode) tafsiliMap.set(`${grp}:${tafCode}`, entry);
    if (tafCode && title && !partyNameByCode.has(tafCode)) partyNameByCode.set(tafCode, title);

    if (grp === '10' || grp === '12' || grp === '13') {
      newBanks.push({
        id: `bnk_sayan_${grp}_${tafCode}`,
        code: tafCode,
        bankName: title,
        title,
        branchName: 'انتقالی از سایان',
        accountNo: tafCode,
        shebaNo: '',
        accountType: grp === '12' ? 'JARI' : grp === '13' ? 'PETTY_CASH' : 'CASHBOX',
        balanceRials: 0,
        tafziliCode: tafCode,
        isActive: true,
        sayanOrigin: true
      });
    } else if (grp === '16' || grp.startsWith('16')) {
      costCenterByCode.set(tafCode, title);
      if (code) costCenterByCode.set(code, title);
      newParties.push({
        id: `pty_sayan_cc_${tafCode}`,
        code: tafCode,
        name: title,
        type: 'COST_CENTER',
        roleTags: ['16_COST_CENTER'],
        parentCode: parentCode && parentCode !== '0' ? parentCode : undefined,
        nationalId: '',
        phone: '',
        city: '',
        creditLimitRials: 0,
        tafziliCode: tafCode,
        sayanAccountCode: code,
        isActive: true,
        sayanOrigin: true,
        createdBy: 'SAYAN_ACCOUNTING_SYNC'
      });
    } else if (!grp.startsWith('17')) {
      const pType = grp.startsWith('31') ? 'SUPPLIER' : grp.startsWith('15') ? 'PERSONNEL' : 'CUSTOMER';
      newParties.push({
        id: `pty_sayan_${tafCode}`,
        code: tafCode,
        name: title,
        type: pType,
        roleTags: [pType === 'SUPPLIER' ? '12_SUPPLIER' : pType === 'PERSONNEL' ? '15_PERSONNEL' : '11_CUSTOMER'],
        parentCode: parentCode && parentCode !== '0' ? parentCode : undefined,
        nationalId: '',
        phone: '',
        city: '',
        creditLimitRials: 0,
        tafziliCode: tafCode,
        sayanAccountCode: code,
        isActive: true,
        sayanOrigin: true,
        createdBy: 'SAYAN_ACCOUNTING_SYNC'
      });
    }
  }

  // Enrich erpState.parties & erpState.bankAccounts without clobbering manual entries
  if (newParties.length > 0) {
    const existingPartyById = new Map(erpState.parties.map((p) => [String(p.id || ''), p]));
    const existingPartyByCode = new Map(erpState.parties.map((p) => [toEnDigits(safeTrim(p.code)), p]));
    for (const np of newParties) {
      if (existingPartyById.has(np.id)) {
        const ex = existingPartyById.get(np.id);
        if (np.name && (!ex.name || ex.createdBy === 'SAYAN_MIRROR' || ex.createdBy === 'SAYAN_ACCOUNTING_SYNC')) {
          ex.name = np.name;
        }
      } else if (!existingPartyByCode.has(np.code)) {
        erpState.parties.push(np);
        existingPartyById.set(np.id, np);
        existingPartyByCode.set(np.code, np);
      }
    }
  }
  if (newBanks.length > 0) {
    const existingBankById = new Map(erpState.bankAccounts.map((b) => [String(b.id || ''), b]));
    const existingBankByCode = new Map(erpState.bankAccounts.map((b) => [toEnDigits(safeTrim(b.code || b.tafziliCode)), b]));
    for (const nb of newBanks) {
      if (!existingBankById.has(nb.id) && !existingBankByCode.has(nb.code)) {
        erpState.bankAccounts.push(nb);
        existingBankById.set(nb.id, nb);
        existingBankByCode.set(nb.code, nb);
      }
    }
  }

  // 3. Index ACT_TBL_010 (multi-level tafsili dimensions per voucher line) & ACT_TBL_012 (source module links)
  const act10DimsByLineKey = new Map();
  for (const r of act10Rows || []) {
    const fy = normalizeNumericKey(r.FyCode ?? r.Field_003);
    const docNo = normalizeNumericKey(r.ArchiveCode ?? r.Field_004);
    const rowId = normalizeNumericKey(r.ActRowId ?? r.Field_005);
    const dimGrp = toEnDigits(safeTrim(r.DimGroup ?? r.Field_009));
    const dimCode = toEnDigits(safeTrim(r.DimCode ?? r.Field_010));
    if (!rowId || !dimCode) continue;
    const k = `${fy}|${docNo}|${rowId}`;
    if (!act10DimsByLineKey.has(k)) act10DimsByLineKey.set(k, []);
    act10DimsByLineKey.get(k).push({ grp: dimGrp, code: dimCode });
  }

  const act12LinksByVoucherKey = new Map();
  for (const r of act12Rows || []) {
    const fy = normalizeNumericKey(r.FyCode ?? r.Field_003);
    const docNo = normalizeNumericKey(r.ArchiveCode ?? r.Field_004);
    const moduleId = toEnDigits(safeTrim(r.ModuleId ?? r.Field_005));
    const sourceId = toEnDigits(safeTrim(r.SourceId ?? r.Field_006));
    if (!docNo || !sourceId) continue;
    const vKey = `${fy}|${docNo}`;
    if (!act12LinksByVoucherKey.has(vKey)) act12LinksByVoucherKey.set(vKey, []);
    act12LinksByVoucherKey.get(vKey).push({ moduleId, sourceId });
  }

  // 4. Build authentic Sayan Chart of Accounts (Group -> Kol -> Moein) + discover any missing accounts referenced in lines
  const coaByKey = new Map();

  const ensureGroupAccount = (gCode) => {
    if (!gCode) return;
    if (coaByKey.has(`G:${gCode}`)) return;
    const gTitle = groupTitleMap.get(gCode) || `گروه ${gCode}`;
    const cls = classifySayanAccount(gCode, gTitle, '');
    coaByKey.set(`G:${gCode}`, {
      id: `acc_sayan_grp_${gCode}`,
      code: gCode,
      title: gTitle,
      level: 'GROUP',
      layerDepth: 1,
      layerTitle: 'گروه حساب',
      category: cls.category,
      nature: cls.nature,
      acceptsVoucher: false,
      isActive: true,
      sayanOrigin: true
    });
  };

  const ensureKolAccount = (kCode, gParentHint = '') => {
    if (!kCode) return;
    const gParent = gParentHint || kolGroupParentMap.get(kCode) || kCode.charAt(0);
    if (gParent) ensureGroupAccount(gParent);
    if (coaByKey.has(`K:${kCode}`)) return;
    const gTitle = groupTitleMap.get(gParent) || '';
    const kTitle = kolTitleMap.get(kCode) || `حساب کل ${kCode}`;
    const cls = classifySayanAccount(kCode, gTitle, kTitle);
    coaByKey.set(`K:${kCode}`, {
      id: `acc_sayan_kol_${kCode}`,
      code: kCode,
      title: kTitle,
      level: 'KOL',
      parentCode: gParent || undefined,
      parentId: gParent ? `acc_sayan_grp_${gParent}` : null,
      layerDepth: 2,
      layerTitle: 'حساب کل',
      category: cls.category,
      nature: cls.nature,
      acceptsVoucher: false,
      isActive: true,
      sayanOrigin: true
    });
  };

  const ensureMoeinAccount = (mCode, kCode, gParentHint = '', titleHint = '') => {
    if (!mCode) return;
    if (kCode) ensureKolAccount(kCode, gParentHint);
    if (coaByKey.has(`M:${mCode}`)) return;
    const gParent = gParentHint || kolGroupParentMap.get(kCode) || (kCode ? kCode.charAt(0) : mCode.charAt(0));
    const gTitle = groupTitleMap.get(gParent) || '';
    const kTitle = kolTitleMap.get(kCode) || '';
    const mTitle = titleHint || moeinTitleMap.get(mCode) || `معین ${mCode}`;
    const cls = classifySayanAccount(mCode, gTitle, `${kTitle} ${mTitle}`);
    coaByKey.set(`M:${mCode}`, {
      id: `acc_sayan_moein_${mCode.replace(/[^0-9A-Za-z_-]/g, '_')}`,
      code: mCode,
      title: mTitle,
      level: 'MOEIN',
      parentCode: kCode || undefined,
      parentId: kCode ? `acc_sayan_kol_${kCode}` : null,
      layerDepth: 3,
      layerTitle: 'حساب معین',
      category: cls.category,
      nature: cls.nature,
      acceptsVoucher: true,
      tafsilRequired: false,
      isActive: true,
      sayanOrigin: true
    });
  };

  for (const gCode of groupTitleMap.keys()) ensureGroupAccount(gCode);
  for (const kCode of kolTitleMap.keys()) ensureKolAccount(kCode, kolGroupParentMap.get(kCode));
  for (const mMeta of moeinMetaByCode.values()) {
    ensureMoeinAccount(mMeta.moeinCode, mMeta.kolCode, mMeta.groupCode, mMeta.title);
  }

  // 5. Group ACT_TBL_009 lines by `${fy}|${archiveCode}` and ensure any referenced account exists in COA
  const linesByVoucherKey = new Map();
  let maxLineId = 0;
  for (const ln of act09Rows || []) {
    const lineIdNum = safeNum(ln.LineId ?? ln.Field_001, 0);
    if (lineIdNum > maxLineId) maxLineId = lineIdNum;

    const fy = normalizeNumericKey(ln.FyCode ?? ln.Field_003);
    const archCode = normalizeNumericKey(ln.ArchiveCode ?? ln.Field_004);
    if (!archCode) continue;
    const vKey = `${fy}|${archCode}`;
    if (!linesByVoucherKey.has(vKey)) linesByVoucherKey.set(vKey, []);
    linesByVoucherKey.get(vKey).push(ln);

    const { groupCode, kolCode, moeinCode } = resolveSayanAccountHierarchyCodes(
      ln.GroupCode ?? ln.Field_005,
      ln.KolCode ?? ln.Field_006,
      ln.MoeinCode ?? ln.Field_007,
      knownKolSet
    );
    if (moeinCode) {
      ensureMoeinAccount(moeinCode, kolCode, groupCode);
    } else if (kolCode) {
      ensureKolAccount(kolCode, groupCode);
    }
  }

  // Merge or replace Chart of Accounts
  const sayanCoaList = Array.from(coaByKey.values()).sort((a, b) =>
    String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
  );

  let purgedOldCoaCount = 0;
  if (sayanCoaList.length > 0) {
    if (effectiveReset) {
      purgedOldCoaCount = erpState.chartOfAccounts.length;
      erpState.chartOfAccounts = sayanCoaList;
    } else {
      const existingByCode = new Map(erpState.chartOfAccounts.map((a) => [String(a.code || ''), a]));
      for (const acc of sayanCoaList) {
        existingByCode.set(String(acc.code || ''), acc);
      }
      erpState.chartOfAccounts = Array.from(existingByCode.values()).sort((a, b) =>
        String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
      );
    }
    erpState.cutoverConfig.chartOfAccountsCustomized = true;
    erpState.cutoverConfig.accountingSettings.chartOfAccountsCustomized = true;
  }

  // 6. Convert 100% of active-FY ACT_TBL_008 headers + ACT_TBL_009 lines + ACT_TBL_010 dims + ACT_TBL_012 links
  const resolveTafsiliDimension = (grp, code, full = '') => {
    const hit =
      (grp && code && tafsiliMap.get(`${grp}:${code}`)) ||
      (code && tafsiliMap.get(code)) ||
      (full && tafsiliMap.get(full)) ||
      null;
    const title =
      hit?.title ||
      (grp && code ? partyNameByCode.get(`${grp}:${code}`) : '') ||
      (code ? partyNameByCode.get(code) : '') ||
      (code ? `تفصیلی ${code}` : '');
    return {
      grp: grp || hit?.grp || '',
      code: code || hit?.tafCode || '',
      title
    };
  };

  const mappedVouchers = [];
  const mappedSupportingDocs = [];
  const docShamsiYearCounts = new Map();
  let maxHeaderId = 0;
  let maxVoucherNoSeen = 0;
  let totalLinesConverted = 0;
  let totalDebitRials = 0;
  let totalCreditRials = 0;
  let skippedDeletedHeaders = 0;
  const voucherTypeCounts = {};
  const sourceModuleCounts = {};

  for (const hdr of act08Rows || []) {
    const headerId = safeNum(hdr.HeaderId ?? hdr.Field_001, 0);
    if (headerId > maxHeaderId) maxHeaderId = headerId;

    const approval = mapSayanApprovalStatus(hdr.ApprovalStatus ?? hdr.Field_009);
    if (approval.isDeleted) {
      skippedDeletedHeaders++;
      continue;
    }

    const fy = normalizeNumericKey(hdr.FyCode ?? hdr.Field_004 ?? fyCode);
    const archiveCode = normalizeNumericKey(hdr.ArchiveCode ?? hdr.Field_005);
    if (!archiveCode) continue;

    const rawVoucherNo = toEnDigits(safeTrim(hdr.VoucherNo ?? hdr.Field_006));
    const voucherNoNum = parseInt(rawVoucherNo || archiveCode, 10) || parseInt(archiveCode, 10) || 1;
    const subCode = toEnDigits(safeTrim(hdr.SubCode ?? hdr.Field_007));

    const vKey = `${fy}|${archiveCode}`;
    const rawLines = linesByVoucherKey.get(vKey) || [];
    rawLines.sort(
      (a, b) =>
        safeNum(a.RowSeq ?? a.Field_019, 0) - safeNum(b.RowSeq ?? b.Field_019, 0) ||
        safeNum(a.LineId ?? a.Field_001, 0) - safeNum(b.LineId ?? b.Field_001, 0)
    );

    // Date & Time from ACT_TBL_008.Field_008 (fallback Field_017)
    const { dateJalali, timeExact } = formatDateTimeFromSayan(hdr.DocDateTime ?? hdr.Field_008 ?? hdr.CreatedAt ?? hdr.Field_017);
    const docYear = extractShamsiYear(dateJalali);
    if (docYear) {
      docShamsiYearCounts.set(docYear, (docShamsiYearCounts.get(docYear) || 0) + 1);
    }

    const linkedSources = act12LinksByVoucherKey.get(vKey) || [];
    const typeAndSource = mapSayanVoucherTypeAndSource(
      hdr.VoucherType ?? hdr.Field_010,
      hdr.SourceModuleId ?? hdr.Field_012,
      linkedSources[0]?.moduleId || ''
    );

    const voucherLines = [];
    let voucherDebit = 0;
    let voucherCredit = 0;

    for (let idx = 0; idx < rawLines.length; idx++) {
      const ln = rawLines[idx];
      const actRowId = normalizeNumericKey(ln.LineId ?? ln.Field_001);
      const { kolCode, moeinCode } = resolveSayanAccountHierarchyCodes(
        ln.GroupCode ?? ln.Field_005,
        ln.KolCode ?? ln.Field_006,
        ln.MoeinCode ?? ln.Field_007,
        knownKolSet
      );
      const accCode = moeinCode || kolCode || '1000';
      const accTitle =
        moeinTitleMap.get(accCode) ||
        kolTitleMap.get(kolCode) ||
        `حساب ${accCode}`;

      // Collect ALL multi-level tafsili dimensions from ACT_TBL_010 + ACT_TBL_009.Field_015
      const tafPath = [];
      const seenTafPath = new Set();
      let primaryTafCode = '';
      let primaryTafName = '';
      let resolvedCostCenterName = '';

      const addDim = (grp, code, full = '') => {
        if (!code) return;
        const resolved = resolveTafsiliDimension(grp, code, full);
        if (resolved.grp === '16' || resolved.grp.startsWith('16') || costCenterByCode.has(resolved.code)) {
          if (!resolvedCostCenterName) {
            resolvedCostCenterName = costCenterByCode.get(resolved.code) || resolved.title;
          }
        } else if (!primaryTafCode) {
          primaryTafCode = resolved.code;
          primaryTafName = resolved.title;
        }
        const pathLabel = resolved.title || resolved.code;
        if (pathLabel && !seenTafPath.has(pathLabel)) {
          seenTafPath.add(pathLabel);
          tafPath.push(pathLabel);
        }
      };

      const lineDims10 = act10DimsByLineKey.get(`${fy}|${archiveCode}|${actRowId}`) || [];
      for (const d10 of lineDims10) addDim(d10.grp, d10.code);

      const rawTafExpr = safeTrim(ln.TafsiliExpr ?? ln.Field_015);
      if (rawTafExpr) {
        for (const seg of rawTafExpr.split('-')) {
          const parsed = parseTafsiliSegment(seg);
          if (parsed.code) addDim(parsed.group, parsed.code, parsed.full);
        }
      }
      if (!primaryTafName && resolvedCostCenterName) {
        primaryTafName = resolvedCostCenterName;
      }
      if (!primaryTafName) {
        const displayFallback = safeTrim(ln.TafsiliDisplay ?? ln.Field_018);
        if (displayFallback) primaryTafName = displayFallback;
      }

      const refCode = safeTrim(ln.RefKey ?? ln.Field_012) || undefined;
      const trackingNo = toEnDigits(safeTrim(ln.TrackingNo ?? ln.Field_013)) || undefined;
      const trackingDateRaw = ln.TrackingDate ?? ln.Field_014;
      const trackingDateJalali = trackingDateRaw ? formatDateTimeFromSayan(trackingDateRaw).dateJalali || undefined : undefined;
      const debitVal = Math.round(safeNum(ln.Debit ?? ln.Field_009, 0));
      const creditVal = Math.round(safeNum(ln.Credit ?? ln.Field_010, 0));
      voucherDebit += debitVal;
      voucherCredit += creditVal;

      voucherLines.push({
        id: `vl_sayan_${fy}_${archiveCode}_${actRowId || idx + 1}`,
        accountCode: accCode,
        accountTitle: accTitle,
        kolCode: kolCode || undefined,
        moeinCode: moeinCode || undefined,
        tafziliCode: primaryTafCode || undefined,
        tafziliName: primaryTafName || '',
        ...(tafPath.length > 0 ? { tafziliPath: tafPath } : {}),
        ...(resolvedCostCenterName ? { costCenterName: resolvedCostCenterName } : {}),
        ...(refCode ? { referenceCode: refCode } : {}),
        ...(trackingNo ? { trackingNo } : {}),
        ...(trackingDateJalali ? { trackingDate: trackingDateJalali } : {}),
        debit: debitVal,
        credit: creditVal,
        description: safeTrim(ln.Description ?? ln.Field_011) || safeTrim(hdr.Description ?? hdr.Field_011) || ''
      });
    }

    // Fallback totals from header if lines array was empty (e.g. memo voucher)
    const headerDebit = Math.round(safeNum(hdr.TotalDebit ?? hdr.Field_014, 0));
    const headerCredit = Math.round(safeNum(hdr.TotalCredit ?? hdr.Field_015, 0));
    const effectiveDebit = voucherDebit > 0 ? voucherDebit : headerDebit;
    const effectiveCredit = voucherCredit > 0 ? voucherCredit : headerCredit;

    if (voucherLines.length === 0 && effectiveDebit === 0 && effectiveCredit === 0) {
      continue;
    }

    totalLinesConverted += voucherLines.length;
    totalDebitRials += effectiveDebit;
    totalCreditRials += effectiveCredit;
    if (voucherNoNum > maxVoucherNoSeen) maxVoucherNoSeen = voucherNoNum;

    voucherTypeCounts[typeAndSource.sayanVoucherTypeLabel] = (voucherTypeCounts[typeAndSource.sayanVoucherTypeLabel] || 0) + 1;
    sourceModuleCounts[typeAndSource.sourceModuleLabel] = (sourceModuleCounts[typeAndSource.sourceModuleLabel] || 0) + 1;

    const voucherId = `vch_sayan_${fy}_${archiveCode}`;
    const supportingDocRef =
      linkedSources.length > 0
        ? linkedSources.map((s) => `${SAYAN_SOURCE_MODULE_MAP[s.moduleId]?.label || `ماژول ${s.moduleId}`} #${s.sourceId}`).join('، ')
        : undefined;

    if (linkedSources.length > 0 && mappedSupportingDocs.length < 3000) {
      const firstLink = linkedSources[0];
      const modInfo = SAYAN_SOURCE_MODULE_MAP[firstLink.moduleId] || { label: `ماژول ${firstLink.moduleId}`, docType: 'OTHER' };
      mappedSupportingDocs.push({
        id: `syp_sayan_${fy}_${archiveCode}_${firstLink.sourceId}`,
        docNo: `SY-${firstLink.moduleId || '0'}-${firstLink.sourceId}`,
        title: `سند مثبته ${modInfo.label} (عطف سند ${voucherNoNum})`,
        docType: modInfo.docType,
        dateJalali,
        amountRials: effectiveDebit,
        linkedVoucherId: voucherId,
        linkedVoucherNo: voucherNoNum,
        referenceNo: firstLink.sourceId,
        notes: safeTrim(hdr.Description ?? hdr.Field_011) || 'پیوست سیستمی سایان (ACT_TBL_012)',
        createdBy: 'SAYAN_ACCOUNTING_SYNC',
        createdAt: Date.now()
      });
    }

    const hdrDesc = safeTrim(hdr.Description ?? hdr.Field_011);
    const firstLineDesc = voucherLines[0]?.description || '';

    mappedVouchers.push({
      id: voucherId,
      voucherNo: voucherNoNum,
      archiveCode,
      ...(subCode ? { subCode } : {}),
      dateJalali,
      ...(timeExact && timeExact !== '00:00:00' ? { timeExact } : {}),
      fiscalYear: docYear || getShamsiYearForFyCode(fy) || '1405',
      type: typeAndSource.erpType,
      status: approval.status,
      description: hdrDesc || firstLineDesc || `سند حسابداری ${typeAndSource.sayanVoucherTypeLabel} شماره ${voucherNoNum}`,
      referenceId: `SAYAN_ACT008_${headerId || archiveCode}`,
      ...(supportingDocRef ? { supportingDocRef } : {}),
      sourceModule: typeAndSource.sourceModuleCode,
      sourceModuleLabel: typeAndSource.sourceModuleLabel,
      sayanVoucherTypeCode: typeAndSource.sayanVoucherTypeCode,
      sayanVoucherTypeLabel: typeAndSource.sayanVoucherTypeLabel,
      sayanApprovalLabel: approval.approvalLabel,
      sayanFiscalYear: fy,
      sayanHeaderId: headerId,
      sayanSource: true,
      autoGenerated: typeAndSource.sourceModuleId !== '1',
      createdBy: 'ثبت زنده سایان',
      createdAt: Date.now(),
      lines: voucherLines
    });
  }

  // Determine authentic active Shamsi year from majority of returned Sayan vouchers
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

  // 7. Merge or cleanly replace Sayan vouchers (preserving 100% of genuine manual Delkam vouchers!)
  const isSayanVoucher = (v) =>
    v &&
    (String(v.id || '').startsWith('vch_sayan_') ||
      v.sayanSource === true ||
      v.createdBy === 'SAYAN_MIRROR' ||
      v.createdBy === 'ثبت زنده سایان' ||
      v.sourceModule === 'SAYAN_MIRROR');

  const manualVouchers = erpState.vouchers.filter((v) => v && !isSayanVoucher(v));
  const existingSayanVouchers = erpState.vouchers.filter((v) => isSayanVoucher(v));
  const purgedOldSayanVouchers = effectiveReset ? existingSayanVouchers.length : 0;

  const deletedKeySet = new Set(
    (deletedVoucherKeys || [])
      .map((k) => {
        if (!k) return '';
        if (typeof k === 'string') return k;
        const fy = normalizeNumericKey(k.fyCode ?? k.FyCode ?? k.Field_004);
        const arch = normalizeNumericKey(k.archiveCode ?? k.ArchiveCode ?? k.Field_005);
        return fy && arch ? `${fy}|${arch}` : '';
      })
      .filter(Boolean)
  );
  let removedDeletedVouchers = 0;

  const sayanVoucherById = new Map();
  if (!effectiveReset) {
    for (const ev of existingSayanVouchers) {
      if (fyCode !== 'ALL') {
        const evFy = ev.sayanFiscalYear;
        if (evFy !== undefined && evFy !== null && normalizeNumericKey(evFy) !== normalizeNumericKey(fyCode)) continue;
      }
      if (deletedKeySet.size > 0) {
        const evKey = `${normalizeNumericKey(ev.sayanFiscalYear)}|${normalizeNumericKey(ev.archiveCode)}`;
        if (deletedKeySet.has(evKey) || deletedKeySet.has(ev.id)) {
          removedDeletedVouchers++;
          continue;
        }
      }
      sayanVoucherById.set(ev.id, ev);
    }
  }

  let addedVouchers = 0;
  let updatedVouchers = 0;
  for (const mv of mappedVouchers) {
    if (sayanVoucherById.has(mv.id)) updatedVouchers++;
    else addedVouchers++;
    sayanVoucherById.set(mv.id, mv);
  }

  const allMergedVouchers = [...manualVouchers, ...Array.from(sayanVoucherById.values())].sort(
    (a, b) => (Number(b.voucherNo || 0) - Number(a.voucherNo || 0)) || String(b.dateJalali || '').localeCompare(String(a.dateJalali || ''))
  );

  // Backfill authentic Persian titles from ACT_TBL_001/002/003 onto any existing voucher lines that previously had placeholder "معین 11101" titles
  if (moeinTitleMap.size > 0 || kolTitleMap.size > 0) {
    const realTitleByCode = new Map();
    for (const acc of erpState.chartOfAccounts || []) {
      const c = toEnDigits(safeTrim(acc?.code));
      const t = safeTrim(acc?.title);
      if (c && t && !isPlaceholderAccountTitle(t)) {
        realTitleByCode.set(c, t);
      }
    }
    if (realTitleByCode.size > 0) {
      for (const v of allMergedVouchers) {
        if (!Array.isArray(v?.lines)) continue;
        for (const ln of v.lines) {
          const ac = toEnDigits(safeTrim(ln?.accountCode));
          if (!ac) continue;
          const resolved = realTitleByCode.get(ac) || moeinTitleMap.get(ac) || kolTitleMap.get(ac);
          if (resolved && isPlaceholderAccountTitle(ln.accountTitle)) {
            ln.accountTitle = resolved;
          }
        }
      }
    }
  }

  erpState.vouchers = allMergedVouchers;

  const maxManualNo = manualVouchers.reduce((m, v) => Math.max(m, Number(v.voucherNo || 0)), 0);
  const maxSayanNo = Array.from(sayanVoucherById.values()).reduce((m, v) => Math.max(m, Number(v.voucherNo || 0)), 0);
  erpState.nextVoucherNo = Math.max(Number(erpState.nextVoucherNo || 1), maxManualNo + 1, maxSayanNo + 1, maxVoucherNoSeen + 1);

  // Merge supporting docs cleanly
  if (effectiveReset || mappedSupportingDocs.length > 0) {
    const existingSyp = Array.isArray(erpState.cutoverConfig.accountingSettings.supportingDocs)
      ? erpState.cutoverConfig.accountingSettings.supportingDocs
      : [];
    const manualSyp = existingSyp.filter(
      (d) => d && !String(d.id || '').startsWith('syp_sayan_') && d.createdBy !== 'SAYAN_MIRROR' && d.createdBy !== 'SAYAN_ACCOUNTING_SYNC'
    );
    const sypMap = new Map(
      effectiveReset
        ? []
        : existingSyp
            .filter((d) => d && (String(d.id || '').startsWith('syp_sayan_') || d.createdBy === 'SAYAN_MIRROR' || d.createdBy === 'SAYAN_ACCOUNTING_SYNC'))
            .map((d) => [d.id, d])
    );
    for (const nd of mappedSupportingDocs) sypMap.set(nd.id, nd);
    erpState.cutoverConfig.accountingSettings.supportingDocs = [...manualSyp, ...Array.from(sypMap.values())];
  }

  const maxPersistedHeaderId = Math.max(
    maxHeaderId,
    effectiveReset ? 0 : safeNum(erpState.cutoverConfig?.sayanAccountingLiveSync?.lastHeaderId, 0)
  );

  const kolCount = erpState.chartOfAccounts.filter((a) => a.level === 'KOL').length;
  const moeinCount = erpState.chartOfAccounts.filter((a) => a.level === 'MOEIN').length;
  const groupCount = erpState.chartOfAccounts.filter((a) => a.level === 'GROUP').length;

  erpState.cutoverConfig.sayanAccountingLiveSync = {
    ...(erpState.cutoverConfig.sayanAccountingLiveSync || {}),
    fiscalYear: fyCode,
    fiscalYearShamsi: activeShamsiYear || undefined,
    lastSyncAt: new Date().toISOString(),
    ...(effectiveReset ? { lastFreshResetAt: new Date().toISOString() } : {}),
    lastHeaderId: maxPersistedHeaderId,
    lastLineId: Math.max(maxLineId, effectiveReset ? 0 : safeNum(erpState.cutoverConfig?.sayanAccountingLiveSync?.lastLineId, 0)),
    totalVouchers: sayanVoucherById.size,
    totalVoucherLines: totalLinesConverted,
    totalAccounts: erpState.chartOfAccounts.length,
    kolAccountsCount: kolCount,
    moeinAccountsCount: moeinCount,
    voucherTypeCounts,
    sourceModuleCounts
  };

  return {
    fiscalYear: fyCode,
    fiscalYearShamsi: activeShamsiYear || undefined,
    incremental: Boolean(incremental),
    resetBeforeSync: effectiveReset,
    purgedOldCoaCount,
    purgedOldSayanVouchers,
    removedDeletedVouchers,
    skippedDeletedHeaders,
    rawHeadersFetched: act08Rows.length,
    rawLinesFetched: act09Rows.length,
    vouchersConvertedInBatch: mappedVouchers.length,
    addedVouchers,
    updatedVouchers,
    totalSayanVouchers: sayanVoucherById.size,
    totalVouchersInErp: erpState.vouchers.length,
    totalLinesConverted,
    totalDebitRials,
    totalCreditRials,
    groupAccountsCount: groupCount,
    kolAccountsCount: kolCount,
    moeinAccountsCount: moeinCount,
    totalAccounts: erpState.chartOfAccounts.length,
    supportingDocsConverted: mappedSupportingDocs.length,
    voucherTypeCounts,
    sourceModuleCounts,
    maxHeaderId: maxPersistedHeaderId
  };
};

/**
 * Live SQL importer: fetches 100% of Sayan Accounting tables (ACT_TBL_004..012 + GNR_TBL_001)
 * via polite keyset pagination (strictly READ-ONLY WITH (NOLOCK)) and converts into erpState.
 */
export const importSayanAccountingIntoErp = async ({
  db: dbArg = null,
  erpState,
  fiscalYear = null,
  incremental = false,
  sinceHeaderId = 0,
  resetBeforeSync = false
}) => {
  const db = dbArg || getDb();
  let fyCode = resolveFiscalYearCode(db, fiscalYear);

  // Step back 15 headers on incremental live sync to catch late edits/approvals
  const safeSinceId =
    incremental && Number.isFinite(Number(sinceHeaderId)) && Number(sinceHeaderId) > 15
      ? Number(sinceHeaderId) - 15
      : 0;

  // 1. Auto-resolve active Sayan Fiscal Year against real ACT_TBL_008 row counts so we NEVER query an empty Field_004!
  if (fyCode !== 'ALL' && !incremental && fiscalYear === null) {
    try {
      const fySummarySql = `
        SELECT
          Field_004 AS FyCode,
          COUNT(*) AS DocCount,
          MAX(Field_008) AS MaxDate
        FROM ACT_TBL_008 WITH (NOLOCK)
        WHERE ISNULL(Field_009, 0) <> 4
        GROUP BY Field_004
        ORDER BY Field_004 DESC
      `;
      const fyRows = await querySayanSafe(db, fySummarySql, 25000).catch(() => []);
      if (Array.isArray(fyRows) && fyRows.length > 0) {
        const targetShamsiYear = toEnDigits(safeTrim(erpState?.activeFiscalYear || ''));
        const hasDocsForCurrentFy = fyRows.some((r) => String(r.FyCode) === String(fyCode) && safeNum(r.DocCount, 0) > 0);
        if (!hasDocsForCurrentFy) {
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
              `[Sayan Accounting Sync] Auto-resolved active Sayan Field_004=${matchedFy} (configured=${fyCode} had 0 vouchers).`
            );
            fyCode = matchedFy;
          }
        }
      }
    } catch {
      // keep resolved fyCode
    }
  }

  const fyFilter08 = fyCode === 'ALL' ? '1=1' : `Field_004 = '${Number(fyCode)}'`;
  const fyFilter09 = fyCode === 'ALL' ? '1=1' : `Field_003 = '${Number(fyCode)}'`;

  // 2. Fetch authentic Chart of Accounts (ACT_TBL_001 Groups, ACT_TBL_002 Kol, ACT_TBL_003 Moein) + Tafsili (ACT_TBL_007) + Persons (GNR_TBL_001)
  //    Auto-heals even during incremental live sync if existing chartOfAccounts still contains placeholder titles ("معین 11101")!
  const hasPlaceholderCoaTitles = (erpState.chartOfAccounts || []).some((a) => isPlaceholderAccountTitle(a?.title));
  const needMasterFetch = !incremental || (erpState.chartOfAccounts || []).length < 20 || hasPlaceholderCoaTitles;
  let act01Rows = [];
  let act02Rows = [];
  let act03Rows = [];
  let act07Rows = [];
  let gnr01Rows = [];

  if (needMasterFetch) {
    const [r01, r02, r03] = await Promise.all([
      querySayanSafe(db, `SELECT * FROM ACT_TBL_001 WITH (NOLOCK)`, 25000).catch(() => []),
      querySayanSafe(db, `SELECT * FROM ACT_TBL_002 WITH (NOLOCK)`, 25000).catch(() => []),
      querySayanSafe(db, `SELECT * FROM ACT_TBL_003 WITH (NOLOCK)`, 30000).catch(() => [])
    ]);
    act01Rows = r01;
    act02Rows = r02;
    act03Rows = r03;

    await sleepMs(100);

    // Only re-fetch large ACT_TBL_007 / GNR_TBL_001 tables on full sync or when parties/tafsili are missing
    const needTafsilFetch = !incremental || (erpState.chartOfAccounts || []).length < 20 || (erpState.parties || []).length < 5;
    if (needTafsilFetch) {
      // Paginate ACT_TBL_007 & GNR_TBL_001 politely in case a company has > 3000 tafsilis/persons
      const fetchTablePaged = async (tableName, pageSize = 2500, maxPages = 20) => {
        const acc = [];
        let cursor = 0;
        for (let p = 0; p < maxPages; p++) {
          const rows = await querySayanSafe(
            db,
            `SELECT TOP ${pageSize} * FROM ${tableName} WITH (NOLOCK) WHERE CAST(Field_001 AS BIGINT) > ${cursor} ORDER BY CAST(Field_001 AS BIGINT) ASC`,
            30000
          ).catch(() => []);
          if (!rows.length) break;
          acc.push(...rows);
          const lastId = safeNum(rows[rows.length - 1]?.Field_001, 0);
          if (lastId <= cursor || rows.length < pageSize) break;
          cursor = lastId;
          await yieldEventLoop();
          await sleepMs(80);
        }
        return acc;
      };

      act07Rows = await fetchTablePaged('ACT_TBL_007', 2500, 20);
      gnr01Rows = await fetchTablePaged('GNR_TBL_001', 2500, 20);
    }
  }

  // 3. Keyset-paginated fetch of ACT_TBL_008 voucher headers
  const PAGE_SIZE_HEADERS = 1500;
  const MAX_HEADER_PAGES = 100; // up to 150,000 vouchers safely
  const allHeaders = [];
  let cursorHeaderId = safeSinceId;

  for (let page = 0; page < MAX_HEADER_PAGES; page++) {
    const sql = `
      SELECT TOP ${PAGE_SIZE_HEADERS}
        CAST(Field_001 AS BIGINT) AS HeaderId,
        RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(16)))) AS FyCode,
        RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS ArchiveCode,
        RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(64)))) AS VoucherNo,
        RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(64)))) AS SubCode,
        Field_008 AS DocDateTime,
        Field_009 AS ApprovalStatus,
        Field_010 AS VoucherType,
        RTRIM(LTRIM(CAST(Field_011 AS NVARCHAR(500)))) AS Description,
        Field_012 AS SourceModuleId,
        ISNULL(TRY_CAST(Field_014 AS FLOAT), 0) AS TotalDebit,
        ISNULL(TRY_CAST(Field_015 AS FLOAT), 0) AS TotalCredit,
        Field_017 AS CreatedAt
      FROM ACT_TBL_008 WITH (NOLOCK)
      WHERE ${fyFilter08}
        AND ISNULL(Field_009, 0) <> 4
        AND CAST(Field_001 AS BIGINT) > ${cursorHeaderId}
      ORDER BY CAST(Field_001 AS BIGINT) ASC
    `;
    const rows = await querySayanSafe(db, sql, 45000);
    if (!rows.length) break;
    allHeaders.push(...rows);
    const lastId = safeNum(rows[rows.length - 1]?.HeaderId, 0);
    if (lastId <= cursorHeaderId || rows.length < PAGE_SIZE_HEADERS) break;
    cursorHeaderId = lastId;
    await yieldEventLoop();
    await sleepMs(100);
  }

  // Also fetch deleted Sayan header keys (Field_009 = 4) during incremental sync so deleted vouchers never linger in Dalkam trial balance
  let deletedVoucherKeys = [];
  if (incremental) {
    const deletedRows = await querySayanSafe(
      db,
      `
        SELECT
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(16)))) AS FyCode,
          RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(64)))) AS ArchiveCode
        FROM ACT_TBL_008 WITH (NOLOCK)
        WHERE ${fyFilter08}
          AND ISNULL(Field_009, 0) = 4
      `,
      25000
    ).catch(() => []);
    if (Array.isArray(deletedRows) && deletedRows.length > 0) {
      deletedVoucherKeys = deletedRows.map((r) => ({
        fyCode: normalizeNumericKey(r.FyCode),
        archiveCode: normalizeNumericKey(r.ArchiveCode)
      })).filter((x) => x.fyCode && x.archiveCode);
    }
  }
  const hasDeletionsToPurge = deletedVoucherKeys.some((k) => {
    const targetId = `vch_sayan_${k.fyCode}_${k.archiveCode}`;
    return (erpState.vouchers || []).some(
      (v) => v && (v.id === targetId || (`${normalizeNumericKey(v.sayanFiscalYear)}|${normalizeNumericKey(v.archiveCode)}` === `${k.fyCode}|${k.archiveCode}`))
    );
  });

  const hasCoaHealPayload = hasPlaceholderCoaTitles && (act01Rows.length > 0 || act02Rows.length > 0 || act03Rows.length > 0);
  if (incremental && allHeaders.length === 0 && !hasCoaHealPayload && !hasDeletionsToPurge) {
    return {
      fiscalYear: fyCode,
      incremental: true,
      noChanges: true,
      rawHeadersFetched: 0,
      rawLinesFetched: 0,
      vouchersConvertedInBatch: 0,
      addedVouchers: 0,
      updatedVouchers: 0,
      removedDeletedVouchers: 0,
      totalSayanVouchers: (erpState.vouchers || []).filter((v) => String(v.id || '').startsWith('vch_sayan_') || v.sayanSource).length,
      totalAccounts: (erpState.chartOfAccounts || []).length,
      maxHeaderId: safeNum(sinceHeaderId, 0)
    };
  }

  // Determine exact archiveCode range for targeted incremental fetch vs full FY fetch
  const archiveNums = allHeaders
    .map((h) => parseInt(toEnDigits(safeTrim(h.ArchiveCode)), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  const minArchNum = archiveNums.length > 0 ? Math.min(...archiveNums) : 0;
  const maxArchNum = archiveNums.length > 0 ? Math.max(...archiveNums) : 0;
  const incrementalArchFilter =
    incremental && minArchNum > 0 && maxArchNum >= minArchNum
      ? ` AND TRY_CAST(Field_004 AS BIGINT) >= ${minArchNum} AND TRY_CAST(Field_004 AS BIGINT) <= ${maxArchNum}`
      : '';

  // 4. Keyset-paginated fetch of ACT_TBL_009 voucher lines
  const PAGE_SIZE_LINES = 3000;
  const MAX_LINE_PAGES = 200; // up to 600,000 lines safely
  const allLines = [];
  let cursorLineId = 0;

  if (allHeaders.length > 0) {
    for (let page = 0; page < MAX_LINE_PAGES; page++) {
      const sql = `
        SELECT TOP ${PAGE_SIZE_LINES}
          CAST(Field_001 AS BIGINT) AS LineId,
          RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS FyCode,
          RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(16)))) AS GroupCode,
          RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(32)))) AS KolCode,
          RTRIM(LTRIM(CAST(Field_007 AS NVARCHAR(32)))) AS MoeinCode,
          ISNULL(TRY_CAST(Field_009 AS FLOAT), 0) AS Debit,
          ISNULL(TRY_CAST(Field_010 AS FLOAT), 0) AS Credit,
          RTRIM(LTRIM(CAST(Field_011 AS NVARCHAR(500)))) AS Description,
          RTRIM(LTRIM(CAST(Field_012 AS NVARCHAR(128)))) AS RefKey,
          RTRIM(LTRIM(CAST(Field_013 AS NVARCHAR(128)))) AS TrackingNo,
          Field_014 AS TrackingDate,
          RTRIM(LTRIM(CAST(Field_015 AS NVARCHAR(300)))) AS TafsiliExpr,
          RTRIM(LTRIM(CAST(Field_018 AS NVARCHAR(300)))) AS TafsiliDisplay,
          TRY_CAST(Field_019 AS INT) AS RowSeq
        FROM ACT_TBL_009 WITH (NOLOCK)
        WHERE ${fyFilter09}${incrementalArchFilter}
          AND CAST(Field_001 AS BIGINT) > ${cursorLineId}
        ORDER BY CAST(Field_001 AS BIGINT) ASC
      `;
      const rows = await querySayanSafe(db, sql, 45000);
      if (!rows.length) break;
      allLines.push(...rows);
      const lastId = safeNum(rows[rows.length - 1]?.LineId, 0);
      if (lastId <= cursorLineId || rows.length < PAGE_SIZE_LINES) break;
      cursorLineId = lastId;
      await yieldEventLoop();
      await sleepMs(100);
    }
  }

  // 5. Keyset-paginated fetch of ACT_TBL_010 (multi-level tafsili dims) & ACT_TBL_012 (source module links)
  const allAct10 = [];
  const allAct12 = [];
  if (allHeaders.length > 0) {
    let cursor10 = 0;
    for (let page = 0; page < 120; page++) {
      const rows = await querySayanSafe(
        db,
        `
          SELECT TOP 4000
            CAST(Field_001 AS BIGINT) AS RowId,
            RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS FyCode,
            RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ArchiveCode,
            RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(32)))) AS ActRowId,
            RTRIM(LTRIM(CAST(Field_009 AS NVARCHAR(16)))) AS DimGroup,
            RTRIM(LTRIM(CAST(Field_010 AS NVARCHAR(64)))) AS DimCode
          FROM ACT_TBL_010 WITH (NOLOCK)
          WHERE ${fyFilter09}${incrementalArchFilter}
            AND CAST(Field_001 AS BIGINT) > ${cursor10}
          ORDER BY CAST(Field_001 AS BIGINT) ASC
        `,
        35000
      ).catch(() => []);
      if (!rows.length) break;
      allAct10.push(...rows);
      const lastId = safeNum(rows[rows.length - 1]?.RowId, 0);
      if (lastId <= cursor10 || rows.length < 4000) break;
      cursor10 = lastId;
      await yieldEventLoop();
      await sleepMs(80);
    }

    let cursor12 = 0;
    for (let page = 0; page < 40; page++) {
      const rows = await querySayanSafe(
        db,
        `
          SELECT TOP 3000
            CAST(Field_001 AS BIGINT) AS RowId,
            RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) AS FyCode,
            RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(64)))) AS ArchiveCode,
            RTRIM(LTRIM(CAST(Field_005 AS NVARCHAR(16)))) AS ModuleId,
            RTRIM(LTRIM(CAST(Field_006 AS NVARCHAR(64)))) AS SourceId
          FROM ACT_TBL_012 WITH (NOLOCK)
          WHERE ${fyFilter09}${incrementalArchFilter}
            AND CAST(Field_001 AS BIGINT) > ${cursor12}
          ORDER BY CAST(Field_001 AS BIGINT) ASC
        `,
        30000
      ).catch(() => []);
      if (!rows.length) break;
      allAct12.push(...rows);
      const lastId = safeNum(rows[rows.length - 1]?.RowId, 0);
      if (lastId <= cursor12 || rows.length < 3000) break;
      cursor12 = lastId;
      await yieldEventLoop();
      await sleepMs(80);
    }
  }

  // 6. Apply exact deterministic conversion into erpState
  return applySayanAccountingRowsToErpState({
    erpState,
    act01Rows,
    act02Rows,
    act03Rows,
    act07Rows,
    gnr01Rows,
    act08Rows: allHeaders,
    act09Rows: allLines,
    act10Rows: allAct10,
    act12Rows: allAct12,
    fyCode,
    incremental,
    resetBeforeSync,
    deletedVoucherKeys
  });
};

// =========================================================================
// LIVE INCREMENTAL AUTO-SYNC LOOP & SINGLE-FLIGHT CONCURRENCY LOCK
// =========================================================================
const DEFAULT_LIVE_CONFIG = {
  enabled: false,
  companyId: null,
  fiscalYear: null,
  intervalSeconds: 180,
  lastRunAt: null,
  lastSuccessAt: null,
  lastHeaderId: 0,
  lastAddedVouchers: 0,
  lastTotalVouchers: 0,
  lastTotalAccounts: 0,
  lastError: null
};

let liveTimerHandle = null;
let syncInFlight = false;
let syncInFlightStartedAt = null;
let registeredHooks = null;

export const getSayanAccountingLiveConfig = (dbArg = null) => {
  const db = dbArg || getDb();
  const saved = db?.settings?.sayanAccountingLiveConfig || {};
  return {
    ...DEFAULT_LIVE_CONFIG,
    ...saved,
    intervalSeconds: Math.max(30, Math.min(3600, safeNum(saved.intervalSeconds, DEFAULT_LIVE_CONFIG.intervalSeconds)))
  };
};

export const updateSayanAccountingLiveConfig = (patch = {}, dbArg = null) => {
  const db = dbArg || getDb();
  if (!db.settings) db.settings = {};
  const current = getSayanAccountingLiveConfig(db);
  const next = {
    ...current,
    ...patch,
    intervalSeconds: Math.max(
      30,
      Math.min(3600, safeNum(patch.intervalSeconds ?? current.intervalSeconds, DEFAULT_LIVE_CONFIG.intervalSeconds))
    )
  };
  db.settings.sayanAccountingLiveConfig = next;
  saveDb(db);
  rescheduleLiveLoop();
  return next;
};

export const getSayanAccountingLiveStatus = (dbArg = null) => {
  const cfg = getSayanAccountingLiveConfig(dbArg);
  return {
    ...cfg,
    syncInFlight,
    syncInFlightStartedAt,
    timerActive: Boolean(liveTimerHandle)
  };
};

export const runAccountingSyncWithLock = async ({
  companyId = null,
  fiscalYear = null,
  incremental = false,
  resetBeforeSync = false,
  enableLiveAfter = null,
  hooks = null
} = {}) => {
  const activeHooks = hooks || registeredHooks;
  if (!activeHooks?.loadCompanyState || !activeHooks?.persistCompanyState) {
    throw new Error('Accounting persistence hooks not initialized');
  }

  if (syncInFlight) {
    const elapsedSec = syncInFlightStartedAt ? Math.round((Date.now() - syncInFlightStartedAt) / 1000) : 0;
    return {
      alreadyRunning: true,
      elapsedSeconds: elapsedSec,
      liveStatus: getSayanAccountingLiveStatus()
    };
  }

  syncInFlight = true;
  syncInFlightStartedAt = Date.now();
  const db = getDb();
  const liveCfg = getSayanAccountingLiveConfig(db);
  const targetCompanyId = companyId || liveCfg.companyId || null;

  try {
    const loaded = await activeHooks.loadCompanyState(db, targetCompanyId);
    const { companyId: resolvedCompanyId, companyName, settingsCompany, erpState } = loaded;

    const sinceHeaderId = incremental
      ? Math.max(
          safeNum(liveCfg.lastHeaderId, 0),
          safeNum(erpState?.cutoverConfig?.sayanAccountingLiveSync?.lastHeaderId, 0)
        )
      : 0;

    const effectiveReset = Boolean(resetBeforeSync && !incremental);
    const summary = await importSayanAccountingIntoErp({
      db,
      erpState,
      fiscalYear: fiscalYear ?? liveCfg.fiscalYear ?? null,
      incremental,
      sinceHeaderId,
      resetBeforeSync: effectiveReset
    });

    const nextEnabled = enableLiveAfter !== null ? Boolean(enableLiveAfter) : liveCfg.enabled;
    erpState.cutoverConfig = erpState.cutoverConfig || {};
    erpState.cutoverConfig.sayanAccountingLiveSync = {
      ...(erpState.cutoverConfig.sayanAccountingLiveSync || {}),
      enabled: nextEnabled,
      companyId: resolvedCompanyId,
      fiscalYear: summary.fiscalYear,
      fiscalYearShamsi: summary.fiscalYearShamsi || erpState.cutoverConfig.sayanAccountingLiveSync?.fiscalYearShamsi,
      intervalSeconds: liveCfg.intervalSeconds,
      lastHeaderId: Math.max(safeNum(summary.maxHeaderId, 0), effectiveReset ? 0 : sinceHeaderId),
      lastSyncAt: new Date().toISOString()
    };

    let savedState = erpState;
    if (!summary.noChanges || enableLiveAfter !== null || effectiveReset) {
      savedState = await activeHooks.persistCompanyState({
        db,
        companyId: resolvedCompanyId,
        companyName,
        settingsCompany,
        erpState
      });
    }

    updateSayanAccountingLiveConfig(
      {
        enabled: nextEnabled,
        companyId: resolvedCompanyId,
        fiscalYear: summary.fiscalYear,
        lastRunAt: new Date().toISOString(),
        lastSuccessAt: new Date().toISOString(),
        lastHeaderId: Math.max(safeNum(summary.maxHeaderId, 0), effectiveReset ? 0 : sinceHeaderId),
        lastAddedVouchers: summary.addedVouchers || 0,
        lastTotalVouchers: summary.totalSayanVouchers || 0,
        lastTotalAccounts: summary.totalAccounts || 0,
        lastError: null
      },
      db
    );

    return {
      ...summary,
      companyId: resolvedCompanyId,
      companyName,
      liveSyncEnabled: nextEnabled,
      state: savedState
    };
  } catch (err) {
    try {
      updateSayanAccountingLiveConfig(
        {
          lastRunAt: new Date().toISOString(),
          lastError: String(err?.message || err || 'Unknown error').slice(0, 300)
        },
        db
      );
    } catch {
      // ignore config save error
    }
    throw err;
  } finally {
    syncInFlight = false;
    syncInFlightStartedAt = null;
  }
};

const ACCOUNTING_BOOT_GRACE_MS = 120000;
const ACCOUNTING_HEAP_GUARD_BYTES = 1800 * 1024 * 1024;
const accountingBootStartedAt = Date.now();

const rescheduleLiveLoop = () => {
  if (liveTimerHandle) {
    clearInterval(liveTimerHandle);
    liveTimerHandle = null;
  }
  if (!registeredHooks) return;
  const cfg = getSayanAccountingLiveConfig();
  if (!cfg.enabled) return;

  const intervalMs = Math.max(60, cfg.intervalSeconds || 180) * 1000;
  liveTimerHandle = setInterval(async () => {
    try {
      if (Date.now() - accountingBootStartedAt < ACCOUNTING_BOOT_GRACE_MS) return;
      if (globalThis._sayanHeavySyncActive && globalThis._sayanHeavySyncActive !== 'accounting') return;
      if (process.memoryUsage().heapUsed > ACCOUNTING_HEAP_GUARD_BYTES) return;
      const latestCfg = getSayanAccountingLiveConfig();
      if (!latestCfg.enabled || syncInFlight) return;
      globalThis._sayanHeavySyncActive = 'accounting';
      try {
        const res = await runAccountingSyncWithLock({
          companyId: latestCfg.companyId,
          fiscalYear: latestCfg.fiscalYear,
          incremental: true,
          resetBeforeSync: false,
          hooks: registeredHooks
        });
        if (!res?.noChanges && !res?.alreadyRunning) {
          console.log(
            `[Sayan Accounting Live Sync] +${res.addedVouchers || 0} new / ${res.updatedVouchers || 0} updated vouchers (Total=${res.totalSayanVouchers || 0}, COA=${res.totalAccounts || 0}).`
          );
        }
      } finally {
        if (globalThis._sayanHeavySyncActive === 'accounting') {
          globalThis._sayanHeavySyncActive = null;
        }
      }
    } catch (e) {
      console.warn('[Sayan Accounting Live Sync] tick failed:', e?.message || e);
    }
  }, intervalMs);

  if (typeof liveTimerHandle.unref === 'function') {
    liveTimerHandle.unref();
  }
};

export const registerAndStartSayanAccountingLiveLoop = (hooks) => {
  registeredHooks = hooks;
  rescheduleLiveLoop();
};

// =========================================================================
// LIVE READ-ONLY SAYAN TRIAL BALANCE RECONCILIATION & VOUCHER DIFF ENGINE
// Never hardcodes or copies Sayan figures — strictly compares authentic
// Dalkam ERP vouchers against live Sayan SQL (WITH (NOLOCK), DECIMAL sums).
// =========================================================================

const isErpOpeningVoucher = (v) => {
  if (!v) return false;
  const t = String(v.type || '').trim();
  if (t === 'OPENING_CUTOVER' || t === 'OPENING') return true;
  if (String(v.sayanVoucherTypeCode || '').trim() === '1') return true;
  return false;
};

const isErpClosingVoucher = (v) => {
  if (!v) return false;
  if (String(v.type || '').trim() === 'CLOSING') return true;
  const s = String(v.sayanVoucherTypeCode || '').trim();
  return s === '2' || s === '3';
};

const sumKolTotals = (rows = []) =>
  rows.reduce(
    (acc, r) => {
      acc.openingNetDebit += safeNum(r.openingNetDebit, 0);
      acc.openingNetCredit += safeNum(r.openingNetCredit, 0);
      acc.periodDebit += safeNum(r.periodDebit, 0);
      acc.periodCredit += safeNum(r.periodCredit, 0);
      acc.periodNetDebit += safeNum(r.periodNetDebit, 0);
      acc.periodNetCredit += safeNum(r.periodNetCredit, 0);
      acc.endingDebit += safeNum(r.endingDebit, 0);
      acc.endingCredit += safeNum(r.endingCredit, 0);
      return acc;
    },
    {
      openingNetDebit: 0,
      openingNetCredit: 0,
      periodDebit: 0,
      periodCredit: 0,
      periodNetDebit: 0,
      periodNetCredit: 0,
      endingDebit: 0,
      endingCredit: 0
    }
  );

/**
 * Pure deterministic Kol-level 8-column Trial Balance directly from Dalkam ERP vouchers & chartOfAccounts.
 * Mirrors computeKolTrialBalanceForReconcile in accountingUtils.ts exactly.
 */
export const computeDalkamKolTrialBalanceFromState = (
  erpState,
  { fiscalYear = null, dateFromJalali = '', dateToJalali = '', includeDrafts = false, includeClosing = true } = {}
) => {
  const accounts = Array.isArray(erpState?.chartOfAccounts) ? erpState.chartOfAccounts : [];
  const vouchers = Array.isArray(erpState?.vouchers) ? erpState.vouchers : [];
  const dateFrom = normalizeJalaliForCompare(dateFromJalali);
  const dateTo = normalizeJalaliForCompare(dateToJalali);
  const shamsiFy =
    fiscalYear && /^\d{4}$/.test(toEnDigits(safeTrim(fiscalYear)))
      ? toEnDigits(safeTrim(fiscalYear))
      : fiscalYear && Number.isInteger(Number(fiscalYear)) && Number(fiscalYear) >= 1 && Number(fiscalYear) <= 30
        ? getShamsiYearForFyCode(Number(fiscalYear))
        : null;

  const kolTitleMap = new Map();
  const knownKolSet = new Set();
  const moeinToKolMap = new Map();
  for (const a of accounts) {
    const code = toEnDigits(safeTrim(a?.code));
    if (!code) continue;
    if (a.level === 'KOL') {
      knownKolSet.add(code);
      if (a.title) kolTitleMap.set(code, safeTrim(a.title));
    } else if (a.level === 'MOEIN') {
      const parentCode = toEnDigits(safeTrim(a.parentCode));
      if (parentCode) moeinToKolMap.set(code, parentCode);
    }
  }

  const byKol = new Map();
  let voucherCount = 0;
  let openingVoucherCount = 0;
  let periodVoucherCount = 0;
  let unbalancedCount = 0;
  let sayanOriginVoucherCount = 0;
  let manualVoucherCount = 0;

  for (const v of vouchers) {
    if (!v) continue;
    if (!includeDrafts && v.status === 'DRAFT') continue;
    if (!includeClosing && isErpClosingVoucher(v)) continue;

    const vDate = normalizeJalaliForCompare(v.dateJalali);
    if (shamsiFy) {
      const vFy = toEnDigits(safeTrim(v.fiscalYear || (vDate ? vDate.slice(0, 4) : '')));
      if (vFy && vFy !== shamsiFy) continue;
    }
    if (dateTo && vDate && vDate > dateTo) continue;

    const isOpening = isErpOpeningVoucher(v) || Boolean(dateFrom && vDate && vDate < dateFrom);
    voucherCount++;
    if (isOpening) openingVoucherCount++;
    else periodVoucherCount++;
    if (v.sayanSource || String(v.id || '').startsWith('vch_sayan_')) sayanOriginVoucherCount++;
    else manualVoucherCount++;

    let vD = 0;
    let vC = 0;
    for (const ln of v.lines || []) {
      const rawCode = toEnDigits(safeTrim(ln?.accountCode));
      if (!rawCode) continue;
      const lineKolHint = toEnDigits(safeTrim(ln?.kolCode));
      const kolCode =
        (lineKolHint && knownKolSet.has(lineKolHint) ? lineKolHint : '') ||
        moeinToKolMap.get(rawCode) ||
        (knownKolSet.has(rawCode) ? rawCode : '') ||
        (rawCode.length >= 2 ? rawCode.slice(0, 2) : rawCode);

      const d = Math.round(safeNum(ln?.debit, 0));
      const c = Math.round(safeNum(ln?.credit, 0));
      vD += d;
      vC += c;

      const cur = byKol.get(kolCode) || {
        kolCode,
        title: kolTitleMap.get(kolCode) || `حساب کل ${kolCode}`,
        openD: 0,
        openC: 0,
        perD: 0,
        perC: 0
      };
      if (isOpening) {
        cur.openD += d;
        cur.openC += c;
      } else {
        cur.perD += d;
        cur.perC += c;
      }
      byKol.set(kolCode, cur);
    }
    if (Math.abs(vD - vC) > 1) unbalancedCount++;
  }

  const rows = Array.from(byKol.values())
    .map((x) => {
      const oNet = x.openD - x.openC;
      const pNet = x.perD - x.perC;
      const eNet = (x.openD + x.perD) - (x.openC + x.perC);
      return {
        kolCode: x.kolCode,
        title: x.title,
        openingNetDebit: oNet > 0 ? oNet : 0,
        openingNetCredit: oNet < 0 ? Math.abs(oNet) : 0,
        periodDebit: x.perD,
        periodCredit: x.perC,
        periodNetDebit: pNet > 0 ? pNet : 0,
        periodNetCredit: pNet < 0 ? Math.abs(pNet) : 0,
        endingDebit: eNet > 0 ? eNet : 0,
        endingCredit: eNet < 0 ? Math.abs(eNet) : 0
      };
    })
    .filter(
      (r) =>
        r.openingNetDebit > 0 ||
        r.openingNetCredit > 0 ||
        r.periodDebit > 0 ||
        r.periodCredit > 0 ||
        r.endingDebit > 0 ||
        r.endingCredit > 0
    )
    .sort((a, b) => a.kolCode.localeCompare(b.kolCode, 'en', { numeric: true }));

  const totals = sumKolTotals(rows);
  return {
    rows,
    totals,
    diagnostics: {
      voucherCount,
      openingVoucherCount,
      periodVoucherCount,
      unbalancedCount,
      sayanOriginVoucherCount,
      manualVoucherCount,
      isOpeningBalanced: Math.abs(totals.openingNetDebit - totals.openingNetCredit) <= 1,
      isPeriodBalanced: Math.abs(totals.periodDebit - totals.periodCredit) <= 1,
      isEndingBalanced: Math.abs(totals.endingDebit - totals.endingCredit) <= 1
    }
  };
};

/**
 * Fetches live, read-only 2-digit Kol 8-column Trial Balance directly from Sayan SQL Server.
 * Uses DECIMAL(28, 2) sums, includes ALL account groups (including 91, 92, 93), and matches
 * Sayan's own «تراز آزمایشی کل» report logic exactly.
 */
export const fetchSayanKolTrialBalance = async ({
  db: dbArg = null,
  fiscalYear = null,
  dateFromJalali = '',
  dateToJalali = '',
  includeClosing = true
} = {}) => {
  const db = dbArg || getDb();
  const fyCode = resolveFiscalYearCode(db, fiscalYear);
  if (fyCode === 'ALL') {
    throw new Error('برای تطبیق تراز کل سایان باید یک سال مالی مشخص انتخاب شود.');
  }

  const normFrom = normalizeJalaliForCompare(dateFromJalali);
  const normTo = normalizeJalaliForCompare(dateToJalali);
  const gregFrom = normFrom ? parseInputDateToGregorian(normFrom) : null;
  const gregTo = normTo ? parseInputDateToGregorian(normTo) : null;

  const toDateFilter = gregTo ? `AND CAST(h.Field_008 AS DATE) <= '${gregTo}'` : '';
  const closingFilter = includeClosing ? '' : `AND ISNULL(h.Field_010, 0) NOT IN (2, 3)`;
  const isOpeningExpr = gregFrom
    ? `(ISNULL(h.Field_010, 0) = 1 OR CAST(h.Field_008 AS DATE) < '${gregFrom}')`
    : `(ISNULL(h.Field_010, 0) = 1)`;

  const [kolMasterRows, aggRows, diagRows] = await Promise.all([
    querySayanSafe(db, `SELECT * FROM ACT_TBL_002 WITH (NOLOCK)`, 25000).catch(() => []),
    querySayanSafe(
      db,
      `
        SELECT
          RTRIM(LTRIM(CAST(l.Field_005 AS NVARCHAR(16)))) AS GroupCode,
          RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(32)))) AS KolCode,
          SUM(CASE WHEN ${isOpeningExpr} THEN ISNULL(TRY_CAST(l.Field_009 AS DECIMAL(28, 2)), 0) ELSE 0 END) AS OpenDebit,
          SUM(CASE WHEN ${isOpeningExpr} THEN ISNULL(TRY_CAST(l.Field_010 AS DECIMAL(28, 2)), 0) ELSE 0 END) AS OpenCredit,
          SUM(CASE WHEN NOT ${isOpeningExpr} THEN ISNULL(TRY_CAST(l.Field_009 AS DECIMAL(28, 2)), 0) ELSE 0 END) AS PeriodDebit,
          SUM(CASE WHEN NOT ${isOpeningExpr} THEN ISNULL(TRY_CAST(l.Field_010 AS DECIMAL(28, 2)), 0) ELSE 0 END) AS PeriodCredit
        FROM ACT_TBL_009 l WITH (NOLOCK)
        INNER JOIN ACT_TBL_008 h WITH (NOLOCK)
          ON h.Field_004 = l.Field_003
         AND RTRIM(LTRIM(CAST(h.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(l.Field_004 AS NVARCHAR(64))))
        WHERE h.Field_004 = ${Number(fyCode)}
          AND ISNULL(h.Field_009, 0) <> 4
          ${toDateFilter}
          ${closingFilter}
        GROUP BY
          RTRIM(LTRIM(CAST(l.Field_005 AS NVARCHAR(16)))),
          RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(32))))
      `,
      60000
    ),
    querySayanSafe(
      db,
      `
        SELECT
          COUNT(*) AS ActiveVoucherCount,
          SUM(CASE WHEN ${isOpeningExpr} THEN 1 ELSE 0 END) AS OpeningVoucherCount,
          SUM(CASE WHEN NOT ${isOpeningExpr} THEN 1 ELSE 0 END) AS PeriodVoucherCount,
          (SELECT COUNT(*) FROM ACT_TBL_008 d WITH (NOLOCK) WHERE d.Field_004 = ${Number(fyCode)} AND ISNULL(d.Field_009, 0) = 4) AS DeletedVoucherCount
        FROM ACT_TBL_008 h WITH (NOLOCK)
        WHERE h.Field_004 = ${Number(fyCode)}
          AND ISNULL(h.Field_009, 0) <> 4
          ${toDateFilter}
          ${closingFilter}
      `,
      30000
    ).catch(() => [])
  ]);

  const knownKolSet = new Set();
  const kolTitleMap = new Map();
  for (const r of kolMasterRows || []) {
    const grp = toEnDigits(safeTrim(r.Field_003));
    const kolSub = toEnDigits(safeTrim(r.Field_004));
    const title = pickFirstRealTitle(r, ['Field_005', 'Field_006', 'Field_007']);
    const { kolCode } = resolveSayanAccountHierarchyCodes(grp, kolSub, '', null);
    if (!kolCode) continue;
    knownKolSet.add(kolCode);
    if (title) kolTitleMap.set(kolCode, title);
  }

  const byKol = new Map();
  for (const r of aggRows || []) {
    const { kolCode } = resolveSayanAccountHierarchyCodes(r.GroupCode, r.KolCode, '', knownKolSet);
    if (!kolCode) continue;
    const cur = byKol.get(kolCode) || {
      kolCode,
      title: kolTitleMap.get(kolCode) || `حساب کل ${kolCode}`,
      openD: 0,
      openC: 0,
      perD: 0,
      perC: 0
    };
    cur.openD += Math.round(safeNum(r.OpenDebit, 0));
    cur.openC += Math.round(safeNum(r.OpenCredit, 0));
    cur.perD += Math.round(safeNum(r.PeriodDebit, 0));
    cur.perC += Math.round(safeNum(r.PeriodCredit, 0));
    byKol.set(kolCode, cur);
  }

  const rows = Array.from(byKol.values())
    .map((x) => {
      const oNet = x.openD - x.openC;
      const pNet = x.perD - x.perC;
      const eNet = (x.openD + x.perD) - (x.openC + x.perC);
      return {
        kolCode: x.kolCode,
        title: x.title,
        openingNetDebit: oNet > 0 ? oNet : 0,
        openingNetCredit: oNet < 0 ? Math.abs(oNet) : 0,
        periodDebit: x.perD,
        periodCredit: x.perC,
        periodNetDebit: pNet > 0 ? pNet : 0,
        periodNetCredit: pNet < 0 ? Math.abs(pNet) : 0,
        endingDebit: eNet > 0 ? eNet : 0,
        endingCredit: eNet < 0 ? Math.abs(eNet) : 0
      };
    })
    .filter(
      (r) =>
        r.openingNetDebit > 0 ||
        r.openingNetCredit > 0 ||
        r.periodDebit > 0 ||
        r.periodCredit > 0 ||
        r.endingDebit > 0 ||
        r.endingCredit > 0
    )
    .sort((a, b) => a.kolCode.localeCompare(b.kolCode, 'en', { numeric: true }));

  const totals = sumKolTotals(rows);
  const d0 = diagRows?.[0] || {};
  return {
    fiscalYear: fyCode,
    fiscalYearShamsi: getShamsiYearForFyCode(fyCode),
    dateFromJalali: normFrom || '',
    dateToJalali: normTo || '',
    includeClosing: Boolean(includeClosing),
    rows,
    totals,
    diagnostics: {
      activeVoucherCount: safeNum(d0.ActiveVoucherCount, 0),
      openingVoucherCount: safeNum(d0.OpeningVoucherCount, 0),
      periodVoucherCount: safeNum(d0.PeriodVoucherCount, 0),
      deletedVoucherCount: safeNum(d0.DeletedVoucherCount, 0),
      isOpeningBalanced: Math.abs(totals.openingNetDebit - totals.openingNetCredit) <= 1,
      isPeriodBalanced: Math.abs(totals.periodDebit - totals.periodCredit) <= 1,
      isEndingBalanced: Math.abs(totals.endingDebit - totals.endingCredit) <= 1
    }
  };
};

/**
 * Pure deterministic comparison between Dalkam ERP Kol Trial Balance and live Sayan Kol Trial Balance.
 */
export const compareKolTrialBalances = (dalkamResult, sayanResult) => {
  const dMap = new Map((dalkamResult?.rows || []).map((r) => [toEnDigits(safeTrim(r.kolCode)), r]));
  const sMap = new Map((sayanResult?.rows || []).map((r) => [toEnDigits(safeTrim(r.kolCode)), r]));
  const allCodes = Array.from(new Set([...dMap.keys(), ...sMap.keys()])).sort((a, b) =>
    a.localeCompare(b, 'en', { numeric: true })
  );

  const emptyRow = (kolCode) => ({
    kolCode,
    title: `حساب کل ${kolCode}`,
    openingNetDebit: 0,
    openingNetCredit: 0,
    periodDebit: 0,
    periodCredit: 0,
    periodNetDebit: 0,
    periodNetCredit: 0,
    endingDebit: 0,
    endingCredit: 0
  });

  const rows = [];
  let matchedAccountsCount = 0;
  let mismatchedAccountsCount = 0;
  let maxAbsDiffRials = 0;

  for (const kolCode of allCodes) {
    const d = dMap.get(kolCode) || emptyRow(kolCode);
    const s = sMap.get(kolCode) || emptyRow(kolCode);
    const diff = {
      openingNetDebit: d.openingNetDebit - s.openingNetDebit,
      openingNetCredit: d.openingNetCredit - s.openingNetCredit,
      periodDebit: d.periodDebit - s.periodDebit,
      periodCredit: d.periodCredit - s.periodCredit,
      periodNetDebit: d.periodNetDebit - s.periodNetDebit,
      periodNetCredit: d.periodNetCredit - s.periodNetCredit,
      endingDebit: d.endingDebit - s.endingDebit,
      endingCredit: d.endingCredit - s.endingCredit
    };
    const rowMaxDiff = Math.max(
      Math.abs(diff.openingNetDebit),
      Math.abs(diff.openingNetCredit),
      Math.abs(diff.periodDebit),
      Math.abs(diff.periodCredit),
      Math.abs(diff.periodNetDebit),
      Math.abs(diff.periodNetCredit),
      Math.abs(diff.endingDebit),
      Math.abs(diff.endingCredit)
    );
    if (rowMaxDiff > maxAbsDiffRials) maxAbsDiffRials = rowMaxDiff;
    const isMatched = rowMaxDiff <= 1;
    if (isMatched) matchedAccountsCount++;
    else mismatchedAccountsCount++;

    rows.push({
      kolCode,
      title: sMap.has(kolCode) ? s.title : d.title,
      inDalkam: dMap.has(kolCode),
      inSayan: sMap.has(kolCode),
      isMatched,
      maxAbsDiffRials: rowMaxDiff,
      dalkam: d,
      sayan: s,
      diff
    });
  }

  const dt = dalkamResult?.totals || sumKolTotals([]);
  const st = sayanResult?.totals || sumKolTotals([]);
  const totalsDiff = {
    openingNetDebit: dt.openingNetDebit - st.openingNetDebit,
    openingNetCredit: dt.openingNetCredit - st.openingNetCredit,
    periodDebit: dt.periodDebit - st.periodDebit,
    periodCredit: dt.periodCredit - st.periodCredit,
    periodNetDebit: dt.periodNetDebit - st.periodNetDebit,
    periodNetCredit: dt.periodNetCredit - st.periodNetCredit,
    endingDebit: dt.endingDebit - st.endingDebit,
    endingCredit: dt.endingCredit - st.endingCredit
  };

  return {
    isFullyMatched: mismatchedAccountsCount === 0,
    totalAccountsCompared: rows.length,
    matchedAccountsCount,
    mismatchedAccountsCount,
    maxAbsDiffRials,
    dalkamTotals: dt,
    sayanTotals: st,
    totalsDiff,
    dalkamDiagnostics: dalkamResult?.diagnostics || null,
    sayanDiagnostics: sayanResult?.diagnostics || null,
    rows
  };
};

/**
 * Voucher-by-voucher drill-down diff for a single Kol account (e.g., '13' or '93')
 * so accountants can see EXACT missing/extra/modified/misclassified vouchers between Dalkam and Sayan.
 */
export const fetchSayanKolVoucherDiff = async ({
  db: dbArg = null,
  fiscalYear = null,
  kolCode,
  dateFromJalali = '',
  dateToJalali = '',
  includeClosing = true,
  includeDrafts = false,
  erpState
} = {}) => {
  const db = dbArg || getDb();
  const fyCode = resolveFiscalYearCode(db, fiscalYear);
  if (fyCode === 'ALL') throw new Error('برای بررسی مغایرت اسناد یک حساب کل، سال مالی مشخص را انتخاب کنید.');
  const targetKol = toEnDigits(safeTrim(kolCode));
  if (!targetKol) throw new Error('کد حساب کل معتبر نیست.');

  const normFrom = normalizeJalaliForCompare(dateFromJalali);
  const normTo = normalizeJalaliForCompare(dateToJalali);
  const gregFrom = normFrom ? parseInputDateToGregorian(normFrom) : null;
  const gregTo = normTo ? parseInputDateToGregorian(normTo) : null;
  const toDateFilter = gregTo ? `AND CAST(h.Field_008 AS DATE) <= '${gregTo}'` : '';
  const closingFilter = includeClosing ? '' : `AND ISNULL(h.Field_010, 0) NOT IN (2, 3)`;

  const [kolMasterRows, sayanVoucherRows] = await Promise.all([
    querySayanSafe(db, `SELECT * FROM ACT_TBL_002 WITH (NOLOCK)`, 25000).catch(() => []),
    querySayanSafe(
      db,
      `
        SELECT
          RTRIM(LTRIM(CAST(h.Field_005 AS NVARCHAR(64)))) AS ArchiveCode,
          RTRIM(LTRIM(CAST(h.Field_006 AS NVARCHAR(64)))) AS VoucherNo,
          h.Field_008 AS DocDateTime,
          ISNULL(h.Field_010, 0) AS VoucherType,
          RTRIM(LTRIM(CAST(ISNULL(h.Field_011, '') AS NVARCHAR(240)))) AS Description,
          RTRIM(LTRIM(CAST(l.Field_005 AS NVARCHAR(16)))) AS GroupCode,
          RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(32)))) AS KolCode,
          SUM(ISNULL(TRY_CAST(l.Field_009 AS DECIMAL(28, 2)), 0)) AS Debit,
          SUM(ISNULL(TRY_CAST(l.Field_010 AS DECIMAL(28, 2)), 0)) AS Credit
        FROM ACT_TBL_009 l WITH (NOLOCK)
        INNER JOIN ACT_TBL_008 h WITH (NOLOCK)
          ON h.Field_004 = l.Field_003
         AND RTRIM(LTRIM(CAST(h.Field_005 AS NVARCHAR(64)))) = RTRIM(LTRIM(CAST(l.Field_004 AS NVARCHAR(64))))
        WHERE h.Field_004 = ${Number(fyCode)}
          AND ISNULL(h.Field_009, 0) <> 4
          ${toDateFilter}
          ${closingFilter}
        GROUP BY
          RTRIM(LTRIM(CAST(h.Field_005 AS NVARCHAR(64)))),
          RTRIM(LTRIM(CAST(h.Field_006 AS NVARCHAR(64)))),
          h.Field_008,
          ISNULL(h.Field_010, 0),
          RTRIM(LTRIM(CAST(ISNULL(h.Field_011, '') AS NVARCHAR(240)))),
          RTRIM(LTRIM(CAST(l.Field_005 AS NVARCHAR(16)))),
          RTRIM(LTRIM(CAST(l.Field_006 AS NVARCHAR(32))))
      `,
      60000
    )
  ]);

  const knownKolSet = new Set();
  for (const r of kolMasterRows || []) {
    const { kolCode: kc } = resolveSayanAccountHierarchyCodes(
      toEnDigits(safeTrim(r.Field_003)),
      toEnDigits(safeTrim(r.Field_004)),
      '',
      null
    );
    if (kc) knownKolSet.add(kc);
  }

  const sayanByArch = new Map();
  for (const r of sayanVoucherRows || []) {
    const { kolCode: kc } = resolveSayanAccountHierarchyCodes(r.GroupCode, r.KolCode, '', knownKolSet);
    if (kc !== targetKol) continue;
    const arch = normalizeNumericKey(r.ArchiveCode);
    if (!arch) continue;
    const { dateJalali } = formatDateTimeFromSayan(r.DocDateTime);
    const cur = sayanByArch.get(arch) || {
      archiveCode: arch,
      voucherNo: toEnDigits(safeTrim(r.VoucherNo)) || arch,
      dateJalali,
      voucherType: String(safeNum(r.VoucherType, 0)),
      description: safeTrim(r.Description),
      debit: 0,
      credit: 0
    };
    cur.debit += Math.round(safeNum(r.Debit, 0));
    cur.credit += Math.round(safeNum(r.Credit, 0));
    sayanByArch.set(arch, cur);
  }

  const accounts = Array.isArray(erpState?.chartOfAccounts) ? erpState.chartOfAccounts : [];
  const moeinToKol = new Map();
  const knownErpKol = new Set();
  for (const a of accounts) {
    const c = toEnDigits(safeTrim(a?.code));
    if (a.level === 'KOL') knownErpKol.add(c);
    else if (a.level === 'MOEIN' && a.parentCode) moeinToKol.set(c, toEnDigits(safeTrim(a.parentCode)));
  }

  const shamsiFy = getShamsiYearForFyCode(fyCode);
  const dalkamByArch = new Map();
  const manualOnly = [];
  for (const v of erpState?.vouchers || []) {
    if (!v) continue;
    if (!includeDrafts && v.status === 'DRAFT') continue;
    if (!includeClosing && isErpClosingVoucher(v)) continue;
    const vDate = normalizeJalaliForCompare(v.dateJalali);
    if (shamsiFy) {
      const vFy = toEnDigits(safeTrim(v.fiscalYear || (vDate ? vDate.slice(0, 4) : '')));
      if (vFy && vFy !== shamsiFy) continue;
    }
    if (normTo && vDate && vDate > normTo) continue;

    let dSum = 0;
    let cSum = 0;
    for (const ln of v.lines || []) {
      const rawCode = toEnDigits(safeTrim(ln?.accountCode));
      const hint = toEnDigits(safeTrim(ln?.kolCode));
      const kc =
        (hint && knownErpKol.has(hint) ? hint : '') ||
        moeinToKol.get(rawCode) ||
        (knownErpKol.has(rawCode) ? rawCode : '') ||
        (rawCode.length >= 2 ? rawCode.slice(0, 2) : rawCode);
      if (kc !== targetKol) continue;
      dSum += Math.round(safeNum(ln?.debit, 0));
      cSum += Math.round(safeNum(ln?.credit, 0));
    }
    if (dSum === 0 && cSum === 0) continue;

    const isSayan = Boolean(v.sayanSource || String(v.id || '').startsWith('vch_sayan_'));
    if (!isSayan) {
      manualOnly.push({
        voucherId: v.id,
        voucherNo: String(v.voucherNo || ''),
        dateJalali: vDate,
        description: safeTrim(v.description),
        debit: dSum,
        credit: cSum
      });
      continue;
    }
    const arch = normalizeNumericKey(v.archiveCode || String(v.id || '').split('_').pop());
    const cur = dalkamByArch.get(arch) || {
      archiveCode: arch,
      voucherNo: String(v.voucherNo || arch),
      dateJalali: vDate,
      voucherType: String(v.sayanVoucherTypeCode ?? (isErpOpeningVoucher(v) ? '1' : '0')),
      description: safeTrim(v.description),
      debit: 0,
      credit: 0
    };
    cur.debit += dSum;
    cur.credit += cSum;
    dalkamByArch.set(arch, cur);
  }

  const allArch = Array.from(new Set([...sayanByArch.keys(), ...dalkamByArch.keys()]));
  const diffs = [];
  for (const arch of allArch) {
    const s = sayanByArch.get(arch);
    const d = dalkamByArch.get(arch);
    if (s && !d) {
      diffs.push({ reason: 'MISSING_IN_DALKAM', label: 'در سایان هست ولی در دلکام نیست', archiveCode: arch, sayan: s, dalkam: null });
    } else if (!s && d) {
      diffs.push({ reason: 'EXTRA_IN_DALKAM', label: 'در دلکام هست ولی در سایان حذف/موجود نیست', archiveCode: arch, sayan: null, dalkam: d });
    } else if (s && d) {
      const amountDiff = Math.abs(s.debit - d.debit) > 1 || Math.abs(s.credit - d.credit) > 1;
      const typeDiff = (s.voucherType === '1') !== (d.voucherType === '1');
      const dateDiff = Boolean(gregFrom && ((s.dateJalali < normFrom) !== (d.dateJalali < normFrom)));
      if (amountDiff || typeDiff || dateDiff) {
        const reason = amountDiff ? 'AMOUNT_MISMATCH' : typeDiff ? 'OPENING_FLAG_MISMATCH' : 'DATE_BUCKET_MISMATCH';
        const label = amountDiff
          ? 'مغایرت مبلغ (سند در سایان ویرایش شده یا ناقص همگام شده)'
          : typeDiff
            ? 'اختلاف نوع سند (افتتاحیه / عادی)'
            : 'اختلاف بازه تاریخی (افتتاحیه / طی دوره)';
        diffs.push({ reason, label, archiveCode: arch, sayan: s, dalkam: d });
      }
    }
  }

  return {
    fiscalYear: fyCode,
    kolCode: targetKol,
    totalDiffVouchers: diffs.length,
    manualOnlyVouchersCount: manualOnly.length,
    diffs: diffs.slice(0, 150),
    manualOnlyVouchers: manualOnly.slice(0, 100)
  };
};
