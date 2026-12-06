import React, { useState, useEffect } from 'react';
import {
  Truck,
  User,
  Calendar,
  MapPin,
  Package,
  Star,
  MessageSquare,
  Send,
  CheckCircle2,
  Bot,
  Building2,
  ShieldCheck,
  Award,
  Sparkles,
  ExternalLink,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Gift,
  FileText,
  TrendingUp,
  AlertTriangle
} from 'lucide-react';

interface ExitPermitItem {
  goodsName: string;
  cartonCount?: number;
  weight?: number;
  deliveredCartonCount?: number;
  deliveredWeight?: number;
}

interface SurveyTaxonomy {
  discoveryChannels: string[];
  buyingDrivers: string[];
  priceSensitivities: string[];
  repurchaseIntents: string[];
  monthlyVolumeBrackets: Array<{ label: string; midpointTons: number }>;
  interestedProducts: string[];
}

interface PublicPermitData {
  permitNumber: string;
  company: string;
  date: string;
  exitTime?: string;
  recipientName: string;
  driverName?: string;
  driverPhone?: string;
  plateNumber?: string;
  destinationAddress?: string;
  description?: string;
  items: ExitPermitItem[];
  totalWeight: number;
  totalCartons: number;
  alreadyCompleted?: boolean;
  skipDiscoveryQuestions?: boolean;
  recentDiscoveryChannel?: string;
  recentBuyingDriver?: string;
  loyaltyPreviewPoints?: number;
  taxonomy?: SurveyTaxonomy;
  botLinks?: {
    telegramUrl?: string;
    baleUrl?: string;
    telegramLoyaltyUrl?: string;
    baleLoyaltyUrl?: string;
    whatsappUrl?: string;
  };
}

const DEFAULT_TAXONOMY: SurveyTaxonomy = {
  discoveryChannels: [
    'معرفی همکار / مشتری فعلی',
    'تماس تیم فروش کارخانه',
    'اینستاگرام / شبکه‌های اجتماعی',
    'جستجوی گوگل / وب‌سایت',
    'نمایشگاه تخصصی نساجی',
    'سابقه همکاری قدیمی'
  ],
  buyingDrivers: [
    'کیفیت و یکنواختی نخ',
    'قیمت رقابتی و صرفه اقتصادی',
    'تحویل به‌موقع و موجودی دائم',
    'شرایط پرداخت و اعتباری',
    'پاسخگویی و پیگیری تیم فروش'
  ],
  priceSensitivities: [
    'کیفیت‌محور (اولویت ثبات کیفیت)',
    'متعادل (تناسب قیمت و کیفیت)',
    'بسیار حساس به قیمت (مقایسه با رقبا)'
  ],
  repurchaseIntents: [
    'قطعاً خرید می‌کنم (۹۰٪+)',
    'به احتمال زیاد خرید دارم',
    'در حال مقایسه و بررسی بازار',
    'فعلاً خرید مجدد ندارم'
  ],
  monthlyVolumeBrackets: [
    { label: 'زیر ۱ تن در ماه', midpointTons: 0.6 },
    { label: '۱ تا ۵ تن در ماه', midpointTons: 3 },
    { label: '۵ تا ۲۰ تن در ماه', midpointTons: 12 },
    { label: 'بالای ۲۰ تن در ماه', midpointTons: 28 }
  ],
  interestedProducts: [
    'نخ پلی‌استر DTY / POY',
    'نخ ملانژ و رنگی تخصصی',
    'نخ پنبه / ویسکوز',
    'نخ استرچ و تکسچره',
    'بسته‌بندی و رنگرزی سفارشی'
  ]
};

