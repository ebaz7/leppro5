import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  FileCheck2,
  Loader2,
  Plus,
  Printer,
  Rocket,
  ShieldCheck,
  Trash2,
  Trophy
} from 'lucide-react';
import { apiCall } from '../../services/apiService';

export interface ProposedPrizeDraft {
  id: string;
  title: string;
  winnerCount: number;
  unitBudgetRial: number;
}

export interface LotteryProposalDraft {
  title: string;
  prefix: string;
  targetPlatform: 'both' | 'bale' | 'telegram';
  registrationDeadlineShamsi: string;
  registrationDeadlineTime: string;
  drawDateShamsi: string;
  drawTime: string;
  description: string;
  prizes: Array<{ rank: number; title: string; winnerCount: number }>;
}

interface BaselineAnalyticsSnapshot {
  totalFeedbacks: number;
  botConnectedCount: number;
  responseRatePct: number;
  unweightedNps: number;
}

interface Props {
  hasBaleBot: boolean;
  hasTelegramBot: boolean;
  existingCampaignsCount: number;
  onCreateCampaignFromProposal: (draft: LotteryProposalDraft) => Promise<void>;
}

const formatNumberFa = (val: number) => Math.round(val || 0).toLocaleString('fa-IR');

const getTodayShamsiFa = () => {
  try {
    return new Date().toLocaleDateString('fa-IR');
  } catch {
    return '-';
  }
};

