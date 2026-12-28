import {
  ErpAccount,
  ErpAccountCategory,
  ErpAccountLayerConfig,
  ErpAccountLevel,
  ErpAccountingSettings,
  ErpParty,
  ErpProductionVoucher,
  ErpSupportingDoc,
  ErpTradeDoc,
  ErpTreasuryDoc,
  ErpVoucher,
  ErpVoucherLine,
  ErpVoucherType,
  ErpWarehouseDocument,
  IndustrialErpState,
  getTodayJalali
} from '../types';
import { printHtmlInPage } from '../../../utils/pdfGenerator';

export const DEFAULT_ACCOUNTING_LAYERS: ErpAccountLayerConfig[] = [
  { depth: 1, title: 'گروه حساب', codeLength: 1, isTafsilLayer: false, description: 'سطح کلان ترازنامه و سود و زیان (۱ تا ۹)' },
  { depth: 2, title: 'حساب کل', codeLength: 2, isTafsilLayer: false, description: 'سرفصل‌های دفتر کل استاندارد دارایی' },
  { depth: 3, title: 'حساب معین', codeLength: 4, isTafsilLayer: false, description: 'تفکیک عملیاتی هر حساب کل' },
  { depth: 4, title: 'تفصیل سطح ۱', codeLength: 6, isTafsilLayer: true, description: 'بانک‌ها، انبارها، اشخاص، خطوط تولید' },
  { depth: 5, title: 'زیرتفصیل سطح ۲', codeLength: 8, isTafsilLayer: true, description: 'شعب، دستگاه‌ها، قراردادها، مراکز هزینه فرعی' },
  { depth: 6, title: 'زیرتفصیل سطح ۳', codeLength: 10, isTafsilLayer: true, description: 'سطوح عمیق‌تر پروژه، پارت تولید و زیرمجموعه‌ها' }
];

export const DEFAULT_ACCOUNTING_SETTINGS: Required<
  Pick<
    ErpAccountingSettings,
    'layers' | 'allowEditFinalizedVoucher' | 'lockedFiscalYears' | 'autoVoucherEnabled' | 'defaultAccounts' | 'supportingDocs'
  >
> & { chartOfAccountsCustomized?: boolean } = {
  chartOfAccountsCustomized: false,
  layers: DEFAULT_ACCOUNTING_LAYERS,
  allowEditFinalizedVoucher: true,
  lockedFiscalYears: [],
  autoVoucherEnabled: {
    sales: true,
    purchase: true,
    warehouse: true,
    production: true,
    treasury: true,
    payroll: true
  },
  defaultAccounts: {
    cashBank: '1101',
    receivable: '1102',
    payable: '2101',
    inventoryRaw: '110301',
    inventoryFinished: '110303',
    wipProduction: '110302',
    salesRevenue: '5101',
    salesReturn: '5102',
    cogs: '6104',
    directMaterial: '6101',
    directLabor: '6102',
    factoryOverhead: '6103',
    adminExpense: '7101',
    vatReceivable: '1105',
    vatPayable: '2103',
    incomeSummary: '3103',
    retainedEarnings: '3102',
    openingClosing: '9101'
  },
  supportingDocs: []
};

export function getEffectiveAccountingSettings(erpState: IndustrialErpState): typeof DEFAULT_ACCOUNTING_SETTINGS {
  const saved = erpState.cutoverConfig?.accountingSettings;
  return {
    chartOfAccountsCustomized: Boolean(
      erpState.cutoverConfig?.chartOfAccountsCustomized || saved?.chartOfAccountsCustomized
    ),
    layers:
      Array.isArray(saved?.layers) && saved!.layers.length > 0
        ? saved!.layers
        : DEFAULT_ACCOUNTING_LAYERS,
    allowEditFinalizedVoucher:
      saved?.allowEditFinalizedVoucher !== undefined ? saved.allowEditFinalizedVoucher : true,
    lockedFiscalYears: Array.isArray(saved?.lockedFiscalYears) ? saved!.lockedFiscalYears : [],
    autoVoucherEnabled: {
      ...DEFAULT_ACCOUNTING_SETTINGS.autoVoucherEnabled,
      ...(saved?.autoVoucherEnabled || {})
    },
    defaultAccounts: {
      ...DEFAULT_ACCOUNTING_SETTINGS.defaultAccounts,
      ...(saved?.defaultAccounts || {})
    },
    supportingDocs: Array.isArray(saved?.supportingDocs) ? saved!.supportingDocs : []
  };
}

