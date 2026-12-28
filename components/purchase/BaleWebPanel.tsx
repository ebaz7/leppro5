import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  MessageCircle,
  RefreshCw,
  LogOut,
  Send,
  ShieldCheck,
  Loader2,
  AlertTriangle,
  Copy,
  Check,
  FileText,
  Sliders,
  PauseCircle,
  PlayCircle,
  Search,
  KeyRound,
  Lock,
  Smartphone,
  Bot,
  Activity,
  Trash2,
  Eye,
  Inbox
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiCall } from '../../services/apiService';
import { copyTextToClipboard } from '../../utils/clipboard';

type BaleAuthStage =
  | 'disconnected'
  | 'loading'
  | 'needs_login'
  | 'awaiting_code'
  | 'awaiting_password'
  | 'connected'
  | 'error';

interface BaleRateLimit {
  minDelaySec: number;
  maxPerMinute: number;
  maxPerHour: number;
  maxPerDay: number;
  duplicateWindowMin: number;
}

interface BaleQuota {
  usedMin: number;
  maxPerMinute: number;
  usedHour: number;
  maxPerHour: number;
  usedDay: number;
  maxPerDay: number;
  remainingDay: number;
}

interface BaleWebStatus {
  ready: boolean;
  initializing: boolean;
  authStage: BaleAuthStage;
  autoRecovering: boolean;
  recoveryAttempts: number;
  hasSavedSession: boolean;
  loginScreenshotDataUrl: string | null;
  loginScreenshotAt: string | null;
  accountInfo: { displayName?: string; phone?: string; url?: string } | null;
  registeredPhone: string;
  defaultReportTarget: string;
  proxyConfigured: boolean;
  autoReconnect: boolean;
  paused: boolean;
  dryRunMode: boolean;
  rateLimit: BaleRateLimit;
  quota: BaleQuota;
  queueDepth: number;
  workerActive: boolean;
  recentChatsCount: number;
  cachedChatsAt: string | null;
  unreadTotal: number;
  repliesCount: number;
  lastError: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  chromeDetected: boolean;
  canManageConfig?: boolean;
}

interface BaleChatItem {
  title: string;
  lastMessage?: string;
  time?: string;
  unreadCount?: number;
}

interface BaleChatMessage {
  sender?: string;
  text: string;
  time?: string;
  direction?: 'in' | 'out' | 'unknown';
}

interface BaleAuditLog {
  id: string;
  direction: string;
  status: string;
  source?: string;
  target?: string;
  requestRef?: string;
  message?: string;
  timeStr?: string;
  timestamp?: string;
}

interface BaleReplyItem {
  id: string;
  chatTitle: string;
  message: string;
  timeStr?: string;
  timestamp?: string;
}

interface UnifiedReportResult {
  ok: boolean;
  period: 'today' | '7d' | '30d';
  periodLabel: string;
  generatedAt: string;
  summaryText: string;
  sections: {
    erp?: {
      openRequests: number;
      urgentOpen: number;
      pendingAgent: number;
      updatedInPeriod: number;
      quotesCollectedInPeriod: number;
    };
    whatsapp?: {
      connectedLines: number;
      sentInPeriod: number;
      failedInPeriod: number;
      blockedInPeriod: number;
      repliesInPeriod: number;
    };
    baleWeb?: {
      connected: boolean;
      sentInPeriod: number;
      failedInPeriod: number;
      incomingInPeriod: number;
      unreadTotal: number;
    };
  };
  baleDelivery?: { ok?: boolean; success?: boolean; status?: string; error?: string } | null;
}

