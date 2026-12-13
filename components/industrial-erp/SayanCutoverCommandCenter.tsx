import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Play,
  RotateCcw,
  Bug,
  Scale,
  Power,
  Search,
  FlaskConical,
  FastForward,
  ShieldCheck
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { ErpCompanySummary, ErpSubViewId, IndustrialErpState } from './types';
import { User } from '../../types';

type ModuleCutoverMode = 'dual_write' | 'dry_run' | 'delkam_only';

interface CutoverConfig {
  enabled: boolean;
  fiscalYearCode: string;
  accountingVoucherMode: 'DRAFT' | 'FINALIZED';
  zeroVarianceTargetDays: number;
  modules: {
    accounting: ModuleCutoverMode;
    treasury: ModuleCutoverMode;
    production_warehouse: ModuleCutoverMode;
    trade: ModuleCutoverMode;
  };
  updatedAt?: string | null;
}

interface OutboxItem {
  id: string;
  companyId: string;
  module: 'accounting' | 'treasury' | 'production_warehouse' | 'trade';
  docType: string;
  docId: string;
  docNo: string;
  idempotencyKey: string;
  mode: ModuleCutoverMode;
  status: 'PENDING' | 'PROCESSING' | 'SYNCED' | 'DRY_RUN_OK' | 'FAILED' | 'SKIPPED_MANUAL';
  attempts: number;
  maxAttempts: number;
  sayanDocNo?: string | null;
  sayanArchiveCode?: string | null;
  dryRunPreview?: any;
  lastError?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  syncedAt?: string | null;
}

interface ReconciliationPillar {
  key: string;
  title: string;
  delkamCount: number;
  sayanCount: number;
  delkamValue: number;
  sayanValue: number;
  diffCount: number;
  diffValue: number;
  unit: string;
  isBalanced: boolean;
}

interface ReconciliationReport {
  id: string;
  companyId: string;
  companyName: string;
  fiscalYearCode: string;
  dateJalali: string;
  createdAt: string;
  sayanConnected: boolean;
  sayanError?: string | null;
  allZeroVariance: boolean;
  pillars: ReconciliationPillar[];
}

