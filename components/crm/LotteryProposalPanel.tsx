import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Bot,
  Briefcase,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Download,
  Edit3,
  FileText,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Target,
  Trash2,
  TrendingUp,
  X
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import {
  LotteryCampaign,
  LotteryGoalCategory,
  LotteryProposalData,
  LotteryProposalGoal,
  LotteryProposalPrizeBudget
} from '../../types';
import {
  buildLotteryProposalPrintHtml,
  exportCrmPdfReport,
  printCrmHtmlReport
} from '../../utils/crmReportPrint';

export interface LotteryProposalDraft {
  title: string;
  prefix: string;
  targetPlatform: 'both' | 'bale' | 'telegram';
  registrationDeadlineShamsi: string;
  registrationDeadlineTime: string;
  drawDateShamsi: string;
  drawTime: string;
  description: string;
  prizes: { rank: number; title: string; winnerCount: number }[];
  proposal: LotteryProposalData;
}

interface BaselineAnalytics {
  totalCustomers: number;
  botMembers: number;
  totalFeedbacks: number;
  avgNps: number;
  avgCsat: number;
}

interface LotteryProposalPanelProps {
  selectedCampaign?: LotteryCampaign | null;
  campaigns?: LotteryCampaign[];
  onSelectCampaign?: (campaignId: string) => void;
  hasBaleBot: boolean;
  hasTelegramBot: boolean;
  existingCampaignsCount: number;
  onSaveCampaignProposal?: (campaignId: string, proposal: LotteryProposalData, prizes?: { rank: number; title: string; winnerCount: number }[]) => Promise<void>;
  onCreateCampaignFromProposal: (draft: LotteryProposalDraft) => Promise<void>;
}

