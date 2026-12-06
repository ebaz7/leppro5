import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  Loader2,
  MessageSquare,
  Search,
  Send,
  ShieldCheck,
  Ticket,
  Trophy,
  X
} from 'lucide-react';

interface PublicBotLinks {
  tgHandle?: string;
  baleHandle?: string;
  telegramAddress?: string;
  baleAddress?: string;
  telegramUrl?: string;
  baleUrl?: string;
  webChoiceUrl?: string;
}

interface PublicCodeInfo {
  code?: string;
  exists?: boolean;
  status?: 'unused' | 'redeemed' | 'redeeming' | 'void' | 'unknown' | 'none';
  campaignTitle?: string;
  drawDateShamsi?: string;
  drawTime?: string;
  registrationDeadlineShamsi?: string;
  registrationDeadlineTime?: string;
  registrationDeadlineAt?: number | null;
  isExpired?: boolean;
  campaignStatus?: string;
  prizes?: Array<{ rank: number; title: string; winnerCount: number }>;
}

const normalizeCode = (raw: string): string => {
  return String(raw || '')
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
};

const extractInitialCode = (): string => {
  try {
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      const params = new URLSearchParams(hash.slice(qIdx));
      const c = params.get('code') || params.get('c') || '';
      if (c) return normalizeCode(c);
    }
    const searchParams = new URLSearchParams(window.location.search || '');
    const sc = searchParams.get('code') || searchParams.get('lottery') || '';
    if (sc) return normalizeCode(sc);
  } catch {}
  return '';
};

const toPersianDigits = (val: string | number): string => {
  const map = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  return String(val).replace(/\d/g, d => map[Number(d)] ?? d);
};

