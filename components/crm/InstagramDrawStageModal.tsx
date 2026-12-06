import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Download,
  Loader2,
  Monitor,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Ticket,
  Trophy,
  Users,
  X
} from 'lucide-react';
import { toPng } from 'html-to-image';
import { apiCall } from '../../services/apiService';
import { saveBlobAndOpenFile } from '../../services/fileService';
import { LotteryCampaign, LotteryPrize } from '../../types';

interface StagePrize extends LotteryPrize {
  drawnCount?: number;
  remainingCount?: number;
}

interface StageParticipant {
  id: string;
  code: string;
  ticketSerial: string;
  customerName: string;
  maskedPhone: string;
  platform: string;
  redeemedAt: number;
  hasWon: boolean;
}

interface StageWinner {
  id: string;
  campaignId: string;
  campaignTitle: string;
  prizeId: string;
  prizeTitle: string;
  prizeRank?: number;
  codeId: string;
  code: string;
  ticketSerial: string;
  customerName: string;
  maskedPhone: string;
  platform?: string;
  hasBotChat?: boolean;
  notifiedAt?: number | null;
  drawnAt: number;
}

interface StageSnapshot {
  campaign: Omit<LotteryCampaign, 'prizes'> & { prizes: StagePrize[] };
  stats: {
    totalCodes: number;
    unusedCount: number;
    redeemedCount: number;
    voidCount: number;
    winnersCount: number;
  };
  maskedParticipants: StageParticipant[];
  maskedWinners: StageWinner[];
}

interface InstagramDrawStageModalProps {
  campaignId: string;
  isOpen: boolean;
  onClose: () => void;
  onStageUpdated?: () => void;
}