interface CutoverBug {
  id: string;
  companyId: string;
  source: 'OUTBOX_FAILURE' | 'RECONCILIATION_DIFF';
  module: string;
  docNo: string;
  title: string;
  details: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'OPEN' | 'INVESTIGATING' | 'FIXED';
  occurrences: number;
  resolutionNote?: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

interface CutoverDashboardStats {
  pending: number;
  synced: number;
  failed: number;
  dryRunOk: number;
  skippedManual: number;
  openBugs: number;
  investigatingBugs: number;
  fixedBugs: number;
  zeroVarianceStreakDays: number;
  zeroVarianceTargetDays: number;
  readyForSayanShutoff: boolean;
}

interface SayanCutoverCommandCenterProps {
  selectedCompany: ErpCompanySummary;
  erpState: IndustrialErpState;
  currentUser: User;
  openSubViewTab?: (viewId: ErpSubViewId) => void;
}

const MODULE_META: Array<{
  key: keyof CutoverConfig['modules'];
  title: string;
  subtitle: string;
  sayanTables: string;
}> = [
  {
    key: 'accounting',
    title: 'اسناد حسابداری',
    subtitle: 'ثبت سند دوبل و آرتیکل‌های تفصیلی',
    sayanTables: 'ACT_TBL_008 / 009'
  },
  {
    key: 'production_warehouse',
    title: 'انبار، تولید و حواله‌ها',
    subtitle: 'رسید تولید، حواله انبار و انتقال بین‌انباری',
    sayanTables: 'STR_TBL_010 / 011'
  },
  {
    key: 'treasury',
    title: 'خزانه‌داری، نقد، بانک و چک',
    subtitle: 'دریافت/پرداخت، چک‌های صیادی و حواله بانکی',
    sayanTables: 'BUR_TBL_008 / 009'
  },
  {
    key: 'trade',
    title: 'خرید و فروش و فاکتورها',
    subtitle: 'فاکتور فروش، خرید و برگشت از فروش/خرید',
    sayanTables: 'STR_TBL_010 / 011'
  }
];

const MODE_OPTIONS: Array<{ value: ModuleCutoverMode; label: string }> = [
  { value: 'dual_write', label: 'ثبت همزمان' },
  { value: 'dry_run', label: 'تست Dry-Run' },
  { value: 'delkam_only', label: 'فقط دلکام' }
];

const MODULE_LABEL: Record<string, string> = {
  accounting: 'حسابداری',
  production_warehouse: 'انبار و تولید',
  treasury: 'خزانه‌داری',
  trade: 'خرید و فروش'
};

export const SayanCutoverCommandCenter: React.FC<SayanCutoverCommandCenterProps> = ({
  selectedCompany,
  openSubViewTab
}) => {
  const [config, setConfig] = useState<CutoverConfig | null>(null);
  const [stats, setStats] = useState<CutoverDashboardStats | null>(null);
  const [queue, setQueue] = useState<OutboxItem[]>([]);
  const [bugs, setBugs] = useState<CutoverBug[]>([]);
  const [latestRecon, setLatestRecon] = useState<ReconciliationReport | null>(null);
  const [reconHistory, setReconHistory] = useState<ReconciliationReport[]>([]);

  const [activeTab, setActiveTab] = useState<'queue' | 'reconcile' | 'bugs'>('queue');
  const [loading, setLoading] = useState<boolean>(true);
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [processingQueue, setProcessingQueue] = useState<boolean>(false);
  const [runningRecon, setRunningRecon] = useState<boolean>(false);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<string>('ALL');
  const [queueSearch, setQueueSearch] = useState<string>('');
  const [bugFilter, setBugFilter] = useState<'ALL' | 'OPEN' | 'INVESTIGATING' | 'FIXED'>('ALL');
  const [bugNotes, setBugNotes] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const fetchStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiCall<{
        success: boolean;
        config: CutoverConfig;
        stats: CutoverDashboardStats;
        queue: OutboxItem[];
        bugs: CutoverBug[];
        latestReconciliation: ReconciliationReport | null;
        reconciliationHistory: ReconciliationReport[];
      }>(`/sayan-cutover/status?companyId=${encodeURIComponent(selectedCompany.id)}`);
      if (res?.success) {
        setConfig(res.config);
        setStats(res.stats);
        setQueue(Array.isArray(res.queue) ? res.queue : []);
        setBugs(Array.isArray(res.bugs) ? res.bugs : []);
        setLatestRecon(res.latestReconciliation || null);
        setReconHistory(Array.isArray(res.reconciliationHistory) ? res.reconciliationHistory : []);
      }
    } catch (err: any) {
      if (!silent) {
        setBanner({ type: 'error', text: err?.message || 'خطا در دریافت وضعیت مرکز سوییچ همزمان' });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [selectedCompany.id]);

  useEffect(() => {
    fetchStatus(false);
  }, [fetchStatus]);

  useEffect(() => {
    if (!config?.enabled && (stats?.pending || 0) === 0) return;
    const timer = window.setInterval(() => {
      fetchStatus(true);
    }, 12000);
    return () => window.clearInterval(timer);
  }, [config?.enabled, stats?.pending, fetchStatus]);

  const handleSaveConfig = async (patch: Partial<CutoverConfig>) => {
    setSavingConfig(true);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; config: CutoverConfig; message?: string }>(
        '/sayan-cutover/config',
        'POST',
        { companyId: selectedCompany.id, config: patch }
      );
      if (res?.success) {
        setConfig(res.config);
        setBanner({ type: 'success', text: res.message || 'تنظیمات سوییچ همزمان ذخیره شد.' });
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در ذخیره تنظیمات سوییچ' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleProcessQueue = async (includeFailed = false) => {
    setProcessingQueue(true);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; message?: string; processed?: number; succeeded?: number; failed?: number }>(
        '/sayan-cutover/process-queue',
        'POST',
        { companyId: selectedCompany.id, includeFailed }
      );
      setBanner({
        type: (res?.failed || 0) > 0 ? 'error' : 'success',
        text: res?.message || 'پردازش صف ارسال سایان انجام شد.'
      });
      await fetchStatus(true);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در پردازش صف ارسال' });
    } finally {
      setProcessingQueue(false);
    }
  };

  const handleQueueRowAction = async (itemId: string, action: 'retry' | 'dry_run' | 'skip_manual') => {
    setBusyRowId(itemId);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; error?: string; item?: OutboxItem }>(
        `/sayan-cutover/queue/${encodeURIComponent(itemId)}/action`,
        'POST',
        { action }
      );
      if (res?.success) {
        const msg =
          action === 'dry_run'
            ? 'تست Dry-Run بدون نوشتن در سایان با موفقیت بررسی شد.'
            : action === 'skip_manual'
            ? 'ردیف به‌عنوان «ثبت دستی در سایان» علامت‌گذاری شد.'
            : `سند با موفقیت در سایان ثبت شد${res.item?.sayanDocNo ? ` (شماره سایان: ${res.item.sayanDocNo})` : ''}.`;
        setBanner({ type: 'success', text: msg });
      } else {
        setBanner({ type: 'error', text: res?.error || 'عملیات روی ردیف صف ناموفق بود.' });
      }
      await fetchStatus(true);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در اجرای عملیات روی ردیف صف' });
    } finally {
      setBusyRowId(null);
    }
  };

  const handleRunReconciliation = async () => {
    setRunningRecon(true);
    setBanner(null);
    try {
      const res = await apiCall<{ success: boolean; report?: ReconciliationReport; error?: string }>(
        '/sayan-cutover/reconcile',
        'POST',
        {
          companyId: selectedCompany.id,
          companyName: selectedCompany.name,
          fiscalYearCode: config?.fiscalYearCode || '4'
        }
      );
      if (res?.success && res.report) {
        setLatestRecon(res.report);
        setBanner({
          type: !res.report.sayanConnected ? 'error' : res.report.allZeroVariance ? 'success' : 'info',
          text: !res.report.sayanConnected
            ? `اتصال به سرور سایان برقرار نشد: ${res.report.sayanError || 'وب‌سرویس سایان پاسخ نداد'}`
            : res.report.allZeroVariance
            ? 'تبریک! هر ۴ محور حسابداری، انبار، خزانه و خرید/فروش بین دلکام و سایان بدون مغایرت (تراز صفر) هستند.'
            : 'مغایرت‌گیری انجام شد و موارد دارای اختلاف به‌صورت خودکار در کارتابل باگ ثبت گردید.'
        });
        await fetchStatus(true);
      }
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در اجرای مغایرت‌گیری روزانه' });
    } finally {
      setRunningRecon(false);
    }
  };

  const handleUpdateBugStatus = async (bugId: string, status: 'OPEN' | 'INVESTIGATING' | 'FIXED') => {
    setBusyRowId(bugId);
    try {
      const note = bugNotes[bugId];
      await apiCall(`/sayan-cutover/bugs/${encodeURIComponent(bugId)}/status`, 'POST', {
        status,
        ...(note !== undefined ? { resolutionNote: note } : {})
      });
      await fetchStatus(true);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || 'خطا در بروزرسانی وضعیت باگ' });
    } finally {
      setBusyRowId(null);
    }
  };

  const filteredQueue = queue.filter((item) => {
    if (queueFilter !== 'ALL' && item.status !== queueFilter) return false;
    if (queueSearch.trim()) {
      const q = queueSearch.trim().toLowerCase();
      const hay = `${item.docNo} ${item.idempotencyKey} ${item.sayanDocNo || ''} ${item.lastError || ''} ${MODULE_LABEL[item.module] || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const filteredBugs = bugs.filter((b) => (bugFilter === 'ALL' ? true : b.status === bugFilter));

  const renderQueueStatus = (status: OutboxItem['status']) => {
    switch (status) {
      case 'SYNCED':
        return <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-black">ثبت‌شده در سایان</span>;
      case 'DRY_RUN_OK':
        return <span className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 text-[11px] font-black">تایید Dry-Run</span>;
      case 'FAILED':
        return <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 text-[11px] font-black">خطا (نیاز به بررسی)</span>;
      case 'SKIPPED_MANUAL':
        return <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-black">ثبت دستی</span>;
      default:
        return <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[11px] font-black">در صف ارسال</span>;
    }
  };

  if (loading && !config) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-2">
        <RefreshCw size={15} className="animate-spin text-indigo-600" />
        <span>در حال بارگذاری مرکز فرماندهی سوییچ همزمان دلکام ← سایان...</span>
      </div>
    );
  }

  const streakDays = stats?.zeroVarianceStreakDays || 0;
  const targetDays = stats?.zeroVarianceTargetDays || 7;
  const streakPercent = Math.min(100, Math.round((streakDays / Math.max(1, targetDays)) * 100));

  return (
    <div className="space-y-4">
      {/* Header + Master Dual-Write Switch */}
      <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-3.5 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <ArrowLeftRight size={18} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h3 className="font-black text-sm sm:text-base text-slate-900 dark:text-white">
                مرکز فرماندهی ثبت همزمان (دلکام ← سایان)، مغایرت‌گیری و شکار باگ
              </h3>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              تیم حسابداری، انبار و تولید تمام اسناد شرکت{' '}
              <span className="font-black text-slate-900 dark:text-white">{selectedCompany.name}</span> را فقط یک‌بار در دلکام ثبت می‌کنند؛ سند فوری در دیتابیس دلکام ذخیره و همزمان از طریق صف مطمئن (Outbox) به SQL Server سایان ارسال می‌شود.
            </p>
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 shrink-0">
            <div className="text-right">
              <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <Power size={14} className={config?.enabled ? 'text-emerald-600' : 'text-slate-400'} />
                <span>ارسال خودکار اسناد جدید به سایان</span>
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {config?.enabled ? 'فعال — اسناد جدید به صف سایان می‌روند' : 'خاموش — ثبت فقط در دیتابیس دلکام'}
              </div>
            </div>
            <button
              type="button"
              disabled={savingConfig || !config}
              onClick={() => config && handleSaveConfig({ enabled: !config.enabled })}
              className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
                config?.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
              }`}
              aria-label="تغییر وضعیت ثبت همزمان در سایان"
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  config?.enabled ? '-translate-x-1' : '-translate-x-6'
                }`}
              />
            </button>
          </div>
        </div>

        {banner && (
          <div
            className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 border ${
              banner.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                : banner.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800'
            }`}
          >
            {banner.type === 'error' ? <AlertTriangle size={15} className="shrink-0" /> : <CheckCircle2 size={15} className="shrink-0" />}
            <span>{banner.text}</span>
          </div>
        )}

        {/* Global Fiscal Year & Sayan Voucher Mode Controls */}
        {config && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
                کد سال مالی مقصد در دیتابیس سایان
              </label>
              <select
                value={config.fiscalYearCode}
                onChange={(e) => handleSaveConfig({ fiscalYearCode: e.target.value })}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold"
              >
                <option value="4">کد ۴ — سال مالی ۱۴۰۵ (جاری)</option>
                <option value="3">کد ۳ — سال مالی ۱۴۰۴</option>
                <option value="2">کد ۲ — سال مالی ۱۴۰۳</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-black text-slate-700 dark:text-slate-300">
                وضعیت ثبت اسناد حسابداری در سایان (ایمنی حسابداری)
              </label>
              <select
                value={config.accountingVoucherMode || 'DRAFT'}
                onChange={(e) =>
                  handleSaveConfig({
                    accountingVoucherMode: e.target.value === 'FINALIZED' ? 'FINALIZED' : 'DRAFT'
                  })
                }
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs font-bold"
              >
                <option value="DRAFT">سند موقت (پیشنهادی برای کنترل مدیر مالی قبل از قطعی‌سازی)</option>
                <option value="FINALIZED">سند قطعی مستقیم در دفتر سایان</option>
              </select>
            </div>
          </div>
        )}

        {/* 4-Module Independent Mode Matrix */}
        {config && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {MODULE_META.map((mod) => {
              const currentMode = config.modules?.[mod.key] || 'dry_run';
              return (
                <div
                  key={mod.key}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-black text-slate-900 dark:text-white">{mod.title}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{mod.subtitle}</div>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-slate-500 dark:text-slate-400 shrink-0">
                      {mod.sayanTables}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-slate-900 p-1 rounded-lg">
                    {MODE_OPTIONS.map((opt) => {
                      const active = currentMode === opt.value;
                      const activeCls =
                        opt.value === 'dual_write'
                          ? 'bg-emerald-600 text-white'
                          : opt.value === 'dry_run'
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-700 text-white dark:bg-slate-600';
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={savingConfig}
                          onClick={() =>
                            handleSaveConfig({
                              modules: { ...config.modules, [mod.key]: opt.value }
                            })
                          }
                          className={`min-h-[36px] px-2 py-1.5 rounded-md text-[11px] font-black transition-colors cursor-pointer ${
                            active
                              ? activeCls
                              : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* KPI Strip + Navigation Tabs */}
      <div className="bg-white dark:bg-slate-900 sm:rounded-xl border-y sm:border border-slate-200 dark:border-slate-800 p-3.5 sm:p-5 space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">ثبت‌شده در سایان</div>
            <div className="text-xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
              {(stats?.synced || 0).toLocaleString('fa-IR')}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              تست Dry-Run موفق: {(stats?.dryRunOk || 0).toLocaleString('fa-IR')}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">در صف ارسال</div>
            <div className="text-xl font-black font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">
              {(stats?.pending || 0).toLocaleString('fa-IR')}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">پردازش خودکار هر ۲۰ ثانیه</div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">خطاهای صف / باگ باز</div>
            <div className="text-xl font-black font-mono tabular-nums text-rose-700 dark:text-rose-400 mt-1">
              {(stats?.failed || 0).toLocaleString('fa-IR')} / {(stats?.openBugs || 0).toLocaleString('fa-IR')}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              رفع‌شده: {(stats?.fixedBugs || 0).toLocaleString('fa-IR')}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">آمادگی خاموش‌کردن سایان</div>
            <div className="text-xl font-black font-mono tabular-nums text-indigo-700 dark:text-indigo-400 mt-1">
              {streakDays.toLocaleString('fa-IR')} از {targetDays.toLocaleString('fa-IR')} روز
            </div>
            <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden mt-1.5">
              <div className="h-full bg-indigo-600 transition-all" style={{ width: `${streakPercent}%` }} />
            </div>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
          <div className="grid grid-cols-3 sm:flex items-center gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'queue'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <ArrowLeftRight size={14} />
              <span>صف ارسال سایان ({queue.length.toLocaleString('fa-IR')})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('reconcile')}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'reconcile'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Scale size={14} />
              <span>مغایرت‌گیری ۴ محور</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('bugs')}
              className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'bugs'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Bug size={14} />
              <span>کارتابل باگ‌ها ({(stats?.openBugs || 0).toLocaleString('fa-IR')})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => fetchStatus(false)}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>بروزرسانی زنده</span>
          </button>
        </div>

        {/* TAB 1: LIVE OUTBOX QUEUE */}
        {activeTab === 'queue' && (
          <div className="space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={processingQueue}
                  onClick={() => handleProcessQueue(false)}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Play size={14} />
                  <span>{processingQueue ? 'در حال پردازش...' : 'پردازش فوری صف انتظار'}</span>
                </button>
                <button
                  type="button"
                  disabled={processingQueue || (stats?.failed || 0) === 0}
                  onClick={() => handleProcessQueue(true)}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw size={14} />
                  <span>تلاش مجدد همه خطاها</span>
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                    placeholder="جستجو شماره سند یا کد..."
                    className="w-full sm:w-52 min-h-[40px] pr-8 pl-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                  />
                </div>
                <select
                  value={queueFilter}
                  onChange={(e) => setQueueFilter(e.target.value)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
                >
                  <option value="ALL">همه وضعیت‌ها</option>
                  <option value="PENDING">در صف انتظار</option>
                  <option value="FAILED">دارای خطا</option>
                  <option value="SYNCED">ثبت‌شده در سایان</option>
                  <option value="DRY_RUN_OK">تایید Dry-Run</option>
                  <option value="SKIPPED_MANUAL">ثبت دستی</option>
                </select>
              </div>
            </div>

            {filteredQueue.length === 0 ? (
              <div className="text-center py-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 font-bold space-y-2">
                <div>هیچ سندی در صف ارسال سایان با این فیلتر وجود ندارد.</div>
                <div className="text-[11px] font-normal">
                  به محض فعال بودن سوییچ بالا و ثبت سند جدید در حسابداری، انبار، خزانه یا فروش، ردیف آن به‌صورت خودکار اینجا ظاهر می‌شود.
                </div>
                {openSubViewTab && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => openSubViewTab('fin_voucher_new')}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px] font-black cursor-pointer"
                    >
                      ثبت سند حسابداری جدید
                    </button>
                    <button
                      type="button"
                      onClick={() => openSubViewTab('trs_doc_new')}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[11px] font-black cursor-pointer"
                    >
                      ثبت سند خزانه جدید
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 font-black">ماژول / سند</th>
                        <th className="py-2.5 px-3 font-black">کلید یکتا</th>
                        <th className="py-2.5 px-3 font-black">وضعیت</th>
                        <th className="py-2.5 px-3 font-black">شماره در سایان</th>
                        <th className="py-2.5 px-3 font-black">جزئیات / خطا</th>
                        <th className="py-2.5 px-3 font-black">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredQueue.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-2.5 px-3">
                            <div className="font-black text-slate-900 dark:text-white">
                              {MODULE_LABEL[item.module] || item.module} — #{item.docNo}
                            </div>
                            <div className="text-[10px] text-slate-500">{item.createdBy || '-'}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {item.idempotencyKey}
                          </td>
                          <td className="py-2.5 px-3">{renderQueueStatus(item.status)}</td>
                          <td className="py-2.5 px-3 font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                            {item.sayanDocNo || '—'}
                          </td>
                          <td className="py-2.5 px-3 max-w-xs">
                            {item.lastError ? (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400 font-bold line-clamp-2">
                                {item.lastError}
                              </div>
                            ) : item.dryRunPreview?.summary ? (
                              <div className="text-[11px] text-sky-700 dark:text-sky-300 line-clamp-2">
                                {item.dryRunPreview.summary}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">تلاش: {item.attempts}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              {item.status !== 'SYNCED' && (
                                <button
                                  type="button"
                                  disabled={busyRowId === item.id}
                                  onClick={() => handleQueueRowAction(item.id, 'retry')}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-black cursor-pointer"
                                  title="ارسال و ثبت واقعی در سایان"
                                >
                                  ارسال
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busyRowId === item.id}
                                onClick={() => handleQueueRowAction(item.id, 'dry_run')}
                                className="px-2 py-1.5 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 text-[11px] font-bold cursor-pointer"
                                title="تست Dry-Run بدون نوشتن در SQL سایان"
                              >
                                <FlaskConical size={13} />
                              </button>
                              {item.status !== 'SYNCED' && item.status !== 'SKIPPED_MANUAL' && (
                                <button
                                  type="button"
                                  disabled={busyRowId === item.id}
                                  onClick={() => handleQueueRowAction(item.id, 'skip_manual')}
                                  className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                                  title="ثبت دستی انجام شده (عبور از صف)"
                                >
                                  <FastForward size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Android Touch Cards */}
                <div className="md:hidden space-y-2.5">
                  {filteredQueue.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-slate-900 dark:text-white">
                          {MODULE_LABEL[item.module] || item.module} — #{item.docNo}
                        </span>
                        {renderQueueStatus(item.status)}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        <span>{item.idempotencyKey}</span>
                        <span>سایان: {item.sayanDocNo || '—'}</span>
                      </div>
                      {item.lastError && (
                        <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold">
                          {item.lastError}
                        </div>
                      )}
                      {!item.lastError && item.dryRunPreview?.summary && (
                        <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 text-[11px]">
                          {item.dryRunPreview.summary}
                        </div>
                      )}
                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={busyRowId === item.id || item.status === 'SYNCED'}
                          onClick={() => handleQueueRowAction(item.id, 'retry')}
                          className="min-h-[40px] rounded-lg bg-emerald-600 disabled:opacity-40 text-white text-[11px] font-black cursor-pointer"
                        >
                          ارسال به سایان
                        </button>
                        <button
                          type="button"
                          disabled={busyRowId === item.id}
                          onClick={() => handleQueueRowAction(item.id, 'dry_run')}
                          className="min-h-[40px] rounded-lg bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-200 text-[11px] font-black cursor-pointer"
                        >
                          تست Dry-Run
                        </button>
                        <button
                          type="button"
                          disabled={busyRowId === item.id || item.status === 'SYNCED' || item.status === 'SKIPPED_MANUAL'}
                          onClick={() => handleQueueRowAction(item.id, 'skip_manual')}
                          className="min-h-[40px] rounded-lg bg-slate-200 dark:bg-slate-700 disabled:opacity-40 text-slate-800 dark:text-slate-200 text-[11px] font-black cursor-pointer"
                        >
                          ثبت دستی
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 2: 4-PILLAR DAILY RECONCILIATION */}
        {activeTab === 'reconcile' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-3.5">
              <div className="space-y-1">
                <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
                  <span>
                    {stats?.readyForSayanShutoff
                      ? 'شرط ۷ روز متوالی بدون مغایرت تکمیل شده است — سیستم آماده خاموش کردن سایان است.'
                      : `معیار قطع وابستگی کامل به سایان: ${streakDays.toLocaleString('fa-IR')} از ${targetDays.toLocaleString('fa-IR')} روز متوالی با اختلاف صفر`}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  این موتور در لحظه جمع گردش اسناد، حواله‌های انبار و لیبل‌ها، اسناد خزانه و فاکتورهای دلکام را با SQL Server سایان تطبیق می‌دهد.
                </div>
              </div>
              <button
                type="button"
                disabled={runningRecon}
                onClick={handleRunReconciliation}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <Scale size={15} />
                <span>{runningRecon ? 'در حال تطبیق زنده...' : 'اجرای مغایرت‌گیری زنده الان'}</span>
              </button>
            </div>

            {latestRecon ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
                  <span>
                    آخرین گزارش مغایرت‌گیری: <span className="font-mono font-black">{latestRecon.dateJalali}</span> (سال مالی سایان: {latestRecon.fiscalYearCode})
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-md text-[11px] font-black ${
                      !latestRecon.sayanConnected
                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                        : latestRecon.allZeroVariance
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                    }`}
                  >
                    {!latestRecon.sayanConnected
                      ? 'عدم اتصال به سایان'
                      : latestRecon.allZeroVariance
                      ? 'تراز ۱۰۰٪ منطبق (اختلاف صفر)'
                      : 'دارای مغایرت نیازمند بررسی'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(latestRecon.pillars || []).map((p) => (
                    <div
                      key={p.key}
                      className={`rounded-xl border p-3.5 space-y-2 ${
                        p.isBalanced
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-black text-slate-900 dark:text-white">{p.title}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black ${
                            p.isBalanced
                              ? 'bg-emerald-600 text-white'
                              : 'bg-rose-600 text-white'
                          }`}
                        >
                          {p.isBalanced ? 'منطبق (۰ اختلاف)' : 'دارای اختلاف'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center bg-white dark:bg-slate-900 rounded-lg p-2 border border-slate-200 dark:border-slate-800">
                        <div>
                          <div className="text-[10px] text-slate-500">دلکام (تعداد)</div>
                          <div className="text-xs font-mono font-black tabular-nums text-slate-900 dark:text-white">
                            {Number(p.delkamCount || 0).toLocaleString('fa-IR')}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">سایان (تعداد)</div>
                          <div className="text-xs font-mono font-black tabular-nums text-slate-900 dark:text-white">
                            {Number(p.sayanCount || 0).toLocaleString('fa-IR')}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">اختلاف تعداد</div>
                          <div className={`text-xs font-mono font-black tabular-nums ${p.diffCount === 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {Number(p.diffCount || 0).toLocaleString('fa-IR')}
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-700 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                        <span>دلکام: {Number(p.delkamValue || 0).toLocaleString('fa-IR')} {p.unit}</span>
                        <span>سایان: {Number(p.sayanValue || 0).toLocaleString('fa-IR')}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {reconHistory.length > 1 && (
                  <div className="pt-2">
                    <div className="text-[11px] font-black text-slate-600 dark:text-slate-400 mb-2">
                      تاریخچه ۱۴ روز اخیر مغایرت‌گیری
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {reconHistory.map((h) => (
                        <span
                          key={h.id}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border ${
                            h.allZeroVariance
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                              : 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                          }`}
                        >
                          {h.dateJalali} — {h.allZeroVariance ? 'تراز ۰' : 'مغایرت'}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 font-bold">
                هنوز مغایرت‌گیری روزانه‌ای اجرا نشده است. دکمه «اجرای مغایرت‌گیری زنده الان» را بزنید.
              </div>
            )}
          </div>
        )}

        {/* TAB 3: CUTOVER BUG TRACKER */}
        {activeTab === 'bugs' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'ALL', label: 'همه' },
                  { key: 'OPEN', label: `باز (${stats?.openBugs || 0})` },
                  { key: 'INVESTIGATING', label: `در حال بررسی (${stats?.investigatingBugs || 0})` },
                  { key: 'FIXED', label: `رفع‌شده (${stats?.fixedBugs || 0})` }
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setBugFilter(f.key)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer ${
                    bugFilter === f.key
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredBugs.length === 0 ? (
              <div className="text-center py-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 font-bold">
                هیچ باگ یا مغایرتی در این وضعیت ثبت نشده است.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredBugs.map((bug) => (
                  <div
                    key={bug.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black ${
                            bug.source === 'OUTBOX_FAILURE'
                              ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300'
                              : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {bug.source === 'OUTBOX_FAILURE' ? 'خطای صف سایان' : 'مغایرت روزانه'}
                        </span>
                        <span className="text-xs font-black text-slate-900 dark:text-white">{bug.title}</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">تکرار: {bug.occurrences}</span>
                    </div>

                    <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">{bug.details}</p>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={bugNotes[bug.id] ?? bug.resolutionNote ?? ''}
                        onChange={(e) => setBugNotes((prev) => ({ ...prev, [bug.id]: e.target.value }))}
                        placeholder="یادداشت علت باگ یا نحوه رفع..."
                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      />
                      <div className="grid grid-cols-3 gap-1.5 shrink-0">
                        {(['OPEN', 'INVESTIGATING', 'FIXED'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={busyRowId === bug.id}
                            onClick={() => handleUpdateBugStatus(bug.id, st)}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-[11px] font-black cursor-pointer ${
                              bug.status === st
                                ? st === 'FIXED'
                                  ? 'bg-emerald-600 text-white'
                                  : st === 'INVESTIGATING'
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-rose-600 text-white'
                                : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {st === 'OPEN' ? 'باز' : st === 'INVESTIGATING' ? 'بررسی' : 'رفع شد'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