export const PublicLotteryChoicePage: React.FC = () => {
  const [codeInput, setCodeInput] = useState<string>(() => extractInitialCode());
  const [activeCode, setActiveCode] = useState<string>(() => extractInitialCode());
  const [loading, setLoading] = useState<boolean>(true);
  const [logoFailed, setLogoFailed] = useState<boolean>(false);
  const [companyName, setCompanyName] = useState<string>('شرکت تولیدی لپان بافت');
  const [botLinks, setBotLinks] = useState<PublicBotLinks>({
    tgHandle: 'LepanBaftBot',
    baleHandle: 'lepanbaft_bot',
    telegramAddress: '@LepanBaftBot',
    baleAddress: '@lepanbaft_bot',
    telegramUrl: 'https://t.me/LepanBaftBot',
    baleUrl: 'https://ble.ir/lepanbaft_bot'
  });
  const [codeInfo, setCodeInfo] = useState<PublicCodeInfo | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadLotteryData = async (codeToLookup: string) => {
    setLoading(true);
    try {
      const clean = normalizeCode(codeToLookup);
      const endpoint = clean
        ? `/api/public/lottery/${encodeURIComponent(clean)}`
        : '/api/public/lottery';
      const res = await fetch(endpoint);
      if (res.ok) {
        const data = await res.json();
        if (data?.companyName) setCompanyName(data.companyName);
        if (data?.botLinks) setBotLinks(data.botLinks);
        setCodeInfo(data?.codeInfo || null);
      }
    } catch {
      // Non-blocking fallback uses default bot links
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLotteryData(activeCode);
  }, [activeCode]);

  const effectiveCode = useMemo(() => normalizeCode(codeInput || activeCode), [codeInput, activeCode]);

  const resolvedTelegramUrl = useMemo(() => {
    const base = botLinks.tgHandle
      ? `https://t.me/${botLinks.tgHandle}`
      : (botLinks.telegramUrl || 'https://t.me/LepanBaftBot').split('?')[0];
    const clean = effectiveCode.replace(/[^A-Z0-9_-]/g, '');
    return clean ? `${base}?start=${encodeURIComponent(`lot_${clean}`)}` : `${base}?start=loyalty`;
  }, [botLinks, effectiveCode]);

  const resolvedBaleUrl = useMemo(() => {
    const base = botLinks.baleHandle
      ? `https://ble.ir/${botLinks.baleHandle}`
      : (botLinks.baleUrl || 'https://ble.ir/lepanbaft_bot').split('?')[0];
    const clean = effectiveCode.replace(/[^A-Z0-9_-]/g, '');
    return clean ? `${base}?start=${encodeURIComponent(`lot_${clean}`)}` : `${base}?start=loyalty`;
  }, [botLinks, effectiveCode]);

  const deadlineText = useMemo(() => {
    const parts = [codeInfo?.registrationDeadlineShamsi, codeInfo?.registrationDeadlineTime].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ساعت ') : '';
  }, [codeInfo]);

  const drawText = useMemo(() => {
    const parts = [codeInfo?.drawDateShamsi, codeInfo?.drawTime].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ساعت ') : '';
  }, [codeInfo]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {}
  };

  const handleCheckCode = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveCode(normalizeCode(codeInput));
  };

  const handleClearCode = () => {
    setCodeInput('');
    setActiveCode('');
  };

  return (
    <div
      className="public-lottery-page w-full min-h-full bg-[#060b16] text-slate-100 font-sans flex flex-col"
      dir="rtl"
    >
      {/* Top Brand Bar — isolated from global <header> theme rules */}
      <div
        role="banner"
        className="w-full border-b border-slate-800/80 bg-[#080f1e]/95 sticky top-0 z-30"
      >
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0e172a] border border-amber-500/30 flex items-center justify-center shrink-0 overflow-hidden">
              {!logoFailed ? (
                <img
                  src="/lepan-logo.png"
                  alt={companyName}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-8 h-8 object-contain"
                />
              ) : (
                <Trophy className="w-5 h-5 text-amber-400" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-black text-white truncate">
                {companyName}
              </div>
              <div className="text-[11px] sm:text-xs text-slate-400 truncate">
                ثبت کد قرعه‌کشی مشتریان · بله و تلگرام
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {codeInfo?.isExpired ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-300 whitespace-nowrap">
                <Clock className="w-4 h-4 text-rose-400 shrink-0" />
                <span>مهلت ثبت به پایان رسیده</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300 whitespace-nowrap">
                <Gift className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="hidden sm:inline">جشنواره فعال مشتریان</span>
                <span className="sm:hidden">جشنواره فعال</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div
        role="main"
        className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 pb-16 sm:pb-24 space-y-6"
      >
        {/* Hero + Code Verification + Schedule Grid */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Code Lookup & Status Card */}
          <div className="lg:col-span-7 rounded-2xl bg-[#0d1526] border border-slate-800/90 p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-xl shadow-black/25">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-400">
                <Ticket className="w-4 h-4 shrink-0" />
                <span>استعلام و آماده‌سازی کد قرعه‌کشی</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-black text-white leading-snug">
                {codeInfo?.campaignTitle || 'شرکت در جشنواره قرعه‌کشی مشتریان'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                کد قرعه‌کشی روی کارتن یا فاکتور خود را بررسی کنید و سپس پیام‌رسان بله یا تلگرام را برای دریافت شماره شانس انتخاب نمایید.
              </p>
            </div>

            <div className="space-y-3">
              <form onSubmit={handleCheckCode} className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={codeInput}
                    onChange={e => setCodeInput(e.target.value.toUpperCase())}
                    placeholder="کد قرعه‌کشی (مثال: LPN-7K9M2X)"
                    aria-label="کد قرعه‌کشی"
                    className="lottery-code-input w-full min-h-[48px] pl-10 pr-4 py-2.5 font-mono text-sm sm:text-base font-black tracking-wider text-center tabular-nums"
                    dir="ltr"
                  />
                  {codeInput && (
                    <button
                      type="button"
                      onClick={handleClearCode}
                      title="پاک کردن کد"
                      aria-label="پاک کردن کد"
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 sm:flex-none min-h-[48px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Search className="w-4 h-4 shrink-0" />
                    )}
                    <span>بررسی کد</span>
                  </button>

                  {effectiveCode && (
                    <button
                      type="button"
                      onClick={() => handleCopy('code', effectiveCode)}
                      className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#131e36] hover:bg-[#1a2947] border border-slate-700/80 text-slate-200 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'code' ? (
                        <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Copy className="w-4 h-4 shrink-0" />
                      )}
                      <span>{copiedKey === 'code' ? 'کپی شد' : 'کپی کد'}</span>
                    </button>
                  )}
                </div>
              </form>

              {/* Status Feedback Strip */}
              {!loading && (codeInfo?.isExpired || (activeCode && codeInfo)) && (
                <div>
                  {codeInfo?.isExpired ? (
                    <div className="rounded-xl bg-rose-950/50 border border-rose-500/35 px-3.5 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-rose-200">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span className="font-semibold">
                        مهلت ثبت کد برای این جشنواره به پایان رسیده است و امکان ثبت کد جدید وجود ندارد.
                      </span>
                    </div>
                  ) : activeCode && codeInfo?.status === 'unused' ? (
                    <div className="rounded-xl bg-emerald-950/45 border border-emerald-500/35 px-3.5 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-emerald-200">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="font-semibold">
                        کد <span className="font-mono font-black text-white mx-1" dir="ltr">{activeCode}</span> معتبر و آماده ثبت است؛ پیام‌رسان دلخواه خود را در پایین انتخاب کنید.
                      </span>
                    </div>
                  ) : activeCode && codeInfo?.status === 'redeemed' ? (
                    <div className="rounded-xl bg-amber-950/45 border border-amber-500/35 px-3.5 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-amber-200">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="font-semibold">
                        کد <span className="font-mono font-black text-white mx-1" dir="ltr">{activeCode}</span> قبلاً در جشنواره ثبت شده است.
                      </span>
                    </div>
                  ) : activeCode && codeInfo?.status === 'void' ? (
                    <div className="rounded-xl bg-rose-950/45 border border-rose-500/35 px-3.5 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-rose-200">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span className="font-semibold">
                        کد <span className="font-mono font-black text-white mx-1" dir="ltr">{activeCode}</span> باطل شده و قابل ثبت نیست.
                      </span>
                    </div>
                  ) : activeCode && codeInfo?.exists === false ? (
                    <div className="rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-slate-300">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="font-semibold">
                        کد وارد شده در جشنواره یافت نشد؛ لطفاً حروف و اعداد روی برچسب را بررسی کنید.
                      </span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {/* Schedule & Festival Timing Panel */}
          <div className="lg:col-span-5 rounded-2xl bg-[#0d1526] border border-slate-800/90 p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-xl shadow-black/25">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>زمان‌بندی و مهلت جشنواره</span>
                </h2>
                <span className="text-xs font-bold text-slate-400">ساعت رسمی تهران</span>
              </div>

              <div className="divide-y divide-slate-800/80 border-y border-slate-800/80">
                <div className="py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Clock
                      className={`w-4 h-4 shrink-0 ${
                        codeInfo?.isExpired ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    />
                    <span className="text-xs sm:text-sm text-slate-300 font-semibold">مهلت ثبت کد</span>
                  </div>
                  <div
                    className={`font-mono tabular-nums text-xs sm:text-sm font-black text-left ${
                      codeInfo?.isExpired ? 'text-rose-300' : 'text-emerald-300'
                    }`}
                    dir="ltr"
                  >
                    {deadlineText || 'تا زمان برگزاری قرعه‌کشی'}
                  </div>
                </div>

                <div className="py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Trophy className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="text-xs sm:text-sm text-slate-300 font-semibold">زمان قرعه‌کشی</span>
                  </div>
                  <div
                    className="font-mono tabular-nums text-xs sm:text-sm font-black text-amber-300 text-left"
                    dir="ltr"
                  >
                    {drawText || 'اعلام در کانال رسمی'}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2.5 text-xs text-slate-400 leading-relaxed pt-1">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>
                هر دو پیام‌رسان <strong className="text-slate-200 font-bold">بله</strong> و{' '}
                <strong className="text-slate-200 font-bold">تلگرام</strong> مستقیماً به سامانه رسمی کارخانه متصل هستند و شماره شانس شما بلافاصله ثبت می‌شود.
              </span>
            </div>
          </div>
        </section>

        {/* Dual Messenger Choice Cards — Bale & Telegram Equal Priority */}
        <section className="rounded-2xl bg-[#0d1526] border border-slate-800/90 p-5 sm:p-6 space-y-5 shadow-xl shadow-black/25">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div className="space-y-1">
              <h2 className="text-base sm:text-lg font-black text-white">
                انتخاب پیام‌رسان برای ثبت نهایی کد
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                روی دکمه پیام‌رسان دلخواه خود بزنید تا کد قرعه‌کشی به‌صورت خودکار برای ربات ارسال شود.
              </p>
            </div>
            {effectiveCode && (
              <div className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                کد آماده ارسال:{' '}
                <span className="font-mono font-black text-amber-300 tabular-nums" dir="ltr">
                  {effectiveCode}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
            {/* Bale Messenger Card */}
            <div className="rounded-2xl border border-emerald-500/35 bg-[#091b1a] p-4 sm:p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                      <MessageSquare className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-black text-white truncate">
                        پیام‌رسان بله (Bale)
                      </h3>
                      <div className="text-xs text-emerald-300/90 font-medium truncate">
                        سریع و داخلی · بدون نیاز به فیلترشکن
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-xs font-mono text-emerald-300 shrink-0 hidden sm:inline"
                    dir="ltr"
                  >
                    {botLinks.baleAddress || '@lepanbaft_bot'}
                  </span>
                </div>

                <div
                  className="text-xs font-mono text-slate-300 bg-[#050d12] border border-emerald-900/60 rounded-xl px-3 py-2.5 truncate select-all"
                  dir="ltr"
                  title={resolvedBaleUrl}
                >
                  {resolvedBaleUrl}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <a
                  href={resolvedBaleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                >
                  <Bot className="w-4 h-4 shrink-0" />
                  <span>ورود به ربات بله</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-85" />
                </a>

                <button
                  type="button"
                  onClick={() => handleCopy('bale', resolvedBaleUrl)}
                  title="کپی لینک ربات بله"
                  className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#0e1928] hover:bg-[#16253a] border border-slate-700/80 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'bale' ? (
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" />
                  )}
                  <span>{copiedKey === 'bale' ? 'کپی شد' : 'کپی لینک'}</span>
                </button>
              </div>
            </div>

            {/* Telegram Card */}
            <div className="rounded-2xl border border-sky-500/35 bg-[#091627] p-4 sm:p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
                      <Send className="w-5 h-5 text-sky-400" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-black text-white truncate">
                        پیام‌رسان تلگرام (Telegram)
                      </h3>
                      <div className="text-xs text-sky-300/90 font-medium truncate">
                        ارسال مستقیم کد · ثبت فوری شماره شانس
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-xs font-mono text-sky-300 shrink-0 hidden sm:inline"
                    dir="ltr"
                  >
                    {botLinks.telegramAddress || '@LepanBaftBot'}
                  </span>
                </div>

                <div
                  className="text-xs font-mono text-slate-300 bg-[#050b16] border border-sky-900/60 rounded-xl px-3 py-2.5 truncate select-all"
                  dir="ltr"
                  title={resolvedTelegramUrl}
                >
                  {resolvedTelegramUrl}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <a
                  href={resolvedTelegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.99] text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>ورود به ربات تلگرام</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-85" />
                </a>

                <button
                  type="button"
                  onClick={() => handleCopy('tg', resolvedTelegramUrl)}
                  title="کپی لینک ربات تلگرام"
                  className="min-h-[48px] px-4 py-2.5 rounded-xl bg-[#0e1928] hover:bg-[#16253a] border border-slate-700/80 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'tg' ? (
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" />
                  )}
                  <span>{copiedKey === 'tg' ? 'کپی شد' : 'کپی لینک'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* 3-Step Registration Guide (Clean HTML typography, zero markdown artifacts) */}
          <div className="pt-2 border-t border-slate-800/80">
            <h3 className="text-xs sm:text-sm font-black text-amber-300 mb-3">
              مراحل ثبت کد و دریافت شماره شانس
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#080f1d] border border-slate-800/80 p-3.5 space-y-1.5">
                <div className="text-xs font-black text-white">
                  <span className="text-amber-400 font-mono tabular-nums ml-1.5">۰۱.</span>
                  انتخاب و ورود به ربات
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  روی دکمه <strong className="text-emerald-300 font-bold">ورود به ربات بله</strong> یا{' '}
                  <strong className="text-sky-300 font-bold">ورود به ربات تلگرام</strong> بزنید و در صفحه ربات گزینه Start / شروع را لمس کنید.
                </p>
              </div>

              <div className="rounded-xl bg-[#080f1d] border border-slate-800/80 p-3.5 space-y-1.5">
                <div className="text-xs font-black text-white">
                  <span className="text-amber-400 font-mono tabular-nums ml-1.5">۰۲.</span>
                  تایید خودکار کد
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  کد به‌صورت خودکار خوانده می‌شود. در صورت باز نشدن مستقیم، دکمه «ثبت کد قرعه‌کشی» را در منوی ربات بزنید و کد را ارسال کنید.
                </p>
              </div>

              <div className="rounded-xl bg-[#080f1d] border border-slate-800/80 p-3.5 space-y-1.5">
                <div className="text-xs font-black text-white">
                  <span className="text-amber-400 font-mono tabular-nums ml-1.5">۰۳.</span>
                  صدور شماره شانس
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  پس از پاسخ به چند سوال کوتاه نظرسنجی کیفیت محصول، شماره شانس اختصاصی شما در ربات صادر و ذخیره می‌شود.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Prizes Section */}
        {Array.isArray(codeInfo?.prizes) && codeInfo.prizes.length > 0 && (
          <section className="rounded-2xl bg-[#0d1526] border border-slate-800/90 p-5 sm:p-6 space-y-4 shadow-xl shadow-black/25">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                <Award className="w-5 h-5 text-amber-400 shrink-0" />
                <span>جوایز این جشنواره</span>
              </h2>
              <span className="text-xs text-slate-400 tabular-nums">
                {toPersianDigits(codeInfo.prizes.length)} رده جایزه
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {codeInfo.prizes.map((p, idx) => (
                <div
                  key={idx}
                  className="rounded-xl bg-[#080f1d] border border-slate-800/90 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-amber-400 tabular-nums">
                      رتبه {toPersianDigits(p.rank)}
                    </div>
                    <div className="text-xs sm:text-sm font-bold text-slate-100 mt-0.5 leading-snug">
                      {p.title}
                    </div>
                  </div>
                  <span className="text-xs font-bold text-amber-300 tabular-nums whitespace-nowrap shrink-0">
                    {toPersianDigits(p.winnerCount)} برنده
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Quiet Brand Footer */}
        <footer className="pt-2 pb-4 text-center text-xs text-slate-500">
          {companyName} · سامانه رسمی قرعه‌کشی و باشگاه مشتریان
        </footer>
      </div>
    </div>
  );
};

export default PublicLotteryChoicePage;