export const InstagramDrawStageModal: React.FC<InstagramDrawStageModalProps> = ({
  campaignId,
  isOpen,
  onClose,
  onStageUpdated
}) => {
  const [snapshot, setSnapshot] = useState<StageSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aspectMode, setAspectMode] = useState<'story' | 'live'>('story');
  const [selectedPrizeId, setSelectedPrizeId] = useState<string>('');
  const [isRolling, setIsRolling] = useState(false);
  const [rollingCandidate, setRollingCandidate] = useState<{
    customerName: string;
    maskedPhone: string;
    ticketSerial: string;
    code: string;
  } | null>(null);
  const [featuredWinner, setFeaturedWinner] = useState<StageWinner | null>(null);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [notifyingId, setNotifyingId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const stageCaptureRef = useRef<HTMLDivElement | null>(null);
  const rollTimersRef = useRef<number[]>([]);

  const clearRollTimers = () => {
    rollTimersRef.current.forEach(id => window.clearTimeout(id));
    rollTimersRef.current = [];
  };

  const fetchStage = async (silent = false) => {
    if (!campaignId) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await apiCall<{ success: boolean } & StageSnapshot>(`/crm/lottery/stage/${encodeURIComponent(campaignId)}`);
      setSnapshot(res);
      const prizes = res.campaign?.prizes || [];
      setSelectedPrizeId(prev => {
        if (prev && prizes.some(p => p.id === prev && (p.remainingCount ?? 1) > 0)) return prev;
        const firstAvailable = prizes.find(p => (p.remainingCount ?? 1) > 0);
        return firstAvailable?.id || prizes[0]?.id || '';
      });
      if (!featuredWinner && res.maskedWinners && res.maskedWinners.length > 0) {
        setFeaturedWinner(res.maskedWinners[res.maskedWinners.length - 1]);
      }
    } catch (err: any) {
      setError(err?.message || 'خطا در بارگذاری صحنه قرعه‌کشی');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    fetchStage();
    const handleGlobalClose = () => onClose();
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRolling) onClose();
    };
    window.addEventListener('CLOSE_ACTIVE_MODALS', handleGlobalClose);
    window.addEventListener('keydown', handleEsc);
    return () => {
      clearRollTimers();
      window.removeEventListener('CLOSE_ACTIVE_MODALS', handleGlobalClose);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isOpen, campaignId]);

  const eligiblePool = useMemo(() => {
    return (snapshot?.maskedParticipants || []).filter(p => !p.hasWon);
  }, [snapshot]);

  const activePrize = useMemo(() => {
    const prizes = snapshot?.campaign?.prizes || [];
    return prizes.find(p => p.id === selectedPrizeId) || prizes[0] || null;
  }, [snapshot, selectedPrizeId]);

  const handleRunDraw = async () => {
    if (!snapshot || isRolling) return;
    if (!activePrize) {
      setStatusNotice({ type: 'error', text: 'ابتدا جایزه قرعه‌کشی را انتخاب کنید.' });
      return;
    }
    if ((activePrize.remainingCount ?? 1) <= 0) {
      setStatusNotice({ type: 'error', text: 'ظرفیت برندگان این جایزه تکمیل شده است.' });
      return;
    }
    if (eligiblePool.length === 0) {
      setStatusNotice({ type: 'error', text: 'هنوز کد ثبت‌شده واجد شرایطی برای قرعه‌کشی وجود ندارد.' });
      return;
    }

    clearRollTimers();
    setStatusNotice(null);
    setFeaturedWinner(null);
    setIsRolling(true);

    const spinPool = eligiblePool.length > 0 ? eligiblePool : snapshot.maskedParticipants;
    let spinIdx = 0;
    const rapidInterval = window.setInterval(() => {
      const cand = spinPool[spinIdx % spinPool.length];
      spinIdx++;
      if (cand) {
        setRollingCandidate({
          customerName: cand.customerName,
          maskedPhone: cand.maskedPhone,
          ticketSerial: cand.ticketSerial,
          code: cand.code
        });
      }
    }, 75);

    try {
      const res = await apiCall<{ success: boolean; winner: StageWinner; snapshot: StageSnapshot }>('/crm/lottery/draw', 'POST', {
        campaignId: snapshot.campaign.id,
        prizeId: activePrize.id
      });

      window.clearInterval(rapidInterval);

      // Deceleration steps before locking onto cryptographic server winner
      const delays = [90, 120, 160, 210, 280, 360, 480];
      let elapsed = 0;
      delays.forEach((stepDelay, i) => {
        elapsed += stepDelay;
        const timerId = window.setTimeout(() => {
          const cand = spinPool[(spinIdx + i) % spinPool.length];
          if (cand) {
            setRollingCandidate({
              customerName: cand.customerName,
              maskedPhone: cand.maskedPhone,
              ticketSerial: cand.ticketSerial,
              code: cand.code
            });
          }
        }, elapsed);
        rollTimersRef.current.push(timerId);
      });

      const finalTimer = window.setTimeout(() => {
        setRollingCandidate(null);
        setIsRolling(false);
        setSnapshot(res.snapshot);
        setFeaturedWinner(res.winner);
        const prizes = res.snapshot?.campaign?.prizes || [];
        const nextAvail = prizes.find(p => p.id === activePrize.id && (p.remainingCount ?? 0) > 0) || prizes.find(p => (p.remainingCount ?? 0) > 0);
        if (nextAvail) setSelectedPrizeId(nextAvail.id);
        setStatusNotice({
          type: 'success',
          text: `برنده «${res.winner.customerName}» با کد ${res.winner.code} انتخاب و ثبت شد.`
        });
        onStageUpdated?.();
      }, elapsed + 520);
      rollTimersRef.current.push(finalTimer);
    } catch (err: any) {
      window.clearInterval(rapidInterval);
      clearRollTimers();
      setRollingCandidate(null);
      setIsRolling(false);
      setStatusNotice({ type: 'error', text: err?.message || 'خطا در اجرای قرعه‌کشی' });
    }
  };

  const handleExportPng = async () => {
    if (!stageCaptureRef.current || isExportingPng) return;
    setIsExportingPng(true);
    setStatusNotice(null);
    try {
      const dataUrl = await toPng(stageCaptureRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#090d16'
      });
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      const suffix = aspectMode === 'story' ? 'story-9x16' : 'live-16x9';
      const codePart = featuredWinner?.code || snapshot?.campaign?.prefix || 'draw';
      await saveBlobAndOpenFile(blob, `instagram-${suffix}-${codePart}.png`);
      setStatusNotice({ type: 'success', text: 'پوستر باکیفیت اینستاگرام آماده و ذخیره شد.' });
    } catch (err: any) {
      setStatusNotice({ type: 'error', text: 'خطا در تولید تصویر PNG پوستر.' });
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleNotifyWinner = async (drawId: string) => {
    if (!drawId || notifyingId) return;
    setNotifyingId(drawId);
    setStatusNotice(null);
    try {
      const res = await apiCall<{ success: boolean; draw: StageWinner }>(`/crm/lottery/draws/${encodeURIComponent(drawId)}/notify`, 'POST', {});
      setSnapshot(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          maskedWinners: prev.maskedWinners.map(w => (w.id === drawId ? { ...w, notifiedAt: res.draw.notifiedAt } : w))
        };
      });
      if (featuredWinner?.id === drawId) {
        setFeaturedWinner(prev => (prev ? { ...prev, notifiedAt: res.draw.notifiedAt } : prev));
      }
      setStatusNotice({ type: 'success', text: 'پیام تبریک به همراه اطلاعات جایزه مستقیماً در ربات برنده ارسال شد.' });
    } catch (err: any) {
      setStatusNotice({ type: 'error', text: err?.message || 'ارسال پیام تبریک به ربات با خطا مواجه شد.' });
    } finally {
      setNotifyingId(null);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[120] bg-[#060911]/95 backdrop-blur-md flex flex-col overflow-hidden text-right"
      dir="rtl"
    >
      {/* Top Studio Control Header */}
      <header className="shrink-0 border-b border-white/10 bg-[#0b101d]/90 px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
            <Trophy size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-white truncate">
              {snapshot?.campaign?.title || 'استودیوی قرعه‌کشی زنده اینستاگرام'}
            </h2>
            <p className="text-[11px] text-slate-400 truncate">
              انتخاب تصادفی رمزنگاری‌شده سرور + نمایش امن (نام و ۴ رقم آخر موبایل)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Dual Mode Switcher: 9:16 Story vs 16:9 Live */}
          <div className="flex items-center p-1 rounded-xl bg-white/5 border border-white/10">
            <button
              type="button"
              onClick={() => setAspectMode('story')}
              className={`px-3 py-2 min-h-[38px] rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                aspectMode === 'story'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Smartphone size={14} />
              <span>استوری ۹:۱۶</span>
            </button>
            <button
              type="button"
              onClick={() => setAspectMode('live')}
              className={`px-3 py-2 min-h-[38px] rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${
                aspectMode === 'live'
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Monitor size={14} />
              <span>لایو دسکتاپ ۱۶:۹</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => fetchStage(false)}
            disabled={loading || isRolling}
            className="px-3 py-2 min-h-[40px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">بروزرسانی شرکت‌کنندگان</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            disabled={isRolling}
            className="px-3.5 py-2 min-h-[40px] rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-xs font-bold flex items-center gap-1.5"
          >
            <X size={15} />
            <span>بستن صحنه</span>
          </button>
        </div>
      </header>

      {/* Main Studio Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6">
        {loading ? (
          <div className="h-full min-h-[320px] flex flex-col items-center justify-center gap-3 text-slate-300">
            <Loader2 size={32} className="animate-spin text-amber-400" />
            <span className="text-sm font-bold">در حال آماده‌سازی استودیوی قرعه‌کشی...</span>
          </div>
        ) : error ? (
          <div className="max-w-lg mx-auto mt-12 p-6 rounded-2xl bg-rose-950/40 border border-rose-500/30 text-center space-y-3">
            <p className="text-sm font-bold text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => fetchStage(false)}
              className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold"
            >
              تلاش مجدد
            </button>
          </div>
        ) : snapshot ? (
          <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Stage Canvas Column */}
            <div className="lg:col-span-7 xl:col-span-8 flex flex-col items-center justify-center">
              {statusNotice && (
                <div
                  className={`w-full mb-3 px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
                    statusNotice.type === 'success'
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-400/30 text-rose-200'
                  }`}
                >
                  <span>{statusNotice.text}</span>
                  <button type="button" onClick={() => setStatusNotice(null)} className="text-white/70 hover:text-white">
                    <X size={14} />
                  </button>
                </div>
              )}

              {/* Exportable Branded Stage Frame */}
              <div
                ref={stageCaptureRef}
                className={`relative overflow-hidden rounded-3xl border border-amber-400/30 shadow-2xl flex flex-col justify-between transition-all duration-300 ${
                  aspectMode === 'story'
                    ? 'w-full max-w-[390px] aspect-[9/16] p-5 sm:p-6'
                    : 'w-full max-w-[820px] aspect-[16/9] p-6 sm:p-8'
                }`}
                style={{
                  background:
                    'radial-gradient(circle at 50% 18%, rgba(245, 158, 11, 0.16), transparent 46%), radial-gradient(circle at 85% 88%, rgba(79, 70, 229, 0.18), transparent 48%), #090d16'
                }}
              >
                {/* Brand Header Inside Stage */}
                <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center overflow-hidden shrink-0">
                      <img src="/lepan-logo.png" alt="لپان" className="w-7 h-7 object-contain" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-black text-amber-300 truncate">جشنواره مشتریان لپان بافت</div>
                      <div className="text-[10px] text-slate-300 truncate">{snapshot.campaign.title}</div>
                    </div>
                  </div>
                  <div className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[10px] font-bold text-slate-200 tabular-nums shrink-0">
                    {snapshot.stats.redeemedCount} کد واجد شرایط
                  </div>
                </div>

                {/* Active Prize Banner */}
                <div className="my-2 text-center">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-400/15 border border-amber-400/30 text-amber-200 text-xs font-bold">
                    <Award size={14} />
                    <span>
                      {featuredWinner
                        ? `جایزه: ${featuredWinner.prizeTitle}`
                        : activePrize
                        ? `قرعه‌کشی جایزه: ${activePrize.title}`
                        : 'قرعه‌کشی ویژه'}
                    </span>
                  </div>
                </div>

                {/* Centerpiece Rolling Drum / Winner Card / Ready State */}
                <div className="flex-1 flex flex-col items-center justify-center py-2">
                  {isRolling && rollingCandidate ? (
                    <div className="w-full max-w-md rounded-2xl border border-amber-400/50 bg-slate-900/90 p-5 sm:p-6 text-center space-y-3 shadow-inner">
                      <div className="text-[11px] font-bold text-amber-300 tracking-wide">در حال انتخاب تصادفی...</div>
                      <div className="text-xl sm:text-2xl font-black text-white truncate">{rollingCandidate.customerName}</div>
                      <div className="inline-block px-4 py-1.5 rounded-xl bg-white/5 border border-white/10 font-mono text-base sm:text-lg font-black text-amber-200 tabular-nums" dir="ltr">
                        {rollingCandidate.maskedPhone}
                      </div>
                      <div className="flex items-center justify-center gap-2 text-xs font-mono text-slate-300 tabular-nums">
                        <span>{rollingCandidate.ticketSerial}</span>
                        <span className="text-slate-600">|</span>
                        <span>{rollingCandidate.code}</span>
                      </div>
                    </div>
                  ) : featuredWinner ? (
                    <div className="w-full max-w-lg rounded-2xl border border-emerald-400/40 bg-gradient-to-b from-slate-900/95 to-slate-950/95 p-5 sm:p-6 text-center space-y-3.5 shadow-2xl">
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300">
                        <Trophy size={24} />
                      </div>
                      <div className="space-y-1">
                        <div className="text-[11px] font-bold text-emerald-300">برنده رسمی قرعه‌کشی</div>
                        <div className="text-2xl sm:text-3xl font-black text-white leading-tight">
                          {featuredWinner.customerName}
                        </div>
                      </div>
                      <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400/10 border border-amber-300/30">
                        <span className="text-xs text-slate-300">۴ رقم آخر موبایل:</span>
                        <span className="font-mono text-base sm:text-lg font-black text-amber-200 tabular-nums" dir="ltr">
                          {featuredWinner.maskedPhone}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                        <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                          <div className="text-[10px] text-slate-400 mb-0.5">کد شرکت در قرعه‌کشی</div>
                          <div className="font-mono font-black text-white tabular-nums" dir="ltr">
                            {featuredWinner.code}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/5 border border-white/10">
                          <div className="text-[10px] text-slate-400 mb-0.5">شماره شانس</div>
                          <div className="font-mono font-black text-amber-300 tabular-nums" dir="ltr">
                            {featuredWinner.ticketSerial}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center space-y-3">
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
                        <Sparkles size={24} />
                      </div>
                      <div className="text-base sm:text-lg font-black text-white">آماده اجرای قرعه‌کشی زنده</div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {eligiblePool.length > 0
                          ? `${eligiblePool.length} شرکت‌کننده احرازشده با تکمیل نظرسنجی در گردونه شانس حضور دارند.`
                          : 'پس از ثبت کد و تکمیل نظرسنجی توسط مشتریان در ربات، شرکت‌کنندگان در این گردونه قرار می‌گیرند.'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Stage Footer Branding */}
                <div className="border-t border-white/10 pt-3 flex items-center justify-between text-[10px] text-slate-400">
                  <span>ثبت با نظرسنجی تاییدشده</span>
                  <span className="tabular-nums">
                    {snapshot.campaign.drawDateShamsi ? `موعد قرعه‌کشی: ${snapshot.campaign.drawDateShamsi}` : 'لپان بافت'}
                  </span>
                </div>
              </div>

              {/* Action Bar Below Stage */}
              <div className="w-full max-w-[820px] mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={handleRunDraw}
                  disabled={isRolling || !activePrize || (activePrize.remainingCount ?? 1) <= 0 || eligiblePool.length === 0}
                  className="sm:col-span-1 py-3 px-4 min-h-[46px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition-all shadow-lg cursor-pointer"
                >
                  {isRolling ? <Loader2 size={17} className="animate-spin" /> : <Sparkles size={17} />}
                  <span>{isRolling ? 'در حال قرعه‌کشی...' : 'شروع قرعه‌کشی زنده'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportPng}
                  disabled={isExportingPng || isRolling}
                  className="py-3 px-4 min-h-[46px] rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {isExportingPng ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                  <span>دانلود پوستر PNG</span>
                </button>

                <button
                  type="button"
                  disabled={!featuredWinner || !featuredWinner.hasBotChat || notifyingId === featuredWinner?.id || isRolling}
                  onClick={() => featuredWinner && handleNotifyWinner(featuredWinner.id)}
                  className="py-3 px-4 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {notifyingId === featuredWinner?.id ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                  <span>
                    {featuredWinner?.notifiedAt
                      ? 'پیام تبریک مجدد در ربات'
                      : 'ارسال تبریک در ربات برنده'}
                  </span>
                </button>
              </div>
            </div>

            {/* Right Control Column: Prize Selection, Winners & Verified Pool */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-4">
              {/* Prize Selector */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                    <Award size={15} />
                    <span>انتخاب جایزه این نوبت قرعه‌کشی</span>
                  </h3>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {snapshot.stats.winnersCount} برنده تاکنون
                  </span>
                </div>
                <div className="space-y-2">
                  {(snapshot.campaign.prizes || []).map(p => {
                    const remaining = p.remainingCount ?? Math.max(0, (p.winnerCount || 1) - (p.drawnCount || 0));
                    const isSelected = activePrize?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={isRolling}
                        onClick={() => setSelectedPrizeId(p.id)}
                        className={`w-full text-right p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-amber-400/15 border-amber-400/50 text-white'
                            : 'bg-white/[0.02] border-white/10 text-slate-300 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-black truncate">{p.title}</div>
                          <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                            ظرفیت کل: {p.winnerCount} نفر
                          </div>
                        </div>
                        <span
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold tabular-nums shrink-0 ${
                            remaining > 0
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                              : 'bg-slate-700/60 text-slate-400'
                          }`}
                        >
                          {remaining > 0 ? `باقی‌مانده: ${remaining}` : 'تکمیل شده'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Drawn Winners List */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
                <h3 className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                  <Trophy size={15} />
                  <span>برندگان اعلام‌شده ({snapshot.maskedWinners.length})</span>
                </h3>
                {snapshot.maskedWinners.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 text-center">هنوز برنده‌ای انتخاب نشده است.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                    {snapshot.maskedWinners.map(w => (
                      <div
                        key={w.id}
                        onClick={() => setFeaturedWinner(w)}
                        className={`p-3 rounded-xl border cursor-pointer transition-all space-y-2 ${
                          featuredWinner?.id === w.id
                            ? 'bg-emerald-500/15 border-emerald-400/40'
                            : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-black text-white truncate">{w.customerName}</div>
                            <div className="text-[11px] text-amber-300 font-bold truncate">{w.prizeTitle}</div>
                          </div>
                          <span className="text-[10px] font-mono text-slate-300 bg-white/5 px-2 py-0.5 rounded tabular-nums" dir="ltr">
                            {w.maskedPhone}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <span className="font-mono tabular-nums" dir="ltr">
                            {w.ticketSerial} • {w.code}
                          </span>
                          {w.hasBotChat ? (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                handleNotifyWinner(w.id);
                              }}
                              disabled={notifyingId === w.id}
                              className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 ${
                                w.notifiedAt
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                                  : 'bg-indigo-500 text-white hover:bg-indigo-400'
                              }`}
                            >
                              {w.notifiedAt ? <CheckCircle2 size={11} /> : <Send size={11} />}
                              <span>{w.notifiedAt ? 'تبریک ارسال شد' : 'ارسال تبریک'}</span>
                            </button>
                          ) : (
                            <span className="text-slate-500">بدون چت ربات</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Verified Eligible Participants Pool */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black text-slate-200 flex items-center gap-1.5">
                    <Users size={15} />
                    <span>واجدین شرایط در گردونه ({eligiblePool.length})</span>
                  </h3>
                  <Ticket size={14} className="text-slate-400" />
                </div>
                {eligiblePool.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 text-center">کد تاییدشده‌ای در صف قرعه‌کشی باقی نمانده است.</p>
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                    {eligiblePool.slice(0, 60).map(p => (
                      <div
                        key={p.id}
                        className="px-3 py-2 rounded-xl bg-white/[0.02] border border-white/5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-200 truncate">{p.customerName}</div>
                          <div className="text-[10px] text-slate-400 font-mono tabular-nums" dir="ltr">
                            {p.ticketSerial} • {p.code}
                          </div>
                        </div>
                        <span className="font-mono text-[11px] text-amber-200 tabular-nums shrink-0" dir="ltr">
                          {p.maskedPhone}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