export const LotteryProposalPanel: React.FC<Props> = ({
  hasBaleBot,
  hasTelegramBot,
  existingCampaignsCount,
  onCreateCampaignFromProposal
}) => {
  const [title, setTitle] = useState<string>('جشنواره قرعه‌کشی و باشگاه مشتریان کارتن‌بندی ۱۴۰۵');
  const [prefix, setPrefix] = useState<string>('LPN');
  const [targetPlatform, setTargetPlatform] = useState<'both' | 'bale' | 'telegram'>('both');
  const [deadlineDate, setDeadlineDate] = useState<string>('1405/12/25');
  const [deadlineTime, setDeadlineTime] = useState<string>('23:59');
  const [drawDate, setDrawDate] = useState<string>('1405/12/28');
  const [drawTime, setDrawTime] = useState<string>('21:00');
  const [proposerName, setProposerName] = useState<string>('واحد فروش، CRM و دیجیتال مارکتینگ');
  const [estimatedCodes, setEstimatedCodes] = useState<number>(500);
  const [printCostPerCardRial, setPrintCostPerCardRial] = useState<number>(25000);
  const [assumedConversionPct, setAssumedConversionPct] = useState<number>(20);
  const [prizes, setPrizes] = useState<ProposedPrizeDraft[]>([
    { id: 'p1', title: 'جایزه اول: اعتبار خرید یا سکه تمام بهار آزادی', winnerCount: 1, unitBudgetRial: 600000000 },
    { id: 'p2', title: 'جایزه دوم: تخفیف نقدی فاکتور یا ربع سکه', winnerCount: 2, unitBudgetRial: 180000000 },
    { id: 'p3', title: 'جایزه سوم: امتیاز الماس و اعتبار خرید محصول', winnerCount: 5, unitBudgetRial: 50000000 }
  ]);

  const [baseline, setBaseline] = useState<BaselineAnalyticsSnapshot | null>(null);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [activating, setActivating] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiCall<any>('/crm/marketing-analytics');
        if (!cancelled && res?.success) {
          setBaseline({
            totalFeedbacks: Number(res?.sampleValidity?.totalFeedbacks || 0),
            botConnectedCount: Number(res?.loyaltySummary?.botConnectedCount || 0),
            responseRatePct: Number(res?.sampleValidity?.responseRatePct || 0),
            unweightedNps: Number(res?.nps?.unweightedNps || 0)
          });
        }
      } catch {
        // Live baseline optional if user has analytics permission or empty dataset
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const financialSummary = useMemo(() => {
    const cleanCodes = Math.max(10, Number(estimatedCodes) || 100);
    const cleanPrintCost = Math.max(0, Number(printCostPerCardRial) || 0);
    const cleanConv = Math.min(100, Math.max(1, Number(assumedConversionPct) || 15));

    const totalWinners = prizes.reduce((s, p) => s + Math.max(1, Number(p.winnerCount) || 1), 0);
    const prizesBudgetRial = prizes.reduce(
      (s, p) => s + Math.max(1, Number(p.winnerCount) || 1) * Math.max(0, Number(p.unitBudgetRial) || 0),
      0
    );
    const printBudgetRial = cleanCodes * cleanPrintCost;
    const totalBudgetRial = prizesBudgetRial + printBudgetRial;
    const expectedVerifiedEntries = Math.max(1, Math.round((cleanCodes * cleanConv) / 100));
    const costPerVerifiedLeadRial = Math.round(totalBudgetRial / expectedVerifiedEntries);

    return {
      cleanCodes,
      cleanPrintCost,
      cleanConv,
      totalWinners,
      prizesBudgetRial,
      printBudgetRial,
      totalBudgetRial,
      expectedVerifiedEntries,
      costPerVerifiedLeadRial
    };
  }, [estimatedCodes, printCostPerCardRial, assumedConversionPct, prizes]);

  const platformLabel =
    targetPlatform === 'both'
      ? 'انتخاب دلخواه مشتری بین بله و تلگرام (دوسویه)'
      : targetPlatform === 'bale'
        ? 'ربات اختصاصی بله'
        : 'ربات اختصاصی تلگرام';

  const handleAddPrize = () => {
    setPrizes(prev => [
      ...prev,
      { id: `p_${Date.now()}`, title: `جایزه ردیف ${prev.length + 1}`, winnerCount: 1, unitBudgetRial: 30000000 }
    ]);
  };

  const handleRemovePrize = (id: string) => {
    setPrizes(prev => (prev.length > 1 ? prev.filter(p => p.id !== id) : prev));
  };

  const handleCopyExecutiveSummary = async () => {
    const prizeLines = prizes
      .map(
        (p, idx) =>
          `  ${idx + 1}. ${p.title} — ${p.winnerCount} برنده (بودجه واحد: ${formatNumberFa(p.unitBudgetRial)} ریال)`
      )
      .join('\n');

    const text = [
      `📋 پروپوزال و طرح توجیهی راه‌اندازی قرعه‌کشی هوشمند مشتریان`,
      `عنوان پیشنهادی: ${title}`,
      `پیشنهاددهنده: ${proposerName}`,
      `────────────────────────`,
      `🎯 هدف طرح:`,
      `شناسایی خریداران واقعی در محل دریافت کارتن، عضویت خودکار در ربات بله/تلگرام کارخانه، و الزام علمی به تکمیل نظرسنجی استاندارد پیش از صدور شماره شانس.`,
      ``,
      `📅 زمان‌بندی و پلتفرم پیشنهادی:`,
      `• پلتفرم ثبت کد: ${platformLabel}`,
      `• مهلت ثبت کد: ${deadlineDate || 'تعیین‌نشده'} ساعت ${deadlineTime || '23:59'}`,
      `• زمان قرعه‌کشی زنده (اینستاگرام): ${drawDate || 'تعیین‌نشده'} ساعت ${drawTime || '21:00'}`,
      ``,
      `🏆 ساختار جوایز پیشنهادی (${financialSummary.totalWinners} برنده):`,
      prizeLines,
      ``,
      `💰 برآورد بودجه و تحلیل هزینه-فایده (ROI):`,
      `• تیراژ برچسب/کارت: ${formatNumberFa(financialSummary.cleanCodes)} عدد (هزینه چاپ: ${formatNumberFa(financialSummary.printBudgetRial)} ریال)`,
      `• مجموع بودجه جوایز: ${formatNumberFa(financialSummary.prizesBudgetRial)} ریال`,
      `• جمع کل بودجه دوره: ${formatNumberFa(financialSummary.totalBudgetRial)} ریال (${formatNumberFa(financialSummary.totalBudgetRial / 10)} تومان)`,
      `• برآورد جذب با فرض نرخ تبدیل ${financialSummary.cleanConv}٪: ${formatNumberFa(financialSummary.expectedVerifiedEntries)} عضو تاییدشده + نظرسنجی علمی`,
      `• بهای تمام‌شده هر سرنخ و نظرسنجی معتبر: ${formatNumberFa(financialSummary.costPerVerifiedLeadRial)} ریال`,
      ``,
      `🔒 تضمین ضدتقلب: کد یک‌بارمصرف با قفل همزمانی، الزام تکمیل نظرسنجی، قرعه‌کشی رمزنگاری‌شده، و ابطال آنی کدهای مفقودی در سامانه آماده و فعال است.`
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 1800);
    } catch {}
  };

  const handleFinalizeCampaign = async () => {
    if (!title.trim()) {
      setErrorMsg('عنوان مصوبه / کمپین را وارد کنید.');
      return;
    }
    const cleanPrizes = prizes
      .map((p, idx) => ({
        rank: idx + 1,
        title: p.title.trim(),
        winnerCount: Math.max(1, Number(p.winnerCount) || 1)
      }))
      .filter(p => p.title);

    if (cleanPrizes.length === 0) {
      setErrorMsg('حداقل یک جایزه معتبر تعریف کنید.');
      return;
    }

    setErrorMsg('');
    setActivating(true);
    try {
      await onCreateCampaignFromProposal({
        title: title.trim(),
        prefix: prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'LPN',
        targetPlatform,
        registrationDeadlineShamsi: deadlineDate.trim(),
        registrationDeadlineTime: deadlineTime.trim() || '23:59',
        drawDateShamsi: drawDate.trim(),
        drawTime: drawTime.trim(),
        description: `مصوب بر اساس پروپوزال مدیریتی (${proposerName}) — بودجه برآوردی ${formatNumberFa(financialSummary.totalBudgetRial)} ریال برای ${formatNumberFa(financialSummary.cleanCodes)} کارت/لیبل`,
        prizes: cleanPrizes
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'خطا در نهایی‌سازی و فعال‌سازی کمپین');
    } finally {
      setActivating(false);
    }
  };

  return (
    <div className="space-y-4" dir="rtl">
      {/* Control & Decision Parameter Builder (Hidden in Print) */}
      <div className="no-print bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-800 pb-3.5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
              <ClipboardList size={20} />
            </div>
            <div>
              <h4 className="text-sm sm:text-base font-black text-gray-900 dark:text-gray-100">
                پروپوزال مدیریتی، بودجه‌بندی و تصویب نهایی قرعه‌کشی
              </h4>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                پارامترهای جوایز، تیراژ و زمان‌بندی را تنظیم کنید، PDF رسمی برای جلسه مدیریت چاپ بگیرید و پس از تایید، مستقیماً کمپین را فعال کنید.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyExecutiveSummary}
              className="min-h-[42px] px-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5 cursor-pointer"
            >
              {copiedSummary ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} />}
              <span>{copiedSummary ? 'خلاصه کپی شد' : 'کپی خلاصه مدیریتی'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
            >
              <Printer size={15} />
              <span>چاپ / PDF پروپوزال (A4)</span>
            </button>
            <button
              type="button"
              disabled={activating}
              onClick={handleFinalizeCampaign}
              className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              {activating ? <Loader2 size={15} className="animate-spin" /> : <Rocket size={15} />}
              <span>نهایی‌سازی و فعال‌سازی کمپین</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-xs font-bold text-rose-700 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Decision Parameters Form */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-bold text-gray-500 mb-1">عنوان جشنواره پیشنهادی</label>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold text-gray-900 dark:text-white outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">پیشوند کد یک‌بارمصرف</label>
            <input
              type="text"
              maxLength={6}
              value={prefix}
              onChange={e => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              dir="ltr"
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-black text-center uppercase text-gray-900 dark:text-white outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">کانال مصوب ثبت کد</label>
            <select
              value={targetPlatform}
              onChange={e => setTargetPlatform(e.target.value as 'both' | 'bale' | 'telegram')}
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold text-gray-900 dark:text-white outline-none"
            >
              <option value="both">هر دو پیام‌رسان (بله + تلگرام)</option>
              <option value="bale">فقط پیام‌رسان بله</option>
              <option value="telegram">فقط تلگرام</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">مهلت نهایی ثبت کد (شمسی)</label>
            <input
              type="text"
              value={deadlineDate}
              onChange={e => setDeadlineDate(e.target.value)}
              dir="ltr"
              placeholder="1405/12/25"
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-gray-900 dark:text-white outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">ساعت پایان مهلت</label>
            <input
              type="text"
              value={deadlineTime}
              onChange={e => setDeadlineTime(e.target.value)}
              dir="ltr"
              placeholder="23:59"
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center text-gray-900 dark:text-white outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">تاریخ قرعه‌کشی (شمسی)</label>
            <input
              type="text"
              value={drawDate}
              onChange={e => setDrawDate(e.target.value)}
              dir="ltr"
              placeholder="1405/12/28"
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-gray-900 dark:text-white outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">ساعت لایو قرعه‌کشی</label>
            <input
              type="text"
              value={drawTime}
              onChange={e => setDrawTime(e.target.value)}
              dir="ltr"
              placeholder="21:00"
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center text-gray-900 dark:text-white outline-none"
            />
          </div>
        </div>

        {/* Budget & Assumption Simulator */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">تیراژ برچسب / کارت دوره (عدد)</label>
            <input
              type="number"
              min={10}
              max={100000}
              value={estimatedCodes}
              onChange={e => setEstimatedCodes(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-gray-900 dark:text-white tabular-nums outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">هزینه چاپ هر لیبل/کارت (ریال)</label>
            <input
              type="number"
              min={0}
              step={1000}
              value={printCostPerCardRial}
              onChange={e => setPrintCostPerCardRial(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-gray-900 dark:text-white tabular-nums outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">فرض نرخ تبدیل اسکن به ثبت (٪)</label>
            <input
              type="number"
              min={1}
              max={100}
              value={assumedConversionPct}
              onChange={e => setAssumedConversionPct(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-gray-900 dark:text-white tabular-nums outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">واحد / شخص پیشنهاددهنده</label>
            <input
              type="text"
              value={proposerName}
              onChange={e => setProposerName(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold text-gray-900 dark:text-white outline-none"
            />
          </div>
        </div>

        {/* Editable Prize Tiers */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-gray-800 dark:text-gray-200">جدول جوایز پیشنهادی و برآورد مالی</span>
            <button
              type="button"
              onClick={handleAddPrize}
              className="min-h-[36px] px-3 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus size={14} />
              <span>افزودن ردیف جایزه</span>
            </button>
          </div>

          <div className="space-y-2">
            {prizes.map((pr, idx) => (
              <div
                key={pr.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center border border-gray-200 dark:border-gray-800 rounded-xl p-2.5 bg-gray-50/70 dark:bg-gray-800/40 text-xs"
              >
                <div className="sm:col-span-5">
                  <label className="block sm:hidden text-[10px] text-gray-500 mb-0.5">عنوان جایزه رتبه {idx + 1}</label>
                  <input
                    type="text"
                    value={pr.title}
                    onChange={e =>
                      setPrizes(prev => prev.map(item => (item.id === pr.id ? { ...item, title: e.target.value } : item)))
                    }
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-bold"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block sm:hidden text-[10px] text-gray-500 mb-0.5">تعداد برنده</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={pr.winnerCount}
                    onChange={e =>
                      setPrizes(prev =>
                        prev.map(item => (item.id === pr.id ? { ...item, winnerCount: Math.max(1, Number(e.target.value) || 1) } : item))
                      )
                    }
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-mono text-center font-bold tabular-nums"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block sm:hidden text-[10px] text-gray-500 mb-0.5">بودجه هر برنده (ریال)</label>
                  <input
                    type="number"
                    min={0}
                    step={500000}
                    value={pr.unitBudgetRial}
                    onChange={e =>
                      setPrizes(prev =>
                        prev.map(item =>
                          item.id === pr.id ? { ...item, unitBudgetRial: Math.max(0, Number(e.target.value) || 0) } : item
                        )
                      )
                    }
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-mono text-center font-bold tabular-nums"
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    disabled={prizes.length <= 1}
                    onClick={() => handleRemovePrize(pr.id)}
                    className="min-h-[38px] min-w-[38px] p-2 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                    title="حذف ردیف"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* FORMAL A4 EXECUTIVE PROPOSAL DOCUMENT (PRINTABLE + SCREEN PREVIEW) */}
      <div
        id="lottery-proposal-sheet"
        className="bg-white text-slate-900 border border-gray-200 dark:border-gray-700 rounded-2xl p-5 sm:p-8 mx-auto shadow-sm space-y-6"
        style={{ maxWidth: '210mm' }}
      >
        {/* 1. Formal Header */}
        <div className="proposal-section border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-500">
              طرح توجیهی و مصوبه اجرایی مدیریت — سامانه هوشمند CRM کارخانه
            </div>
            <h2 className="text-base sm:text-xl font-black text-slate-950">{title}</h2>
            <div className="text-xs text-slate-600">
              <b>مخاطب مصوبه:</b> مدیریت محترم عامل و هیئت‌مدیره • <b>تنظیم‌کننده:</b> {proposerName}
            </div>
          </div>
          <div className="border border-slate-300 rounded-xl px-3.5 py-2 text-xs space-y-1 bg-slate-50 shrink-0 tabular-nums">
            <div>
              تاریخ تنظیم: <b className="font-mono">{getTodayShamsiFa()}</b>
            </div>
            <div>
              کد پیش‌نویس: <b className="font-mono" dir="ltr">PROP-{prefix || 'LPN'}</b>
            </div>
            <div>
              وضعیت آماده اجرا: <b>زیرساخت فنی تکمیل‌شده</b>
            </div>
          </div>
        </div>

        {/* 2. Executive Problem Statement & Strategic Value */}
        <div className="proposal-section space-y-2.5">
          <h3 className="text-sm font-black text-slate-950 flex items-center gap-2">
            <Trophy size={16} className="text-amber-600" />
            <span>۱. چکیده اجرایی، مسئله فعلی و ارزش استراتژیک برای کارخانه</span>
          </h3>
          <p className="text-xs text-slate-700 leading-relaxed">
            در فروش صنعتی و عمده، بسیاری از کارتن‌ها یا محموله‌ها پس از خروج از کارخانه به‌دست مدیر تولید، کارگاه مصرف‌کننده یا خریدار نهایی می‌رسد بدون آنکه اطلاعات تماس این افراد در پرونده فروش ثبت شده باشد یا بازخورد واقعی آن‌ها درباره کیفیت نخ و زمان‌بندی تحویل دریافت شود. اجرای این طرح بدون نیاز به هزینه تبلیغات بیرونی، هر کارتن خروجی را به یک نقطه جذب دیجیتال تبدیل می‌کند.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-1">
              <div className="text-xs font-black text-slate-900">کشف خریدار و مصرف‌کننده واقعی</div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                ثبت کد قرعه‌کشی فقط با احراز شماره موبایل و نام مشتری در ربات بله یا تلگرام انجام شده و پروفایل ۳۶۰ مشتری به‌صورت خودکار ساخته می‌شود.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-1">
              <div className="text-xs font-black text-slate-900">الزام نظرسنجی علمی پیش از کد شانس</div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                شرط دریافت شماره شانس، تکمیل نظرسنجی ۶۰ ثانیه‌ای شامل شاخص کیفیت، ارسال، سهولت خرید (CES)، وفاداری (NPS)، مصرف ماهانه و مقایسه قیمتی است.
              </p>
            </div>
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-1">
              <div className="text-xs font-black text-slate-900">باشگاه مشتریان و فروش مستقیم</div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                کاربر پس از عضویت در ربات، امکان دریافت فایل PDF فاکتورها، مشاهده امتیاز باشگاه (+۵۰ امتیاز) و دریافت پیام کمپین‌های موجودی جدید را خواهد داشت.
              </p>
            </div>
          </div>

          {baseline && (
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 tabular-nums">
              <span className="font-black text-slate-900">وضعیت فعلی داده سامانه پیش از آغاز جشنواره:</span>
              <span>مشتریان متصل به ربات: <b>{formatNumberFa(baseline.botConnectedCount)} نفر</b></span>
              <span>نظرسنجی ثبت‌شده فعلی: <b>{formatNumberFa(baseline.totalFeedbacks)} پاسخ</b></span>
              <span>نرخ پاسخ فعلی: <b>{baseline.responseRatePct}٪</b></span>
              <span>کمپین‌های قبلی: <b>{formatNumberFa(existingCampaignsCount)} دوره</b></span>
            </div>
          )}
        </div>

        {/* 3. Operational Workflow & Readiness */}
        <div className="proposal-section space-y-2.5">
          <h3 className="text-sm font-black text-slate-950 flex items-center gap-2">
            <FileCheck2 size={16} className="text-indigo-700" />
            <span>۲. فرآیند عملیاتی (از انبار و بارگیری تا قرعه‌کشی زنده اینستاگرام)</span>
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-[11px]">
            {[
              { step: 'گام ۱', title: 'تولید و چاپ QR', desc: 'چاپ برگه ۸ کارتی A4 یا لیبل ۱۲ عددی کارتن با QR دوگانه بله و تلگرام و درج مهلت قرعه‌کشی.' },
              { step: 'گام ۲', title: 'ارسال همراه بار', desc: 'قرارگیری کارت در پاکت حواله یا چسباندن لیبل روی کارتن‌های خروجی بدون تاخیر در بارگیری.' },
              { step: 'گام ۳', title: 'اسکن دلخواه مشتری', desc: 'اسکن توسط مشتری با پیام‌رسان بله یا تلگرام و ورود مستقیم به جریان ثبت کد اختصاصی.' },
              { step: 'گام ۴', title: 'نظرسنجی + ۵۰ امتیاز', desc: 'تکمیل نظرسنجی علمی و صدور آنی شماره شانس به همراه تیکت فوری در صورت نمره پایین.' },
              { step: 'گام ۵', title: 'لایو شفاف اینستاگرام', desc: 'اجرای قرعه‌کشی در حالت استوری ۹:۱۶ با شماره‌شانس، موبایل ماسک‌شده و پیام تبریک خودکار به برنده.' }
            ].map(item => (
              <div key={item.step} className="border border-slate-200 rounded-xl p-2.5 space-y-1">
                <div className="font-mono font-black text-indigo-700">{item.step}: {item.title}</div>
                <div className="text-slate-600 leading-relaxed">{item.desc}</div>
              </div>
            ))}
          </div>
        </div>

        {/* 4. Security & Anti-Fraud */}
        <div className="proposal-section space-y-2">
          <h3 className="text-sm font-black text-slate-950 flex items-center gap-2">
            <ShieldCheck size={16} className="text-emerald-700" />
            <span>۳. کنترل‌های امنیتی، ضدتقلب و آمادگی فنی سامانه</span>
          </h3>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-700 list-disc pr-5">
            <li>تولید کد یک‌بارمصرف با الگوریتم رمزنگاری غیرقابل حدس (جلوگیری از ثبت کد جعلی).</li>
            <li>قفل همزمانی (Concurrency Lock) مانع از ثبت دوگانه یک کد در بله و تلگرام می‌شود.</li>
            <li>کنترل خودکار مهلت زمانی ثبت کد به وقت رسمی تهران و ابطال فوری کدهای مفقودی در پنل.</li>
            <li>انتخاب تصادفی رمزنگاری‌شده برندگان (Crypto RNG) و نمایش با موبایل ماسک‌شده جهت حفظ حریم خصوصی.</li>
            <li>
              وضعیت اتصال ربات‌ها در سامانه:{' '}
              <b>
                بله ({hasBaleBot ? 'متصل و آماده' : 'نیازمند ثبت نام کاربری در تنظیمات'}) • تلگرام ({hasTelegramBot ? 'متصل و آماده' : 'نیازمند ثبت نام کاربری در تنظیمات'})
              </b>
            </li>
            <li>تولید خودکار گزارش علمی ریشه‌یابی از هر نظرسنجی و تیکت بازیابی فوری برای امتیازات پایین.</li>
          </ul>
        </div>

        {/* 5. Budget & ROI Table */}
        <div className="proposal-section space-y-3">
          <h3 className="text-sm font-black text-slate-950">
            ۴. ساختار بودجه پیشنهادی و برآورد هزینه جذب (ROI)
          </h3>

          <div className="overflow-x-auto border border-slate-300 rounded-xl">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 border-b border-slate-300">
                  <th className="py-2 px-3 font-black">ردیف</th>
                  <th className="py-2 px-3 font-black">شرح قلم / جایزه</th>
                  <th className="py-2 px-3 font-black text-center">تعداد</th>
                  <th className="py-2 px-3 font-black text-center">مبلغ واحد (ریال)</th>
                  <th className="py-2 px-3 font-black text-center">جمع کل (ریال)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 tabular-nums font-mono">
                {prizes.map((pr, idx) => (
                  <tr key={pr.id}>
                    <td className="py-2 px-3 font-sans font-bold">جایزه {idx + 1}</td>
                    <td className="py-2 px-3 font-sans font-bold text-slate-900">{pr.title}</td>
                    <td className="py-2 px-3 text-center">{formatNumberFa(pr.winnerCount)}</td>
                    <td className="py-2 px-3 text-center">{formatNumberFa(pr.unitBudgetRial)}</td>
                    <td className="py-2 px-3 text-center font-bold">
                      {formatNumberFa(pr.winnerCount * pr.unitBudgetRial)}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td className="py-2 px-3 font-sans font-bold">تولید QR</td>
                  <td className="py-2 px-3 font-sans font-bold text-slate-900">چاپ کارت / لیبل کارتن یک‌بارمصرف</td>
                  <td className="py-2 px-3 text-center">{formatNumberFa(financialSummary.cleanCodes)}</td>
                  <td className="py-2 px-3 text-center">{formatNumberFa(financialSummary.cleanPrintCost)}</td>
                  <td className="py-2 px-3 text-center font-bold">{formatNumberFa(financialSummary.printBudgetRial)}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="bg-slate-900 text-white font-mono tabular-nums">
                  <td colSpan={4} className="py-2.5 px-3 font-sans font-black">
                    جمع کل بودجه پیشنهادی دوره ({formatNumberFa(financialSummary.totalWinners)} برنده + {formatNumberFa(financialSummary.cleanCodes)} کارت)
                  </td>
                  <td className="py-2.5 px-3 text-center font-black">
                    {formatNumberFa(financialSummary.totalBudgetRial)} ریال
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs tabular-nums">
            <div className="border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] text-slate-500">فرض نرخ اسکن و ثبت کامل (سناریوی مدلسازی)</div>
              <div className="text-base font-black font-mono text-slate-950 mt-0.5">
                {financialSummary.cleanConv}٪ ({formatNumberFa(financialSummary.expectedVerifiedEntries)} مشتری ثبت‌شده)
              </div>
            </div>
            <div className="border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] text-slate-500">بهای تمام‌شده هر نظرسنجی و عضو تاییدشده ربات</div>
              <div className="text-base font-black font-mono text-emerald-700 mt-0.5">
                {formatNumberFa(financialSummary.costPerVerifiedLeadRial)} ریال
              </div>
            </div>
            <div className="border border-slate-200 rounded-xl p-3">
              <div className="text-[11px] text-slate-500">زمان‌بندی مصوب پیشنهادی</div>
              <div className="text-xs font-bold text-slate-900 mt-0.5">
                مهلت ثبت: <b className="font-mono" dir="ltr">{deadlineDate || '-'} {deadlineTime}</b> • قرعه: <b className="font-mono" dir="ltr">{drawDate || '-'} {drawTime}</b>
              </div>
            </div>
          </div>
        </div>

        {/* 6. Management Approval Checklist & Sign-off */}
        <div className="proposal-section border-t-2 border-slate-200 pt-4 space-y-4">
          <h3 className="text-sm font-black text-slate-950">۵. تصمیم‌گیری و ابلاغ مصوبه نهایی مدیریت</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 border border-slate-500 rounded inline-block shrink-0" />
              <span>تصویب عنوان، جدول جوایز و سقف بودجه {formatNumberFa(financialSummary.totalBudgetRial)} ریال</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 border border-slate-500 rounded inline-block shrink-0" />
              <span>تایید کانال ثبت ({platformLabel}) و شروع چاپ سری اول لیبل کارتن</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 border border-slate-500 rounded inline-block shrink-0" />
              <span>تایید تاریخ پایان ثبت ({deadlineDate || '.....'}) و لایو اینستاگرام ({drawDate || '.....'})</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 border border-slate-500 rounded inline-block shrink-0" />
              <span>ابلاغ به واحد انبار/بارگیری جهت درج کارت یا لیبل روی محموله‌های خروجی</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            {['تایید واحد فروش و بازاریابی', 'تایید مدیریت مالی و بودجه', 'تصویب نهایی مدیریت عامل'].map(signTitle => (
              <div key={signTitle} className="border border-slate-300 rounded-xl p-3 h-24 flex flex-col justify-between text-xs">
                <div className="font-bold text-slate-700">{signTitle}</div>
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>نام و امضا:</span>
                  <span>تاریخ: ....../....../۱۴۰۵</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Sticky Quick-Activate Footer on Screen */}
      <div className="no-print bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs">
          <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
          <div>
            <div className="font-black text-emerald-900 dark:text-emerald-200">
              آماده فعال‌سازی فوری پس از تایید مدیریت
            </div>
            <div className="text-[11px] text-emerald-700 dark:text-emerald-300">
              با زدن دکمه مقابل، همین طرح دقیقاً با همین جوایز، تاریخ‌ها و پلتفرم به عنوان کمپین فعال قرعه‌کشی ثبت و آماده تولید کد و چاپ QR می‌شود.
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={activating}
          onClick={handleFinalizeCampaign}
          className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black flex items-center justify-center gap-2 shrink-0 cursor-pointer"
        >
          {activating ? <Loader2 size={16} className="animate-spin" /> : <Rocket size={16} />}
          <span>تصویب نهایی و ساخت کمپین فعال</span>
        </button>
      </div>
    </div>
  );
};