const GOAL_CATEGORIES: { value: LotteryGoalCategory; label: string; badgeClass: string }[] = [
  { value: 'data', label: 'داده و کشف مشتری', badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300' },
  { value: 'cx', label: 'تجربه و رضایت (CX)', badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
  { value: 'growth', label: 'رشد فروش و متقابل', badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  { value: 'retention', label: 'وفاداری و کانال مستقیم', badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300' },
  { value: 'efficiency', label: 'بهره‌وری و ROI', badgeClass: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300' },
  { value: 'custom', label: 'هدف اختصاصی', badgeClass: 'bg-gray-200 text-gray-800 dark:bg-gray-800 dark:text-gray-200' }
];

const AI_QUESTION_PRESETS = {
  primaryGoal: [
    'کشف خریداران نهایی از طریق واسطه‌ها و ساخت بانک اطلاعاتی مستقیم',
    'جمع‌آوری نظرسنجی معتبر کیفیت محصول و کاهش سریع نارضایتی‌ها',
    'افزایش فروش فصلی، سفارش مجدد و معرفی محصولات جدید (Cross-Sell)',
    'عضویت‌گیری گسترده در ربات بله و تلگرام برای حذف هزینه پیامک'
  ],
  targetAudience: [
    'کارخانجات و تولیدکنندگان صنعتی مصرف‌کننده نهایی',
    'عمده‌فروشان، بنکداران و شبکه پخش استانی',
    'واحدهای بازرگانی، مدیران خرید و انبارداران مشتریان',
    'مشتریان جدید و خریداران غیرمستقیم از بازار آزاد'
  ],
  budgetTier: [
    'اقتصادی و پربازده (زیر ۵۰ میلیون تومان — جوایز نقدی/کارت هدیه)',
    'متعادل حرفه‌ای (۵۰ تا ۱۵۰ میلیون تومان — سکه، اعتبار خرید و هدیه ویژه)',
    'پریمیوم و پرستیژی (بالای ۱۵۰ میلیون تومان — جوایز شاخص جهت ویروس‌سازی در بازار)',
    'متناسب با حجم فروش (تخفیف اعتباری روی خرید بعدی + جوایز نقدی)'
  ],
  mainPainPoint: [
    'عدم شناخت مشتری نهایی به دلیل فروش از طریق واسطه‌ها',
    'پاسخ‌دهی بسیار پایین مشتریان به نظرسنجی‌های سنتی و تلفنی',
    'اطلاع دیرهنگام از نارضایتی کیفیت یا بسته‌بندی و ریزش خاموش مشتری',
    'هزینه بالای تبلیغات و نبود کانال پیام‌رسانی مستقیم با خریداران'
  ],
  durationHorizon: [
    'کمپین فشرده ۱ ماهه (شوک فروش و جذب سریع)',
    'جشنواره فصلی ۳ ماهه (جمع‌آوری داده و وفادارسازی مستمر)',
    'طرح نیم‌ساله همراه با قرعه‌کشی‌های ماهانه و جایزه بزرگ پایانی',
    'هم‌زمان با مناسبت خاص یا رونمایی محصول جدید'
  ]
};

const QUICK_NOTE_SNIPPETS = [
  '• اولویت اصلی: احراز هویت خریدارانی که محصول را از واسطه‌ها تهیه کرده‌اند و انتقال به ارتباط مستقیم کارخانه.',
  '• الزام عملیاتی: تمام مشتریان با امتیاز NPS ۶ و کمتر باید ظرف حداکثر ۲۴ ساعت تماس دلجویی دریافت کنند.',
  '• هدف تجاری: تبدیل حداقل ۱۵٪ از شرکت‌کنندگان به سفارش‌دهنده محصولات مکمل در فصل آینده.',
  '• گزارش‌دهی به مدیریت: ارائه گزارش هفتگی نرخ اسکن، NPS و فهرست نارضایتی‌ها هر پنج‌شنبه.'
];

const formatToman = (val: number) => {
  if (!Number.isFinite(val)) return '۰ تومان';
  return `${Math.round(val).toLocaleString('fa-IR')} تومان`;
};

const createFallbackProposal = (title: string, prizes?: { id?: string; rank: number; title: string; winnerCount: number }[]): LotteryProposalData => ({
  proposerName: 'واحد بازاریابی، توسعه بازار و CRM',
  executiveSummary: `طرح اجرایی «${title}» با هدف تبدیل هر کارتن/محموله ارسالی به یک کانال دیجیتال هوشمند طراحی شده است. مشتری با اسکن QR کد یکتای داخل بسته در ربات بله یا تلگرام، ضمن ثبت نظرسنجی ۵۰ ثانیه‌ای کیفیت و خدمات، کد شانس دریافت کرده و در باشگاه مشتریان عضو می‌شود.`,
  problemStatement: 'بخش مهمی از مشتریان نهایی از طریق واسطه‌ها خرید می‌کنند و بازخورد دقیق آن‌ها درباره کیفیت کالا، بسته‌بندی و نیاز به محصولات دیگر در سامانه ثبت نمی‌شود.',
  targetAudience: 'خریداران صنعتی، واحدهای بازرگانی، انبارداران و مصرف‌کنندگان نهایی شبکه توزیع',
  plannedCartons: 500,
  expectedScanRatePct: 35,
  printCostPerCardToman: 3500,
  avgOrderMarginToman: 25000000,
  repeatPurchaseLiftPct: 14,
  prizeBudgets: (prizes && prizes.length > 0
    ? prizes
    : [
        { id: 'p1', rank: 1, title: 'ربع سکه بهار آزادی', winnerCount: 1 },
        { id: 'p2', rank: 2, title: 'کارت هدیه ۱۰ میلیون تومانی', winnerCount: 2 },
        { id: 'p3', rank: 3, title: 'کد تخفیف خرید بعدی (۳ میلیون تومان)', winnerCount: 5 }
      ]
  ).map((p, idx) => ({
    prizeId: p.id || `prz_${idx + 1}`,
    rank: p.rank || idx + 1,
    title: p.title,
    winnerCount: p.winnerCount || 1,
    unitCostToman: [35000000, 10000000, 3000000, 1500000][idx] || 2000000
  })),
  strategicGoals: [
    {
      id: 'g_end_buyer',
      category: 'data',
      title: 'کشف و احراز هویت خریداران نهایی (End-Buyer Attribution)',
      description: 'تبدیل محموله‌های ارسالی به پروفایل احرازشده با شماره موبایل و تاریخچه حواله در CRM.',
      kpiMetric: 'نرخ اسکن و احراز هویت کد یکتا',
      targetValue: 'حداقل ۳۵٪ از کارتن‌های توزیع‌شده',
      measurementMethod: 'گزارش لحظه‌ای ثبت کد در ربات بله/تلگرام',
      ownerUnit: 'واحد بازاریابی و CRM',
      priority: 'high'
    },
    {
      id: 'g_voc',
      category: 'cx',
      title: 'جمع‌آوری داده معتبر نظرسنجی (NPS / CSAT)',
      description: 'تکمیل الزامی نظرسنجی ۵ شاخصی پیش از صدور شماره شانس برای دستیابی به نمونه آماری معتبر.',
      kpiMetric: 'نرخ تکمیل نظرسنجی و میانگین NPS',
      targetValue: 'تکمیل ۱۰۰٪ در ثبت‌های معتبر • NPS بالای ۵۰',
      measurementMethod: 'داشبورد تحلیل علمی نظرسنجی و عارضه‌یابی CX',
      ownerUnit: 'واحد کنترل کیفیت و CRM',
      priority: 'high'
    },
    {
      id: 'g_recovery',
      category: 'cx',
      title: 'بازیابی سریع مشتریان ناراضی (Detractor Recovery SLA)',
      description: 'ایجاد خودکار تیکت پیگیری برای امتیازهای پایین جهت جلوگیری از ریزش مشتری.',
      kpiMetric: 'زمان میانگین تماس دلجویی',
      targetValue: 'تماس زیر ۲۴ ساعت • بازیابی بالای ۷۵٪',
      measurementMethod: 'گزارش تیکت‌های خودکار نارضایتی',
      ownerUnit: 'واحد فروش و پشتیبانی',
      priority: 'high'
    },
    {
      id: 'g_repeat',
      category: 'growth',
      title: 'رشد خرید مجدد و فروش متقابل (Cross-Sell)',
      description: 'ثبت تقاضای مشتریان برای سایر سبد محصولات و ارسال پیشنهاد خرید هدفمند.',
      kpiMetric: 'درصد رشد سفارش مجدد',
      targetValue: 'رشد ۱۴٪ سفارش مجدد در فصل آینده',
      measurementMethod: 'مقایسه حواله‌های مشتریان پیش و پس از جشنواره',
      ownerUnit: 'واحد فروش و بازرگانی',
      priority: 'high'
    }
  ],
  freeformGoalNotes: '• تمرکز ویژه روی دریافت بازخورد واقعی کیفیت بسته‌بندی و زمان تحویل\n• اولویت با احراز هویت مشتریانی که از طریق واسطه‌ها خرید می‌کنند\n• ارائه گزارش هفتگی روند ثبت کدها و مشتریان ناراضی به مدیریت',
  operationalSteps: [
    { phase: 'فاز ۱', title: 'تصویب پروپوزال و تقویم اجرایی', owner: 'مدیریت عامل / بازاریابی', timing: 'روز ۱ تا ۲', deliverable: 'ابلاغ بودجه و مهلت ثبت کد' },
    { phase: 'فاز ۲', title: 'تولید کدهای یک‌بارمصرف و چاپ کارت QR', owner: 'واحد CRM و بسته‌بندی', timing: 'روز ۳ تا ۵', deliverable: 'درج کارت/لیبل QR داخل کارتن‌ها' },
    { phase: 'فاز ۳', title: 'اجرای کمپین و دلجویی زیر ۲۴ ساعت', owner: 'فروش و پشتیبانی', timing: 'طول دوره', deliverable: 'گزارش هفتگی NPS و بستن تیکت‌ها' },
    { phase: 'فاز ۴', title: 'قرعه‌کشی شفاف زنده و گزارش ROI', owner: 'کمیته قرعه‌کشی', timing: 'پایان دوره', deliverable: 'لیست برندگان و گزارش نهایی به مدیریت' }
  ],
  riskMitigations: [
    { risk: 'تلاش برای ثبت مجدد کد یا تقلب', mitigation: 'قفل یک‌بارمصرف سخت‌گیرانه روی هر کد با ثبت شناسه پیام‌رسان و زمان دقیق.' },
    { risk: 'نارضایتی شدید بدون پیگیری به‌موقع', mitigation: 'صدور خودکار تیکت نارضایتی و گزارش تخصصی برای مدیریت و فروش.' },
    { risk: 'محدودیت دسترسی به تلگرام', mitigation: 'پشتیبانی دوگانه هم‌زمان از پیام‌رسان داخلی بله و تلگرام روی QR کد.' }
  ],
  managementRecommendations: [
    'بررسی هفتگی گزارش نارضایتی مشتریان و پیگیری ریشه‌ای گلوگاه‌های تولید یا ارسال.',
    'برگزاری قرعه‌کشی در لایو جهت ایجاد شفافیت حداکثری و تقویت اعتماد بازار.'
  ],
  roiNarrative: '',
  updatedAt: Date.now()
});

export const LotteryProposalPanel: React.FC<LotteryProposalPanelProps> = ({
  selectedCampaign,
  campaigns = [],
  onSelectCampaign,
  hasBaleBot,
  hasTelegramBot,
  onSaveCampaignProposal,
  onCreateCampaignFromProposal
}) => {
  // Mode: editing the selected existing campaign's auto-generated proposal vs drafting a brand new campaign
  const [mode, setMode] = useState<'campaign' | 'new'>(selectedCampaign ? 'campaign' : 'new');
  const [editorTab, setEditorTab] = useState<'goals' | 'financial' | 'narrative'>('goals');
  const [showEditor, setShowEditor] = useState(true);

  // Campaign metadata (used primarily in 'new' mode; in 'campaign' mode synced with selectedCampaign)
  const [campaignTitle, setCampaignTitle] = useState('جشنواره وفاداری، نظرسنجی علمی و قرعه‌کشی باشگاه مشتریان');
  const [prefix, setPrefix] = useState('LPN');
  const [registrationDeadlineShamsi, setRegistrationDeadlineShamsi] = useState('1405/03/25');
  const [registrationDeadlineTime, setRegistrationDeadlineTime] = useState('23:59');
  const [drawDateShamsi, setDrawDateShamsi] = useState('1405/03/31');
  const [drawTime, setDrawTime] = useState('18:00');
  const [targetPlatform, setTargetPlatform] = useState<'both' | 'bale' | 'telegram'>('both');

  // Proposal data state
  const [proposal, setProposal] = useState<LotteryProposalData>(() =>
    selectedCampaign?.proposal
      ? JSON.parse(JSON.stringify(selectedCampaign.proposal))
      : createFallbackProposal(selectedCampaign?.title || 'جشنواره وفاداری و قرعه‌کشی باشگاه مشتریان', selectedCampaign?.prizes)
  );
  const [dirty, setDirty] = useState(false);

  // Live baseline analytics
  const [baseline, setBaseline] = useState<BaselineAnalytics | null>(null);
  const [loadingBaseline, setLoadingBaseline] = useState(false);

  // Save / Print / PDF / Launch state
  const [saving, setSaving] = useState(false);
  const [activating, setActivating] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // AI Proposal Wizard modal state
  const [aiWizardOpen, setAiWizardOpen] = useState(false);
  const [aiPrimaryGoal, setAiPrimaryGoal] = useState(AI_QUESTION_PRESETS.primaryGoal[0]);
  const [aiTargetAudience, setAiTargetAudience] = useState(AI_QUESTION_PRESETS.targetAudience[0]);
  const [aiBudgetTier, setAiBudgetTier] = useState(AI_QUESTION_PRESETS.budgetTier[1]);
  const [aiMainPainPoint, setAiMainPainPoint] = useState(AI_QUESTION_PRESETS.mainPainPoint[0]);
  const [aiDurationHorizon, setAiDurationHorizon] = useState(AI_QUESTION_PRESETS.durationHorizon[1]);
  const [aiDescriptiveGoals, setAiDescriptiveGoals] = useState('');
  const [aiAutoSave, setAiAutoSave] = useState(true);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Sync whenever selectedCampaign changes while in 'campaign' mode
  useEffect(() => {
    if (selectedCampaign && mode === 'campaign') {
      setCampaignTitle(selectedCampaign.title);
      setPrefix(selectedCampaign.prefix || 'LPN');
      setRegistrationDeadlineShamsi(selectedCampaign.registrationDeadlineShamsi || '');
      setRegistrationDeadlineTime(selectedCampaign.registrationDeadlineTime || '23:59');
      setDrawDateShamsi(selectedCampaign.drawDateShamsi || '');
      setDrawTime(selectedCampaign.drawTime || '');
      setTargetPlatform(selectedCampaign.targetPlatform || 'both');
      const sourceProposal = selectedCampaign.proposal
        ? JSON.parse(JSON.stringify(selectedCampaign.proposal))
        : createFallbackProposal(selectedCampaign.title, selectedCampaign.prizes);
      setProposal(sourceProposal);
      setDirty(false);
      setFeedback(null);
    } else if (!selectedCampaign && mode === 'campaign') {
      setMode('new');
    }
  }, [selectedCampaign?.id, selectedCampaign?.updatedAt, mode]);

  // Fetch live CRM baseline
  useEffect(() => {
    let active = true;
    setLoadingBaseline(true);
    apiCall<{
      success: boolean;
      summary?: {
        totalCustomers?: number;
        botMembers?: number;
        totalFeedbacks?: number;
        avgNps?: number;
        avgCsat?: number;
      };
    }>('/crm/marketing-analytics')
      .then(res => {
        if (!active || !res?.summary) return;
        setBaseline({
          totalCustomers: Number(res.summary.totalCustomers || 0),
          botMembers: Number(res.summary.botMembers || 0),
          totalFeedbacks: Number(res.summary.totalFeedbacks || 0),
          avgNps: Number(res.summary.avgNps || 0),
          avgCsat: Number(res.summary.avgCsat || 0)
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingBaseline(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const updateProposal = (updater: (prev: LotteryProposalData) => LotteryProposalData) => {
    setProposal(prev => updater(prev));
    setDirty(true);
  };

  // Financial & ROI calculations
  const financial = useMemo(() => {
    const prizes = proposal.prizeBudgets || [];
    const totalPrizeBudget = prizes.reduce((s, p) => s + (Number(p.winnerCount) || 0) * (Number(p.unitCostToman) || 0), 0);
    const totalWinners = prizes.reduce((s, p) => s + (Number(p.winnerCount) || 0), 0);
    const printBudget = (Number(proposal.plannedCartons) || 0) * (Number(proposal.printCostPerCardToman) || 0);
    const totalCampaignCost = totalPrizeBudget + printBudget;
    const expectedParticipants = Math.max(
      1,
      Math.round(((Number(proposal.plannedCartons) || 0) * (Number(proposal.expectedScanRatePct) || 0)) / 100)
    );
    const costPerVerifiedLead = Math.round(totalCampaignCost / expectedParticipants);
    const expectedIncrementalOrders = Math.max(
      1,
      Math.round((expectedParticipants * (Number(proposal.repeatPurchaseLiftPct) || 0)) / 100)
    );
    const expectedIncrementalMargin = expectedIncrementalOrders * (Number(proposal.avgOrderMarginToman) || 0);
    const netProfit = expectedIncrementalMargin - totalCampaignCost;
    const roiPct = totalCampaignCost > 0 ? Math.round((netProfit / totalCampaignCost) * 100) : 0;
    const paybackOrders = (Number(proposal.avgOrderMarginToman) || 0) > 0
      ? Math.max(1, Math.ceil(totalCampaignCost / Number(proposal.avgOrderMarginToman)))
      : 0;

    return {
      totalPrizeBudget,
      totalWinners,
      printBudget,
      totalCampaignCost,
      expectedParticipants,
      costPerVerifiedLead,
      expectedIncrementalOrders,
      expectedIncrementalMargin,
      netProfit,
      roiPct,
      paybackOrders
    };
  }, [proposal]);

  const scheduleLabels = useMemo(() => {
    const reg = registrationDeadlineShamsi
      ? `${registrationDeadlineShamsi}${registrationDeadlineTime ? ` (${registrationDeadlineTime})` : ''}`
      : '';
    const draw = drawDateShamsi
      ? `${drawDateShamsi}${drawTime ? ` (${drawTime})` : ''}`
      : '';
    return { reg, draw };
  }, [registrationDeadlineShamsi, registrationDeadlineTime, drawDateShamsi, drawTime]);

  const buildPrintableHtml = () => {
    return buildLotteryProposalPrintHtml({
      proposal,
      campaignTitle: mode === 'campaign' && selectedCampaign ? selectedCampaign.title : campaignTitle,
      campaignPrefix: mode === 'campaign' && selectedCampaign ? selectedCampaign.prefix : prefix,
      registrationDeadlineLabel: scheduleLabels.reg,
      drawDateLabel: scheduleLabels.draw,
      financial,
      baseline,
      hasBaleBot,
      hasTelegramBot
    });
  };

  const handlePrintProposal = async () => {
    setPrinting(true);
    try {
      const html = buildPrintableHtml();
      const safeName = `Proposal_${(campaignTitle || 'Lottery').slice(0, 30)}`;
      await printCrmHtmlReport(html, safeName, 'portrait');
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در آماده‌سازی چاپ پروپوزال' });
    } finally {
      setPrinting(false);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const html = buildPrintableHtml();
      const safeName = `Proposal_${(campaignTitle || 'Lottery').slice(0, 30)}.pdf`;
      await exportCrmPdfReport(html, safeName, 'portrait');
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در خروجی PDF پروپوزال' });
    } finally {
      setExportingPdf(false);
    }
  };

  const handleSaveToCampaign = async () => {
    if (mode !== 'campaign' || !selectedCampaign || !onSaveCampaignProposal) return;
    setSaving(true);
    setFeedback(null);
    try {
      const syncedPrizes = (proposal.prizeBudgets || [])
        .filter(p => p.title.trim())
        .map((p, idx) => ({
          rank: idx + 1,
          title: p.title.trim(),
          winnerCount: Math.max(1, Number(p.winnerCount) || 1)
        }));
      await onSaveCampaignProposal(selectedCampaign.id, proposal, syncedPrizes.length > 0 ? syncedPrizes : undefined);
      setDirty(false);
      setFeedback({
        type: 'success',
        text: `تغییرات پروپوزال، اهداف تخصصی و یادداشت‌های کمپین «${selectedCampaign.title}» با موفقیت ذخیره شد.`
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در ذخیره پروپوزال کمپین' });
    } finally {
      setSaving(false);
    }
  };

  const handleActivateNewCampaign = async () => {
    const validPrizes = (proposal.prizeBudgets || [])
      .filter(p => p.title.trim())
      .map((p, idx) => ({
        rank: idx + 1,
        title: p.title.trim(),
        winnerCount: Math.max(1, Number(p.winnerCount) || 1)
      }));
    if (!campaignTitle.trim()) {
      setFeedback({ type: 'error', text: 'عنوان جشنواره را وارد کنید.' });
      return;
    }
    if (validPrizes.length === 0) {
      setFeedback({ type: 'error', text: 'حداقل یک جایزه در جدول جوایز تعریف کنید.' });
      return;
    }
    setActivating(true);
    setFeedback(null);
    try {
      await onCreateCampaignFromProposal({
        title: campaignTitle.trim(),
        prefix: prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'LPN',
        targetPlatform,
        registrationDeadlineShamsi: registrationDeadlineShamsi.trim(),
        registrationDeadlineTime: registrationDeadlineTime.trim() || '23:59',
        drawDateShamsi: drawDateShamsi.trim(),
        drawTime: drawTime.trim(),
        description: proposal.executiveSummary,
        prizes: validPrizes,
        proposal
      });
      setMode('campaign');
      setDirty(false);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در ایجاد و فعال‌سازی کمپین از پروپوزال' });
    } finally {
      setActivating(false);
    }
  };

  const handleGenerateWithAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiGenerating(true);
    setAiError(null);
    try {
      const res = await apiCall<{ success: boolean; proposal: LotteryProposalData; model?: string; error?: string }>(
        '/crm/lottery/ai-generate-proposal',
        'POST',
        {
          campaignId: mode === 'campaign' ? selectedCampaign?.id : undefined,
          campaign: {
            title: mode === 'campaign' && selectedCampaign ? selectedCampaign.title : campaignTitle,
            prefix,
            registrationDeadlineShamsi,
            drawDateShamsi,
            prizes: (proposal.prizeBudgets || []).map((p, i) => ({
              rank: i + 1,
              title: p.title,
              winnerCount: p.winnerCount
            }))
          },
          questionnaire: {
            primaryGoal: aiPrimaryGoal,
            targetAudience: aiTargetAudience,
            budgetTier: aiBudgetTier,
            mainPainPoint: aiMainPainPoint,
            durationHorizon: aiDurationHorizon
          },
          descriptiveGoals: aiDescriptiveGoals,
          baseline: baseline || {},
          currentProposal: proposal,
          autoSave: mode === 'campaign' && aiAutoSave
        }
      );

      if (!res?.proposal) {
        throw new Error(res?.error || 'پاسخ معتبری از هوش مصنوعی دریافت نشد.');
      }

      setProposal(res.proposal);
      setDirty(!(mode === 'campaign' && aiAutoSave));
      setAiWizardOpen(false);
      setFeedback({
        type: 'success',
        text: `پروپوزال مدیریتی تخصصی با هوش مصنوعی (${res.model || 'Gemini'}) تدوین و جایگزین شد.${mode === 'campaign' && aiAutoSave ? ' تغییرات در کمپین ذخیره گردید.' : ' می‌توانید اهداف را ویرایش و ذخیره کنید.'}`
      });
    } catch (err: any) {
      setAiError(err?.message || 'خطا در ارتباط با هوش مصنوعی. لطفاً از تنظیم بودن کلید API و اتصال شبکه اطمینان حاصل کنید.');
    } finally {
      setAiGenerating(false);
    }
  };

  // Goal helpers
  const addGoal = () => {
    const newGoal: LotteryProposalGoal = {
      id: `goal_${Date.now()}`,
      category: 'custom',
      title: 'هدف تخصصی جدید',
      description: '',
      kpiMetric: 'شاخص سنجش عملکرد (KPI)',
      targetValue: 'مقدار هدف کمی',
      measurementMethod: 'گزارش سیستم CRM دلکام',
      ownerUnit: 'واحد بازاریابی و فروش',
      priority: 'high'
    };
    updateProposal(prev => ({ ...prev, strategicGoals: [...(prev.strategicGoals || []), newGoal] }));
  };

  const updateGoalField = (idx: number, field: keyof LotteryProposalGoal, value: string) => {
    updateProposal(prev => ({
      ...prev,
      strategicGoals: (prev.strategicGoals || []).map((g, i) => (i === idx ? { ...g, [field]: value } : g))
    }));
  };

  const removeGoal = (idx: number) => {
    updateProposal(prev => ({
      ...prev,
      strategicGoals: (prev.strategicGoals || []).filter((_, i) => i !== idx)
    }));
  };

  // Prize helpers
  const addPrizeRow = () => {
    updateProposal(prev => ({
      ...prev,
      prizeBudgets: [
        ...(prev.prizeBudgets || []),
        {
          prizeId: `prz_${Date.now()}`,
          rank: (prev.prizeBudgets?.length || 0) + 1,
          title: 'جایزه جدید',
          winnerCount: 1,
          unitCostToman: 5000000
        }
      ]
    }));
  };

  const updatePrizeRow = (idx: number, field: keyof LotteryProposalPrizeBudget, val: string | number) => {
    updateProposal(prev => ({
      ...prev,
      prizeBudgets: (prev.prizeBudgets || []).map((p, i) => (i === idx ? { ...p, [field]: val } : p))
    }));
  };

  const removePrizeRow = (idx: number) => {
    updateProposal(prev => ({
      ...prev,
      prizeBudgets: (prev.prizeBudgets || [])
        .filter((_, i) => i !== idx)
        .map((p, i) => ({ ...p, rank: i + 1 }))
    }));
  };

  const switchToNewDraft = () => {
    setMode('new');
    const draftTitle = 'جشنواره جدید وفاداری و قرعه‌کشی باشگاه مشتریان';
    setCampaignTitle(draftTitle);
    setPrefix('LPN');
    setProposal(createFallbackProposal(draftTitle));
    setDirty(false);
    setFeedback(null);
  };

  const activeTitle = mode === 'campaign' && selectedCampaign ? selectedCampaign.title : campaignTitle;

  return (
    <div className="space-y-4" dir="rtl">
      {/* TOP CONTROL BAR */}
      <div className="no-print bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Briefcase size={18} />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-gray-900 dark:text-white flex flex-wrap items-center gap-2">
                  <span>پروپوزال مدیریتی و اهداف تخصصی قرعه‌کشی</span>
                  {mode === 'campaign' && selectedCampaign && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      متصل به کمپین • تولید خودکار
                    </span>
                  )}
                  {proposal.aiMeta?.generatedAt && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 flex items-center gap-1">
                      <Sparkles size={10} />
                      <span>تدوین‌شده با هوش مصنوعی</span>
                    </span>
                  )}
                  {dirty && (
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      تغییرات ذخیره نشده
                    </span>
                  )}
                </h3>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  برای هر قرعه‌کشی به‌صورت خودکار پروپوزال اختصاصی ساخته می‌شود؛ اهداف تخصصی و یادداشتی را ویرایش یا با هوش مصنوعی بازتولید کنید.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAiError(null);
                setAiWizardOpen(true);
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Sparkles size={14} />
              <span>ساخت حرفه‌ای با هوش مصنوعی</span>
            </button>

            <button
              type="button"
              onClick={handlePrintProposal}
              disabled={printing}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {printing ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
              <span>چاپ</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={exportingPdf}
              className="min-h-[40px] px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-200 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {exportingPdf ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>خروجی PDF (A4)</span>
            </button>

            {mode === 'campaign' && selectedCampaign && onSaveCampaignProposal ? (
              <button
                type="button"
                onClick={handleSaveToCampaign}
                disabled={saving}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-sm"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>{saving ? 'در حال ذخیره...' : 'ذخیره در کمپین'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleActivateNewCampaign}
                disabled={activating}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shadow-sm"
              >
                {activating ? <Loader2 size={14} className="animate-spin" /> : <Rocket size={14} />}
                <span>{activating ? 'در حال ایجاد...' : 'تصویب و ایجاد کمپین'}</span>
              </button>
            )}
          </div>
        </div>

        {/* CAMPAIGN SELECTOR & MODE SWITCHER */}
        <div className="pt-2.5 border-t border-gray-100 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {campaigns.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setMode('campaign')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-black border cursor-pointer ${
                    mode === 'campaign'
                      ? 'border-blue-500 bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200'
                      : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
                  }`}
                >
                  پروپوزال کمپین انتخاب‌شده
                </button>
                {mode === 'campaign' && onSelectCampaign && (
                  <select
                    value={selectedCampaign?.id || ''}
                    onChange={e => onSelectCampaign(e.target.value)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-xs font-bold outline-none"
                  >
                    {campaigns.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.title} ({c.prefix})
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}

            <button
              type="button"
              onClick={switchToNewDraft}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-black border flex items-center gap-1 cursor-pointer ${
                mode === 'new'
                  ? 'border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                  : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
              }`}
            >
              <Plus size={13} />
              <span>پروپوزال جشنواره جدید</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowEditor(v => !v)}
            className="min-h-[36px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Edit3 size={13} />
            <span>{showEditor ? 'بستن پنل ویرایش (پیش‌نمایش کامل)' : 'باز کردن پنل ویرایش اهداف و بودجه'}</span>
          </button>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} className="p-1 cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* INTERACTIVE EDITOR PANEL */}
      {showEditor && (
        <div className="no-print bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
          <div className="p-2 bg-gray-50 dark:bg-gray-800/70 border-b border-gray-200 dark:border-gray-800 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setEditorTab('goals')}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                editorTab === 'goals'
                  ? 'bg-white dark:bg-gray-900 text-indigo-700 dark:text-indigo-300 shadow-sm border border-indigo-200 dark:border-indigo-800'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-gray-800'
              }`}
            >
              <Target size={14} />
              <span>اهداف تخصصی و یادداشتی ({proposal.strategicGoals?.length || 0})</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorTab('financial')}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                editorTab === 'financial'
                  ? 'bg-white dark:bg-gray-900 text-amber-700 dark:text-amber-300 shadow-sm border border-amber-200 dark:border-amber-800'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-gray-800'
              }`}
            >
              <Calculator size={14} />
              <span>بودجه، جوایز و مدل ROI</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorTab('narrative')}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                editorTab === 'narrative'
                  ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-300 shadow-sm border border-emerald-200 dark:border-emerald-800'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-white/60 dark:hover:bg-gray-800'
              }`}
            >
              <FileText size={14} />
              <span>خلاصه مدیریتی، فازها و ریسک‌ها</span>
            </button>
          </div>

          <div className="p-4 space-y-4">
            {/* TAB 1: GOALS & NOTE-STYLE EDITOR */}
            {editorTab === 'goals' && (
              <div className="space-y-4">
                {/* Freeform Note-Style Goals Editor */}
                <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StickyNote size={16} className="text-amber-600 dark:text-amber-400" />
                      <div>
                        <h4 className="text-xs sm:text-sm font-black text-gray-900 dark:text-white">
                          یادداشت آزاد اهداف و نکات مدیریتی (حالت یادداشتی)
                        </h4>
                        <p className="text-[11px] text-gray-600 dark:text-gray-400">
                          هر هدف خاص، تاکید مدیریتی یا نکته اجرایی که مدنظرتان است را به صورت آزاد یا بولت‌دار بنویسید تا مستقیماً در سند چاپی و PDF درج شود.
                        </p>
                      </div>
                    </div>
                  </div>

                  <textarea
                    rows={4}
                    value={proposal.freeformGoalNotes || ''}
                    onChange={e => updateProposal(prev => ({ ...prev, freeformGoalNotes: e.target.value }))}
                    placeholder="اهداف یادداشتی، اولویت‌های خاص مدیرعامل یا نکات اجرایی را اینجا تایپ کنید..."
                    className="w-full p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-xs leading-relaxed outline-none focus:border-amber-500"
                  />

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400">افزودن سریع نکته:</span>
                    {QUICK_NOTE_SNIPPETS.map((snip, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() =>
                          updateProposal(prev => ({
                            ...prev,
                            freeformGoalNotes: prev.freeformGoalNotes?.trim()
                              ? `${prev.freeformGoalNotes.trim()}\n${snip}`
                              : snip
                          }))
                        }
                        className="px-2 py-1 rounded-lg bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-800 text-[10px] font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/50 cursor-pointer"
                      >
                        + {snip.slice(2, 34)}...
                      </button>
                    ))}
                  </div>
                </div>

                {/* Structured SMART Strategic Goals */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs sm:text-sm font-black text-gray-900 dark:text-white flex items-center gap-1.5">
                      <Target size={15} className="text-indigo-600 dark:text-indigo-400" />
                      <span>ماتریس اهداف تخصصی و شاخص‌های کلیدی عملکرد (SMART KPIs)</span>
                    </h4>
                    <button
                      type="button"
                      onClick={addGoal}
                      className="min-h-[36px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={14} />
                      <span>افزودن هدف تخصصی</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {(proposal.strategicGoals || []).map((g, idx) => (
                      <div
                        key={g.id || idx}
                        className="p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/40 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-[11px] font-black flex items-center justify-center">
                              {idx + 1}
                            </span>
                            <select
                              value={g.category}
                              onChange={e => updateGoalField(idx, 'category', e.target.value)}
                              className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 text-[11px] font-bold"
                            >
                              {GOAL_CATEGORIES.map(c => (
                                <option key={c.value} value={c.value}>{c.label}</option>
                              ))}
                            </select>
                            <select
                              value={g.priority}
                              onChange={e => updateGoalField(idx, 'priority', e.target.value)}
                              className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-100 text-[11px] font-bold"
                            >
                              <option value="high">اولویت بالا</option>
                              <option value="medium">اولویت متوسط</option>
                              <option value="low">اولویت تکمیلی</option>
                            </select>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeGoal(idx)}
                            title="حذف هدف"
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>

                        <input
                          type="text"
                          value={g.title}
                          onChange={e => updateGoalField(idx, 'title', e.target.value)}
                          placeholder="عنوان هدف تخصصی..."
                          className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-xs font-black"
                        />

                        <textarea
                          rows={2}
                          value={g.description}
                          onChange={e => updateGoalField(idx, 'description', e.target.value)}
                          placeholder="شرح عملیاتی و دلیل اهمیت این هدف..."
                          className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 text-[11px] leading-relaxed"
                        />

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-0.5">شاخص سنجش (KPI)</label>
                            <input
                              type="text"
                              value={g.kpiMetric}
                              onChange={e => updateGoalField(idx, 'kpiMetric', e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 text-[11px] font-bold"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-0.5">هدف کمی (Target)</label>
                            <input
                              type="text"
                              value={g.targetValue}
                              onChange={e => updateGoalField(idx, 'targetValue', e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-gray-900 text-emerald-800 dark:text-emerald-300 text-[11px] font-black"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-0.5">روش اندازه‌گیری</label>
                            <input
                              type="text"
                              value={g.measurementMethod}
                              onChange={e => updateGoalField(idx, 'measurementMethod', e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 text-[11px]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-0.5">واحد مسئول</label>
                            <input
                              type="text"
                              value={g.ownerUnit}
                              onChange={e => updateGoalField(idx, 'ownerUnit', e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 text-[11px] font-bold"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: FINANCIAL & PRIZES */}
            {editorTab === 'financial' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {mode === 'new' && (
                    <>
                      <div className="sm:col-span-2">
                        <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">عنوان جشنواره جدید</label>
                        <input
                          type="text"
                          value={campaignTitle}
                          onChange={e => setCampaignTitle(e.target.value)}
                          className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">پیشوند کد یکتا (انگلیسی)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={prefix}
                          onChange={e => setPrefix(e.target.value.toUpperCase())}
                          className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">مهلت ثبت کد (شمسی)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={registrationDeadlineShamsi}
                          onChange={e => setRegistrationDeadlineShamsi(e.target.value)}
                          placeholder="1405/03/25"
                          className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">تاریخ قرعه‌کشی (شمسی)</label>
                        <input
                          type="text"
                          dir="ltr"
                          value={drawDateShamsi}
                          onChange={e => setDrawDateShamsi(e.target.value)}
                          placeholder="1405/03/31"
                          className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono"
                        />
                      </div>
                    </>
                  )}
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">پیشنهاددهنده / واحد متولی</label>
                    <input
                      type="text"
                      value={proposal.proposerName}
                      onChange={e => updateProposal(prev => ({ ...prev, proposerName: e.target.value }))}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">تعداد کارتن / کارت QR هدف</label>
                    <input
                      type="number"
                      min={1}
                      value={proposal.plannedCartons}
                      onChange={e => updateProposal(prev => ({ ...prev, plannedCartons: Math.max(1, Number(e.target.value) || 0) }))}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">نرخ اسکن پیش‌بینی (%)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={proposal.expectedScanRatePct}
                      onChange={e => updateProposal(prev => ({ ...prev, expectedScanRatePct: Math.min(100, Math.max(1, Number(e.target.value) || 0)) }))}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">هزینه چاپ هر کارت (تومان)</label>
                    <input
                      type="number"
                      min={0}
                      value={proposal.printCostPerCardToman}
                      onChange={e => updateProposal(prev => ({ ...prev, printCostPerCardToman: Math.max(0, Number(e.target.value) || 0) }))}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">حاشیه سود متوسط هر سفارش مجدد (تومان)</label>
                    <input
                      type="number"
                      min={0}
                      value={proposal.avgOrderMarginToman}
                      onChange={e => updateProposal(prev => ({ ...prev, avgOrderMarginToman: Math.max(0, Number(e.target.value) || 0) }))}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">نرخ تبدیل به سفارش مجدد (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={proposal.repeatPurchaseLiftPct}
                      onChange={e => updateProposal(prev => ({ ...prev, repeatPurchaseLiftPct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) }))}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white font-mono font-bold"
                    />
                  </div>
                </div>

                {/* Prize Budget Table Editor */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                      <Award size={14} className="text-amber-600" />
                      <span>جدول جوایز و برآورد هزینه هر سطح</span>
                    </h4>
                    <button
                      type="button"
                      onClick={addPrizeRow}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black flex items-center gap-1 cursor-pointer"
                    >
                      <Plus size={13} />
                      <span>افزودن ردیف جایزه</span>
                    </button>
                  </div>
                  <div className="space-y-2">
                    {(proposal.prizeBudgets || []).map((p, idx) => (
                      <div key={p.prizeId || idx} className="grid grid-cols-12 gap-2 items-center p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 text-xs">
                        <div className="col-span-12 sm:col-span-5">
                          <label className="block text-[10px] text-gray-500 mb-0.5">عنوان جایزه رتبه {p.rank}</label>
                          <input
                            type="text"
                            value={p.title}
                            onChange={e => updatePrizeRow(idx, 'title', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white font-bold"
                          />
                        </div>
                        <div className="col-span-4 sm:col-span-2">
                          <label className="block text-[10px] text-gray-500 mb-0.5">تعداد برنده</label>
                          <input
                            type="number"
                            min={1}
                            value={p.winnerCount}
                            onChange={e => updatePrizeRow(idx, 'winnerCount', Math.max(1, Number(e.target.value) || 1))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white font-mono font-bold"
                          />
                        </div>
                        <div className="col-span-6 sm:col-span-4">
                          <label className="block text-[10px] text-gray-500 mb-0.5">هزینه هر عدد (تومان)</label>
                          <input
                            type="number"
                            min={0}
                            value={p.unitCostToman}
                            onChange={e => updatePrizeRow(idx, 'unitCostToman', Math.max(0, Number(e.target.value) || 0))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white font-mono font-bold"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-1 flex justify-end pt-3">
                          <button
                            type="button"
                            onClick={() => removePrizeRow(idx)}
                            disabled={(proposal.prizeBudgets || []).length <= 1}
                            className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: NARRATIVE, STEPS & RISKS */}
            {editorTab === 'narrative' && (
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-black text-gray-700 dark:text-gray-200 mb-1">خلاصه مدیریتی (Executive Summary)</label>
                  <textarea
                    rows={3}
                    value={proposal.executiveSummary}
                    onChange={e => updateProposal(prev => ({ ...prev, executiveSummary: e.target.value }))}
                    className="w-full p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white leading-relaxed"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-black text-gray-700 dark:text-gray-200 mb-1">بیان مسئله و ضرورت اجرا</label>
                    <textarea
                      rows={3}
                      value={proposal.problemStatement}
                      onChange={e => updateProposal(prev => ({ ...prev, problemStatement: e.target.value }))}
                      className="w-full p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white leading-relaxed"
                    />
                  </div>
                  <div>
                    <label className="block font-black text-gray-700 dark:text-gray-200 mb-1">مخاطبان و سگمنت هدف</label>
                    <textarea
                      rows={3}
                      value={proposal.targetAudience}
                      onChange={e => updateProposal(prev => ({ ...prev, targetAudience: e.target.value }))}
                      className="w-full p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white leading-relaxed"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-black text-gray-700 dark:text-gray-200 mb-1">جمع‌بندی توجیه اقتصادی (ROI Narrative)</label>
                  <textarea
                    rows={2}
                    value={proposal.roiNarrative || ''}
                    onChange={e => updateProposal(prev => ({ ...prev, roiNarrative: e.target.value }))}
                    placeholder="توضیح تکمیلی درباره بازگشت سرمایه و ارزش استراتژیک داده‌های جمع‌آوری‌شده..."
                    className="w-full p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white leading-relaxed"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LIVE EXECUTIVE A4 PROPOSAL PREVIEW */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-5 sm:p-7 space-y-6 shadow-sm">
        {/* Document Header */}
        <div className="border-b-2 border-gray-900 dark:border-gray-200 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-[11px] font-black text-amber-700 dark:text-amber-400">
              پروپوزال رسمی اجرایی و توجیه اقتصادی • سامانه یکپارچه دلکام
            </div>
            <h2 className="text-lg sm:text-xl font-black text-gray-900 dark:text-white leading-snug">
              {activeTitle}
            </h2>
            <p className="text-xs text-gray-600 dark:text-gray-400">
              پیشنهاددهنده: <strong className="text-gray-900 dark:text-gray-100">{proposal.proposerName}</strong>
              {proposal.aiMeta?.model ? ` • دستیار هوش مصنوعی (${proposal.aiMeta.model})` : ''}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 text-[11px] space-y-1 min-w-[205px]">
            <div className="flex justify-between gap-3">
              <span className="text-gray-500 dark:text-gray-400">پیشوند کد:</span>
              <span className="font-mono font-black text-gray-900 dark:text-white">{prefix}</span>
            </div>
            {scheduleLabels.reg && (
              <div className="flex justify-between gap-3">
                <span className="text-gray-500 dark:text-gray-400">مهلت ثبت:</span>
                <span className="font-mono font-bold text-gray-900 dark:text-white" dir="ltr">{scheduleLabels.reg}</span>
              </div>
            )}
            {scheduleLabels.draw && (
              <div className="flex justify-between gap-3">
                <span className="text-gray-500 dark:text-gray-400">زمان قرعه‌کشی:</span>
                <span className="font-mono font-bold text-gray-900 dark:text-white" dir="ltr">{scheduleLabels.draw}</span>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <span className="text-gray-500 dark:text-gray-400">زیرساخت ربات:</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-300">
                {hasBaleBot && hasTelegramBot ? 'بله + تلگرام' : hasBaleBot ? 'ربات بله' : hasTelegramBot ? 'ربات تلگرام' : 'آماده اتصال'}
              </span>
            </div>
          </div>
        </div>

        {/* Executive KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25">
            <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">کل بودجه پیشنهادی</div>
            <div className="text-base sm:text-lg font-black text-gray-900 dark:text-white mt-1 tabular-nums">
              {formatToman(financial.totalCampaignCost)}
            </div>
            <div className="text-[10px] text-gray-600 dark:text-gray-400 mt-0.5">
              جوایز ({financial.totalWinners} برنده) + چاپ {proposal.plannedCartons.toLocaleString('fa-IR')} کارت
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/70 dark:bg-indigo-950/25">
            <div className="text-[11px] font-bold text-indigo-800 dark:text-indigo-300">مشتریان احرازشده پیش‌بینی</div>
            <div className="text-base sm:text-lg font-black text-gray-900 dark:text-white mt-1 tabular-nums">
              {financial.expectedParticipants.toLocaleString('fa-IR')} نفر
            </div>
            <div className="text-[10px] text-gray-600 dark:text-gray-400 mt-0.5">
              نرخ اسکن {proposal.expectedScanRatePct}٪ + نظرسنجی کامل
            </div>
          </div>
          <div className="p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/60">
            <div className="text-[11px] font-bold text-gray-600 dark:text-gray-300">هزینه جذب هر سرنخ (CPL)</div>
            <div className="text-base sm:text-lg font-black text-gray-900 dark:text-white mt-1 tabular-nums">
              {formatToman(financial.costPerVerifiedLead)}
            </div>
            <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">
              همراه با عضویت دائم ربات مشتریان
            </div>
          </div>
          <div
            className={`p-3.5 rounded-xl border ${
              financial.roiPct >= 0
                ? 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/25'
                : 'border-rose-200 dark:border-rose-800/60 bg-rose-50/70 dark:bg-rose-950/25'
            }`}
          >
            <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
              <TrendingUp size={13} />
              <span>نرخ بازگشت سرمایه (ROI)</span>
            </div>
            <div className="text-base sm:text-lg font-black text-gray-900 dark:text-white mt-1 tabular-nums">
              {financial.roiPct >= 0 ? '+' : ''}{financial.roiPct.toLocaleString('fa-IR')}٪
            </div>
            <div className="text-[10px] text-gray-600 dark:text-gray-400 mt-0.5">
              نقطه سربه‌سر: تنها {financial.paybackOrders.toLocaleString('fa-IR')} سفارش
            </div>
          </div>
        </div>

        {/* Section 1: Summary & Problem */}
        <div className="space-y-3">
          <h3 className="text-sm font-black text-gray-900 dark:text-white border-r-4 border-indigo-600 pr-2.5">
            ۱. خلاصه مدیریتی، بیان مسئله و مخاطب هدف
          </h3>
          <p className="text-xs sm:text-sm text-gray-800 dark:text-gray-200 leading-relaxed bg-gray-50/80 dark:bg-gray-800/50 p-3.5 rounded-xl border border-gray-200/70 dark:border-gray-700/70">
            {proposal.executiveSummary}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl border border-rose-200/70 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20">
              <div className="font-black text-rose-800 dark:text-rose-300 mb-1">مسئله و ضرورت اجرا</div>
              <p className="text-gray-700 dark:text-gray-300 leading-relaxed">{proposal.problemStatement}</p>
            </div>
            <div className="p-3 rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/40 dark:bg-blue-950/20">
              <div className="font-black text-blue-800 dark:text-blue-300 mb-1">مخاطبان و سگمنت هدف</div>
              <p className="text-gray-700 dark:text-gray-300 leading-relaxed">{proposal.targetAudience}</p>
            </div>
          </div>
        </div>

        {/* Baseline Strip */}
        {baseline && !loadingBaseline && (
          <div className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/40 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="font-black text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
              <BarChart3 size={14} className="text-indigo-600" />
              <span>وضعیت پایه CRM فعلی:</span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[11px] font-bold text-gray-700 dark:text-gray-300">
              <span>مشتریان: <strong>{baseline.totalCustomers.toLocaleString('fa-IR')}</strong></span>
              <span>اعضای ربات: <strong>{baseline.botMembers.toLocaleString('fa-IR')}</strong></span>
              <span>نظرسنجی‌ها: <strong>{baseline.totalFeedbacks.toLocaleString('fa-IR')}</strong></span>
              <span>NPS فعلی: <strong>{baseline.avgNps}</strong></span>
              <span>CSAT: <strong>{baseline.avgCsat}/5</strong></span>
            </div>
          </div>
        )}

        {/* Section 2: Specialized SMART Goals */}
        <div className="space-y-3">
          <h3 className="text-sm font-black text-gray-900 dark:text-white border-r-4 border-emerald-600 pr-2.5">
            ۲. ماتریس اهداف تخصصی و شاخص‌های کلیدی عملکرد (SMART KPIs)
          </h3>
          <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">
            <table className="w-full text-xs text-right">
              <thead className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
                <tr>
                  <th className="p-2.5 font-black w-8 text-center">#</th>
                  <th className="p-2.5 font-black">هدف راهبردی و شرح عملیاتی</th>
                  <th className="p-2.5 font-black">شاخص سنجش (KPI)</th>
                  <th className="p-2.5 font-black">هدف کمی</th>
                  <th className="p-2.5 font-black">مسئول</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {(proposal.strategicGoals || []).map((g, idx) => {
                  const cat = GOAL_CATEGORIES.find(c => c.value === g.category) || GOAL_CATEGORIES[5];
                  return (
                    <tr key={g.id || idx} className="bg-white dark:bg-gray-900/60">
                      <td className="p-2.5 text-center font-black text-gray-500">{idx + 1}</td>
                      <td className="p-2.5">
                        <div className="font-black text-gray-900 dark:text-white">{g.title}</div>
                        {g.description && (
                          <div className="text-[11px] text-gray-600 dark:text-gray-400 mt-0.5 leading-relaxed">{g.description}</div>
                        )}
                        <div className="mt-1 flex flex-wrap gap-1">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${cat.badgeClass}`}>{cat.label}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                            {g.priority === 'high' ? 'اولویت بالا' : g.priority === 'medium' ? 'اولویت متوسط' : 'تکمیلی'}
                          </span>
                        </div>
                      </td>
                      <td className="p-2.5">
                        <div className="font-bold text-gray-800 dark:text-gray-200">{g.kpiMetric}</div>
                        <div className="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">{g.measurementMethod}</div>
                      </td>
                      <td className="p-2.5 font-black text-emerald-700 dark:text-emerald-300">{g.targetValue}</td>
                      <td className="p-2.5 text-gray-700 dark:text-gray-300 font-bold">{g.ownerUnit}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Note-style Freeform Goals Preview */}
          {proposal.freeformGoalNotes?.trim() && (
            <div className="p-4 rounded-xl border-2 border-dashed border-amber-400/80 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/20 space-y-1.5">
              <div className="text-xs font-black text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                <StickyNote size={14} />
                <span>یادداشت‌های اختصاصی اهداف و نکات مدیریتی</span>
              </div>
              <div className="text-xs text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">
                {proposal.freeformGoalNotes}
              </div>
            </div>
          )}
        </div>

        {/* Section 3: Prizes & Budget */}
        <div className="space-y-3">
          <h3 className="text-sm font-black text-gray-900 dark:text-white border-r-4 border-amber-600 pr-2.5">
            ۳. ساختار جوایز و برآورد بودجه طرح
          </h3>
          <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800">
            <table className="w-full text-xs text-right">
              <thead className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
                <tr>
                  <th className="p-2.5 font-black">رتبه</th>
                  <th className="p-2.5 font-black">شرح جایزه</th>
                  <th className="p-2.5 font-black text-center">تعداد برنده</th>
                  <th className="p-2.5 font-black text-left">برآورد واحد</th>
                  <th className="p-2.5 font-black text-left">جمع ردیف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {(proposal.prizeBudgets || []).map((p, idx) => (
                  <tr key={p.prizeId || idx} className="bg-white dark:bg-gray-900/60">
                    <td className="p-2.5 font-black">رتبه {p.rank}</td>
                    <td className="p-2.5 font-bold text-gray-900 dark:text-white">{p.title}</td>
                    <td className="p-2.5 text-center font-black">{p.winnerCount.toLocaleString('fa-IR')} نفر</td>
                    <td className="p-2.5 text-left tabular-nums">{formatToman(p.unitCostToman)}</td>
                    <td className="p-2.5 text-left font-black tabular-nums">{formatToman(p.winnerCount * p.unitCostToman)}</td>
                  </tr>
                ))}
                <tr className="bg-gray-50 dark:bg-gray-800/70 font-bold">
                  <td colSpan={4} className="p-2.5">
                    هزینه چاپ کارت/لیبل QR ({proposal.plannedCartons.toLocaleString('fa-IR')} عدد × {formatToman(proposal.printCostPerCardToman)})
                  </td>
                  <td className="p-2.5 text-left tabular-nums">{formatToman(financial.printBudget)}</td>
                </tr>
                <tr className="bg-amber-50 dark:bg-amber-950/40 font-black text-amber-900 dark:text-amber-200">
                  <td colSpan={4} className="p-2.5">جمع کل بودجه پیشنهادی طرح</td>
                  <td className="p-2.5 text-left tabular-nums">{formatToman(financial.totalCampaignCost)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {proposal.roiNarrative && (
            <div className="p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60 text-xs text-gray-800 dark:text-gray-200 leading-relaxed">
              <strong className="text-emerald-800 dark:text-emerald-300">جمع‌بندی اقتصادی: </strong>
              {proposal.roiNarrative}
            </div>
          )}
        </div>

        {/* Section 4 & 5: Operational Steps & Risk Mitigations */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2.5">
            <h3 className="text-sm font-black text-gray-900 dark:text-white border-r-4 border-blue-600 pr-2.5">
              ۴. فازبندی و برنامه اجرایی
            </h3>
            <div className="space-y-2">
              {(proposal.operationalSteps || []).map((step, i) => (
                <div key={i} className="p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/40 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-blue-700 dark:text-blue-300">{step.phase}: {step.title}</span>
                    <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 shrink-0">{step.timing}</span>
                  </div>
                  <div className="text-[11px] text-gray-600 dark:text-gray-300 mt-1">
                    مسئول: <strong>{step.owner}</strong> • خروجی: {step.deliverable}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-sm font-black text-gray-900 dark:text-white border-r-4 border-rose-600 pr-2.5 flex items-center gap-1.5">
              <ShieldCheck size={15} className="text-rose-600" />
              <span>۵. کنترل ریسک و پیشگیری از تقلب</span>
            </h3>
            <div className="space-y-2">
              {(proposal.riskMitigations || []).map((rm, i) => (
                <div key={i} className="p-3 rounded-xl border border-rose-200/70 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 text-xs">
                  <div className="font-black text-rose-800 dark:text-rose-300">{rm.risk}</div>
                  <div className="text-[11px] text-gray-700 dark:text-gray-300 mt-1 leading-relaxed">{rm.mitigation}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Management Recommendations */}
        {(proposal.managementRecommendations || []).length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-black text-gray-900 dark:text-white border-r-4 border-purple-600 pr-2.5">
              ۶. توصیه‌های تکمیلی به مدیریت
            </h3>
            <ul className="space-y-1.5 text-xs text-gray-800 dark:text-gray-200 bg-gray-50/70 dark:bg-gray-800/40 p-3.5 rounded-xl border border-gray-200 dark:border-gray-800">
              {proposal.managementRecommendations.map((rec, i) => (
                <li key={i} className="flex items-start gap-2">
                  <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                  <span>{rec}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* AI PROPOSAL WIZARD MODAL */}
      {aiWizardOpen && (
        <div
          role="dialog"
          className="fixed inset-0 z-[130] bg-black/65 backdrop-blur-xs flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
          dir="rtl"
        >
          <form
            onSubmit={handleGenerateWithAi}
            className="w-full max-w-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden my-4 shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between bg-indigo-50/60 dark:bg-indigo-950/30">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                  <Bot size={18} />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-gray-900 dark:text-white">
                    دستیار هوشمند تدوین پروپوزال مدیریتی
                  </h3>
                  <p className="text-[11px] text-gray-600 dark:text-gray-400">
                    چند سوال کوتاه را انتخاب یا تکمیل کنید و اهداف خود را تشریحی بنویسید تا پروپوزال تخصصی آماده ارائه به مدیریت تولید شود.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !aiGenerating && setAiWizardOpen(false)}
                className="p-2 rounded-lg text-gray-500 hover:bg-gray-200/70 dark:hover:bg-gray-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[72vh] overflow-y-auto">
              {/* Q1 */}
              <div className="space-y-1.5">
                <label className="block font-black text-gray-800 dark:text-gray-100">
                  ۱. مهم‌ترین هدف تجاری شما از این قرعه‌کشی چیست؟
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {AI_QUESTION_PRESETS.primaryGoal.map(opt => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setAiPrimaryGoal(opt)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold text-right cursor-pointer transition-colors ${
                        aiPrimaryGoal === opt
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={aiPrimaryGoal}
                  onChange={e => setAiPrimaryGoal(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>

              {/* Q2 */}
              <div className="space-y-1.5">
                <label className="block font-black text-gray-800 dark:text-gray-100">
                  ۲. مخاطب و مشتری هدف اصلی چه گروهی است؟
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {AI_QUESTION_PRESETS.targetAudience.map(opt => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setAiTargetAudience(opt)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                        aiTargetAudience === opt
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={aiTargetAudience}
                  onChange={e => setAiTargetAudience(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>

              {/* Q3 */}
              <div className="space-y-1.5">
                <label className="block font-black text-gray-800 dark:text-gray-100">
                  ۳. سطح بودجه و سبک جوایز مدنظر مدیریت؟
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {AI_QUESTION_PRESETS.budgetTier.map(opt => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setAiBudgetTier(opt)}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                        aiBudgetTier === opt
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={aiBudgetTier}
                  onChange={e => setAiBudgetTier(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                />
              </div>

              {/* Q4 & Q5 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-black text-gray-800 dark:text-gray-100">
                    ۴. چالش یا گلوگاه فعلی چیست؟
                  </label>
                  <select
                    value={aiMainPainPoint}
                    onChange={e => setAiMainPainPoint(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white font-bold"
                  >
                    {AI_QUESTION_PRESETS.mainPainPoint.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-black text-gray-800 dark:text-gray-100">
                    ۵. افق زمانی اجرای کمپین؟
                  </label>
                  <select
                    value={aiDurationHorizon}
                    onChange={e => setAiDurationHorizon(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white font-bold"
                  >
                    {AI_QUESTION_PRESETS.durationHorizon.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Descriptive Freeform Objectives */}
              <div className="space-y-1.5 p-3.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800">
                <label className="block font-black text-amber-900 dark:text-amber-300">
                  ۶. شرح تشریحی اهداف، دغدغه‌ها و نکات خاص مدنظر شما برای مدیریت (اختیاری ولی بسیار مؤثر):
                </label>
                <textarea
                  rows={4}
                  value={aiDescriptiveGoals}
                  onChange={e => setAiDescriptiveGoals(e.target.value)}
                  placeholder="مثال: می‌خواهیم روی محصول جدید نخ رنگی مانور بدهیم، خریداران شهرستان‌ها را مستقیم به ربات بله وصل کنیم، نارضایتی‌های بسته‌بندی را ریشه‌یابی کنیم و به مدیرعامل ثابت کنیم هزینه جوایز با ۲ سفارش جدید برمی‌گردد..."
                  className="w-full p-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-white dark:bg-gray-900 text-gray-900 dark:text-white leading-relaxed outline-none focus:border-amber-500"
                />
              </div>

              {mode === 'campaign' && selectedCampaign && (
                <label className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiAutoSave}
                    onChange={e => setAiAutoSave(e.target.checked)}
                    className="rounded border-gray-300 text-indigo-600"
                  />
                  <span>پس از تولید، پروپوزال به‌صورت خودکار در کمپین «{selectedCampaign.title}» ذخیره شود</span>
                </label>
              )}

              {aiError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 font-bold">
                  {aiError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={aiGenerating}
                onClick={() => setAiWizardOpen(false)}
                className="min-h-[40px] px-4 rounded-xl border border-gray-300 dark:border-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer disabled:opacity-50"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={aiGenerating}
                className="min-h-[40px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-60 shadow-sm"
              >
                {aiGenerating ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>در حال تدوین تخصصی پروپوزال با هوش مصنوعی...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={15} />
                    <span>تولید پروپوزال حرفه‌ای برای مدیریت</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
