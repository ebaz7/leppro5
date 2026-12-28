import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Play,
  Power,
  RefreshCw,
  ChevronDown,
  ShieldCheck
} from 'lucide-react';
import { apiCall } from '../../services/apiService';

export interface TenStageLiveSyncStageStatus {
  id: string;
  stepNum: number;
  title: string;
  defaultIntervalSeconds: number;
  enabled: boolean;
  intervalSeconds: number;
  writebackEnabled: boolean;
  lastSyncAt: string | null;
  lastDurationMs: number;
  lastStatus: 'idle' | 'running' | 'ok' | 'error';
  isRunning: boolean;
  lastAddedCount: number;
  lastUpdatedCount: number;
  lastTotalCount: number;
  currentCount: number;
  locallyModifiedCount: number;
  lastError: string | null;
}

export interface TenStageLiveSyncStatusResponse {
  companyId: string;
  revision?: number;
  updatedAt: string | null;
  enabledCount: number;
  runningCount: number;
  collectionCounts?: Record<string, number>;
  stagedMigrationStages?: Record<string, any>;
  stages: TenStageLiveSyncStageStatus[];
}

interface SayanTenStageLiveSyncPanelProps {
  companyId: string;
  companyName: string;
  onRefreshState?: () => void;
  onStatusLoaded?: (status: TenStageLiveSyncStatusResponse) => void;
  showToast?: (type: 'success' | 'error', text: string) => void;
}

const TIMER_OPTIONS: { value: number; label: string }[] = [
  { value: 30, label: 'هر ۳۰ ثانیه' },
  { value: 60, label: 'هر ۱ دقیقه' },
  { value: 120, label: 'هر ۲ دقیقه' },
  { value: 300, label: 'هر ۵ دقیقه' },
  { value: 600, label: 'هر ۱۰ دقیقه' },
  { value: 900, label: 'هر ۱۵ دقیقه' },
  { value: 1800, label: 'هر ۳۰ دقیقه' },
  { value: 3600, label: 'هر ۱ ساعت' }
];

