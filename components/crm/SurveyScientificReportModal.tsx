import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  FileText,
  Info,
  Loader2,
  Minus,
  Printer,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingUp,
  Truck,
  X
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { FeedbackScientificReport } from '../../types';
import {
  buildScientificSurveyReportPrintHtml,
  exportCrmPdfReport,
  printCrmHtmlReport,
  ScientificSurveyReportData
} from '../../utils/crmReportPrint';

interface Props {
  feedbackId: string | null;
  onClose: () => void;
}

const formatSubmittedDateFa = (iso?: string) => {
  if (!iso) return '-';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleDateString('fa-IR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return iso;
  }
};

const formatRial = (val?: number) => {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return '-';
  return `${Math.round(n).toLocaleString('fa-IR')} ریال`;
};

const buildReportClipboardText = (r: FeedbackScientificReport): string => {
  const lines: string[] = [
    `📊 گزارش علمی ریشه‌یابی نظرسنجی مشتری — ${r.customerName}`,
    `حواله: #${r.permitNumber} | تاریخ: ${formatSubmittedDateFa(r.submittedAt)} | کانال: ${r.sourceLabel}`,
    `────────────────────────`,
    `• شاخص ترکیبی تجربه (CX Index): ${r.compositeCxIndex}/100 (${r.verdictLabel})`,
    `• شاخص وفاداری (NPS): ${r.npsScore}/10 (${r.npsCategory === 'promoter' ? 'مروج' : r.npsCategory === 'passive' ? 'خنثی' : 'ناراضی'})`,
    `• میانگین CSAT: ${r.csatAvg}/5 | سهولت خرید (CES): ${r.cesScore}/5`,
    r.cohortSampleSize >= 3 && r.cohortMeanCxIndex !== null
      ? `• جایگاه در جامعه آماری (${r.cohortSampleSize} پاسخ): میانگین کل ${r.cohortMeanCxIndex} | اختلاف ${r.cohortDeltaCx && r.cohortDeltaCx >= 0 ? `+${r.cohortDeltaCx}` : r.cohortDeltaCx}${r.cohortZScoreCx !== null ? ` | Z-Score: ${r.cohortZScoreCx}` : ''}${r.cohortPercentileCx !== null ? ` | صدک ${r.cohortPercentileCx}٪` : ''}`
      : '',
    ``,
    `🔍 تحلیل علّی (چرا خوب یا بد بوده است؟):`,
    `${r.rootCauseAnalysis.primaryCauseTitle}`,
    `${r.rootCauseAnalysis.consistencyCheck.title}: ${r.rootCauseAnalysis.consistencyCheck.explanation}`
  ].filter(Boolean);

  if (r.rootCauseAnalysis.positiveDrivers.length > 0) {
    lines.push(``, `✅ نقاط قوت مؤثر:`);
    r.rootCauseAnalysis.positiveDrivers.forEach(p => {
      lines.push(`- ${p.label}: ${p.scoreText} (${p.impactNote})`);
    });
  }

  if (r.rootCauseAnalysis.negativeDrivers.length > 0) {
    lines.push(``, `⚠️ عوامل کاهش امتیاز (سهم از افت تجربه):`);
    r.rootCauseAnalysis.negativeDrivers.forEach(n => {
      lines.push(`- ${n.label}: ${n.scoreText} — سهم ${n.shareOfLossPct}٪ از افت`);
    });
  }

  if (r.qualitativeAnalysis.comment) {
    lines.push(``, `💬 متن نظر مشتری: «${r.qualitativeAnalysis.comment}»`);
  }

  if (r.recommendedActions.length > 0) {
    lines.push(``, `🛠 برنامه اقدام پیشنهادی:`);
    r.recommendedActions.forEach(a => {
      lines.push(`- [${a.unit}] ${a.action}`);
    });
  }

  return lines.join('\n');
};

