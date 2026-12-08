import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart3,
  RefreshCw,
  Award,
  Users,
  TrendingUp,
  Send,
  Search,
  CheckCircle2,
  AlertTriangle,
  Bot,
  MessageSquare,
  FileText,
  X,
  Plus,
  Minus,
  Megaphone,
  Target,
  Activity,
  Printer,
  Download,
  Loader2
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import {
  Customer360Profile,
  CustomerFeedback,
  KeyDriverMetric,
  LoyaltyLedgerEntry,
  MarketingCampaignRecord
} from '../../types';
import { SurveyScientificReportModal } from './SurveyScientificReportModal';
import {
  buildMarketingAnalyticsPrintHtml,
  exportCrmPdfReport,
  isDissatisfiedFeedback,
  MarketingAnalyticsPrintData,
  printCrmHtmlReport
} from '../../utils/crmReportPrint';

interface BreakdownRow {
  label: string;
  count: number;
  sharePct: number;
  avgNps: number;
  promoters: number;
  detractors: number;
}

interface MarketingAnalyticsResponse {
  success: boolean;
  taxonomy: {
    discoveryChannels: string[];
    buyingDrivers: string[];
    priceSensitivities: string[];
    repurchaseIntents: string[];
    monthlyVolumeBrackets: Array<{ label: string; midpointTons: number }>;
    interestedProducts: string[];
  };
  sampleValidity: {
    totalFeedbacks: number;
    totalInvitesSent: number;
    openedInvites: number;
    completedInvites: number;
    responseRatePct: number;
    botConversionRatePct: number;
    marginOfError95Pct: number | null;
    validityLabel: string;
  };
  nps: {
    unweightedNps: number;
    revenueWeightedNps: number;
    promoters: number;
    passives: number;
    detractors: number;
    promoterPct: number;
    passivePct: number;
    detractorPct: number;
  };
  csat: {
    overall: number;
    quality: number;
    delivery: number;
    courtesy: number;
    support: number;
    cesAvg: number;
  };
  funnel: {
    invitesSent: number;
    botOpened: number;
    surveysCompleted: number;
    autoTicketsCreated: number;
    autoTicketsResolved: number;
  };
  discoveryBreakdown: BreakdownRow[];
  buyingDriversBreakdown: BreakdownRow[];
  priceSensitivityBreakdown: BreakdownRow[];
  repurchaseBreakdown: BreakdownRow[];
  volumeForecastBreakdown: BreakdownRow[];
  productOpportunityBreakdown: BreakdownRow[];
  sourceBreakdown: BreakdownRow[];
  estimatedMonthlyTons: number;
  keyDriversAnalysis?: KeyDriverMetric[];
  recentFeedbacks: CustomerFeedback[];
  customer360: Customer360Profile[];
  campaigns: MarketingCampaignRecord[];
  loyaltySummary: {
    totalMembers: number;
    totalPointsIssued: number;
    botConnectedCount: number;
  };
}

interface Customer360DetailResponse {
  success: boolean;
  profile: Customer360Profile;
  feedbacks: CustomerFeedback[];
  ledger: LoyaltyLedgerEntry[];
  tickets: any[];
  permits: any[];
}

interface Props {
  mode: 'analytics' | 'loyalty_360';
}