const LOG_BADGE_MAP: Record<string, { label: string; cls: string }> = {
  sent: { label: 'ارسال شد', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  dry_run: { label: 'تست (Dry-Run)', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  failed: { label: 'خطا', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  config_updated: { label: 'به‌روزرسانی تنظیمات', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' },
  connected: { label: 'متصل شد', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  disconnected: { label: 'قطع شد', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' }
};

function getStageBadge(status: BaleWebStatus | null): { label: string; cls: string } {
  if (!status) return { label: 'نامشخص', cls: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200' };
  if (status.ready) return { label: 'متصل', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' };
  if (status.autoRecovering) return { label: 'بازیابی خودکار', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' };
  if (status.initializing || status.authStage === 'loading') {
    return { label: 'در حال اتصال', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300' };
  }
  switch (status.authStage) {
    case 'needs_login':
      return { label: 'نیازمند ورود', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' };
    case 'awaiting_code':
      return { label: 'منتظر کد تأیید', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300' };
    case 'awaiting_password':
      return { label: 'منتظر رمز دو مرحله‌ای', cls: 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300' };
    case 'error':
      return { label: 'خطا', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' };
    default:
      return { label: 'قطع', cls: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200' };
  }
}

export const BaleWebPanel: React.FC<{ canManageConfig: boolean }> = ({ canManageConfig }) => {
  const [status, setStatus] = useState<BaleWebStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');

  // Inline confirm states (avoid window.confirm for Android WebView & iframes)
  const [confirmCleanRestart, setConfirmCleanRestart] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  // Auth wizard fields
  const [phoneInput, setPhoneInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');

  // Send message / test form
  const [sendTarget, setSendTarget] = useState('');
  const [sendRef, setSendRef] = useState('');
  const [sendText, setSendText] = useState('');

  // Chats & messages viewer
  const [chatSearch, setChatSearch] = useState('');
  const [chats, setChats] = useState<BaleChatItem[]>([]);
  const [chatsCached, setChatsCached] = useState(false);
  const [selectedChat, setSelectedChat] = useState('');
  const [chatMessages, setChatMessages] = useState<BaleChatMessage[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Unified cross-channel report
  const [reportPeriod, setReportPeriod] = useState<'today' | '7d' | '30d'>('today');
  const [reportTarget, setReportTarget] = useState('');
  const [reportData, setReportData] = useState<UnifiedReportResult | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  // Logs & incoming replies
  const [logs, setLogs] = useState<BaleAuditLog[]>([]);
  const [replies, setReplies] = useState<BaleReplyItem[]>([]);

  // Config draft (admin)
  const [defaultTargetDraft, setDefaultTargetDraft] = useState('');
  const [proxyDraft, setProxyDraft] = useState('');
  const [autoReconnectDraft, setAutoReconnectDraft] = useState(true);
  const [pausedDraft, setPausedDraft] = useState(false);
  const [dryRunDraft, setDryRunDraft] = useState(false);
  const [rateDraft, setRateDraft] = useState<BaleRateLimit>({
    minDelaySec: 4,
    maxPerMinute: 12,
    maxPerHour: 120,
    maxPerDay: 500,
    duplicateWindowMin: 15
  });
  const configHydratedRef = useRef(false);

  const hydrateConfigFromStatus = useCallback((s: BaleWebStatus, force = false) => {
    if (!force && configHydratedRef.current) return;
    configHydratedRef.current = true;
    setDefaultTargetDraft(s.defaultReportTarget || '');
    setReportTarget((prev) => prev || s.defaultReportTarget || '');
    setPhoneInput((prev) => prev || s.registeredPhone || '');
    setAutoReconnectDraft(s.autoReconnect !== false);
    setPausedDraft(Boolean(s.paused));
    setDryRunDraft(Boolean(s.dryRunMode));
    if (s.rateLimit) setRateDraft(s.rateLimit);
  }, []);

  const loadStatusAndLogs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [statusRes, logsRes, repliesRes] = await Promise.allSettled([
        apiCall('/api/bale-web/status'),
        apiCall('/api/bale-web/logs?limit=40'),
        apiCall('/api/bale-web/replies?limit=30')
      ]);
      if (statusRes.status === 'fulfilled' && statusRes.value?.success) {
        const s = statusRes.value as BaleWebStatus;
        setStatus(s);
        hydrateConfigFromStatus(s);
      } else if (statusRes.status === 'rejected' && !silent) {
        toast.error(statusRes.reason?.message || 'خطا در دریافت وضعیت بله وب');
      }
      if (logsRes.status === 'fulfilled' && logsRes.value?.success) {
        setLogs(Array.isArray(logsRes.value.logs) ? logsRes.value.logs : []);
      }
      if (repliesRes.status === 'fulfilled' && repliesRes.value?.success) {
        setReplies(Array.isArray(repliesRes.value.replies) ? repliesRes.value.replies : []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [hydrateConfigFromStatus]);

  useEffect(() => {
    loadStatusAndLogs(false);
  }, [loadStatusAndLogs]);

  // Smooth polling every 4s while connecting, recovering, or completing login wizard
  useEffect(() => {
    if (!status) return;
    const needsFastPoll =
      status.initializing ||
      status.autoRecovering ||
      status.authStage === 'loading' ||
      status.authStage === 'needs_login' ||
      status.authStage === 'awaiting_code' ||
      status.authStage === 'awaiting_password';

    const intervalMs = needsFastPoll ? 4000 : 15000;
    const timer = window.setInterval(() => {
      loadStatusAndLogs(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [status?.initializing, status?.autoRecovering, status?.authStage, status?.ready, loadStatusAndLogs]);

  const handleInit = async () => {
    setBusy('init');
    try {
      const res = await apiCall('/api/bale-web/init', { method: 'POST', body: JSON.stringify({}) });
      if (res?.status) setStatus(res.status);
      if (res?.success) {
        toast.success('نشست بله وب در حال راه‌اندازی است.');
      } else {
        toast.error(res?.error || 'خطا در راه‌اندازی بله وب');
      }
    } catch (e: any) {
      toast.error(e?.message || 'خطا در راه‌اندازی بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleRestart = async (clean: boolean) => {
    setBusy(clean ? 'clean_restart' : 'restart');
    setConfirmCleanRestart(false);
    try {
      const res = await apiCall('/api/bale-web/restart', {
        method: 'POST',
        body: JSON.stringify({ clean })
      });
      if (res?.status) setStatus(res.status);
      toast.success(clean ? 'نشست قبلی پاک‌سازی شد و ورود مجدد آماده است.' : 'بله وب بدون خروج از حساب راه‌اندازی مجدد شد.');
    } catch (e: any) {
      toast.error(e?.message || 'خطا در راه‌اندازی مجدد بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleLogout = async () => {
    setBusy('logout');
    setConfirmLogout(false);
    try {
      const res = await apiCall('/api/bale-web/logout', { method: 'POST', body: JSON.stringify({}) });
      if (res?.status) setStatus(res.status);
      setChats([]);
      setChatMessages([]);
      setSelectedChat('');
      toast.success('از حساب کاربری بله وب خارج شدید.');
    } catch (e: any) {
      toast.error(e?.message || 'خطا در خروج از بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleRefreshView = async () => {
    setBusy('refresh_view');
    try {
      const res = await apiCall('/api/bale-web/refresh-view', { method: 'POST', body: JSON.stringify({}) });
      if (res?.status) setStatus(res.status);
      toast.success('تصویر و وضعیت بله وب تازه‌سازی شد.');
    } catch (e: any) {
      toast.error(e?.message || 'خطا در تازه‌سازی صفحه بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleSubmitPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneInput.trim()) return toast.error('شماره موبایل را وارد کنید.');
    setBusy('auth_phone');
    try {
      const res = await apiCall('/api/bale-web/auth/phone', {
        method: 'POST',
        body: JSON.stringify({ phone: phoneInput.trim() })
      });
      if (res?.status) setStatus(res.status);
      toast.success('شماره ثبت شد. در صورت دریافت کد، آن را وارد کنید.');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ارسال شماره به بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim()) return toast.error('کد تأیید پیامکی/بله را وارد کنید.');
    setBusy('auth_code');
    try {
      const res = await apiCall('/api/bale-web/auth/code', {
        method: 'POST',
        body: JSON.stringify({ code: codeInput.trim() })
      });
      if (res?.status) setStatus(res.status);
      setCodeInput('');
      toast.success('کد تأیید ارسال شد.');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ثبت کد تأیید');
    } finally {
      setBusy('');
    }
  };

  const handleSubmitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim()) return toast.error('رمز دو مرحله‌ای را وارد کنید.');
    setBusy('auth_password');
    try {
      const res = await apiCall('/api/bale-web/auth/password', {
        method: 'POST',
        body: JSON.stringify({ password: passwordInput })
      });
      if (res?.status) setStatus(res.status);
      setPasswordInput('');
      toast.success('رمز دو مرحله‌ای ارسال شد.');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ثبت رمز دو مرحله‌ای');
    } finally {
      setBusy('');
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendTarget.trim() || !sendText.trim()) {
      return toast.error('مقصد و متن پیام الزامی است.');
    }
    setBusy('send');
    try {
      const res = await apiCall('/api/bale-web/send-test', {
        method: 'POST',
        body: JSON.stringify({
          target: sendTarget.trim(),
          message: sendText.trim(),
          requestRef: sendRef.trim() || undefined
        })
      });
      toast.success(res?.dryRun ? 'تست ارسال (Dry-Run) ثبت شد.' : 'پیام در صف ارسال بله وب قرار گرفت.');
      setSendText('');
      loadStatusAndLogs(true);
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ارسال پیام در بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleFetchChats = async () => {
    setLoadingChats(true);
    try {
      const q = chatSearch.trim() ? `?search=${encodeURIComponent(chatSearch.trim())}&limit=30` : '?limit=30';
      const res = await apiCall(`/api/bale-web/chats${q}`);
      setChats(Array.isArray(res?.chats) ? res.chats : []);
      setChatsCached(Boolean(res?.cached));
      if (res?.connected === false && res?.error) {
        toast(res.error, { icon: 'ℹ️' });
      }
    } catch (err: any) {
      toast.error(err?.message || 'خطا در دریافت لیست گفتگوهای بله وب');
    } finally {
      setLoadingChats(false);
    }
  };

  const handleOpenChat = async (title: string) => {
    setSelectedChat(title);
    setSendTarget((prev) => prev || title);
    setLoadingMessages(true);
    try {
      const res = await apiCall(`/api/bale-web/chat-messages?chat=${encodeURIComponent(title)}&limit=25`);
      setChatMessages(Array.isArray(res?.messages) ? res.messages : []);
    } catch (err: any) {
      toast.error(err?.message || 'خطا در خواندن پیام‌های گفتگو');
      setChatMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleGenerateReport = async (sendToBale: boolean) => {
    const targetToUse = (reportTarget || status?.defaultReportTarget || '').trim();
    if (sendToBale && !targetToUse) {
      return toast.error('نام مخاطب، گروه یا کانال مقصد در بله را برای ارسال گزارش وارد کنید.');
    }
    setBusy(sendToBale ? 'report_send' : 'report_gen');
    try {
      const res = (await apiCall('/api/bale-web/report', {
        method: 'POST',
        body: JSON.stringify({
          period: reportPeriod,
          includeErp: true,
          includeWhatsApp: true,
          includeBale: true,
          sendToBaleTarget: sendToBale ? targetToUse : undefined
        })
      })) as UnifiedReportResult;
      setReportData(res);
      if (sendToBale) {
        if (res?.baleDelivery?.error) {
          toast.error(`گزارش ساخته شد، اما ارسال به بله ناموفق بود: ${res.baleDelivery.error}`);
        } else {
          toast.success('گزارش یکپارچه ساخته و در صف ارسال بله قرار گرفت.');
        }
      } else {
        toast.success('گزارش یکپارچه ERP + واتساپ + بله آماده شد.');
      }
      loadStatusAndLogs(true);
    } catch (err: any) {
      toast.error(err?.message || 'خطا در تولید گزارش یکپارچه');
    } finally {
      setBusy('');
    }
  };

  const handleCopyReport = async () => {
    if (!reportData?.summaryText) return;
    const ok = await copyTextToClipboard(reportData.summaryText);
    if (ok) {
      setCopiedReport(true);
      toast.success('متن گزارش کپی شد.');
      window.setTimeout(() => setCopiedReport(false), 2000);
    }
  };

  const handleSaveConfig = async () => {
    setBusy('save_config');
    try {
      const payload: Record<string, any> = {
        defaultReportTarget: defaultTargetDraft.trim(),
        autoReconnect: autoReconnectDraft,
        paused: pausedDraft,
        dryRunMode: dryRunDraft,
        rateLimit: rateDraft
      };
      if (proxyDraft.trim()) payload.proxyUrl = proxyDraft.trim();
      const res = await apiCall('/api/bale-web/config', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (res?.status) {
        setStatus(res.status);
        hydrateConfigFromStatus(res.status, true);
        if (!reportTarget.trim() && res.status.defaultReportTarget) {
          setReportTarget(res.status.defaultReportTarget);
        }
      }
      setProxyDraft('');
      toast.success('تنظیمات بله وب با موفقیت ذخیره شد.');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ذخیره تنظیمات بله وب');
    } finally {
      setBusy('');
    }
  };

  const handleClearProxy = async () => {
    setBusy('clear_proxy');
    try {
      const res = await apiCall('/api/bale-web/config', {
        method: 'POST',
        body: JSON.stringify({ proxyUrl: '' })
      });
      if (res?.status) setStatus(res.status);
      toast.success('بله وب روی اتصال مستقیم (بدون پروکسی) تنظیم شد.');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در حذف پروکسی بله وب');
    } finally {
      setBusy('');
    }
  };

  if (loading && !status) {
    return (
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-8 flex items-center justify-center gap-2 text-sm font-bold text-gray-500">
        <Loader2 size={18} className="animate-spin text-sky-600" />
        در حال دریافت وضعیت نشست بله وب...
      </div>
    );
  }

  const badge = getStageBadge(status);
  const quotaPct = status?.quota?.maxPerDay
    ? Math.min(100, Math.round((status.quota.usedDay / status.quota.maxPerDay) * 100))
    : 0;

  return (
    <div className="space-y-4">
      {/* Shared agent banner */}
      <div className="p-3.5 rounded-2xl bg-gradient-to-l from-sky-50 via-white to-indigo-50 dark:from-sky-950/40 dark:via-gray-900 dark:to-indigo-950/30 border border-sky-200 dark:border-sky-900/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
            <Bot size={18} />
          </div>
          <div className="space-y-0.5">
            <h3 className="text-sm font-black text-gray-900 dark:text-gray-100">
              بله وب کاربر (در کنار واتساپ) • متصل به همان ایجنت و OAuth فعلی
            </h3>
            <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
              نشست شخصی <strong>web.bale.ai</strong> با اتصال مستقیم سرور (بدون نیاز به پروکسی واتساپ) ذخیره می‌شود و در آپدیت‌ها و ریستارت‌ها حفظ می‌گردد. نیازی به ساخت کلید یا OAuth جدید برای ایجنت نیست.
            </p>
          </div>
        </div>
        <span className={`self-start sm:self-center px-3 py-1 rounded-full text-xs font-black shrink-0 ${badge.cls}`}>
          {badge.label}
        </span>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <MessageCircle size={14} className="text-sky-600" /> حساب بله وب
          </div>
          <div className="mt-1.5 text-sm font-black text-gray-800 dark:text-gray-100 truncate">
            {status?.accountInfo?.displayName || status?.registeredPhone || 'متصل نشده'}
          </div>
          <div className="mt-1 text-[10.5px] text-gray-500 flex items-center gap-1.5 flex-wrap">
            {status?.hasSavedSession ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-bold">نشست ذخیره‌شده</span>
            ) : (
              <span>بدون نشست ذخیره‌شده</span>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Activity size={14} className="text-emerald-600" /> سهمیه امروز بله
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100" dir="ltr">
            {status?.quota?.usedDay ?? 0} / {status?.quota?.maxPerDay ?? 500}
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
            <div className="h-full bg-sky-600 rounded-full transition-all" style={{ width: `${quotaPct}%` }} />
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Inbox size={14} className="text-indigo-600" /> پیام‌های خوانده‌نشده
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100">
            {status?.unreadTotal ?? 0}
          </div>
          <div className="mt-1 text-[10.5px] text-gray-500">
            چت‌های رصدشده: {status?.recentChatsCount ?? 0} • پاسخ ثبت‌شده: {status?.repliesCount ?? 0}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-teal-600" /> وضعیت اتصال و صف
          </div>
          <div className="mt-1.5 text-sm font-black text-gray-800 dark:text-gray-100">
            {status?.paused ? 'متوقف (Pause)' : status?.dryRunMode ? 'حالت تست (Dry-Run)' : 'فعال'}
          </div>
          <div className="mt-1 text-[10.5px] text-gray-500">
            اتصال خودکار: {status?.autoReconnect ? 'روشن' : 'خاموش'} • صف: {status?.queueDepth ?? 0}
          </div>
        </div>
      </div>

      {/* Main row: Session & Auth Wizard + Send/Test Message */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <MessageCircle size={18} className="text-sky-600" /> وضعیت نشست و ورود به بله وب
            </h3>
            <span className="text-[10.5px] px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 font-bold">
              {status?.proxyConfigured ? 'پروکسی اختصاصی' : 'اتصال مستقیم ایران'}
            </span>
          </div>

          {status?.autoRecovering && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-200 flex items-center gap-2">
              <Loader2 size={15} className="animate-spin shrink-0" />
              <span>
                در حال بازیابی خودکار نشست بله وب (تلاش {status.recoveryAttempts})؛ اطلاعات ورود شما محفوظ است و نیازی به ورود مجدد نیست.
              </span>
            </div>
          )}

          {status?.lastError && !status.autoRecovering && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-start gap-2 leading-relaxed">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              <span>{status.lastError}</span>
            </div>
          )}

          {/* Action buttons */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleInit}
              className="min-h-[42px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'init' ? <Loader2 size={14} className="animate-spin" /> : <PlayCircle size={14} />}
              فعال‌سازی بله وب
            </button>

            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => handleRestart(false)}
              className="min-h-[42px] px-3.5 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'restart' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              راه‌اندازی مجدد
            </button>

            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleRefreshView}
              className="min-h-[42px] px-3.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'refresh_view' ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}
              تازه‌سازی صفحه
            </button>

            {!confirmCleanRestart ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => {
                  setConfirmCleanRestart(true);
                  setConfirmLogout(false);
                }}
                className="min-h-[42px] px-3.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={14} /> ورود مجدد
              </button>
            ) : (
              <div className="col-span-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleRestart(true)}
                  className="min-h-[42px] px-3 rounded-xl bg-amber-600 text-white text-xs font-black cursor-pointer"
                >
                  تأیید پاک‌سازی نشست
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmCleanRestart(false)}
                  className="min-h-[42px] px-3 rounded-xl bg-gray-200 dark:bg-gray-700 text-xs font-bold cursor-pointer"
                >
                  انصراف
                </button>
              </div>
            )}

            {!confirmLogout ? (
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => {
                  setConfirmLogout(true);
                  setConfirmCleanRestart(false);
                }}
                className="min-h-[42px] px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogOut size={14} /> خروج کامل
              </button>
            ) : (
              <div className="col-span-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[42px] px-3 rounded-xl bg-rose-600 text-white text-xs font-black cursor-pointer"
                >
                  تأیید خروج از حساب
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmLogout(false)}
                  className="min-h-[42px] px-3 rounded-xl bg-gray-200 dark:bg-gray-700 text-xs font-bold cursor-pointer"
                >
                  انصراف
                </button>
              </div>
            )}
          </div>

          {/* Interactive Auth Wizard when not ready */}
          {!status?.ready && (
            <div className="space-y-3 pt-2 border-t border-gray-100 dark:border-gray-800">
              {status?.loginScreenshotDataUrl ? (
                <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden bg-slate-50 dark:bg-gray-950">
                  <div className="px-3 py-1.5 text-[10.5px] font-bold text-gray-500 flex items-center justify-between border-b border-gray-200 dark:border-gray-800">
                    <span>پیش‌نمایش زنده صفحه ورود web.bale.ai</span>
                    {status.loginScreenshotAt && (
                      <span className="font-mono" dir="ltr">
                        {new Date(status.loginScreenshotAt).toLocaleTimeString('fa-IR')}
                      </span>
                    )}
                  </div>
                  <img
                    src={status.loginScreenshotDataUrl}
                    alt="صفحه ورود بله وب"
                    className="w-full max-h-[300px] object-contain bg-white"
                  />
                </div>
              ) : (
                <div className="p-5 rounded-xl border border-dashed border-gray-300 dark:border-gray-700 text-center space-y-1.5">
                  <MessageCircle size={26} className="mx-auto text-sky-500 opacity-80" />
                  <p className="text-xs font-bold text-gray-700 dark:text-gray-200">
                    برای اتصال حساب بله وب، دکمه «فعال‌سازی بله وب» را بزنید.
                  </p>
                  <p className="text-[11px] text-gray-500">
                    پس از یک بار ورود با شماره موبایل یا اسکن QR، نشست به‌صورت دائم روی سرور ذخیره می‌ماند.
                  </p>
                </div>
              )}

              {/* Step 1: Phone */}
              <form onSubmit={handleSubmitPhone} className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Smartphone size={14} className="text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    dir="ltr"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="09121234567"
                    className="w-full min-h-[42px] pr-9 pl-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-gray-800 dark:text-gray-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy === 'auth_phone'}
                  className="min-h-[42px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {busy === 'auth_phone' ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                  ارسال شماره
                </button>
              </form>

              {/* Step 2: Verification Code */}
              <form onSubmit={handleSubmitCode} className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <KeyRound size={14} className="text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="کد تأیید پیامکی یا درون بله"
                    className="w-full min-h-[42px] pr-9 pl-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-gray-800 dark:text-gray-100"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy === 'auth_code'}
                  className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {busy === 'auth_code' ? <Loader2 size={14} className="animate-spin" /> : <Check size={13} />}
                  تأیید کد
                </button>
              </form>

              {/* Step 3: Optional 2FA Password */}
              {(status?.authStage === 'awaiting_password' || passwordInput.length > 0) && (
                <form onSubmit={handleSubmitPassword} className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Lock size={14} className="text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="رمز دو مرحله‌ای بله (در صورت فعال بودن)"
                      className="w-full min-h-[42px] pr-9 pl-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy === 'auth_password'}
                    className="min-h-[42px] px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
                  >
                    {busy === 'auth_password' ? <Loader2 size={14} className="animate-spin" /> : <Lock size={13} />}
                    ثبت رمز
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Send Message / Test Card */}
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Send size={17} className="text-blue-600" /> ارسال پیام / تست از بله وب
            </h3>
            <p className="text-[11px] text-gray-500 mt-1">
              مقصد می‌تواند نام دقیق مخاطب، گروه، کانال، نام کاربری یا شماره موبایل در بله باشد.
            </p>
          </div>
          <form onSubmit={handleSendTest} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={sendTarget}
                onChange={(e) => setSendTarget(e.target.value)}
                placeholder="مقصد (نام چت/گروه یا شماره)"
                className="w-full min-h-[42px] px-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100"
              />
              <input
                type="text"
                value={sendRef}
                onChange={(e) => setSendRef(e.target.value)}
                placeholder="کد مرجع (اختیاری، مثال: PR-1405-102)"
                className="w-full min-h-[42px] px-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100"
              />
            </div>
            <textarea
              rows={4}
              value={sendText}
              onChange={(e) => setSendText(e.target.value)}
              placeholder="متن پیام برای ارسال از حساب کاربری بله..."
              className="w-full p-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100 leading-relaxed"
            />
            <button
              type="submit"
              disabled={busy === 'send'}
              className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'send' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              ارسال پیام در بله وب
            </button>
          </form>
        </div>
      </div>

      {/* Unified Cross-Channel Report Card */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-black text-sm text-gray-900 dark:text-gray-100 flex items-center gap-2">
              <FileText size={18} className="text-indigo-600" /> گزارش جامع هوشمند (ERP + واتساپ خرید + بله وب)
            </h3>
            <p className="text-[11px] text-gray-500 mt-0.5">
              همین گزارش را ایجنت نیز از طریق ابزار <code className="font-mono">agent_generate_channel_report</code> یا REST تولید و در بله ارسال می‌کند.
            </p>
          </div>
          <div className="flex items-center gap-1.5 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl self-start">
            {([
              { id: 'today', label: 'امروز' },
              { id: '7d', label: '۷ روز' },
              { id: '30d', label: '۳۰ روز' }
            ] as const).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setReportPeriod(p.id)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-bold cursor-pointer transition ${
                  reportPeriod === p.id
                    ? 'bg-white dark:bg-gray-900 text-indigo-700 dark:text-indigo-300 shadow-sm font-black'
                    : 'text-gray-600 dark:text-gray-400'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={reportTarget}
            onChange={(e) => setReportTarget(e.target.value)}
            placeholder="مقصد ارسال گزارش در بله (مثال: گروه مدیریت یا نام کاربری)"
            className="flex-1 min-h-[42px] px-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-800 dark:text-gray-100"
          />
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => handleGenerateReport(false)}
            className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {busy === 'report_gen' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
            تولید گزارش
          </button>
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => handleGenerateReport(true)}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
          >
            {busy === 'report_send' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            ارسال گزارش به بله
          </button>
        </div>

        {reportData && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500">
              <span>بازه: <strong className="text-gray-800 dark:text-gray-200">{reportData.periodLabel}</strong></span>
              <button
                type="button"
                onClick={handleCopyReport}
                className="min-h-[34px] px-3 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {copiedReport ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                {copiedReport ? 'کپی شد' : 'کپی گزارش'}
              </button>
            </div>
            <pre className="p-3.5 rounded-xl bg-slate-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 text-xs text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed font-sans max-h-[300px] overflow-y-auto">
              {reportData.summaryText}
            </pre>
          </div>
        )}
      </div>

      {/* Chats & Messages Viewer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <MessageCircle size={16} className="text-sky-600" /> گفتگوهای بله وب
            </h3>
            {chatsCached && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">کش آفلاین</span>
            )}
          </div>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={14} className="text-gray-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                placeholder="جستجوی نام چت یا پیام..."
                className="w-full min-h-[40px] pr-9 pl-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
              />
            </div>
            <button
              type="button"
              disabled={loadingChats}
              onClick={handleFetchChats}
              className="min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
            >
              {loadingChats ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              بارگذاری
            </button>
          </div>
          {chats.length === 0 ? (
            <div className="text-xs text-gray-500 text-center py-6">
              برای مشاهده لیست گفتگوها روی «بارگذاری» بزنید.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
              {chats.map((c, idx) => (
                <button
                  key={`${c.title}-${idx}`}
                  type="button"
                  onClick={() => handleOpenChat(c.title)}
                  className={`w-full text-right p-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                    selectedChat === c.title
                      ? 'border-sky-400 bg-sky-50/70 dark:bg-sky-950/30'
                      : 'border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-black text-gray-800 dark:text-gray-100 truncate">{c.title}</div>
                    {c.lastMessage && (
                      <div className="text-[11px] text-gray-500 truncate mt-0.5">{c.lastMessage}</div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {c.time && <span className="text-[10px] text-gray-400 font-mono">{c.time}</span>}
                    {Boolean(c.unreadCount) && (
                      <span className="px-1.5 py-0.5 rounded-full bg-sky-600 text-white text-[10px] font-black">
                        {c.unreadCount}
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
          <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <Inbox size={16} className="text-indigo-600" />
            {selectedChat ? `پیام‌های گفتگو: ${selectedChat}` : 'پیام‌های انتخاب‌شده'}
          </h3>
          {loadingMessages ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-gray-500">
              <Loader2 size={15} className="animate-spin text-sky-600" /> در حال خواندن پیام‌ها...
            </div>
          ) : chatMessages.length === 0 ? (
            <div className="text-xs text-gray-500 text-center py-6">
              یک گفتگو را از ستون کناری انتخاب کنید تا آخرین پیام‌های آن نمایش داده شود.
            </div>
          ) : (
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {chatMessages.map((m, idx) => (
                <div
                  key={idx}
                  className={`p-2.5 rounded-xl text-xs space-y-1 border ${
                    m.direction === 'out'
                      ? 'bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-900/60 mr-4'
                      : 'bg-gray-50 dark:bg-gray-800/60 border-gray-200 dark:border-gray-700 ml-4'
                  }`}
                >
                  {(m.sender || m.time) && (
                    <div className="flex items-center justify-between text-[10px] text-gray-500">
                      <span className="font-bold">{m.sender || (m.direction === 'out' ? 'شما' : 'مخاطب')}</span>
                      <span className="font-mono">{m.time || ''}</span>
                    </div>
                  )}
                  <p className="whitespace-pre-wrap leading-relaxed text-gray-800 dark:text-gray-100">{m.text}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Audit Logs & Recent Incoming Replies */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
          <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <MessageCircle size={16} className="text-emerald-600" /> پیام‌های ورودی اخیر بله
          </h3>
          {replies.length === 0 ? (
            <div className="text-xs text-gray-500 text-center py-6">هنوز پیام ورودی ثبت نشده است.</div>
          ) : (
            <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
              {replies.map((r) => (
                <div key={r.id} className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-black text-sky-700 dark:text-sky-400 truncate">{r.chatTitle}</span>
                    <span className="text-gray-400 font-mono shrink-0">{r.timeStr || ''}</span>
                  </div>
                  <p className="text-xs text-gray-700 dark:text-gray-200 whitespace-pre-wrap">{r.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
          <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
            <Activity size={16} className="text-indigo-600" /> لاگ ممیزی بله وب
          </h3>
          {logs.length === 0 ? (
            <div className="text-xs text-gray-500 text-center py-6">لاگی ثبت نشده است.</div>
          ) : (
            <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
              {logs.map((l) => {
                const lb = LOG_BADGE_MAP[l.status] || { label: l.status, cls: 'bg-gray-100 text-gray-700' };
                return (
                  <div key={l.id} className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`px-2 py-0.5 rounded-full font-black ${lb.cls}`}>{lb.label}</span>
                        {l.target && <span className="font-bold text-gray-700 dark:text-gray-300">{l.target}</span>}
                      </div>
                      <span className="text-gray-400 font-mono">{l.timeStr || ''}</span>
                    </div>
                    {l.message && <p className="text-xs text-gray-700 dark:text-gray-200 whitespace-pre-wrap">{l.message}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Admin Settings */}
      {canManageConfig && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Sliders size={16} className="text-teal-600" /> تنظیمات پیشرفته بله وب (ویژه مدیر)
            </h3>
            <button
              type="button"
              disabled={busy === 'save_config'}
              onClick={handleSaveConfig}
              className="min-h-[40px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {busy === 'save_config' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              ذخیره تنظیمات
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-bold text-gray-600 dark:text-gray-300 block">مقصد پیش‌فرض گزارش‌ها در بله</span>
              <input
                type="text"
                value={defaultTargetDraft}
                onChange={(e) => setDefaultTargetDraft(e.target.value)}
                placeholder="مثال: گروه مدیران یا نام مخاطب"
                className="w-full min-h-[40px] px-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
              />
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-bold text-gray-600 dark:text-gray-300 block">پروکسی اختصاصی (خالی = مستقیم ایران)</span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  dir="ltr"
                  value={proxyDraft}
                  onChange={(e) => setProxyDraft(e.target.value)}
                  placeholder={status?.proxyConfigured ? 'پروکسی تنظیم شده' : 'http://127.0.0.1:10809'}
                  className="flex-1 min-h-[40px] px-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
                />
                {status?.proxyConfigured && (
                  <button
                    type="button"
                    onClick={handleClearProxy}
                    className="min-h-[40px] px-2.5 rounded-xl bg-rose-50 text-rose-700 text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    حذف
                  </button>
                )}
              </div>
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-4">
              <button
                type="button"
                onClick={() => setAutoReconnectDraft((v) => !v)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                  autoReconnectDraft
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                    : 'bg-gray-100 border-gray-300 text-gray-600 dark:bg-gray-800 dark:border-gray-700'
                }`}
              >
                اتصال خودکار: {autoReconnectDraft ? 'روشن' : 'خاموش'}
              </button>

              <button
                type="button"
                onClick={() => setPausedDraft((v) => !v)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border flex items-center gap-1 cursor-pointer ${
                  pausedDraft
                    ? 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-300'
                    : 'bg-gray-100 border-gray-300 text-gray-600 dark:bg-gray-800 dark:border-gray-700'
                }`}
              >
                {pausedDraft ? <PauseCircle size={13} /> : <PlayCircle size={13} />}
                {pausedDraft ? 'صف متوقف' : 'صف فعال'}
              </button>

              <button
                type="button"
                onClick={() => setDryRunDraft((v) => !v)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-bold border cursor-pointer ${
                  dryRunDraft
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-800 dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-300'
                    : 'bg-gray-100 border-gray-300 text-gray-600 dark:bg-gray-800 dark:border-gray-700'
                }`}
              >
                Dry-Run: {dryRunDraft ? 'روشن' : 'خاموش'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {([
              { key: 'minDelaySec', label: 'فاصله ارسال (ثانیه)', min: 1, max: 120 },
              { key: 'maxPerMinute', label: 'سقف دقیقه', min: 1, max: 60 },
              { key: 'maxPerHour', label: 'سقف ساعت', min: 1, max: 500 },
              { key: 'maxPerDay', label: 'سقف روز', min: 1, max: 5000 },
              { key: 'duplicateWindowMin', label: 'ضد تکراری (دقیقه)', min: 0, max: 1440 }
            ] as const).map((field) => (
              <label key={field.key} className="space-y-1 text-[11px]">
                <span className="font-bold text-gray-600 dark:text-gray-300 block">{field.label}</span>
                <input
                  type="number"
                  min={field.min}
                  max={field.max}
                  value={rateDraft[field.key]}
                  onChange={(e) =>
                    setRateDraft((prev) => ({
                      ...prev,
                      [field.key]: Number(e.target.value) || field.min
                    }))
                  }
                  className="w-full min-h-[38px] px-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default BaleWebPanel;
