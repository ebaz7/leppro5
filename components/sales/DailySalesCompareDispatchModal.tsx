import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as jalaali from 'jalaali-js';
import toast from 'react-hot-toast';
import {
  Calendar,
  CheckCircle2,
  AlertCircle,
  Send,
  X,
  RefreshCw,
  Square,
  SkipForward,
  Filter
} from 'lucide-react';
import { getServerHost } from '../../services/apiService';

interface CustomBotTarget {
  platform: 'telegram' | 'bale' | 'whatsapp' | string;
  id: string;
}

interface DailyDispatchResultItem {
  dayIndex: number;
  dayA: string;
  dayB: string;
  status: 'sent' | 'skipped' | 'failed';
  reason?: string;
  totalWgtA?: number;
  totalWgtB?: number;
  sentTargets?: number;
  failedTargets?: number;
}

interface DailyDispatchJobState {
  id: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  totalDays: number;
  processedDays: number;
  sentDays: number;
  skippedDays: number;
  failedDays: number;
  currentDayLabel?: string;
  targetCount?: number;
  results: DailyDispatchResultItem[];
  error?: string | null;
}

export interface DailySalesCompareDispatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  dateFromA: string;
  dateToA: string;
  dateFromB: string;
  dateToB: string;
  excludedSalesGroups?: string[];
  initialPlatforms?: string[];
  customTargets?: CustomBotTarget[];
}