const formatSyncTime = (iso: string | null): string => {
  if (!iso) return 'اجرا نشده';
  try {
    return new Date(iso).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
};

export const SayanTenStageLiveSyncPanel: React.FC<SayanTenStageLiveSyncPanelProps> = ({
  companyId,
  companyName,
  onRefreshState,
  onStatusLoaded,
  showToast
}) => {
  const [expanded, setExpanded] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusData, setStatusData] = useState<TenStageLiveSyncStatusResponse | null>(null);
  const [savingStageId, setSavingStageId] = useState<string | null>(null);
  const [runningStageId, setRunningStageId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);

  const onStatusLoadedRef = React.useRef(onStatusLoaded);
  onStatusLoadedRef.current = onStatusLoaded;
  const showToastRef = React.useRef(showToast);
  showToastRef.current = showToast;

  const loadStatus = useCallback(
    async (silent = false) => {
      if (!companyId) return;
      try {
        if (!silent) {
          setLoading(true);
          setLoadError(null);
        }
        const res = await apiCall<{ success: boolean; status: TenStageLiveSyncStatusResponse }>(
          `/industrial-erp/ten-stage-live-sync/status?companyId=${encodeURIComponent(companyId)}`,
          'GET'
        );
        if (res?.success && res.status) {
          setStatusData(res.status);
          setLoadError(null);
          onStatusLoadedRef.current?.(res.status);
        } else if (!silent) {
          setLoadError('پاسخ وضعیت همگام‌سازی ۱۰ بخش از سرور کامل نبود.');
        }
      } catch (err: any) {
        const msg = err?.message || 'خطا در دریافت وضعیت همگام‌سازی زنده ۱۰ مرحله‌ای';
        if (!silent) {
          setLoadError(msg);
          showToastRef.current?.('error', msg);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [companyId]
  );

  useEffect(() => {
    setStatusData(null);
    setLoadError(null);
    void loadStatus(false);
  }, [loadStatus]);

  useEffect(() => {
    if (!statusData || (statusData.enabledCount === 0 && statusData.runningCount === 0)) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadStatus(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [statusData?.enabledCount, statusData?.runningCount, loadStatus]);

  const updateStageConfig = async (
    stageId: string,
    patch: { enabled?: boolean; intervalSeconds?: number; writebackEnabled?: boolean }
  ) => {
    try {
      setSavingStageId(stageId);
      const res = await apiCall<{ success: boolean; status: TenStageLiveSyncStatusResponse; message?: string }>(
        '/industrial-erp/ten-stage-live-sync/config',
        'POST',
        { companyId, stageId, ...patch }
      );
      if (res?.status) {
        setStatusData(res.status);
      }
      showToast?.('success', res?.message || 'تنظیمات همگام‌سازی این بخش ذخیره شد.');
    } catch (err: any) {
      showToast?.('error', err?.message || 'خطا در ذخیره تنظیمات همگام‌سازی');
    } finally {
      setSavingStageId(null);
    }
  };

  const toggleAllStages = async (enabled: boolean) => {
    if (!statusData) return;
    try {
      setBulkBusy(true);
      const stages: Record<string, { enabled: boolean }> = {};
      statusData.stages.forEach(s => {
        stages[s.id] = { enabled };
      });
      const res = await apiCall<{ success: boolean; status: TenStageLiveSyncStatusResponse }>(
        '/industrial-erp/ten-stage-live-sync/config',
        'POST',
        { companyId, stages }
      );
      if (res?.status) {
        setStatusData(res.status);
      }
      showToast?.(
        'success',
        enabled
          ? 'همگام‌سازی زنده هر ۱۰ بخش طبق تایمر اختصاصی هر بخش روشن شد.'
          : 'همگام‌سازی زنده هر ۱۰ بخش متوقف گردید.'
      );
    } catch (err: any) {
      showToast?.('error', err?.message || 'خطا در تغییر وضعیت همگانی');
    } finally {
      setBulkBusy(false);
    }
  };

  const runStageNow = async (stageId: string, title: string) => {
    try {
      setRunningStageId(stageId);
      const res = await apiCall<{ success: boolean; status?: TenStageLiveSyncStatusResponse; message?: string }>(
        '/industrial-erp/ten-stage-live-sync/run-now',
        'POST',
        { companyId, stageId }
      );
      if (res?.status) {
        setStatusData(res.status);
      }
      showToast?.('success', res?.message || `بخش «${title}» با موفقیت از سایان همگام شد.`);
      onRefreshState?.();
    } catch (err: any) {
      showToast?.('error', err?.message || `خطا در دریافت زنده بخش «${title}»`);
      void loadStatus(true);
    } finally {
      setRunningStageId(null);
    }
  };

  const enabledCount = statusData?.enabledCount ?? 0;
  const stages = statusData?.stages || [];

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Header Strip */}
      <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setExpanded(prev => !prev)}
          className="flex items-center gap-2.5 text-right cursor-pointer min-w-0"
        >
          <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white flex items-center justify-center shrink-0">
            <Clock size={16} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                کنترل همگام‌سازی زنده ۱۰ بخش سایان
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {enabledCount} / 10 فعال · {companyName}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              هر بخش کلید روشن/خاموش و تایمر مستقل خود را دارد و اسناد جدید را بدون بازنویسی ویرایش‌های داخلی دلکام دریافت می‌کند.
            </p>
          </div>
          <ChevronDown
            size={16}
            className={`text-slate-400 shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <button
            type="button"
            disabled={bulkBusy || !statusData}
            onClick={() => toggleAllStages(true)}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Power size={13} />
            <span>روشن کردن همه</span>
          </button>
          <button
            type="button"
            disabled={bulkBusy || !statusData}
            onClick={() => toggleAllStages(false)}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            خاموش کردن همه
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => loadStatus(false)}
            className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            title="بروزرسانی وضعیت"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {loading && stages.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">در حال خواندن تنظیمات تایمر ۱۰ بخش...</div>
          ) : loadError && stages.length === 0 ? (
            <div className="p-6 text-center space-y-2.5">
              <div className="text-xs font-bold text-rose-600 dark:text-rose-400">{loadError}</div>
              <button
                type="button"
                onClick={() => loadStatus(false)}
                className="min-h-[36px] px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} />
                <span>تلاش مجدد برای خواندن وضعیت ۱۰ بخش</span>
              </button>
            </div>
          ) : (
            <>
              {/* Desktop Xero/Linear Precision Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] font-bold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 w-12 text-center">#</th>
                      <th className="px-3 py-2.5">بخش (۱۰ مرحله)</th>
                      <th className="px-3 py-2.5 w-28 text-center">دریافت زنده</th>
                      <th className="px-3 py-2.5 w-40">تایمر مستقل</th>
                      <th className="px-3 py-2.5 w-36 text-center">رکورد فعلی</th>
                      <th className="px-3 py-2.5 w-44">آخرین همگام‌سازی</th>
                      <th className="px-3 py-2.5 w-32 text-center">برگشت به سایان</th>
                      <th className="px-4 py-2.5 w-28 text-left">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {stages.map(st => {
                      const isBusy = savingStageId === st.id || runningStageId === st.id || st.isRunning;
                      return (
                        <tr
                          key={st.id}
                          className="h-[44px] hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-4 py-2 text-center font-mono tabular-nums text-slate-400 font-bold">
                            {st.stepNum}
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-bold text-slate-900 dark:text-slate-100">{st.title}</div>
                            {st.lastError && (
                              <div className="text-[10px] text-rose-600 dark:text-rose-400 truncate max-w-[320px]" title={st.lastError}>
                                {st.lastError}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <button
                              type="button"
                              disabled={savingStageId === st.id}
                              onClick={() => updateStageConfig(st.id, { enabled: !st.enabled })}
                              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                                st.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                              }`}
                              title={st.enabled ? 'خاموش کردن دریافت زنده این بخش' : 'روشن کردن دریافت زنده این بخش'}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                  st.enabled ? '-translate-x-6' : '-translate-x-1'
                                }`}
                              />
                            </button>
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={st.intervalSeconds}
                              disabled={savingStageId === st.id}
                              onChange={e => updateStageConfig(st.id, { intervalSeconds: Number(e.target.value) })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
                            >
                              {TIMER_OPTIONS.map(opt => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2 text-center font-mono tabular-nums text-slate-700 dark:text-slate-200">
                            <span>{st.currentCount.toLocaleString('fa-IR')}</span>
                            {st.locallyModifiedCount > 0 && (
                              <span
                                className="block text-[10px] text-indigo-600 dark:text-indigo-400 font-sans font-bold"
                                title="اسناد ویرایش‌شده در دلکام در برابر بازنویسی محافظت می‌شوند"
                              >
                                {st.locallyModifiedCount} ویرایش داخلی
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                            <div className="flex items-center gap-1.5">
                              {st.isRunning || runningStageId === st.id ? (
                                <RefreshCw size={12} className="animate-spin text-indigo-600 shrink-0" />
                              ) : st.lastStatus === 'error' ? (
                                <AlertTriangle size={12} className="text-rose-500 shrink-0" />
                              ) : st.lastStatus === 'ok' ? (
                                <CheckCircle2 size={12} className="text-emerald-600 shrink-0" />
                              ) : null}
                              <span className="font-mono tabular-nums">{formatSyncTime(st.lastSyncAt)}</span>
                              {st.lastAddedCount > 0 && (
                                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                  +{st.lastAddedCount}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-center">
                            <button
                              type="button"
                              disabled={savingStageId === st.id}
                              onClick={() => updateStageConfig(st.id, { writebackEnabled: !st.writebackEnabled })}
                              className={`text-[11px] font-bold px-2 py-1 rounded-md border cursor-pointer transition-colors ${
                                st.writebackEnabled
                                  ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300'
                                  : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-slate-700'
                              }`}
                              title="پس از تایید دقیق روال این بخش، ویرایش‌های داخلی دلکام آماده ارسال به سایان می‌شوند"
                            >
                              {st.writebackEnabled ? 'آماده ارسال' : 'در انتظار روال'}
                            </button>
                          </td>
                          <td className="px-4 py-2 text-left">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => runStageNow(st.id, st.title)}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-900 hover:text-white dark:hover:bg-indigo-600 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors whitespace-nowrap"
                            >
                              {runningStageId === st.id || st.isRunning ? (
                                <RefreshCw size={12} className="animate-spin" />
                              ) : (
                                <Play size={11} />
                              )}
                              <span>دریافت فوری</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile & Android Touch List (44px+ targets, zero horizontal overflow) */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {stages.map(st => {
                  const isBusy = savingStageId === st.id || runningStageId === st.id || st.isRunning;
                  return (
                    <div key={st.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-black text-slate-900 dark:text-white truncate">
                            {st.stepNum}. {st.title}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                            {st.currentCount.toLocaleString('fa-IR')} رکورد · آخرین اجرا: {formatSyncTime(st.lastSyncAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={savingStageId === st.id}
                          onClick={() => updateStageConfig(st.id, { enabled: !st.enabled })}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-bold cursor-pointer shrink-0 ${
                            st.enabled
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {st.enabled ? 'روشن' : 'خاموش'}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={st.intervalSeconds}
                          disabled={savingStageId === st.id}
                          onChange={e => updateStageConfig(st.id, { intervalSeconds: Number(e.target.value) })}
                          className="min-h-[44px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-700 dark:text-slate-200"
                        >
                          {TIMER_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => runStageNow(st.id, st.title)}
                          className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {runningStageId === st.id || st.isRunning ? (
                            <RefreshCw size={14} className="animate-spin" />
                          ) : (
                            <Play size={13} />
                          )}
                          <span>دریافت فوری</span>
                        </button>
                      </div>
                      {st.lastError && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400">{st.lastError}</div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Footer note */}
              <div className="px-4 py-2 bg-slate-50/70 dark:bg-slate-950/40 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
                <span>
                  محافظت از ویرایش داخلی فعال است: اسنادی که توسط کاربران مجاز در دلکام ویرایش شوند، هنگام دریافت زنده از سایان بازنویسی نمی‌شوند.
                </span>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};
