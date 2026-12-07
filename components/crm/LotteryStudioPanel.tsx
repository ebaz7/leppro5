import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import {
  Activity,
  AlertTriangle,
  Award,
  Ban,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  Trophy,
  X
} from 'lucide-react';
import { apiCall } from '../../services/apiService';
import { saveWorkbookAndOpen } from '../../services/fileService';
import { LotteryCampaign, LotteryCode, LotteryProposalData } from '../../types';
import { InstagramDrawStageModal } from './InstagramDrawStageModal';
import { LotteryProposalPanel, LotteryProposalDraft } from './LotteryProposalPanel';
import { SurveyScientificReportModal } from './SurveyScientificReportModal';

interface EnrichedCampaign extends LotteryCampaign {
  stats?: {
    totalCodes: number;
    unusedCount: number;
    redeemedCount: number;
    voidCount: number;
    winnersCount: number;
  };
}

interface EnrichedLotteryCode extends LotteryCode {
  telegramUrl?: string;
  baleUrl?: string;
  telegramAddress?: string;
  baleAddress?: string;
  webChoiceUrl?: string;
  primaryQrUrl?: string;
}

interface BotLinksInfo {
  tgHandle?: string;
  baleHandle?: string;
  telegramAddress?: string;
  baleAddress?: string;
  telegramBaseUrl?: string;
  baleBaseUrl?: string;
  telegramUrl?: string;
  baleUrl?: string;
  webChoiceUrl?: string;
  primaryQrUrl?: string;
}