const toEnDigits = (v: string) =>
  String(v || '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

const parseJalaliOrGregorianToUtcMs = (raw: string): number | null => {
  const clean = toEnDigits(raw).trim().replace(/-/g, '/');
  const m = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
  try {
    if (y >= 1300 && y <= 1550) {
      const g = jalaali.toGregorian(y, mo, d);
      return Date.UTC(g.gy, g.gm - 1, g.gd);
    }
    if (y >= 1970 && y <= 2150) {
      return Date.UTC(y, mo - 1, d);
    }
  } catch {
    return null;
  }
  return null;
};

const getEffectiveApiUrl = (path: string) => {
  const host = getServerHost();
  return host ? `${host}${path}` : path;
};

export const DailySalesCompareDispatchModal: React.FC<DailySalesCompareDispatchModalProps> = ({
  isOpen,
  onClose,
  dateFromA,
  dateToA,
  dateFromB,
  dateToB,
  excludedSalesGroups = [],
  initialPlatforms,
  customTargets
}) => {
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(
    initialPlatforms && initialPlatforms.length > 0 ? initialPlatforms : ['telegram', 'bale', 'whatsapp']
  );
  const [skipZeroSalesDays, setSkipZeroSalesDays] = useState<boolean>(true);
  const [isStarting, setIsStarting] = useState<boolean>(false);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [job, setJob] = useState<DailyDispatchJobState | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen && initialPlatforms && initialPlatforms.length > 0 && !job) {
      setSelectedPlatforms(initialPlatforms);
    }
  }, [isOpen, initialPlatforms, job]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, []);

  const dayCountInfo = useMemo(() => {
    const startA = parseJalaliOrGregorianToUtcMs(dateFromA);
    const endA = parseJalaliOrGregorianToUtcMs(dateToA || dateFromA);
    const startB = parseJalaliOrGregorianToUtcMs(dateFromB);
    if (startA === null || endA === null || startB === null) {
      return { valid: false, days: 0, error: 'تاریخ بازه A یا بازه B معتبر نیست.' };
    }
    if (endA < startA) {
      return { valid: false, days: 0, error: 'تاریخ پایان بازه A نمی‌تواند قبل از تاریخ شروع آن باشد.' };
    }
    const diffDays = Math.floor((endA - startA) / (24 * 60 * 60 * 1000)) + 1;
    if (diffDays > 62) {
      return {
        valid: false,
        days: diffDays,
        error: `حداکثر ۶۲ روز در هر ارسال روزبه‌روز مجاز است (بازه انتخابی: ${diffDays.toLocaleString('fa-IR')} روز).`
      };
    }
    return { valid: true, days: diffDays, error: null };
  }, [dateFromA, dateToA, dateFromB]);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const pollJobStatus = async (jobId: string) => {
    try {
      const res = await fetch(
        getEffectiveApiUrl(`/api/sayan/sales-report/send-compare-daily/${encodeURIComponent(jobId)}`),
        { credentials: 'include' }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data?.job) {
        setJob(data.job);
        if (data.job.status !== 'running') {
          stopPolling();
          if (data.job.status === 'completed') {
            toast.success(
              `ارسال روزبه‌روز پایان یافت: ${Number(data.job.sentDays || 0).toLocaleString('fa-IR')} روز ارسال شد` +
                (data.job.skippedDays ? `، ${Number(data.job.skippedDays).toLocaleString('fa-IR')} روز بدون فروش رد شد` : '') +
                (data.job.failedDays ? `، ${Number(data.job.failedDays).toLocaleString('fa-IR')} روز خطا داشت` : '')
            );
          } else if (data.job.status === 'cancelled') {
            toast('ارسال روزبه‌روز توسط کاربر متوقف شد.', { icon: '⏹️' });
          } else if (data.job.status === 'failed') {
            toast.error(data.job.error || 'ارسال روزبه‌روز با خطا متوقف شد.');
          }
        }
      }
    } catch {
      // Transient polling network hiccup — next tick will retry
    }
  };

  const handleStartDispatch = async () => {
    if (!dayCountInfo.valid) {
      toast.error(dayCountInfo.error || 'لطفاً تاریخ‌های مقایسه را بررسی کنید.');
      return;
    }
    if (selectedPlatforms.length === 0) {
      toast.error('حداقل یک پیام‌رسان (تلگرام، بله یا واتساپ) انتخاب کنید.');
      return;
    }

    stopPolling();
    setIsStarting(true);
    try {
      const res = await fetch(getEffectiveApiUrl('/api/sayan/sales-report/send-compare-daily'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          dateFromA,
          dateToA: dateToA || dateFromA,
          dateFromB,
          dateToB: dateToB || dateFromB,
          excludedSalesGroups,
          selectedPlatforms,
          customTargets: customTargets && customTargets.length > 0 ? customTargets : undefined,
          skipZeroSalesDays
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.jobId) {
        throw new Error(data.error || 'خطا در شروع ارسال روزبه‌روز مقایسه فروش');
      }

      setJob({
        id: data.jobId,
        status: 'running',
        totalDays: data.totalDays || dayCountInfo.days,
        processedDays: 0,
        sentDays: 0,
        skippedDays: 0,
        failedDays: 0,
        targetCount: data.targetCount || 0,
        currentDayLabel: 'در حال آماده‌سازی روز اول...',
        results: []
      });

      toast.success(
        `ارسال روزبه‌روز برای ${Number(data.totalDays || dayCountInfo.days).toLocaleString('fa-IR')} روز شروع شد.`
      );

      void pollJobStatus(data.jobId);
      pollTimerRef.current = window.setInterval(() => {
        void pollJobStatus(data.jobId);
      }, 1500);
    } catch (err: any) {
      toast.error(err?.message || 'خطا در شروع ارسال روزبه‌روز');
    } finally {
      setIsStarting(false);
    }
  };

  const handleCancelJob = async () => {
    if (!job || job.status !== 'running') return;
    setIsCancelling(true);
    try {
      const res = await fetch(
        getEffectiveApiUrl(`/api/sayan/sales-report/send-compare-daily/${encodeURIComponent(job.id)}/cancel`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include'
        }
      );
      const data = await res.json();
      if (data?.job) setJob(data.job);
    } catch {
      toast.error('خطا در ارسال درخواست توقف');
    } finally {
      setIsCancelling(false);
    }
  };

  const handleSafeClose = () => {
    if (job?.status !== 'running') {
      stopPolling();
      setJob(null);
    }
    onClose();
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const isRunning = job?.status === 'running';
  const progressPct =
    job && job.totalDays > 0 ? Math.min(100, Math.round((job.processedDays / job.totalDays) * 100)) : 0;

  return createPortal(
    <div
      className="fixed inset-0 bg-slate-900/65 backdrop-blur-xs z-[10050] flex items-center justify-center p-3 sm:p-4 pb-16 sm:pb-20"
      dir="rtl"
    >
      <div className="bg-white dark:bg-zinc-900 rounded-3xl max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl border border-slate-200 dark:border-zinc-800 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 px-4 py-3.5 shrink-0 bg-gradient-to-l from-indigo-50 via-blue-50/70 to-white dark:from-indigo-950/50 dark:via-zinc-900 dark:to-zinc-900">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-zinc-100">
                ارسال روزبه‌روز مقایسه فروش به گروه
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                ارسال جداگانه گزارش مقایسه‌ای هر روز از بازه انتخابی به پیام‌رسان‌ها
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSafeClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200 hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
            title="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 min-h-0 space-y-3.5 custom-scrollbar">
          {/* Range Summary */}
          <div className="bg-slate-50 dark:bg-zinc-800/60 p-3.5 rounded-2xl border border-slate-200/80 dark:border-zinc-700/60 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-bold">
              <span className="text-slate-700 dark:text-zinc-300">بازه انتخابی مقایسه:</span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                  dayCountInfo.valid
                    ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200'
                    : 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-200'
                }`}
              >
                {dayCountInfo.valid
                  ? `${dayCountInfo.days.toLocaleString('fa-IR')} روز متوالی`
                  : 'بازه نامعتبر'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              <div className="bg-white dark:bg-zinc-900 rounded-xl p-2.5 border border-blue-200/70 dark:border-blue-800/50">
                <div className="text-[10px] font-bold text-blue-700 dark:text-blue-300 mb-0.5">دوره A (پایه)</div>
                <div className="font-mono font-black text-slate-800 dark:text-zinc-100" dir="ltr">
                  {dateFromA || '---'} → {dateToA || dateFromA || '---'}
                </div>
              </div>
              <div className="bg-white dark:bg-zinc-900 rounded-xl p-2.5 border border-indigo-200/70 dark:border-indigo-800/50">
                <div className="text-[10px] font-bold text-indigo-700 dark:text-indigo-300 mb-0.5">دوره B (تطبیقی)</div>
                <div className="font-mono font-black text-slate-800 dark:text-zinc-100" dir="ltr">
                  {dateFromB || '---'} → {dateToB || dateFromB || '---'}
                </div>
              </div>
            </div>

            {!dayCountInfo.valid && dayCountInfo.error && (
              <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 pt-1">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{dayCountInfo.error}</span>
              </div>
            )}

            {excludedSalesGroups.length > 0 && (
              <div className="text-[11px] bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {excludedSalesGroups.length.toLocaleString('fa-IR')} گروه مستثنی‌شده ({excludedSalesGroups.join('، ')}) در گزارش هر روز نیز اعمال می‌شود.
                </span>
              </div>
            )}
          </div>

          {/* Options (disabled while running) */}
          <div className="bg-slate-50 dark:bg-zinc-800/60 p-3.5 rounded-2xl border border-slate-200/80 dark:border-zinc-700/60 space-y-3">
            <div>
              <span className="text-[11px] font-bold text-slate-700 dark:text-zinc-300 block mb-2">
                پیام‌رسان‌های مقصد ({customTargets && customTargets.length > 0 ? `${customTargets.length} مقصد انتخابی` : 'گروه‌های فروش ثبت‌شده در تنظیمات'}):
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {[
                  { id: 'telegram', label: 'تلگرام', color: 'text-blue-600 dark:text-blue-400' },
                  { id: 'bale', label: 'بله', color: 'text-emerald-600 dark:text-emerald-400' },
                  { id: 'whatsapp', label: 'واتساپ', color: 'text-green-600 dark:text-green-400' }
                ].map((p) => (
                  <label
                    key={p.id}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors ${
                      selectedPlatforms.includes(p.id)
                        ? 'bg-white dark:bg-zinc-900 border-indigo-300 dark:border-indigo-700 shadow-2xs'
                        : 'bg-slate-100/60 dark:bg-zinc-900/40 border-slate-200 dark:border-zinc-700 opacity-70'
                    } ${isRunning ? 'pointer-events-none opacity-60' : 'cursor-pointer'}`}
                  >
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={selectedPlatforms.includes(p.id)}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedPlatforms((prev) => [...prev, p.id]);
                        else setSelectedPlatforms((prev) => prev.filter((x) => x !== p.id));
                      }}
                      className="w-4 h-4 rounded text-indigo-600"
                    />
                    <span className={p.color}>{p.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <label
              className={`flex items-start gap-2.5 pt-2 border-t border-slate-200/70 dark:border-zinc-700/60 ${
                isRunning ? 'pointer-events-none opacity-60' : 'cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                disabled={isRunning}
                checked={skipZeroSalesDays}
                onChange={(e) => setSkipZeroSalesDays(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded text-indigo-600 shrink-0"
              />
              <div>
                <span className="text-xs font-bold text-slate-800 dark:text-zinc-200 block">
                  رد کردن روزهای بدون فروش (فروش صفر در هر دو روز)
                </span>
                <span className="text-[10px] text-slate-500 dark:text-zinc-400">
                  اگر فعال باشد، روزهای تعطیل یا بدون فاکتور در هر دو دوره به گروه ارسال نمی‌شوند تا گروه شلوغ نشود.
                </span>
              </div>
            </label>
          </div>

          {/* Live Job Progress */}
          {job && (
            <div className="bg-indigo-50/70 dark:bg-indigo-950/30 p-3.5 rounded-2xl border border-indigo-200 dark:border-indigo-800/60 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs font-black text-indigo-950 dark:text-indigo-100">
                <span className="flex items-center gap-1.5">
                  {isRunning ? (
                    <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
                  ) : job.status === 'completed' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600" />
                  )}
                  <span>
                    {isRunning
                      ? job.currentDayLabel || 'در حال پردازش و ارسال...'
                      : job.status === 'completed'
                      ? 'ارسال روزبه‌روز با موفقیت تکمیل شد'
                      : job.status === 'cancelled'
                      ? 'ارسال متوقف شد'
                      : 'ارسال با خطا مواجه شد'}
                  </span>
                </span>
                <span className="font-mono text-indigo-700 dark:text-indigo-300">
                  {job.processedDays.toLocaleString('fa-IR')} / {job.totalDays.toLocaleString('fa-IR')} ({progressPct}%)
                </span>
              </div>

              <div className="w-full h-2.5 bg-white dark:bg-zinc-800 rounded-full overflow-hidden border border-indigo-200/70 dark:border-indigo-800">
                <div
                  className={`h-full transition-all duration-300 ${
                    job.status === 'failed'
                      ? 'bg-rose-500'
                      : job.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-indigo-600'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-[11px] font-bold">
                <div className="bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 rounded-xl py-1.5 border border-emerald-200/60 dark:border-emerald-800/40">
                  ارسال شده: {job.sentDays.toLocaleString('fa-IR')}
                </div>
                <div className="bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 rounded-xl py-1.5 border border-slate-200/60 dark:border-zinc-700">
                  رد شده: {job.skippedDays.toLocaleString('fa-IR')}
                </div>
                <div className="bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 rounded-xl py-1.5 border border-rose-200/60 dark:border-rose-800/40">
                  خطا: {job.failedDays.toLocaleString('fa-IR')}
                </div>
              </div>

              {job.results && job.results.length > 0 && (
                <div className="max-h-40 overflow-y-auto space-y-1.5 pt-1 custom-scrollbar">
                  {job.results
                    .slice()
                    .reverse()
                    .map((r) => (
                      <div
                        key={`${r.dayIndex}_${r.dayA}`}
                        className="flex items-center justify-between gap-2 bg-white dark:bg-zinc-900 px-2.5 py-1.5 rounded-xl border border-slate-200/70 dark:border-zinc-800 text-[11px]"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {r.status === 'sent' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : r.status === 'skipped' ? (
                            <SkipForward className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                          )}
                          <span className="font-mono font-bold text-slate-800 dark:text-zinc-200 truncate" dir="ltr">
                            {r.dayA} vs {r.dayB}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] font-bold shrink-0 ${
                            r.status === 'sent'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : r.status === 'skipped'
                              ? 'text-slate-500 dark:text-zinc-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {r.status === 'sent'
                            ? 'ارسال شد'
                            : r.status === 'skipped'
                            ? r.reason || 'بدون فروش'
                            : r.reason || 'خطا'}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-slate-50/70 dark:bg-zinc-900/70">
          <button
            type="button"
            onClick={handleSafeClose}
            className="min-h-[42px] px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-300 font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            {isRunning ? 'بستن (ادامه در پس‌زمینه)' : 'بستن'}
          </button>

          <div className="flex items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={handleCancelJob}
                disabled={isCancelling}
                className="min-h-[42px] px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-black rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                <Square className="w-3.5 h-3.5" />
                <span>{isCancelling ? 'در حال توقف...' : 'توقف ارسال'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStartDispatch}
                disabled={isStarting || !dayCountInfo.valid || selectedPlatforms.length === 0}
                className="min-h-[42px] px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50"
              >
                {isStarting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>
                  {isStarting
                    ? 'در حال شروع...'
                    : job
                    ? 'ارسال مجدد روزبه‌روز'
                    : `شروع ارسال (${dayCountInfo.valid ? dayCountInfo.days.toLocaleString('fa-IR') : '۰'} روز)`}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default DailySalesCompareDispatchModal;