export const SurveyScientificReportModal: React.FC<Props> = ({ feedbackId, onClose }) => {
  const [report, setReport] = useState<FeedbackScientificReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [printing, setPrinting] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);

  useEffect(() => {
    if (!feedbackId) {
      setReport(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErrorMsg('');
    setCopied(false);

    (async () => {
      try {
        const res = await apiCall<{ success: boolean; report: FeedbackScientificReport }>(
          `/crm/feedbacks/${encodeURIComponent(feedbackId)}/scientific-report`
        );
        if (!cancelled) {
          if (res?.success && res.report) {
            setReport(res.report);
          } else {
            setErrorMsg('پاسخ معتبری از سرویس تحلیل علمی دریافت نشد.');
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(err?.message || 'خطا در دریافت گزارش علمی نظرسنجی');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [feedbackId]);

  if (!feedbackId) return null;

  const handleCopy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(buildReportClipboardText(report));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const buildPrintableReportHtml = (): string => {
    if (!report) return '';
    const mapped: ScientificSurveyReportData = {
      feedback: {
        id: report.feedbackId,
        customerName: report.customerName,
        customerPhone: report.customerPhone || '',
        permitNumber: report.permitNumber,
        npsScore: report.npsScore,
        csatAvg: report.csatAvg,
        comment: report.qualitativeAnalysis?.comment || '',
        source: report.sourceLabel || report.source,
        createdAt: report.submittedAt ? new Date(report.submittedAt).getTime() : Date.now()
      },
      diagnosis: {
        compositeCxIndex: report.compositeCxIndex,
        npsClass: report.npsCategory,
        npsClassLabel:
          report.npsCategory === 'promoter'
            ? 'مروج وفادار (Promoter)'
            : report.npsCategory === 'passive'
              ? 'خنثی (Passive)'
              : 'ناراضی / منتقد (Detractor)',
        severity: report.verdictTier === 'critical' ? 'critical' : report.verdictTier === 'borderline' ? 'high' : 'normal',
        severityLabel: report.verdictLabel,
        primaryReason: report.rootCauseAnalysis?.primaryCauseTitle || report.verdictSummary,
        secondaryReasons: [
          ...(report.rootCauseAnalysis?.negativeDrivers || []).map(
            d => `${d.label}: ${d.scoreText} (سهم ${d.shareOfLossPct}٪ در افت تجربه — ${d.gapNote})`
          ),
          ...(report.rootCauseAnalysis?.priorityMismatchAlerts || []).map(
            m => `تضاد با اولویت خرید (${m.buyingDriver}): ${m.explanation}`
          )
        ],
        dimensionBreakdown: (report.dimensions || []).map(d => ({
          key: d.key,
          label: d.label,
          score: d.normalizedScore,
          statusLabel: d.status === 'strength' ? 'نقطه قوت' : d.status === 'weakness' || d.status === 'critical' ? 'نقطه ضعف / گلوگاه' : 'متعادل'
        })),
        actionPlan: (report.recommendedActions || []).map(a => ({
          title: a.action,
          owner: a.unit,
          sla: a.urgency === 'immediate' ? 'فوری (زیر ۲۴ ساعت)' : a.urgency === 'short_term' ? 'کوتاه‌مدت (۷۲ ساعت)' : 'حفظ و وفاداری',
          details: ''
        })),
        narrativeSummary: `${report.verdictSummary}${report.rootCauseAnalysis?.consistencyCheck?.explanation ? ` — ${report.rootCauseAnalysis.consistencyCheck.title}: ${report.rootCauseAnalysis.consistencyCheck.explanation}` : ''}`
      },
      recoveryTicket: report.linkedContext?.autoTicket
        ? {
            id: report.linkedContext.autoTicket.id,
            title: report.linkedContext.autoTicket.subject || 'تیکت دلجویی خودکار',
            status: report.linkedContext.autoTicket.status || 'باز',
            priority: report.linkedContext.autoTicket.priority || 'فوری'
          }
        : null
    };
    return buildScientificSurveyReportPrintHtml(mapped);
  };

  const handlePrintReport = async () => {
    if (!report) return;
    setPrinting(true);
    try {
      const html = buildPrintableReportHtml();
      await printCrmHtmlReport(html, `Survey_Report_${report.permitNumber || report.feedbackId}`, 'portrait');
    } finally {
      setPrinting(false);
    }
  };

  const handleExportPdfReport = async () => {
    if (!report) return;
    setExportingPdf(true);
    try {
      const html = buildPrintableReportHtml();
      await exportCrmPdfReport(html, `Survey_Report_${report.permitNumber || report.feedbackId}.pdf`, 'portrait');
    } finally {
      setExportingPdf(false);
    }
  };

  const verdictTone =
    report?.verdictTier === 'excellent'
      ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
      : report?.verdictTier === 'critical'
        ? 'text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60'
        : report?.verdictTier === 'borderline'
          ? 'text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60'
          : 'text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800/60';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="print-modal-root fixed inset-0 z-[140] bg-black/65 backdrop-blur-xs flex items-start justify-center p-2 sm:p-5 overflow-y-auto"
      dir="rtl"
    >
      <div className="print-modal-shell w-full max-w-4xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl overflow-hidden my-2 sm:my-4">
        {/* Sticky Modal Header */}
        <div className="no-print px-4 sm:px-6 py-3.5 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex flex-wrap items-center justify-between gap-2.5 sticky top-0 z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
              <Activity size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-black text-gray-900 dark:text-gray-100 truncate">
                گزارش علمی و ریشه‌یابی نظرسنجی {report ? `— ${report.customerName}` : ''}
              </h3>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                تحلیل آماری ابعاد تجربه، سهم عوامل در رضایت یا افت، و تطابق اولویت خرید
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {report && (
              <>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="min-h-[38px] px-2.5 sm:px-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                  <span className="hidden sm:inline">{copied ? 'کپی شد' : 'کپی متن'}</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintReport}
                  disabled={printing}
                  className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {printing ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                  <span>چاپ</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPdfReport}
                  disabled={exportingPdf}
                  className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {exportingPdf ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                  <span>خروجی PDF</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] min-w-[38px] p-2 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 flex items-center justify-center cursor-pointer"
              title="بستن"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="print-modal-scroll p-4 sm:p-6 max-h-[82vh] overflow-y-auto space-y-5">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs font-bold text-gray-500">
              <Loader2 size={28} className="animate-spin text-indigo-600" />
              <span>در حال محاسبه شاخص‌های آماری، همبستگی ابعاد و ریشه‌یابی علّی...</span>
            </div>
          ) : errorMsg ? (
            <div className="p-6 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/20 text-center space-y-2">
              <AlertTriangle size={24} className="mx-auto text-rose-500" />
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300">{errorMsg}</p>
            </div>
          ) : report ? (
            <div id="survey-scientific-report-sheet" className="space-y-5">
              {/* Printable Letterhead (visible in print & clean header card on screen) */}
              <div className={`rounded-xl border p-4 sm:p-5 space-y-3 ${verdictTone}`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-current/15 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-black">
                      {report.verdictTier === 'excellent' ? (
                        <CheckCircle2 size={17} />
                      ) : report.verdictTier === 'critical' ? (
                        <ShieldAlert size={17} />
                      ) : (
                        <Target size={17} />
                      )}
                      <span>ارزیابی کل: {report.verdictLabel}</span>
                    </div>
                    <div className="text-[11px] opacity-85 font-mono tabular-nums">
                      مشتری: {report.customerName} {report.customerPhone ? `(${report.customerPhone})` : ''} • حواله #{report.permitNumber} • {report.sourceLabel} • {formatSubmittedDateFa(report.submittedAt)}
                    </div>
                  </div>
                  <div className="flex items-baseline gap-2 shrink-0">
                    <span className="text-[11px] font-bold opacity-80">شاخص ترکیبی CX:</span>
                    <span className="text-2xl sm:text-3xl font-black font-mono tabular-nums">
                      {report.compositeCxIndex}
                    </span>
                    <span className="text-xs font-bold opacity-75">/ ۱۰۰</span>
                  </div>
                </div>

                <p className="text-xs sm:text-[13px] font-bold leading-relaxed">{report.verdictSummary}</p>

                {report.isBotCompositeFlow && (
                  <div className="flex items-start gap-2 text-[11px] bg-white/70 dark:bg-gray-900/60 border border-current/20 rounded-lg p-2.5 text-gray-700 dark:text-gray-200">
                    <Info size={15} className="shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-400" />
                    <span>
                      این نظر از طریق جریان سریع ربات ثبت شده است؛ در ربات «زمان‌بندی ارسال و برخورد راننده» در یک سوال تجمیع شده‌اند و شاخص کلی/پشتیبانی از میانگین پاسخ‌های مستقیم مشتق می‌شود. محاسبه شاخص CX و سهم افت دقیقاً روی ابعاد مستقل اندازه‌گیری‌شده انجام شده است.
                    </span>
                  </div>
                )}
              </div>

              {/* 4 Key Benchmark Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-1">
                  <div className="text-[11px] font-bold text-gray-500">امتیاز وفاداری (NPS)</div>
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`text-xl font-black font-mono tabular-nums ${
                        report.npsScore >= 9
                          ? 'text-emerald-600'
                          : report.npsScore >= 7
                            ? 'text-amber-600'
                            : 'text-rose-600'
                      }`}
                    >
                      {report.npsScore}/10
                    </span>
                    <span className="text-[11px] font-bold text-gray-600 dark:text-gray-300">
                      ({report.npsCategory === 'promoter' ? 'مروج' : report.npsCategory === 'passive' ? 'خنثی' : 'ناراضی'})
                    </span>
                  </div>
                </div>

                <div className="bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-1">
                  <div className="text-[11px] font-bold text-gray-500">میانگین CSAT / سهولت CES</div>
                  <div className="text-lg font-black font-mono tabular-nums text-gray-900 dark:text-gray-100">
                    {report.csatAvg}/5 <span className="text-gray-400 font-normal">|</span> {report.cesScore}/5
                  </div>
                </div>

                <div className="bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-1">
                  <div className="text-[11px] font-bold text-gray-500">مقایسه با کل مشتریان (نرم)</div>
                  <div className="flex items-center gap-1.5 text-sm font-black font-mono tabular-nums">
                    {report.cohortDeltaCx !== null ? (
                      <>
                        {report.cohortDeltaCx > 0 ? (
                          <ArrowUpRight size={15} className="text-emerald-600" />
                        ) : report.cohortDeltaCx < 0 ? (
                          <ArrowDownRight size={15} className="text-rose-600" />
                        ) : (
                          <Minus size={15} className="text-gray-400" />
                        )}
                        <span
                          className={
                            report.cohortDeltaCx > 0
                              ? 'text-emerald-600'
                              : report.cohortDeltaCx < 0
                                ? 'text-rose-600'
                                : 'text-gray-700 dark:text-gray-200'
                          }
                        >
                          {report.cohortDeltaCx > 0 ? `+${report.cohortDeltaCx}` : report.cohortDeltaCx}
                        </span>
                        <span className="text-[11px] font-normal text-gray-500">
                          (میانگین {report.cohortMeanCxIndex})
                        </span>
                      </>
                    ) : (
                      <span className="text-xs text-gray-500">-</span>
                    )}
                  </div>
                </div>

                <div className="bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-1">
                  <div className="text-[11px] font-bold text-gray-500">رتبه صدکی و Z-Score</div>
                  <div className="text-sm font-black font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                    {report.cohortPercentileCx !== null ? `صدک ${report.cohortPercentileCx}٪` : 'نیازمند ≥۳ نظر'}
                    {report.cohortZScoreCx !== null ? ` • Z=${report.cohortZScoreCx}` : ''}
                  </div>
                </div>
              </div>

              {/* Section A: Causal Root Cause Explanation */}
              <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 dark:border-gray-800 pb-3">
                  <h4 className="text-xs sm:text-sm font-black text-gray-900 dark:text-gray-100 flex items-center gap-2">
                    <Sparkles size={16} className="text-indigo-600" />
                    <span>تحلیل علّی: چرا این نظر خوب یا بد بوده است؟</span>
                  </h4>
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">{report.statisticalReliabilityNote}</span>
                </div>

                {/* Primary Cause Headline */}
                <div className="rounded-lg bg-slate-50 dark:bg-gray-800/60 border border-slate-200 dark:border-gray-700 p-3 space-y-1.5">
                  <div className="text-xs font-black text-gray-900 dark:text-gray-100">
                    {report.rootCauseAnalysis.primaryCauseTitle}
                  </div>
                  <div className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                    <b>بررسی سازگاری CSAT و NPS ({report.rootCauseAnalysis.consistencyCheck.title}):</b>{' '}
                    {report.rootCauseAnalysis.consistencyCheck.explanation}
                  </div>
                </div>

                {/* Priority Mismatch Alerts */}
                {report.rootCauseAnalysis.priorityMismatchAlerts.length > 0 && (
                  <div className="space-y-2">
                    {report.rootCauseAnalysis.priorityMismatchAlerts.map((al, i) => (
                      <div
                        key={i}
                        className="rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 p-3 flex items-start gap-2.5 text-xs"
                      >
                        <AlertTriangle size={16} className="text-rose-600 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <div className="font-black text-rose-800 dark:text-rose-200">
                            هشدار تناقض استراتژیک با معیار انتخاب مشتری ({al.buyingDriver} ← امتیاز واقعی {al.actualScoreText})
                          </div>
                          <div className="text-[11px] text-rose-700 dark:text-rose-300 leading-relaxed">{al.explanation}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Two Columns: Positive Drivers vs Negative Deficit Attribution */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="border border-emerald-200/80 dark:border-emerald-900/50 rounded-xl p-3.5 space-y-2.5">
                    <div className="text-xs font-black text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 size={15} />
                      <span>نقاط قوت و عوامل رضایت‌بخش</span>
                    </div>
                    {report.rootCauseAnalysis.positiveDrivers.length === 0 ? (
                      <p className="text-[11px] text-gray-500">هیچ بُعدی در سطح ≥۷۵٪ ثبت نشده است.</p>
                    ) : (
                      <div className="space-y-2">
                        {report.rootCauseAnalysis.positiveDrivers.map((p, idx) => (
                          <div key={idx} className="border-b last:border-b-0 border-gray-100 dark:border-gray-800 pb-2 last:pb-0">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold text-gray-800 dark:text-gray-100">{p.label}</span>
                              <span className="font-mono font-bold text-emerald-600 tabular-nums">{p.scoreText}</span>
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">{p.impactNote}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border border-rose-200/80 dark:border-rose-900/50 rounded-xl p-3.5 space-y-2.5">
                    <div className="text-xs font-black text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle size={15} />
                      <span>تجزیه سهم عوامل در افت امتیاز (Deficit Attribution)</span>
                    </div>
                    {report.rootCauseAnalysis.negativeDrivers.length === 0 ? (
                      <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-bold">
                        نقصی ثبت نشده است؛ مشتری در همه شاخص‌های مستقل نمره ۱۰۰٪ کامل داده است.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {report.rootCauseAnalysis.negativeDrivers.map((n, idx) => (
                          <div key={idx} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-bold text-gray-800 dark:text-gray-100">{n.label}</span>
                              <span className="font-mono font-bold text-rose-600 tabular-nums">
                                {n.scoreText} • {n.shareOfLossPct}٪ سهم از افت
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                              <div
                                className="h-full bg-rose-500 rounded-full"
                                style={{ width: `${Math.min(100, Math.max(4, n.shareOfLossPct))}%` }}
                              />
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400">{n.gapNote}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Section B: Dimension Benchmark Table (Desktop) + Cards (Mobile/Android) */}
              <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-5 space-y-3">
                <h4 className="text-xs sm:text-sm font-black text-gray-900 dark:text-gray-100">
                  جدول تراز آماری ابعاد ارزیابی در مقایسه با جامعه مشتریان
                </h4>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-800 text-gray-500">
                        <th className="py-2.5 px-3 font-bold">بُعد ارزیابی</th>
                        <th className="py-2.5 px-3 font-bold text-center">وزن در CX</th>
                        <th className="py-2.5 px-3 font-bold text-center">نمره مشتری</th>
                        <th className="py-2.5 px-3 font-bold text-center">امتیاز نرمال (۱۰۰)</th>
                        <th className="py-2.5 px-3 font-bold text-center">میانگین کل</th>
                        <th className="py-2.5 px-3 font-bold text-center">اختلاف با کل</th>
                        <th className="py-2.5 px-3 font-bold text-center">Z-Score / صدک</th>
                        <th className="py-2.5 px-3 font-bold text-center">سهم از افت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {report.dimensions.map(dim => (
                        <tr key={dim.key} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/30">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-gray-800 dark:text-gray-100">{dim.label}</div>
                            {dim.measurementMode !== 'direct' && (
                              <div className="text-[10px] text-gray-400">
                                {dim.measurementMode === 'combined_in_bot'
                                  ? 'تجمیع‌شده در سوال ۲ ربات'
                                  : 'میانگین مشتق‌شده در جریان ربات'}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums text-gray-500">
                            {dim.weightPct > 0 ? `${dim.weightPct}٪` : 'اطلاعاتی'}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums">
                            {dim.rawValue}/{dim.maxScale}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums">
                            <span
                              className={
                                dim.status === 'strength'
                                  ? 'text-emerald-600'
                                  : dim.status === 'critical'
                                    ? 'text-rose-600'
                                    : dim.status === 'weakness'
                                      ? 'text-amber-600'
                                      : 'text-gray-700 dark:text-gray-200'
                              }
                            >
                              {dim.normalizedScore}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums text-gray-500">
                            {dim.cohortMeanRaw !== null ? `${dim.cohortMeanRaw}/${dim.maxScale}` : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums">
                            {dim.deltaRaw !== null ? (
                              <span className={dim.deltaRaw > 0 ? 'text-emerald-600' : dim.deltaRaw < 0 ? 'text-rose-600' : 'text-gray-400'}>
                                {dim.deltaRaw > 0 ? `+${dim.deltaRaw}` : dim.deltaRaw}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums text-gray-500">
                            {dim.zScore !== null ? `Z=${dim.zScore}` : '-'}
                            {dim.percentileRank !== null ? ` (${dim.percentileRank}٪)` : ''}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums text-rose-600">
                            {dim.shareOfLossPct > 0 ? `${dim.shareOfLossPct}٪` : '-'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Android Dimension Cards */}
                <div className="md:hidden space-y-2">
                  {report.dimensions.map(dim => (
                    <div
                      key={dim.key}
                      className="border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-gray-900 dark:text-gray-100">{dim.label}</span>
                        <span className="font-mono font-black tabular-nums">
                          {dim.rawValue}/{dim.maxScale} ({dim.normalizedScore}٪)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-gray-500">
                        <span>
                          وزن: {dim.weightPct > 0 ? `${dim.weightPct}٪` : 'اطلاعاتی'} • میانگین: {dim.cohortMeanRaw ?? '-'}
                        </span>
                        {dim.shareOfLossPct > 0 && (
                          <span className="text-rose-600 font-bold">سهم افت: {dim.shareOfLossPct}٪</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Section C: Qualitative Comment + Themes + Historical Trend + Context */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
                  <h4 className="text-xs sm:text-sm font-black text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                    <FileText size={15} className="text-indigo-600" />
                    <span>شواهد متنی، مضامین کلیدی و پروفایل بازاریابی</span>
                  </h4>

                  <div className="rounded-lg bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 p-3 text-xs space-y-1.5">
                    <div className="text-[11px] font-bold text-gray-500">متن نظر ثبت‌شده مشتری:</div>
                    <p className="font-bold text-gray-800 dark:text-gray-100 leading-relaxed">
                      {report.qualitativeAnalysis.comment || 'مشتری توضیح متنی اضافه‌ای ثبت نکرده است.'}
                    </p>
                    {report.qualitativeAnalysis.competitorBenchmark && (
                      <div className="pt-1 border-t border-gray-200 dark:border-gray-700 text-[11px] text-gray-600 dark:text-gray-300">
                        <b>مقایسه با رقبا:</b> {report.qualitativeAnalysis.competitorBenchmark}
                      </div>
                    )}
                  </div>

                  {report.qualitativeAnalysis.extractedThemes.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-gray-500">موضوعات استخراج‌شده از متن:</div>
                      <div className="space-y-1">
                        {report.qualitativeAnalysis.extractedThemes.map(th => (
                          <div
                            key={th.themeId}
                            className={`text-xs rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 ${
                              th.polarity === 'positive'
                                ? 'border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                : 'border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            <span className="font-bold">{th.label}</span>
                            <span className="text-[10px] opacity-75">کلیدواژه: {th.matchedKeywords.join('، ')}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2">
                      <div className="text-gray-400">معیار اصلی خرید</div>
                      <div className="font-bold text-gray-800 dark:text-gray-100 mt-0.5">
                        {report.qualitativeAnalysis.marketingProfile.topBuyingDriver || '-'}
                      </div>
                    </div>
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2">
                      <div className="text-gray-400">حساسیت قیمتی</div>
                      <div className="font-bold text-gray-800 dark:text-gray-100 mt-0.5">
                        {report.qualitativeAnalysis.marketingProfile.priceSensitivity || '-'}
                      </div>
                    </div>
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2">
                      <div className="text-gray-400">مصرف ماهانه</div>
                      <div className="font-bold text-gray-800 dark:text-gray-100 mt-0.5">
                        {report.qualitativeAnalysis.marketingProfile.monthlyVolumeBracket || '-'}
                      </div>
                    </div>
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2">
                      <div className="text-gray-400">قصد خرید مجدد</div>
                      <div className="font-bold text-gray-800 dark:text-gray-100 mt-0.5">
                        {report.qualitativeAnalysis.marketingProfile.repurchaseIntent || '-'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Trend, Shipment Context & Action Plan */}
                <div className="space-y-4">
                  <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-2">
                    <h4 className="text-xs font-black text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                      <TrendingUp size={15} className="text-indigo-600" />
                      <span>روند تاریخی تجربه این مشتری</span>
                    </h4>
                    <p className="text-xs font-bold text-gray-700 dark:text-gray-200 leading-relaxed">
                      {report.historicalTrend.summary}
                    </p>
                    {report.historicalTrend.previousCount > 0 && (
                      <div className="text-[11px] font-mono tabular-nums text-gray-500">
                        سابقه قبلی: {report.historicalTrend.previousCount} نظر • CX قبلی: {report.historicalTrend.previousCxIndex} • NPS قبلی: {report.historicalTrend.previousNps}
                      </div>
                    )}
                  </div>

                  {report.linkedContext.permitSummary && (
                    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-2">
                      <h4 className="text-xs font-black text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                        <Truck size={15} className="text-amber-600" />
                        <span>مشخصات محموله مرتبط (حواله #{report.linkedContext.permitSummary.permitNumber})</span>
                      </h4>
                      <div className="grid grid-cols-2 gap-1.5 text-[11px] text-gray-600 dark:text-gray-300">
                        <div>کالا: <b>{report.linkedContext.permitSummary.goodsSummary || '-'}</b></div>
                        <div>راننده: <b>{report.linkedContext.permitSummary.driverName || '-'}</b></div>
                        <div className="font-mono tabular-nums">
                          تعداد/وزن: <b>{report.linkedContext.permitSummary.totalCartons || 0} کارتن ({report.linkedContext.permitSummary.totalWeight || 0} ک‌گ)</b>
                        </div>
                        <div className="font-mono tabular-nums">
                          مبلغ فاکتور: <b>{formatRial(report.linkedContext.permitSummary.invoiceAmount)}</b>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-2.5">
                    <h4 className="text-xs font-black text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                      <ClipboardCheck size={15} className="text-emerald-600" />
                      <span>برنامه اقدام پیشنهادی به تفکیک واحد</span>
                    </h4>
                    <div className="space-y-2">
                      {report.recommendedActions.map((act, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 p-2.5 space-y-1 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-black text-indigo-700 dark:text-indigo-300">{act.unit}</span>
                            <span
                              className={`text-[10px] font-black ${
                                act.urgency === 'immediate'
                                  ? 'text-rose-600'
                                  : act.urgency === 'short_term'
                                    ? 'text-amber-600'
                                    : 'text-emerald-600'
                              }`}
                            >
                              {act.urgency === 'immediate' ? 'اقدام فوری (۲۴ ساعته)' : act.urgency === 'short_term' ? 'بهبود کوتاه‌مدت' : 'نگهداشت و توسعه'}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-700 dark:text-gray-200 leading-relaxed">{act.action}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