export const LotteryStudioPanel: React.FC = () => {
  const [campaigns, setCampaigns] = useState<EnrichedCampaign[]>([]);
  const [botLinks, setBotLinks] = useState<BotLinksInfo>({});
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [codes, setCodes] = useState<EnrichedLotteryCode[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(true);
  const [loadingCodes, setLoadingCodes] = useState(false);

  // Sub-views inside Lottery Studio
  const [studioTab, setStudioTab] = useState<'codes' | 'print' | 'proposal'>('codes');
  const [scientificFeedbackId, setScientificFeedbackId] = useState<string | null>(null);
  const [printFormat, setPrintFormat] = useState<'a4_cards' | 'carton_stickers'>('a4_cards');
  const [printScope, setPrintScope] = useState<'unused' | 'all'>('unused');
  const [qrTargetOverride, setQrTargetOverride] = useState<'both' | 'chooser' | 'telegram' | 'bale'>('both');
  const [showScheduleOnPrint, setShowScheduleOnPrint] = useState<boolean>(true);
  const [qrPairMap, setQrPairMap] = useState<Record<string, { telegram?: string; bale?: string; chooser?: string }>>({});
  const [generatingQr, setGeneratingQr] = useState(false);

  // Filters & actions
  const [statusFilter, setStatusFilter] = useState<'all' | 'unused' | 'redeemed' | 'void'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Batch Generation Form
  const [batchCount, setBatchCount] = useState<number>(24);
  const [batchPermit, setBatchPermit] = useState<string>('');
  const [batchNote, setBatchNote] = useState<string>('');
  const [isGeneratingCodes, setIsGeneratingCodes] = useState(false);

  // Create Campaign Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isSavingCampaign, setIsSavingCampaign] = useState(false);
  const [newCampaignTitle, setNewCampaignTitle] = useState('');
  const [newCampaignPrefix, setNewCampaignPrefix] = useState('LPN');
  const [newCampaignDate, setNewCampaignDate] = useState('');
  const [newCampaignDrawTime, setNewCampaignDrawTime] = useState('');
  const [newCampaignDeadlineDate, setNewCampaignDeadlineDate] = useState('');
  const [newCampaignDeadlineTime, setNewCampaignDeadlineTime] = useState('23:59');
  const [newCampaignPlatform, setNewCampaignPlatform] = useState<'both' | 'telegram' | 'bale'>('both');
  const [newCampaignDesc, setNewCampaignDesc] = useState('');
  const [newPrizes, setNewPrizes] = useState<Array<{ title: string; winnerCount: number }>>([
    { title: 'جایزه اول (سکه یا اعتبار ویژه خرید)', winnerCount: 1 },
    { title: 'جایزه دوم (تخفیف اختصاصی بار بعدی)', winnerCount: 3 }
  ]);

  // Edit Campaign Schedule Modal
  const [isEditScheduleOpen, setIsEditScheduleOpen] = useState(false);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [editDrawDate, setEditDrawDate] = useState('');
  const [editDrawTime, setEditDrawTime] = useState('');
  const [editDeadlineDate, setEditDeadlineDate] = useState('');
  const [editDeadlineTime, setEditDeadlineTime] = useState('23:59');

  // Instagram Stage Modal
  const [isStageOpen, setIsStageOpen] = useState(false);

  const selectedCampaign = useMemo(
    () => campaigns.find(c => c.id === selectedCampaignId) || null,
    [campaigns, selectedCampaignId]
  );

  const fetchCampaigns = async (preserveSelection = true) => {
    setLoadingCampaigns(true);
    try {
      const res = await apiCall<{ success: boolean; campaigns: EnrichedCampaign[]; botLinks: BotLinksInfo }>(
        '/crm/lottery/campaigns'
      );
      const list = Array.isArray(res.campaigns) ? res.campaigns : [];
      setCampaigns(list);
      setBotLinks(res.botLinks || {});
      if (list.length > 0) {
        if (!preserveSelection || !selectedCampaignId || !list.some(c => c.id === selectedCampaignId)) {
          setSelectedCampaignId(list[0].id);
        }
      } else {
        setSelectedCampaignId('');
        setCodes([]);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در دریافت کمپین‌های قرعه‌کشی' });
    } finally {
      setLoadingCampaigns(false);
    }
  };

  const fetchCodesForCampaign = async (cmpId: string) => {
    if (!cmpId) {
      setCodes([]);
      return;
    }
    setLoadingCodes(true);
    try {
      const res = await apiCall<{
        success: boolean;
        campaign: EnrichedCampaign;
        botLinks: BotLinksInfo;
        codes: EnrichedLotteryCode[];
      }>(`/crm/lottery/campaigns/${encodeURIComponent(cmpId)}/codes`);
      setCodes(Array.isArray(res.codes) ? res.codes : []);
      if (res.botLinks) setBotLinks(res.botLinks);
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در دریافت لیست کدهای قرعه‌کشی' });
    } finally {
      setLoadingCodes(false);
    }
  };

  useEffect(() => {
    fetchCampaigns(false);
  }, []);

  useEffect(() => {
    if (selectedCampaignId) {
      fetchCodesForCampaign(selectedCampaignId);
    }
  }, [selectedCampaignId]);

  const filteredCodes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return codes.filter(c => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        (c.customerName || '').toLowerCase().includes(q) ||
        (c.maskedPhone || '').toLowerCase().includes(q) ||
        (c.ticketSerial || '').toLowerCase().includes(q) ||
        (c.permitNumber || '').toLowerCase().includes(q) ||
        (c.batchNote || '').toLowerCase().includes(q)
      );
    });
  }, [codes, statusFilter, searchTerm]);

  const printableCodes = useMemo(() => {
    const base = printScope === 'unused' ? codes.filter(c => c.status === 'unused') : codes.filter(c => c.status !== 'void');
    return base.slice(0, 120);
  }, [codes, printScope]);

  const resolveCodeTelegramUrl = (codeItem: EnrichedLotteryCode) => {
    if (codeItem.telegramUrl) return codeItem.telegramUrl;
    if (botLinks.tgHandle) return `https://t.me/${botLinks.tgHandle}?start=${encodeURIComponent(`lot_${codeItem.code}`)}`;
    return '';
  };

  const resolveCodeBaleUrl = (codeItem: EnrichedLotteryCode) => {
    if (codeItem.baleUrl) return codeItem.baleUrl;
    if (botLinks.baleHandle) return `https://ble.ir/${botLinks.baleHandle}?start=${encodeURIComponent(`lot_${codeItem.code}`)}`;
    return '';
  };

  const resolveCodeChooserUrl = (codeItem: EnrichedLotteryCode) => {
    if (codeItem.webChoiceUrl) return codeItem.webChoiceUrl;
    const base = botLinks.webChoiceUrl
      ? botLinks.webChoiceUrl.split('?')[0]
      : `${typeof window !== 'undefined' ? window.location.origin : 'https://dlkam.ir'}/#lottery`;
    return `${base}?code=${encodeURIComponent(codeItem.code)}`;
  };

  const formatScheduleValue = (dateStr?: string, timeStr?: string) => {
    const d = String(dateStr || '').trim();
    const t = String(timeStr || '').trim();
    if (!d && !t) return '';
    if (d && t) return `${d} (${t})`;
    return d || t;
  };

  const formatDualShareText = (codeItem: EnrichedLotteryCode) => {
    const tg = resolveCodeTelegramUrl(codeItem);
    const bale = resolveCodeBaleUrl(codeItem);
    const web = resolveCodeChooserUrl(codeItem);
    const deadlineText = formatScheduleValue(
      selectedCampaign?.registrationDeadlineShamsi,
      selectedCampaign?.registrationDeadlineTime
    );
    const drawText = formatScheduleValue(selectedCampaign?.drawDateShamsi, selectedCampaign?.drawTime);
    const lines = [
      `🎟️ کد قرعه‌کشی شما: ${codeItem.code}`,
      `برای ثبت کد، به دلخواه از طریق بله یا تلگرام وارد شوید:`
    ];
    if (deadlineText) lines.push(`⏳ مهلت ثبت کد: ${deadlineText}`);
    if (drawText) lines.push(`📅 زمان قرعه‌کشی: ${drawText}`);
    if (bale) lines.push(`🟢 ربات بله: ${bale}`);
    if (tg) lines.push(`🔵 ربات تلگرام: ${tg}`);
    if (web) lines.push(`🌐 صفحه انتخاب سریع: ${web}`);
    return lines.join('\n');
  };

  // Generate QR data URLs whenever printable codes or QR target changes
  useEffect(() => {
    if (studioTab !== 'print' || printableCodes.length === 0) return;
    let cancelled = false;
    setGeneratingQr(true);

    const makeQr = async (text: string) => {
      if (!text) return '';
      try {
        return await QRCode.toDataURL(text, {
          width: 240,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0f172a', light: '#ffffff' }
        });
      } catch {
        return '';
      }
    };

    (async () => {
      const nextMap: Record<string, { telegram?: string; bale?: string; chooser?: string }> = {};
      for (const item of printableCodes) {
        const tgUrl = resolveCodeTelegramUrl(item);
        const baleUrl = resolveCodeBaleUrl(item);
        const chooserUrl = resolveCodeChooserUrl(item);

        const [tgQr, baleQr, chooserQr] = await Promise.all([
          (qrTargetOverride === 'both' || qrTargetOverride === 'telegram') && tgUrl ? makeQr(tgUrl) : Promise.resolve(''),
          (qrTargetOverride === 'both' || qrTargetOverride === 'bale') && baleUrl ? makeQr(baleUrl) : Promise.resolve(''),
          qrTargetOverride === 'chooser' || (!tgUrl && !baleUrl) ? makeQr(chooserUrl || item.code) : Promise.resolve('')
        ]);

        nextMap[item.id] = {
          telegram: tgQr,
          bale: baleQr,
          chooser: chooserQr
        };
      }
      if (!cancelled) {
        setQrPairMap(nextMap);
        setGeneratingQr(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [studioTab, printableCodes, qrTargetOverride, botLinks.tgHandle, botLinks.baleHandle, botLinks.webChoiceUrl]);

  const printablePages = useMemo(() => {
    const perPage = printFormat === 'a4_cards' ? 8 : 12;
    const chunks: EnrichedLotteryCode[][] = [];
    for (let i = 0; i < printableCodes.length; i += perPage) {
      chunks.push(printableCodes.slice(i, i + perPage));
    }
    return chunks;
  }, [printableCodes, printFormat]);

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCampaignTitle.trim()) {
      setFeedback({ type: 'error', text: 'عنوان جشنواره قرعه‌کشی الزامی است.' });
      return;
    }
    const validPrizes = newPrizes
      .map((p, idx) => ({
        rank: idx + 1,
        title: p.title.trim(),
        winnerCount: Math.max(1, Number(p.winnerCount) || 1)
      }))
      .filter(p => p.title);

    if (validPrizes.length === 0) {
      setFeedback({ type: 'error', text: 'حداقل یک جایزه برای کمپین تعریف کنید.' });
      return;
    }

    setIsSavingCampaign(true);
    setFeedback(null);
    try {
      const res = await apiCall<{ success: boolean; campaign: EnrichedCampaign }>('/crm/lottery/campaigns', 'POST', {
        title: newCampaignTitle.trim(),
        prefix: newCampaignPrefix.trim() || 'LPN',
        drawDateShamsi: newCampaignDate.trim(),
        drawTime: newCampaignDrawTime.trim(),
        registrationDeadlineShamsi: newCampaignDeadlineDate.trim(),
        registrationDeadlineTime: newCampaignDeadlineTime.trim(),
        targetPlatform: newCampaignPlatform,
        description: newCampaignDesc.trim(),
        prizes: validPrizes
      });
      setIsCreateModalOpen(false);
      setNewCampaignTitle('');
      setNewCampaignDesc('');
      setNewCampaignDate('');
      setNewCampaignDrawTime('');
      setNewCampaignDeadlineDate('');
      setNewCampaignDeadlineTime('23:59');
      await fetchCampaigns(false);
      if (res.campaign?.id) {
        setSelectedCampaignId(res.campaign.id);
      }
      setFeedback({ type: 'success', text: `کمپین «${res.campaign.title}» ایجاد شد. اکنون کدهای یک‌بارمصرف بسازید.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در ایجاد کمپین قرعه‌کشی' });
    } finally {
      setIsSavingCampaign(false);
    }
  };

  const handleActivateCampaignFromProposal = async (draft: LotteryProposalDraft) => {
    setFeedback(null);
    const res = await apiCall<{ success: boolean; campaign: EnrichedCampaign }>('/crm/lottery/campaigns', 'POST', {
      title: draft.title,
      prefix: draft.prefix,
      targetPlatform: draft.targetPlatform,
      registrationDeadlineShamsi: draft.registrationDeadlineShamsi,
      registrationDeadlineTime: draft.registrationDeadlineTime,
      drawDateShamsi: draft.drawDateShamsi,
      drawTime: draft.drawTime,
      description: draft.description,
      prizes: draft.prizes,
      proposal: draft.proposal
    });
    await fetchCampaigns(false);
    if (res.campaign?.id) {
      setSelectedCampaignId(res.campaign.id);
    }
    setStudioTab('codes');
    setFeedback({
      type: 'success',
      text: `طرح مصوب با عنوان «${res.campaign?.title || draft.title}» همراه با پروپوزال اختصاصی آن فعال شد. اکنون می‌توانید سری کدهای یک‌بارمصرف تولید و چاپ کنید.`
    });
  };

  const handleSaveCampaignProposal = async (
    campaignId: string,
    proposal: LotteryProposalData,
    prizes?: { rank: number; title: string; winnerCount: number }[]
  ) => {
    const payload: Record<string, unknown> = { proposal };
    if (prizes && prizes.length > 0) {
      payload.prizes = prizes;
    }
    await apiCall(`/crm/lottery/campaigns/${encodeURIComponent(campaignId)}`, 'PUT', payload);
    await fetchCampaigns(true);
  };

  const openEditScheduleModal = () => {
    if (!selectedCampaign) return;
    setEditDrawDate(selectedCampaign.drawDateShamsi || '');
    setEditDrawTime(selectedCampaign.drawTime || '');
    setEditDeadlineDate(selectedCampaign.registrationDeadlineShamsi || '');
    setEditDeadlineTime(selectedCampaign.registrationDeadlineTime || '23:59');
    setIsEditScheduleOpen(true);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampaign) return;
    setIsSavingSchedule(true);
    setFeedback(null);
    try {
      await apiCall(`/crm/lottery/campaigns/${encodeURIComponent(selectedCampaign.id)}`, 'PUT', {
        drawDateShamsi: editDrawDate.trim(),
        drawTime: editDrawTime.trim(),
        registrationDeadlineShamsi: editDeadlineDate.trim(),
        registrationDeadlineTime: editDeadlineTime.trim()
      });
      setIsEditScheduleOpen(false);
      await fetchCampaigns(true);
      setFeedback({
        type: 'success',
        text: 'مهلت ثبت کد و زمان برگزاری قرعه‌کشی با موفقیت ذخیره شد و روی کارت‌ها و QR کدها نمایش داده می‌شود.'
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در ذخیره زمان‌بندی جشنواره' });
    } finally {
      setIsSavingSchedule(false);
    }
  };

  const handleGenerateBatch = async () => {
    if (!selectedCampaignId) return;
    setIsGeneratingCodes(true);
    setFeedback(null);
    try {
      const qty = Math.max(1, Math.min(500, Number(batchCount) || 20));
      const res = await apiCall<{ success: boolean; count: number }>(
        `/crm/lottery/campaigns/${encodeURIComponent(selectedCampaignId)}/codes`,
        'POST',
        {
          count: qty,
          permitNumber: batchPermit.trim(),
          batchNote: batchNote.trim()
        }
      );
      setBatchPermit('');
      setBatchNote('');
      await Promise.all([fetchCodesForCampaign(selectedCampaignId), fetchCampaigns(true)]);
      setFeedback({
        type: 'success',
        text: `${res.count} کد یک‌بارمصرف با موفقیت تولید شد. برای چاپ کارت A4 یا لیبل کارتن روی تب «استودیوی چاپ QR» کلیک کنید.`
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در تولید کدهای یک‌بارمصرف' });
    } finally {
      setIsGeneratingCodes(false);
    }
  };

  const handleToggleCampaignStatus = async () => {
    if (!selectedCampaign) return;
    const nextStatus = selectedCampaign.status === 'active' ? 'closed' : 'active';
    try {
      await apiCall(`/crm/lottery/campaigns/${encodeURIComponent(selectedCampaign.id)}`, 'PUT', {
        status: nextStatus
      });
      await fetchCampaigns(true);
      setFeedback({
        type: 'success',
        text: nextStatus === 'active' ? 'کمپین مجدداً فعال شد.' : 'ثبت کد جدید برای این کمپین بسته شد.'
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در تغییر وضعیت کمپین' });
    }
  };

  const handleVoidCode = async (codeId: string) => {
    try {
      await apiCall(`/crm/lottery/codes/${encodeURIComponent(codeId)}/void`, 'PUT', {});
      setCodes(prev => prev.map(c => (c.id === codeId ? { ...c, status: 'void' } : c)));
      await fetchCampaigns(true);
      setFeedback({ type: 'success', text: 'کد انتخاب‌شده ابطال شد.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'خطا در ابطال کد' });
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {}
  };

  const handleExportExcel = () => {
    if (!selectedCampaign) return;
    const rows = filteredCodes.map(c => ({
      'کد قرعه‌کشی': c.code,
      'وضعیت': c.status === 'redeemed' ? 'ثبت‌شده با نظرسنجی' : c.status === 'void' ? 'باطل شده' : 'آماده ثبت',
      'شماره شانس': c.ticketSerial || '-',
      'نام مشتری': c.customerName || '-',
      'موبایل (ماسک‌شده)': c.maskedPhone || '-',
      'پلتفرم': c.platform === 'telegram' ? 'تلگرام' : c.platform === 'bale' ? 'بله' : '-',
      'شماره حواله / سری': c.permitNumber || '-',
      'یادداشت سری چاپ': c.batchNote || '-',
      'لینک مستقیم بله': resolveCodeBaleUrl(c),
      'لینک مستقیم تلگرام': resolveCodeTelegramUrl(c),
      'لینک صفحه انتخاب (وب)': resolveCodeChooserUrl(c)
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'LotteryCodes');
    void saveWorkbookAndOpen(XLSX, wb, `lottery-${selectedCampaign.prefix}.xlsx`);
  };

  const handlePrintSheet = () => {
    window.print();
  };

  const missingBots: string[] = [];
  if (!botLinks.baleHandle) missingBots.push('بله');
  if (!botLinks.tgHandle) missingBots.push('تلگرام');
  const hasBothBotHandles = missingBots.length === 0;
  const campaignBaleBaseUrl = botLinks.baleBaseUrl || (botLinks.baleHandle ? `https://ble.ir/${botLinks.baleHandle}` : '');
  const campaignTelegramBaseUrl = botLinks.telegramBaseUrl || (botLinks.tgHandle ? `https://t.me/${botLinks.tgHandle}` : '');
  const campaignWebChoiceUrl =
    botLinks.webChoiceUrl || `${typeof window !== 'undefined' ? window.location.origin : 'https://dlkam.ir'}/#lottery`;

  return (
    <div className="space-y-4 sm:space-y-5 animate-fade-in" dir="rtl">
      {/* Feedback Alert */}
      {feedback && (
        <div
          className={`no-print p-3.5 rounded-2xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === 'success' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="p-1 opacity-70 hover:opacity-100">
            <X size={15} />
          </button>
        </div>
      )}

      {/* Bot Config Warning Banner if Telegram or Bale bot username is missing */}
      {!loadingCampaigns && !hasBothBotHandles && (
        <div className="no-print p-3.5 rounded-2xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-start gap-2.5">
          <AlertTriangle size={18} className="shrink-0 text-amber-600 mt-0.5" />
          <div>
            آیدی ربات <b>{missingBots.join(' و ')}</b> در تنظیمات سامانه ثبت نشده است. برای اینکه لینک مستقیم و QR هر دو پیام‌رسان بله و تلگرام کنار هم نمایش داده شود، در بخش «تنظیمات سیستم ← لینک ربات‌های خروج مشتری» آیدی یا لینک هر دو ربات را ذخیره کنید.
          </div>
        </div>
      )}

      {/* Top Campaign Control Card */}
      <div className="no-print glass-panel rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white/95 dark:bg-gray-900/95 p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-100 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 flex items-center justify-center text-amber-700 dark:text-amber-300 shrink-0">
              <Ticket size={22} />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-gray-900 dark:text-white">
                مدیریت کد قرعه‌کشی، چاپ QR و استودیوی اینستاگرام
              </h3>
              <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400">
                تولید کد یک‌بارمصرف با الزام نظرسنجی در ربات، چاپ کارت A4 و لیبل کارتن، قرعه‌کشی زنده
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="flex-1 sm:flex-none min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus size={16} />
              <span>جشنواره جدید</span>
            </button>

            {selectedCampaign && (
              <button
                type="button"
                onClick={() => setIsStageOpen(true)}
                className="flex-1 sm:flex-none min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-400 dark:hover:bg-amber-300 text-amber-300 dark:text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
              >
                <Trophy size={16} />
                <span>صحنه قرعه‌کشی و لایو اینستاگرام</span>
              </button>
            )}
          </div>
        </div>

        {/* Campaign Selector Row */}
        {loadingCampaigns ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs font-bold text-gray-500">
            <Loader2 size={18} className="animate-spin text-blue-600" />
            <span>در حال دریافت کمپین‌ها...</span>
          </div>
        ) : campaigns.length === 0 ? (
          <div className="p-6 rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/30 text-center space-y-3">
            <QrCode size={36} className="mx-auto text-gray-400" />
            <div className="text-sm font-bold text-gray-700 dark:text-gray-200">هنوز هیچ جشنواره قرعه‌کشی فعال نشده است</div>
            <p className="text-xs text-gray-500 max-w-md mx-auto">
              می‌توانید ابتدا «پروپوزال مدیریتی و برآورد هزینه» را برای تصویب مدیریت چاپ/ارائه کنید و یا مستقیماً اولین جشنواره را بسازید.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setStudioTab('proposal')}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black inline-flex items-center gap-2 cursor-pointer"
              >
                <ClipboardList size={16} />
                <span>پروپوزال مدیریتی و طرح توجیهی</span>
              </button>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus size={16} />
                <span>ساخت مستقیم جشنواره</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <div className="flex-1 flex flex-wrap items-center gap-2">
                <select
                  value={selectedCampaignId}
                  onChange={e => setSelectedCampaignId(e.target.value)}
                  className="w-full sm:w-auto min-w-[260px] min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white text-xs sm:text-sm font-black outline-none focus:border-blue-500"
                >
                  {campaigns.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.prefix}) — {c.status === 'active' ? 'فعال' : c.status === 'drawn' ? 'قرعه‌کشی شده' : 'بسته'}
                    </option>
                  ))}
                </select>

                {selectedCampaign && (
                  <>
                    <button
                      type="button"
                      onClick={handleToggleCampaignStatus}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        selectedCampaign.status === 'active'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                          : 'border-gray-200 bg-gray-100 text-gray-700 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                      }`}
                    >
                      {selectedCampaign.status === 'active' ? 'وضعیت: فعال (بستن ثبت‌نام)' : 'بازگشایی ثبت‌نام'}
                    </button>

                    <button
                      type="button"
                      onClick={openEditScheduleModal}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-800 dark:text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil size={13} />
                      <span>تنظیم مهلت ثبت و زمان قرعه‌کشی</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStudioTab('proposal')}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-200 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                    >
                      <ClipboardList size={13} />
                      <span>پروپوزال این قرعه‌کشی</span>
                    </button>
                  </>
                )}
              </div>

              {selectedCampaign && (
                <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <div
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      selectedCampaign.isRegistrationExpired
                        ? 'border-rose-200 dark:border-rose-800/60 bg-rose-50/70 dark:bg-rose-950/30'
                        : 'border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/60 dark:bg-indigo-950/30'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Clock
                        size={15}
                        className={selectedCampaign.isRegistrationExpired ? 'text-rose-600 shrink-0' : 'text-indigo-600 shrink-0'}
                      />
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold text-gray-500 dark:text-gray-400">مهلت نهایی ثبت کد در قرعه‌کشی</div>
                        <div className="text-xs font-black text-gray-900 dark:text-white font-mono truncate" dir="ltr">
                          {formatScheduleValue(
                            selectedCampaign.registrationDeadlineShamsi,
                            selectedCampaign.registrationDeadlineTime
                          ) || 'تنظیم نشده (نامحدود)'}
                        </div>
                      </div>
                    </div>
                    {selectedCampaign.isRegistrationExpired ? (
                      <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black shrink-0">منقضی شده</span>
                    ) : selectedCampaign.registrationDeadlineShamsi ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black shrink-0">در جریان</span>
                    ) : null}
                  </div>

                  <div className="p-2.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/30 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Calendar size={15} className="text-amber-600 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold text-gray-500 dark:text-gray-400">زمان برگزاری قرعه‌کشی</div>
                        <div className="text-xs font-black text-gray-900 dark:text-white font-mono truncate" dir="ltr">
                          {formatScheduleValue(selectedCampaign.drawDateShamsi, selectedCampaign.drawTime) || 'تنظیم نشده'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={openEditScheduleModal}
                      className="text-[11px] font-bold text-amber-700 dark:text-amber-300 hover:underline shrink-0 cursor-pointer"
                    >
                      ویرایش
                    </button>
                  </div>
                </div>
              )}

              {selectedCampaign && (
                <div className="w-full grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
                  {/* Bale Link Box */}
                  <div className="p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                        <MessageSquare size={12} />
                        <span>لینک ربات بله (ثبت کد)</span>
                      </div>
                      <div className="text-[11px] font-mono font-bold text-emerald-950 dark:text-emerald-100 truncate mt-0.5" dir="ltr">
                        {campaignBaleBaseUrl || 'در تنظیمات ثبت نشده'}
                      </div>
                    </div>
                    {campaignBaleBaseUrl && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopy('header_bale', botLinks.baleUrl || campaignBaleBaseUrl)}
                          title="کپی لینک ربات بله"
                          className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 cursor-pointer"
                        >
                          {copiedId === 'header_bale' ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <a
                          href={botLinks.baleUrl || campaignBaleBaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="باز کردن ربات بله"
                          className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <ExternalLink size={13} />
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Telegram Link Box */}
                  <div className="p-2.5 rounded-xl border border-sky-200 dark:border-sky-800/60 bg-sky-50/70 dark:bg-sky-950/30 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black text-sky-800 dark:text-sky-300 flex items-center gap-1">
                        <Send size={12} />
                        <span>لینک ربات تلگرام (ثبت کد)</span>
                      </div>
                      <div className="text-[11px] font-mono font-bold text-sky-950 dark:text-sky-100 truncate mt-0.5" dir="ltr">
                        {campaignTelegramBaseUrl || 'در تنظیمات ثبت نشده'}
                      </div>
                    </div>
                    {campaignTelegramBaseUrl && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopy('header_tg', botLinks.telegramUrl || campaignTelegramBaseUrl)}
                          title="کپی لینک ربات تلگرام"
                          className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 hover:bg-sky-100 cursor-pointer"
                        >
                          {copiedId === 'header_tg' ? <Check size={13} /> : <Copy size={13} />}
                        </button>
                        <a
                          href={botLinks.telegramUrl || campaignTelegramBaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="باز کردن ربات تلگرام"
                          className="p-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white"
                        >
                          <ExternalLink size={13} />
                        </a>
                      </div>
                    )}
                  </div>

                  {/* Universal Choice Page Box */}
                  <div className="p-2.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-black text-amber-800 dark:text-amber-300 flex items-center gap-1">
                        <Globe size={12} />
                        <span>صفحه انتخاب بله یا تلگرام (وب)</span>
                      </div>
                      <div className="text-[11px] font-mono font-bold text-amber-950 dark:text-amber-100 truncate mt-0.5" dir="ltr">
                        {campaignWebChoiceUrl}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy('header_web', campaignWebChoiceUrl)}
                        title="کپی لینک صفحه انتخاب بله و تلگرام"
                        className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-100 cursor-pointer"
                      >
                        {copiedId === 'header_web' ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                      <a
                        href={campaignWebChoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="مشاهده صفحه انتخاب بله و تلگرام"
                        className="p-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
                      >
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* KPI Strip */}
            {selectedCampaign && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl border border-gray-200/80 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-800/40">
                  <div className="text-[11px] text-gray-500">کل کدهای ساخته‌شده</div>
                  <div className="text-lg font-black text-gray-900 dark:text-white tabular-nums mt-0.5">
                    {codes.length}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/40 dark:bg-blue-950/20">
                  <div className="text-[11px] text-blue-700 dark:text-blue-300">آماده چاپ و ثبت</div>
                  <div className="text-lg font-black text-blue-700 dark:text-blue-300 tabular-nums mt-0.5">
                    {codes.filter(c => c.status === 'unused').length}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-emerald-200/70 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300">ثبت‌شده (با نظرسنجی)</div>
                  <div className="text-lg font-black text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                    {codes.filter(c => c.status === 'redeemed').length}
                  </div>
                </div>
                <div className="p-3 rounded-xl border border-amber-200/70 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20">
                  <div className="text-[11px] text-amber-700 dark:text-amber-300">جوایز و برندگان</div>
                  <div className="text-lg font-black text-amber-700 dark:text-amber-300 tabular-nums mt-0.5">
                    {selectedCampaign.stats?.winnersCount || 0} / {(selectedCampaign.prizes || []).reduce((s, p) => s + (p.winnerCount || 1), 0)}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Studio Mode Switcher (Always accessible, including Proposal before campaign launch) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-gray-100/90 dark:bg-gray-800/80 p-1.5 rounded-2xl border border-gray-200/80 dark:border-gray-700/60">
        <div className="grid grid-cols-1 sm:grid-cols-3 w-full gap-1.5">
          <button
            type="button"
            onClick={() => setStudioTab('proposal')}
            className={`min-h-[42px] py-2 px-3 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              studioTab === 'proposal'
                ? 'bg-white dark:bg-gray-900 text-amber-700 dark:text-amber-300 shadow-sm'
                : 'text-gray-600 dark:text-gray-300'
            }`}
          >
            <ClipboardList size={15} />
            <span>پروپوزال مدیریتی و تصویب طرح</span>
          </button>
          <button
            type="button"
            disabled={!selectedCampaign}
            onClick={() => setStudioTab('codes')}
            className={`min-h-[42px] py-2 px-3 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 ${
              studioTab === 'codes' && selectedCampaign
                ? 'bg-white dark:bg-gray-900 text-blue-700 dark:text-blue-300 shadow-sm'
                : 'text-gray-600 dark:text-gray-300'
            }`}
          >
            <Ticket size={15} />
            <span>فهرست کدها و ثبت‌ها ({codes.length})</span>
          </button>
          <button
            type="button"
            disabled={!selectedCampaign}
            onClick={() => setStudioTab('print')}
            className={`min-h-[42px] py-2 px-3 rounded-xl text-xs sm:text-sm font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 ${
              studioTab === 'print' && selectedCampaign
                ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-300 shadow-sm'
                : 'text-gray-600 dark:text-gray-300'
            }`}
          >
            <QrCode size={15} />
            <span>استودیوی چاپ کارت A4 و لیبل کارتن</span>
          </button>
        </div>
      </div>

      {/* TAB 3: MANAGEMENT PROPOSAL & APPROVAL WORKFLOW */}
      {studioTab === 'proposal' && (
        <LotteryProposalPanel
          selectedCampaign={selectedCampaign}
          campaigns={campaigns}
          onSelectCampaign={setSelectedCampaignId}
          hasBaleBot={Boolean(botLinks.baleHandle)}
          hasTelegramBot={Boolean(botLinks.tgHandle)}
          existingCampaignsCount={campaigns.length}
          onSaveCampaignProposal={handleSaveCampaignProposal}
          onCreateCampaignFromProposal={handleActivateCampaignFromProposal}
        />
      )}

      {/* Main Workspace when Campaign Selected */}
      {selectedCampaign && studioTab !== 'proposal' && (
        <>
          {/* Batch Code Generator */}
          <div className="no-print glass-panel rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white/95 dark:bg-gray-900/95 p-4 sm:p-5 shadow-sm space-y-3">
            <h4 className="text-xs sm:text-sm font-black text-gray-900 dark:text-white flex items-center gap-2">
              <Sparkles size={16} className="text-indigo-600" />
              <span>تولید سری جدید کدهای یک‌بارمصرف</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">تعداد کد (۱ تا ۵۰۰)</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={batchCount}
                  onChange={e => setBatchCount(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-sm font-black font-mono text-gray-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">شماره حواله / محموله (اختیاری)</label>
                <input
                  type="text"
                  value={batchPermit}
                  onChange={e => setBatchPermit(e.target.value)}
                  placeholder="مثلاً: 1405-882"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">یادداشت سری چاپ (اختیاری)</label>
                <input
                  type="text"
                  value={batchNote}
                  onChange={e => setBatchNote(e.target.value)}
                  placeholder="مثلاً: سری کارتن‌های آذرماه"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-900 dark:text-white outline-none focus:border-indigo-500"
                />
              </div>
              <button
                type="button"
                disabled={isGeneratingCodes}
                onClick={handleGenerateBatch}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-sm cursor-pointer"
              >
                {isGeneratingCodes ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                <span>تولید کدهای یک‌بارمصرف</span>
              </button>
            </div>
          </div>

          {/* TAB 1: CODE REGISTRY */}
          {studioTab === 'codes' && (
            <div className="glass-panel rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white/95 dark:bg-gray-900/95 p-4 sm:p-5 shadow-sm space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                      placeholder="جستجوی کد، مشتری، شماره شانس یا حواله..."
                      className="w-full min-h-[40px] pr-9 pl-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold outline-none focus:border-blue-500"
                    />
                    <Search size={15} className="absolute right-3 top-3 text-gray-400" />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value as any)}
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold outline-none"
                  >
                    <option value="all">همه وضعیت‌ها ({codes.length})</option>
                    <option value="unused">آماده ثبت ({codes.filter(c => c.status === 'unused').length})</option>
                    <option value="redeemed">ثبت‌شده ({codes.filter(c => c.status === 'redeemed').length})</option>
                    <option value="void">ابطال‌شده ({codes.filter(c => c.status === 'void').length})</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fetchCodesForCampaign(selectedCampaignId)}
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw size={14} className={loadingCodes ? 'animate-spin' : ''} />
                    <span>بروزرسانی</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={filteredCodes.length === 0}
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet size={15} />
                    <span>خروجی اکسل</span>
                  </button>
                </div>
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-800/50 text-gray-500">
                      <th className="p-3 font-bold">کد یک‌بارمصرف</th>
                      <th className="p-3 font-bold text-center">وضعیت</th>
                      <th className="p-3 font-bold text-center">شماره شانس</th>
                      <th className="p-3 font-bold">مشتری / شرکت‌کننده</th>
                      <th className="p-3 font-bold text-center">موبایل (ماسک)</th>
                      <th className="p-3 font-bold text-center">حواله / سری</th>
                      <th className="p-3 font-bold text-center">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {filteredCodes.slice(0, 150).map(item => {
                      const tgUrl = resolveCodeTelegramUrl(item);
                      const baleUrl = resolveCodeBaleUrl(item);
                      const chooserUrl = resolveCodeChooserUrl(item);
                      return (
                      <tr key={item.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/30">
                        <td className="p-3 font-mono font-black text-gray-900 dark:text-white tabular-nums" dir="ltr">
                          {item.code}
                        </td>
                        <td className="p-3 text-center">
                          {item.status === 'redeemed' ? (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold">
                              ثبت‌شده + نظرسنجی
                            </span>
                          ) : item.status === 'void' ? (
                            <span className="px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold">
                              باطل شده
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold">
                              آماده ثبت
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center font-mono font-bold text-amber-700 dark:text-amber-300 tabular-nums" dir="ltr">
                          {item.ticketSerial || '-'}
                        </td>
                        <td className="p-3 font-bold text-gray-800 dark:text-gray-200">
                          {item.customerName || <span className="text-gray-400 font-normal">در انتظار ثبت مشتری</span>}
                        </td>
                        <td className="p-3 text-center font-mono text-gray-600 dark:text-gray-300 tabular-nums" dir="ltr">
                          {item.maskedPhone || '-'}
                        </td>
                        <td className="p-3 text-center text-gray-500">
                          {item.permitNumber || item.batchNote || '-'}
                        </td>
                        <td className="p-3">
                          <div className="flex items-center justify-center gap-1 flex-wrap">
                            {baleUrl && (
                              <button
                                type="button"
                                onClick={() => handleCopy(`${item.id}_bale`, baleUrl)}
                                title={`کپی لینک بله: ${baleUrl}`}
                                className="px-2 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                {copiedId === `${item.id}_bale` ? <Check size={12} /> : <MessageSquare size={12} />}
                                <span>بله</span>
                              </button>
                            )}
                            {tgUrl && (
                              <button
                                type="button"
                                onClick={() => handleCopy(`${item.id}_tg`, tgUrl)}
                                title={`کپی لینک تلگرام: ${tgUrl}`}
                                className="px-2 py-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                {copiedId === `${item.id}_tg` ? <Check size={12} /> : <Send size={12} />}
                                <span>تلگرام</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCopy(`${item.id}_dual`, formatDualShareText(item))}
                              title="کپی پیام شامل هر دو لینک بله و تلگرام"
                              className="px-2 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-amber-50 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              {copiedId === `${item.id}_dual` ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                              <span>هر دو</span>
                            </button>
                            <a
                              href={chooserUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="باز کردن صفحه انتخاب بله یا تلگرام برای این کد"
                              className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                            >
                              <ExternalLink size={12} />
                            </a>
                            {item.status === 'unused' && (
                              <button
                                type="button"
                                onClick={() => handleVoidCode(item.id)}
                                title="ابطال کد"
                                className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 text-rose-600 cursor-pointer"
                              >
                                <Ban size={13} />
                              </button>
                            )}
                            {item.status === 'redeemed' && item.feedbackId && (
                              <button
                                type="button"
                                onClick={() => setScientificFeedbackId(item.feedbackId!)}
                                title="مشاهده گزارش علمی نظرسنجی این شرکت‌کننده"
                                className="px-2 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Activity size={12} />
                                <span>گزارش نظر</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                    {filteredCodes.length === 0 && (
                      <tr>
                        <td colSpan={7} className="p-8 text-center text-gray-400 font-bold">
                          کدی مطابق فیلتر فعلی یافت نشد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile & Android Card List */}
              <div className="md:hidden space-y-2.5">
                {filteredCodes.slice(0, 80).map(item => {
                  const tgUrl = resolveCodeTelegramUrl(item);
                  const baleUrl = resolveCodeBaleUrl(item);
                  const chooserUrl = resolveCodeChooserUrl(item);
                  return (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-black text-sm text-gray-900 dark:text-white tabular-nums" dir="ltr">
                        {item.code}
                      </span>
                      {item.status === 'redeemed' ? (
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                          ثبت‌شده
                        </span>
                      ) : item.status === 'void' ? (
                        <span className="px-2 py-0.5 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                          باطل
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                          آماده ثبت
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px] text-gray-600 dark:text-gray-300">
                      <div>مشتری: <b>{item.customerName || '-'}</b></div>
                      <div className="text-left font-mono" dir="ltr">{item.maskedPhone || '-'}</div>
                      {item.ticketSerial && <div>شانس: <b className="font-mono text-amber-600">{item.ticketSerial}</b></div>}
                      {(item.permitNumber || item.batchNote) && <div>سری: {item.permitNumber || item.batchNote}</div>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-gray-200/70 dark:border-gray-700/60">
                      <button
                        type="button"
                        disabled={!baleUrl}
                        onClick={() => baleUrl && handleCopy(`${item.id}_bale`, baleUrl)}
                        className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
                      >
                        {copiedId === `${item.id}_bale` ? <Check size={14} /> : <MessageSquare size={14} />}
                        <span>{copiedId === `${item.id}_bale` ? 'بله کپی شد' : 'کپی لینک بله'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!tgUrl}
                        onClick={() => tgUrl && handleCopy(`${item.id}_tg`, tgUrl)}
                        className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
                      >
                        {copiedId === `${item.id}_tg` ? <Check size={14} /> : <Send size={14} />}
                        <span>{copiedId === `${item.id}_tg` ? 'تلگرام کپی شد' : 'کپی لینک تلگرام'}</span>
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy(`${item.id}_dual`, formatDualShareText(item))}
                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        {copiedId === `${item.id}_dual` ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                        <span>{copiedId === `${item.id}_dual` ? 'هر دو لینک کپی شد' : 'کپی هر دو لینک (بله + تلگرام)'}</span>
                      </button>
                      <a
                        href={chooserUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-1"
                      >
                        <ExternalLink size={13} />
                        <span>مشاهده</span>
                      </a>
                      {item.status === 'unused' && (
                        <button
                          type="button"
                          onClick={() => handleVoidCode(item.id)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 text-xs font-bold flex items-center gap-1"
                        >
                          <Ban size={14} />
                          <span>ابطال</span>
                        </button>
                      )}
                      {item.status === 'redeemed' && item.feedbackId && (
                        <button
                          type="button"
                          onClick={() => setScientificFeedbackId(item.feedbackId!)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center gap-1"
                        >
                          <Activity size={14} />
                          <span>گزارش علمی نظر</span>
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
                {filteredCodes.length === 0 && (
                  <div className="p-6 text-center text-xs text-gray-400 font-bold">کدی یافت نشد.</div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: DUAL-FORMAT PRINT STUDIO (A4 CARDS + CARTON STICKERS) */}
          {studioTab === 'print' && (
            <div className="space-y-4">
              {/* Print Controls (Hidden in print output) */}
              <div className="no-print glass-panel rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white/95 dark:bg-gray-900/95 p-4 sm:p-5 shadow-sm space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPrintFormat('a4_cards')}
                      className={`min-h-[42px] px-4 py-2 rounded-xl border text-xs font-black flex items-center gap-2 cursor-pointer transition-all ${
                        printFormat === 'a4_cards'
                          ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                          : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                      }`}
                    >
                      <LayoutGrid size={15} />
                      <span>قالب کارت چاپی A4 (۸ کارت در صفحه)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintFormat('carton_stickers')}
                      className={`min-h-[42px] px-4 py-2 rounded-xl border text-xs font-black flex items-center gap-2 cursor-pointer transition-all ${
                        printFormat === 'carton_stickers'
                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                          : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200'
                      }`}
                    >
                      <Tag size={15} />
                      <span>قالب لیبل برچسب روی کارتن (۱۲ لیبل در صفحه)</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handlePrintSheet}
                    disabled={printableCodes.length === 0 || generatingQr}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-gray-300 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-md cursor-pointer"
                  >
                    {generatingQr ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}
                    <span>چاپ مستقیم / ذخیره PDF ({printableCodes.length} عدد)</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">کدهای قابل چاپ</label>
                    <select
                      value={printScope}
                      onChange={e => setPrintScope(e.target.value as any)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold outline-none"
                    >
                      <option value="unused">فقط کدهای استفاده‌نشده (پیشنهادی)</option>
                      <option value="all">همه کدهای فعال (غیرباطل)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">حالت نمایش QR و لینک ربات‌ها</label>
                    <select
                      value={qrTargetOverride}
                      onChange={e => setQrTargetOverride(e.target.value as any)}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold outline-none"
                    >
                      <option value="both">هر دو QR مجزا کنار هم (بله + تلگرام) — پیشنهادی</option>
                      <option value="chooser">تک QR صفحه انتخاب بله یا تلگرام (وب)</option>
                      <option value="bale">فقط QR بله (با نمایش لینک هر دو ربات)</option>
                      <option value="telegram">فقط QR تلگرام (با نمایش لینک هر دو ربات)</option>
                    </select>
                  </div>
                  <div className="flex flex-col justify-end gap-1.5">
                    <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 cursor-pointer min-h-[40px]">
                      <input
                        type="checkbox"
                        checked={showScheduleOnPrint}
                        onChange={e => setShowScheduleOnPrint(e.target.checked)}
                        className="w-4 h-4 accent-amber-600 rounded"
                      />
                      <span className="font-bold text-gray-700 dark:text-gray-200 text-[11px]">
                        نمایش مهلت ثبت و زمان قرعه‌کشی روی کارت/لیبل QR ({printablePages.length} صفحه)
                      </span>
                    </label>
                  </div>
                </div>

                {showScheduleOnPrint &&
                  !selectedCampaign.registrationDeadlineShamsi &&
                  !selectedCampaign.drawDateShamsi && (
                    <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                      <span className="font-bold flex items-center gap-1.5">
                        <Clock size={14} className="text-amber-600" />
                        برای این کمپین هنوز مهلت ثبت یا زمان قرعه‌کشی ثبت نشده است.
                      </span>
                      <button
                        type="button"
                        onClick={openEditScheduleModal}
                        className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-black cursor-pointer"
                      >
                        ثبت تاریخ و ساعت روی QR کدها
                      </button>
                    </div>
                  )}
              </div>

              {/* Printable Sheet Container */}
              {printableCodes.length === 0 ? (
                <div className="glass-panel rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 p-8 text-center text-xs font-bold text-gray-500">
                  هیچ کد آماده‌ای برای چاپ در این فیلتر وجود ندارد. از کادر بالا سری جدید کد تولید کنید.
                </div>
              ) : (
                <div id="lottery-print-sheet" className="space-y-6">
                  {printablePages.map((pageCodes, pageIndex) => (
                    <div
                      key={pageIndex}
                      className="lottery-print-page bg-white text-slate-900 rounded-2xl border border-gray-200 shadow-sm p-3 sm:p-5 mx-auto"
                      style={{ maxWidth: '210mm' }}
                    >
                      {/* Page Print Meta Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 mb-3 text-[10px] text-slate-500">
                        <span className="font-bold text-slate-800">
                          {selectedCampaign.title} — {printFormat === 'a4_cards' ? 'برگه کارت برشی A4' : 'برگه لیبل برچسب روی کارتن'}
                        </span>
                        <div className="flex items-center gap-3">
                          {showScheduleOnPrint && selectedCampaign.registrationDeadlineShamsi && (
                            <span className="font-bold text-slate-700">
                              مهلت ثبت: <b dir="ltr">{formatScheduleValue(selectedCampaign.registrationDeadlineShamsi, selectedCampaign.registrationDeadlineTime)}</b>
                            </span>
                          )}
                          {showScheduleOnPrint && selectedCampaign.drawDateShamsi && (
                            <span className="font-bold text-amber-800">
                              قرعه‌کشی: <b dir="ltr">{formatScheduleValue(selectedCampaign.drawDateShamsi, selectedCampaign.drawTime)}</b>
                            </span>
                          )}
                          <span className="tabular-nums">صفحه {pageIndex + 1} از {printablePages.length}</span>
                        </div>
                      </div>

                      {printFormat === 'a4_cards' ? (
                        /* A4 2x4 Cut-out Cards Grid */
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {pageCodes.map(item => {
                            const pair = qrPairMap[item.id] || {};
                            const tgLink = resolveCodeTelegramUrl(item);
                            const baleLink = resolveCodeBaleUrl(item);
                            const showBothQrs = qrTargetOverride === 'both' && (pair.bale || pair.telegram);
                            const singleQr =
                              qrTargetOverride === 'bale'
                                ? pair.bale
                                : qrTargetOverride === 'telegram'
                                ? pair.telegram
                                : pair.chooser || pair.telegram || pair.bale;
                            const singleQrLabel =
                              qrTargetOverride === 'bale'
                                ? 'بله'
                                : qrTargetOverride === 'telegram'
                                ? 'تلگرام'
                                : 'بله / تلگرام';
                            const deadlineStr = formatScheduleValue(
                              selectedCampaign.registrationDeadlineShamsi,
                              selectedCampaign.registrationDeadlineTime
                            );
                            const drawStr = formatScheduleValue(
                              selectedCampaign.drawDateShamsi,
                              selectedCampaign.drawTime
                            );
                            return (
                            <div
                              key={item.id}
                              className="lottery-card-item border-2 border-dashed border-slate-400 rounded-xl p-2.5 bg-white flex flex-col justify-between gap-1.5"
                              style={{ minHeight: '62mm' }}
                            >
                              <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-1">
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-slate-900 truncate">
                                    جشنواره قرعه‌کشی مشتریان لپان بافت
                                  </div>
                                  <div className="text-[10px] font-bold text-amber-700 truncate">
                                    {selectedCampaign.title}
                                  </div>
                                </div>
                                <span className="px-2 py-0.5 rounded bg-slate-900 text-amber-300 text-[9px] font-black shrink-0">
                                  کارت شانس یک‌بارمصرف
                                </span>
                              </div>

                              <div className="flex items-center gap-2.5">
                                {/* QR Box(es): Dual side-by-side when both enabled */}
                                {showBothQrs ? (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {pair.bale && (
                                      <div className="w-[64px] rounded-lg border-2 border-emerald-500 p-1 bg-white flex flex-col items-center justify-center">
                                        <img src={pair.bale} alt={`بله ${item.code}`} className="w-[54px] h-[54px] object-contain" />
                                        <span className="mt-0.5 text-[9px] font-black text-emerald-800 leading-none">بله</span>
                                      </div>
                                    )}
                                    {pair.telegram && (
                                      <div className="w-[64px] rounded-lg border-2 border-sky-500 p-1 bg-white flex flex-col items-center justify-center">
                                        <img src={pair.telegram} alt={`تلگرام ${item.code}`} className="w-[54px] h-[54px] object-contain" />
                                        <span className="mt-0.5 text-[9px] font-black text-sky-800 leading-none">تلگرام</span>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="w-[80px] shrink-0 rounded-lg border border-slate-300 p-1 bg-white flex flex-col items-center justify-center">
                                    {singleQr ? (
                                      <img src={singleQr} alt={item.code} className="w-[68px] h-[68px] object-contain" />
                                    ) : (
                                      <QrCode size={40} className="text-slate-400" />
                                    )}
                                    <span className="mt-0.5 text-[8.5px] font-black text-slate-700 leading-none">{singleQrLabel}</span>
                                  </div>
                                )}

                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-300 text-center">
                                    <div className="text-[8px] text-slate-500 font-bold">کد اختصاصی قرعه‌کشی</div>
                                    <div className="font-mono text-sm font-black text-slate-950 tracking-wider tabular-nums" dir="ltr">
                                      {item.code}
                                    </div>
                                  </div>

                                  <div className="text-[8.5px] text-slate-700 leading-snug space-y-0.5">
                                    <div>۱. به دلخواه با <b>بله</b> یا <b>تلگرام</b> اسکن کنید</div>
                                    <div>۲. نظرسنجی کوتاه رضایت مشتری را تکمیل کنید</div>
                                    <div>۳. ثبت خودکار کد و دریافت شماره شانس</div>
                                  </div>
                                </div>
                              </div>

                              {showScheduleOnPrint && (deadlineStr || drawStr) && (
                                <div className="rounded-md bg-amber-50 border border-amber-200 px-2 py-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[8.5px] font-bold text-slate-800">
                                  {deadlineStr && (
                                    <span>
                                      ⏳ مهلت ثبت کد: <b className="font-mono text-rose-800" dir="ltr">{deadlineStr}</b>
                                    </span>
                                  )}
                                  {drawStr && (
                                    <span>
                                      📅 زمان قرعه‌کشی: <b className="font-mono text-amber-900" dir="ltr">{drawStr}</b>
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="border-t border-slate-200 pt-1 flex flex-col gap-0.5 text-[8.5px] text-slate-700 font-mono" dir="ltr">
                                {baleLink && (
                                  <div className="flex items-center justify-between gap-1 truncate">
                                    <span className="font-sans font-bold text-emerald-800 shrink-0" dir="rtl">بله:</span>
                                    <span className="truncate">{baleLink}</span>
                                  </div>
                                )}
                                {tgLink && (
                                  <div className="flex items-center justify-between gap-1 truncate">
                                    <span className="font-sans font-bold text-sky-800 shrink-0" dir="rtl">تلگرام:</span>
                                    <span className="truncate">{tgLink}</span>
                                  </div>
                                )}
                                {!baleLink && !tgLink && (
                                  <div className="text-center font-sans">{resolveCodeChooserUrl(item)}</div>
                                )}
                              </div>
                            </div>
                            );
                          })}
                        </div>
                      ) : (
                        /* Carton Stickers 3x4 Compact Label Grid */
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {pageCodes.map(item => {
                            const pair = qrPairMap[item.id] || {};
                            const tgAddress = botLinks.tgHandle ? `t.me/${botLinks.tgHandle}` : '';
                            const baleAddress = botLinks.baleHandle ? `ble.ir/${botLinks.baleHandle}` : '';
                            const showBothQrs = qrTargetOverride === 'both' && (pair.bale || pair.telegram);
                            const singleQr =
                              qrTargetOverride === 'bale'
                                ? pair.bale
                                : qrTargetOverride === 'telegram'
                                ? pair.telegram
                                : pair.chooser || pair.telegram || pair.bale;
                            const deadlineStr = formatScheduleValue(
                              selectedCampaign.registrationDeadlineShamsi,
                              selectedCampaign.registrationDeadlineTime
                            );
                            const drawStr = formatScheduleValue(
                              selectedCampaign.drawDateShamsi,
                              selectedCampaign.drawTime
                            );
                            return (
                            <div
                              key={item.id}
                              className="lottery-card-item border border-slate-800 rounded-lg p-2 bg-white flex flex-col justify-between gap-1"
                              style={{ minHeight: '48mm' }}
                            >
                              <div className="flex items-center justify-between gap-1 border-b border-slate-200 pb-1">
                                <span className="text-[10px] font-black text-slate-900 truncate">
                                  قرعه‌کشی لپان بافت
                                </span>
                                <span className="text-[8px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 shrink-0">
                                  انتخاب دلخواه بله یا تلگرام
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                {showBothQrs ? (
                                  <div className="flex items-center gap-1 shrink-0">
                                    {pair.bale && (
                                      <div className="w-[52px] border border-emerald-500 rounded p-0.5 bg-white flex flex-col items-center">
                                        <img src={pair.bale} alt={`بله ${item.code}`} className="w-[46px] h-[46px] object-contain" />
                                        <span className="text-[7.5px] font-black text-emerald-800 leading-none mt-0.5">بله</span>
                                      </div>
                                    )}
                                    {pair.telegram && (
                                      <div className="w-[52px] border border-sky-500 rounded p-0.5 bg-white flex flex-col items-center">
                                        <img src={pair.telegram} alt={`تلگرام ${item.code}`} className="w-[46px] h-[46px] object-contain" />
                                        <span className="text-[7.5px] font-black text-sky-800 leading-none mt-0.5">تلگرام</span>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="w-[62px] h-[62px] shrink-0 border border-slate-300 rounded p-0.5 bg-white flex items-center justify-center">
                                    {singleQr ? (
                                      <img src={singleQr} alt={item.code} className="w-full h-full object-contain" />
                                    ) : (
                                      <QrCode size={30} className="text-slate-400" />
                                    )}
                                  </div>
                                )}
                                <div className="flex-1 min-w-0 space-y-1">
                                  <div className="bg-slate-900 text-white rounded px-1 py-1 text-center font-mono text-[11px] font-black tracking-wide tabular-nums" dir="ltr">
                                    {item.code}
                                  </div>
                                  <div className="text-[7.5px] text-slate-700 leading-snug">
                                    با بله یا تلگرام اسکن کنید و پس از نظرسنجی کد را ثبت نمایید.
                                  </div>
                                </div>
                              </div>

                              {showScheduleOnPrint && (deadlineStr || drawStr) && (
                                <div className="bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 flex flex-wrap items-center justify-between gap-x-2 text-[7.5px] font-bold text-slate-800">
                                  {deadlineStr && (
                                    <span>
                                      مهلت ثبت: <b className="font-mono text-rose-800" dir="ltr">{deadlineStr}</b>
                                    </span>
                                  )}
                                  {drawStr && (
                                    <span>
                                      قرعه: <b className="font-mono text-amber-900" dir="ltr">{drawStr}</b>
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="text-[8px] font-mono text-slate-700 border-t border-slate-200 pt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5" dir="ltr">
                                {baleAddress && <span className="text-emerald-800 font-bold">Bale: {baleAddress}</span>}
                                {tgAddress && <span className="text-sky-800 font-bold">TG: {tgAddress}</span>}
                                {!baleAddress && !tgAddress && <span className="truncate">{resolveCodeChooserUrl(item)}</span>}
                              </div>
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* CREATE CAMPAIGN MODAL */}
      {isCreateModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
          dir="rtl"
        >
          <form
            onSubmit={handleCreateCampaign}
            className="w-full max-w-xl rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy size={18} className="text-amber-300" />
                <h3 className="text-sm sm:text-base font-black">تعریف جشنواره قرعه‌کشی جدید</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">عنوان جشنواره *</label>
                  <input
                    type="text"
                    required
                    value={newCampaignTitle}
                    onChange={e => setNewCampaignTitle(e.target.value)}
                    placeholder="مثلاً: جشنواره زمستانه مشتریان وفادار ۱۴۰۵"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">پیشوند کد (انگلیسی)</label>
                  <input
                    type="text"
                    maxLength={6}
                    value={newCampaignPrefix}
                    onChange={e => setNewCampaignPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    placeholder="LPN"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-black text-center uppercase outline-none focus:border-blue-500"
                    dir="ltr"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">مهلت ثبت کد (شمسی)</label>
                    <input
                      type="text"
                      value={newCampaignDeadlineDate}
                      onChange={e => setNewCampaignDeadlineDate(e.target.value)}
                      placeholder="1405/10/14"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold outline-none focus:border-blue-500"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">ساعت پایان</label>
                    <input
                      type="text"
                      value={newCampaignDeadlineTime}
                      onChange={e => setNewCampaignDeadlineTime(e.target.value)}
                      placeholder="23:59"
                      className="w-full min-h-[42px] px-2 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center outline-none focus:border-blue-500"
                      dir="ltr"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">تاریخ قرعه‌کشی (شمسی)</label>
                    <input
                      type="text"
                      value={newCampaignDate}
                      onChange={e => setNewCampaignDate(e.target.value)}
                      placeholder="1405/10/15"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold outline-none focus:border-blue-500"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">ساعت قرعه</label>
                    <input
                      type="text"
                      value={newCampaignDrawTime}
                      onChange={e => setNewCampaignDrawTime(e.target.value)}
                      placeholder="21:00"
                      className="w-full min-h-[42px] px-2 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center outline-none focus:border-blue-500"
                      dir="ltr"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">پلتفرم پیش‌فرض جشنواره</label>
                <select
                  value={newCampaignPlatform}
                  onChange={e => setNewCampaignPlatform(e.target.value as any)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold outline-none"
                >
                  <option value="both">هر دو ربات (تلگرام + بله)</option>
                  <option value="telegram">فقط ربات تلگرام</option>
                  <option value="bale">فقط ربات بله</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="font-black text-gray-700 dark:text-gray-200 flex items-center gap-1.5">
                    <Award size={14} className="text-amber-500" />
                    <span>لیست جوایز جشنواره</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewPrizes(prev => [...prev, { title: '', winnerCount: 1 }])}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>افزودن جایزه</span>
                  </button>
                </div>
                <div className="space-y-2">
                  {newPrizes.map((pr, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="w-6 text-center font-mono font-black text-gray-400">{idx + 1}</span>
                      <input
                        type="text"
                        required
                        value={pr.title}
                        onChange={e =>
                          setNewPrizes(prev => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                        }
                        placeholder="عنوان جایزه..."
                        className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold outline-none"
                      />
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={pr.winnerCount}
                        onChange={e =>
                          setNewPrizes(prev =>
                            prev.map((x, i) => (i === idx ? { ...x, winnerCount: Number(e.target.value) } : x))
                          )
                        }
                        className="w-16 min-h-[40px] px-2 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center outline-none"
                        title="تعداد برنده"
                      />
                      {newPrizes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setNewPrizes(prev => prev.filter((_, i) => i !== idx))}
                          className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">توضیحات تکمیلی (اختیاری)</label>
                <textarea
                  rows={2}
                  value={newCampaignDesc}
                  onChange={e => setNewCampaignDesc(e.target.value)}
                  placeholder="توضیحات یا شرایط کمپین..."
                  className="w-full p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-bold outline-none"
                />
              </div>
            </div>

            <div className="p-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs font-bold"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={isSavingCampaign}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingCampaign ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>ثبت و شروع جشنواره</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT SCHEDULE MODAL (DEADLINE + DRAW TIME) */}
      {isEditScheduleOpen && selectedCampaign && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-[115] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
          dir="rtl"
        >
          <form
            onSubmit={handleSaveSchedule}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock size={18} className="text-amber-300" />
                <h3 className="text-sm font-black">زمان‌بندی و مهلت ثبت جشنواره</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsEditScheduleOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/15"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 font-bold">
                این زمان‌ها به‌صورت خودکار روی کارت‌های A4، لیبل کارتن QR، صفحه عمومی قرعه‌کشی و پیام ربات بله و تلگرام نمایش داده می‌شوند و پس از پایان مهلت، ثبت کد جدید مسدود می‌گردد.
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">مهلت نهایی ثبت کد (شمسی)</label>
                  <input
                    type="text"
                    value={editDeadlineDate}
                    onChange={e => setEditDeadlineDate(e.target.value)}
                    placeholder="مثلاً: 1405/10/14"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold outline-none focus:border-blue-500"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">ساعت پایان</label>
                  <input
                    type="text"
                    value={editDeadlineTime}
                    onChange={e => setEditDeadlineTime(e.target.value)}
                    placeholder="23:59"
                    className="w-full min-h-[42px] px-2 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center outline-none focus:border-blue-500"
                    dir="ltr"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">تاریخ برگزاری قرعه‌کشی</label>
                  <input
                    type="text"
                    value={editDrawDate}
                    onChange={e => setEditDrawDate(e.target.value)}
                    placeholder="مثلاً: 1405/10/15"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold outline-none focus:border-blue-500"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">ساعت قرعه</label>
                  <input
                    type="text"
                    value={editDrawTime}
                    onChange={e => setEditDrawTime(e.target.value)}
                    placeholder="21:00"
                    className="w-full min-h-[42px] px-2 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 font-mono font-bold text-center outline-none focus:border-blue-500"
                    dir="ltr"
                  />
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditScheduleOpen(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs font-bold"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={isSavingSchedule}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingSchedule ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                <span>ذخیره زمان‌بندی</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* INSTAGRAM LIVE & STORY DRAW STAGE MODAL */}
      {selectedCampaign && (
        <InstagramDrawStageModal
          campaignId={selectedCampaign.id}
          isOpen={isStageOpen}
          onClose={() => setIsStageOpen(false)}
          onStageUpdated={() => {
            fetchCampaigns(true);
            fetchCodesForCampaign(selectedCampaign.id);
          }}
        />
      )}

      <SurveyScientificReportModal
        feedbackId={scientificFeedbackId}
        onClose={() => setScientificFeedbackId(null)}
      />
    </div>
  );
};