export const PublicCustomerSurveyPage: React.FC = () => {
  const [permitId, setPermitId] = useState<string>('');
  const [inviteToken, setInviteToken] = useState<string>('');
  const [permitData, setPermitData] = useState<PublicPermitData | null>(null);
  const [fallbackBotLinks, setFallbackBotLinks] = useState<PublicPermitData['botLinks']>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: CSAT (1-5) + NPS (0-10) + CES (1-5)
  const [qualityRating, setQualityRating] = useState<number>(5);
  const [deliveryRating, setDeliveryRating] = useState<number>(5);
  const [courtesyRating, setCourtesyRating] = useState<number>(5);
  const [supportRating, setSupportRating] = useState<number>(5);
  const [overallRating, setOverallRating] = useState<number>(5);
  const [npsScore, setNpsScore] = useState<number>(9);
  const [cesScore, setCesScore] = useState<number>(5);

  // Step 2: Digital Marketing Intelligence & Demand Forecast
  const [showDiscoveryOverride, setShowDiscoveryOverride] = useState<boolean>(false);
  const [discoveryChannel, setDiscoveryChannel] = useState<string>('');
  const [topBuyingDriver, setTopBuyingDriver] = useState<string>('');
  const [priceSensitivity, setPriceSensitivity] = useState<string>('');
  const [monthlyVolumeBracket, setMonthlyVolumeBracket] = useState<string>('');
  const [repurchaseIntent, setRepurchaseIntent] = useState<string>('');
  const [interestedProducts, setInterestedProducts] = useState<string[]>([]);

  // Step 3: Identity & Open Feedback
  const [competitorBenchmark, setCompetitorBenchmark] = useState<string>('');
  const [comment, setComment] = useState<string>('');
  const [customerNameInput, setCustomerNameInput] = useState<string>('');
  const [customerPhoneInput, setCustomerPhoneInput] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string>('');
  const [submissionResult, setSubmissionResult] = useState<{
    loyalty?: {
      awarded?: number;
      totalPoints?: number;
      tier?: string;
      nextTier?: string | null;
      pointsToNext?: number;
      perks?: string;
    };
    autoTicketId?: string | null;
    botDeepLinks?: {
      telegramUrl?: string;
      baleUrl?: string;
      telegramLoyaltyUrl?: string;
      baleLoyaltyUrl?: string;
    };
  } | null>(null);

  useEffect(() => {
    try {
      const searchStr = window.location.search || '';
      const hashStr = window.location.hash || '';
      const hashQueryIdx = hashStr.indexOf('?');
      const hashQuery = hashQueryIdx >= 0 ? hashStr.substring(hashQueryIdx + 1) : '';
      const params = new URLSearchParams(searchStr || hashQuery);

      let id = params.get('id') || params.get('permit') || params.get('survey') || '';
      let token = params.get('t') || params.get('token') || '';

      const combined = searchStr + '&' + hashStr.replace(/^#/, '');
      if (!id) {
        const match = combined.match(/(?:id|permit|survey)=([a-z0-9_-]+)/i);
        if (match?.[1]) id = match[1];
      }
      if (!token) {
        const tMatch = combined.match(/(?:t|token)=([a-z0-9_-]+)/i);
        if (tMatch?.[1]) token = tMatch[1];
      }

      setPermitId(id);
      setInviteToken(token);
      if (id) {
        void fetchPermitData(id, token);
      } else {
        setIsLoading(false);
      }
    } catch {
      setIsLoading(false);
    }
  }, []);

  const fetchPermitData = async (id: string, token: string) => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const q = token ? `?t=${encodeURIComponent(token)}` : '';
      const res = await fetch(`/api/public/survey/${encodeURIComponent(id)}${q}`);
      const data = await res.json();
      if (!res.ok) {
        if (data?.botLinks) setFallbackBotLinks(data.botLinks);
        throw new Error(data?.error || 'اطلاعات محموله یافت نشد');
      }
      if (data?.success && data.data) {
        setPermitData(data.data);
        if (data.data.recipientName) setCustomerNameInput(data.data.recipientName);
        if (data.data.recentDiscoveryChannel) setDiscoveryChannel(data.data.recentDiscoveryChannel);
        if (data.data.recentBuyingDriver) setTopBuyingDriver(data.data.recentBuyingDriver);
      } else {
        setErrorMsg(data?.error || 'اطلاعات محموله یافت نشد');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'خطا در دریافت اطلاعات محموله');
    } finally {
      setIsLoading(false);
    }
  };

  const toggleProductInterest = (prod: string) => {
    setInterestedProducts(prev =>
      prev.includes(prod) ? prev.filter(p => p !== prod) : [...prev, prod]
    );
  };

  const handleSubmitSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError('');

    try {
      const payload = {
        permitNumber: permitData?.permitNumber || permitId || 'نامشخص',
        inviteToken,
        customerName: customerNameInput.trim() || permitData?.recipientName || 'مشتری محترم',
        customerPhone: customerPhoneInput.trim(),
        qualityRating,
        deliveryRating,
        courtesyRating,
        supportRating,
        overallRating,
        npsScore,
        cesScore,
        discoveryChannel,
        topBuyingDriver,
        competitorBenchmark: competitorBenchmark.trim(),
        priceSensitivity,
        monthlyVolumeBracket,
        repurchaseIntent,
        interestedProducts,
        comment: comment.trim(),
        source: 'web_portal',
        platform: 'web'
      };

      const res = await fetch('/api/public/survey/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (res.ok && data?.success) {
        setSubmissionResult({
          loyalty: data.loyalty,
          autoTicketId: data.autoTicketId,
          botDeepLinks: data.botDeepLinks
        });
      } else {
        setSubmitError(data?.error || 'خطا در ثبت نظرسنجی');
      }
    } catch (err: any) {
      setSubmitError('خطا در ارتباط با سرور: ' + (err?.message || 'لطفاً دوباره تلاش کنید.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const taxonomy = permitData?.taxonomy || DEFAULT_TAXONOMY;
  const telegramUrl =
    submissionResult?.botDeepLinks?.telegramUrl ||
    permitData?.botLinks?.telegramUrl ||
    fallbackBotLinks?.telegramUrl ||
    'https://t.me/LepanBaftBot';
  const baleUrl =
    submissionResult?.botDeepLinks?.baleUrl ||
    permitData?.botLinks?.baleUrl ||
    fallbackBotLinks?.baleUrl ||
    'https://ble.ir/lepanbaft_bot';
  const telegramLoyaltyUrl =
    submissionResult?.botDeepLinks?.telegramLoyaltyUrl ||
    permitData?.botLinks?.telegramLoyaltyUrl ||
    telegramUrl;
  const baleLoyaltyUrl =
    submissionResult?.botDeepLinks?.baleLoyaltyUrl ||
    permitData?.botLinks?.baleLoyaltyUrl ||
    baleUrl;

  const renderCsatRow = (label: string, value: number, onChange: (v: number) => void) => {
    const labels: Record<number, string> = {
      5: 'عالی',
      4: 'خوب',
      3: 'متوسط',
      2: 'ضعیف',
      1: 'بسیار ضعیف'
    };
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-bold text-slate-100">{label}</span>
          <span className="text-xs font-mono font-bold text-amber-400 tabular-nums">
            {value}/5 — {labels[value]}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1.5" dir="ltr">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              onClick={() => onChange(star)}
              className={`min-h-[44px] rounded-lg border flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                star <= value
                  ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                  : 'bg-slate-950 border-slate-800 text-slate-500 hover:border-slate-700 hover:text-slate-300'
              }`}
            >
              <Star className={`w-4 h-4 ${star <= value ? 'fill-slate-950' : ''}`} />
              <span className="text-xs font-mono tabular-nums">{star}</span>
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderChoiceGroup = (
    title: string,
    subtitle: string,
    options: string[],
    selected: string,
    onSelect: (val: string) => void
  ) => (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
      <div>
        <div className="text-xs sm:text-sm font-bold text-white">{title}</div>
        {subtitle && <div className="text-[11px] text-slate-400 mt-0.5">{subtitle}</div>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {options.map(opt => {
          const active = selected === opt;
          return (
            <button
              key={opt}
              type="button"
              onClick={() => onSelect(active ? '' : opt)}
              className={`min-h-[44px] px-3 py-2.5 rounded-lg border text-right text-xs font-bold transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                active
                  ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <span>{opt}</span>
              {active && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
            </button>
          );
        })}
      </div>
    </div>
  );

  const npsSegmentInfo =
    npsScore >= 9
      ? { label: 'مروج و وفادار', cls: 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10' }
      : npsScore >= 7
      ? { label: 'خنثی / در حال ارزیابی', cls: 'text-amber-400 border-amber-500/40 bg-amber-500/10' }
      : { label: 'ناراضی (نیازمند پیگیری فوری)', cls: 'text-rose-400 border-rose-500/40 bg-rose-500/10' };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans pb-16" dir="rtl">
      {/* Top Bar */}
      <header className="border-b border-slate-800 bg-slate-950/95 sticky top-0 z-40">
        <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-black text-white">شرکت لپان بافت</h1>
              <p className="text-[11px] text-slate-400 font-medium">
                باشگاه مشتریان، تاییدیه خروج بار و ارزیابی استاندارد کیفیت
              </p>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 text-xs font-bold text-amber-300 border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 rounded-lg tabular-nums">
            <Gift className="w-4 h-4" />
            <span>+{permitData?.loyaltyPreviewPoints || 50} امتیاز باشگاه مشتریان</span>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 pt-5 sm:pt-7 space-y-5">
        {/* Bot-First Value Banner */}
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center shrink-0">
                <Bot className="w-5 h-5 text-sky-400" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-black text-white">
                  تکمیل در بات هوشمند + دریافت فایل PDF فاکتور و مانده حساب
                </h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  با ورود مستقیم به بات تلگرام یا بله، علاوه بر ثبت نظرسنجی در ۶۰ ثانیه و دریافت{' '}
                  <span className="text-amber-400 font-bold tabular-nums">+۵۰ امتیاز باشگاه</span>، به تمام فاکتورهای رسمی PDF، مانده حساب لحظه‌ای و پیگیری ارسال‌ها دسترسی خواهید داشت.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs sm:text-sm flex items-center justify-between transition-colors"
            >
              <span className="flex items-center gap-2">
                <Bot className="w-4 h-4" />
                <span>ورود به بات تلگرام و دریافت امتیاز + فاکتور</span>
              </span>
              <ExternalLink className="w-4 h-4 shrink-0" />
            </a>
            <a
              href={baleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[46px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm flex items-center justify-between transition-colors"
            >
              <span className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4" />
                <span>ورود به بات بله و دریافت امتیاز + فاکتور</span>
              </span>
              <ExternalLink className="w-4 h-4 shrink-0" />
            </a>
          </div>
        </section>

        {/* Loading State */}
        {isLoading && (
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
            <Loader2 className="w-8 h-8 text-amber-400 animate-spin mx-auto" />
            <p className="text-xs sm:text-sm font-bold text-slate-300">
              در حال دریافت مشخصات حواله خروج...
            </p>
          </div>
        )}

        {/* Error notice (non-blocking — customer can still submit general survey) */}
        {!isLoading && errorMsg && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex items-center gap-3 text-xs sm:text-sm text-amber-200">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            <span>{errorMsg} — می‌توانید فرم ارزیابی را با وارد کردن نام و موبایل خود تکمیل نمایید.</span>
          </div>
        )}

        {/* Permit Summary Card */}
        {!isLoading && permitData && (
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <Truck className="w-5 h-5 text-amber-400" />
                <div>
                  <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                    <span>حواله خروج #{permitData.permitNumber}</span>
                    {permitData.alreadyCompleted && (
                      <span className="text-[11px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-md font-bold">
                        قبلاً ثبت شده
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-slate-400">{permitData.company || 'شرکت لپان بافت'}</p>
                </div>
              </div>
              <div className="text-xs font-mono text-slate-300 tabular-nums">
                {permitData.date} {permitData.exitTime ? `| ${permitData.exitTime}` : ''}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">مشتری</div>
                <div className="font-bold text-white mt-0.5 truncate">{permitData.recipientName || '-'}</div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">تعداد بسته</div>
                <div className="font-bold text-amber-300 font-mono tabular-nums mt-0.5">
                  {(permitData.totalCartons || 0).toLocaleString('fa-IR')} کارتن
                </div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">وزن خالص</div>
                <div className="font-bold text-emerald-400 font-mono tabular-nums mt-0.5">
                  {(permitData.totalWeight || 0).toLocaleString('fa-IR')} کیلوگرم
                </div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="text-slate-400 text-[11px]">مقصد / راننده</div>
                <div className="font-bold text-white mt-0.5 truncate">
                  {permitData.driverName || permitData.destinationAddress || '-'}
                </div>
              </div>
            </div>

            {permitData.items && permitData.items.length > 0 && (
              <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
                <div className="px-3.5 py-2 border-b border-slate-800 text-xs font-bold text-slate-300 flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-amber-400" />
                  <span>اقلام بارگیری شده</span>
                </div>
                <div className="divide-y divide-slate-800/70">
                  {permitData.items.map((it, idx) => {
                    const c = it.deliveredCartonCount ?? it.cartonCount ?? 0;
                    const w = it.deliveredWeight ?? it.weight ?? 0;
                    return (
                      <div key={idx} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-white">{it.goodsName}</span>
                        <span className="font-mono text-slate-300 tabular-nums shrink-0">
                          {c.toLocaleString('fa-IR')} کارتن | {w.toLocaleString('fa-IR')} کیلوگرم
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Survey Form / Completion Result */}
        <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-6 space-y-5">
          {submissionResult ? (
            <div className="space-y-5 text-center py-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-black text-white">
                  نظرسنجی شما ثبت شد — سپاس از همراهی شما
                </h3>
                <p className="text-xs sm:text-sm text-slate-300">
                  بازخورد شما به‌صورت مستقیم در بهبود کیفیت تولید، تحویل و خدمات مشتریان اثرگذار است.
                </p>
              </div>

              {/* Loyalty Summary */}
              {submissionResult.loyalty && (
                <div className="bg-slate-950 border border-amber-500/30 rounded-2xl p-4 sm:p-5 max-w-lg mx-auto text-right space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                      <Award className="w-4 h-4" />
                      وضعیت باشگاه مشتریان شما
                    </span>
                    <span className="text-xs font-black bg-amber-500/20 text-amber-300 px-2.5 py-1 rounded-md">
                      سطح {submissionResult.loyalty.tier || 'برنزی'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                      <div className="text-slate-400">امتیاز این نظرسنجی</div>
                      <div className="text-base font-black text-emerald-400 font-mono tabular-nums mt-0.5">
                        +{(submissionResult.loyalty.awarded || 0).toLocaleString('fa-IR')}
                      </div>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3">
                      <div className="text-slate-400">مجموع امتیاز فعلی</div>
                      <div className="text-base font-black text-amber-300 font-mono tabular-nums mt-0.5">
                        {(submissionResult.loyalty.totalPoints || 0).toLocaleString('fa-IR')}
                      </div>
                    </div>
                  </div>
                  {submissionResult.loyalty.nextTier && (
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      فقط{' '}
                      <strong className="text-white">
                        {(submissionResult.loyalty.pointsToNext || 0).toLocaleString('fa-IR')}
                      </strong>{' '}
                      امتیاز تا ارتقا به سطح <strong className="text-amber-300">{submissionResult.loyalty.nextTier}</strong>
                    </div>
                  )}
                </div>
              )}

              {/* Auto-Recovery Ticket Reassurance */}
              {submissionResult.autoTicketId && (
                <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 max-w-lg mx-auto text-right text-xs text-rose-200 leading-relaxed">
                  <strong>پیگیری فوری مدیریت:</strong> به‌دلیل امتیاز پایین ثبت‌شده، تیکت پیگیری فوری{' '}
                  <span className="font-mono font-black text-white">#{submissionResult.autoTicketId}</span> به‌صورت خودکار برای مدیر فروش ایجاد شد و تیم ما در اولین فرصت با شما تماس می‌گیرد.
                </div>
              )}

              {/* Direct Bot Entrance after submission */}
              <div className="max-w-lg mx-auto space-y-2.5 pt-2">
                <div className="text-xs font-bold text-slate-300">
                  برای مشاهده کارت باشگاه مشتریان، فایل PDF فاکتورها و مانده حساب وارد بات شوید:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <a
                    href={telegramLoyaltyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <FileText className="w-4 h-4" />
                    <span>دریافت فاکتورها در تلگرام</span>
                  </a>
                  <a
                    href={baleLoyaltyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <FileText className="w-4 h-4" />
                    <span>دریافت فاکتورها در بله</span>
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmitSurvey} className="space-y-5">
              {/* Stepper Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
                <div>
                  <h2 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <span>نظرسنجی استاندارد تجربه مشتری و نیاز بازار</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    مرحله {step} از ۳ — حدود ۶۰ ثانیه زمان می‌برد
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-1.5 sm:w-64">
                  {[
                    { id: 1, label: '۱. کیفیت و NPS' },
                    { id: 2, label: '۲. نیاز و بازار' },
                    { id: 3, label: '۳. ثبت امتیاز' }
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setStep(s.id as 1 | 2 | 3)}
                      className={`min-h-[38px] px-2 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        step === s.id
                          ? 'bg-amber-500 border-amber-400 text-slate-950'
                          : step > s.id
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* STEP 1: CSAT + NPS + CES */}
              {step === 1 && (
                <div className="space-y-4">
                  {renderCsatRow('کیفیت محصول و بسته‌بندی محموله', qualityRating, setQualityRating)}
                  {renderCsatRow('زمان‌بندی بارگیری و تحویل به‌موقع', deliveryRating, setDeliveryRating)}
                  {renderCsatRow('برخورد و نظم راننده / کادر تحویل', courtesyRating, setCourtesyRating)}
                  {renderCsatRow('پاسخگویی و پیگیری واحد فروش و پشتیبانی', supportRating, setSupportRating)}
                  {renderCsatRow('میزان رضایت کلی شما از این سفارش', overallRating, setOverallRating)}

                  {/* NPS 0-10 */}
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs sm:text-sm font-black text-white">
                          چقدر احتمال دارد شرکت لپان بافت را به همکاران خود معرفی کنید؟ (شاخص NPS)
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          ۰ = اصلاً توصیه نمی‌کنم &nbsp;|&nbsp; ۱۰ = قطعاً توصیه می‌کنم
                        </div>
                      </div>
                      <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border tabular-nums ${npsSegmentInfo.cls}`}>
                        {npsScore}/10 — {npsSegmentInfo.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-6 sm:grid-cols-11 gap-1.5" dir="ltr">
                      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((val) => {
                        const active = npsScore === val;
                        const activeClass =
                          val >= 9
                            ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                            : val >= 7
                            ? 'bg-amber-500 border-amber-400 text-slate-950'
                            : 'bg-rose-500 border-rose-400 text-white';
                        return (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setNpsScore(val)}
                            className={`min-h-[44px] rounded-lg border font-mono text-sm font-black tabular-nums transition-colors cursor-pointer ${
                              active
                                ? activeClass
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            {val}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* CES 1-5 */}
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs sm:text-sm font-bold text-white">
                          فرآیند ثبت سفارش، صدور فاکتور و دریافت بار چقدر ساده و بی‌دردسر بود؟ (CES)
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          ۱ = بسیار دشوار و زمان‌بر &nbsp;|&nbsp; ۵ = بسیار ساده و سریع
                        </div>
                      </div>
                      <span className="text-xs font-mono font-bold text-sky-400 tabular-nums">{cesScore}/5</span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5" dir="ltr">
                      {[1, 2, 3, 4, 5].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setCesScore(val)}
                          className={`min-h-[44px] rounded-lg border font-mono text-sm font-black tabular-nums cursor-pointer transition-colors ${
                            cesScore === val
                              ? 'bg-sky-500 border-sky-400 text-slate-950'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          {val}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2: Digital Marketing Attribution & Demand Forecast */}
              {step === 2 && (
                <div className="space-y-4">
                  {permitData?.skipDiscoveryQuestions && !showDiscoveryOverride ? (
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-slate-300">
                        اطلاعات کانال آشنایی شما (<strong className="text-white">{discoveryChannel || 'ثبت شده'}</strong>) در سیستم موجود است.
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowDiscoveryOverride(true)}
                        className="text-amber-400 hover:underline font-bold cursor-pointer"
                      >
                        ویرایش کانال آشنایی و معیار خرید
                      </button>
                    </div>
                  ) : (
                    <>
                      {renderChoiceGroup(
                        'از چه طریقی با شرکت لپان بافت آشنا شدید؟',
                        'تحلیل اثربخشی کانال‌های جذب مشتری',
                        taxonomy.discoveryChannels,
                        discoveryChannel,
                        setDiscoveryChannel
                      )}
                      {renderChoiceGroup(
                        'در مقایسه با سایر تامین‌کنندگان، مهم‌ترین معیار خرید شما کدام است؟',
                        'کمک می‌کند مزیت‌های رقابتی مورد نیاز شما را تقویت کنیم',
                        taxonomy.buyingDrivers,
                        topBuyingDriver,
                        setTopBuyingDriver
                      )}
                    </>
                  )}

                  {renderChoiceGroup(
                    'رویکرد مجموعه شما نسبت به قیمت و کیفیت چیست؟',
                    '',
                    taxonomy.priceSensitivities,
                    priceSensitivity,
                    setPriceSensitivity
                  )}

                  {renderChoiceGroup(
                    'میانگین مصرف یا خرید ماهانه شما چقدر است؟',
                    'جهت تخصیص ظرفیت تولید و موجودی انبار متناسب با نیاز شما',
                    taxonomy.monthlyVolumeBrackets.map(b => b.label),
                    monthlyVolumeBracket,
                    setMonthlyVolumeBracket
                  )}

                  {renderChoiceGroup(
                    'احتمال خرید مجدد شما در ۳۰ روز آینده چقدر است؟',
                    '',
                    taxonomy.repurchaseIntents,
                    repurchaseIntent,
                    setRepurchaseIntent
                  )}

                  {/* Cross-sell Multi-select */}
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-amber-400" />
                      <div>
                        <div className="text-xs sm:text-sm font-bold text-white">
                          در ماه‌های آینده به کدام محصولات کارخانه نیاز دارید؟ (امکان انتخاب چند گزینه)
                        </div>
                        <div className="text-[11px] text-slate-400">
                          موجودی و لیست قیمت کالاهای منتخب مستقیماً به شما اطلاع‌رسانی می‌شود
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {taxonomy.interestedProducts.map(prod => {
                        const active = interestedProducts.includes(prod);
                        return (
                          <button
                            key={prod}
                            type="button"
                            onClick={() => toggleProductInterest(prod)}
                            className={`min-h-[44px] px-3 py-2 rounded-lg border text-right text-xs font-bold flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              active
                                ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            <span>{prod}</span>
                            {active && <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3: Phone Sync, Competitor Benchmark & Qualitative Feedback */}
              {step === 3 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">
                        نام مشتری / واحد تجاری
                      </label>
                      <input
                        type="text"
                        value={customerNameInput}
                        onChange={(e) => setCustomerNameInput(e.target.value)}
                        placeholder="نام خریدار یا شرکت"
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs sm:text-sm outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-1.5">
                        شماره همراه جهت ثبت امتیاز در باشگاه مشتریان
                      </label>
                      <input
                        type="tel"
                        value={customerPhoneInput}
                        onChange={(e) => setCustomerPhoneInput(e.target.value)}
                        placeholder="0912..."
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs sm:text-sm font-mono dir-ltr text-right outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">
                      مقایسه قیمتی / فنی با سایر برندهای بازار (اختیاری)
                    </label>
                    <input
                      type="text"
                      value={competitorBenchmark}
                      onChange={(e) => setCompetitorBenchmark(e.target.value)}
                      placeholder="مثلاً: قیمت، شرایط تسویه یا کیفیت بسته‌بندی در مقایسه با رقیب..."
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs sm:text-sm outline-none focus:border-amber-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">
                      پیشنهاد، انتقاد یا درخواست ویژه شما (اختیاری)
                    </label>
                    <textarea
                      rows={4}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="نظر شما مستقیماً در اختیار مدیریت فروش و کنترل کیفیت قرار می‌گیرد..."
                      className="w-full p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs sm:text-sm outline-none focus:border-amber-500 leading-relaxed"
                    />
                  </div>

                  {submitError && (
                    <div className="bg-rose-500/10 border border-rose-500/40 rounded-xl p-3 text-xs text-rose-300 font-bold">
                      {submitError}
                    </div>
                  )}
                </div>
              )}

              {/* Navigation Footer */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-800">
                {step > 1 ? (
                  <button
                    type="button"
                    onClick={() => setStep((step - 1) as 1 | 2)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 hover:border-slate-700 text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                    <span>مرحله قبل</span>
                  </button>
                ) : (
                  <div className="text-[11px] text-slate-400">
                    امتیاز باشگاه پس از ثبت نهایی واریز می‌شود
                  </div>
                )}

                {step < 3 ? (
                  <button
                    type="button"
                    onClick={() => setStep((step + 1) as 2 | 3)}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>مرحله بعد</span>
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="min-h-[46px] px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>در حال ثبت...</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>ثبت نهایی و دریافت +۵۰ امتیاز</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </form>
          )}
        </section>
      </main>
    </div>
  );
};
