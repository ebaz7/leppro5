import React, { useState, useEffect, useCallback } from 'react';
import {
  QrCode,
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  LogOut,
  PauseCircle,
  PlayCircle,
  Send,
  Users,
  Trash2,
  Plus,
  Download,
  AlertTriangle,
  MessageSquare,
  Activity,
  Clock,
  Lock,
  Loader2,
  Eye,
  EyeOff
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiCall } from '../../services/apiService';
import { copyTextToClipboard } from '../../utils/clipboard';
import { User, UserRole } from '../../types';

interface ApiKeyMeta {
  id: string;
  label: string;
  keyPrefix: string;
  last4: string;
  ownerUserId: string;
  ownerName: string;
  scope?: 'full' | 'read_only';
  dailyQuota: number;
  usedToday: number;
  enabled: boolean;
  expired: boolean;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

interface UserAgentProfile {
  preferredClient: 'gemini_cli' | 'cursor' | 'claude_desktop' | 'http_generic';
  agentLabel: string;
  externalMcpUrl: string;
  updatedAt: string | null;
}

interface McpConfigResponse {
  mcpUrl: string;
  protocolVersion: string;
  tools: Array<{ name: string; description: string; readOnly: boolean }>;
  geminiCli: any;
  cursorOrGeneric: any;
  claudeDesktop: any;
  profile?: UserAgentProfile;
}

interface OAuthClientMeta {
  clientId: string;
  secretLast4: string;
  label: string;
  ownerUserId: string;
  ownerName: string;
  scope: 'full' | 'read_only';
  dailyQuota: number;
  usedToday: number;
  allowedRedirectUris: string[];
  enabled: boolean;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

interface PurchaseWaStatus {
  ready: boolean;
  initializing: boolean;
  qrDataUrl: string | null;
  hasQr: boolean;
  clientInfo: { wid: string | null; phone: string; pushname: string; platform: string } | null;
  lastError: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  chromeDetected: boolean;
  proxyActive: boolean;
  proxyConfigured?: boolean;
  proxyUrl?: string;
  activeProxyMasked?: string;
  activeProxySource?: string | null;
  queueDepth: number;
  workerActive: boolean;
  paused: boolean;
  dryRunMode: boolean;
  registeredPhone: string;
  allowlistMode: 'off' | 'warn' | 'strict';
  approvedSupplierPhones: string[];
  antiBan: {
    minDelaySec: number;
    jitterSec: number;
    maxPerMinute: number;
    maxPerHour: number;
    maxPerDay: number;
    recipientCooldownSec: number;
    duplicateWindowMin: number;
    businessHoursEnabled: boolean;
    businessStartHour: number;
    businessEndHour: number;
  };
  quota: {
    usedMin: number;
    maxPerMinute: number;
    usedHour: number;
    maxPerHour: number;
    usedDay: number;
    maxPerDay: number;
    remainingDay: number;
  };
  allowedUserIds: string[];
  allowedUsers: Array<{ id: string; username: string; fullName: string; role: string }>;
  maxAllowedNonAdminUsers: number;
  apiKeys: ApiKeyMeta[];
  canManageConfig: boolean;
  healthWarnings: string[];
  availableUsers: Array<{ id: string; username: string; fullName: string; role: string }>;
}

interface AuditLogEntry {
  id: string;
  timestamp: string;
  timeStr: string;
  direction: string;
  status: string;
  source?: string;
  agentLabel?: string;
  phone?: string;
  supplierName?: string;
  requestRef?: string;
  message?: string;
  warning?: string | null;
}

interface ReplyEntry {
  id: string;
  timeStr: string;
  phone: string;
  senderName: string;
  message: string;
  hasMedia: boolean;
}

const STATUS_BADGE_MAP: Record<string, { label: string; cls: string }> = {
  sent: { label: 'ارسال شد', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  queued: { label: 'در صف امن', cls: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300' },
  dry_run: { label: 'تست (Dry-Run)', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
  unregistered: { label: 'عضو واتساپ نیست', cls: 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300' },
  failed: { label: 'خطا', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  blocked_allowlist: { label: 'مسدود (خارج از لیست مجاز)', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  blocked_duplicate: { label: 'مسدود (پیام تکراری)', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  blocked_hours: { label: 'مسدود (خارج از ساعت کاری)', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  blocked_paused: { label: 'متوقف (Kill Switch)', cls: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200' },
  blocked_invalid_phone: { label: 'شماره نامعتبر', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  connected: { label: 'اتصال برقرار شد', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  disconnected: { label: 'قطع اتصال', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  paused: { label: 'صف متوقف شد', cls: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300' },
  resumed: { label: 'صف فعال شد', cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' },
  key_created: { label: 'ساخت کلید API', cls: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300' },
  key_revoked: { label: 'لغو کلید API', cls: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' },
  config_updated: { label: 'تغییر تنظیمات', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' }
};

export const PurchaseWhatsAppPanel: React.FC<{ currentUser: User }> = ({ currentUser }) => {
  const isSystemAdmin =
    Boolean((currentUser as any)?.isSuperAdmin) ||
    String(currentUser?.role || '').trim().toLowerCase() === UserRole.ADMIN ||
    (Array.isArray(currentUser?.roles) && currentUser.roles.some((r) => String(r || '').trim().toLowerCase() === UserRole.ADMIN));

  const [status, setStatus] = useState<PurchaseWaStatus | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [replies, setReplies] = useState<ReplyEntry[]>([]);
  const [agentBaseUrl, setAgentBaseUrl] = useState('');
  const [agentSchema, setAgentSchema] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string>('');
  const [subTab, setSubTab] = useState<'CONNECTION' | 'API' | 'ANTIBAN' | 'LOGS'>('CONNECTION');

  // Config draft (Admin only)
  const [registeredPhone, setRegisteredPhone] = useState('');
  const [proxyUrl, setProxyUrl] = useState('');
  const [selectedAllowedIds, setSelectedAllowedIds] = useState<string[]>([]);
  const [allowlistMode, setAllowlistMode] = useState<'off' | 'warn' | 'strict'>('off');
  const [approvedPhonesText, setApprovedPhonesText] = useState('');
  const [dryRunMode, setDryRunMode] = useState(false);
  const [antiBanDraft, setAntiBanDraft] = useState({
    minDelaySec: 12,
    jitterSec: 13,
    maxPerMinute: 3,
    maxPerHour: 18,
    maxPerDay: 60,
    recipientCooldownSec: 120,
    duplicateWindowMin: 30,
    businessHoursEnabled: true,
    businessStartHour: 8,
    businessEndHour: 21
  });

  // New API/MCP key form
  const [newKeyLabel, setNewKeyLabel] = useState('Gemini MCP - خرید');
  const [newKeyOwnerId, setNewKeyOwnerId] = useState('');
  const [newKeyScope, setNewKeyScope] = useState<'full' | 'read_only'>('full');
  const [newKeyQuota, setNewKeyQuota] = useState(30);
  const [newKeyDays, setNewKeyDays] = useState(90);
  const [revealedNewKey, setRevealedNewKey] = useState<string | null>(null);
  const [showKeyValue, setShowKeyValue] = useState(true);
  const [copiedId, setCopiedId] = useState('');

  // Per-user MCP config & profile state
  const [mcpConfig, setMcpConfig] = useState<McpConfigResponse | null>(null);
  const [selectedMcpClient, setSelectedMcpClient] = useState<'gemini_cli' | 'cursor' | 'claude_desktop' | 'http_generic'>('gemini_cli');
  const [myAgentLabel, setMyAgentLabel] = useState('');
  const [myExternalMcpUrl, setMyExternalMcpUrl] = useState('');
  const [mcpTestResult, setMcpTestResult] = useState<{ protocolVersion: string; toolCount: number; tools: Array<{ name: string; readOnly: boolean }> } | null>(null);
  const [showLegacyOpenApi, setShowLegacyOpenApi] = useState(false);

  // OAuth 2.0 + PKCE clients for Gemini Custom App (+ Custom)
  const [oauthClients, setOauthClients] = useState<OAuthClientMeta[]>([]);
  const [oauthMcpUrl, setOauthMcpUrl] = useState('https://dlkam.ir/api/public/purchase-whatsapp/mcp');
  const [newOAuthLabel, setNewOAuthLabel] = useState('Gemini Custom App - واتساپ خرید');
  const [newOAuthScope, setNewOAuthScope] = useState<'full' | 'read_only'>('full');
  const [newOAuthQuota, setNewOAuthQuota] = useState(30);
  const [newOAuthRedirect, setNewOAuthRedirect] = useState('');
  const [revealedOAuth, setRevealedOAuth] = useState<{ clientId: string; clientSecret: string; label: string } | null>(null);
  const [confirmRevokeOAuthId, setConfirmRevokeOAuthId] = useState('');

  // Test send form
  const [testPhone, setTestPhone] = useState('');
  const [testSupplier, setTestSupplier] = useState('');
  const [testRef, setTestRef] = useState('');
  const [testMessage, setTestMessage] = useState('سلام وقت بخیر، جهت استعلام قیمت و موجودی کالای درخواستی پیام داده شد.');
  const [replyFilter, setReplyFilter] = useState('');

  const syncDraftFromStatus = useCallback((st: PurchaseWaStatus) => {
    setRegisteredPhone(st.registeredPhone || '');
    setProxyUrl(st.proxyUrl || '');
    setSelectedAllowedIds(st.allowedUserIds || []);
    setAllowlistMode(st.allowlistMode || 'off');
    setApprovedPhonesText((st.approvedSupplierPhones || []).join('\n'));
    setDryRunMode(Boolean(st.dryRunMode));
    if (st.antiBan) setAntiBanDraft(st.antiBan);
  }, []);

  const loadAll = useCallback(async (silent = false) => {
    if (!isSystemAdmin) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const [stRes, logsRes, repliesRes] = await Promise.all([
        apiCall<PurchaseWaStatus & { success?: boolean }>('/purchase-whatsapp/status'),
        apiCall<{ logs?: AuditLogEntry[] }>('/purchase-whatsapp/logs?limit=60'),
        apiCall<{ replies?: ReplyEntry[] }>('/purchase-whatsapp/replies?limit=50')
      ]);
      if (stRes) {
        setStatus(stRes);
        if (!silent) syncDraftFromStatus(stRes);
      }
      setLogs(Array.isArray(logsRes?.logs) ? logsRes.logs : []);
      setReplies(Array.isArray(repliesRes?.replies) ? repliesRes.replies : []);
    } catch (err: any) {
      if (!silent) {
        toast.error(err?.message || 'خطا در دریافت وضعیت واتساپ خرید');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [syncDraftFromStatus]);

  const loadSchema = useCallback(async () => {
    if (!isSystemAdmin) return;
    try {
      const [schemaRes, mcpRes, oauthRes] = await Promise.all([
        apiCall<{ baseUrl?: string; schema?: any }>('/purchase-whatsapp/agent-schema'),
        apiCall<McpConfigResponse & { success?: boolean }>('/purchase-whatsapp/mcp-config'),
        apiCall<{ mcpUrl?: string; clients?: OAuthClientMeta[] }>('/purchase-whatsapp/oauth-clients')
      ]);
      if (schemaRes?.baseUrl) setAgentBaseUrl(schemaRes.baseUrl);
      if (schemaRes?.schema) setAgentSchema(schemaRes.schema);
      if (mcpRes?.mcpUrl) {
        setMcpConfig(mcpRes);
        if (mcpRes.profile) {
          setSelectedMcpClient(mcpRes.profile.preferredClient || 'gemini_cli');
          setMyAgentLabel(mcpRes.profile.agentLabel || '');
          setMyExternalMcpUrl(mcpRes.profile.externalMcpUrl || '');
        }
      }
      if (oauthRes?.mcpUrl) setOauthMcpUrl(oauthRes.mcpUrl);
      if (Array.isArray(oauthRes?.clients)) setOauthClients(oauthRes.clients);
    } catch {}
  }, [isSystemAdmin]);

  useEffect(() => {
    if (!isSystemAdmin) {
      setLoading(false);
      return;
    }
    loadAll(false);
    loadSchema();
  }, [isSystemAdmin, loadAll, loadSchema]);

  // Poll status smoothly while connecting/awaiting QR
  useEffect(() => {
    if (!isSystemAdmin || !status) return;
    if (!status.initializing && !status.hasQr && status.ready && status.queueDepth === 0) return;
    const timer = setInterval(() => {
      loadAll(true);
    }, 3500);
    return () => clearInterval(timer);
  }, [isSystemAdmin, status?.initializing, status?.hasQr, status?.ready, status?.queueDepth, loadAll]);

  const handleCopy = async (text: string, id: string, msg = 'کپی شد ✓') => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      toast.success(msg);
      setTimeout(() => setCopiedId((prev) => (prev === id ? '' : prev)), 2000);
    } else {
      toast.error('کپی انجام نشد');
    }
  };

  const handleInit = async () => {
    setBusyAction('init');
    try {
      await apiCall('/purchase-whatsapp/init', 'POST', {});
      toast.success('در حال راه‌اندازی نشست مستقل واتساپ خرید و دریافت QR...');
      await loadAll(true);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در فعال‌سازی نشست');
    } finally {
      setBusyAction('');
    }
  };

  const handleRestart = async (clean = false) => {
    setBusyAction(clean ? 'restart-clean' : 'restart');
    try {
      await apiCall('/purchase-whatsapp/restart', 'POST', { clean });
      toast.success(clean ? 'نشست پاکسازی و مجدداً راه‌اندازی شد' : 'در حال راه‌اندازی مجدد نشست...');
      await loadAll(true);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در راه‌اندازی مجدد');
    } finally {
      setBusyAction('');
    }
  };

  const handleLogout = async () => {
    if (!window.confirm('آیا از خروج کامل از شماره متصل به واتساپ خرید مطمئن هستید؟ (واتساپ حواله‌ها هیچ تغییری نمی‌کند)')) return;
    setBusyAction('logout');
    try {
      await apiCall('/purchase-whatsapp/logout', 'POST', {});
      toast.success('خروج از نشست مستقل واتساپ خرید انجام شد');
      await loadAll(true);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در خروج از نشست');
    } finally {
      setBusyAction('');
    }
  };

  const handleTogglePause = async () => {
    if (!status) return;
    setBusyAction('pause');
    try {
      const nextPaused = !status.paused;
      await apiCall('/purchase-whatsapp/toggle-pause', 'POST', { paused: nextPaused });
      toast.success(nextPaused ? 'صف ارسال متوقف شد (Kill Switch)' : 'صف ارسال مجدداً فعال شد');
      await loadAll(true);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در تغییر وضعیت صف');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveConfig = async () => {
    if (!status?.canManageConfig) return;
    setBusyAction('config');
    try {
      const approvedList = approvedPhonesText
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await apiCall<{ status?: PurchaseWaStatus }>('/purchase-whatsapp/config', 'POST', {
        registeredPhone,
        proxyUrl: proxyUrl.trim(),
        allowedUserIds: selectedAllowedIds,
        allowlistMode,
        approvedSupplierPhones: approvedList,
        dryRunMode,
        antiBan: antiBanDraft
      });
      if (res?.status) {
        setStatus(res.status);
        syncDraftFromStatus(res.status);
      }
      toast.success('تنظیمات دسترسی، امنیت و ضد بن ذخیره شد ✓');
    } catch (e: any) {
      toast.error(e?.message || 'خطا در ذخیره تنظیمات');
    } finally {
      setBusyAction('');
    }
  };

  const handleToggleAllowedUser = (userId: string) => {
    setSelectedAllowedIds((prev) => {
      if (prev.includes(userId)) return prev.filter((id) => id !== userId);
      const maxAllowed = status?.maxAllowedNonAdminUsers || 3;
      if (prev.length >= maxAllowed) {
        toast.error(`حداکثر ${maxAllowed} کاربر غیرمدیر (مثلاً مدیر سفارش) قابل انتخاب است.`);
        return prev;
      }
      return [...prev, userId];
    });
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('create-key');
    try {
      const res = await apiCall<{ apiKey: string }>('/purchase-whatsapp/api-keys', 'POST', {
        label: newKeyLabel,
        ownerUserId: status?.canManageConfig ? (newKeyOwnerId || currentUser.id) : currentUser.id,
        scope: newKeyScope,
        dailyQuota: Number(newKeyQuota) || 30,
        expiresInDays: Number(newKeyDays) || 90
      });
      if (res?.apiKey) {
        setRevealedNewKey(res.apiKey);
        setShowKeyValue(true);
        toast.success('کلید MCP/API ساخته شد — همین الان آن را کپی کنید');
        await loadAll(true);
      }
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ساخت کلید MCP/API');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveMyMcpProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('save-profile');
    try {
      const res = await apiCall<{ profile?: UserAgentProfile }>('/purchase-whatsapp/user-profile', 'POST', {
        preferredClient: selectedMcpClient,
        agentLabel: myAgentLabel,
        externalMcpUrl: myExternalMcpUrl
      });
      if (res?.profile) {
        setSelectedMcpClient(res.profile.preferredClient);
        setMyAgentLabel(res.profile.agentLabel || '');
        setMyExternalMcpUrl(res.profile.externalMcpUrl || '');
      }
      toast.success('تنظیمات اتصال MCP اختصاصی شما ذخیره شد');
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ذخیره تنظیمات MCP');
    } finally {
      setBusyAction('');
    }
  };

  const handleTestMcp = async () => {
    setBusyAction('mcp-test');
    try {
      const res = await apiCall<{ protocolVersion: string; toolCount: number; tools: Array<{ name: string; readOnly: boolean }> }>('/purchase-whatsapp/mcp-test', 'POST', {});
      setMcpTestResult(res);
      toast.success(`سرور MCP آماده است (${res.toolCount} ابزار فعال)`);
    } catch (err: any) {
      toast.error(err?.message || 'تست سرور MCP ناموفق بود');
    } finally {
      setBusyAction('');
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    if (!window.confirm('این کلید API بلافاصله غیرفعال می‌شود و ایجنت جمینای دیگر نمی‌تواند با آن پیام بفرستد. ادامه می‌دهید؟')) return;
    setBusyAction(`revoke-${keyId}`);
    try {
      await apiCall(`/purchase-whatsapp/api-keys/${keyId}`, 'DELETE');
      toast.success('کلید API با موفقیت لغو شد');
      await loadAll(true);
    } catch (err: any) {
      toast.error(err?.message || 'خطا در لغو کلید');
    } finally {
      setBusyAction('');
    }
  };

  const handleCreateOAuthClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('create-oauth');
    try {
      const res = await apiCall<{
        mcpUrl?: string;
        clientId?: string;
        clientSecret?: string;
        client?: OAuthClientMeta;
      }>('/purchase-whatsapp/oauth-clients', 'POST', {
        label: newOAuthLabel.trim() || 'Gemini Custom App - واتساپ خرید',
        scope: newOAuthScope,
        dailyQuota: newOAuthQuota,
        allowedRedirectUris: newOAuthRedirect.trim()
      });
      if (res?.mcpUrl) setOauthMcpUrl(res.mcpUrl);
      if (res?.clientId && res?.clientSecret) {
        setRevealedOAuth({
          clientId: res.clientId,
          clientSecret: res.clientSecret,
          label: res.client?.label || newOAuthLabel
        });
        toast.success('OAuth Client ID و Secret با موفقیت ساخته شد — همین یک‌بار ذخیره کنید!');
        await loadSchema();
      }
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ساخت کلاینت OAuth');
    } finally {
      setBusyAction('');
    }
  };

  const handleRevokeOAuthClient = async (clientId: string) => {
    setBusyAction(`revoke-oauth-${clientId}`);
    try {
      await apiCall(`/purchase-whatsapp/oauth-clients/${encodeURIComponent(clientId)}`, 'DELETE');
      setConfirmRevokeOAuthId('');
      if (revealedOAuth?.clientId === clientId) setRevealedOAuth(null);
      toast.success('اتصال OAuth بلافاصله لغو شد');
      await loadSchema();
    } catch (err: any) {
      toast.error(err?.message || 'خطا در لغو اتصال OAuth');
    } finally {
      setBusyAction('');
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction('test-send');
    try {
      const res = await apiCall<{ status?: string; jobId?: string; warning?: string }>('/purchase-whatsapp/send-test', 'POST', {
        phone: testPhone,
        message: testMessage,
        supplierName: testSupplier,
        requestRef: testRef
      });
      toast.success(
        res?.status === 'dry_run'
          ? 'پیام در حالت Dry-Run ثبت شد (ارسال واقعی انجام نشد).'
          : `پیام در صف ضد بن ثبت شد (شناسه: ${res?.jobId || '-'})`
      );
      if (res?.warning) toast(res.warning);
      await loadAll(true);
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ارسال پیام تست');
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadOpenApi = () => {
    if (!agentSchema) return;
    const blob = new Blob([JSON.stringify(agentSchema, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dlkam-purchase-whatsapp-openapi.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('فایل OpenAPI برای ایجنت جمینای دانلود شد');
  };

  if (!isSystemAdmin) {
    return (
      <div className="bg-rose-50 dark:bg-rose-950/40 rounded-2xl border border-rose-200 dark:border-rose-800 p-6 text-rose-700 dark:text-rose-300 text-sm font-bold flex items-center gap-2.5" dir="rtl">
        <Lock size={18} className="shrink-0" />
        <span>این تنظیمات منحصراً در اختیار مدیر سیستم است و برای سایر کاربران قابل مشاهده یا تغییر نیست.</span>
      </div>
    );
  }

  if (loading && !status) {
    return (
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-10 flex flex-col items-center justify-center gap-3 text-gray-500">
        <Loader2 className="animate-spin text-emerald-600" size={28} />
        <span className="text-sm font-bold">در حال بررسی وضعیت خط مستقل واتساپ خرید...</span>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="bg-rose-50 dark:bg-rose-950/40 rounded-2xl border border-rose-200 dark:border-rose-800 p-6 text-rose-700 dark:text-rose-300 text-sm font-bold">
        امکان بارگذاری بخش واتساپ خرید وجود ندارد یا دسترسی شما محدود شده است.
      </div>
    );
  }

  const curlExample = `curl -X POST "${agentBaseUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/v1'}/send" \\
  -H "Authorization: Bearer YOUR_DLK_PWA_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"phone":"09121234567","supplierName":"فروشنده نمونه","requestRef":"PR-1405-101","message":"سلام وقت بخیر، لطفاً قیمت و موجودی را اعلام بفرمایید."}'`;

  const filteredReplies = replies.filter((r) => {
    const q = replyFilter.trim();
    if (!q) return true;
    return r.phone.includes(q) || r.senderName.includes(q) || r.message.includes(q);
  });

  const dayPct = Math.min(100, Math.round((status.quota.usedDay / Math.max(1, status.quota.maxPerDay)) * 100));

  return (
    <div className="space-y-4" dir="rtl">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-l from-emerald-700 via-teal-700 to-slate-900 text-white p-4 sm:p-5 shadow-lg border border-emerald-500/30">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-xs font-bold">
                <Lock size={13} /> خط اختصاصی و مستقل خرید
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-black ${
                status.ready
                  ? 'bg-emerald-400/25 text-emerald-100 border border-emerald-300/40'
                  : status.initializing || status.hasQr
                    ? 'bg-amber-400/25 text-amber-100 border border-amber-300/40'
                    : 'bg-rose-400/25 text-rose-100 border border-rose-300/40'
              }`}>
                <span className={`w-2 h-2 rounded-full ${status.ready ? 'bg-emerald-300 animate-pulse' : status.initializing ? 'bg-amber-300 animate-pulse' : 'bg-rose-300'}`} />
                {status.ready ? 'متصل و آماده' : status.hasQr ? 'در انتظار اسکن QR' : status.initializing ? 'در حال اتصال...' : 'غیرفعال / قطع'}
              </span>
              {status.paused && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500 text-white text-xs font-black">
                  <PauseCircle size={13} /> صف متوقف (Kill Switch)
                </span>
              )}
              {status.dryRunMode && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black">
                  حالت تست (Dry-Run)
                </span>
              )}
            </div>
            <h2 className="text-lg sm:text-xl font-black">واتساپ وب خرید و اتصال امن به ایجنت جمینای</h2>
            <p className="text-xs text-emerald-100/90 leading-relaxed max-w-3xl">
              این نشست کاملاً مستقل از واتساپ حواله‌ها است (پوشه و نشست جداگانه) و تمام تنظیمات آن منحصراً در اختیار مدیر سیستم است. مدیر می‌تواند کلید MCP و مجوز استفاده از دکمه استعلام خودکار را برای حداکثر ۳ کاربر دیگر صادر کند بدون آنکه این تنظیمات برای آن‌ها نمایش داده شود.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTogglePause}
              disabled={busyAction === 'pause'}
              className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition cursor-pointer ${
                status.paused
                  ? 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'
                  : 'bg-rose-500/90 text-white hover:bg-rose-500'
              }`}
            >
              {status.paused ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
              {status.paused ? 'فعال‌سازی مجدد صف' : 'توقف فوری صف ارسال'}
            </button>
            <button
              type="button"
              onClick={() => loadAll(false)}
              className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} /> بروزرسانی
            </button>
          </div>
        </div>
      </div>

      {/* Anti-ban warnings */}
      {status.healthWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-300/70 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/30 p-3 flex flex-col gap-1.5">
          {status.healthWarnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Quick KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Activity size={14} className="text-emerald-600" /> سهمیه امروز (ضد بن)
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100 font-mono" dir="ltr">
            {status.quota.usedDay} / {status.quota.maxPerDay}
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${dayPct >= 85 ? 'bg-rose-500' : dayPct >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
              style={{ width: `${dayPct}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Clock size={14} className="text-blue-600" /> ساعتی / دقیقه‌ای
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100 font-mono" dir="ltr">
            {status.quota.usedHour}/{status.quota.maxPerHour} • {status.quota.usedMin}/{status.quota.maxPerMinute}
          </div>
          <div className="mt-1 text-[11px] text-gray-500">
            در صف انتظار: <span className="font-bold text-blue-600">{status.queueDepth}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Users size={14} className="text-indigo-600" /> کاربران مجاز (غیرمدیر)
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100">
            {status.allowedUsers.length} از {status.maxAllowedNonAdminUsers} نفر
          </div>
          <div className="mt-1 text-[11px] text-gray-500 truncate">
            {status.allowedUsers.length > 0 ? status.allowedUsers.map((u) => u.fullName).join('، ') : 'فعلاً فقط مدیر سیستم'}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <KeyRound size={14} className="text-amber-600" /> کلیدهای API فعال
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100">
            {status.apiKeys.filter((k) => k.enabled).length} کلید
          </div>
          <div className="mt-1 text-[11px] text-gray-500">
            لیست مجاز: <span className="font-bold">{status.allowlistMode === 'strict' ? 'سخت‌گیرانه' : status.allowlistMode === 'warn' ? 'هشدار' : 'خاموش'}</span>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="grid grid-cols-2 sm:flex gap-1.5 p-1 bg-gray-200/80 dark:bg-gray-800 rounded-xl">
        {[
          { id: 'CONNECTION', label: 'اتصال و اسکن QR', icon: QrCode },
          { id: 'API', label: 'اتصال MCP و کلید ایجنت', icon: KeyRound },
          { id: 'ANTIBAN', label: 'ضد بن و دسترسی‌ها', icon: ShieldCheck },
          { id: 'LOGS', label: 'پیام‌ها و لاگ ممیزی', icon: MessageSquare }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as any)}
              className={`sm:flex-1 py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                active
                  ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-300 shadow-sm font-black'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
              }`}
            >
              <Icon size={14} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONNECTION & QR */}
      {subTab === 'CONNECTION' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-4">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <QrCode size={18} className="text-emerald-600" /> وضعیت نشست واتساپ وب خرید
            </h3>

            {status.lastError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 leading-relaxed space-y-1.5">
                <div>{status.lastError}</div>
                {/ERR_CONNECTION_RESET|ERR_TIMED_OUT|ERR_PROXY|ERR_CONNECTION_REFUSED|پروکسی/i.test(status.lastError) && (
                  <button
                    type="button"
                    onClick={() => setSubTab('ANTIBAN')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer hover:bg-rose-700"
                  >
                    <ShieldCheck size={12} /> تنظیم پروکسی در تب دسترسی و شبکه
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-gray-800/70 border border-slate-200 dark:border-gray-700 text-[11px]">
              <span className="font-bold text-gray-600 dark:text-gray-300">
                وضعیت پروکسی سرور:{' '}
                <strong className={status.proxyActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                  {status.proxyActive ? `فعال (${status.activeProxyMasked || 'پیکربندی شده'})` : 'تنظیم نشده (اتصال مستقیم)'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setSubTab('ANTIBAN')}
                className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline cursor-pointer"
              >
                ویرایش پروکسی
              </button>
            </div>

            {status.ready ? (
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
                <div className="text-sm font-black text-emerald-800 dark:text-emerald-300">
                  ✓ نشست خرید متصل و آماده ارسال امن است
                </div>
                <div className="text-xs text-emerald-700 dark:text-emerald-400 space-y-1">
                  <div>شماره متصل: <span className="font-mono font-bold" dir="ltr">{status.clientInfo?.phone || status.registeredPhone || 'نامشخص'}</span></div>
                  {status.clientInfo?.pushname && <div>نام حساب: <span className="font-bold">{status.clientInfo.pushname}</span></div>}
                  {status.proxyActive && <div>پروکسی سرور: <span className="font-bold">فعال</span></div>}
                </div>
              </div>
            ) : status.qrDataUrl ? (
              <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-dashed border-emerald-400">
                <img src={status.qrDataUrl} alt="Purchasing WhatsApp QR" className="w-60 h-60 rounded-xl bg-white p-2 shadow-md" />
                <p className="text-xs text-center text-gray-600 dark:text-gray-300 font-bold leading-relaxed">
                  در واتساپ گوشی خود به بخش <span className="text-emerald-700 dark:text-emerald-400">Linked Devices (دستگاه‌های متصل)</span> بروید و این کد را اسکن کنید.
                </p>
              </div>
            ) : (
              <div className="p-6 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-dashed border-gray-300 dark:border-gray-700 text-center space-y-2">
                <QrCode size={36} className="mx-auto text-gray-400" />
                <div className="text-sm font-bold text-gray-700 dark:text-gray-200">
                  {status.initializing ? 'در حال راه‌اندازی مرورگر ایزوله و دریافت QR...' : 'نشست مستقل خرید هنوز روشن نشده است'}
                </div>
                <p className="text-xs text-gray-500 leading-relaxed">
                  پس از اولین فعال‌سازی و اسکن QR، این نشست در آپدیت‌ها و ری‌استارت‌های بعدی به‌صورت خودکار حفظ و دوباره متصل می‌شود.
                </p>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!status.ready && !status.initializing && (
                <button
                  type="button"
                  onClick={handleInit}
                  disabled={busyAction === 'init'}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'init' ? <Loader2 size={15} className="animate-spin" /> : <QrCode size={15} />}
                  فعال‌سازی و دریافت QR
                </button>
              )}
              <button
                type="button"
                onClick={() => handleRestart(false)}
                disabled={Boolean(busyAction)}
                className="px-3.5 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw size={14} /> راه‌اندازی مجدد
              </button>
              <button
                type="button"
                onClick={() => handleRestart(true)}
                disabled={Boolean(busyAction)}
                className="px-3.5 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw size={14} /> QR جدید (پاکسازی نشست)
              </button>
              {(status.ready || status.initializing) && (
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={Boolean(busyAction)}
                  className="px-3.5 py-2.5 rounded-xl bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <LogOut size={14} /> خروج کامل
                </button>
              )}
            </div>
          </div>

          {/* Safe Test Send Form */}
          <form onSubmit={handleSendTest} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-3">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Send size={17} className="text-blue-600" /> تست ارسال پیام خرید (از مسیر صف ضد بن)
            </h3>
            <p className="text-[11px] text-gray-500 leading-relaxed">
              این تست دقیقاً همان قوانین ضد بن، بررسی عضویت در واتساپ، تاخیر تصادفی و Dry-Run را که ایجنت جمینای از آن عبور می‌کند آزمایش می‌کند.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="شماره فروشنده (مثال: 09121234567)"
                className="px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left"
                dir="ltr"
                required
              />
              <input
                type="text"
                value={testSupplier}
                onChange={(e) => setTestSupplier(e.target.value)}
                placeholder="نام فروشنده (اختیاری)"
                className="px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
              />
            </div>
            <input
              type="text"
              value={testRef}
              onChange={(e) => setTestRef(e.target.value)}
              placeholder="شماره درخواست خرید مرتبط (اختیاری، مثال: PR-1405-102)"
              className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
            />
            <textarea
              value={testMessage}
              onChange={(e) => setTestMessage(e.target.value)}
              rows={3}
              className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
              placeholder="متن پیام..."
              required
            />
            <button
              type="submit"
              disabled={busyAction === 'test-send'}
              className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {busyAction === 'test-send' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {status.dryRunMode ? 'ثبت پیام تست (حالت Dry-Run)' : 'ارسال از طریق صف امن واتساپ خرید'}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: PER-USER MCP & AGENT KEYS */}
      {subTab === 'API' && (
        <div className="space-y-4">
          {/* Direct Gemini Custom App (+ Custom / OAuth 2.0 + PKCE) Connection Card */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border-2 border-emerald-300 dark:border-emerald-800 p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[11px] font-black">
                  <Lock size={12} /> OAuth 2.0 + PKCE • مخصوص اتصال به چت Gemini
                </div>
                <h3 className="font-black text-sm sm:text-base text-gray-900 dark:text-gray-100">
                  اتصال مستقیم به جمینای (Custom App / بخش + Custom)
                </h3>
                <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                  این بخش دقیقاً مطابق راهنمای «ایجاد برنامه سفارشی (+ Custom)» در Gemini طراحی شده است. آدرس سرور به صورت خودکار با <strong dir="ltr" className="font-mono">https://</strong> ارائه می‌شود و تأیید اتصال فقط با نام کاربری و رمز مدیر سیستم انجام می‌گردد.
                </p>
              </div>
            </div>

            {/* HTTPS MCP Server URL */}
            <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1.5">
              <div className="text-[11px] font-black text-emerald-900 dark:text-emerald-300">
                ۱. آدرس HTTPS سرور MCP (برای کادر اول Gemini Custom App):
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 text-xs font-mono font-bold text-emerald-800 dark:text-emerald-200 truncate" dir="ltr">
                  {oauthMcpUrl || mcpConfig?.mcpUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/mcp'}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(oauthMcpUrl || mcpConfig?.mcpUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/mcp', 'gemini-mcp-url', 'آدرس HTTPS سرور MCP کپی شد ✓')}
                  className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedId === 'gemini-mcp-url' ? <Check size={14} /> : <Copy size={14} />} کپی آدرس
                </button>
              </div>
            </div>

            {/* One-time revealed OAuth credentials */}
            {revealedOAuth && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border-2 border-amber-400 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs sm:text-sm font-black text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <AlertTriangle size={16} /> اطلاعات OAuth ساخته شد — Client Secret فقط همین یک‌بار نمایش داده می‌شود!
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevealedOAuth(null)}
                    className="px-2.5 py-1 rounded-lg bg-amber-200/70 dark:bg-amber-900/50 text-[11px] font-bold cursor-pointer"
                  >
                    بستن
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-amber-900 dark:text-amber-200">OAuth Client ID</div>
                    <div className="flex items-center gap-1.5">
                      <input
                        readOnly
                        value={revealedOAuth.clientId}
                        dir="ltr"
                        className="flex-1 px-2.5 py-2 rounded-lg bg-white dark:bg-gray-900 border border-amber-300 font-mono text-[11px] font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopy(revealedOAuth.clientId, 'oauth-cid', 'Client ID کپی شد ✓')}
                        className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black cursor-pointer shrink-0"
                      >
                        {copiedId === 'oauth-cid' ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-amber-900 dark:text-amber-200">OAuth Client Secret</div>
                    <div className="flex items-center gap-1.5">
                      <input
                        readOnly
                        value={revealedOAuth.clientSecret}
                        dir="ltr"
                        className="flex-1 px-2.5 py-2 rounded-lg bg-white dark:bg-gray-900 border border-amber-300 font-mono text-[11px] font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopy(revealedOAuth.clientSecret, 'oauth-csec', 'Client Secret کپی شد ✓')}
                        className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black cursor-pointer shrink-0"
                      >
                        {copiedId === 'oauth-csec' ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                  این دو مقدار را در بخش <strong>Additional settings (تنظیمات تکمیلی)</strong> صفحه + Custom جمینای وارد کنید. در سرور فقط هش SHA-256 آن‌ها ذخیره می‌شود.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Create OAuth client form */}
              <form onSubmit={handleCreateOAuthClient} className="p-4 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-2.5">
                <div className="text-xs font-black text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                  <Plus size={15} className="text-emerald-600" /> ۲. ساخت OAuth Client ID و Client Secret برای Gemini
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">نام اتصال</label>
                  <input
                    type="text"
                    value={newOAuthLabel}
                    onChange={(e) => setNewOAuthLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">سطح دسترسی</label>
                    <select
                      value={newOAuthScope}
                      onChange={(e) => setNewOAuthScope(e.target.value === 'read_only' ? 'read_only' : 'full')}
                      className="w-full px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                    >
                      <option value="full">کامل (ارسال + خواندن)</option>
                      <option value="read_only">فقط خواندنی</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">سهمیه روزانه</label>
                    <input
                      type="number"
                      min={1}
                      max={status.antiBan.maxPerDay}
                      value={newOAuthQuota}
                      onChange={(e) => setNewOAuthQuota(Number(e.target.value))}
                      className="w-full px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">Redirect URI اضافی (اختیاری — دامنه‌های گوگل/جمینای از پیش مجازند)</label>
                  <input
                    type="url"
                    value={newOAuthRedirect}
                    onChange={(e) => setNewOAuthRedirect(e.target.value)}
                    placeholder="https://oauth-redirect.googleusercontent.com/r/..."
                    dir="ltr"
                    className="w-full px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-[11px] font-mono text-left"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction === 'create-oauth'}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'create-oauth' ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
                  ساخت Client ID و Secret
                </button>
              </form>

              {/* Step-by-step instructions matching Gemini UI */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-gray-800/50 border border-slate-200 dark:border-gray-700 space-y-2.5 text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
                <div className="font-black text-gray-900 dark:text-gray-100">۳. مراحل اتصال در صفحه Connectors جمینای:</div>
                <ol className="list-decimal pr-5 space-y-1.5 text-[11.5px]">
                  <li>وارد بخش اتصال‌دهنده‌های Gemini شوید و روی <strong>+ Custom</strong> بزنید.</li>
                  <li>آدرس <strong dir="ltr" className="font-mono">https://dlkam.ir/api/public/purchase-whatsapp/mcp</strong> را وارد کنید.</li>
                  <li>بخش <strong>Additional settings</strong> را باز کنید و <strong>OAuth Client ID</strong> و <strong>Client Secret</strong> ساخته‌شده در همین کارت را جای‌گذاری کنید.</li>
                  <li>روی <strong>Next</strong> بزنید؛ صفحه ورود امن مدیر سیستم باز می‌شود. با نام کاربری و رمز مدیر تأیید کنید تا اتصال برقرار شود.</li>
                </ol>
                <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-[11px] text-blue-800 dark:text-blue-300">
                  آدرس‌های Discovery استاندارد (<span dir="ltr" className="font-mono">/.well-known/oauth-protected-resource</span> و <span dir="ltr" className="font-mono">/.well-known/oauth-authorization-server</span>) به صورت خودکار روی سرور فعال هستند.
                </div>
              </div>
            </div>

            {/* Active OAuth clients list */}
            {oauthClients.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-black text-gray-600 dark:text-gray-300">اتصالات OAuth ثبت‌شده:</div>
                <div className="space-y-1.5">
                  {oauthClients.map((c) => (
                    <div key={c.clientId} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-gray-800 dark:text-gray-100">{c.label}</span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${c.enabled ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'}`}>
                            {c.enabled ? 'فعال' : 'لغو شده'}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                            {c.scope === 'read_only' ? 'فقط خواندنی' : 'کامل'}
                          </span>
                        </div>
                        <div className="text-[10.5px] font-mono text-gray-500 truncate" dir="ltr">
                          ID: {c.clientId} • Secret: ****{c.secretLast4} • {c.usedToday}/{c.dailyQuota}/day
                        </div>
                      </div>
                      {c.enabled && (
                        confirmRevokeOAuthId === c.clientId ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRevokeOAuthClient(c.clientId)}
                              disabled={busyAction === `revoke-oauth-${c.clientId}`}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer"
                            >
                              تأیید لغو
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeOAuthId('')}
                              className="px-2.5 py-1.5 rounded-lg bg-gray-200 dark:bg-gray-700 text-[11px] font-bold cursor-pointer"
                            >
                              انصراف
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeOAuthId(c.clientId)}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 size={12} /> لغو فوری
                          </button>
                        )
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {revealedNewKey && (
            <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border-2 border-amber-400 p-4 space-y-2">
              <div className="text-sm font-black text-amber-900 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle size={16} /> کلید MCP/API جدید ساخته شد — فقط همین یک‌بار نمایش داده می‌شود!
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  readOnly
                  type={showKeyValue ? 'text' : 'password'}
                  value={revealedNewKey}
                  dir="ltr"
                  className="flex-1 px-3 py-2.5 rounded-xl bg-white dark:bg-gray-900 border border-amber-300 font-mono text-xs font-bold"
                />
                <button
                  type="button"
                  onClick={() => setShowKeyValue((p) => !p)}
                  className="px-3 py-2.5 rounded-xl bg-white dark:bg-gray-800 border border-amber-300 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  {showKeyValue ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(revealedNewKey, 'new-key', 'کلید کپی شد ✓')}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedId === 'new-key' ? <Check size={14} /> : <Copy size={14} />} کپی کلید
                </button>
                <button
                  type="button"
                  onClick={() => setRevealedNewKey(null)}
                  className="px-3 py-2.5 rounded-xl bg-gray-200 dark:bg-gray-800 text-xs font-bold cursor-pointer"
                >
                  بستن
                </button>
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                تا وقتی این کادر باز است، کانفیگ MCP پایین به صورت خودکار با کلید شما پر شده است. در سرور فقط هش رمزنگاری‌شده (SHA-256) ذخیره می‌شود.
              </p>
            </div>
          )}

          {/* Primary MCP Connection Center */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                  <ShieldCheck size={18} className="text-indigo-600" />
                  سرور اختصاصی MCP (دقیق‌تر از API برای ایجنت‌ها)
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  هر کاربر مجاز می‌تواند کلید و کانفیگ MCP شخصی خودش را داشته باشد و مستقیم به Gemini CLI، Cursor یا Claude Desktop وصل کند.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestMcp}
                disabled={busyAction === 'mcp-test'}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'mcp-test' ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />}
                تست زنده سرور MCP
              </button>
            </div>

            {mcpTestResult && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 font-bold">
                اتصال MCP موفق بود — نسخه پروتکل: <span dir="ltr" className="font-mono">{mcpTestResult.protocolVersion}</span> | تعداد ابزار فعال: {mcpTestResult.toolCount}
              </div>
            )}

            <div className="space-y-1">
              <div className="text-[11px] font-bold text-gray-500">آدرس سرور MCP (Streamable HTTP):</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-[11px] font-mono truncate" dir="ltr">
                  {mcpConfig?.mcpUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/mcp'}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(mcpConfig?.mcpUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/mcp', 'mcp-url', 'آدرس MCP کپی شد ✓')}
                  className="p-2 rounded-xl bg-gray-200 dark:bg-gray-700 cursor-pointer"
                  title="کپی آدرس MCP"
                >
                  {copiedId === 'mcp-url' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'gemini_cli', label: 'Gemini CLI' },
                { id: 'cursor', label: 'Cursor / HTTP' },
                { id: 'claude_desktop', label: 'Claude Desktop' },
                { id: 'http_generic', label: 'سایر کلاینت‌ها' }
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedMcpClient(c.id as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    selectedMcpClient === c.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {(() => {
              const rawSnippet =
                selectedMcpClient === 'gemini_cli'
                  ? mcpConfig?.geminiCli
                  : selectedMcpClient === 'claude_desktop'
                    ? mcpConfig?.claudeDesktop
                    : mcpConfig?.cursorOrGeneric;
              const serialized = JSON.stringify(rawSnippet || {}, null, 2).replace(
                /YOUR_PERSONAL_DLK_PWA_KEY/g,
                revealedNewKey || 'YOUR_PERSONAL_DLK_PWA_KEY'
              );
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-gray-500">
                      {revealedNewKey ? 'کانفیگ آماده (کلید جدید شما درج شده است)' : 'کانفیگ نمونه (کلید اختصاصی خودتان را جایگزین کنید)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(serialized, 'mcp-snippet', 'کانفیگ MCP کپی شد ✓')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'mcp-snippet' ? <Check size={13} /> : <Copy size={13} />} کپی کانفیگ MCP
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-950 text-cyan-200 text-[10px] font-mono overflow-x-auto leading-relaxed" dir="ltr">
                    {serialized}
                  </pre>
                </div>
              );
            })()}

            {mcpConfig?.tools && mcpConfig.tools.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                {mcpConfig.tools.map((t) => (
                  <div key={t.name} className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200/70 dark:border-gray-700/70 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <code className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-300 truncate" dir="ltr">{t.name}</code>
                      <span className={`shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${t.readOnly ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}`}>
                        {t.readOnly ? 'خواندنی' : 'ارسالی'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Create Personal Scoped MCP/API Key */}
            <form onSubmit={handleCreateApiKey} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <Plus size={17} className="text-indigo-600" /> ساخت کلید شخصی MCP / API
              </h3>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">عنوان کلید</label>
                  <input
                    type="text"
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                    required
                  />
                </div>
                {status.canManageConfig && (
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">متعلق به کاربر</label>
                    <select
                      value={newKeyOwnerId || currentUser.id}
                      onChange={(e) => setNewKeyOwnerId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                    >
                      <option value={currentUser.id}>{currentUser.fullName || currentUser.username} (مدیر سیستم)</option>
                      {status.allowedUsers.map((u) => (
                        <option key={u.id} value={u.id}>{u.fullName} ({u.username})</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">سطح دسترسی کلید</label>
                  <select
                    value={newKeyScope}
                    onChange={(e) => setNewKeyScope(e.target.value === 'read_only' ? 'read_only' : 'full')}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                  >
                    <option value="full">کامل (جستجو، مشاهده و ارسال استعلام با صف ضد بن)</option>
                    <option value="read_only">فقط خواندنی (مشاهده وضعیت، درخواست‌ها، تأمین‌کنندگان و پاسخ‌ها)</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">سهمیه روزانه کلید</label>
                    <input
                      type="number"
                      min={1}
                      max={status.antiBan.maxPerDay}
                      value={newKeyQuota}
                      onChange={(e) => setNewKeyQuota(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">اعتبار (روز)</label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={newKeyDays}
                      onChange={(e) => setNewKeyDays(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>
              <button
                type="submit"
                disabled={busyAction === 'create-key'}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'create-key' ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
                تولید کلید امن MCP / Bearer
              </button>
            </form>

            {/* Per-user own MCP profile preferences */}
            <form onSubmit={handleSaveMyMcpProfile} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <Users size={17} className="text-emerald-600" /> پروفایل MCP اختصاصی من ({currentUser.fullName || currentUser.username})
              </h3>
              <p className="text-[11px] text-gray-500 leading-relaxed">
                هر کاربر مجاز تنظیمات ایجنت و آدرس سرور MCP شخصی خودش را جداگانه نگهداری می‌کند. کلیدها و تنظیمات کاربران از هم ایزوله هستند.
              </p>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">نام ایجنت شما</label>
                  <input
                    type="text"
                    value={myAgentLabel}
                    onChange={(e) => setMyAgentLabel(e.target.value)}
                    placeholder="مثلاً: ایجنت خرید من"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">آدرس MCP اختصاصی خارجی (اختیاری — فقط HTTPS عمومی)</label>
                  <input
                    type="url"
                    value={myExternalMcpUrl}
                    onChange={(e) => setMyExternalMcpUrl(e.target.value)}
                    placeholder="https://agent.example.com/mcp"
                    dir="ltr"
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busyAction === 'save-profile'}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'save-profile' ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                ذخیره تنظیمات MCP من
              </button>
            </form>
          </div>

          {/* Active Keys List (Admin sees all; user sees strictly their own) */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-3">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100">
              {status.canManageConfig ? 'کلیدهای صادرشده (همه کاربران)' : 'کلیدهای شخصی شما'}
            </h3>
            {status.apiKeys.length === 0 ? (
              <div className="text-xs text-gray-500 text-center py-6">هنوز کلید MCP/API ساخته نشده است.</div>
            ) : (
              <div className="space-y-2">
                {status.apiKeys.map((k) => (
                  <div
                    key={k.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border ${
                      k.enabled
                        ? 'border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/40'
                        : 'border-rose-200/60 bg-rose-50/40 dark:bg-rose-950/20 opacity-70'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-black text-gray-800 dark:text-gray-100">{k.label}</span>
                        <code className="px-2 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-[10px] font-mono" dir="ltr">
                          {k.keyPrefix}***{k.last4}
                        </code>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${k.scope === 'read_only' ? 'bg-blue-100 text-blue-700' : 'bg-indigo-100 text-indigo-700'}`}>
                          {k.scope === 'read_only' ? 'فقط خواندنی' : 'دسترسی کامل'}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${k.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                          {k.enabled ? 'فعال' : k.expired ? 'منقضی' : 'لغو شده'}
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-500 flex flex-wrap gap-3">
                        <span>سهمیه امروز: <strong className="font-mono">{k.usedToday}/{k.dailyQuota}</strong></span>
                        <span>سازنده: {k.ownerName || k.ownerUserId}</span>
                        {k.lastUsedAt && <span>آخرین استفاده: {new Date(k.lastUsedAt).toLocaleString('fa-IR')}</span>}
                      </div>
                    </div>
                    {k.enabled && (
                      <button
                        type="button"
                        onClick={() => handleRevokeKey(k.id)}
                        disabled={busyAction === `revoke-${k.id}`}
                        className="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1 self-start sm:self-center cursor-pointer"
                      >
                        <Trash2 size={13} /> لغو فوری
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Collapsible Legacy OpenAPI 3.1 REST Section */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
            <button
              type="button"
              onClick={() => setShowLegacyOpenApi((p) => !p)}
              className="w-full flex items-center justify-between text-xs font-black text-gray-600 dark:text-gray-300 cursor-pointer"
            >
              <span>نسخه جایگزین REST / OpenAPI 3.1 (برای سیستم‌هایی که از MCP پشتیبانی نمی‌کنند)</span>
              <span>{showLegacyOpenApi ? 'بستن ▲' : 'نمایش ▼'}</span>
            </button>
            {showLegacyOpenApi && (
              <div className="space-y-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-2.5 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-[11px] font-mono truncate" dir="ltr">
                    {agentBaseUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/v1'}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy(agentBaseUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/v1', 'base-url')}
                    className="p-2 rounded-xl bg-gray-200 dark:bg-gray-700 cursor-pointer"
                  >
                    {copiedId === 'base-url' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(JSON.stringify(agentSchema || {}, null, 2), 'schema', 'اسکیمای OpenAPI کپی شد ✓')}
                    className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'schema' ? <Check size={14} /> : <Copy size={14} />} کپی OpenAPI
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadOpenApi}
                    className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download size={14} /> دانلود JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(curlExample, 'curl', 'نمونه curl کپی شد ✓')}
                    className="px-3 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === 'curl' ? <Check size={14} /> : <Copy size={14} />} کپی cURL
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[10px] font-mono overflow-x-auto leading-relaxed" dir="ltr">
                  {curlExample}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: ANTI-BAN & ACCESS CONTROL */}
      {subTab === 'ANTIBAN' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <Lock size={15} className="shrink-0" />
            <span>این تنظیمات منحصراً در اختیار مدیر سیستم است و هیچ کاربر دیگری به آن دسترسی ندارد.</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Access Control (Admin + max 3 users) */}
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <Users size={17} className="text-indigo-600" /> کاربران مجاز به ارسال استعلام (مدیر + حداکثر ۳ نفر)
              </h3>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">شماره واتساپ ثبت‌شده مدیر (جهت مرجع و نمایش)</label>
                <input
                  type="text"
                  value={registeredPhone}
                  onChange={(e) => setRegisteredPhone(e.target.value)}
                  disabled={!status.canManageConfig}
                  placeholder="09121234567"
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left disabled:opacity-60"
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-800/60 border border-slate-200 dark:border-gray-700 space-y-1.5">
                <label className="block text-[11px] font-black text-gray-700 dark:text-gray-200">
                  آدرس پروکسی اختصاصی واتساپ خرید (رفع خطای ERR_CONNECTION_RESET)
                </label>
                <input
                  type="text"
                  value={proxyUrl}
                  onChange={(e) => setProxyUrl(e.target.value)}
                  disabled={!status.canManageConfig}
                  placeholder="http://127.0.0.1:7890 یا socks5://127.0.0.1:10808"
                  dir="ltr"
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono text-left disabled:opacity-60"
                />
                <div className="text-[10px] text-gray-500 leading-relaxed">
                  اگر خالی باشد، به ترتیب از پروکسی تنظیم‌شده برای واتساپ حواله‌ها یا متغیرهای محیطی سرور (WHATSAPP_PROXY / PROXY_URL / HTTP_PROXY / ALL_PROXY) استفاده می‌شود.
                  {status.activeProxyMasked && (
                    <span className="block mt-1 text-emerald-700 dark:text-emerald-400 font-bold" dir="ltr">
                      Active: {status.activeProxyMasked} ({status.activeProxySource || 'env'})
                    </span>
                  )}
                </div>
              </div>

              {status.canManageConfig ? (
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {status.availableUsers.map((u) => {
                    const checked = selectedAllowedIds.includes(u.id);
                    return (
                      <label
                        key={u.id}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition ${
                          checked
                            ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 text-indigo-900 dark:text-indigo-200'
                            : 'bg-gray-50 dark:bg-gray-800/40 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                        }`}
                      >
                        <span className="flex items-center gap-2 font-bold">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleAllowedUser(u.id)}
                            className="accent-indigo-600 w-4 h-4"
                          />
                          {u.fullName} ({u.username})
                        </span>
                        <span className="text-[10px] font-mono text-gray-500">{u.role}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {status.allowedUsers.map((u) => (
                    <div key={u.id} className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800 text-xs font-bold">
                      {u.fullName} ({u.username})
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-gray-500">
                با حذف هر کاربر از این لیست، دسترسی او به این تب و تمام کلیدهای API ساخته‌شده توسط او بلافاصله قطع می‌شود.
              </p>
            </div>

            {/* Supplier Allowlist & Dry-Run */}
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <ShieldCheck size={17} className="text-emerald-600" /> لیست فروشندگان مجاز و حالت تست
              </h3>

              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 cursor-pointer">
                <div>
                  <div className="text-xs font-black text-amber-900 dark:text-amber-200">حالت تست امن (Dry-Run Mode)</div>
                  <div className="text-[10px] text-amber-700 dark:text-amber-300">درخواست‌های جمینای را بررسی و لاگ می‌کند بدون ارسال واقعی در واتساپ</div>
                </div>
                <input
                  type="checkbox"
                  checked={dryRunMode}
                  onChange={(e) => setDryRunMode(e.target.checked)}
                  disabled={!status.canManageConfig}
                  className="accent-amber-600 w-5 h-5"
                />
              </label>

              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">سیاست لیست مجاز فروشندگان (Allowlist)</label>
                <select
                  value={allowlistMode}
                  onChange={(e) => setAllowlistMode(e.target.value as any)}
                  disabled={!status.canManageConfig}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs disabled:opacity-60"
                >
                  <option value="off">خاموش (ارسال به هر شماره موبایل معتبر)</option>
                  <option value="warn">هشدار (ارسال انجام می‌شود ولی هشدار لاگ می‌شود)</option>
                  <option value="strict">سخت‌گیرانه (فقط شماره‌های لیست زیر مجازند — حداکثر امنیت)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">شماره فروشندگان تأییدشده (هر شماره در یک خط)</label>
                <textarea
                  value={approvedPhonesText}
                  onChange={(e) => setApprovedPhonesText(e.target.value)}
                  disabled={!status.canManageConfig}
                  rows={4}
                  dir="ltr"
                  placeholder={'09121234567\n09127654321'}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left disabled:opacity-60"
                />
              </div>
            </div>
          </div>

          {/* Rate limits */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 space-y-4">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100">تنظیمات سپر ضد بن (شبیه‌سازی رفتار انسانی)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { key: 'minDelaySec', label: 'حداقل فاصله (ثانیه)', min: 8, max: 120 },
                { key: 'jitterSec', label: 'رندوم اضافه (ثانیه)', min: 0, max: 60 },
                { key: 'maxPerMinute', label: 'سقف در دقیقه', min: 1, max: 6 },
                { key: 'maxPerHour', label: 'سقف در ساعت', min: 1, max: 40 },
                { key: 'maxPerDay', label: 'سقف در روز', min: 1, max: 150 },
                { key: 'recipientCooldownSec', label: 'فاصله برای یک نفر (ث)', min: 30, max: 3600 },
                { key: 'duplicateWindowMin', label: 'بلاک پیام تکراری (د)', min: 5, max: 1440 },
                { key: 'businessStartHour', label: 'شروع ساعت کاری (تهران)', min: 0, max: 23 },
                { key: 'businessEndHour', label: 'پایان ساعت کاری (تهران)', min: 1, max: 24 }
              ].map((f) => (
                <div key={f.key}>
                  <label className="block text-[10px] font-bold text-gray-500 mb-1">{f.label}</label>
                  <input
                    type="number"
                    min={f.min}
                    max={f.max}
                    disabled={!status.canManageConfig}
                    value={(antiBanDraft as any)[f.key]}
                    onChange={(e) => setAntiBanDraft((prev) => ({ ...prev, [f.key]: Number(e.target.value) }))}
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono disabled:opacity-60"
                  />
                </div>
              ))}
              <label className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-gray-200 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={antiBanDraft.businessHoursEnabled}
                  disabled={!status.canManageConfig}
                  onChange={(e) => setAntiBanDraft((prev) => ({ ...prev, businessHoursEnabled: e.target.checked }))}
                  className="accent-emerald-600 w-4 h-4"
                />
                محدودیت ساعت کاری
              </label>
            </div>

            {status.canManageConfig && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveConfig}
                  disabled={busyAction === 'config'}
                  className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'config' ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                  ذخیره تنظیمات دسترسی و ضد بن
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: REPLIES & AUDIT LOGS */}
      {subTab === 'LOGS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Incoming Supplier Replies */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <MessageSquare size={16} className="text-emerald-600" /> پاسخ‌های دریافتی فروشندگان
              </h3>
              <input
                type="text"
                value={replyFilter}
                onChange={(e) => setReplyFilter(e.target.value)}
                placeholder="جستجو شماره/متن..."
                className="px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs w-40"
              />
            </div>
            {filteredReplies.length === 0 ? (
              <div className="text-xs text-gray-500 text-center py-8">هنوز پاسخی از فروشندگان دریافت نشده است.</div>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {filteredReplies.map((r) => (
                  <div key={r.id} className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-black text-emerald-700 dark:text-emerald-400">
                        {r.senderName || 'فروشنده'} <span className="font-mono text-gray-500" dir="ltr">({r.phone})</span>
                      </span>
                      <span className="text-gray-400 font-mono">{r.timeStr}</span>
                    </div>
                    <p className="text-xs text-gray-700 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">{r.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Audit Log */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Activity size={16} className="text-indigo-600" /> گزارش ممیزی ارسال و امنیت
            </h3>
            {logs.length === 0 ? (
              <div className="text-xs text-gray-500 text-center py-8">لاگی ثبت نشده است.</div>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {logs.map((l) => {
                  const badge = STATUS_BADGE_MAP[l.status] || { label: l.status, cls: 'bg-gray-100 text-gray-700' };
                  return (
                    <div key={l.id} className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`px-2 py-0.5 rounded-full font-black ${badge.cls}`}>{badge.label}</span>
                          {l.phone && <span className="font-mono text-gray-600 dark:text-gray-300" dir="ltr">{l.phone}</span>}
                          {l.requestRef && <span className="font-mono text-indigo-600">{l.requestRef}</span>}
                        </div>
                        <span className="text-gray-400 font-mono">{l.timeStr}</span>
                      </div>
                      {l.message && <p className="text-xs text-gray-700 dark:text-gray-200 whitespace-pre-wrap">{l.message}</p>}
                      <div className="text-[10px] text-gray-400">
                        منبع: {l.agentLabel || l.source || 'سیستم'}
                        {l.supplierName ? ` • فروشنده: ${l.supplierName}` : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default PurchaseWhatsAppPanel;