export const STANDARD_IRANIAN_INDUSTRIAL_COA: ErpAccount[] = [
  // 1 - Assets
  { id: 'std_1', code: '1', title: 'دارایی‌ها', level: 'GROUP', layerDepth: 1, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_10', code: '10', title: 'دارایی‌های جاری', level: 'KOL', parentCode: '1', layerDepth: 2, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_1101', code: '1101', title: 'موجودی نقد و بانک‌ها', level: 'MOEIN', parentCode: '10', layerDepth: 3, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_110101', code: '110101', title: 'بانک جاری عامل اصلی', level: 'TAFZILI', parentCode: '1101', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_110102', code: '110102', title: 'صندوق و تنخواه‌گردان کارخانه', level: 'TAFZILI', parentCode: '1101', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_1102', code: '1102', title: 'حساب‌ها و اسناد دریافتنی تجاری', level: 'MOEIN', parentCode: '10', layerDepth: 3, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_110201', code: '110201', title: 'بدهکاران تجاری (مشتریان)', level: 'TAFZILI', parentCode: '1102', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_110202', code: '110202', title: 'اسناد دریافتنی (چک‌های نزد صندوق/بانک)', level: 'TAFZILI', parentCode: '1102', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_1103', code: '1103', title: 'موجودی مواد و کالا', level: 'MOEIN', parentCode: '10', layerDepth: 3, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_110301', code: '110301', title: 'موجودی مواد اولیه و ملزومات تولید', level: 'TAFZILI', parentCode: '1103', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_110302', code: '110302', title: 'کالای در جریان ساخت (WIP)', level: 'TAFZILI', parentCode: '1103', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_110303', code: '110303', title: 'موجودی کالای ساخته‌شده (محصول نهایی)', level: 'TAFZILI', parentCode: '1103', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_110304', code: '110304', title: 'موجودی ضایعات قابل فروش', level: 'TAFZILI', parentCode: '1103', layerDepth: 4, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_1104', code: '1104', title: 'پیش‌پرداخت‌ها و سفارشات خرید', level: 'MOEIN', parentCode: '10', layerDepth: 3, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_1105', code: '1105', title: 'مالیات بر ارزش افزوده خرید (اعتبار مالیاتی)', level: 'MOEIN', parentCode: '10', layerDepth: 3, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_12', code: '12', title: 'دارایی‌های غیرجاری (ثابت مشهود)', level: 'KOL', parentCode: '1', layerDepth: 2, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_1201', code: '1201', title: 'ماشین‌آلات و تجهیزات خطوط تولید', level: 'MOEIN', parentCode: '12', layerDepth: 3, category: 'ASSET', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_1202', code: '1202', title: 'استهلاک انباشته دارایی‌های ثابت', level: 'MOEIN', parentCode: '12', layerDepth: 3, category: 'ASSET', nature: 'CREDIT', acceptsVoucher: true, isActive: true },

  // 2 - Liabilities
  { id: 'std_2', code: '2', title: 'بدهی‌ها', level: 'GROUP', layerDepth: 1, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_20', code: '20', title: 'بدهی‌های جاری', level: 'KOL', parentCode: '2', layerDepth: 2, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_2101', code: '2101', title: 'حساب‌ها و اسناد پرداختنی تجاری', level: 'MOEIN', parentCode: '20', layerDepth: 3, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_210101', code: '210101', title: 'بستانکاران تجاری (تامین‌کنندگان)', level: 'TAFZILI', parentCode: '2101', layerDepth: 4, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_210102', code: '210102', title: 'اسناد پرداختنی (چک‌های صادره)', level: 'TAFZILI', parentCode: '2101', layerDepth: 4, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: true, tafsilRequired: true, isActive: true },
  { id: 'acc_2102', code: '2102', title: 'سایر حساب‌های پرداختنی (حقوق، بیمه، مالیات)', level: 'MOEIN', parentCode: '20', layerDepth: 3, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_2103', code: '2103', title: 'مالیات بر ارزش افزوده فروش (بدهی مالیاتی)', level: 'MOEIN', parentCode: '20', layerDepth: 3, category: 'LIABILITY', nature: 'CREDIT', acceptsVoucher: true, isActive: true },

  // 3 - Equity
  { id: 'std_3', code: '3', title: 'حقوق صاحبان سهام و سرمایه', level: 'GROUP', layerDepth: 1, category: 'EQUITY', nature: 'CREDIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_30', code: '30', title: 'سرمایه و اندوخته‌ها', level: 'KOL', parentCode: '3', layerDepth: 2, category: 'EQUITY', nature: 'CREDIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_3101', code: '3101', title: 'سرمایه ثبت‌شده شرکت', level: 'MOEIN', parentCode: '30', layerDepth: 3, category: 'EQUITY', nature: 'CREDIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_3102', code: '3102', title: 'سود (زیان) انباشته', level: 'MOEIN', parentCode: '30', layerDepth: 3, category: 'EQUITY', nature: 'BOTH', acceptsVoucher: true, isActive: true },
  { id: 'acc_3103', code: '3103', title: 'خلاصه سود و زیان دوره مالی', level: 'MOEIN', parentCode: '30', layerDepth: 3, category: 'EQUITY', nature: 'BOTH', acceptsVoucher: true, isActive: true },

  // 5 - Revenue
  { id: 'std_5', code: '5', title: 'درآمدها و فروش', level: 'GROUP', layerDepth: 1, category: 'REVENUE', nature: 'CREDIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_50', code: '50', title: 'درآمد فروش محصولات و خدمات', level: 'KOL', parentCode: '5', layerDepth: 2, category: 'REVENUE', nature: 'CREDIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_5101', code: '5101', title: 'فروش ناخالص محصولات تولیدی', level: 'MOEIN', parentCode: '50', layerDepth: 3, category: 'REVENUE', nature: 'CREDIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_5102', code: '5102', title: 'برگشت از فروش و تخفیفات تجاری', level: 'MOEIN', parentCode: '50', layerDepth: 3, category: 'REVENUE', nature: 'DEBIT', acceptsVoucher: true, isActive: true },

  // 6 - Industrial Costing / COGS
  { id: 'std_6', code: '6', title: 'بهای تمام‌شده و حسابداری صنعتی', level: 'GROUP', layerDepth: 1, category: 'COGS', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_60', code: '60', title: 'بهای تمام‌شده تولید و فروش', level: 'KOL', parentCode: '6', layerDepth: 2, category: 'COGS', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_6101', code: '6101', title: 'مواد اولیه مستقیم مصرفی تولید', level: 'MOEIN', parentCode: '60', layerDepth: 3, category: 'COGS', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_6102', code: '6102', title: 'دستمزد مستقیم خطوط تولید', level: 'MOEIN', parentCode: '60', layerDepth: 3, category: 'COGS', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_6103', code: '6103', title: 'سربار ساخت و تولید کارخانه', level: 'MOEIN', parentCode: '60', layerDepth: 3, category: 'COGS', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_6104', code: '6104', title: 'بهای تمام‌شده کالای فروش‌رفته (COGS)', level: 'MOEIN', parentCode: '60', layerDepth: 3, category: 'COGS', nature: 'DEBIT', acceptsVoucher: true, isActive: true },

  // 7 - Operating & Admin Expenses
  { id: 'std_7', code: '7', title: 'هزینه‌های عملیاتی، اداری و فروش', level: 'GROUP', layerDepth: 1, category: 'EXPENSE', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_70', code: '70', title: 'هزینه‌های اداری، عمومی و توزیع', level: 'KOL', parentCode: '7', layerDepth: 2, category: 'EXPENSE', nature: 'DEBIT', acceptsVoucher: false, isActive: true },
  { id: 'acc_7101', code: '7101', title: 'هزینه‌های اداری، حقوق ستاد و عمومی', level: 'MOEIN', parentCode: '70', layerDepth: 3, category: 'EXPENSE', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_7102', code: '7102', title: 'هزینه‌های فروش، حمل و بازاریابی', level: 'MOEIN', parentCode: '70', layerDepth: 3, category: 'EXPENSE', nature: 'DEBIT', acceptsVoucher: true, isActive: true },
  { id: 'acc_7103', code: '7103', title: 'هزینه استهلاک ماشین‌آلات و اموال', level: 'MOEIN', parentCode: '70', layerDepth: 3, category: 'EXPENSE', nature: 'DEBIT', acceptsVoucher: true, isActive: true },

  // 9 - Disciplinary / Opening-Closing
  { id: 'std_9', code: '9', title: 'حساب‌های انتظامی و کنترلی پایان دوره', level: 'GROUP', layerDepth: 1, category: 'DISCIPLINARY', nature: 'BOTH', acceptsVoucher: false, isActive: true },
  { id: 'acc_90', code: '90', title: 'حساب‌های افتتاحیه، اختتامیه و تضامین', level: 'KOL', parentCode: '9', layerDepth: 2, category: 'DISCIPLINARY', nature: 'BOTH', acceptsVoucher: false, isActive: true },
  { id: 'acc_9101', code: '9101', title: 'تراز افتتاحیه و اختتامیه دوره مالی', level: 'MOEIN', parentCode: '90', layerDepth: 3, category: 'DISCIPLINARY', nature: 'BOTH', acceptsVoucher: true, isActive: true }
];

export const VOUCHER_TYPE_META: Record<
  ErpVoucherType,
  { label: string; shortLabel: string; accent: string }
> = {
  GENERAL: { label: 'سند عمومی (روزانه)', shortLabel: 'عمومی', accent: 'text-slate-700 dark:text-slate-200' },
  AUTO_FINANCIAL: { label: 'سند اتوماتیک مالی', shortLabel: 'اتوماتیک مالی', accent: 'text-indigo-700 dark:text-indigo-300' },
  PRODUCTION: { label: 'سند تولید و صنعتی', shortLabel: 'تولید / صنعتی', accent: 'text-orange-700 dark:text-orange-300' },
  WAREHOUSE: { label: 'سند حسابداری انبار', shortLabel: 'انبار', accent: 'text-teal-700 dark:text-teal-300' },
  SALES: { label: 'سند فروش', shortLabel: 'فروش', accent: 'text-emerald-700 dark:text-emerald-300' },
  PURCHASE: { label: 'سند خرید', shortLabel: 'خرید', accent: 'text-blue-700 dark:text-blue-300' },
  TREASURY: { label: 'سند خزانه‌داری و بانک', shortLabel: 'خزانه', accent: 'text-cyan-700 dark:text-cyan-300' },
  PAYROLL: { label: 'سند حقوق و دستمزد', shortLabel: 'حقوق', accent: 'text-purple-700 dark:text-purple-300' },
  RETURN: { label: 'سند برگشت از فروش / خرید', shortLabel: 'برگشتی', accent: 'text-amber-700 dark:text-amber-300' },
  OPENING_CUTOVER: { label: 'سند افتتاحیه', shortLabel: 'افتتاحیه', accent: 'text-sky-700 dark:text-sky-300' },
  CLOSING: { label: 'سند اختتامیه و بستن حساب', shortLabel: 'اختتامیه', accent: 'text-rose-700 dark:text-rose-300' },
  ADJUSTMENT: { label: 'سند اصلاحی و تسهیم', shortLabel: 'اصلاحی / تسهیم', accent: 'text-violet-700 dark:text-violet-300' }
};

export const VOUCHER_STATUS_META: Record<
  ErpVoucher['status'],
  { label: string; textClass: string }
> = {
  DRAFT: { label: 'پیش‌نویس', textClass: 'text-amber-700 dark:text-amber-300' },
  TEMPORARY: { label: 'موقت', textClass: 'text-blue-700 dark:text-blue-300' },
  FINALIZED: { label: 'قطعی', textClass: 'text-emerald-700 dark:text-emerald-300' }
};

export const ACCOUNT_CATEGORY_META: Record<ErpAccountCategory, { label: string; defaultNature: ErpAccount['nature'] }> = {
  ASSET: { label: 'دارایی (ترازنامه‌ای)', defaultNature: 'DEBIT' },
  LIABILITY: { label: 'بدهی (ترازنامه‌ای)', defaultNature: 'CREDIT' },
  EQUITY: { label: 'حقوق صاحبان سهام (ترازنامه‌ای)', defaultNature: 'CREDIT' },
  REVENUE: { label: 'درآمد و فروش (سود و زیانی)', defaultNature: 'CREDIT' },
  COGS: { label: 'بهای تمام‌شده و تولید صنعتی', defaultNature: 'DEBIT' },
  EXPENSE: { label: 'هزینه عملیاتی و اداری', defaultNature: 'DEBIT' },
  DISCIPLINARY: { label: 'انتظامی / افتتاحیه و اختتامیه', defaultNature: 'BOTH' }
};

export const PARTY_TYPE_META: Record<ErpParty['type'], { label: string }> = {
  GROUP: { label: 'سرفصل / گروه تفصیل' },
  CUSTOMER: { label: 'مشتری / خریدار' },
  SUPPLIER: { label: 'تامین‌کننده / فروشنده' },
  COST_CENTER: { label: 'مرکز هزینه / خط تولید' },
  PERSONNEL: { label: 'پرسنل / کارمند' },
  BANK: { label: 'بانک / صندوق / تنخواه' },
  PROJECT: { label: 'پروژه / قرارداد' },
  PRODUCT: { label: 'کالا / محصول / پارت' },
  OTHER: { label: 'سایر تفصیلی‌ها' }
};

export const SUPPORTING_DOC_TYPE_META: Record<ErpSupportingDoc['docType'], { label: string }> = {
  INVOICE: { label: 'فاکتور فروش / خرید' },
  BANK_RECEIPT: { label: 'فیش / رسید بانکی و چک' },
  CONTRACT: { label: 'قرارداد و الحاقیه' },
  WAYBILL: { label: 'بارنامه و قبض باسکول' },
  PAYSLIP: { label: 'لیست حقوق و بیمه' },
  TAX_BILL: { label: 'اظهارنامه / قبض مالیاتی' },
  OTHER: { label: 'سایر اسناد مثبته' }
};

export function inferAccountCategory(account: Partial<ErpAccount>): ErpAccountCategory {
  if (account.category) return account.category;
  const code = String(account.code || '').trim();
  if (code.startsWith('1')) return 'ASSET';
  if (code.startsWith('2')) return 'LIABILITY';
  if (code.startsWith('3')) return 'EQUITY';
  if (code.startsWith('4') || code.startsWith('5')) return 'REVENUE';
  if (code.startsWith('6')) return 'COGS';
  if (code.startsWith('7') || code.startsWith('8')) return 'EXPENSE';
  return 'DISCIPLINARY';
}

export function inferAccountDepth(account: ErpAccount, byCode: Map<string, ErpAccount>, byId: Map<string, ErpAccount>): number {
  if (typeof account.layerDepth === 'number' && account.layerDepth >= 1) return account.layerDepth;
  let depth = 1;
  let curr: ErpAccount | undefined = account;
  const visited = new Set<string>([account.id]);
  while (curr && (curr.parentId || curr.parentCode)) {
    const parent =
      (curr.parentId ? byId.get(curr.parentId) : undefined) ||
      (curr.parentCode ? byCode.get(curr.parentCode) : undefined);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    depth++;
    curr = parent;
    if (depth > 30) break;
  }
  if (depth === 1) {
    if (account.level === 'KOL') return 2;
    if (account.level === 'MOEIN') return 3;
    if (account.level === 'TAFZILI') return 4;
    if (account.level === 'SUB_TAFZILI') return 5;
  }
  return depth;
}

export function levelFromDepth(depth: number): ErpAccountLevel {
  if (depth <= 1) return 'GROUP';
  if (depth === 2) return 'KOL';
  if (depth === 3) return 'MOEIN';
  if (depth === 4) return 'TAFZILI';
  return 'SUB_TAFZILI';
}

export function getLevelDisplayTitle(
  account: ErpAccount,
  depth: number,
  layers: ErpAccountLayerConfig[] = DEFAULT_ACCOUNTING_LAYERS
): string {
  if (account.layerTitle) return account.layerTitle;
  const matched = layers.find(l => l.depth === depth);
  if (matched) return matched.title;
  if (depth <= 1) return 'گروه حساب';
  if (depth === 2) return 'حساب کل';
  if (depth === 3) return 'حساب معین';
  if (depth === 4) return 'تفصیل سطح ۱';
  return `زیرتفصیل سطح ${depth - 3}`;
}

export interface AccountTreeNode {
  account: ErpAccount;
  depth: number;
  children: AccountTreeNode[];
}

export function buildAccountTree(accounts: ErpAccount[]): AccountTreeNode[] {
  const sorted = [...(accounts || [])].sort((a, b) =>
    String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
  );
  const byId = new Map<string, ErpAccount>();
  const byCode = new Map<string, ErpAccount>();
  for (const acc of sorted) {
    byId.set(acc.id, acc);
    if (acc.code) byCode.set(acc.code, acc);
  }

  const nodeMap = new Map<string, AccountTreeNode>();
  for (const acc of sorted) {
    nodeMap.set(acc.id, { account: acc, depth: 1, children: [] });
  }

  const roots: AccountTreeNode[] = [];
  for (const acc of sorted) {
    const node = nodeMap.get(acc.id)!;
    let parent: ErpAccount | undefined;
    if (acc.parentId && acc.parentId !== acc.id) {
      parent = byId.get(acc.parentId);
    }
    if (!parent && acc.parentCode && acc.parentCode !== acc.code) {
      parent = byCode.get(acc.parentCode);
    }

    // Cycle check before attaching
    let isCycle = false;
    let cursor = parent;
    const seen = new Set<string>([acc.id]);
    while (cursor) {
      if (seen.has(cursor.id)) {
        isCycle = true;
        break;
      }
      seen.add(cursor.id);
      cursor =
        (cursor.parentId ? byId.get(cursor.parentId) : undefined) ||
        (cursor.parentCode ? byCode.get(cursor.parentCode) : undefined);
    }

    if (parent && !isCycle && nodeMap.has(parent.id)) {
      nodeMap.get(parent.id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignDepth = (nodes: AccountTreeNode[], depth: number) => {
    for (const n of nodes) {
      n.depth = depth;
      assignDepth(n.children, depth + 1);
    }
  };
  assignDepth(roots, 1);
  return roots;
}

export function getDescendantAccountIds(rootId: string, accounts: ErpAccount[]): Set<string> {
  const tree = buildAccountTree(accounts);
  const result = new Set<string>();
  const collect = (node: AccountTreeNode) => {
    result.add(node.account.id);
    for (const c of node.children) collect(c);
  };
  const findAndCollect = (nodes: AccountTreeNode[]): boolean => {
    for (const n of nodes) {
      if (n.account.id === rootId) {
        collect(n);
        return true;
      }
      if (findAndCollect(n.children)) return true;
    }
    return false;
  };
  findAndCollect(tree);
  return result;
}

export function getAccountBreadcrumb(account: ErpAccount, accounts: ErpAccount[]): string {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const byCode = new Map(accounts.map(a => [a.code, a]));
  const parts: string[] = [];
  let curr: ErpAccount | undefined = account;
  const seen = new Set<string>();
  while (curr && !seen.has(curr.id)) {
    seen.add(curr.id);
    parts.unshift(`${curr.code} ${curr.title}`);
    curr =
      (curr.parentId ? byId.get(curr.parentId) : undefined) ||
      (curr.parentCode ? byCode.get(curr.parentCode) : undefined);
  }
  return parts.join(' / ');
}

export function suggestNextChildCode(
  parent: ErpAccount | null,
  allAccounts: ErpAccount[],
  layers: ErpAccountLayerConfig[] = DEFAULT_ACCOUNTING_LAYERS
): string {
  if (!parent) {
    const rootNums = allAccounts
      .filter(a => !a.parentCode && !a.parentId)
      .map(a => parseInt(a.code, 10))
      .filter(n => Number.isFinite(n));
    return String((rootNums.length > 0 ? Math.max(...rootNums) : 0) + 1);
  }
  const siblings = allAccounts.filter(
    a => a.parentId === parent.id || (!a.parentId && a.parentCode === parent.code)
  );
  const nextDepth = (parent.layerDepth || 1) + 1;
  const layerCfg = layers.find(l => l.depth === nextDepth);
  const parentLen = parent.code.length;
  const padWidth = layerCfg && layerCfg.codeLength > parentLen ? Math.min(4, layerCfg.codeLength - parentLen) : 2;

  let maxSuffix = 0;
  const parentCodeStr = String(parent.code || '');
  for (const s of siblings) {
    const sCode = String(s?.code || '');
    if (parentCodeStr && sCode.startsWith(parentCodeStr)) {
      const tail = sCode.slice(parentCodeStr.length).replace(/[^0-9]/g, '');
      const num = parseInt(tail, 10);
      if (Number.isFinite(num) && num > maxSuffix) maxSuffix = num;
    }
  }
  const used = new Set(allAccounts.map(a => a.code));
  let candidateNum = maxSuffix + 1;
  while (candidateNum < 99999) {
    const candidate = `${parent.code}${String(candidateNum).padStart(padWidth, '0')}`;
    if (!used.has(candidate)) return candidate;
    candidateNum++;
  }
  return `${parent.code}${Date.now().toString().slice(-3)}`;
}

// --- Unlimited-Depth Tafsil & Sub-Tafsil Tree ---
export interface TafsilTreeNode {
  party: ErpParty;
  depth: number;
  children: TafsilTreeNode[];
}

export function buildTafsilTree(parties: ErpParty[]): TafsilTreeNode[] {
  const sorted = [...(parties || [])].sort((a, b) =>
    String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
  );
  const byId = new Map<string, ErpParty>();
  const byCode = new Map<string, ErpParty>();
  for (const p of sorted) {
    byId.set(p.id, p);
    if (p.code) byCode.set(p.code, p);
  }
  const nodeMap = new Map<string, TafsilTreeNode>();
  for (const p of sorted) {
    nodeMap.set(p.id, { party: p, depth: 1, children: [] });
  }

  const roots: TafsilTreeNode[] = [];
  for (const p of sorted) {
    const node = nodeMap.get(p.id)!;
    let parent: ErpParty | undefined;
    if (p.parentId && p.parentId !== p.id) parent = byId.get(p.parentId);
    if (!parent && p.parentCode && p.parentCode !== p.code) parent = byCode.get(p.parentCode);

    let isCycle = false;
    let cur = parent;
    const seen = new Set<string>([p.id]);
    while (cur) {
      if (seen.has(cur.id)) {
        isCycle = true;
        break;
      }
      seen.add(cur.id);
      cur =
        (cur.parentId ? byId.get(cur.parentId) : undefined) ||
        (cur.parentCode ? byCode.get(cur.parentCode) : undefined);
    }

    if (parent && !isCycle && nodeMap.has(parent.id)) {
      nodeMap.get(parent.id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignDepth = (nodes: TafsilTreeNode[], depth: number) => {
    for (const n of nodes) {
      n.depth = depth;
      assignDepth(n.children, depth + 1);
    }
  };
  assignDepth(roots, 1);
  return roots;
}

export function getTafsilFullPath(party: ErpParty, allParties: ErpParty[]): string {
  const byId = new Map(allParties.map(p => [p.id, p]));
  const byCode = new Map(allParties.map(p => [p.code, p]));
  const parts: string[] = [];
  let cur: ErpParty | undefined = party;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name);
    cur =
      (cur.parentId ? byId.get(cur.parentId) : undefined) ||
      (cur.parentCode ? byCode.get(cur.parentCode) : undefined);
  }
  return parts.join(' / ');
}

export function getDescendantTafsilIds(rootId: string, parties: ErpParty[]): Set<string> {
  const tree = buildTafsilTree(parties);
  const result = new Set<string>();
  const collect = (node: TafsilTreeNode) => {
    result.add(node.party.id);
    for (const c of node.children) collect(c);
  };
  const find = (nodes: TafsilTreeNode[]): boolean => {
    for (const n of nodes) {
      if (n.party.id === rootId) {
        collect(n);
        return true;
      }
      if (find(n.children)) return true;
    }
    return false;
  };
  find(tree);
  return result;
}

export function suggestNextTafsilCode(parent: ErpParty | null, allParties: ErpParty[]): string {
  const used = new Set(allParties.map(p => p.code));
  if (!parent) {
    let n = 1001;
    while (used.has(String(n))) n++;
    return String(n);
  }
  const siblings = allParties.filter(
    p => p.parentId === parent.id || (!p.parentId && p.parentCode === parent.code)
  );
  let maxTail = 0;
  const parentCodeStr = String(parent.code || '');
  for (const s of siblings) {
    const sCode = String(s?.code || '');
    if (parentCodeStr && sCode.startsWith(parentCodeStr)) {
      const tail = parseInt(sCode.slice(parentCodeStr.length).replace(/[^0-9]/g, ''), 10);
      if (Number.isFinite(tail) && tail > maxTail) maxTail = tail;
    }
  }
  let idx = maxTail + 1;
  while (idx < 99999) {
    const candidate = `${parent.code}${String(idx).padStart(2, '0')}`;
    if (!used.has(candidate)) return candidate;
    idx++;
  }
  return `${parent.code}${Date.now().toString().slice(-3)}`;
}

// --- Balances, Trial Balance & Financial Statements ---
export interface TrialBalanceRow {
  accountId: string;
  code: string;
  title: string;
  level: ErpAccountLevel;
  depth: number;
  category: ErpAccountCategory;
  /** Raw accumulated opening debit (before per-row netting) */
  openingDebit: number;
  /** Raw accumulated opening credit (before per-row netting) */
  openingCredit: number;
  /** Sayan-aligned net opening debit (ابتدای دوره - مانده بدهکار) */
  openingNetDebit: number;
  /** Sayan-aligned net opening credit (ابتدای دوره - مانده بستانکار) */
  openingNetCredit: number;
  /** Gross period debit turnover (طی دوره - گردش بدهکار) */
  periodDebit: number;
  /** Gross period credit turnover (طی دوره - گردش بستانکار) */
  periodCredit: number;
  /** Sayan-aligned net period debit balance (طی دوره - مانده بدهکار) */
  periodNetDebit: number;
  /** Sayan-aligned net period credit balance (طی دوره - مانده بستانکار) */
  periodNetCredit: number;
  /** Cumulative gross debit (opening + period) */
  totalDebit: number;
  /** Cumulative gross credit (opening + period) */
  totalCredit: number;
  /** Ending net debit balance (پایان دوره - مانده بدهکار) */
  endingDebit: number;
  /** Ending net credit balance (پایان دوره - مانده بستانکار) */
  endingCredit: number;
  hasChildren: boolean;
}

function toAsciiDigits(input: string): string {
  return String(input || '')
    .replace(/[\u06F0-\u06F9]/g, ch => String(ch.charCodeAt(0) - 0x06F0))
    .replace(/[\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) - 0x0660));
}

export function normalizeJalaliForCompare(input?: string | null): string {
  const clean = toAsciiDigits(String(input || '').trim()).replace(/-/g, '/');
  const m = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return '';
  return `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}`;
}

export function isOpeningVoucher(v?: Partial<ErpVoucher> | null): boolean {
  if (!v) return false;
  const vType = String(v.type || '').trim();
  if (vType === 'OPENING_CUTOVER' || vType === 'OPENING') return true;
  if (String(v.sayanVoucherTypeCode || '').trim() === '1') return true;
  return false;
}

export function isClosingVoucher(v?: Partial<ErpVoucher> | null): boolean {
  if (!v) return false;
  if (String(v.type || '').trim() === 'CLOSING') return true;
  const sCode = String(v.sayanVoucherTypeCode || '').trim();
  return sCode === '2' || sCode === '3';
}

function inferSayanOrStandardCategory(
  code: string,
  title: string,
  isSayanCoding: boolean
): ErpAccountCategory {
  if (!isSayanCoding) return inferAccountCategory({ code });
  const c = toAsciiDigits(String(code || '').trim());
  const t = String(title || '').replace(/\u064A/g, '\u06CC').replace(/\u0643/g, '\u06A9');
  // Trust authoritative Sayan group digits (1..9) first so Balance Sheet accounts
  // like "حساب‌های دریافتنی فروش", "پیش‌پرداخت هزینه", or "هزینه‌های پرداختنی" never pollute P&L.
  switch (c.charAt(0)) {
    case '1':
    case '2':
      return 'ASSET';
    case '3':
    case '4':
      return 'LIABILITY';
    case '5':
      return 'EQUITY';
    case '6':
      return 'REVENUE';
    case '7':
      return 'COGS';
    case '8':
      return 'EXPENSE';
    case '9':
      return 'DISCIPLINARY';
    default:
      break;
  }
  if (t.includes('انتظامی')) return 'DISCIPLINARY';
  if (t.includes('بهای تمام')) return 'COGS';
  if (t.includes('حقوق صاحبان سهام') || t.includes('سرمایه و اندوخته')) return 'EQUITY';
  if (t.includes('پیش پرداخت') || t.includes('دریافتنی')) return 'ASSET';
  if (t.includes('پیش دریافت') || t.includes('پرداختنی')) return 'LIABILITY';
  if (t.includes('درآمد') || t.includes('فروش')) return 'REVENUE';
  if (t.includes('هزینه')) return 'EXPENSE';
  if (t.includes('بدهی')) return 'LIABILITY';
  if (t.includes('دارایی') || t.includes('دارائی')) return 'ASSET';
  return 'ASSET';
}

export function isPlaceholderOrCodeAccountTitle(title?: string | null): boolean {
  const t = String(title || '').trim();
  if (!t) return true;
  if (/^\d[\d\-_.\s]*$/.test(toAsciiDigits(t))) return true;
  return /^(حساب|معین|حساب معین|حساب کل|گروه حساب|گروه)\s+\d+/i.test(t);
}

function buildRealAccountTitleMap(accounts?: ErpAccount[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of accounts || []) {
    const code = String(a?.code || '').trim();
    const title = String(a?.title || '').trim();
    if (code && title && !isPlaceholderOrCodeAccountTitle(title)) {
      map.set(code, title);
    }
  }
  return map;
}

export interface ComputeTrialBalanceOptions {
  dateFrom?: string;
  dateTo?: string;
  fiscalYear?: string;
  includeDrafts?: boolean;
  includeTemporary?: boolean;
  includeClosing?: boolean;
  onlyWithTurnover?: boolean;
  rollupHierarchy?: boolean;
}

export function computeTrialBalanceRows(
  accounts: ErpAccount[],
  vouchers: ErpVoucher[],
  options?: ComputeTrialBalanceOptions
): TrialBalanceRow[] {
  const dateFrom = normalizeJalaliForCompare(options?.dateFrom);
  const dateTo = normalizeJalaliForCompare(options?.dateTo);
  const fyFilter = toAsciiDigits(String(options?.fiscalYear || '').trim());
  const filterByFy = Boolean(fyFilter && fyFilter !== 'ALL');
  const includeDrafts = options?.includeDrafts ?? true;
  const includeTemporary = options?.includeTemporary ?? true;
  const includeClosing = options?.includeClosing ?? true;
  const realTitleMap = buildRealAccountTitleMap(accounts);
  const isSayanCoding = (accounts || []).some(a => Boolean((a as any)?.sayanOrigin));

  const directMap = new Map<
    string,
    { openD: number; openC: number; perD: number; perC: number; title: string; kolCode?: string }
  >();

  for (const v of vouchers || []) {
    if (!includeDrafts && v.status === 'DRAFT') continue;
    if (!includeTemporary && v.status === 'TEMPORARY') continue;
    if (!includeClosing && isClosingVoucher(v)) continue;

    const vDate = normalizeJalaliForCompare(v.dateJalali);
    if (filterByFy) {
      const vFy = toAsciiDigits(String(v.fiscalYear || (vDate ? vDate.slice(0, 4) : '') || '').trim());
      if (vFy && vFy !== fyFilter) continue;
    }

    // Exclude documents strictly after dateTo
    if (dateTo && vDate && vDate > dateTo) continue;

    // Sayan Trial Balance rule:
    // - Opening (ابتدای دوره) = explicit Opening vouchers (OPENING_CUTOVER / OPENING / sayanVoucherTypeCode==='1')
    //   OR any voucher dated strictly BEFORE dateFrom.
    // - Period (طی دوره) = non-opening vouchers with dateFrom <= vDate <= dateTo.
    const isBeforeRange = Boolean(dateFrom && vDate && vDate < dateFrom);
    const isOpening = isOpeningVoucher(v) || isBeforeRange;

    for (const line of v.lines || []) {
      const code = toAsciiDigits(String(line.accountCode || '').trim());
      if (!code) continue;
      const lineKolCode = toAsciiDigits(String((line as any).kolCode || '').trim()) || undefined;
      const resolvedTitle =
        (!isPlaceholderOrCodeAccountTitle(line.accountTitle) ? String(line.accountTitle || '').trim() : '') ||
        realTitleMap.get(code) ||
        line.accountTitle ||
        code;
      const cur = directMap.get(code) || {
        openD: 0,
        openC: 0,
        perD: 0,
        perC: 0,
        title: resolvedTitle,
        kolCode: lineKolCode
      };
      if (isPlaceholderOrCodeAccountTitle(cur.title) && !isPlaceholderOrCodeAccountTitle(resolvedTitle)) {
        cur.title = resolvedTitle;
      }
      if (!cur.kolCode && lineKolCode) cur.kolCode = lineKolCode;
      const d = Number(line.debit) || 0;
      const c = Number(line.credit) || 0;
      if (isOpening) {
        cur.openD += d;
        cur.openC += c;
      } else {
        cur.perD += d;
        cur.perC += c;
      }
      directMap.set(code, cur);
    }
  }

  // Synthesize virtual child nodes for any orphan voucher account codes so they ALWAYS roll up into their parent Kol/Group
  const knownCodes = new Set((accounts || []).map(a => toAsciiDigits(String(a.code || '').trim())));
  const knownKolCodes = new Set(
    (accounts || [])
      .filter(a => a.level === 'KOL')
      .map(a => toAsciiDigits(String(a.code || '').trim()))
  );
  const effectiveAccounts: ErpAccount[] = [...(accounts || [])];
  const orphanCodeSet = new Set<string>();
  for (const [code, totals] of directMap.entries()) {
    if (knownCodes.has(code)) continue;
    orphanCodeSet.add(code);
    const parentKol =
      (totals.kolCode && knownKolCodes.has(totals.kolCode) ? totals.kolCode : '') ||
      (code.length >= 2 && knownKolCodes.has(code.slice(0, 2)) ? code.slice(0, 2) : '');
    effectiveAccounts.push({
      id: `orphan_${code}`,
      code,
      title: `${totals.title} (خارج از کدینگ)`,
      level: 'MOEIN',
      parentCode: parentKol || undefined,
      layerDepth: 3,
      category: inferSayanOrStandardCategory(code, totals.title, isSayanCoding),
      nature: 'BOTH',
      acceptsVoucher: true,
      isActive: true
    });
  }

  const tree = buildAccountTree(effectiveAccounts);
  const rows: TrialBalanceRow[] = [];

  const walk = (node: AccountTreeNode): { openD: number; openC: number; perD: number; perC: number } => {
    const normCode = toAsciiDigits(String(node.account.code || '').trim());
    const self = directMap.get(normCode) || {
      openD: 0,
      openC: 0,
      perD: 0,
      perC: 0,
      title: node.account.title
    };
    let aggOpenD = self.openD;
    let aggOpenC = self.openC;
    let aggPerD = self.perD;
    let aggPerC = self.perC;

    const rowIdx = rows.length;
    rows.push({
      accountId: node.account.id,
      code: node.account.code,
      title: node.account.title,
      level: node.account.level,
      depth: node.depth,
      category: node.account.category || inferSayanOrStandardCategory(node.account.code, node.account.title, isSayanCoding),
      openingDebit: 0,
      openingCredit: 0,
      openingNetDebit: 0,
      openingNetCredit: 0,
      periodDebit: 0,
      periodCredit: 0,
      periodNetDebit: 0,
      periodNetCredit: 0,
      totalDebit: 0,
      totalCredit: 0,
      endingDebit: 0,
      endingCredit: 0,
      hasChildren: node.children.length > 0
    });

    for (const child of node.children) {
      const cTot = walk(child);
      if (options?.rollupHierarchy !== false) {
        aggOpenD += cTot.openD;
        aggOpenC += cTot.openC;
        aggPerD += cTot.perD;
        aggPerC += cTot.perC;
      }
    }

    const openNet = aggOpenD - aggOpenC;
    const periodNet = aggPerD - aggPerC;
    const totalD = aggOpenD + aggPerD;
    const totalC = aggOpenC + aggPerC;
    const endNet = totalD - totalC;

    rows[rowIdx] = {
      ...rows[rowIdx],
      openingDebit: aggOpenD,
      openingCredit: aggOpenC,
      openingNetDebit: openNet > 0 ? openNet : 0,
      openingNetCredit: openNet < 0 ? Math.abs(openNet) : 0,
      periodDebit: aggPerD,
      periodCredit: aggPerC,
      periodNetDebit: periodNet > 0 ? periodNet : 0,
      periodNetCredit: periodNet < 0 ? Math.abs(periodNet) : 0,
      totalDebit: totalD,
      totalCredit: totalC,
      endingDebit: endNet > 0 ? endNet : 0,
      endingCredit: endNet < 0 ? Math.abs(endNet) : 0
    };

    return { openD: aggOpenD, openC: aggOpenC, perD: aggPerD, perC: aggPerC };
  };

  for (const root of tree) walk(root);

  void orphanCodeSet;
  return options?.onlyWithTurnover
    ? rows.filter(r => r.totalDebit > 0 || r.totalCredit > 0)
    : rows;
}

/**
 * Returns 2-digit Kol Trial Balance rows (ابتدای دوره مانده / طی دوره گردش و مانده / پایان دوره مانده)
 * aggregated directly from real vouchers & accounts for 1-to-1 comparison against Sayan's «تراز آزمایشی کل».
 */
export function computeKolTrialBalanceForReconcile(
  accounts: ErpAccount[],
  vouchers: ErpVoucher[],
  options?: Omit<ComputeTrialBalanceOptions, 'rollupHierarchy'>
): TrialBalanceRow[] {
  const rolled = computeTrialBalanceRows(accounts, vouchers, {
    ...options,
    rollupHierarchy: true,
    onlyWithTurnover: true
  });
  const kolRows = rolled.filter(r => r.level === 'KOL');
  const knownKolCodes = new Set(kolRows.map(r => toAsciiDigits(String(r.code || '').trim())));

  // Catch any completely orphan lines that didn't belong to any existing KOL node
  const leafOrphans = rolled.filter(
    r => String(r.accountId || '').startsWith('orphan_') && !knownKolCodes.has(toAsciiDigits(String(r.code || '').slice(0, 2)))
  );
  if (leafOrphans.length > 0) {
    const extraByKol = new Map<string, TrialBalanceRow>();
    for (const o of leafOrphans) {
      const kCode = toAsciiDigits(String(o.code || '')).slice(0, 2) || o.code;
      const cur = extraByKol.get(kCode) || {
        ...o,
        accountId: `orphan_kol_${kCode}`,
        code: kCode,
        title: `حساب کل ${kCode} (خارج از کدینگ)`,
        level: 'KOL' as ErpAccountLevel,
        depth: 2,
        openingDebit: 0,
        openingCredit: 0,
        openingNetDebit: 0,
        openingNetCredit: 0,
        periodDebit: 0,
        periodCredit: 0,
        periodNetDebit: 0,
        periodNetCredit: 0,
        totalDebit: 0,
        totalCredit: 0,
        endingDebit: 0,
        endingCredit: 0,
        hasChildren: true
      };
      cur.openingDebit += o.openingDebit;
      cur.openingCredit += o.openingCredit;
      cur.periodDebit += o.periodDebit;
      cur.periodCredit += o.periodCredit;
      cur.totalDebit += o.totalDebit;
      cur.totalCredit += o.totalCredit;
      const oNet = cur.openingDebit - cur.openingCredit;
      const pNet = cur.periodDebit - cur.periodCredit;
      const eNet = cur.totalDebit - cur.totalCredit;
      cur.openingNetDebit = oNet > 0 ? oNet : 0;
      cur.openingNetCredit = oNet < 0 ? Math.abs(oNet) : 0;
      cur.periodNetDebit = pNet > 0 ? pNet : 0;
      cur.periodNetCredit = pNet < 0 ? Math.abs(pNet) : 0;
      cur.endingDebit = eNet > 0 ? eNet : 0;
      cur.endingCredit = eNet < 0 ? Math.abs(eNet) : 0;
      extraByKol.set(kCode, cur);
    }
    kolRows.push(...Array.from(extraByKol.values()));
  }

  return kolRows.sort((a, b) =>
    String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true })
  );
}

export interface LedgerCardRow {
  lineId: string;
  voucherId: string;
  voucherNo: number;
  dateJalali: string;
  voucherType: ErpVoucherType;
  accountCode: string;
  accountTitle: string;
  tafziliName: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  balanceSide: 'بد' | 'بس' | 'تسویه';
}

export function computeAccountCardLines(
  vouchers: ErpVoucher[],
  predicate: (line: ErpVoucherLine, voucher: ErpVoucher) => boolean,
  accounts?: ErpAccount[]
): LedgerCardRow[] {
  const realTitleMap = accounts && accounts.length > 0 ? buildRealAccountTitleMap(accounts) : null;
  const chronological = [...(vouchers || [])].sort((a, b) => {
    const dateCmp = String(a.dateJalali || '').localeCompare(String(b.dateJalali || ''));
    if (dateCmp !== 0) return dateCmp;
    return (a.voucherNo || 0) - (b.voucherNo || 0);
  });

  const rows: LedgerCardRow[] = [];
  let running = 0;
  for (const v of chronological) {
    for (const l of v.lines || []) {
      if (!predicate(l, v)) continue;
      const d = Number(l.debit) || 0;
      const c = Number(l.credit) || 0;
      running += d - c;
      const code = String(l.accountCode || '').trim();
      const resolvedTitle =
        realTitleMap && isPlaceholderOrCodeAccountTitle(l.accountTitle)
          ? realTitleMap.get(code) || l.accountTitle
          : l.accountTitle;
      rows.push({
        lineId: l.id,
        voucherId: v.id,
        voucherNo: v.voucherNo,
        dateJalali: v.dateJalali,
        voucherType: v.type,
        accountCode: l.accountCode,
        accountTitle: resolvedTitle,
        tafziliName: l.tafziliName || '-',
        description: l.description || v.description,
        debit: d,
        credit: c,
        runningBalance: Math.abs(running),
        balanceSide: running > 0.01 ? 'بد' : running < -0.01 ? 'بس' : 'تسویه'
      });
    }
  }
  return rows;
}

export interface FinancialStatementsResult {
  revenues: { code: string; title: string; amount: number }[];
  totalRevenue: number;
  cogsItems: { code: string; title: string; amount: number }[];
  totalCogs: number;
  grossProfit: number;
  expenses: { code: string; title: string; amount: number }[];
  totalExpenses: number;
  netProfit: number;
  assets: { code: string; title: string; amount: number }[];
  totalAssets: number;
  liabilities: { code: string; title: string; amount: number }[];
  totalLiabilities: number;
  equity: { code: string; title: string; amount: number }[];
  totalEquityBeforeNetProfit: number;
  totalLiabilitiesAndEquity: number;
  isBalanceSheetBalanced: boolean;
  industrialCosting: {
    directMaterial: number;
    directLabor: number;
    factoryOverhead: number;
    totalManufacturedCost: number;
    totalNetWeightKg: number;
    avgCostPerKg: number;
    vouchersCount: number;
  };
}

export interface ComputeFinancialStatementsOptions {
  dateFrom?: string;
  dateTo?: string;
  fiscalYear?: string;
  includeDrafts?: boolean;
}

export function computeFinancialStatements(
  accounts: ErpAccount[],
  vouchers: ErpVoucher[],
  productionVouchers: ErpProductionVoucher[] = [],
  options?: ComputeFinancialStatementsOptions
): FinancialStatementsResult {
  const normFrom = normalizeJalaliForCompare(options?.dateFrom);
  const normTo = normalizeJalaliForCompare(options?.dateTo);
  const fyFilter = toAsciiDigits(String(options?.fiscalYear || '').trim());
  const filterByFy = Boolean(fyFilter && fyFilter !== 'ALL');
  const includeDrafts = options?.includeDrafts ?? true;

  // Exclude closing/profit-and-loss settlement vouchers (Sayan types 2 & 3) so Revenue,
  // COGS, and Expenses are not zeroed out and Balance Sheet balances with Net Profit.
  const preClosingVouchers = (vouchers || []).filter(v => !isClosingVoucher(v));
  // Direct leaf balances (no parent rollup so amounts are never double-counted)
  const leafRows = computeTrialBalanceRows(accounts, preClosingVouchers, {
    dateFrom: options?.dateFrom,
    dateTo: options?.dateTo,
    fiscalYear: options?.fiscalYear,
    includeDrafts,
    includeClosing: false,
    rollupHierarchy: false,
    onlyWithTurnover: true
  });

  const revenues: { code: string; title: string; amount: number }[] = [];
  const cogsItems: { code: string; title: string; amount: number }[] = [];
  const expenses: { code: string; title: string; amount: number }[] = [];
  const assets: { code: string; title: string; amount: number }[] = [];
  const liabilities: { code: string; title: string; amount: number }[] = [];
  const equity: { code: string; title: string; amount: number }[] = [];
  let cumulativeNetProfit = 0;

  // When a start date (dateFrom) is chosen, Income Statement shows strictly that period's
  // activity (periodDebit/periodCredit) while Balance Sheet stays cumulative as of dateTo.
  const usePeriodForPnL = Boolean(normFrom);

  for (const r of leafRows) {
    const cumNetDebit = r.totalDebit - r.totalCredit;
    const cumNetCredit = r.totalCredit - r.totalDebit;
    const pnlNetDebit = usePeriodForPnL ? r.periodDebit - r.periodCredit : cumNetDebit;
    const pnlNetCredit = usePeriodForPnL ? r.periodCredit - r.periodDebit : cumNetCredit;

    switch (r.category) {
      case 'REVENUE':
        cumulativeNetProfit += cumNetCredit;
        if (Math.abs(pnlNetCredit) >= 0.01) {
          revenues.push({ code: r.code, title: r.title, amount: pnlNetCredit });
        }
        break;
      case 'COGS':
        cumulativeNetProfit -= cumNetDebit;
        if (Math.abs(pnlNetDebit) >= 0.01) {
          cogsItems.push({ code: r.code, title: r.title, amount: pnlNetDebit });
        }
        break;
      case 'EXPENSE':
        cumulativeNetProfit -= cumNetDebit;
        if (Math.abs(pnlNetDebit) >= 0.01) {
          expenses.push({ code: r.code, title: r.title, amount: pnlNetDebit });
        }
        break;
      case 'ASSET':
        if (Math.abs(cumNetDebit) >= 0.01) {
          assets.push({ code: r.code, title: r.title, amount: cumNetDebit });
        }
        break;
      case 'LIABILITY':
        if (Math.abs(cumNetCredit) >= 0.01) {
          liabilities.push({ code: r.code, title: r.title, amount: cumNetCredit });
        }
        break;
      case 'EQUITY':
        if (Math.abs(cumNetCredit) >= 0.01) {
          equity.push({ code: r.code, title: r.title, amount: cumNetCredit });
        }
        break;
      default:
        break;
    }
  }

  const totalRevenue = revenues.reduce((s, x) => s + x.amount, 0);
  const totalCogs = cogsItems.reduce((s, x) => s + x.amount, 0);
  const grossProfit = totalRevenue - totalCogs;
  const totalExpenses = expenses.reduce((s, x) => s + x.amount, 0);
  const netProfit = grossProfit - totalExpenses;

  const totalAssets = assets.reduce((s, x) => s + x.amount, 0);
  const totalLiabilities = liabilities.reduce((s, x) => s + x.amount, 0);
  const totalEquityBeforeNetProfit = equity.reduce((s, x) => s + x.amount, 0);
  // Use cumulativeNetProfit for balance sheet equation so narrowing dateFrom never breaks BS balance
  const totalLiabilitiesAndEquity = totalLiabilities + totalEquityBeforeNetProfit + (usePeriodForPnL ? cumulativeNetProfit : netProfit);

  // Filter production vouchers by active fiscal year / date range as well
  const filteredProductionVouchers = (productionVouchers || []).filter(p => {
    const pDate = normalizeJalaliForCompare(p?.dateJalali);
    if (filterByFy && pDate) {
      const pFy = pDate.slice(0, 4);
      if (pFy && pFy !== fyFilter) return false;
    }
    if (normFrom && pDate && pDate < normFrom) return false;
    if (normTo && pDate && pDate > normTo) return false;
    return true;
  });

  // Industrial production costing from production vouchers + COGS ledger
  const prdRaw = filteredProductionVouchers.reduce((s, p) => s + (Number(p.rawMaterialsCostRials) || 0), 0);
  const prdLabor = filteredProductionVouchers.reduce((s, p) => s + (Number(p.directLaborCostRials) || 0), 0);
  const prdOverhead = filteredProductionVouchers.reduce((s, p) => s + (Number(p.factoryOverheadCostRials) || 0), 0);
  const prdWeight = filteredProductionVouchers.reduce((s, p) => s + (Number(p.totalNetWeightKg) || 0), 0);
  const pickDeb = (r: TrialBalanceRow) => (usePeriodForPnL ? r.periodDebit - r.periodCredit : r.totalDebit - r.totalCredit);
  const ledgerMat = leafRows
    .filter(r => String(r.code || '').startsWith('6101') || (r.category === 'COGS' && /مواد/.test(String(r.title || ''))))
    .reduce((s, r) => s + pickDeb(r), 0);
  const ledgerLab = leafRows
    .filter(r => String(r.code || '').startsWith('6102') || (r.category === 'COGS' && /دستمزد|حقوق/.test(String(r.title || ''))))
    .reduce((s, r) => s + pickDeb(r), 0);
  const ledgerOvh = leafRows
    .filter(r => String(r.code || '').startsWith('6103') || (r.category === 'COGS' && /سربار/.test(String(r.title || ''))))
    .reduce((s, r) => s + pickDeb(r), 0);
  const totalSayanCogsLedger = leafRows
    .filter(r => r.category === 'COGS' || String(r.code || '').startsWith('7'))
    .reduce((s, r) => s + pickDeb(r), 0);

  const directMaterial = prdRaw > 0 ? prdRaw : Math.max(0, ledgerMat);
  const directLabor = prdLabor > 0 ? prdLabor : Math.max(0, ledgerLab);
  const factoryOverhead = prdOverhead > 0 ? prdOverhead : Math.max(0, ledgerOvh);
  const sumSplit = directMaterial + directLabor + factoryOverhead;
  const totalManufacturedCost = sumSplit > 0 ? sumSplit : Math.max(0, totalSayanCogsLedger);

  return {
    revenues,
    totalRevenue,
    cogsItems,
    totalCogs,
    grossProfit,
    expenses,
    totalExpenses,
    netProfit,
    assets,
    totalAssets,
    liabilities,
    totalLiabilities,
    equity,
    totalEquityBeforeNetProfit,
    totalLiabilitiesAndEquity,
    isBalanceSheetBalanced: Math.abs(totalAssets - totalLiabilitiesAndEquity) < 1,
    industrialCosting: {
      directMaterial,
      directLabor,
      factoryOverhead,
      totalManufacturedCost,
      totalNetWeightKg: prdWeight,
      avgCostPerKg: prdWeight > 0 ? totalManufacturedCost / prdWeight : 0,
      vouchersCount: (productionVouchers || []).length
    }
  };
}

// --- Automatic Financial Voucher Engine ---
export interface AutoVoucherCandidate {
  key: string;
  sourceModule: 'PRODUCTION' | 'WAREHOUSE' | 'SALES' | 'PURCHASE' | 'TREASURY' | 'PAYROLL';
  sourceId: string;
  sourceDocNo: string;
  dateJalali: string;
  title: string;
  amountRials: number;
  voucherType: ErpVoucherType;
  lines: ErpVoucherLine[];
}

function findAccountTitle(chartOfAccounts: ErpAccount[], code: string, fallbackTitle: string): string {
  const found = (chartOfAccounts || []).find(a => a.code === code);
  return found ? found.title : fallbackTitle;
}

export function scanPendingAutoVoucherCandidates(erpState: IndustrialErpState): AutoVoucherCandidate[] {
  const settings = getEffectiveAccountingSettings(erpState);
  const def = settings.defaultAccounts;
  const coa = erpState.chartOfAccounts || [];
  const existingRefs = new Set(
    (erpState.vouchers || [])
      .map(v => String(v.referenceId || '').trim())
      .filter(Boolean)
  );
  const candidates: AutoVoucherCandidate[] = [];

  // 1. Production Vouchers (Industrial Costing Auto-Voucher)
  if (settings.autoVoucherEnabled.production) {
    for (const pv of erpState.productionVouchers || []) {
      const refKey = `auto_prd_${pv.id}`;
      if (existingRefs.has(refKey) || existingRefs.has(pv.id)) continue;
      const totalCost = Math.round(Number(pv.totalProductionCostRials) || 0);
      if (totalCost <= 0) continue;
      const matCost = Math.round(Number(pv.rawMaterialsCostRials) || totalCost);
      const labCost = Math.round(Number(pv.directLaborCostRials) || 0);
      const ovhCost = Math.round(Number(pv.factoryOverheadCostRials) || 0);
      const sumCredit = matCost + labCost + ovhCost;
      const adjustedMat = sumCredit === totalCost ? matCost : Math.max(0, totalCost - labCost - ovhCost);

      const lines: ErpVoucherLine[] = [
        {
          id: `avl_${pv.id}_1`,
          accountCode: def.inventoryFinished,
          accountTitle: findAccountTitle(coa, def.inventoryFinished, 'موجودی کالای ساخته‌شده'),
          tafziliName: pv.itemName,
          costCenterName: pv.lineName,
          debit: totalCost,
          credit: 0,
          description: `ورود محصول تولیدی ${pv.itemName} (${pv.totalNetWeightKg} کیلوگرم) - سند تولید ${pv.voucherNo}`
        }
      ];
      if (adjustedMat > 0) {
        lines.push({
          id: `avl_${pv.id}_2`,
          accountCode: def.directMaterial,
          accountTitle: findAccountTitle(coa, def.directMaterial, 'مواد اولیه مستقیم مصرفی'),
          tafziliName: pv.lineName,
          debit: 0,
          credit: adjustedMat,
          description: `بهای مواد مستقیم مصرف‌شده در خط ${pv.lineName}`
        });
      }
      if (labCost > 0) {
        lines.push({
          id: `avl_${pv.id}_3`,
          accountCode: def.directLabor,
          accountTitle: findAccountTitle(coa, def.directLabor, 'دستمزد مستقیم خطوط تولید'),
          tafziliName: pv.lineName,
          debit: 0,
          credit: labCost,
          description: `جذب دستمزد مستقیم خط ${pv.lineName}`
        });
      }
      if (ovhCost > 0) {
        lines.push({
          id: `avl_${pv.id}_4`,
          accountCode: def.factoryOverhead,
          accountTitle: findAccountTitle(coa, def.factoryOverhead, 'سربار ساخت کارخانه'),
          tafziliName: pv.lineName,
          debit: 0,
          credit: ovhCost,
          description: `جذب سربار ساخت خط ${pv.lineName}`
        });
      }

      candidates.push({
        key: refKey,
        sourceModule: 'PRODUCTION',
        sourceId: refKey,
        sourceDocNo: pv.voucherNo,
        dateJalali: pv.dateJalali || getTodayJalali(),
        title: `سند اتوماتیک تولید #${pv.voucherNo} — ${pv.itemName}`,
        amountRials: totalCost,
        voucherType: 'PRODUCTION',
        lines
      });
    }
  }

  // 2. Warehouse Documents with Cost (without voucher)
  if (settings.autoVoucherEnabled.warehouse) {
    for (const wd of erpState.warehouseDocuments || []) {
      const refKey = `auto_wh_${wd.id}`;
      if (wd.accountingVoucherNo || existingRefs.has(refKey) || existingRefs.has(wd.id) || wd.status === 'CANCELLED') continue;
      const amount = Math.round(Number(wd.totalCostRials) || 0);
      if (amount <= 0) continue;

      const isReceipt =
        wd.docType === 'RECEIPT_PURCHASE' ||
        wd.docType === 'OPENING_BALANCE' ||
        wd.docType === 'RECEIPT_PRODUCTION' ||
        wd.docType === 'STOCK_ADJUSTMENT_IN';
      const debitAcc = isReceipt ? def.inventoryRaw : def.directMaterial;
      const creditAcc =
        wd.docType === 'OPENING_BALANCE'
          ? def.openingClosing
          : wd.docType === 'RECEIPT_PURCHASE'
          ? def.payable
          : def.inventoryRaw;

      candidates.push({
        key: refKey,
        sourceModule: 'WAREHOUSE',
        sourceId: refKey,
        sourceDocNo: wd.docNo,
        dateJalali: wd.dateJalali || getTodayJalali(),
        title: `سند اتوماتیک انبار #${wd.docNo} (${wd.docType})`,
        amountRials: amount,
        voucherType: 'WAREHOUSE',
        lines: [
          {
            id: `avl_${wd.id}_1`,
            accountCode: debitAcc,
            accountTitle: findAccountTitle(coa, debitAcc, 'موجودی مواد و کالا'),
            tafziliName: wd.targetWarehouseName || wd.sourceWarehouseName || wd.partyName || '',
            debit: amount,
            credit: 0,
            description: `سند اتوماتیک انبار شماره ${wd.docNo}`
          },
          {
            id: `avl_${wd.id}_2`,
            accountCode: creditAcc,
            accountTitle: findAccountTitle(coa, creditAcc, 'طرف مقابل سند انبار'),
            tafziliName: wd.partyName || wd.sourceWarehouseName || '',
            debit: 0,
            credit: amount,
            description: `بابت سند انبار شماره ${wd.docNo}`
          }
        ]
      });
    }
  }

  // 3. Trade Docs (Sales / Purchase without voucher)
  for (const td of erpState.tradeDocs || []) {
    const refKey = `auto_trd_${td.id}`;
    if (td.voucherId || existingRefs.has(refKey) || existingRefs.has(td.id)) continue;
    const net = Math.round(Number(td.netTotalAmount) || 0);
    if (net <= 0) continue;
    const tax = Math.round(Number(td.taxAmount) || 0);
    const baseAmt = Math.max(0, net - tax);
    const isSales = td.docType === 'SALES' || td.docType === 'SALES_RETURN';
    if (isSales && !settings.autoVoucherEnabled.sales) continue;
    if (!isSales && !settings.autoVoucherEnabled.purchase) continue;

    const lines: ErpVoucherLine[] = [];
    if (td.docType === 'SALES') {
      lines.push({
        id: `avl_${td.id}_1`,
        accountCode: def.receivable,
        accountTitle: findAccountTitle(coa, def.receivable, 'حساب‌های دریافتنی تجاری'),
        tafziliCode: td.partyCode,
        tafziliName: td.partyName,
        debit: net,
        credit: 0,
        description: `بابت فاکتور فروش شماره ${td.docNo}`
      });
      lines.push({
        id: `avl_${td.id}_2`,
        accountCode: def.salesRevenue,
        accountTitle: findAccountTitle(coa, def.salesRevenue, 'فروش محصولات تولیدی'),
        tafziliCode: td.partyCode,
        tafziliName: td.partyName,
        debit: 0,
        credit: baseAmt,
        description: `درآمد فروش فاکتور شماره ${td.docNo}`
      });
      if (tax > 0) {
        lines.push({
          id: `avl_${td.id}_3`,
          accountCode: def.vatPayable,
          accountTitle: findAccountTitle(coa, def.vatPayable, 'مالیات بر ارزش افزوده فروش'),
          tafziliName: td.partyName,
          debit: 0,
          credit: tax,
          description: `مالیات بر ارزش افزوده فاکتور ${td.docNo}`
        });
      }
    } else if (td.docType === 'PURCHASE') {
      lines.push({
        id: `avl_${td.id}_1`,
        accountCode: def.inventoryRaw,
        accountTitle: findAccountTitle(coa, def.inventoryRaw, 'موجودی مواد اولیه'),
        tafziliCode: td.partyCode,
        tafziliName: td.partyName,
        debit: baseAmt,
        credit: 0,
        description: `خرید مواد فاکتور شماره ${td.docNo}`
      });
      if (tax > 0) {
        lines.push({
          id: `avl_${td.id}_2`,
          accountCode: def.vatReceivable,
          accountTitle: findAccountTitle(coa, def.vatReceivable, 'مالیات ارزش افزوده خرید'),
          tafziliName: td.partyName,
          debit: tax,
          credit: 0,
          description: `ارزش افزوده خرید فاکتور ${td.docNo}`
        });
      }
      lines.push({
        id: `avl_${td.id}_3`,
        accountCode: def.payable,
        accountTitle: findAccountTitle(coa, def.payable, 'حساب‌های پرداختنی تجاری'),
        tafziliCode: td.partyCode,
        tafziliName: td.partyName,
        debit: 0,
        credit: net,
        description: `بستانکاری تامین‌کننده بابت فاکتور ${td.docNo}`
      });
    } else {
      continue;
    }

    candidates.push({
      key: refKey,
      sourceModule: td.docType === 'SALES' ? 'SALES' : 'PURCHASE',
      sourceId: refKey,
      sourceDocNo: td.docNo,
      dateJalali: td.dateJalali || getTodayJalali(),
      title: `سند اتوماتیک ${td.docType === 'SALES' ? 'فروش' : 'خرید'} #${td.docNo} — ${td.partyName}`,
      amountRials: net,
      voucherType: td.docType === 'SALES' ? 'SALES' : 'PURCHASE',
      lines
    });
  }

  // 4. Treasury Docs without voucher
  if (settings.autoVoucherEnabled.treasury) {
    for (const tr of erpState.treasuryDocs || []) {
      const refKey = `auto_trs_${tr.id}`;
      if (tr.voucherNo || existingRefs.has(refKey) || existingRefs.has(tr.id)) continue;
      const amount = Math.round(Number(tr.amountRials) || 0);
      if (amount <= 0) continue;
      const isReceipt = tr.docType === 'RECEIPT_CASH' || tr.docType === 'RECEIPT_CHEQUE';
      candidates.push({
        key: refKey,
        sourceModule: 'TREASURY',
        sourceId: refKey,
        sourceDocNo: tr.docNo,
        dateJalali: tr.dateJalali || getTodayJalali(),
        title: `سند اتوماتیک خزانه #${tr.docNo} — ${tr.partyName}`,
        amountRials: amount,
        voucherType: 'TREASURY',
        lines: isReceipt
          ? [
              {
                id: `avl_${tr.id}_1`,
                accountCode: def.cashBank,
                accountTitle: findAccountTitle(coa, def.cashBank, 'موجودی نقد و بانک'),
                tafziliName: tr.bankName || 'بانک / خزانه',
                debit: amount,
                credit: 0,
                description: tr.description || `دریافت خزانه #${tr.docNo}`
              },
              {
                id: `avl_${tr.id}_2`,
                accountCode: def.receivable,
                accountTitle: findAccountTitle(coa, def.receivable, 'حساب‌های دریافتنی تجاری'),
                tafziliCode: tr.partyCode,
                tafziliName: tr.partyName,
                debit: 0,
                credit: amount,
                description: `بابت دریافت از ${tr.partyName} - سند خزانه #${tr.docNo}`
              }
            ]
          : [
              {
                id: `avl_${tr.id}_1`,
                accountCode: def.payable,
                accountTitle: findAccountTitle(coa, def.payable, 'حساب‌های پرداختنی تجاری'),
                tafziliCode: tr.partyCode,
                tafziliName: tr.partyName,
                debit: amount,
                credit: 0,
                description: `پرداخت به ${tr.partyName} - سند خزانه #${tr.docNo}`
              },
              {
                id: `avl_${tr.id}_2`,
                accountCode: def.cashBank,
                accountTitle: findAccountTitle(coa, def.cashBank, 'موجودی نقد و بانک'),
                tafziliName: tr.bankName || 'بانک / خزانه',
                debit: 0,
                credit: amount,
                description: tr.description || `پرداخت خزانه #${tr.docNo}`
              }
            ]
      });
    }
  }

  return candidates;
}

export type QuickAutoTemplateId =
  | 'PURCHASE_RAW_VAT'
  | 'SALES_PRODUCT_VAT'
  | 'PRODUCTION_ABSORPTION'
  | 'BANK_RECEIPT'
  | 'BANK_PAYMENT'
  | 'OVERHEAD_EXPENSE';

export function buildQuickAutoTemplate(
  templateId: QuickAutoTemplateId,
  params: { amount: number; vatPercent?: number; partyName?: string; bankOrLineName?: string; note?: string },
  erpState: IndustrialErpState
): { type: ErpVoucherType; description: string; lines: ErpVoucherLine[] } {
  const settings = getEffectiveAccountingSettings(erpState);
  const def = settings.defaultAccounts;
  const coa = erpState.chartOfAccounts || [];
  const amt = Math.max(0, Math.round(Number(params.amount) || 0));
  const vatPct = Math.max(0, Number(params.vatPercent) || 0);
  const vat = Math.round((amt * vatPct) / 100);
  const gross = amt + vat;
  const party = params.partyName?.trim() || 'طرف حساب';
  const ref = params.bankOrLineName?.trim() || '';
  const ts = Date.now();

  switch (templateId) {
    case 'PURCHASE_RAW_VAT':
      return {
        type: 'PURCHASE',
        description: params.note || `خرید مواد اولیه از ${party}`,
        lines: [
          {
            id: `tpl_${ts}_1`,
            accountCode: def.inventoryRaw,
            accountTitle: findAccountTitle(coa, def.inventoryRaw, 'موجودی مواد اولیه'),
            tafziliName: ref || party,
            debit: amt,
            credit: 0,
            description: `خرید مواد اولیه از ${party}`
          },
          ...(vat > 0
            ? [
                {
                  id: `tpl_${ts}_2`,
                  accountCode: def.vatReceivable,
                  accountTitle: findAccountTitle(coa, def.vatReceivable, 'مالیات ارزش افزوده خرید'),
                  tafziliName: party,
                  debit: vat,
                  credit: 0,
                  description: `مالیات بر ارزش افزوده (${vatPct}٪)`
                }
              ]
            : []),
          {
            id: `tpl_${ts}_3`,
            accountCode: def.payable,
            accountTitle: findAccountTitle(coa, def.payable, 'حساب‌های پرداختنی تجاری'),
            tafziliName: party,
            debit: 0,
            credit: gross,
            description: `بستانکاری ${party} بابت خرید`
          }
        ]
      };
    case 'SALES_PRODUCT_VAT':
      return {
        type: 'SALES',
        description: params.note || `فروش محصول به ${party}`,
        lines: [
          {
            id: `tpl_${ts}_1`,
            accountCode: def.receivable,
            accountTitle: findAccountTitle(coa, def.receivable, 'حساب‌های دریافتنی تجاری'),
            tafziliName: party,
            debit: gross,
            credit: 0,
            description: `بدهکاری ${party} بابت فروش محصول`
          },
          {
            id: `tpl_${ts}_2`,
            accountCode: def.salesRevenue,
            accountTitle: findAccountTitle(coa, def.salesRevenue, 'فروش محصولات تولیدی'),
            tafziliName: ref || party,
            debit: 0,
            credit: amt,
            description: `درآمد فروش به ${party}`
          },
          ...(vat > 0
            ? [
                {
                  id: `tpl_${ts}_3`,
                  accountCode: def.vatPayable,
                  accountTitle: findAccountTitle(coa, def.vatPayable, 'مالیات ارزش افزوده فروش'),
                  tafziliName: party,
                  debit: 0,
                  credit: vat,
                  description: `مالیات بر ارزش افزوده فروش (${vatPct}٪)`
                }
              ]
            : [])
        ]
      };
    case 'PRODUCTION_ABSORPTION':
      return {
        type: 'PRODUCTION',
        description: params.note || `انتقال بهای تمام‌شده تولید ${ref || 'خط تولید'} به موجودی محصول`,
        lines: [
          {
            id: `tpl_${ts}_1`,
            accountCode: def.inventoryFinished,
            accountTitle: findAccountTitle(coa, def.inventoryFinished, 'موجودی کالای ساخته‌شده'),
            tafziliName: ref || 'محصول نهایی',
            debit: amt,
            credit: 0,
            description: `ورود محصول تولیدی به انبار`
          },
          {
            id: `tpl_${ts}_2`,
            accountCode: def.directMaterial,
            accountTitle: findAccountTitle(coa, def.directMaterial, 'مواد اولیه مستقیم مصرفی'),
            tafziliName: ref || 'خط تولید',
            debit: 0,
            credit: Math.round(amt * 0.7),
            description: `جذب مواد مستقیم مصرفی`
          },
          {
            id: `tpl_${ts}_3`,
            accountCode: def.directLabor,
            accountTitle: findAccountTitle(coa, def.directLabor, 'دستمزد مستقیم خطوط تولید'),
            tafziliName: ref || 'خط تولید',
            debit: 0,
            credit: Math.round(amt * 0.15),
            description: `جذب دستمزد مستقیم`
          },
          {
            id: `tpl_${ts}_4`,
            accountCode: def.factoryOverhead,
            accountTitle: findAccountTitle(coa, def.factoryOverhead, 'سربار ساخت کارخانه'),
            tafziliName: ref || 'خط تولید',
            debit: 0,
            credit: amt - Math.round(amt * 0.7) - Math.round(amt * 0.15),
            description: `جذب سربار ساخت کارخانه`
          }
        ]
      };
    case 'BANK_RECEIPT':
      return {
        type: 'TREASURY',
        description: params.note || `دریافت وجه از ${party}`,
        lines: [
          {
            id: `tpl_${ts}_1`,
            accountCode: def.cashBank,
            accountTitle: findAccountTitle(coa, def.cashBank, 'موجودی نقد و بانک'),
            tafziliName: ref || 'بانک جاری',
            debit: amt,
            credit: 0,
            description: `واریز وجه توسط ${party}`
          },
          {
            id: `tpl_${ts}_2`,
            accountCode: def.receivable,
            accountTitle: findAccountTitle(coa, def.receivable, 'حساب‌های دریافتنی تجاری'),
            tafziliName: party,
            debit: 0,
            credit: amt,
            description: `تسویه بدهی ${party}`
          }
        ]
      };
    case 'BANK_PAYMENT':
      return {
        type: 'TREASURY',
        description: params.note || `پرداخت وجه به ${party}`,
        lines: [
          {
            id: `tpl_${ts}_1`,
            accountCode: def.payable,
            accountTitle: findAccountTitle(coa, def.payable, 'حساب‌های پرداختنی تجاری'),
            tafziliName: party,
            debit: amt,
            credit: 0,
            description: `پرداخت وجه به ${party}`
          },
          {
            id: `tpl_${ts}_2`,
            accountCode: def.cashBank,
            accountTitle: findAccountTitle(coa, def.cashBank, 'موجودی نقد و بانک'),
            tafziliName: ref || 'بانک جاری',
            debit: 0,
            credit: amt,
            description: `برداشت از ${ref || 'حساب بانکی'}`
          }
        ]
      };
    case 'OVERHEAD_EXPENSE':
    default:
      return {
        type: 'AUTO_FINANCIAL',
        description: params.note || `ثبت هزینه سربار / اداری (${party})`,
        lines: [
          {
            id: `tpl_${ts}_1`,
            accountCode: def.factoryOverhead,
            accountTitle: findAccountTitle(coa, def.factoryOverhead, 'سربار ساخت کارخانه'),
            tafziliName: ref || party,
            debit: amt,
            credit: 0,
            description: params.note || `هزینه ${party}`
          },
          {
            id: `tpl_${ts}_2`,
            accountCode: def.cashBank,
            accountTitle: findAccountTitle(coa, def.cashBank, 'موجودی نقد و بانک'),
            tafziliName: ref || 'بانک / تنخواه',
            debit: 0,
            credit: amt,
            description: `پرداخت هزینه به ${party}`
          }
        ]
      };
  }
}

// --- Safe HTML Escaping, Printing & CSV Export ---
export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatRials(value: number | undefined | null): string {
  const n = Number(value) || 0;
  return Math.round(n).toLocaleString('fa-IR');
}

export function exportRowsToCsv(fileName: string, headers: string[], rows: Array<Array<string | number>>) {
  const sanitizeCell = (val: string | number) => {
    let s = String(val ?? '');
    // Guard against spreadsheet formula injection
    if (/^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    return `"${s.replace(/"/g, '""')}"`;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(sanitizeCell).join(','), ...rows.map(r => r.map(sanitizeCell).join(','))].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.csv') ? fileName : `${fileName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function printVoucherDocument(voucher: ErpVoucher, companyName: string) {
  const totalDebit = (voucher.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCredit = (voucher.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const typeLabel = VOUCHER_TYPE_META[voucher.type]?.label || voucher.type;
  const statusLabel = VOUCHER_STATUS_META[voucher.status]?.label || voucher.status;

  const rowsHtml = (voucher.lines || [])
    .map(
      (l, i) => `
      <tr>
        <td style="text-align:center;">${i + 1}</td>
        <td style="font-family:monospace;font-weight:700;">${escapeHtml(l.accountCode)}</td>
        <td>${escapeHtml(l.accountTitle)}</td>
        <td>${escapeHtml(l.tafziliPath?.length ? l.tafziliPath.join(' / ') : l.tafziliName || '-')}</td>
        <td>${escapeHtml(l.description || '-')}</td>
        <td style="text-align:left;font-family:monospace;font-weight:700;">${(Number(l.debit) || 0).toLocaleString('en-US')}</td>
        <td style="text-align:left;font-family:monospace;font-weight:700;">${(Number(l.credit) || 0).toLocaleString('en-US')}</td>
      </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="fa">
<head>
  <meta charset="utf-8" />
  <title>سند حسابداری #${escapeHtml(voucher.voucherNo)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: Tahoma, Vazirmatn, sans-serif; font-size: 11px; color: #0f172a; margin: 0; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px; }
    .hdr h1 { margin: 0 0 4px 0; font-size: 16px; }
    .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 8px; border-radius: 6px; margin-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: right; }
    th { background: #f1f5f9; font-weight: 700; }
    tfoot td { background: #e2e8f0; font-weight: 700; }
    .sigs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 32px; text-align: center; }
    .sig-box { border-top: 1px solid #64748b; padding-top: 6px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <h1>${escapeHtml(companyName)}</h1>
      <div>سند حسابداری رسمی (دوبل)</div>
    </div>
    <div style="text-align:left;font-family:monospace;">
      <div><strong>شماره سند:</strong> #${escapeHtml(voucher.voucherNo)}</div>
      <div><strong>تاریخ:</strong> ${escapeHtml(voucher.dateJalali)}</div>
    </div>
  </div>
  <div class="meta">
    <div><strong>نوع سند:</strong> ${escapeHtml(typeLabel)}</div>
    <div><strong>وضعیت:</strong> ${escapeHtml(statusLabel)}</div>
    <div><strong>تنظیم‌کننده:</strong> ${escapeHtml(voucher.createdBy || '-')}</div>
    <div><strong>کد عطف:</strong> ${escapeHtml(voucher.archiveCode || voucher.supportingDocRef || '-')}</div>
    <div style="grid-column: span 4;"><strong>شرح کلی سند:</strong> ${escapeHtml(voucher.description)}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:36px;text-align:center;">ردیف</th>
        <th style="width:90px;">کد حساب</th>
        <th>عنوان حساب</th>
        <th>تفصیل / زیرتفصیل</th>
        <th>شرح آرتیکل</th>
        <th style="width:110px;">بدهکار (ریال)</th>
        <th style="width:110px;">بستانکار (ریال)</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="5" style="text-align:left;">جمع کل سند (ریال):</td>
        <td style="text-align:left;font-family:monospace;">${totalDebit.toLocaleString('en-US')}</td>
        <td style="text-align:left;font-family:monospace;">${totalCredit.toLocaleString('en-US')}</td>
      </tr>
    </tfoot>
  </table>
  <div class="sigs">
    <div class="sig-box">تنظیم‌کننده / حسابدار</div>
    <div class="sig-box">رئیس حسابداری</div>
    <div class="sig-box">مدیر مالی / مدیرعامل</div>
  </div>
</body>
</html>`;

  printHtmlInPage(html, 'portrait', `سند_حسابداری_${voucher.voucherNo}`, { skipStyleInjection: true });
}

// =========================================================================
// STANDARD ACCOUNTING POSTABILITY & SMART TAFSIL MATCHING ENGINE
// =========================================================================

export interface PostableAccountOption {
  account: ErpAccount;
  code: string;
  title: string;
  kolCode?: string;
  kolTitle?: string;
  groupCode?: string;
  groupTitle?: string;
  fullHierarchyLabel: string;
  recommendedTafsilMeta: RecommendedTafsilMeta;
}

export interface RecommendedTafsilMeta {
  types: Array<ErpParty['type']>;
  label: string;
  shortLabel: string;
  badgeClass: string;
  defaultNewType: ErpParty['type'];
}

export function getRecommendedTafsilTypesForAccount(account: ErpAccount | undefined): RecommendedTafsilMeta {
  if (!account) {
    return {
      types: ['CUSTOMER', 'SUPPLIER', 'COST_CENTER', 'BANK', 'PERSONNEL', 'PRODUCT', 'PROJECT', 'OTHER'],
      label: 'همه تفصیل‌ها',
      shortLabel: 'همه تفصیل‌ها',
      badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      defaultNewType: 'OTHER'
    };
  }

  const code = String(account.code || '').trim();
  const title = String(account.title || '').trim();
  const cat = inferAccountCategory(account);

  // 1. Cash & Bank Accounts (1101*, 10*, بانک, صندوق, تنخواه)
  if (
    code.startsWith('1101') ||
    code.startsWith('101') ||
    /بانک|صندوق|نقد|جاری|سپرده/i.test(title)
  ) {
    if (/تنخواه/i.test(title)) {
      return {
        types: ['PERSONNEL', 'BANK', 'OTHER'],
        label: 'تفصیل مرتبط: تنخواه‌داران، پرسنل و صندوق',
        shortLabel: 'تنخواه‌دار / پرسنل',
        badgeClass: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-200 border border-cyan-300 dark:border-cyan-800',
        defaultNewType: 'PERSONNEL'
      };
    }
    return {
      types: ['BANK', 'PERSONNEL', 'OTHER'],
      label: 'تفصیل مرتبط: حساب‌های بانکی، صندوق و خزانه',
      shortLabel: 'بانک و صندوق',
      badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-800',
      defaultNewType: 'BANK'
    };
  }

  // 2. Inventory & Warehouse Accounts (1103*, 112*, 13*, موجودی, انبار, مواد, کالای ساخته)
  if (
    code.startsWith('1103') ||
    code.startsWith('112') ||
    /موجودی|انبار|مواد اولیه|کالای ساخته|کالای در جریان|ضایعات/i.test(title)
  ) {
    return {
      types: ['PRODUCT', 'COST_CENTER', 'PROJECT', 'SUPPLIER', 'OTHER'],
      label: 'تفصیل مرتبط: کالاها، انبارها و خطوط تولید',
      shortLabel: 'کالا / انبار / خط تولید',
      badgeClass: 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200 border border-amber-300 dark:border-amber-800',
      defaultNewType: 'PRODUCT'
    };
  }

  // 3. Industrial Cost of Goods Sold (COGS) & Operating Expenses (6*, 7*, 8*, بهای تمام‌شده, دستمزد, سربار, هزینه)
  if (
    cat === 'COGS' ||
    cat === 'EXPENSE' ||
    code.startsWith('6') ||
    code.startsWith('7') ||
    code.startsWith('8') ||
    /هزینه|سربار|بهای تمام|دستمزد|تعمیر|نگهداری|برق|گاز|سوخت|استهلاک|تولید/i.test(title)
  ) {
    if (/حقوق|دستمزد|مزایا|عیدی|سنوات|پاداش|بیمه سهم|ماموریت/i.test(title)) {
      return {
        types: ['COST_CENTER', 'PERSONNEL', 'PROJECT', 'OTHER'],
        label: 'تفصیل مرتبط: مراکز هزینه، خطوط تولید و پرسنل',
        shortLabel: 'مرکز هزینه / پرسنل',
        badgeClass: 'bg-purple-100 text-purple-900 dark:bg-purple-950/60 dark:text-purple-200 border border-purple-300 dark:border-purple-800',
        defaultNewType: 'COST_CENTER'
      };
    }
    return {
      types: ['COST_CENTER', 'PROJECT', 'PERSONNEL', 'PRODUCT', 'OTHER'],
      label: 'تفصیل مرتبط: مراکز هزینه، خطوط تولید و ایستگاه‌های کاری',
      shortLabel: 'مرکز هزینه / خط تولید',
      badgeClass: 'bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-200 border border-orange-300 dark:border-orange-800',
      defaultNewType: 'COST_CENTER'
    };
  }

  // 4. Tax, VAT & Statutory Payables (مالیات, ارزش افزوده, عوارض, بیمه تامین اجتماعی)
  if (/مالیات|ارزش افزوده|عوارض|دارایی|تامین اجتماعی/i.test(title)) {
    return {
      types: ['OTHER', 'SUPPLIER', 'CUSTOMER', 'PERSONNEL', 'COST_CENTER'],
      label: 'تفصیل مرتبط: سازمان امور مالیاتی، تامین اجتماعی و طرف حساب‌ها',
      shortLabel: 'مالیات / طرف حساب',
      badgeClass: 'bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200 border border-rose-300 dark:border-rose-800',
      defaultNewType: 'OTHER'
    };
  }

  // 5. Accounts Receivable & Sales Revenue (1102*, 113*, 4*, 5*, دریافتنی, مشتریان, فروش)
  if (
    cat === 'REVENUE' ||
    code.startsWith('1102') ||
    code.startsWith('113') ||
    code.startsWith('4') ||
    code.startsWith('5') ||
    /دریافتنی|مشتری|بدهکاران|فروش|درآمد/i.test(title)
  ) {
    return {
      types: ['CUSTOMER', 'SUPPLIER', 'PROJECT', 'PRODUCT', 'PERSONNEL', 'OTHER'],
      label: 'تفصیل مرتبط: مشتریان، خریداران و طرف‌های تجاری',
      shortLabel: 'مشتریان / اشخاص',
      badgeClass: 'bg-sky-100 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200 border border-sky-300 dark:border-sky-800',
      defaultNewType: 'CUSTOMER'
    };
  }

  // 6. Accounts Payable & Liabilities (2*, پرداختنی, تامین‌کنندگان, بستانکاران, تسهیلات)
  if (
    cat === 'LIABILITY' ||
    code.startsWith('2') ||
    /پرداختنی|تامین|فروشند|بستانکاران|وام|تسهیلات/i.test(title)
  ) {
    if (/وام|تسهیلات|ضمانت/i.test(title)) {
      return {
        types: ['BANK', 'SUPPLIER', 'OTHER'],
        label: 'تفصیل مرتبط: بانک‌ها، موسسات اعتباری و تامین‌کنندگان',
        shortLabel: 'بانک / تامین‌کننده',
        badgeClass: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800',
        defaultNewType: 'BANK'
      };
    }
    return {
      types: ['SUPPLIER', 'CUSTOMER', 'PERSONNEL', 'BANK', 'PROJECT', 'OTHER'],
      label: 'تفصیل مرتبط: تامین‌کنندگان، فروشندگان و بستانکاران',
      shortLabel: 'تامین‌کنندگان / اشخاص',
      badgeClass: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-800',
      defaultNewType: 'SUPPLIER'
    };
  }

  // 7. Equity / Capital / Fixed Assets / Default
  return {
    types: ['COST_CENTER', 'PROJECT', 'CUSTOMER', 'SUPPLIER', 'PERSONNEL', 'BANK', 'PRODUCT', 'OTHER'],
    label: 'تفصیل مرتبط: کلیه تفصیل‌های فعال',
    shortLabel: 'تفصیل حساب',
    badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-700',
    defaultNewType: 'OTHER'
  };
}

export interface KolAccountSummary {
  kolAccount: ErpAccount;
  code: string;
  title: string;
  groupCode?: string;
  groupTitle?: string;
  moeinCount: number;
}

export function formatTomanSubtitle(rials: number | undefined | null): string {
  const n = Math.round(Number(rials) || 0);
  if (n <= 0) return '';
  const tomans = Math.floor(n / 10);
  if (tomans <= 0) return '';
  return `${tomans.toLocaleString('fa-IR')} تومان`;
}

/**
 * Standard Accounting Rule:
 * Group (`GROUP`, depth 1) accounts—or ANY parent account that has child sub-accounts—
 * cannot be posted to directly in a voucher! Vouchers post to active leaf accounts (Moein / Sub-accounts),
 * AND if a General (`KOL`, depth 2) account currently has zero child Moein accounts, it is also postable
 * (unless explicitly marked `acceptsVoucher === false`) so no General account ever disappears.
 */
export function isAccountPostableInVoucher(account: ErpAccount, allAccounts: ErpAccount[]): boolean {
  if (account.isActive === false) return false;
  if (account.acceptsVoucher === false) return false;

  const depth = account.layerDepth || (account.level === 'GROUP' ? 1 : account.level === 'KOL' ? 2 : 3);
  // Group accounts (depth 1) are NEVER postable in standard accounting
  if (account.level === 'GROUP' || depth === 1) return false;

  const accCodeStr = String(account.code || '');
  // Check if this account has any child sub-accounts in the chart of accounts
  const hasChildren = allAccounts.some(
    other => {
      const otherCode = String(other?.code || '');
      return (
        other.id !== account.id &&
        (other.parentId === account.id ||
          (other.parentCode && other.parentCode === accCodeStr) ||
          (accCodeStr && otherCode.length > accCodeStr.length && otherCode.startsWith(accCodeStr) && (other.layerDepth || (other.level === 'GROUP' ? 1 : other.level === 'KOL' ? 2 : 3)) > depth))
      );
    }
  );

  if (hasChildren) {
    // Parent accounts that have children cannot receive direct postings
    return false;
  }

  return true;
}

export function getKolAccountsForVoucher(allAccounts: ErpAccount[]): KolAccountSummary[] {
  const byId = new Map<string, ErpAccount>();
  const byCode = new Map<string, ErpAccount>();
  for (const a of allAccounts) {
    byId.set(a.id, a);
    byCode.set(a.code, a);
  }

  const kolAccounts = allAccounts
    .filter(a => a.isActive !== false && (a.level === 'KOL' || a.layerDepth === 2))
    .sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true }));

  return kolAccounts.map(kol => {
    const parentGrp =
      (kol.parentId && byId.get(kol.parentId)) ||
      (kol.parentCode && byCode.get(kol.parentCode)) ||
      undefined;
    const kolCodeStr = String(kol.code || '');
    const moeinCount = allAccounts.filter(
      o => {
        const oCode = String(o?.code || '');
        return (
          o.id !== kol.id &&
          o.isActive !== false &&
          (o.parentId === kol.id ||
            o.parentCode === kolCodeStr ||
            (kolCodeStr && oCode.length > kolCodeStr.length && oCode.startsWith(kolCodeStr) && o.level !== 'GROUP'))
        );
      }
    ).length;

    return {
      kolAccount: kol,
      code: kol.code,
      title: kol.title,
      groupCode: parentGrp?.code,
      groupTitle: parentGrp?.title,
      moeinCount
    };
  });
}

export function getPostableAccountsForVoucher(allAccounts: ErpAccount[]): PostableAccountOption[] {
  const byId = new Map<string, ErpAccount>();
  const byCode = new Map<string, ErpAccount>();
  for (const a of allAccounts) {
    byId.set(a.id, a);
    byCode.set(a.code, a);
  }

  const findParent = (acc: ErpAccount): ErpAccount | undefined => {
    if (acc.parentId && byId.has(acc.parentId)) return byId.get(acc.parentId);
    if (acc.parentCode && byCode.has(acc.parentCode)) return byCode.get(acc.parentCode);
    // Prefix fallback
    const code = acc.code || '';
    for (let len = code.length - 1; len >= 1; len--) {
      const candidate = byCode.get(code.slice(0, len));
      if (candidate && candidate.id !== acc.id) return candidate;
    }
    return undefined;
  };

  const buildOption = (acc: ErpAccount): PostableAccountOption => {
    const isSelfKol = acc.level === 'KOL' || (acc.layerDepth || 0) === 2;
    const p1 = findParent(acc);
    const p2 = p1 ? findParent(p1) : undefined;
    const kolAcc = isSelfKol
      ? acc
      : p1 && (p1.level === 'KOL' || (p1.layerDepth || 0) === 2)
      ? p1
      : p2 && (p2.level === 'KOL' || (p2.layerDepth || 0) === 2)
      ? p2
      : p1 && p1.level !== 'GROUP'
      ? p1
      : undefined;
    const grpAcc =
      p2 && (p2.level === 'GROUP' || (p2.layerDepth || 0) === 1)
        ? p2
        : p1 && (p1.level === 'GROUP' || (p1.layerDepth || 0) === 1)
        ? p1
        : undefined;
    const recommendedTafsilMeta = getRecommendedTafsilTypesForAccount(acc);

    return {
      account: acc,
      code: acc.code,
      title: acc.title,
      kolCode: kolAcc?.code,
      kolTitle: kolAcc?.title,
      groupCode: grpAcc?.code,
      groupTitle: grpAcc?.title,
      fullHierarchyLabel: kolAcc
        ? `${acc.code} — ${acc.title} (کل: ${kolAcc.code} ${kolAcc.title})`
        : `${acc.code} — ${acc.title}`,
      recommendedTafsilMeta
    };
  };

  const strictPostable = allAccounts.filter(a => isAccountPostableInVoucher(a, allAccounts));
  if (strictPostable.length > 0) {
    return strictPostable
      .sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true }))
      .map(buildOption);
  }

  // Fallback if user has only created KOL accounts without MOEIN yet: exclude GROUP (depth 1) and parents with children
  const leafNonGroup = allAccounts.filter(a => {
    if (a.isActive === false || a.acceptsVoucher === false) return false;
    if (a.level === 'GROUP' || a.layerDepth === 1) return false;
    const hasChild = allAccounts.some(o => o.id !== a.id && (o.parentId === a.id || o.parentCode === a.code));
    return !hasChild;
  });

  return (leafNonGroup.length > 0 ? leafNonGroup : allAccounts)
    .sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true }))
    .map(buildOption);
}

export function filterTafsilsForAccount(
  account: ErpAccount | undefined,
  allParties: ErpParty[],
  showAllTypes = false
): {
  recommendedMeta: RecommendedTafsilMeta;
  matchedParties: ErpParty[];
  isFilteredByNature: boolean;
  totalSelectableCount: number;
} {
  const recommendedMeta = getRecommendedTafsilTypesForAccount(account);

  // Exclude pure group folder nodes that have children from being directly selected as a leaf Tafsil
  const parentIdsWithChildren = new Set<string>();
  const parentCodesWithChildren = new Set<string>();
  for (const p of allParties) {
    if (p.parentId) parentIdsWithChildren.add(p.parentId);
    if (p.parentCode) parentCodesWithChildren.add(p.parentCode);
  }

  const selectableParties = allParties.filter(p => {
    if (p.isActive === false) return false;
    const isFolderWithChildren =
      (p.isGroup || p.type === 'GROUP') &&
      (parentIdsWithChildren.has(p.id) || parentCodesWithChildren.has(p.code));
    return !isFolderWithChildren && p.type !== 'GROUP';
  });

  if (showAllTypes || !account) {
    return {
      recommendedMeta,
      matchedParties: selectableParties,
      isFilteredByNature: false,
      totalSelectableCount: selectableParties.length
    };
  }

  const allowedSet = new Set(recommendedMeta.types);
  // Prioritize in the exact order of recommendedMeta.types, then by code
  const typePriority = new Map<ErpParty['type'], number>();
  recommendedMeta.types.forEach((t, i) => typePriority.set(t, i));

  const matched = selectableParties
    .filter(p => allowedSet.has(p.type))
    .sort((a, b) => {
      const pa = typePriority.get(a.type) ?? 99;
      const pb = typePriority.get(b.type) ?? 99;
      if (pa !== pb) return pa - pb;
      return String(a.code || '').localeCompare(String(b.code || ''), 'en', { numeric: true });
    });

  return {
    recommendedMeta,
    matchedParties: matched,
    isFilteredByNature: true,
    totalSelectableCount: selectableParties.length
  };
}

