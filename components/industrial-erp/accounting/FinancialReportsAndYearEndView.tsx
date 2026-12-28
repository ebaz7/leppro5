import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Factory,
  FileSpreadsheet,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Sliders,
  Unlock,
  Users,
  X
} from 'lucide-react';
import { User } from '../../../types';
import { apiCall } from '../../../services/apiService';
import { exportReportHtmlSmart, printHtmlInPage } from '../../../utils/pdfGenerator';
import {
  ErpCompanySummary,
  ErpCutoverConfig,
  ErpSubViewId,
  ErpVoucher,
  ErpVoucherLine,
  IndustrialErpState,
  getTodayJalali
} from '../types';
import { matchesSearchQuery } from '../erpCodeUtils';
import {
  VOUCHER_TYPE_META,
  computeAccountCardLines,
  computeFinancialStatements,
  computeTrialBalanceRows,
  escapeHtml,
  exportRowsToCsv,
  formatRials,
  getDescendantAccountIds,
  getEffectiveAccountingSettings,
  getLevelDisplayTitle
} from './accountingUtils';

interface FinancialReportsAndYearEndViewProps {
  activeSubView: ErpSubViewId;
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  persistErpState: (nextState: IndustrialErpState, toastText?: string) => Promise<void>;
  currentUser: User;
  showToast: (type: 'success' | 'error', text: string) => void;
  cutoffDateInput: string;
  setCutoffDateInput: React.Dispatch<React.SetStateAction<string>>;
  importingTrialBalance: boolean;
  handleImportSayanTrialBalance: () => Promise<void>;
  handleToggleCutoverStage: (stageKey: keyof ErpCutoverConfig) => Promise<void>;
}

const DEFAULT_ACCOUNT_LABELS: { key: keyof ReturnType<typeof getEffectiveAccountingSettings>['defaultAccounts']; label: string }[] = [
  { key: 'cashBank', label: 'حساب پیش‌فرض نقد و بانک' },
  { key: 'receivable', label: 'حساب‌های دریافتنی تجاری (مشتریان)' },
  { key: 'payable', label: 'حساب‌های پرداختنی تجاری (تامین‌کنندگان)' },
  { key: 'inventoryRaw', label: 'موجودی مواد اولیه' },
  { key: 'wipProduction', label: 'کالای در جریان ساخت (WIP)' },
  { key: 'inventoryFinished', label: 'موجودی کالای ساخته‌شده (محصول)' },
  { key: 'salesRevenue', label: 'درآمد فروش محصولات' },
  { key: 'salesReturn', label: 'برگشت از فروش و تخفیفات' },
  { key: 'cogs', label: 'بهای تمام‌شده کالای فروش‌رفته' },
  { key: 'directMaterial', label: 'مواد مستقیم مصرفی تولید' },
  { key: 'directLabor', label: 'دستمزد مستقیم خطوط تولید' },
  { key: 'factoryOverhead', label: 'سربار ساخت کارخانه' },
  { key: 'adminExpense', label: 'هزینه‌های اداری و عمومی' },
  { key: 'vatReceivable', label: 'مالیات ارزش افزوده خرید' },
  { key: 'vatPayable', label: 'مالیات ارزش افزوده فروش' },
  { key: 'incomeSummary', label: 'خلاصه سود و زیان دوره' },
  { key: 'retainedEarnings', label: 'سود (زیان) انباشته' },
  { key: 'openingClosing', label: 'حساب تراز افتتاحیه و اختتامیه' }
];