export const MarketingAnalyticsPanel: React.FC<Props> = ({ mode }) => {
  const [data, setData] = useState<MarketingAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [feedbackFilterMode, setFeedbackFilterMode] = useState<'all' | 'dissatisfied'>('all');
  const [exportingReportKey, setExportingReportKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Analytics filters
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [channelFilter, setChannelFilter] = useState<string>('');
  const [productFilter, setProductFilter] = useState<string>('');

  // Loyalty & Customer 360 filters
  const [segmentFilter, setSegmentFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Customer 360 Drawer / Modal
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailData, setDetailData] = useState<Customer360DetailResponse | null>(null);
  const [adjustPoints, setAdjustPoints] = useState<string>('50');
  const [adjustType, setAdjustType] = useState<'MANUAL_ADJUST' | 'REWARD_REDEEM'>('MANUAL_ADJUST');
  const [adjustNote, setAdjustNote] = useState<string>('');
  const [adjustSaving, setAdjustSaving] = useState<boolean>(false);
  const [adjustFeedback, setAdjustFeedback] = useState<string>('');
  const [selectedFeedbackId, setSelectedFeedbackId] = useState<string | null>(null);

  // Campaign Launcher Modal
  const [campaignOpen, setCampaignOpen] = useState<boolean>(false);
  const [campTitle, setCampTitle] = useState<string>('پیشنهاد ویژه اعضای باشگاه مشتریان');
  const [campSegment, setCampSegment] = useState<string>('promoters');
  const [campPlatform, setCampPlatform] = useState<string>('all');
  const [campProduct, setCampProduct] = useState<string>('');
  const [campMessage, setCampMessage] = useState<string>(
    'سلام {name} عزیز 🌟\nسطح فعلی شما در باشگاه مشتریان لپان بافت: *{tier}* ({points} امتیاز)\n\nبرای اطلاع از موجودی جدید، دریافت PDF فاکتورها و ثبت سفارش اولویت‌دار وارد ربات شوید:\n{botLink}'
  );
  const [campSending, setCampSending] = useState<boolean>(false);
  const [campResult, setCampResult] = useState<string>('');

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams();
      if (sourceFilter) qs.set('source', sourceFilter);
      if (channelFilter) qs.set('channel', channelFilter);
      if (productFilter) qs.set('product', productFilter);
      const q = qs.toString();
      const res = await apiCall<MarketingAnalyticsResponse>(`/crm/marketing-analytics${q ? `?${q}` : ''}`);
      if (res?.success) {
        setData(res);
      } else {
        setErrorMsg('پاسخ نامعتبر از سرور بازاریابی دریافت شد.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'خطا در دریافت آمار دیجیتال مارکتینگ و باشگاه مشتریان');
    } finally {
      setLoading(false);
    }
  }, [sourceFilter, channelFilter, productFilter]);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  const openCustomer360 = async (customerKey: string) => {
    setActiveKey(customerKey);
    setDetailLoading(true);
    setDetailData(null);
    setAdjustFeedback('');
    try {
      const res = await apiCall<Customer360DetailResponse>(`/crm/customer-360/${encodeURIComponent(customerKey)}`);
      if (res?.success) {
        setDetailData(res);
      }
    } catch {
      setAdjustFeedback('خطا در بارگذاری جزئیات پروفایل ۳۶۰');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleAdjustPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailData?.profile || adjustSaving) return;
    const rawNum = Number(adjustPoints);
    if (!Number.isFinite(rawNum) || rawNum <= 0) {
      setAdjustFeedback('مقدار امتیاز باید عدد مثبت باشد.');
      return;
    }
    const signedPoints = adjustType === 'REWARD_REDEEM' ? -Math.abs(rawNum) : Math.abs(rawNum);
    setAdjustSaving(true);
    setAdjustFeedback('');
    try {
      const res = await apiCall<{ success: boolean }>('/crm/loyalty/adjust', 'POST', {
        customerKey: detailData.profile.customerKey,
        customerName: detailData.profile.name,
        customerPhone: detailData.profile.mobile,
        accountCode: detailData.profile.accountCode,
        eventType: adjustType,
        points: signedPoints,
        note: adjustNote.trim() || (adjustType === 'REWARD_REDEEM' ? 'استفاده از امتیاز جایزه باشگاه' : 'تعدیل دستی امتیاز')
      });
      if (res?.success) {
        setAdjustNote('');
        setAdjustFeedback('امتیاز با موفقیت در دفترکل ثبت شد.');
        await Promise.all([openCustomer360(detailData.profile.customerKey), fetchAnalytics()]);
      }
    } catch (err: any) {
      setAdjustFeedback(err?.message || 'خطا در ثبت امتیاز');
    } finally {
      setAdjustSaving(false);
    }
  };

  const handleSendCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campMessage.trim() || campSending) return;
    setCampSending(true);
    setCampResult('');
    try {
      const res = await apiCall<{ success: boolean; sentCount: number; recipientCount: number }>(
        '/crm/campaigns/send',
        'POST',
        {
          title: campTitle.trim(),
          segment: campSegment,
          platform: campPlatform,
          productFilter: campSegment === 'product_interest' ? campProduct : '',
          message: campMessage.trim()
        }
      );
      if (res?.success) {
        setCampResult(`کمپین به ${res.sentCount} مشتری فعال (از ${res.recipientCount} مخاطب واجد شرایط) ارسال شد.`);
        await fetchAnalytics();
      }
    } catch (err: any) {
      setCampResult(err?.message || 'خطا در ارسال کمپین');
    } finally {
      setCampSending(false);
    }
  };

  const renderBreakdownPanel = (title: string, rows: BreakdownRow[], emptyText: string) => (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-2.5">
        <h4 className="text-xs sm:text-sm font-black text-gray-800 dark:text-gray-100">{title}</h4>
        <span className="text-[11px] font-mono text-gray-400 tabular-nums">{rows.length} مورد</span>
      </div>
      {rows.length === 0 ? (
        <div className="py-6 text-center text-xs text-gray-400">{emptyText}</div>
      ) : (
        <div className="space-y-2.5">
          {rows.map(r => (
            <div key={r.label} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-gray-700 dark:text-gray-200 truncate">{r.label}</span>
                <span className="font-mono text-[11px] text-gray-500 dark:text-gray-400 tabular-nums shrink-0">
                  {r.count} پاسخ ({r.sharePct}٪) • NPS {r.avgNps}
                </span>
              </div>
              <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-500 rounded-full"
                  style={{ width: `${Math.min(100, Math.max(4, r.sharePct))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-28 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 animate-pulse p-4" />
          ))}
        </div>
        <div className="h-64 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 animate-pulse" />
      </div>
    );
  }

  if (errorMsg && !data) {
    return (
      <div className="bg-white dark:bg-gray-900 border border-rose-200 dark:border-rose-900/60 rounded-xl p-6 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
        <p className="text-sm font-bold text-rose-600 dark:text-rose-400">{errorMsg}</p>
        <button
          type="button"
          onClick={fetchAnalytics}
          className="min-h-[42px] px-4 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer"
        >
          تلاش مجدد
        </button>
      </div>
    );
  }

  const sv = data?.sampleValidity;
  const nps = data?.nps;
  const csat = data?.csat;
  const funnel = data?.funnel;

  const dissatisfiedFeedbacks = (data?.recentFeedbacks || []).filter(fb =>
    isDissatisfiedFeedback({
      npsScore: fb.npsScore,
      csatAvg: fb.csatAvg,
      diagnosis: { severity: fb._diagnosticSummary?.verdictTier === 'critical' ? 'critical' : undefined }
    })
  );

  const visibleRecentFeedbacks = feedbackFilterMode === 'dissatisfied'
    ? dissatisfiedFeedbacks
    : (data?.recentFeedbacks || []);

  const buildAnalyticsPrintPayload = (): MarketingAnalyticsPrintData | null => {
    if (!data) return null;
    const totalFeedbacks = data.sampleValidity?.totalFeedbacks ?? data.recentFeedbacks.length;
    const avgNps = data.recentFeedbacks.length > 0
      ? Number(
          (
            data.recentFeedbacks.reduce((s, f) => s + Number(f.npsScore || 0), 0) /
            data.recentFeedbacks.length
          ).toFixed(1)
        )
      : 0;

    // Aggregate top dissatisfaction reasons from dissatisfied feedbacks
    const reasonMap = new Map<string, number>();
    dissatisfiedFeedbacks.forEach(fb => {
      const reason = fb._diagnosticSummary?.primaryReason || fb.comment?.slice(0, 60) || 'امتیاز پایین رضایت / وفاداری';
      reasonMap.set(reason, (reasonMap.get(reason) || 0) + 1);
    });
    const topDissatisfactionDrivers = Array.from(reasonMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([reason, count]) => ({
        reason,
        count,
        pct: dissatisfiedFeedbacks.length > 0 ? Math.round((count / dissatisfiedFeedbacks.length) * 100) : 0
      }));

    const ratingsBreakdown = (data.keyDriversAnalysis && data.keyDriversAnalysis.length > 0)
      ? data.keyDriversAnalysis.map(kd => ({
          key: kd.key,
          label: kd.label,
          avg: kd.meanScore,
          count: totalFeedbacks
        }))
      : [
          { key: 'quality', label: 'کیفیت محصول و بسته‌بندی', avg: data.csat?.quality ?? 0, count: totalFeedbacks },
          { key: 'delivery', label: 'سرعت و دقت ارسال', avg: data.csat?.delivery ?? 0, count: totalFeedbacks },
          { key: 'courtesy', label: 'برخورد راننده و تحویل', avg: data.csat?.courtesy ?? 0, count: totalFeedbacks },
          { key: 'support', label: 'پاسخ‌گویی و پشتیبانی', avg: data.csat?.support ?? 0, count: totalFeedbacks },
          { key: 'ces', label: 'سهولت فرآیند خرید (CES)', avg: data.csat?.cesAvg ?? 0, count: totalFeedbacks }
        ];

    return {
      summary: {
        totalCustomers: data.customer360?.length || data.loyaltySummary?.totalMembers || 0,
        botMembers: data.loyaltySummary?.botConnectedCount || 0,
        totalFeedbacks,
        avgNps,
        avgCsat: data.csat?.overall ?? 0,
        npsScore: data.nps?.unweightedNps ?? 0,
        promoters: data.nps?.promoters ?? 0,
        passives: data.nps?.passives ?? 0,
        detractors: data.nps?.detractors ?? 0,
        promoterPct: data.nps?.promoterPct ?? 0,
        detractorPct: data.nps?.detractorPct ?? 0,
        autoRecoveryTickets: data.funnel?.autoTicketsCreated ?? 0,
        totalLoyaltyPoints: data.loyaltySummary?.totalPointsIssued ?? 0
      },
      ratingsBreakdown,
      scientificOverview: {
        topDissatisfactionDrivers
      },
      productDemand: (data.productOpportunityBreakdown || []).map(p => ({
        product: p.label,
        count: p.count
      })),
      recentFeedbacks: (data.recentFeedbacks || []).map(fb => ({
        id: fb.id,
        customerName: fb.customerName,
        customerPhone: fb.customerPhone || '',
        permitNumber: fb.permitNumber,
        npsScore: fb.npsScore,
        csatAvg: fb.csatAvg,
        comment: fb.comment,
        source: fb.source,
        createdAt: fb.submittedAt ? new Date(fb.submittedAt).getTime() : Date.now(),
        diagnosis: fb._diagnosticSummary
          ? {
              compositeCxIndex: fb._diagnosticSummary.compositeCxIndex,
              severity: fb._diagnosticSummary.verdictTier === 'critical' ? 'critical' : fb._diagnosticSummary.verdictTier === 'borderline' ? 'high' : 'normal',
              severityLabel: fb._diagnosticSummary.verdictLabel,
              primaryReason: fb._diagnosticSummary.primaryReason
            }
          : undefined
      }))
    };
  };

  const handleExportAnalyticsReport = async (reportMode: 'full' | 'dissatisfaction', action: 'print' | 'pdf') => {
    const payload = buildAnalyticsPrintPayload();
    if (!payload) return;
    const key = `${reportMode}_${action}`;
    setExportingReportKey(key);
    try {
      const filtersParts = [
        sourceFilter && `مبدا: ${sourceFilter}`,
        channelFilter && `کانال: ${channelFilter}`,
        productFilter && `محصول: ${productFilter}`
      ].filter(Boolean);
      const html = buildMarketingAnalyticsPrintHtml(payload, {
        mode: reportMode,
        filtersLabel: filtersParts.length > 0 ? filtersParts.join(' • ') : undefined
      });
      const baseName = reportMode === 'dissatisfaction'
        ? 'Customer_Dissatisfaction_Report'
        : 'Survey_Analytics_Executive_Report';
      if (action === 'pdf') {
        await exportCrmPdfReport(html, `${baseName}.pdf`, 'portrait');
      } else {
        await printCrmHtmlReport(html, baseName, 'portrait');
      }
    } finally {
      setExportingReportKey(null);
    }
  };

  const filteredCustomers = (data?.customer360 || []).filter(c => {
    if (segmentFilter !== 'all' && c.segment !== segmentFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      String(c.name || '').toLowerCase().includes(q) ||
      String(c.mobile || '').toLowerCase().includes(q) ||
      String(c.accountCode || '').toLowerCase().includes(q) ||
      String(c.loyaltyTier || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
            {mode === 'analytics' ? <BarChart3 size={20} /> : <Award size={20} />}
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-gray-900 dark:text-gray-100">
              {mode === 'analytics'
                ? 'هوش تجاری دیجیتال مارکتینگ و تحلیل جامعه آماری مشتریان'
                : 'باشگاه مشتریان، پروفایل جامع ۳۶۰ و کمپین‌های هدفمند بات'}
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">
              {sv ? `${sv.validityLabel} • نمونه: ${sv.totalFeedbacks} پاسخ` : ''}
              {sv?.marginOfError95Pct !== null && sv?.marginOfError95Pct !== undefined
                ? ` • حاشیه خطای ۹۵٪: ±${sv.marginOfError95Pct}٪`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'analytics' ? (
            <>
              <select
                value={sourceFilter}
                onChange={e => setSourceFilter(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-800 dark:text-gray-100"
              >
                <option value="">همه مبادی ثبت</option>
                <option value="telegram_bot">بات تلگرام</option>
                <option value="bale_bot">بات بله</option>
                <option value="web_portal">فرم وب</option>
              </select>
              <select
                value={channelFilter}
                onChange={e => setChannelFilter(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-800 dark:text-gray-100"
              >
                <option value="">همه کانال‌های آشنایی</option>
                {(data?.taxonomy.discoveryChannels || []).map(ch => (
                  <option key={ch} value={ch}>{ch}</option>
                ))}
              </select>
              <select
                value={productFilter}
                onChange={e => setProductFilter(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-800 dark:text-gray-100"
              >
                <option value="">همه محصولات مورد نیاز</option>
                {(data?.taxonomy.interestedProducts || []).map(pr => (
                  <option key={pr} value={pr}>{pr}</option>
                ))}
              </select>

              {data && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={exportingReportKey !== null}
                    onClick={() => handleExportAnalyticsReport('full', 'print')}
                    className="min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    title="چاپ گزارش جامع نظرسنجی"
                  >
                    {exportingReportKey === 'full_print' ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                    <span>چاپ نظرسنجی</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingReportKey !== null}
                    onClick={() => handleExportAnalyticsReport('full', 'pdf')}
                    className="min-h-[40px] px-3 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-200 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    title="خروجی PDF گزارش جامع نظرسنجی"
                  >
                    {exportingReportKey === 'full_pdf' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                    <span>PDF نظرسنجی</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingReportKey !== null}
                    onClick={() => handleExportAnalyticsReport('dissatisfaction', 'print')}
                    className="min-h-[40px] px-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-800 dark:text-rose-200 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    title="چاپ گزارش تخصصی نارضایتی مشتریان"
                  >
                    {exportingReportKey === 'dissatisfaction_print' ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
                    <span>چاپ نارضایتی‌ها</span>
                  </button>
                  <button
                    type="button"
                    disabled={exportingReportKey !== null}
                    onClick={() => handleExportAnalyticsReport('dissatisfaction', 'pdf')}
                    className="min-h-[40px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    title="خروجی PDF گزارش تخصصی نارضایتی مشتریان"
                  >
                    {exportingReportKey === 'dissatisfaction_pdf' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                    <span>PDF نارضایتی‌ها ({dissatisfiedFeedbacks.length})</span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCampResult('');
                setCampaignOpen(true);
              }}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Megaphone size={16} />
              <span>ارسال کمپین هدفمند به بات</span>
            </button>
          )}

          <button
            type="button"
            onClick={fetchAnalytics}
            disabled={loading}
            className="min-h-[40px] min-w-[40px] p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-50 flex items-center justify-center cursor-pointer"
            title="بروزرسانی داده‌ها"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* ANALYTICS MODE */}
      {mode === 'analytics' && data && (
        <>
          {/* Primary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-1.5">
              <div className="text-xs font-bold text-gray-500 flex items-center justify-between">
                <span>شاخص خالص مروجان (NPS)</span>
                <Target size={15} className="text-indigo-500" />
              </div>
              <div className="flex items-baseline gap-3">
                <span className={`text-2xl font-black font-mono tabular-nums ${(nps?.unweightedNps || 0) >= 30 ? 'text-emerald-600' : (nps?.unweightedNps || 0) >= 0 ? 'text-amber-600' : 'text-rose-600'}`}>
                  {nps?.unweightedNps ?? 0}
                </span>
                <span className="text-xs text-gray-500 font-mono tabular-nums">
                  وزن‌دار مالی: {nps?.revenueWeightedNps ?? 0}
                </span>
              </div>
              <div className="text-[11px] text-gray-500 font-mono tabular-nums">
                مروج {nps?.promoterPct}% • خنثی {nps?.passivePct}% • ناراضی {nps?.detractorPct}%
              </div>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-1.5">
              <div className="text-xs font-bold text-gray-500 flex items-center justify-between">
                <span>رضایت (CSAT) و سهولت (CES)</span>
                <Activity size={15} className="text-emerald-500" />
              </div>
              <div className="flex items-baseline gap-3">
                <span className="text-2xl font-black font-mono tabular-nums text-emerald-600">
                  {csat?.overall ?? 0}/5
                </span>
                <span className="text-xs text-gray-500 font-mono tabular-nums">
                  سهولت خرید: {csat?.cesAvg ?? 0}/5
                </span>
              </div>
              <div className="text-[11px] text-gray-500 font-mono tabular-nums">
                کیفیت {csat?.quality} • تحویل {csat?.delivery} • پشتیبانی {csat?.support}
              </div>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-1.5">
              <div className="text-xs font-bold text-gray-500 flex items-center justify-between">
                <span>نرخ پاسخ و تبدیل ورود به بات</span>
                <Bot size={15} className="text-sky-500" />
              </div>
              <div className="flex items-baseline gap-3">
                <span className="text-2xl font-black font-mono tabular-nums text-sky-600">
                  {sv?.responseRatePct ?? 0}٪
                </span>
                <span className="text-xs text-gray-500 font-mono tabular-nums">
                  بازکردن لینک: {sv?.botConversionRatePct ?? 0}٪
                </span>
              </div>
              <div className="text-[11px] text-gray-500 font-mono tabular-nums">
                {sv?.completedInvites}/{sv?.totalInvitesSent} دعوت‌نامه • عضو ربات: {data.loyaltySummary.botConnectedCount}
              </div>
            </div>

            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-1.5">
              <div className="text-xs font-bold text-gray-500 flex items-center justify-between">
                <span>پتانسیل تقاضای ماهانه بازار</span>
                <TrendingUp size={15} className="text-amber-500" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-black font-mono tabular-nums text-amber-600">
                  {data.estimatedMonthlyTons.toLocaleString('fa-IR')}
                </span>
                <span className="text-xs font-bold text-gray-500">تن / ماه</span>
              </div>
              <div className="text-[11px] text-gray-500 font-mono tabular-nums">
                تیکت بازیابی: {funnel?.autoTicketsCreated} ({funnel?.autoTicketsResolved} حل‌شده)
              </div>
            </div>
          </div>

          {/* Empty state if zero feedbacks */}
          {data.recentFeedbacks.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-8 text-center space-y-3">
              <BarChart3 className="w-10 h-10 text-gray-400 mx-auto" />
              <h4 className="text-sm font-black text-gray-800 dark:text-gray-100">
                هنوز پاسخی در این بازه / فیلتر ثبت نشده است
              </h4>
              <p className="text-xs text-gray-500 max-w-md mx-auto leading-relaxed">
                به‌محض خروج اولین محموله و ارسال لینک دعوت به ربات برای مشتری، نتایج CSAT، NPS و تحلیل بازار به‌صورت لحظه‌ای در این داشبورد تجمیع می‌شوند.
              </p>
              {(sourceFilter || channelFilter || productFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setSourceFilter('');
                    setChannelFilter('');
                    setProductFilter('');
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                >
                  پاک‌کردن فیلترها
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Conversion Funnel */}
              <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
                <h4 className="text-xs sm:text-sm font-black text-gray-800 dark:text-gray-100">
                  قیف تبدیل: خروج بار ← ورود به بات ← نظرسنجی ← بازیابی تیکت
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  {[
                    { label: 'اعلان خروج ارسال‌شده', val: funnel?.invitesSent ?? 0, tone: 'text-gray-800 dark:text-gray-100' },
                    { label: 'کلیک / ورود به بات', val: funnel?.botOpened ?? 0, tone: 'text-sky-600' },
                    { label: 'نظرسنجی تکمیل‌شده', val: funnel?.surveysCompleted ?? 0, tone: 'text-emerald-600' },
                    { label: 'تیکت بازیابی خودکار', val: funnel?.autoTicketsCreated ?? 0, tone: 'text-rose-600' },
                    { label: 'تیکت ناراضی حل‌شده', val: funnel?.autoTicketsResolved ?? 0, tone: 'text-indigo-600' }
                  ].map(step => (
                    <div key={step.label} className="border border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 rounded-lg p-3">
                      <div className="text-[11px] text-gray-500">{step.label}</div>
                      <div className={`text-xl font-black font-mono tabular-nums mt-1 ${step.tone}`}>
                        {step.val.toLocaleString('fa-IR')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Digital Marketing Intelligence Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {renderBreakdownPanel('کانال‌های آشنایی مشتریان (Attribution)', data.discoveryBreakdown, 'داده‌ای ثبت نشده')}
                {renderBreakdownPanel('معیارهای اصلی خرید در مقایسه با رقبا', data.buyingDriversBreakdown, 'داده‌ای ثبت نشده')}
                {renderBreakdownPanel('تقاضای محصولات جدید و مکمل (Cross-Sell)', data.productOpportunityBreakdown, 'محصولی انتخاب نشده')}
                {renderBreakdownPanel('توزیع مصرف ماهانه و حساسیت قیمتی', [...data.volumeForecastBreakdown, ...data.priceSensitivityBreakdown], 'داده‌ای ثبت نشده')}
              </div>

              {/* Key Driver Correlation Matrix (Scientific NPS Impact) */}
              <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 dark:border-gray-800 pb-2.5">
                  <div>
                    <h4 className="text-xs sm:text-sm font-black text-gray-800 dark:text-gray-100">
                      تحلیل علمی عوامل پیشران وفاداری (همبستگی آماری با NPS)
                    </h4>
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">
                      تعیین اینکه کدام عامل (کیفیت، زمان ارسال، برخورد راننده، پشتیبانی یا سهولت خرید) بیشترین اثر واقعی را بر رضایت و معرفی مشتری دارد
                    </p>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-gray-500">
                    ضریب همبستگی پیرسون (r) • نمونه: {sv?.totalFeedbacks ?? 0}
                  </span>
                </div>

                {(data.keyDriversAnalysis || []).length === 0 ? (
                  <div className="py-5 text-center text-xs text-gray-400">داده‌ای برای تحلیل همبستگی موجود نیست.</div>
                ) : (
                  <>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-xs text-right">
                        <thead>
                          <tr className="border-b border-gray-200 dark:border-gray-800 text-gray-500">
                            <th className="py-2 px-3 font-bold">بُعد عملیاتی</th>
                            <th className="py-2 px-3 font-bold text-center">میانگین (۱ تا ۵)</th>
                            <th className="py-2 px-3 font-bold text-center">انحراف معیار (σ)</th>
                            <th className="py-2 px-3 font-bold text-center">همبستگی با NPS (r)</th>
                            <th className="py-2 px-3 font-bold text-center">سهم تبیین واریانس (R²)</th>
                            <th className="py-2 px-3 font-bold text-center">جایگاه تصمیم‌گیری</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                          {(data.keyDriversAnalysis || []).map(kd => (
                            <tr key={kd.key} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/30">
                              <td className="py-2.5 px-3 font-bold text-gray-800 dark:text-gray-100">{kd.label}</td>
                              <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums">{kd.meanScore}/5</td>
                              <td className="py-2.5 px-3 text-center font-mono tabular-nums text-gray-500">{kd.stdDevScore}</td>
                              <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums">
                                {kd.pearsonRWithNps !== null ? (
                                  <span className={kd.pearsonRWithNps >= 0.4 ? 'text-indigo-600' : 'text-gray-600 dark:text-gray-300'}>
                                    {kd.pearsonRWithNps}
                                  </span>
                                ) : (
                                  <span className="text-gray-400 text-[11px]">نیازمند داده بیشتر</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                                {kd.rSquaredPct !== null ? `${kd.rSquaredPct}٪` : '-'}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <span
                                  className={`text-xs font-black ${
                                    kd.quadrant === 'critical_bottleneck'
                                      ? 'text-rose-600'
                                      : kd.quadrant === 'competitive_advantage'
                                        ? 'text-emerald-600'
                                        : kd.quadrant === 'maintain_standard'
                                          ? 'text-sky-600'
                                          : 'text-gray-500'
                                  }`}
                                >
                                  {kd.quadrantLabel}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="md:hidden space-y-2">
                      {(data.keyDriversAnalysis || []).map(kd => (
                        <div key={kd.key} className="border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-gray-900 dark:text-gray-100">{kd.label}</span>
                            <span className="font-mono font-black tabular-nums">{kd.meanScore}/5</span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-gray-500">
                            <span>r = {kd.pearsonRWithNps ?? '-'} {kd.rSquaredPct !== null ? `• R²=${kd.rSquaredPct}%` : ''}</span>
                            <span className="font-sans font-bold text-indigo-600">{kd.quadrantLabel}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Recent Surveys Log */}
              <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div>
                    <h4 className="text-xs sm:text-sm font-black text-gray-800 dark:text-gray-100">
                      {feedbackFilterMode === 'dissatisfied'
                        ? `گزارش نارضایتی مشتریان و ریشه‌یابی (${visibleRecentFeedbacks.length} مورد)`
                        : `آخرین نظرسنجی‌های ثبت‌شده و گزارش علمی هر پاسخ (${visibleRecentFeedbacks.length})`}
                    </h4>
                    <span className="text-[11px] text-gray-500">
                      برای مشاهده ریشه‌یابی علمی، چاپ یا خروجی PDF روی هر ردیف کلیک کنید
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFeedbackFilterMode('all')}
                      className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                        feedbackFilterMode === 'all'
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                      }`}
                    >
                      همه نظرات ({data.recentFeedbacks.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeedbackFilterMode('dissatisfied')}
                      className={`min-h-[34px] px-3 rounded-lg border text-xs font-black cursor-pointer ${
                        feedbackFilterMode === 'dissatisfied'
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      فقط ناراضی‌ها ({dissatisfiedFeedbacks.length})
                    </button>
                  </div>
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-800 text-gray-500">
                        <th className="py-2.5 px-3 font-bold">مشتری</th>
                        <th className="py-2.5 px-3 font-bold text-center">حواله</th>
                        <th className="py-2.5 px-3 font-bold text-center">شاخص CX / وضعیت</th>
                        <th className="py-2.5 px-3 font-bold text-center">NPS / CSAT</th>
                        <th className="py-2.5 px-3 font-bold">تشخیص علمی اولیه (علت رضایت یا افت)</th>
                        <th className="py-2.5 px-3 font-bold text-center">گزارش علمی</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {visibleRecentFeedbacks.slice(0, 35).map(fb => {
                        const diag = fb._diagnosticSummary;
                        return (
                          <tr
                            key={fb.id}
                            onClick={() => setSelectedFeedbackId(fb.id)}
                            className="hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 cursor-pointer"
                          >
                            <td className="py-2.5 px-3 font-bold text-gray-800 dark:text-gray-100">
                              <div>{fb.customerName}</div>
                              <div className="text-[11px] text-gray-400 font-mono">
                                {fb.source === 'telegram_bot' ? 'تلگرام' : fb.source === 'bale_bot' ? 'بله' : 'وب'}
                                {fb.customerPhone ? ` • ${fb.customerPhone}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono tabular-nums">#{fb.permitNumber}</td>
                            <td className="py-2.5 px-3 text-center tabular-nums">
                              {diag ? (
                                <div>
                                  <div
                                    className={`font-mono font-black ${
                                      diag.verdictTier === 'excellent'
                                        ? 'text-emerald-600'
                                        : diag.verdictTier === 'critical'
                                          ? 'text-rose-600'
                                          : diag.verdictTier === 'borderline'
                                            ? 'text-amber-600'
                                            : 'text-sky-600'
                                    }`}
                                  >
                                    {diag.compositeCxIndex}/100
                                  </div>
                                  <div className="text-[10px] text-gray-500">{diag.verdictLabel}</div>
                                </div>
                              ) : (
                                '-'
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold tabular-nums">
                              <span className={fb.npsScore >= 9 ? 'text-emerald-600' : fb.npsScore >= 7 ? 'text-amber-600' : 'text-rose-600'}>
                                NPS {fb.npsScore}
                              </span>
                              <div className="text-[10px] font-normal text-gray-500">CSAT {fb.csatAvg}/5</div>
                            </td>
                            <td className="py-2.5 px-3 text-gray-600 dark:text-gray-300 max-w-sm">
                              <div className="font-bold text-[11px] line-clamp-2">
                                {diag?.primaryReason || fb.topBuyingDriver || '-'}
                              </div>
                              {fb.comment && <div className="text-[11px] text-gray-400 truncate mt-0.5">«{fb.comment}»</div>}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  setSelectedFeedbackId(fb.id);
                                }}
                                className="min-h-[34px] px-3 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-[11px] font-black cursor-pointer"
                              >
                                ریشه‌یابی علمی
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Web / Android Cards */}
                <div className="md:hidden space-y-2.5">
                  {visibleRecentFeedbacks.slice(0, 30).map(fb => {
                    const diag = fb._diagnosticSummary;
                    return (
                      <div key={fb.id} className="border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-gray-900 dark:text-gray-100">{fb.customerName}</span>
                          <span className="font-mono font-bold tabular-nums text-indigo-600">#{fb.permitNumber}</span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-gray-500">
                          <span>NPS: {fb.npsScore}/10 • CSAT: {fb.csatAvg}/5</span>
                          {diag && (
                            <span
                              className={`font-black ${
                                diag.verdictTier === 'excellent'
                                  ? 'text-emerald-600'
                                  : diag.verdictTier === 'critical'
                                    ? 'text-rose-600'
                                    : 'text-amber-600'
                              }`}
                            >
                              CX {diag.compositeCxIndex}/100
                            </span>
                          )}
                        </div>
                        {diag?.primaryReason && (
                          <div className="text-[11px] font-bold text-gray-700 dark:text-gray-200 leading-relaxed">
                            {diag.primaryReason}
                          </div>
                        )}
                        {fb.comment && <div className="text-[11px] text-gray-500">«{fb.comment}»</div>}
                        <button
                          type="button"
                          onClick={() => setSelectedFeedbackId(fb.id)}
                          className="w-full min-h-[42px] rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Activity size={15} />
                          <span>مشاهده گزارش علمی و علت‌یابی</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {/* LOYALTY CLUB & CUSTOMER 360 MODE */}
      {mode === 'loyalty_360' && data && (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4">
              <div className="text-xs text-gray-500 font-bold">اعضای دارای امتیاز باشگاه</div>
              <div className="text-2xl font-black font-mono tabular-nums text-amber-600 mt-1">
                {data.loyaltySummary.totalMembers.toLocaleString('fa-IR')} نفر
              </div>
            </div>
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4">
              <div className="text-xs text-gray-500 font-bold">کل امتیازات صادر شده</div>
              <div className="text-2xl font-black font-mono tabular-nums text-emerald-600 mt-1">
                {data.loyaltySummary.totalPointsIssued.toLocaleString('fa-IR')} امتیاز
              </div>
            </div>
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4">
              <div className="text-xs text-gray-500 font-bold">مشتریان متصل به بات (تلگرام / بله)</div>
              <div className="text-2xl font-black font-mono tabular-nums text-sky-600 mt-1">
                {data.loyaltySummary.botConnectedCount.toLocaleString('fa-IR')} مشتری
              </div>
            </div>
          </div>

          {/* Search & Segment Filter */}
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="جستجوی نام مشتری، موبایل، کد حساب یا سطح باشگاه..."
                className="w-full min-h-[42px] pl-9 pr-3 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800 text-xs sm:text-sm outline-none focus:border-indigo-500"
              />
              <Search size={16} className="absolute left-3 top-3 text-gray-400" />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'همه' },
                { id: 'مروج وفادار', label: 'مروجان وفادار' },
                { id: 'در معرض ریزش / ناراضی', label: 'در معرض ریزش' },
                { id: 'مشتری کلیدی پایدار', label: 'متصل به بات' },
                { id: 'نیازمند جذب به ربات', label: 'نیازمند جذب' }
              ].map(seg => (
                <button
                  key={seg.id}
                  type="button"
                  onClick={() => setSegmentFilter(seg.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                    segmentFilter === seg.id
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>
          </div>

          {/* Customer 360 Directory */}
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-3">
            {filteredCustomers.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <Users className="w-9 h-9 text-gray-400 mx-auto" />
                <p className="text-xs sm:text-sm text-gray-500">مشتری‌ای با این مشخصات یافت نشد.</p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead>
                      <tr className="border-b border-gray-200 dark:border-gray-800 text-gray-500">
                        <th className="py-2.5 px-3 font-bold">مشتری / حساب</th>
                        <th className="py-2.5 px-3 font-bold text-center">کانال بات</th>
                        <th className="py-2.5 px-3 font-bold text-center">سطح / امتیاز</th>
                        <th className="py-2.5 px-3 font-bold text-center">حواله‌ها</th>
                        <th className="py-2.5 px-3 font-bold text-center">آخرین NPS / CSAT</th>
                        <th className="py-2.5 px-3 font-bold text-center">سگمنت CRM</th>
                        <th className="py-2.5 px-3 font-bold text-center">پروفایل ۳۶۰</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {filteredCustomers.slice(0, 60).map(cust => (
                        <tr key={cust.customerKey} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-gray-900 dark:text-gray-100">{cust.name}</div>
                            <div className="text-[11px] text-gray-400 font-mono">
                              {cust.mobile || '-'} {cust.accountCode ? `• کد ${cust.accountCode}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="inline-flex items-center gap-1 font-mono text-[11px]">
                              {cust.telegramConnected && <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">TG</span>}
                              {cust.baleConnected && <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">بله</span>}
                              {!cust.telegramConnected && !cust.baleConnected && <span className="text-gray-400">غیرعضو</span>}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                            <span className="font-bold text-amber-600">{cust.loyaltyTier}</span>
                            <span className="text-gray-400"> ({cust.loyaltyPoints})</span>
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums">{cust.permitsCount}</td>
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums">
                            {cust.latestNps !== null && cust.latestNps !== undefined
                              ? `NPS ${cust.latestNps} | ${cust.avgCsat ?? '-'}/5`
                              : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              cust.segment === 'در معرض ریزش / ناراضی'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : cust.segment === 'مروج وفادار'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'
                            }`}>
                              {cust.segment}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => openCustomer360(cust.customerKey)}
                              className="min-h-[34px] px-3 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 font-bold cursor-pointer"
                            >
                              مشاهده ۳۶۰
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Web / Android Cards */}
                <div className="md:hidden space-y-2.5">
                  {filteredCustomers.slice(0, 40).map(cust => (
                    <div key={cust.customerKey} className="border border-gray-200 dark:border-gray-800 rounded-xl p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-gray-900 dark:text-gray-100">{cust.name}</div>
                          <div className="text-[11px] text-gray-400 font-mono">{cust.mobile || '-'}</div>
                        </div>
                        <span className="text-xs font-bold text-amber-600 font-mono tabular-nums">
                          {cust.loyaltyTier} ({cust.loyaltyPoints})
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-gray-500 font-mono tabular-nums">
                        <span>حواله: {cust.permitsCount} • سگمنت: {cust.segment}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openCustomer360(cust.customerKey)}
                        className="w-full min-h-[42px] rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 text-xs font-bold cursor-pointer"
                      >
                        مشاهده پرونده ۳۶۰ و مدیریت امتیاز
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Campaign History */}
          {data.campaigns.length > 0 && (
            <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-2.5">
              <h4 className="text-xs sm:text-sm font-black text-gray-800 dark:text-gray-100">
                تاریخچه کمپین‌های ارسال‌شده در بات
              </h4>
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {data.campaigns.slice(0, 10).map(cmp => (
                  <div key={cmp.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                    <div>
                      <span className="font-bold text-gray-800 dark:text-gray-100">{cmp.title}</span>
                      <span className="text-[11px] text-gray-400 mr-2">({cmp.segment})</span>
                    </div>
                    <div className="font-mono text-[11px] text-emerald-600 tabular-nums">
                      ارسال موفق: {cmp.sentCount} از {cmp.recipientCount} مخاطب
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* CUSTOMER 360 MODAL */}
      {activeKey && (
        <div role="dialog" className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-start justify-center p-3 sm:p-6 overflow-y-auto" dir="rtl">
          <div className="w-full max-w-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden my-4">
            <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm sm:text-base font-black text-gray-900 dark:text-gray-100">
                  پرونده جامع ۳۶۰ مشتری {detailData?.profile ? `— ${detailData.profile.name}` : ''}
                </h3>
                {detailData?.profile && (
                  <p className="text-xs text-gray-500 font-mono tabular-nums mt-0.5">
                    سطح {detailData.profile.loyaltyTier} • {detailData.profile.loyaltyPoints} امتیاز • {detailData.profile.segment}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveKey(null)}
                className="min-h-[38px] min-w-[38px] p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 flex items-center justify-center cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 max-h-[78vh] overflow-y-auto">
              {detailLoading ? (
                <div className="py-12 text-center text-xs text-gray-500">در حال بارگذاری سابقه مشتری...</div>
              ) : detailData ? (
                <>
                  {/* Loyalty Point Adjustment Form */}
                  <form onSubmit={handleAdjustPoints} className="border border-amber-200 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/10 rounded-xl p-3.5 space-y-3">
                    <div className="text-xs font-black text-gray-800 dark:text-gray-100">
                      اعطای امتیاز تشویقی یا مصرف جایزه باشگاه مشتریان
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={adjustType}
                        onChange={e => setAdjustType(e.target.value as 'MANUAL_ADJUST' | 'REWARD_REDEEM')}
                        className="min-h-[40px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                      >
                        <option value="MANUAL_ADJUST">+ اعطای امتیاز</option>
                        <option value="REWARD_REDEEM">- کسر / مصرف جایزه</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={adjustPoints}
                        onChange={e => setAdjustPoints(e.target.value)}
                        className="min-h-[40px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono text-center"
                        placeholder="مقدار امتیاز"
                      />
                      <button
                        type="submit"
                        disabled={adjustSaving}
                        className="min-h-[40px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {adjustType === 'MANUAL_ADJUST' ? <Plus size={14} /> : <Minus size={14} />}
                        <span>{adjustSaving ? 'در حال ثبت...' : 'ثبت در دفترکل'}</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={adjustNote}
                      onChange={e => setAdjustNote(e.target.value)}
                      placeholder="توضیح (مثلاً: تخفیف بارگیری نقدی یا جایزه وفاداری)..."
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                    />
                    {adjustFeedback && <div className="text-xs font-bold text-emerald-600">{adjustFeedback}</div>}
                  </form>

                  {/* Marketing Intelligence Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2.5">
                      <div className="text-[11px] text-gray-400">کانال آشنایی</div>
                      <div className="font-bold mt-0.5">{detailData.profile.discoveryChannel || '-'}</div>
                    </div>
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2.5">
                      <div className="text-[11px] text-gray-400">معیار خرید</div>
                      <div className="font-bold mt-0.5">{detailData.profile.topBuyingDriver || '-'}</div>
                    </div>
                    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-2.5">
                      <div className="text-[11px] text-gray-400">مصرف ماهانه</div>
                      <div className="font-bold mt-0.5">{detailData.profile.monthlyVolumeBracket || '-'}</div>
                    </div>
                  </div>

                  {/* Customer Submitted Surveys with Scientific Diagnostic Links */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-black text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                      <Activity size={14} className="text-indigo-600" />
                      <span>سوابق نظرسنجی و گزارش علمی مشتری ({detailData.feedbacks.length})</span>
                    </h4>
                    {detailData.feedbacks.length === 0 ? (
                      <div className="p-3.5 border border-gray-200 dark:border-gray-800 rounded-xl text-center text-xs text-gray-400">
                        هنوز نظرسنجی برای این مشتری ثبت نشده است.
                      </div>
                    ) : (
                      <div className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-xl">
                        {detailData.feedbacks.slice(0, 12).map(fb => {
                          const diag = fb._diagnosticSummary;
                          return (
                            <div key={fb.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                              <div className="space-y-0.5 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                                  <span className="font-black text-gray-900 dark:text-gray-100">حواله #{fb.permitNumber}</span>
                                  <span className={fb.npsScore >= 9 ? 'text-emerald-600 font-bold' : fb.npsScore >= 7 ? 'text-amber-600 font-bold' : 'text-rose-600 font-bold'}>
                                    NPS {fb.npsScore}/10
                                  </span>
                                  <span className="text-gray-500">CSAT {fb.csatAvg}/5</span>
                                  {diag && <span className="text-indigo-600 font-bold">CX {diag.compositeCxIndex}/100</span>}
                                </div>
                                {diag?.primaryReason && (
                                  <div className="text-[11px] text-gray-600 dark:text-gray-300 truncate">{diag.primaryReason}</div>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setSelectedFeedbackId(fb.id)}
                                className="min-h-[38px] px-3 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-300 text-[11px] font-black shrink-0 cursor-pointer"
                              >
                                تحلیل علمی نظر
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* History Sections */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-black text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                      <FileText size={14} />
                      <span>دفترکل امتیازات • تیکت‌ها ({detailData.tickets.length}) • حواله‌ها ({detailData.permits.length})</span>
                    </h4>
                    <div className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-xl">
                      {detailData.ledger.slice(0, 8).map(l => (
                        <div key={l.id} className="px-3 py-2 flex items-center justify-between text-xs">
                          <span className="text-gray-700 dark:text-gray-200">{l.note || l.eventType}</span>
                          <span className={`font-mono font-bold tabular-nums ${l.points >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {l.points >= 0 ? `+${l.points}` : l.points}
                          </span>
                        </div>
                      ))}
                      {detailData.ledger.length === 0 && (
                        <div className="p-4 text-center text-xs text-gray-400">تراکنش امتیازی ثبت نشده است.</div>
                      )}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* CAMPAIGN LAUNCHER MODAL */}
      {campaignOpen && (
        <div role="dialog" className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-xs flex items-start justify-center p-3 sm:p-6 overflow-y-auto" dir="rtl">
          <form onSubmit={handleSendCampaign} className="w-full max-w-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden my-6">
            <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-black text-gray-900 dark:text-gray-100 flex items-center gap-2">
                <Megaphone size={18} className="text-indigo-600" />
                <span>ارسال کمپین هدفمند در ربات تلگرام و بله</span>
              </h3>
              <button type="button" onClick={() => setCampaignOpen(false)} className="p-1.5 text-gray-500 cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">عنوان کمپین (داخلی)</label>
                <input
                  type="text"
                  value={campTitle}
                  onChange={e => setCampTitle(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">سگمنت هدف</label>
                  <select
                    value={campSegment}
                    onChange={e => setCampSegment(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold"
                  >
                    <option value="promoters">مروجان وفادار (NPS 9-10 / باشگاه)</option>
                    <option value="detractors">مشتریان نیازمند دلجویی</option>
                    <option value="high_volume">خریداران پرحجم (۵+ تن ماهانه)</option>
                    <option value="product_interest">علاقه‌مندان به محصول خاص</option>
                    <option value="all_bot">همه اعضای ربات مشتریان</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">پیام‌رسان</label>
                  <select
                    value={campPlatform}
                    onChange={e => setCampPlatform(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold"
                  >
                    <option value="all">تلگرام + بله</option>
                    <option value="telegram">فقط تلگرام</option>
                    <option value="bale">فقط بله</option>
                  </select>
                </div>
              </div>

              {campSegment === 'product_interest' && (
                <div>
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">محصول هدف</label>
                  <select
                    value={campProduct}
                    onChange={e => setCampProduct(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold"
                  >
                    <option value="">همه محصولات منتخب</option>
                    {(data?.taxonomy.interestedProducts || []).map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label className="font-bold text-gray-600 dark:text-gray-300">متن پیام</label>
                  <div className="flex flex-wrap gap-1">
                    {['{name}', '{tier}', '{points}', '{botLink}'].map(tok => (
                      <button
                        key={tok}
                        type="button"
                        onClick={() => setCampMessage(prev => prev + ' ' + tok)}
                        className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 font-mono text-[10px] cursor-pointer"
                      >
                        {tok}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={campMessage}
                  onChange={e => setCampMessage(e.target.value)}
                  className="w-full p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 leading-relaxed"
                />
              </div>

              {campResult && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-bold flex items-center gap-2">
                  <CheckCircle2 size={16} />
                  <span>{campResult}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-gray-200 dark:border-gray-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCampaignOpen(false)}
                className="min-h-[40px] px-4 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-bold cursor-pointer"
              >
                بستن
              </button>
              <button
                type="submit"
                disabled={campSending || !campMessage.trim()}
                className="min-h-[40px] px-5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Send size={14} className="transform rotate-180" />
                <span>{campSending ? 'در حال ارسال...' : 'ارسال کمپین'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <SurveyScientificReportModal
        feedbackId={selectedFeedbackId}
        onClose={() => setSelectedFeedbackId(null)}
      />
    </div>
  );
};