export const FinancialReportsAndYearEndView: React.FC<FinancialReportsAndYearEndViewProps> = ({
  activeSubView,
  selectedCompany,
  erpState,
  persistErpState,
  currentUser,
  showToast,
  cutoffDateInput,
  setCutoffDateInput,
  importingTrialBalance,
  handleImportSayanTrialBalance,
  handleToggleCutoverStage
}) => {
  const settings = useMemo(() => getEffectiveAccountingSettings(erpState), [erpState]);
  const accounts = useMemo(() => erpState.chartOfAccounts || [], [erpState.chartOfAccounts]);
  const vouchers = useMemo(() => erpState.vouchers || [], [erpState.vouchers]);
  const activeFiscalYear = erpState.activeFiscalYear || selectedCompany.activeFiscalYear || '1405';

  // --- Shared Filters ---
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyWithTurnover, setOnlyWithTurnover] = useState(true);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [includeClosing, setIncludeClosing] = useState(true);
  const [tbFiscalYear, setTbFiscalYear] = useState<string>(activeFiscalYear || 'ALL');
  const [fsFiscalYear, setFsFiscalYear] = useState<string>(activeFiscalYear || 'ALL');
  const [fsDateFrom, setFsDateFrom] = useState('');
  const [fsDateTo, setFsDateTo] = useState('');
  const [fsIncludeDrafts, setFsIncludeDrafts] = useState(false);
  const [journalSortOrder, setJournalSortOrder] = useState<'asc' | 'desc'>('asc');

  // --- Ledger Review State ---
  const [reviewMode, setReviewMode] = useState<'ACCOUNTS' | 'TAFSIL'>('ACCOUNTS');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'GROUP' | 'KOL' | 'MOEIN' | 'TAFZILI'>('ALL');
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [selectedTafsilName, setSelectedTafsilName] = useState<string | null>(null);

  // --- Trial Balance & Legal Books State ---
  const [tbMode, setTbMode] = useState<'TB2' | 'TB4' | 'TB6' | 'TB8' | 'JOURNAL' | 'SUMMARY'>('TB8');
  const [tbDepthFilter, setTbDepthFilter] = useState<'ALL' | 'LEAF' | 'KOL' | 'MOEIN'>('KOL');

  // --- Live Sayan Reconciliation State (Strictly Read-Only Comparison) ---
  const [reconcilingSayan, setReconcilingSayan] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<any | null>(null);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [reconcileOnlyMismatch, setReconcileOnlyMismatch] = useState(false);
  const [kolDiffLoading, setKolDiffLoading] = useState(false);
  const [kolDiffResult, setKolDiffResult] = useState<any | null>(null);

  useEffect(() => {
    setTbFiscalYear(activeFiscalYear || 'ALL');
  }, [activeFiscalYear, selectedCompany.id]);

  // --- Year-End & Overhead Allocation State ---
  const [overheadSourceCode, setOverheadSourceCode] = useState(settings.defaultAccounts.factoryOverhead || '6103');
  const [overheadAmount, setOverheadAmount] = useState('');
  const [overheadNote, setOverheadNote] = useState('تسهیم سربار ساخت کارخانه به خطوط تولید');
  const [allocationTargets, setAllocationTargets] = useState<{ id: string; targetName: string; accountCode: string; percent: number }[]>(() => {
    const lines = erpState.productionLines || [];
    if (lines.length > 0) {
      const equalPct = Math.floor(100 / lines.length);
      return lines.map((ln, idx) => ({
        id: ln.id,
        targetName: ln.name,
        accountCode: settings.defaultAccounts.wipProduction || '110302',
        percent: idx === lines.length - 1 ? 100 - equalPct * (lines.length - 1) : equalPct
      }));
    }
    return [
      { id: 't1', targetName: 'خط تولید ۱', accountCode: settings.defaultAccounts.wipProduction || '110302', percent: 60 },
      { id: 't2', targetName: 'خط تولید ۲', accountCode: settings.defaultAccounts.wipProduction || '110302', percent: 40 }
    ];
  });
  const [nextYearLabel, setNextYearLabel] = useState(() => {
    const num = parseInt(activeFiscalYear, 10);
    return Number.isFinite(num) ? String(num + 1) : '1406';
  });

  // --- Settings State ---
  const [newFiscalYearInput, setNewFiscalYearInput] = useState('');
  const [draftAutoVoucher, setDraftAutoVoucher] = useState(settings.autoVoucherEnabled);
  const [draftAllowEditFinal, setDraftAllowEditFinal] = useState(settings.allowEditFinalizedVoucher);
  const [draftDefaults, setDraftDefaults] = useState(settings.defaultAccounts);

  // --- Pagination State (prevents DOM freeze & gives working Prev/Next navigation) ---
  const [ledgerPage, setLedgerPage] = useState(1);
  const [cardPage, setCardPage] = useState(1);
  const [tbPage, setTbPage] = useState(1);
  const [journalPage, setJournalPage] = useState(1);
  const LEDGER_PAGE_SIZE = 50;
  const CARD_PAGE_SIZE = 80;
  const TB_PAGE_SIZE = 80;
  const JOURNAL_PAGE_SIZE = 80;

  useEffect(() => {
    setLedgerPage(1);
  }, [reviewMode, levelFilter, searchQuery, dateFrom, dateTo, onlyWithTurnover, includeDrafts, selectedCompany.id]);

  useEffect(() => {
    setCardPage(1);
  }, [selectedAccountId, selectedTafsilName, dateFrom, dateTo, includeDrafts, selectedCompany.id]);

  useEffect(() => {
    setTbPage(1);
    setJournalPage(1);
  }, [tbMode, tbDepthFilter, dateFrom, dateTo, onlyWithTurnover, includeDrafts, selectedCompany.id]);

  const needsRolledTrialBalance =
    (activeSubView === 'fin_ledger_review' && reviewMode === 'ACCOUNTS') ||
    (activeSubView === 'fin_trial_balance' && String(tbMode || '').startsWith('TB') && tbDepthFilter !== 'LEAF');

  const needsLeafTrialBalance =
    (activeSubView === 'fin_trial_balance' && String(tbMode || '').startsWith('TB') && tbDepthFilter === 'LEAF') ||
    activeSubView === 'fin_year_end';

  const needsTafsilSummary = activeSubView === 'fin_ledger_review' && reviewMode === 'TAFSIL';
  const needsStatements = activeSubView === 'fin_financial_statements' || activeSubView === 'fin_year_end';

  const handleReconcileWithSayan = async () => {
    setReconcilingSayan(true);
    setReconcileError(null);
    setKolDiffResult(null);
    try {
      const fyToUse =
        tbFiscalYear && tbFiscalYear !== 'ALL'
          ? tbFiscalYear
          : erpState.cutoverConfig?.sayanAccountingLiveSync?.fiscalYear ?? undefined;
      const res = await apiCall('/industrial-erp/reconcile-sayan-trial-balance', 'POST', {
        companyId: selectedCompany.id,
        fiscalYear: fyToUse,
        dateFrom: dateFrom.trim(),
        dateTo: dateTo.trim(),
        includeClosing,
        includeDrafts
      });
      if (!res?.success) {
        throw new Error(res?.error || 'خطا در مقایسه تراز با سایان');
      }
      setReconcileResult(res);
      showToast(
        res.isFullyMatched ? 'success' : 'error',
        res.isFullyMatched
          ? `تراز کل دلکام و سایان در تمام ${Number(res.totalAccountsCompared || 0).toLocaleString('fa-IR')} حساب کل ۱۰۰٪ منطبق است.`
          : `${Number(res.mismatchedAccountsCount || 0).toLocaleString('fa-IR')} حساب کل دارای مغایرت با سایان است. روی «بررسی اسناد» کلیک کنید.`
      );
    } catch (err: any) {
      const msg = err?.message || 'ارتباط با سرویس مقایسه زنده سایان برقرار نشد.';
      setReconcileError(msg);
      showToast('error', msg);
    } finally {
      setReconcilingSayan(false);
    }
  };

  const handleInspectKolDiff = async (kolCode: string) => {
    setKolDiffLoading(true);
    setKolDiffResult(null);
    try {
      const res = await apiCall('/industrial-erp/reconcile-sayan-trial-balance/kol-diff', 'POST', {
        companyId: selectedCompany.id,
        fiscalYear: reconcileResult?.fiscalYear ?? erpState.cutoverConfig?.sayanAccountingLiveSync?.fiscalYear ?? undefined,
        kolCode,
        dateFrom: dateFrom.trim(),
        dateTo: dateTo.trim(),
        includeClosing,
        includeDrafts
      });
      if (!res?.success) throw new Error(res?.error || 'خطا در دریافت اسناد مغایر');
      setKolDiffResult(res);
    } catch (err: any) {
      showToast('error', err?.message || 'خطا در دریافت ریز اسناد مغایر حساب کل');
    } finally {
      setKolDiffLoading(false);
    }
  };

  // --- Computed Balances (Lazy-gated by activeSubView to prevent section freeze) ---
  const trialBalanceRolled = useMemo(
    () =>
      needsRolledTrialBalance
        ? computeTrialBalanceRows(accounts, vouchers, {
            dateFrom,
            dateTo,
            fiscalYear: activeSubView === 'fin_trial_balance' ? tbFiscalYear : undefined,
            includeDrafts,
            includeClosing,
            onlyWithTurnover,
            rollupHierarchy: true
          })
        : [],
    [needsRolledTrialBalance, accounts, vouchers, dateFrom, dateTo, activeSubView, tbFiscalYear, includeDrafts, includeClosing, onlyWithTurnover]
  );

  const trialBalanceLeaf = useMemo(
    () =>
      needsLeafTrialBalance
        ? computeTrialBalanceRows(accounts, vouchers, {
            dateFrom,
            dateTo,
            fiscalYear: activeSubView === 'fin_trial_balance' ? tbFiscalYear : undefined,
            includeDrafts,
            includeClosing,
            onlyWithTurnover,
            rollupHierarchy: false
          })
        : [],
    [needsLeafTrialBalance, accounts, vouchers, dateFrom, dateTo, activeSubView, tbFiscalYear, includeDrafts, includeClosing, onlyWithTurnover]
  );

  const tafsilSummaryRows = useMemo(() => {
    if (!needsTafsilSummary) return [];
    const map = new Map<string, { key: string; code: string; name: string; debit: number; credit: number; count: number }>();
    for (const v of vouchers) {
      if (!includeDrafts && v.status === 'DRAFT') continue;
      if (dateFrom && v.dateJalali && v.dateJalali < dateFrom) continue;
      if (dateTo && v.dateJalali && v.dateJalali > dateTo) continue;
      for (const l of v.lines || []) {
        const name = (l.tafziliName || '').trim();
        if (!name) continue;
        const key = name;
        const cur = map.get(key) || {
          key,
          code: l.tafziliCode || '-',
          name,
          debit: 0,
          credit: 0,
          count: 0
        };
        cur.debit += Number(l.debit) || 0;
        cur.credit += Number(l.credit) || 0;
        cur.count += 1;
        if (!cur.code || cur.code === '-') cur.code = l.tafziliCode || '-';
        map.set(key, cur);
      }
    }
    return Array.from(map.values())
      .filter(r => !searchQuery.trim() || matchesSearchQuery(searchQuery, [r.code, r.name]))
      .sort((a, b) => (b.debit + b.credit) - (a.debit + a.credit));
  }, [needsTafsilSummary, vouchers, includeDrafts, dateFrom, dateTo, searchQuery]);

  // Selected Account Card Lines (gathers account + all descendant codes when a parent Group/Kol is selected!)
  const selectedAccountObj = useMemo(
    () => accounts.find(a => a.id === selectedAccountId) || null,
    [accounts, selectedAccountId]
  );

  const accountCardRows = useMemo(() => {
    if (activeSubView !== 'fin_ledger_review') return [];
    if (reviewMode === 'ACCOUNTS' && selectedAccountId) {
      const descIds = getDescendantAccountIds(selectedAccountId, accounts);
      const validCodes = new Set<string>();
      for (const a of accounts) {
        if (descIds.has(a.id)) validCodes.add(a.code);
      }
      if (String(selectedAccountId || '').startsWith('orphan_')) {
        validCodes.add(String(selectedAccountId).replace(/^orphan_/, ''));
      }
      return computeAccountCardLines(vouchers, (line, v) => {
        if (!includeDrafts && v.status === 'DRAFT') return false;
        if (dateFrom && v.dateJalali && v.dateJalali < dateFrom) return false;
        if (dateTo && v.dateJalali && v.dateJalali > dateTo) return false;
        return validCodes.has(line.accountCode);
      }, accounts);
    }
    if (reviewMode === 'TAFSIL' && selectedTafsilName) {
      return computeAccountCardLines(vouchers, (line, v) => {
        if (!includeDrafts && v.status === 'DRAFT') return false;
        if (dateFrom && v.dateJalali && v.dateJalali < dateFrom) return false;
        if (dateTo && v.dateJalali && v.dateJalali > dateTo) return false;
        return (line.tafziliName || '').trim() === selectedTafsilName;
      }, accounts);
    }
    return [];
  }, [activeSubView, reviewMode, selectedAccountId, selectedTafsilName, accounts, vouchers, includeDrafts, dateFrom, dateTo]);

  // Financial Statements (only computed when viewing Financial Statements or Year-End)
  const statements = useMemo(
    () =>
      needsStatements
        ? computeFinancialStatements(accounts, vouchers, erpState.productionVouchers || [], {
            dateFrom: fsDateFrom,
            dateTo: fsDateTo,
            fiscalYear: fsFiscalYear,
            includeDrafts: fsIncludeDrafts
          })
        : {
            revenues: [],
            cogsItems: [],
            expenses: [],
            totalRevenue: 0,
            totalCogs: 0,
            grossProfit: 0,
            totalExpenses: 0,
            netProfit: 0,
            assets: [],
            liabilities: [],
            equity: [],
            totalAssets: 0,
            totalLiabilities: 0,
            totalLiabilitiesAndEquity: 0,
            isBalanceSheetBalanced: true,
            industrialCosting: {
              directMaterial: 0,
              directLabor: 0,
              factoryOverhead: 0,
              totalManufacturedCost: 0,
              producedWeightKg: 0,
              unitCostPerKg: 0
            }
          },
    [needsStatements, accounts, vouchers, erpState.productionVouchers, fsDateFrom, fsDateTo, fsFiscalYear, fsIncludeDrafts]
  );

  // Reusable clean pagination bar for desktop/mobile/Android
  const renderPaginationBar = (
    page: number,
    totalItems: number,
    pageSize: number,
    onChangePage: (next: number) => void,
    unitLabel: string
  ) => {
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    if (totalPages <= 1) return null;
    const safePage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (safePage - 1) * pageSize + 1;
    const endIdx = Math.min(safePage * pageSize, totalItems);
    return (
      <div className="px-3 py-2.5 bg-slate-100/80 dark:bg-slate-800/80 border-y border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-slate-700 dark:text-slate-200">
          نمایش {startIdx.toLocaleString('fa-IR')} تا {endIdx.toLocaleString('fa-IR')} از {totalItems.toLocaleString('fa-IR')} {unitLabel}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onChangePage(1)}
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-bold text-slate-800 dark:text-slate-100 disabled:opacity-40 cursor-pointer"
          >
            ابتدا
          </button>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onChangePage(Math.max(1, safePage - 1))}
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-bold text-slate-800 dark:text-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <ChevronRight size={14} />
            <span>صفحه قبل</span>
          </button>
          <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-mono font-black">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onChangePage(Math.min(totalPages, safePage + 1))}
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-bold text-slate-800 dark:text-slate-100 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <span>صفحه بعد</span>
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onChangePage(totalPages)}
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-bold text-slate-800 dark:text-slate-100 disabled:opacity-40 cursor-pointer"
          >
            انتها
          </button>
        </div>
      </div>
    );
  };

  // --- Print Helpers (All HTML Escaped via escapeHtml) ---
  const printLedgerCard = (cardTitle: string) => {
    const sumD = accountCardRows.reduce((s, r) => s + r.debit, 0);
    const sumC = accountCardRows.reduce((s, r) => s + r.credit, 0);
    const rowsHtml = accountCardRows
      .map(
        (r, idx) => `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td style="font-family:monospace;">#${escapeHtml(r.voucherNo)}</td>
        <td style="font-family:monospace;">${escapeHtml(r.dateJalali)}</td>
        <td style="font-family:monospace;">${escapeHtml(r.accountCode)}</td>
        <td>${escapeHtml(r.tafziliName)}</td>
        <td>${escapeHtml(r.description)}</td>
        <td style="text-align:left;font-family:monospace;">${r.debit.toLocaleString('en-US')}</td>
        <td style="text-align:left;font-family:monospace;">${r.credit.toLocaleString('en-US')}</td>
        <td style="text-align:left;font-family:monospace;font-weight:700;">${r.runningBalance.toLocaleString('en-US')} (${escapeHtml(r.balanceSide)})</td>
      </tr>`
      )
      .join('');

    const html = `<!DOCTYPE html><html dir="rtl" lang="fa"><head><meta charset="utf-8" />
    <title>${escapeHtml(cardTitle)}</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: Tahoma, Vazirmatn, sans-serif; font-size: 11px; color: #0f172a; }
      h1 { margin: 0 0 4px 0; font-size: 15px; }
      table { width: 100%; border-collapse: collapse; margin-top: 10px; }
      th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: right; }
      th { background: #f1f5f9; }
      tfoot td { background: #e2e8f0; font-weight: 700; }
    </style></head><body>
    <h1>${escapeHtml(selectedCompany.name)} — کارت حساب: ${escapeHtml(cardTitle)}</h1>
    <div>دوره مالی: ${escapeHtml(activeFiscalYear)} | تاریخ چاپ: ${escapeHtml(getTodayJalali())}</div>
    <table><thead><tr>
      <th>ردیف</th><th>سند</th><th>تاریخ</th><th>کد حساب</th><th>تفصیل</th><th>شرح</th>
      <th>بدهکار</th><th>بستانکار</th><th>مانده تجمعی</th>
    </tr></thead><tbody>${rowsHtml}</tbody><tfoot><tr>
      <td colspan="6">جمع گردش کارت حساب:</td>
      <td style="text-align:left;font-family:monospace;">${sumD.toLocaleString('en-US')}</td>
      <td style="text-align:left;font-family:monospace;">${sumC.toLocaleString('en-US')}</td>
      <td style="text-align:left;font-family:monospace;">${Math.abs(sumD - sumC).toLocaleString('en-US')} (${sumD > sumC ? 'بد' : sumC > sumD ? 'بس' : 'تسویه'})</td>
    </tr></tfoot></table></body></html>`;
    printHtmlInPage(html, 'landscape', `کارت_حساب_${cardTitle}`, { skipStyleInjection: true });
  };

  const exportOrPrintFinancialStatements = (downloadPdf = false) => {
    const mkRows = (items: { code: string; title: string; amount: number }[]) =>
      items
        .map(
          x => `<tr><td style="font-family:monospace;">${escapeHtml(x.code)}</td><td>${escapeHtml(x.title)}</td><td style="text-align:left;font-family:monospace;font-weight:700;">${Math.round(x.amount).toLocaleString('en-US')}</td></tr>`
        )
        .join('') || '<tr><td colspan="3" style="text-align:center;color:#64748b;">گردشی ثبت نشده است</td></tr>';

    const bsProfit =
      statements.totalLiabilitiesAndEquity -
      statements.totalLiabilities -
      statements.equity.reduce((s, x) => s + x.amount, 0);
    const periodLabel = fsFiscalYear === 'ALL' ? 'تمام سال‌های مالی' : `سال مالی ${fsFiscalYear}`;
    const rangeLabel =
      fsDateFrom || fsDateTo
        ? `از ${fsDateFrom || 'ابتدا'} تا ${fsDateTo || 'انتها'}`
        : 'کل بازه زمانی';
    const fileSlug = `صورت_های_مالی_${selectedCompany.name}_${fsFiscalYear}${fsDateFrom || fsDateTo ? `_${(fsDateFrom || 'start').replace(/\//g, '-')}_${(fsDateTo || 'end').replace(/\//g, '-')}` : ''}`;

    const html = `<!DOCTYPE html><html dir="rtl" lang="fa"><head><meta charset="utf-8" />
    <title>صورت‌های مالی ${escapeHtml(selectedCompany.name)}</title>
    <style>
      @page { size: A4 portrait; margin: 11mm; }
      body { font-family: Tahoma, Vazirmatn, sans-serif; font-size: 10.5px; color: #0f172a; line-height: 1.5; }
      .header { border-bottom: 2px solid #1e293b; padding-bottom: 8px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
      h1 { font-size: 15px; margin: 0 0 3px 0; color: #0f172a; }
      .meta { font-size: 10px; color: #475569; }
      .kpis { display: table; width: 100%; border-collapse: separate; border-spacing: 6px 0; margin: 8px -6px 12px -6px; }
      .kpi { display: table-cell; width: 25%; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 8px; background: #f8fafc; vertical-align: top; }
      .kpi-lbl { font-size: 9px; color: #64748b; }
      .kpi-val { font-size: 11.5px; font-weight: 700; font-family: monospace; margin-top: 2px; color: #0f172a; }
      h2 { font-size: 12px; margin: 12px 0 5px 0; border-bottom: 1px solid #94a3b8; padding-bottom: 3px; color: #1e293b; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 8px; page-break-inside: auto; }
      tr { page-break-inside: avoid; }
      th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: right; }
      th { background: #f1f5f9; font-weight: 700; }
      .tot { background: #e2e8f0; font-weight: 700; }
      .final { background: #0f172a; color: #fff; font-weight: 700; }
      .sigs { display: table; width: 100%; margin-top: 22px; text-align: center; font-size: 10px; color: #334155; }
      .sig-cell { display: table-cell; width: 33.3%; padding-top: 28px; border-top: 1px dashed #94a3b8; }
    </style></head><body>
    <div class="header">
      <div>
        <h1>صورت‌های مالی اساسی — ${escapeHtml(selectedCompany.name)}</h1>
        <div class="meta">${escapeHtml(periodLabel)} | بازه: ${escapeHtml(rangeLabel)} | واحد: ریال${fsIncludeDrafts ? ' (شامل پیش‌نویس)' : ''}</div>
      </div>
      <div class="meta">تاریخ تهیه: ${escapeHtml(getTodayJalali())}</div>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-lbl">جمع درآمد و فروش</div><div class="kpi-val">${Math.round(statements.totalRevenue).toLocaleString('en-US')}</div></div>
      <div class="kpi"><div class="kpi-lbl">سود (زیان) خالص دوره</div><div class="kpi-val">${Math.round(statements.netProfit).toLocaleString('en-US')}</div></div>
      <div class="kpi"><div class="kpi-lbl">جمع کل دارایی‌ها</div><div class="kpi-val">${Math.round(statements.totalAssets).toLocaleString('en-US')}</div></div>
      <div class="kpi"><div class="kpi-lbl">وضعیت ترازنامه</div><div class="kpi-val" style="font-family:Tahoma,sans-serif;font-size:10px;">${statements.isBalanceSheetBalanced ? 'متوازن' : `اختلاف: ${Math.round(Math.abs(statements.totalAssets - statements.totalLiabilitiesAndEquity)).toLocaleString('en-US')}`}</div></div>
    </div>
    <h2>۱. صورت سود و زیان${fsDateFrom ? ` (${escapeHtml(rangeLabel)})` : ''}</h2>
    <table><thead><tr><th style="width:90px;">کد</th><th>شرح</th><th style="width:150px;">مبلغ (ریال)</th></tr></thead><tbody>
      ${mkRows(statements.revenues)}
      <tr class="tot"><td colspan="2">جمع درآمدها و فروش</td><td style="text-align:left;font-family:monospace;">${Math.round(statements.totalRevenue).toLocaleString('en-US')}</td></tr>
      ${mkRows(statements.cogsItems)}
      <tr class="tot"><td colspan="2">سود (زیان) ناخالص</td><td style="text-align:left;font-family:monospace;">${Math.round(statements.grossProfit).toLocaleString('en-US')}</td></tr>
      ${mkRows(statements.expenses)}
      <tr class="final"><td colspan="2">سود (زیان) خالص دوره</td><td style="text-align:left;font-family:monospace;">${Math.round(statements.netProfit).toLocaleString('en-US')}</td></tr>
    </tbody></table>
    <h2>۲. ترازنامه (صورت وضعیت مالی${fsDateTo ? ` تا ${escapeHtml(fsDateTo)}` : ''})</h2>
    <table><thead><tr><th style="width:90px;">کد</th><th>دارایی‌ها</th><th style="width:150px;">مبلغ (ریال)</th></tr></thead><tbody>
      ${mkRows(statements.assets)}
      <tr class="tot"><td colspan="2">جمع کل دارایی‌ها</td><td style="text-align:left;font-family:monospace;">${Math.round(statements.totalAssets).toLocaleString('en-US')}</td></tr>
    </tbody></table>
    <table><thead><tr><th style="width:90px;">کد</th><th>بدهی‌ها و حقوق صاحبان سهام</th><th style="width:150px;">مبلغ (ریال)</th></tr></thead><tbody>
      ${mkRows(statements.liabilities)}
      ${mkRows(statements.equity)}
      <tr><td>—</td><td>سود (زیان) انباشته / جاری تا پایان بازه</td><td style="text-align:left;font-family:monospace;">${Math.round(bsProfit).toLocaleString('en-US')}</td></tr>
      <tr class="final"><td colspan="2">جمع بدهی‌ها و حقوق صاحبان سهام</td><td style="text-align:left;font-family:monospace;">${Math.round(statements.totalLiabilitiesAndEquity).toLocaleString('en-US')}</td></tr>
    </tbody></table>
    ${statements.industrialCosting.totalManufacturedCost > 0 ? `
    <h2>۳. گزارش بهای تمام‌شده کالای ساخته‌شده (حسابداری صنعتی)</h2>
    <table><thead><tr><th>مواد مستقیم</th><th>دستمزد مستقیم</th><th>سربار ساخت</th><th>جمع بهای تولید</th><th>وزن تولید (KG)</th></tr></thead>
    <tbody><tr>
      <td style="font-family:monospace;text-align:left;">${Math.round(statements.industrialCosting.directMaterial).toLocaleString('en-US')}</td>
      <td style="font-family:monospace;text-align:left;">${Math.round(statements.industrialCosting.directLabor).toLocaleString('en-US')}</td>
      <td style="font-family:monospace;text-align:left;">${Math.round(statements.industrialCosting.factoryOverhead).toLocaleString('en-US')}</td>
      <td style="font-family:monospace;text-align:left;font-weight:700;">${Math.round(statements.industrialCosting.totalManufacturedCost).toLocaleString('en-US')}</td>
      <td style="font-family:monospace;text-align:center;">${Number(statements.industrialCosting.producedWeightKg || 0).toLocaleString('en-US')}</td>
    </tr></tbody></table>` : ''}
    <div class="sigs">
      <div class="sig-cell">تهیه‌کننده / حسابدار</div>
      <div class="sig-cell">مدیر مالی</div>
      <div class="sig-cell">مدیرعامل</div>
    </div>
    </body></html>`;

    if (downloadPdf) {
      void exportReportHtmlSmart(html, fileSlug, 'portrait', { downloadPdf: true });
    } else {
      printHtmlInPage(html, 'portrait', fileSlug, { skipStyleInjection: true });
    }
  };

  const exportOrPrintTrialBalance = (
    opts: {
      tbRows: typeof trialBalanceLeaf;
      tbTotals: {
        openD: number; openC: number; openNetD: number; openNetC: number;
        perD: number; perC: number; perNetD: number; perNetC: number;
        totD: number; totC: number; endD: number; endC: number;
      };
      journalLines: ReturnType<typeof computeAccountCardLines>;
      summaryByType: { label: string; count: number; debit: number; credit: number }[];
    },
    downloadPdf = false
  ) => {
    const { tbRows, tbTotals, journalLines, summaryByType } = opts;
    const modeLabelMap: Record<typeof tbMode, string> = {
      TB8: 'تراز آزمایشی ۸ ستونی',
      TB6: 'تراز آزمایشی ۶ ستونی',
      TB4: 'تراز آزمایشی ۴ ستونی',
      TB2: 'تراز آزمایشی ۲ ستونی',
      JOURNAL: 'دفتر روزنامه',
      SUMMARY: 'سند خلاصه'
    };
    const depthLabelMap: Record<string, string> = {
      KOL: 'سطح کل',
      MOEIN: 'سطح معین',
      LEAF: 'سطح ثبت اسناد',
      ALL: 'تمام سطوح'
    };
    const modeTitle = modeLabelMap[tbMode];
    const fyText = tbFiscalYear === 'ALL' ? 'همه سال‌ها' : `سال مالی ${tbFiscalYear}`;
    const rangeText = dateFrom || dateTo ? `از ${dateFrom || 'ابتدا'} تا ${dateTo || 'انتها'}` : 'کل بازه';
    const isLandscape = tbMode === 'TB8' || tbMode === 'TB6' || tbMode === 'JOURNAL';
    const orientation: 'landscape' | 'portrait' = isLandscape ? 'landscape' : 'portrait';
    const fmt = (n: number) => Math.round(Number(n) || 0).toLocaleString('en-US');

    let tableHtml = '';
    if (String(tbMode).startsWith('TB')) {
      const headCols =
        tbMode === 'TB8'
          ? `<tr>
              <th rowspan="2" style="width:60px;">کد</th><th rowspan="2">نام حساب</th>
              <th colspan="2">ابتدای دوره</th><th colspan="2">گردش طی دوره</th><th colspan="2">مانده طی دوره</th><th colspan="2">پایان دوره</th>
            </tr>
            <tr><th>بدهکار</th><th>بستانکار</th><th>بدهکار</th><th>بستانکار</th><th>بدهکار</th><th>بستانکار</th><th>بدهکار</th><th>بستانکار</th></tr>`
          : tbMode === 'TB6'
          ? `<tr>
              <th rowspan="2" style="width:65px;">کد</th><th rowspan="2">نام حساب</th>
              <th colspan="2">ابتدای دوره</th><th colspan="2">گردش طی دوره</th><th colspan="2">پایان دوره</th>
            </tr>
            <tr><th>بدهکار</th><th>بستانکار</th><th>بدهکار</th><th>بستانکار</th><th>بدهکار</th><th>بستانکار</th></tr>`
          : tbMode === 'TB4'
          ? `<tr><th style="width:70px;">کد</th><th>نام حساب</th><th>جمع بدهکار</th><th>جمع بستانکار</th><th>مانده بدهکار</th><th>مانده بستانکار</th></tr>`
          : `<tr><th style="width:75px;">کد</th><th>نام حساب</th><th>مانده بدهکار</th><th>مانده بستانکار</th></tr>`;

      const bodyRows =
        tbRows
          .map(r => {
            const cells =
              tbMode === 'TB8'
                ? `<td class="num">${fmt(r.openingNetDebit ?? r.openingDebit)}</td><td class="num">${fmt(r.openingNetCredit ?? r.openingCredit)}</td>
                   <td class="num">${fmt(r.periodDebit)}</td><td class="num">${fmt(r.periodCredit)}</td>
                   <td class="num">${fmt(r.periodNetDebit ?? 0)}</td><td class="num">${fmt(r.periodNetCredit ?? 0)}</td>
                   <td class="num b">${fmt(r.endingDebit)}</td><td class="num b">${fmt(r.endingCredit)}</td>`
                : tbMode === 'TB6'
                ? `<td class="num">${fmt(r.openingNetDebit ?? r.openingDebit)}</td><td class="num">${fmt(r.openingNetCredit ?? r.openingCredit)}</td>
                   <td class="num">${fmt(r.periodDebit)}</td><td class="num">${fmt(r.periodCredit)}</td>
                   <td class="num b">${fmt(r.endingDebit)}</td><td class="num b">${fmt(r.endingCredit)}</td>`
                : tbMode === 'TB4'
                ? `<td class="num">${fmt(r.totalDebit)}</td><td class="num">${fmt(r.totalCredit)}</td>
                   <td class="num b">${fmt(r.endingDebit)}</td><td class="num b">${fmt(r.endingCredit)}</td>`
                : `<td class="num b">${fmt(r.endingDebit)}</td><td class="num b">${fmt(r.endingCredit)}</td>`;
            return `<tr><td class="mono">${escapeHtml(r.code)}</td><td>${escapeHtml(r.title)}</td>${cells}</tr>`;
          })
          .join('') || `<tr><td colspan="${tbMode === 'TB8' ? 10 : tbMode === 'TB6' ? 8 : tbMode === 'TB4' ? 6 : 4}" style="text-align:center;color:#64748b;">ردیفی یافت نشد</td></tr>`;

      const footCells =
        tbMode === 'TB8'
          ? `<td class="num">${fmt(tbTotals.openNetD)}</td><td class="num">${fmt(tbTotals.openNetC)}</td>
             <td class="num">${fmt(tbTotals.perD)}</td><td class="num">${fmt(tbTotals.perC)}</td>
             <td class="num">${fmt(tbTotals.perNetD)}</td><td class="num">${fmt(tbTotals.perNetC)}</td>
             <td class="num">${fmt(tbTotals.endD)}</td><td class="num">${fmt(tbTotals.endC)}</td>`
          : tbMode === 'TB6'
          ? `<td class="num">${fmt(tbTotals.openNetD)}</td><td class="num">${fmt(tbTotals.openNetC)}</td>
             <td class="num">${fmt(tbTotals.perD)}</td><td class="num">${fmt(tbTotals.perC)}</td>
             <td class="num">${fmt(tbTotals.endD)}</td><td class="num">${fmt(tbTotals.endC)}</td>`
          : tbMode === 'TB4'
          ? `<td class="num">${fmt(tbTotals.totD)}</td><td class="num">${fmt(tbTotals.totC)}</td>
             <td class="num">${fmt(tbTotals.endD)}</td><td class="num">${fmt(tbTotals.endC)}</td>`
          : `<td class="num">${fmt(tbTotals.endD)}</td><td class="num">${fmt(tbTotals.endC)}</td>`;

      tableHtml = `<table><thead>${headCols}</thead><tbody>${bodyRows}</tbody><tfoot><tr class="tot"><td colspan="2">جمع کل (${tbRows.length.toLocaleString('fa-IR')} حساب)</td>${footCells}</tr></tfoot></table>`;
    } else if (tbMode === 'JOURNAL') {
      const sumD = journalLines.reduce((s, r) => s + r.debit, 0);
      const sumC = journalLines.reduce((s, r) => s + r.credit, 0);
      const rowsHtml =
        journalLines
          .slice(0, 1500)
          .map(
            r => `<tr>
              <td class="mono">#${escapeHtml(r.voucherNo)}</td>
              <td class="mono">${escapeHtml(r.dateJalali)}</td>
              <td class="mono">${escapeHtml(r.accountCode)}</td>
              <td>${escapeHtml(r.accountTitle)}</td>
              <td>${escapeHtml(r.tafziliName)}</td>
              <td>${escapeHtml(r.description)}</td>
              <td class="num">${fmt(r.debit)}</td>
              <td class="num">${fmt(r.credit)}</td>
            </tr>`
          )
          .join('') || '<tr><td colspan="8" style="text-align:center;color:#64748b;">ردیفی یافت نشد</td></tr>';
      const capNote = journalLines.length > 1500 ? `<div style="font-size:9px;color:#b45309;margin-top:4px;">توجه: برای جلوگیری از سنگین شدن فایل، ۱۵۰۰ ردیف نخست از ${journalLines.length.toLocaleString('fa-IR')} ردیف در این خروجی درج شده است؛ برای کل ردیف‌ها از CSV یا بازه تاریخ کوتاه‌تر استفاده کنید.</div>` : '';
      tableHtml = `<table><thead><tr>
        <th style="width:60px;">سند</th><th style="width:74px;">تاریخ</th><th style="width:70px;">کد</th>
        <th>عنوان حساب</th><th>تفصیل</th><th>شرح</th><th style="width:105px;">بدهکار</th><th style="width:105px;">بستانکار</th>
      </tr></thead><tbody>${rowsHtml}</tbody><tfoot><tr class="tot">
        <td colspan="6">جمع کل (${journalLines.length.toLocaleString('fa-IR')} ردیف)</td>
        <td class="num">${fmt(sumD)}</td><td class="num">${fmt(sumC)}</td>
      </tr></tfoot></table>${capNote}`;
    } else {
      const sumCnt = summaryByType.reduce((s, r) => s + r.count, 0);
      const sumD = summaryByType.reduce((s, r) => s + r.debit, 0);
      const sumC = summaryByType.reduce((s, r) => s + r.credit, 0);
      const rowsHtml =
        summaryByType
          .map(
            s => `<tr><td>${escapeHtml(s.label)}</td><td class="mono" style="text-align:center;">${s.count.toLocaleString('en-US')}</td><td class="num">${fmt(s.debit)}</td><td class="num">${fmt(s.credit)}</td></tr>`
          )
          .join('') || '<tr><td colspan="4" style="text-align:center;color:#64748b;">سندی یافت نشد</td></tr>';
      tableHtml = `<table><thead><tr><th>گروه نوع سند</th><th style="width:90px;">تعداد اسناد</th><th style="width:160px;">جمع بدهکار (ریال)</th><th style="width:160px;">جمع بستانکار (ریال)</th></tr></thead>
      <tbody>${rowsHtml}</tbody><tfoot><tr class="tot"><td>جمع کل</td><td class="mono" style="text-align:center;">${sumCnt.toLocaleString('en-US')}</td><td class="num">${fmt(sumD)}</td><td class="num">${fmt(sumC)}</td></tr></tfoot></table>`;
    }

    const fileSlug = `${modeTitle.replace(/\s+/g, '_')}_${selectedCompany.name}_${tbFiscalYear}${dateFrom || dateTo ? `_${(dateFrom || 'start').replace(/\//g, '-')}_${(dateTo || 'end').replace(/\//g, '-')}` : ''}`;
    const html = `<!DOCTYPE html><html dir="rtl" lang="fa"><head><meta charset="utf-8" />
    <title>${escapeHtml(modeTitle)} — ${escapeHtml(selectedCompany.name)}</title>
    <style>
      @page { size: A4 ${orientation}; margin: 9mm; }
      body { font-family: Tahoma, Vazirmatn, sans-serif; font-size: ${tbMode === 'TB8' ? '9px' : '10px'}; color: #0f172a; }
      .header { border-bottom: 2px solid #1e293b; padding-bottom: 6px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: flex-end; gap: 10px; }
      h1 { font-size: 14px; margin: 0 0 2px 0; }
      .meta { font-size: 9.5px; color: #475569; }
      table { width: 100%; border-collapse: collapse; margin-top: 6px; }
      thead { display: table-header-group; }
      tr { page-break-inside: avoid; }
      th, td { border: 1px solid #cbd5e1; padding: ${tbMode === 'TB8' ? '3.5px 4px' : '4.5px 6px'}; text-align: right; }
      th { background: #f1f5f9; font-weight: 700; text-align: center; }
      .mono { font-family: monospace; white-space: nowrap; }
      .num { font-family: monospace; text-align: left; white-space: nowrap; }
      .b { font-weight: 700; }
      .tot td { background: #e2e8f0; font-weight: 700; }
    </style></head><body>
    <div class="header">
      <div>
        <h1>${escapeHtml(modeTitle)} — ${escapeHtml(selectedCompany.name)}</h1>
        <div class="meta">${escapeHtml(fyText)} | ${String(tbMode).startsWith('TB') ? `${escapeHtml(depthLabelMap[tbDepthFilter] || tbDepthFilter)} | ` : ''}بازه: ${escapeHtml(rangeText)}${tbMode === 'JOURNAL' ? ` | ترتیب تاریخ: ${journalSortOrder === 'desc' ? 'جدیدترین به قدیمی‌ترین' : 'قدیمی‌ترین به جدیدترین'}` : ''} | واحد: ریال</div>
      </div>
      <div class="meta">تاریخ چاپ: ${escapeHtml(getTodayJalali())}</div>
    </div>
    ${tableHtml}
    </body></html>`;

    if (downloadPdf) {
      void exportReportHtmlSmart(html, fileSlug, orientation, { downloadPdf: true });
    } else {
      printHtmlInPage(html, orientation, fileSlug, { skipStyleInjection: true });
    }
  };

  // --- Year-End & Allocation Handlers ---
  const handlePostOverheadAllocation = async () => {
    const totalAmt = Math.round(Number(overheadAmount) || 0);
    if (totalAmt <= 0) {
      showToast('error', 'مبلغ سربار قابل تسهیم باید بزرگ‌تر از صفر باشد.');
      return;
    }
    const pctSum = allocationTargets.reduce((s, t) => s + (Number(t.percent) || 0), 0);
    if (Math.abs(pctSum - 100) > 0.01) {
      showToast('error', `جمع درصدهای تسهیم باید دقیقاً ۱۰۰٪ باشد (جمع فعلی: ${pctSum}٪).`);
      return;
    }
    const srcAcc = accounts.find(a => a.code === overheadSourceCode);
    const vNo = erpState.nextVoucherNo || 1001;
    let allocatedSoFar = 0;
    const debitLines: ErpVoucherLine[] = allocationTargets.map((t, idx) => {
      const isLast = idx === allocationTargets.length - 1;
      const share = isLast ? totalAmt - allocatedSoFar : Math.round((totalAmt * t.percent) / 100);
      allocatedSoFar += share;
      const targetAcc = accounts.find(a => a.code === t.accountCode);
      return {
        id: `ovh_d_${Date.now()}_${idx}`,
        accountId: targetAcc?.id,
        accountCode: t.accountCode,
        accountTitle: targetAcc?.title || 'کالای در جریان ساخت / مرکز هزینه',
        tafziliName: t.targetName,
        debit: share,
        credit: 0,
        description: `سهم ${t.percent}٪ ${overheadNote} — ${t.targetName}`
      };
    });

    const creditLine: ErpVoucherLine = {
      id: `ovh_c_${Date.now()}`,
      accountId: srcAcc?.id,
      accountCode: overheadSourceCode,
      accountTitle: srcAcc?.title || 'سربار ساخت کارخانه',
      tafziliName: 'تسهیم سربار صنعتی',
      debit: 0,
      credit: totalAmt,
      description: overheadNote
    };

    const created: ErpVoucher = {
      id: `vch_ovh_${Date.now()}`,
      voucherNo: vNo,
      dateJalali: getTodayJalali(),
      fiscalYear: activeFiscalYear,
      type: 'ADJUSTMENT',
      status: 'FINALIZED',
      description: `${overheadNote} (مبلغ ${formatRials(totalAmt)} ریال)`,
      autoGenerated: true,
      createdBy: currentUser.fullName,
      createdAt: Date.now(),
      lines: [...debitLines, creditLine]
    };

    await persistErpState(
      { ...erpState, vouchers: [created, ...vouchers], nextVoucherNo: vNo + 1 },
      `سند تسهیم سربار #${vNo} با موفقیت صادر و ثبت شد.`
    );
    setOverheadAmount('');
  };

  const handleCloseTemporaryAccounts = async () => {
    const leafRows = computeTrialBalanceRows(accounts, vouchers, {
      rollupHierarchy: false,
      onlyWithTurnover: true,
      includeDrafts: false
    });
    const tempRows = leafRows.filter(
      r => r.category === 'REVENUE' || r.category === 'COGS' || r.category === 'EXPENSE'
    );
    const lines: ErpVoucherLine[] = [];
    let netProfitDiff = 0; // positive => profit (credit retained earnings)

    for (const r of tempRows) {
      const net = r.totalDebit - r.totalCredit;
      if (Math.abs(net) < 0.01) continue;
      if (net > 0) {
        // Account has Debit balance -> Credit it to close
        lines.push({
          id: `cls_t_${r.code}_${Date.now()}`,
          accountCode: r.code,
          accountTitle: r.title,
          tafziliName: 'بستن حساب‌های موقت',
          debit: 0,
          credit: Math.round(net),
          description: `بستن حساب موقت ${r.title} پایان دوره ${activeFiscalYear}`
        });
        netProfitDiff -= Math.round(net);
      } else {
        // Account has Credit balance -> Debit it to close
        const amt = Math.round(Math.abs(net));
        lines.push({
          id: `cls_t_${r.code}_${Date.now()}`,
          accountCode: r.code,
          accountTitle: r.title,
          tafziliName: 'بستن حساب‌های موقت',
          debit: amt,
          credit: 0,
          description: `بستن حساب موقت ${r.title} پایان دوره ${activeFiscalYear}`
        });
        netProfitDiff += amt;
      }
    }

    if (lines.length === 0) {
      showToast('error', 'هیچ حساب موقت (درآمد/بهای تمام‌شده/هزینه) دارای مانده باز برای بستن وجود ندارد.');
      return;
    }

    const retCode = settings.defaultAccounts.retainedEarnings || '3102';
    const retAcc = accounts.find(a => a.code === retCode);
    if (netProfitDiff !== 0) {
      lines.push({
        id: `cls_ret_${Date.now()}`,
        accountId: retAcc?.id,
        accountCode: retCode,
        accountTitle: retAcc?.title || 'سود (زیان) انباشته',
        tafziliName: `دوره مالی ${activeFiscalYear}`,
        debit: netProfitDiff < 0 ? Math.abs(netProfitDiff) : 0,
        credit: netProfitDiff > 0 ? netProfitDiff : 0,
        description:
          netProfitDiff > 0
            ? `انتقال سود خالص دوره مالی ${activeFiscalYear} به سود انباشته`
            : `انتقال زیان خالص دوره مالی ${activeFiscalYear} به زیان انباشته`
      });
    }

    const vNo = erpState.nextVoucherNo || 1001;
    const created: ErpVoucher = {
      id: `vch_cls_tmp_${Date.now()}`,
      voucherNo: vNo,
      dateJalali: getTodayJalali(),
      fiscalYear: activeFiscalYear,
      type: 'CLOSING',
      status: 'FINALIZED',
      description: `سند بستن حساب‌های موقت و انتقال سود/زیان دوره ${activeFiscalYear}`,
      autoGenerated: true,
      createdBy: currentUser.fullName,
      createdAt: Date.now(),
      lines
    };

    await persistErpState(
      { ...erpState, vouchers: [created, ...vouchers], nextVoucherNo: vNo + 1 },
      `سند بستن حساب‌های موقت #${vNo} صادر شد.`
    );
  };

  const handleIssuePermanentVoucher = async (mode: 'CLOSING' | 'OPENING') => {
    const leafRows = computeTrialBalanceRows(accounts, vouchers, {
      rollupHierarchy: false,
      onlyWithTurnover: true,
      includeDrafts: false
    });
    const permRows = leafRows.filter(
      r => r.category === 'ASSET' || r.category === 'LIABILITY' || r.category === 'EQUITY'
    );
    const lines: ErpVoucherLine[] = [];
    let totalD = 0;
    let totalC = 0;

    for (const r of permRows) {
      const net = Math.round(r.totalDebit - r.totalCredit);
      if (net === 0) continue;
      if (mode === 'CLOSING') {
        // Reverse permanent balances to close
        const d = net < 0 ? Math.abs(net) : 0;
        const c = net > 0 ? net : 0;
        totalD += d;
        totalC += c;
        lines.push({
          id: `cls_p_${r.code}_${Date.now()}`,
          accountCode: r.code,
          accountTitle: r.title,
          tafziliName: `اختتامیه ${activeFiscalYear}`,
          debit: d,
          credit: c,
          description: `بستن حساب دائم ${r.title} - سند اختتامیه`
        });
      } else {
        // Carry forward permanent balances into Opening voucher
        const d = net > 0 ? net : 0;
        const c = net < 0 ? Math.abs(net) : 0;
        totalD += d;
        totalC += c;
        lines.push({
          id: `opn_p_${r.code}_${Date.now()}`,
          accountCode: r.code,
          accountTitle: r.title,
          tafziliName: `افتتاحیه ${nextYearLabel}`,
          debit: d,
          credit: c,
          description: `انتقال مانده حساب دائم ${r.title} به دوره ${nextYearLabel}`
        });
      }
    }

    if (lines.length === 0) {
      showToast('error', 'هیچ حساب دائمی (دارایی/بدهی/سرمایه) دارای مانده برای این عملیات یافت نشد.');
      return;
    }

    const diff = totalD - totalC;
    if (diff !== 0) {
      const ocCode = settings.defaultAccounts.openingClosing || '9101';
      const ocAcc = accounts.find(a => a.code === ocCode);
      lines.push({
        id: `oc_bal_${Date.now()}`,
        accountId: ocAcc?.id,
        accountCode: ocCode,
        accountTitle: ocAcc?.title || 'تراز افتتاحیه و اختتامیه',
        tafziliName: mode === 'CLOSING' ? activeFiscalYear : nextYearLabel,
        debit: diff < 0 ? Math.abs(diff) : 0,
        credit: diff > 0 ? diff : 0,
        description: 'ترازکننده سند افتتاحیه/اختتامیه (معادل سود/زیان نبسته دوره)'
      });
    }

    const vNo = erpState.nextVoucherNo || 1001;
    const created: ErpVoucher = {
      id: `vch_${mode.toLowerCase()}_${Date.now()}`,
      voucherNo: vNo,
      dateJalali: getTodayJalali(),
      fiscalYear: mode === 'OPENING' ? nextYearLabel : activeFiscalYear,
      type: mode === 'CLOSING' ? 'CLOSING' : 'OPENING_CUTOVER',
      status: 'FINALIZED',
      description:
        mode === 'CLOSING'
          ? `سند اختتامیه بستن حساب‌های دائم دوره مالی ${activeFiscalYear}`
          : `سند افتتاحیه دوره مالی جدید ${nextYearLabel} (نقل از ${activeFiscalYear})`,
      autoGenerated: true,
      createdBy: currentUser.fullName,
      createdAt: Date.now(),
      lines
    };

    const existingYears = Array.from(new Set([...(erpState.fiscalYears || [activeFiscalYear]), nextYearLabel]));
    await persistErpState(
      {
        ...erpState,
        fiscalYears: mode === 'OPENING' ? existingYears : erpState.fiscalYears,
        vouchers: [created, ...vouchers],
        nextVoucherNo: vNo + 1
      },
      mode === 'CLOSING'
        ? `سند اختتامیه #${vNo} صادر شد.`
        : `سند افتتاحیه دوره ${nextYearLabel} با شماره #${vNo} ثبت شد.`
    );
  };

  // =========================================================================
  // VIEW 1: fin_ledger_review (Drill-down Account & Tafsil Review + Card)
  // =========================================================================
  if (activeSubView === 'fin_ledger_review') {
    const displayedAccounts = trialBalanceRolled.filter(r => {
      if (levelFilter !== 'ALL') {
        if (levelFilter === 'TAFZILI') {
          if (r.level !== 'TAFZILI' && r.level !== 'SUB_TAFZILI') return false;
        } else if (r.level !== levelFilter) {
          return false;
        }
      }
      if (searchQuery.trim()) {
        return matchesSearchQuery(searchQuery, [r.code, r.title]);
      }
      return true;
    });

    const cardTitle =
      reviewMode === 'ACCOUNTS'
        ? selectedAccountObj
          ? `${selectedAccountObj.code} — ${selectedAccountObj.title}`
          : selectedAccountId?.replace(/^orphan_/, '') || ''
        : selectedTafsilName || '';

    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen size={18} className="text-indigo-600" />
                <span>مرور جامع حساب‌ها، تفصیل‌ها و کارت حساب اشخاص — «{selectedCompany.name}»</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                روی هر حساب (حتی گروه یا کل جهت تجمیع زیرشاخه‌ها) یا هر شخص/تفصیل کلیک کنید تا کارت حساب با مانده تجمعی نمایش داده شود.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setReviewMode('ACCOUNTS');
                  setSelectedTafsilName(null);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  reviewMode === 'ACCOUNTS'
                    ? 'bg-indigo-600 text-white'
                    : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                }`}
              >
                مرور سرفصل حساب‌ها
              </button>
              <button
                type="button"
                onClick={() => {
                  setReviewMode('TAFSIL');
                  setSelectedAccountId(null);
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                  reviewMode === 'TAFSIL'
                    ? 'bg-teal-600 text-white'
                    : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                }`}
              >
                <Users size={14} />
                <span>مرور تفصیل و اشخاص</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 text-xs items-center">
            <div className="lg:col-span-4 relative">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="جستجوی کد یا عنوان حساب / نام شخص..."
                className="w-full min-h-[40px] pr-8 pl-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
            {reviewMode === 'ACCOUNTS' && (
              <div className="lg:col-span-2">
                <select
                  value={levelFilter}
                  onChange={e => setLevelFilter(e.target.value as any)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="ALL">همه سطوح درختی</option>
                  <option value="GROUP">سطح گروه</option>
                  <option value="KOL">سطح کل</option>
                  <option value="MOEIN">سطح معین</option>
                  <option value="TAFZILI">سطح تفصیل و زیرتفصیل</option>
                </select>
              </div>
            )}
            <div className="lg:col-span-2">
              <input
                type="text"
                value={dateFrom}
                onChange={e => setDateFrom(e.target.value)}
                placeholder="از تاریخ 1405/01/01"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={dateTo}
                onChange={e => setDateTo(e.target.value)}
                placeholder="تا تاریخ 1405/12/29"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <label className="lg:col-span-2 flex items-center gap-2 cursor-pointer font-bold">
              <input
                type="checkbox"
                checked={onlyWithTurnover}
                onChange={e => setOnlyWithTurnover(e.target.checked)}
                className="w-4 h-4 accent-indigo-600"
              />
              <span>فقط دارای گردش</span>
            </label>
          </div>
        </div>

        {/* Summary Table */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          {renderPaginationBar(
            ledgerPage,
            reviewMode === 'ACCOUNTS' ? displayedAccounts.length : tafsilSummaryRows.length,
            LEDGER_PAGE_SIZE,
            setLedgerPage,
            reviewMode === 'ACCOUNTS' ? 'حساب' : 'تفصیل'
          )}
          <div className="overflow-x-auto max-h-[420px] overflow-y-auto overscroll-y-contain touch-pan-y custom-scrollbar">
            {reviewMode === 'ACCOUNTS' ? (
              <table className="w-full text-right text-xs min-w-[760px]">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 z-10 border-b-2 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-black">
                  <tr>
                    <th className="py-3 px-3 whitespace-nowrap">کد حساب</th>
                    <th className="py-3 px-3 whitespace-nowrap">عنوان سرفصل</th>
                    <th className="py-3 px-3 whitespace-nowrap">سطح</th>
                    <th className="py-3 px-3 whitespace-nowrap">گردش بدهکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">گردش بستانکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">مانده بدهکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">مانده بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {displayedAccounts
                    .slice((Math.min(ledgerPage, Math.max(1, Math.ceil(displayedAccounts.length / LEDGER_PAGE_SIZE))) - 1) * LEDGER_PAGE_SIZE, Math.min(ledgerPage, Math.max(1, Math.ceil(displayedAccounts.length / LEDGER_PAGE_SIZE))) * LEDGER_PAGE_SIZE)
                    .map(row => (
                    <tr
                      key={row.accountId}
                      onClick={() => setSelectedAccountId(row.accountId)}
                      className={`cursor-pointer transition-colors ${
                        selectedAccountId === row.accountId
                          ? 'bg-indigo-50 dark:bg-indigo-950/50'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                        {row.code}
                      </td>
                      <td
                        className={`py-2.5 px-3 ${row.depth <= 2 ? 'font-black text-slate-900 dark:text-white' : 'font-semibold'}`}
                        style={{ paddingRight: `${12 + Math.min(row.depth - 1, 6) * 14}px` }}
                      >
                        {row.title}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-500 whitespace-nowrap">
                        {getLevelDisplayTitle({ id: row.accountId, code: row.code, title: row.title, level: row.level, nature: 'DEBIT' }, row.depth, settings.layers)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(row.totalDebit)}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(row.totalCredit)}</td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {formatRials(row.endingDebit)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                        {formatRials(row.endingCredit)}
                      </td>
                    </tr>
                  ))}
                  {displayedAccounts.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        حسابی با این شرایط یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-right text-xs min-w-[720px]">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 z-10 border-b-2 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-black">
                  <tr>
                    <th className="py-3 px-3 whitespace-nowrap">کد تفصیل</th>
                    <th className="py-3 px-3 whitespace-nowrap">نام شخص / تفصیل</th>
                    <th className="py-3 px-3 whitespace-nowrap">تعداد آرتیکل</th>
                    <th className="py-3 px-3 whitespace-nowrap">گردش بدهکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">گردش بستانکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">مانده بدهکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">مانده بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {tafsilSummaryRows
                    .slice((Math.min(ledgerPage, Math.max(1, Math.ceil(tafsilSummaryRows.length / LEDGER_PAGE_SIZE))) - 1) * LEDGER_PAGE_SIZE, Math.min(ledgerPage, Math.max(1, Math.ceil(tafsilSummaryRows.length / LEDGER_PAGE_SIZE))) * LEDGER_PAGE_SIZE)
                    .map(row => {
                    const net = row.debit - row.credit;
                    return (
                      <tr
                        key={row.key}
                        onClick={() => setSelectedTafsilName(row.name)}
                        className={`cursor-pointer transition-colors ${
                          selectedTafsilName === row.name
                            ? 'bg-teal-50 dark:bg-teal-950/50'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-teal-700 dark:text-teal-300 whitespace-nowrap">
                          {row.code}
                        </td>
                        <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white">{row.name}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{row.count}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(row.debit)}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(row.credit)}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                          {net > 0 ? formatRials(net) : '۰'}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                          {net < 0 ? formatRials(Math.abs(net)) : '۰'}
                        </td>
                      </tr>
                    );
                  })}
                  {tafsilSummaryRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        گردشی برای تفصیل‌ها یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
          {renderPaginationBar(
            ledgerPage,
            reviewMode === 'ACCOUNTS' ? displayedAccounts.length : tafsilSummaryRows.length,
            LEDGER_PAGE_SIZE,
            setLedgerPage,
            reviewMode === 'ACCOUNTS' ? 'حساب' : 'تفصیل'
          )}
        </div>

        {/* Running-Balance Account Card */}
        {(selectedAccountId || selectedTafsilName) && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-black text-sm text-indigo-900 dark:text-indigo-200">
                  کارت حساب (ریز گردش با مانده تجمعی): {cardTitle}
                </h3>
                <div className="text-[11px] text-slate-500 mt-0.5">{accountCardRows.length} ردیف آرتیکل ثبت‌شده</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => printLedgerCard(cardTitle)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer size={14} />
                  <span>چاپ کارت حساب</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToCsv(
                      `کارت_حساب_${cardTitle}`,
                      ['شماره سند', 'تاریخ', 'کد حساب', 'تفصیل', 'شرح', 'بدهکار', 'بستانکار', 'مانده', 'تشخیص'],
                      accountCardRows.map(r => [
                        r.voucherNo,
                        r.dateJalali,
                        r.accountCode,
                        r.tafziliName,
                        r.description,
                        r.debit,
                        r.credit,
                        r.runningBalance,
                        r.balanceSide
                      ])
                    )
                  }
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download size={14} />
                  <span>اکسل CSV</span>
                </button>
              </div>
            </div>

            {renderPaginationBar(cardPage, accountCardRows.length, CARD_PAGE_SIZE, setCardPage, 'ردیف آرتیکل')}
            <div className="overflow-x-auto max-h-96 overflow-y-auto overscroll-y-contain touch-pan-y custom-scrollbar">
              <table className="w-full text-right text-xs min-w-[780px]">
                <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 z-10 border-b-2 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-black">
                  <tr>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">سند</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">تاریخ</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">کد حساب</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">تفصیل</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">شرح آرتیکل</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">بدهکار</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">بستانکار</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">مانده تجمعی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {accountCardRows
                    .slice((Math.min(cardPage, Math.max(1, Math.ceil(accountCardRows.length / CARD_PAGE_SIZE))) - 1) * CARD_PAGE_SIZE, Math.min(cardPage, Math.max(1, Math.ceil(accountCardRows.length / CARD_PAGE_SIZE))) * CARD_PAGE_SIZE)
                    .map(r => (
                    <tr key={r.lineId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-2.5 font-mono font-bold text-indigo-600 whitespace-nowrap">#{r.voucherNo}</td>
                      <td className="py-2 px-2.5 font-mono text-slate-500 whitespace-nowrap">{r.dateJalali}</td>
                      <td className="py-2 px-2.5 font-mono whitespace-nowrap">{r.accountCode}</td>
                      <td className="py-2 px-2.5">{r.tafziliName}</td>
                      <td className="py-2 px-2.5 text-slate-700 dark:text-slate-300">{r.description}</td>
                      <td className="py-2 px-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-300 font-bold whitespace-nowrap">
                        {formatRials(r.debit)}
                      </td>
                      <td className="py-2 px-2.5 font-mono tabular-nums text-indigo-700 dark:text-indigo-300 font-bold whitespace-nowrap">
                        {formatRials(r.credit)}
                      </td>
                      <td className="py-2 px-2.5 font-mono tabular-nums font-black whitespace-nowrap">
                        {formatRials(r.runningBalance)} <span className="text-[10px] text-slate-500">({r.balanceSide})</span>
                      </td>
                    </tr>
                  ))}
                  {accountCardRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-slate-500">
                        آرتیکلی در این بازه زمانی یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {renderPaginationBar(cardPage, accountCardRows.length, CARD_PAGE_SIZE, setCardPage, 'ردیف آرتیکل')}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: fin_trial_balance (2/4/6-Col Trial Balance + Journal + Summary)
  // =========================================================================
  if (activeSubView === 'fin_trial_balance') {
    const tbRows =
      tbDepthFilter === 'LEAF'
        ? trialBalanceLeaf
        : tbDepthFilter === 'KOL'
        ? trialBalanceRolled.filter(r => r.level === 'KOL')
        : tbDepthFilter === 'MOEIN'
        ? trialBalanceRolled.filter(r => r.level === 'MOEIN')
        : trialBalanceRolled;

    const tbTotals = tbRows.reduce(
      (acc, r) => ({
        openD: acc.openD + r.openingDebit,
        openC: acc.openC + r.openingCredit,
        openNetD: acc.openNetD + (r.openingNetDebit ?? r.openingDebit),
        openNetC: acc.openNetC + (r.openingNetCredit ?? r.openingCredit),
        perD: acc.perD + r.periodDebit,
        perC: acc.perC + r.periodCredit,
        perNetD: acc.perNetD + (r.periodNetDebit ?? 0),
        perNetC: acc.perNetC + (r.periodNetCredit ?? 0),
        totD: acc.totD + r.totalDebit,
        totC: acc.totC + r.totalCredit,
        endD: acc.endD + r.endingDebit,
        endC: acc.endC + r.endingCredit
      }),
      { openD: 0, openC: 0, openNetD: 0, openNetC: 0, perD: 0, perC: 0, perNetD: 0, perNetC: 0, totD: 0, totC: 0, endD: 0, endC: 0 }
    );
    const availableFiscalYears = Array.from(
      new Set([activeFiscalYear, ...(erpState.fiscalYears || [])].filter(Boolean))
    );

    const journalLinesRaw =
      tbMode === 'JOURNAL'
        ? computeAccountCardLines(vouchers, (_l, v) => {
            if (!includeDrafts && v.status === 'DRAFT') return false;
            if (dateFrom && v.dateJalali && v.dateJalali < dateFrom) return false;
            if (dateTo && v.dateJalali && v.dateJalali > dateTo) return false;
            return true;
          }, accounts)
        : [];
    const journalLines =
      tbMode === 'JOURNAL' && journalSortOrder === 'desc'
        ? [...journalLinesRaw].reverse()
        : journalLinesRaw;

    const summaryByType = Object.keys(VOUCHER_TYPE_META)
      .map(typeKey => {
        const list = vouchers.filter(v => {
          if (v.type !== typeKey) return false;
          if (!includeDrafts && v.status === 'DRAFT') return false;
          if (dateFrom && v.dateJalali && v.dateJalali < dateFrom) return false;
          if (dateTo && v.dateJalali && v.dateJalali > dateTo) return false;
          return true;
        });
        const debit = list.reduce(
          (s, v) => s + (v.lines || []).reduce((ls, l) => ls + (Number(l.debit) || 0), 0),
          0
        );
        const credit = list.reduce(
          (s, v) => s + (v.lines || []).reduce((ls, l) => ls + (Number(l.credit) || 0), 0),
          0
        );
        return {
          type: typeKey as keyof typeof VOUCHER_TYPE_META,
          label: VOUCHER_TYPE_META[typeKey as keyof typeof VOUCHER_TYPE_META].label,
          count: list.length,
          debit,
          credit
        };
      })
      .filter(x => x.count > 0);

    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Scale size={18} className="text-indigo-600" />
                <span>تراز آزمایشی (۲، ۴ و ۶ ستونی)، دفتر روزنامه و سند خلاصه — «{selectedCompany.name}»</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'TB8', label: 'تراز ۸ ستونی (سایان)' },
                  { id: 'TB2', label: 'تراز ۲ ستونی' },
                  { id: 'TB4', label: 'تراز ۴ ستونی' },
                  { id: 'TB6', label: 'تراز ۶ ستونی' },
                  { id: 'JOURNAL', label: 'دفتر روزنامه' },
                  { id: 'SUMMARY', label: 'سند خلاصه' }
                ] as const
              ).map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setTbMode(m.id)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                    tbMode === m.id
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800'
                  }`}
                >
                  {m.label}
                </button>
              ))}
              <button
                type="button"
                disabled={reconcilingSayan}
                onClick={handleReconcileWithSayan}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                title="مقایسه زنده تراز کل دلکام با اسناد واقعی سایان (بدون کپی یا دستکاری اعداد)"
              >
                <RefreshCw size={14} className={reconcilingSayan ? 'animate-spin' : ''} />
                <span>{reconcilingSayan ? 'در حال مقایسه...' : 'تطبیق زنده با سایان'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `تراز_آزمایشی_${selectedCompany.name}`,
                    ['کد حساب', 'عنوان حساب', 'ابتدای دوره بدهکار', 'ابتدای دوره بستانکار', 'گردش طی دوره بدهکار', 'گردش طی دوره بستانکار', 'مانده طی دوره بدهکار', 'مانده طی دوره بستانکار', 'پایان دوره بدهکار', 'پایان دوره بستانکار'],
                    tbRows.map(r => [
                      r.code,
                      r.title,
                      r.openingNetDebit ?? r.openingDebit,
                      r.openingNetCredit ?? r.openingCredit,
                      r.periodDebit,
                      r.periodCredit,
                      r.periodNetDebit ?? 0,
                      r.periodNetCredit ?? 0,
                      r.endingDebit,
                      r.endingCredit
                    ])
                  )
                }
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Download size={14} />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportOrPrintTrialBalance({ tbRows, tbTotals, journalLines, summaryByType }, false)
                }
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
                title="چاپ گزارش فعلی (تراز، دفتر روزنامه یا سند خلاصه)"
              >
                <Printer size={14} />
                <span>چاپ</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportOrPrintTrialBalance({ tbRows, tbTotals, journalLines, summaryByType }, true)
                }
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
                title="دانلود مستقیم خروجی PDF گزارش فعلی"
              >
                <Download size={14} />
                <span>PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 text-xs items-center">
            {tbMode === 'JOURNAL' && (
              <div className="lg:col-span-3">
                <button
                  type="button"
                  onClick={() => setJournalSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'))}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowUpDown size={14} className="text-indigo-600" />
                  <span>{journalSortOrder === 'desc' ? 'مرتب‌سازی: جدید به قدیم' : 'مرتب‌سازی: قدیم به جدید'}</span>
                </button>
              </div>
            )}
            {String(tbMode || '').startsWith('TB') && (
              <div className="lg:col-span-3">
                <select
                  value={tbDepthFilter}
                  onChange={e => setTbDepthFilter(e.target.value as any)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
                >
                  <option value="KOL">تراز تجمیعی در سطح کل (مطابق سایان)</option>
                  <option value="MOEIN">تراز تجمیعی در سطح معین</option>
                  <option value="LEAF">سطح ثبت اسناد (بدون همپوشانی)</option>
                  <option value="ALL">تمام سطوح درختی</option>
                </select>
              </div>
            )}
            <div className="lg:col-span-2">
              <select
                value={tbFiscalYear}
                onChange={e => setTbFiscalYear(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                {availableFiscalYears.map(fy => (
                  <option key={fy} value={fy}>سال مالی {fy}</option>
                ))}
                <option value="ALL">همه سال‌ها</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={dateFrom}
                onChange={e => setDateFrom(e.target.value)}
                placeholder="از تاریخ (1405/01/01)"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={dateTo}
                onChange={e => setDateTo(e.target.value)}
                placeholder="تا تاریخ (1405/06/30)"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div className="lg:col-span-3 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithTurnover}
                  onChange={e => setOnlyWithTurnover(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span>فقط دارای گردش</span>
              </label>
              <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeDrafts}
                  onChange={e => setIncludeDrafts(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span>پیش‌نویس</span>
              </label>
              <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeClosing}
                  onChange={e => setIncludeClosing(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span>اختتامیه</span>
              </label>
            </div>
          </div>
        </div>

        {/* Live Sayan Reconciliation Result Panel */}
        {reconcileError && (
          <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 rounded-2xl p-3.5 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle size={16} />
              <span>{reconcileError}</span>
            </div>
            <button type="button" onClick={() => setReconcileError(null)} className="p-1 cursor-pointer">
              <X size={15} />
            </button>
          </div>
        )}

        {reconcileResult && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {reconcileResult.isFullyMatched ? (
                  <CheckCircle2 size={20} className="text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle size={20} className="text-amber-600 shrink-0" />
                )}
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    {reconcileResult.isFullyMatched
                      ? `تراز کل دلکام با سایان کاملاً منطبق است (${reconcileResult.matchedAccountsCount} حساب کل)`
                      : `گزارش مغایرت زنده با تراز کل سایان — ${reconcileResult.mismatchedAccountsCount} حساب کل دارای اختلاف`}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    سال مالی: {reconcileResult.fiscalYearShamsi || reconcileResult.fiscalYear} | بازه: {reconcileResult.dateFromJalali || 'ابتدا'} تا {reconcileResult.dateToJalali || 'انتها'} | اسناد دلکام: {Number(reconcileResult.dalkamDiagnostics?.voucherCount || 0).toLocaleString('fa-IR')} (افتتاحیه: {Number(reconcileResult.dalkamDiagnostics?.openingVoucherCount || 0).toLocaleString('fa-IR')}) | اسناد سایان: {Number(reconcileResult.sayanDiagnostics?.activeVoucherCount || 0).toLocaleString('fa-IR')} (حذف‌شده در سایان: {Number(reconcileResult.sayanDiagnostics?.deletedVoucherCount || 0).toLocaleString('fa-IR')})
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reconcileOnlyMismatch}
                    onChange={e => setReconcileOnlyMismatch(e.target.checked)}
                    className="w-4 h-4 accent-amber-600"
                  />
                  <span>فقط حساب‌های مغایر</span>
                </label>
                <button
                  type="button"
                  onClick={() => { setReconcileResult(null); setKolDiffResult(null); }}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                  title="بستن پنل مقایسه"
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
              {[
                { label: 'اختلاف ابتدای دوره (بدهکار)', val: reconcileResult.totalsDiff?.openingNetDebit || 0, sayan: reconcileResult.sayanTotals?.openingNetDebit || 0 },
                { label: 'اختلاف گردش طی دوره (بدهکار)', val: reconcileResult.totalsDiff?.periodDebit || 0, sayan: reconcileResult.sayanTotals?.periodDebit || 0 },
                { label: 'اختلاف مانده طی دوره (بدهکار)', val: reconcileResult.totalsDiff?.periodNetDebit || 0, sayan: reconcileResult.sayanTotals?.periodNetDebit || 0 },
                { label: 'اختلاف پایان دوره (بدهکار)', val: reconcileResult.totalsDiff?.endingDebit || 0, sayan: reconcileResult.sayanTotals?.endingDebit || 0 }
              ].map(card => (
                <div
                  key={card.label}
                  className={`p-2.5 rounded-xl border ${Math.abs(card.val) <= 1 ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800' : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800'}`}
                >
                  <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300">{card.label}</div>
                  <div className={`font-mono font-black text-sm mt-0.5 ${Math.abs(card.val) <= 1 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                    {Math.abs(card.val) <= 1 ? '۰ (منطبق)' : formatRials(card.val)}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">سایان: {formatRials(card.sayan)}</div>
                </div>
              ))}
            </div>

            <div className="overflow-x-auto custom-scrollbar border border-slate-200 dark:border-slate-700 rounded-xl">
              <table className="w-full text-right text-xs min-w-[780px]">
                <thead className="bg-slate-100 dark:bg-slate-800 font-black">
                  <tr>
                    <th className="py-2 px-2.5">کل</th>
                    <th className="py-2 px-2.5">نام حساب</th>
                    <th className="py-2 px-2.5">وضعیت</th>
                    <th className="py-2 px-2.5">اختلاف ابتدای دوره</th>
                    <th className="py-2 px-2.5">اختلاف گردش بد</th>
                    <th className="py-2 px-2.5">اختلاف گردش بس</th>
                    <th className="py-2 px-2.5">اختلاف مانده پایان</th>
                    <th className="py-2 px-2.5">علت‌یابی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(reconcileResult.rows || [])
                    .filter((r: any) => !reconcileOnlyMismatch || !r.isMatched)
                    .map((r: any) => (
                      <tr key={r.kolCode} className={r.isMatched ? 'hover:bg-slate-50 dark:hover:bg-slate-800/30' : 'bg-amber-50/40 dark:bg-amber-950/15'}>
                        <td className="py-2 px-2.5 font-mono font-bold">{r.kolCode}</td>
                        <td className="py-2 px-2.5 font-semibold">{r.title}</td>
                        <td className="py-2 px-2.5 whitespace-nowrap">
                          {r.isMatched ? (
                            <span className="text-emerald-700 dark:text-emerald-300 font-bold">منطبق</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-300 font-bold">مغایر</span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">{formatRials((r.diff?.openingNetDebit || 0) - (r.diff?.openingNetCredit || 0))}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">{formatRials(r.diff?.periodDebit || 0)}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">{formatRials(r.diff?.periodCredit || 0)}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums font-bold">{formatRials((r.diff?.endingDebit || 0) - (r.diff?.endingCredit || 0))}</td>
                        <td className="py-2 px-2.5">
                          <button
                            type="button"
                            onClick={() => handleInspectKolDiff(r.kolCode)}
                            disabled={kolDiffLoading}
                            className="px-2.5 py-1 rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-bold hover:bg-indigo-50 dark:hover:bg-indigo-950/30 cursor-pointer whitespace-nowrap"
                          >
                            بررسی اسناد
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            {kolDiffLoading && (
              <div className="p-3 text-center text-xs font-bold text-indigo-600">در حال مقایسه تک‌تک اسناد حساب کل با سایان...</div>
            )}

            {kolDiffResult && (
              <div className="border border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 rounded-xl p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-black text-indigo-900 dark:text-indigo-200">
                    ریز اسناد مغایر حساب کل {kolDiffResult.kolCode} — {kolDiffResult.totalDiffVouchers} سند سایان دارای اختلاف | {kolDiffResult.manualOnlyVouchersCount} سند دستی دلکام
                  </div>
                  <button type="button" onClick={() => setKolDiffResult(null)} className="p-1 cursor-pointer"><X size={14} /></button>
                </div>
                {kolDiffResult.diffs?.length === 0 ? (
                  <div className="text-emerald-700 dark:text-emerald-300 font-bold">هیچ مغایرتی در اسناد منتقل‌شده از سایان یافت نشد.</div>
                ) : (
                  <div className="overflow-x-auto custom-scrollbar max-h-72 overflow-y-auto">
                    <table className="w-full text-right text-[11px] min-w-[680px]">
                      <thead className="bg-white dark:bg-slate-900 sticky top-0 font-bold">
                        <tr>
                          <th className="py-1.5 px-2">بایگانی</th>
                          <th className="py-1.5 px-2">علت مغایرت</th>
                          <th className="py-1.5 px-2">سایان (بد / بس)</th>
                          <th className="py-1.5 px-2">دلکام (بد / بس)</th>
                          <th className="py-1.5 px-2">تاریخ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-indigo-100 dark:divide-indigo-900">
                        {(kolDiffResult.diffs || []).map((d: any) => (
                          <tr key={d.archiveCode}>
                            <td className="py-1.5 px-2 font-mono font-bold">#{d.archiveCode}</td>
                            <td className="py-1.5 px-2 font-bold text-amber-800 dark:text-amber-300">{d.label}</td>
                            <td className="py-1.5 px-2 font-mono">{d.sayan ? `${formatRials(d.sayan.debit)} / ${formatRials(d.sayan.credit)}` : '-'}</td>
                            <td className="py-1.5 px-2 font-mono">{d.dalkam ? `${formatRials(d.dalkam.debit)} / ${formatRials(d.dalkam.credit)}` : '-'}</td>
                            <td className="py-1.5 px-2 font-mono">{d.sayan?.dateJalali || d.dalkam?.dateJalali || '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
          {String(tbMode || '').startsWith('TB') && (
            <>
              {renderPaginationBar(tbPage, tbRows.length, TB_PAGE_SIZE, setTbPage, 'حساب تراز')}
              <div className="overflow-x-auto custom-scrollbar">
                <table className={`w-full text-right text-xs ${tbMode === 'TB8' ? 'min-w-[1180px]' : 'min-w-[820px]'}`}>
                  <thead className="bg-slate-100 dark:bg-slate-800 border-b-2 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-black">
                    {tbMode === 'TB8' ? (
                      <>
                        <tr className="border-b border-slate-300 dark:border-slate-700">
                          <th rowSpan={2} className="py-2 px-2.5 whitespace-nowrap">حساب</th>
                          <th rowSpan={2} className="py-2 px-2.5 whitespace-nowrap">نام حساب</th>
                          <th colSpan={2} className="py-1.5 px-2.5 text-center border-r border-slate-300 dark:border-slate-700">ابتدای دوره</th>
                          <th colSpan={4} className="py-1.5 px-2.5 text-center border-r border-slate-300 dark:border-slate-700">طی دوره</th>
                          <th colSpan={2} className="py-1.5 px-2.5 text-center border-r border-slate-300 dark:border-slate-700">پایان دوره</th>
                        </tr>
                        <tr>
                          <th className="py-2 px-2 whitespace-nowrap border-r border-slate-300 dark:border-slate-700">مانده بدهکار</th>
                          <th className="py-2 px-2 whitespace-nowrap">مانده بستانکار</th>
                          <th className="py-2 px-2 whitespace-nowrap border-r border-slate-300 dark:border-slate-700">گردش بدهکار</th>
                          <th className="py-2 px-2 whitespace-nowrap">گردش بستانکار</th>
                          <th className="py-2 px-2 whitespace-nowrap">مانده بدهکار</th>
                          <th className="py-2 px-2 whitespace-nowrap">مانده بستانکار</th>
                          <th className="py-2 px-2 whitespace-nowrap border-r border-slate-300 dark:border-slate-700">مانده بدهکار</th>
                          <th className="py-2 px-2 whitespace-nowrap">مانده بستانکار</th>
                        </tr>
                      </>
                    ) : (
                      <tr>
                        <th className="py-3 px-3 whitespace-nowrap">کد حساب</th>
                        <th className="py-3 px-3 whitespace-nowrap">عنوان حساب</th>
                        {tbMode === 'TB6' && (
                          <>
                            <th className="py-3 px-3 whitespace-nowrap">افتتاحیه بدهکار</th>
                            <th className="py-3 px-3 whitespace-nowrap">افتتاحیه بستانکار</th>
                          </>
                        )}
                        {(tbMode === 'TB4' || tbMode === 'TB6') && (
                          <>
                            <th className="py-3 px-3 whitespace-nowrap">{tbMode === 'TB6' ? 'گردش طی دوره بد' : 'گردش کل بدهکار'}</th>
                            <th className="py-3 px-3 whitespace-nowrap">{tbMode === 'TB6' ? 'گردش طی دوره بس' : 'گردش کل بستانکار'}</th>
                          </>
                        )}
                        <th className="py-3 px-3 whitespace-nowrap">مانده بدهکار</th>
                        <th className="py-3 px-3 whitespace-nowrap">مانده بستانکار</th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {tbRows
                      .slice((Math.min(tbPage, Math.max(1, Math.ceil(tbRows.length / TB_PAGE_SIZE))) - 1) * TB_PAGE_SIZE, Math.min(tbPage, Math.max(1, Math.ceil(tbRows.length / TB_PAGE_SIZE))) * TB_PAGE_SIZE)
                      .map(r => (
                      <tr key={r.accountId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-2.5 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                          {r.code}
                        </td>
                        <td className="py-2.5 px-2.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">{r.title}</td>
                        {tbMode === 'TB8' && (
                          <>
                            <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap border-r border-slate-100 dark:border-slate-800">{formatRials(r.openingNetDebit ?? r.openingDebit)}</td>
                            <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(r.openingNetCredit ?? r.openingCredit)}</td>
                            <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap border-r border-slate-100 dark:border-slate-800">{formatRials(r.periodDebit)}</td>
                            <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(r.periodCredit)}</td>
                            <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(r.periodNetDebit ?? 0)}</td>
                            <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(r.periodNetCredit ?? 0)}</td>
                          </>
                        )}
                        {tbMode === 'TB6' && (
                          <>
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(r.openingNetDebit ?? r.openingDebit)}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(r.openingNetCredit ?? r.openingCredit)}</td>
                          </>
                        )}
                        {(tbMode === 'TB4' || tbMode === 'TB6') && (
                          <>
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                              {formatRials(tbMode === 'TB6' ? r.periodDebit : r.totalDebit)}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                              {formatRials(tbMode === 'TB6' ? r.periodCredit : r.totalCredit)}
                            </td>
                          </>
                        )}
                        <td className={`py-2.5 px-2.5 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap ${tbMode === 'TB8' ? 'border-r border-slate-100 dark:border-slate-800' : ''}`}>
                          {formatRials(r.endingDebit)}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                          {formatRials(r.endingCredit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 dark:bg-slate-800 font-black border-t-2 border-slate-300 dark:border-slate-700">
                    <tr>
                      <td colSpan={2} className="py-3 px-2.5 whitespace-nowrap">جمع کل تراز آزمایشی (ریال)</td>
                      {tbMode === 'TB8' && (
                        <>
                          <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-700">{formatRials(tbTotals.openNetD)}</td>
                          <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(tbTotals.openNetC)}</td>
                          <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap border-r border-slate-300 dark:border-slate-700">{formatRials(tbTotals.perD)}</td>
                          <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(tbTotals.perC)}</td>
                          <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(tbTotals.perNetD)}</td>
                          <td className="py-3 px-2 font-mono tabular-nums whitespace-nowrap">{formatRials(tbTotals.perNetC)}</td>
                        </>
                      )}
                      {tbMode === 'TB6' && (
                        <>
                          <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(tbTotals.openNetD)}</td>
                          <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">{formatRials(tbTotals.openNetC)}</td>
                        </>
                      )}
                      {(tbMode === 'TB4' || tbMode === 'TB6') && (
                        <>
                          <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                            {formatRials(tbMode === 'TB6' ? tbTotals.perD : tbTotals.totD)}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                            {formatRials(tbMode === 'TB6' ? tbTotals.perC : tbTotals.totC)}
                          </td>
                        </>
                      )}
                      <td className={`py-3 px-2.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-300 whitespace-nowrap ${tbMode === 'TB8' ? 'border-r border-slate-300 dark:border-slate-700' : ''}`}>
                        {formatRials(tbTotals.endD)}
                      </td>
                      <td className="py-3 px-2.5 font-mono tabular-nums text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                        {formatRials(tbTotals.endC)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {renderPaginationBar(tbPage, tbRows.length, TB_PAGE_SIZE, setTbPage, 'حساب تراز')}
            </>
          )}

          {tbMode === 'JOURNAL' && (
            <>
              {renderPaginationBar(journalPage, journalLines.length, JOURNAL_PAGE_SIZE, setJournalPage, 'ردیف روزنامه')}
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full text-right text-xs min-w-[820px]">
                  <thead className="bg-slate-100 dark:bg-slate-800 border-b-2 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-black">
                    <tr>
                      <th className="py-3 px-3 whitespace-nowrap">شماره سند</th>
                      <th className="py-3 px-3 whitespace-nowrap">تاریخ</th>
                      <th className="py-3 px-3 whitespace-nowrap">کد حساب</th>
                      <th className="py-3 px-3 whitespace-nowrap">عنوان حساب</th>
                      <th className="py-3 px-3 whitespace-nowrap">تفصیل</th>
                      <th className="py-3 px-3 whitespace-nowrap">شرح عملیات</th>
                      <th className="py-3 px-3 whitespace-nowrap">بدهکار</th>
                      <th className="py-3 px-3 whitespace-nowrap">بستانکار</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {journalLines
                      .slice((Math.min(journalPage, Math.max(1, Math.ceil(journalLines.length / JOURNAL_PAGE_SIZE))) - 1) * JOURNAL_PAGE_SIZE, Math.min(journalPage, Math.max(1, Math.ceil(journalLines.length / JOURNAL_PAGE_SIZE))) * JOURNAL_PAGE_SIZE)
                      .map(r => (
                      <tr key={r.lineId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-mono font-bold text-indigo-600 whitespace-nowrap">#{r.voucherNo}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">{r.dateJalali}</td>
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">{r.accountCode}</td>
                        <td className="py-2.5 px-3 font-semibold">{r.accountTitle}</td>
                        <td className="py-2.5 px-3">{r.tafziliName}</td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{r.description}</td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                          {formatRials(r.debit)}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                          {formatRials(r.credit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {renderPaginationBar(journalPage, journalLines.length, JOURNAL_PAGE_SIZE, setJournalPage, 'ردیف روزنامه')}
            </>
          )}

          {tbMode === 'SUMMARY' && (
            <table className="w-full text-right text-xs min-w-[600px]">
              <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2.5 px-3">گروه نوع سند</th>
                  <th className="py-2.5 px-3">تعداد اسناد</th>
                  <th className="py-2.5 px-3">جمع بدهکار (ریال)</th>
                  <th className="py-2.5 px-3">جمع بستانکار (ریال)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {summaryByType.map(s => (
                  <tr key={s.type}>
                    <td className="py-2.5 px-3 font-bold">{s.label}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{s.count}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-300">
                      {formatRials(s.debit)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
                      {formatRials(s.credit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 3: fin_financial_statements (Income Statement, Balance Sheet, COGM)
  // =========================================================================
  if (activeSubView === 'fin_financial_statements') {
    const fsFiscalYears = Array.from(
      new Set([activeFiscalYear, ...(erpState.fiscalYears || [])].filter(Boolean))
    );
    const balanceSheetProfit =
      statements.totalLiabilitiesAndEquity -
      statements.totalLiabilities -
      statements.equity.reduce((s, x) => s + x.amount, 0);
    const hasFsDateFilter = Boolean(fsDateFrom || fsDateTo);

    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                <FileSpreadsheet size={18} className="text-emerald-600" />
                <span>صورت‌های مالی اساسی و گزارش بهای تمام‌شده صنعتی — «{selectedCompany.name}»</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {fsFiscalYear === 'ALL' ? 'همه سال‌های مالی' : `دوره مالی ${fsFiscalYear}`}
                {hasFsDateFilter ? ` | بازه: ${fsDateFrom || 'ابتدا'} تا ${fsDateTo || 'انتها'}` : ''} (واحد: ریال).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => exportOrPrintFinancialStatements(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                <Printer size={15} />
                <span>چاپ رسمی</span>
              </button>
              <button
                type="button"
                onClick={() => exportOrPrintFinancialStatements(true)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                <Download size={15} />
                <span>خروجی PDF</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 text-xs items-center pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="lg:col-span-3">
              <select
                value={fsFiscalYear}
                onChange={e => setFsFiscalYear(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                {fsFiscalYears.map(fy => (
                  <option key={fy} value={fy}>سال مالی {fy}</option>
                ))}
                <option value="ALL">همه سال‌ها</option>
              </select>
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={fsDateFrom}
                onChange={e => setFsDateFrom(e.target.value)}
                placeholder="از تاریخ (1405/01/01)"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div className="lg:col-span-2">
              <input
                type="text"
                value={fsDateTo}
                onChange={e => setFsDateTo(e.target.value)}
                placeholder="تا تاریخ (1405/07/30)"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-center"
              />
            </div>
            <div className="lg:col-span-3 flex items-center gap-3">
              <label className="flex items-center gap-1.5 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={fsIncludeDrafts}
                  onChange={e => setFsIncludeDrafts(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span>شامل پیش‌نویس</span>
              </label>
            </div>
            <div className="lg:col-span-2 flex justify-end">
              {hasFsDateFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setFsDateFrom('');
                    setFsDateTo('');
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <X size={13} />
                  <span>حذف بازه</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">جمع درآمد و فروش</div>
            <div className="font-mono tabular-nums font-black text-lg text-emerald-700 dark:text-emerald-300 mt-1">
              {formatRials(statements.totalRevenue)}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">سود (زیان) خالص دوره</div>
            <div
              className={`font-mono tabular-nums font-black text-lg mt-1 ${
                statements.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600'
              }`}
            >
              {formatRials(statements.netProfit)}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">جمع کل دارایی‌ها</div>
            <div className="font-mono tabular-nums font-black text-lg text-indigo-700 dark:text-indigo-300 mt-1">
              {formatRials(statements.totalAssets)}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
            <div className="text-slate-500">وضعیت معادله ترازنامه</div>
            <div
              className={`font-black text-sm mt-1.5 ${
                statements.isBalanceSheetBalanced ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-600'
              }`}
            >
              {statements.isBalanceSheetBalanced
                ? 'متوازن (دارایی = بدهی + سرمایه)'
                : `اختلاف: ${formatRials(Math.abs(statements.totalAssets - statements.totalLiabilitiesAndEquity))}`}
            </div>
          </div>
        </div>

        {/* Income Statement + Balance Sheet */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Income Statement */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
            <h3 className="font-black text-sm border-b border-slate-200 dark:border-slate-800 pb-2">
              ۱. صورت سود و زیان
            </h3>
            <div className="space-y-2">
              <div className="font-bold text-emerald-700 dark:text-emerald-300">درآمدها و فروش</div>
              {statements.revenues.map(r => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span><span className="font-mono text-slate-400 ml-2">{r.code}</span>{r.title}</span>
                  <span className="font-mono tabular-nums font-bold">{formatRials(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1.5 font-black bg-emerald-50/60 dark:bg-emerald-950/30 px-2 rounded-lg">
                <span>جمع درآمدهای عملیاتی</span>
                <span className="font-mono tabular-nums">{formatRials(statements.totalRevenue)}</span>
              </div>

              <div className="font-bold text-orange-700 dark:text-orange-300 pt-2">بهای تمام‌شده و تولید صنعتی</div>
              {statements.cogsItems.map(r => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span><span className="font-mono text-slate-400 ml-2">{r.code}</span>{r.title}</span>
                  <span className="font-mono tabular-nums font-bold">{formatRials(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1.5 font-black bg-slate-100 dark:bg-slate-800 px-2 rounded-lg">
                <span>سود (زیان) ناخالص</span>
                <span className="font-mono tabular-nums">{formatRials(statements.grossProfit)}</span>
              </div>

              <div className="font-bold text-rose-700 dark:text-rose-300 pt-2">هزینه‌های اداری، عمومی و فروش</div>
              {statements.expenses.map(r => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span><span className="font-mono text-slate-400 ml-2">{r.code}</span>{r.title}</span>
                  <span className="font-mono tabular-nums font-bold">{formatRials(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between py-2 font-black bg-slate-900 dark:bg-indigo-600 text-white px-3 rounded-xl text-sm">
                <span>سود (زیان) خالص دوره</span>
                <span className="font-mono tabular-nums">{formatRials(statements.netProfit)} ریال</span>
              </div>
            </div>
          </div>

          {/* Balance Sheet */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
            <h3 className="font-black text-sm border-b border-slate-200 dark:border-slate-800 pb-2">
              ۲. ترازنامه (صورت وضعیت مالی)
            </h3>
            <div className="space-y-2">
              <div className="font-bold text-indigo-700 dark:text-indigo-300">دارایی‌ها</div>
              {statements.assets.map(r => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span><span className="font-mono text-slate-400 ml-2">{r.code}</span>{r.title}</span>
                  <span className="font-mono tabular-nums font-bold">{formatRials(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1.5 font-black bg-indigo-50/70 dark:bg-indigo-950/30 px-2 rounded-lg">
                <span>جمع کل دارایی‌ها</span>
                <span className="font-mono tabular-nums">{formatRials(statements.totalAssets)}</span>
              </div>

              <div className="font-bold text-amber-700 dark:text-amber-300 pt-2">بدهی‌ها</div>
              {statements.liabilities.map(r => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span><span className="font-mono text-slate-400 ml-2">{r.code}</span>{r.title}</span>
                  <span className="font-mono tabular-nums font-bold">{formatRials(r.amount)}</span>
                </div>
              ))}

              <div className="font-bold text-teal-700 dark:text-teal-300 pt-2">حقوق صاحبان سهام</div>
              {statements.equity.map(r => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span><span className="font-mono text-slate-400 ml-2">{r.code}</span>{r.title}</span>
                  <span className="font-mono tabular-nums font-bold">{formatRials(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span>سود (زیان) انباشته / جاری تا پایان بازه</span>
                <span className="font-mono tabular-nums font-bold">{formatRials(balanceSheetProfit)}</span>
              </div>
              <div className="flex justify-between py-2 font-black bg-slate-900 dark:bg-emerald-700 text-white px-3 rounded-xl text-sm">
                <span>جمع بدهی‌ها و حقوق صاحبان سهام</span>
                <span className="font-mono tabular-nums">{formatRials(statements.totalLiabilitiesAndEquity)} ریال</span>
              </div>
            </div>
          </div>
        </div>

        {/* Industrial Costing Report */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-orange-200 dark:border-orange-900/60 p-4 space-y-3 text-xs">
          <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <Factory size={17} className="text-orange-600" />
            <span>۳. گزارش بهای تمام‌شده کالای ساخته‌شده (حسابداری صنعتی)</span>
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">مواد اولیه مستقیم</div>
              <div className="font-mono tabular-nums font-black text-sm mt-1">
                {formatRials(statements.industrialCosting.directMaterial)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">دستمزد مستقیم تولید</div>
              <div className="font-mono tabular-nums font-black text-sm mt-1">
                {formatRials(statements.industrialCosting.directLabor)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">سربار ساخت کارخانه</div>
              <div className="font-mono tabular-nums font-black text-sm mt-1">
                {formatRials(statements.industrialCosting.factoryOverhead)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900">
              <div className="text-[11px] text-orange-800 dark:text-orange-300">کل بهای تمام‌شده تولید</div>
              <div className="font-mono tabular-nums font-black text-sm text-orange-900 dark:text-orange-200 mt-1">
                {formatRials(statements.industrialCosting.totalManufacturedCost)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">وزن خالص تولید (کیلوگرم)</div>
              <div className="font-mono tabular-nums font-black text-sm mt-1">
                {statements.industrialCosting.totalNetWeightKg.toLocaleString('fa-IR', { maximumFractionDigits: 2 })}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
              <div className="text-[11px] text-emerald-800 dark:text-emerald-300">بهای هر کیلوگرم (ریال)</div>
              <div className="font-mono tabular-nums font-black text-sm text-emerald-800 dark:text-emerald-200 mt-1">
                {formatRials(statements.industrialCosting.avgCostPerKg)}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 4: fin_year_end (Year-End Closing, Overhead Allocation + Sayan Cutover)
  // =========================================================================
  if (activeSubView === 'fin_year_end') {
    const pctSum = allocationTargets.reduce((s, t) => s + (Number(t.percent) || 0), 0);

    return (
      <div className="space-y-4">
        {/* Overhead & Industrial Cost Allocation */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="border-b border-slate-200 dark:border-slate-800 pb-3">
            <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Factory size={17} className="text-orange-600" />
              <span>تسهیم سربار و هزینه‌های تولید به خطوط / مراکز هزینه (حسابداری صنعتی)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              مبلغ هزینه یا سربار ساخت را بر اساس درصد سهم هر خط تولید به حساب کالای در جریان ساخت تسهیم و سند دوبل صادر می‌کند.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-bold mb-1">حساب مبدا سربار / هزینه</label>
              <select
                value={overheadSourceCode}
                onChange={e => setOverheadSourceCode(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold"
              >
                {accounts.map(a => (
                  <option key={a.id} value={a.code}>
                    {a.code} — {a.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">مبلغ کل قابل تسهیم (ریال)</label>
              <input
                type="number"
                value={overheadAmount}
                onChange={e => setOverheadAmount(e.target.value)}
                placeholder="مثلاً 500000000"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono tabular-nums font-bold"
              />
            </div>
            <div>
              <label className="block font-bold mb-1">شرح سند تسهیم</label>
              <input
                type="text"
                value={overheadNote}
                onChange={e => setOverheadNote(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="space-y-2 text-xs">
            {allocationTargets.map((t, idx) => (
              <div key={t.id} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                <input
                  type="text"
                  value={t.targetName}
                  onChange={e =>
                    setAllocationTargets(prev => prev.map((x, i) => (i === idx ? { ...x, targetName: e.target.value } : x)))
                  }
                  placeholder="نام مرکز هزینه / خط تولید"
                  className="sm:col-span-4 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-bold"
                />
                <select
                  value={t.accountCode}
                  onChange={e =>
                    setAllocationTargets(prev => prev.map((x, i) => (i === idx ? { ...x, accountCode: e.target.value } : x)))
                  }
                  className="sm:col-span-5 min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {accounts.map(a => (
                    <option key={a.id} value={a.code}>
                      {a.code} — {a.title}
                    </option>
                  ))}
                </select>
                <div className="sm:col-span-3 flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={t.percent}
                    onChange={e =>
                      setAllocationTargets(prev =>
                        prev.map((x, i) => (i === idx ? { ...x, percent: Number(e.target.value) || 0 } : x))
                      )
                    }
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono tabular-nums font-bold text-center"
                  />
                  <span className="font-bold text-slate-500">٪</span>
                  {allocationTargets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setAllocationTargets(prev => prev.filter((_, i) => i !== idx))}
                      className="px-2 py-1 text-rose-600 font-bold cursor-pointer"
                    >
                      حذف
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() =>
                  setAllocationTargets(prev => [
                    ...prev,
                    {
                      id: `t_${Date.now()}`,
                      targetName: `مرکز هزینه ${prev.length + 1}`,
                      accountCode: settings.defaultAccounts.wipProduction || '110302',
                      percent: Math.max(0, 100 - pctSum)
                    }
                  ])
                }
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 font-bold cursor-pointer"
              >
                + افزودن مرکز هزینه مقصد
              </button>
              <span className={`font-mono font-black ${Math.abs(pctSum - 100) < 0.01 ? 'text-emerald-700' : 'text-rose-600'}`}>
                جمع درصدها: {pctSum}٪
              </span>
            </div>
            <button
              type="button"
              onClick={handlePostOverheadAllocation}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-black cursor-pointer"
            >
              صدور سند دوبل تسهیم سربار
            </button>
          </div>
        </div>

        {/* Year-End Closing & Opening Vouchers */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <Calendar size={17} className="text-indigo-600" />
            <span>عملیات بستن حساب‌ها و انتقال به دوره مالی جدید (دوره فعلی: {activeFiscalYear})</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 flex flex-col justify-between gap-3">
              <div>
                <div className="font-black text-slate-900 dark:text-white">۱. بستن حساب‌های موقت</div>
                <p className="text-[11px] text-slate-500 mt-1">
                  تمام مانده‌های درآمد، بهای تمام‌شده و هزینه‌ها را بسته و سود/زیان خالص ({formatRials(statements.netProfit)} ریال) را به سود انباشته ({settings.defaultAccounts.retainedEarnings}) منتقل می‌کند.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseTemporaryAccounts}
                className="w-full min-h-[40px] py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black cursor-pointer"
              >
                صدور سند بستن حساب‌های موقت
              </button>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 flex flex-col justify-between gap-3">
              <div>
                <div className="font-black text-slate-900 dark:text-white">۲. صدور سند اختتامیه</div>
                <p className="text-[11px] text-slate-500 mt-1">
                  حساب‌های دائم ترازنامه (دارایی، بدهی و سرمایه) را در پایان سال مالی {activeFiscalYear} می‌بندد.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleIssuePermanentVoucher('CLOSING')}
                className="w-full min-h-[40px] py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black cursor-pointer"
              >
                صدور سند اختتامیه {activeFiscalYear}
              </button>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="font-black text-slate-900 dark:text-white">۳. صدور سند افتتاحیه دوره جدید</div>
                <p className="text-[11px] text-slate-500">
                  مانده حساب‌های دائم را به عنوان سند افتتاحیه به سال مالی مقصد منتقل می‌کند.
                </p>
                <input
                  type="text"
                  value={nextYearLabel}
                  onChange={e => setNextYearLabel(e.target.value)}
                  placeholder="سال مالی مقصد (مثلاً 1406)"
                  className="w-full min-h-[36px] px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-center"
                />
              </div>
              <button
                type="button"
                onClick={() => handleIssuePermanentVoucher('OPENING')}
                className="w-full min-h-[40px] py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black cursor-pointer"
              >
                صدور سند افتتاحیه دوره {nextYearLabel}
              </button>
            </div>
          </div>
        </div>

        {/* Preserved Sayan Cutover 3-Stage Config & Trial Balance Import */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 p-4 sm:p-5 space-y-4">
          <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
            <Sliders size={18} className="text-indigo-600" />
            <span>مراحل گذار از سایان و انتقال تراز افتتاحیه در «{selectedCompany.name}»</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div
              onClick={() => handleToggleCutoverStage('stage1FactoryWarehouseActive')}
              className={`p-4 rounded-xl border-2 cursor-pointer ${
                erpState.cutoverConfig?.stage1FactoryWarehouseActive !== false
                  ? 'border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/30'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <div className="font-black text-xs text-emerald-800 dark:text-emerald-300">
                مرحله ۱: انبار کارخانه، باسکول و بارکدها (فعال)
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                توزین باسکول، اسکن بارکدهای سایان و دلکام، و صدور خروج کارخانه بدون فی.
              </p>
            </div>
            <div
              onClick={() => handleToggleCutoverStage('stage2TehranPricingInvoiceActive')}
              className={`p-4 rounded-xl border-2 cursor-pointer ${
                erpState.cutoverConfig?.stage2TehranPricingInvoiceActive !== false
                  ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <div className="font-black text-xs text-indigo-800 dark:text-indigo-300">
                مرحله ۲: قیمت‌گذاری دفتر تهران و فاکتور نهایی
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                تبدیل حواله خروج بدون فی کارخانه به فاکتور نهایی و سند فروش در دفتر تهران.
              </p>
            </div>
            <div
              onClick={() => handleToggleCutoverStage('stage3PaymentOrdersAutoVoucherActive')}
              className={`p-4 rounded-xl border-2 cursor-pointer ${
                erpState.cutoverConfig?.stage3PaymentOrdersAutoVoucherActive
                  ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/30'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              <div className="font-black text-xs text-amber-800 dark:text-amber-300">
                مرحله ۳: اتصال خودکار دستور پرداخت و رسید دریافت به بانک‌های حسابداری
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                با فعال‌سازی این مرحله، تایید نهایی دستور پرداخت یا رسید چک، خودکار سند حسابداری صادر می‌کند.
              </p>
            </div>
          </div>

          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl p-4 border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="font-black text-xs text-slate-900 dark:text-white">
                انتقال تراز دقیق مانده حساب‌ها و اشخاص از سایان تا تاریخ مشخص به «{selectedCompany.name}»
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                تراز آزمایشی سایان تا تاریخ انتخابی خوانده شده و به عنوان سند افتتاحیه تراز در این شرکت ثبت می‌شود.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={cutoffDateInput}
                onChange={e => setCutoffDateInput(e.target.value)}
                placeholder="1405/08/20"
                className="w-32 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono font-bold text-xs text-center"
              />
              <button
                type="button"
                onClick={handleImportSayanTrialBalance}
                disabled={importingTrialBalance}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer"
              >
                دریافت تراز سایان و صدور سند افتتاحیه
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 5: fin_settings (Fiscal Years & Accounting Settings)
  // =========================================================================
  const fiscalYears = Array.from(
    new Set([activeFiscalYear, ...(erpState.fiscalYears || ['1404', '1405'])])
  ).sort();

  const saveAccountingSettings = async (patch: Partial<typeof settings>, nextActiveYear?: string, nextFiscalYears?: string[], toastMsg?: string) => {
    await persistErpState(
      {
        ...erpState,
        activeFiscalYear: nextActiveYear || erpState.activeFiscalYear,
        fiscalYears: nextFiscalYears || erpState.fiscalYears || fiscalYears,
        cutoverConfig: {
          ...(erpState.cutoverConfig || {
            stage1FactoryWarehouseActive: true,
            stage2TehranPricingInvoiceActive: true,
            stage3PaymentOrdersAutoVoucherActive: false,
            lastSayanBarcodeSyncAt: null,
            lastSayanBarcodeSyncCount: 0,
            lastTrialBalanceCutoffDate: '',
            lastTrialBalanceImportAt: null,
            defaultPaymentBankAccountCode: '110101',
            defaultReceivableAccountCode: '110201',
            defaultPayableAccountCode: '210101'
          }),
          accountingSettings: {
            ...settings,
            ...patch
          }
        }
      },
      toastMsg || 'تنظیمات حسابداری ذخیره شد.'
    );
  };

  return (
    <div className="space-y-4">
      {/* Fiscal Years Manager */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h2 className="text-sm sm:text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar size={18} className="text-indigo-600" />
              <span>مدیریت دوره‌های مالی — «{selectedCompany.name}»</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              تعریف سال مالی جدید، تغییر دوره فعال و قفل‌گذاری دوره‌های بسته‌شده جهت جلوگیری از ویرایش ناخواسته.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newFiscalYearInput}
              onChange={e => setNewFiscalYearInput(e.target.value)}
              placeholder="سال جدید (مثلاً 1406)"
              className="w-36 min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs text-center"
            />
            <button
              type="button"
              onClick={async () => {
                const yr = newFiscalYearInput.trim();
                if (!yr) return;
                if (fiscalYears.includes(yr)) {
                  showToast('error', `دوره مالی ${yr} هم‌اکنون موجود است.`);
                  return;
                }
                await saveAccountingSettings({}, undefined, [...fiscalYears, yr], `دوره مالی ${yr} اضافه شد.`);
                setNewFiscalYearInput('');
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
            >
              <Plus size={14} />
              <span>افزودن سال مالی</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {fiscalYears.map(yr => {
            const isActive = yr === activeFiscalYear;
            const isLocked = settings.lockedFiscalYears.includes(yr);
            return (
              <div
                key={yr}
                className={`p-3.5 rounded-xl border flex items-center justify-between gap-2 ${
                  isActive
                    ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/40'
                }`}
              >
                <div>
                  <div className="font-mono font-black text-sm text-slate-900 dark:text-white">
                    سال مالی {yr}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {isActive ? 'دوره فعال فعلی' : 'قابل انتخاب'} • {isLocked ? 'قفل‌شده' : 'باز'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => saveAccountingSettings({}, yr, fiscalYears, `دوره مالی فعال به ${yr} تغییر یافت.`)}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold text-[11px] cursor-pointer"
                    >
                      فعال‌سازی
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const nextLocked = isLocked
                        ? settings.lockedFiscalYears.filter(x => x !== yr)
                        : [...settings.lockedFiscalYears, yr];
                      saveAccountingSettings(
                        { lockedFiscalYears: nextLocked },
                        undefined,
                        undefined,
                        isLocked ? `قفل دوره مالی ${yr} باز شد.` : `دوره مالی ${yr} قفل شد.`
                      );
                    }}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer ${
                      isLocked
                        ? 'border-amber-300 bg-amber-50 text-amber-800'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                    }`}
                  >
                    {isLocked ? <Unlock size={12} /> : <Lock size={12} />}
                    <span>{isLocked ? 'باز کردن' : 'قفل دوره'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Auto-Voucher & Default Account Mapping */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h3 className="font-black text-sm text-slate-900 dark:text-white flex items-center gap-2">
              <Settings size={17} className="text-indigo-600" />
              <span>تنظیمات سند اتوماتیک مالی و کدهای پیش‌فرض حسابداری</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              اگر کدینگ استاندارد را ویرایش کردید، سرفصل‌های پیش‌فرض موتور سند اتوماتیک و بستن حساب‌ها را اینجا منطبق کنید.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              saveAccountingSettings(
                {
                  allowEditFinalizedVoucher: draftAllowEditFinal,
                  autoVoucherEnabled: draftAutoVoucher,
                  defaultAccounts: draftDefaults
                },
                undefined,
                undefined,
                'تنظیمات سند اتوماتیک و کدهای پیش‌فرض ذخیره شد.'
              )
            }
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
          >
            <Check size={15} />
            <span>ذخیره تنظیمات حسابداری</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 cursor-pointer font-bold">
            <input
              type="checkbox"
              checked={draftAllowEditFinal}
              onChange={e => setDraftAllowEditFinal(e.target.checked)}
              className="w-4 h-4 accent-indigo-600"
            />
            <span>اجازه ویرایش و حذف اسناد قطعی</span>
          </label>
          {(
            [
              { key: 'production', label: 'سند اتوماتیک تولید و بهای تمام‌شده' },
              { key: 'warehouse', label: 'سند اتوماتیک انبارداری' },
              { key: 'sales', label: 'سند اتوماتیک فاکتور فروش' },
              { key: 'purchase', label: 'سند اتوماتیک فاکتور خرید' },
              { key: 'treasury', label: 'سند اتوماتیک خزانه‌داری و بانک' }
            ] as const
          ).map(item => (
            <label
              key={item.key}
              className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 cursor-pointer font-bold"
            >
              <input
                type="checkbox"
                checked={draftAutoVoucher[item.key]}
                onChange={e =>
                  setDraftAutoVoucher(prev => ({ ...prev, [item.key]: e.target.checked }))
                }
                className="w-4 h-4 accent-emerald-600"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs pt-2">
          {DEFAULT_ACCOUNT_LABELS.map(item => (
            <div key={item.key}>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {item.label}
              </label>
              <select
                value={draftDefaults[item.key]}
                onChange={e =>
                  setDraftDefaults(prev => ({ ...prev, [item.key]: e.target.value }))
                }
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold"
              >
                {!accounts.some(a => a.code === draftDefaults[item.key]) && (
                  <option value={draftDefaults[item.key]}>{draftDefaults[item.key]} (کد فعلی)</option>
                )}
                {accounts.map(a => (
                  <option key={a.id} value={a.code}>
                    {a.code} — {a.title}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
