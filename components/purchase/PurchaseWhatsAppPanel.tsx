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
  EyeOff,
  Sliders,
  Sparkles,
  Bot,
  Plug,
  Smartphone,
  MessageCircle
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiCall } from '../../services/apiService';
import { copyTextToClipboard } from '../../utils/clipboard';
import { User } from '../../types';
import { BaleWebPanel } from './BaleWebPanel';

type LineId = 'line_1' | 'line_2' | 'line_3';

interface AntiBanSettings {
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
}

interface LineQuotaSnapshot {
  usedMin: number;
  maxPerMinute: number;
  usedHour: number;
  maxPerHour: number;
  usedDay: number;
  maxPerDay: number;
  remainingDay: number;
}

interface LineStatusSnapshot {
  id: LineId;
  label: string;
  assignedUserId: string;
  assignedUserName: string;
  assignedUsername: string;
  registeredPhone: string;
  paused: boolean;
  effectivePaused: boolean;
  allowAutoInquiry?: boolean;
  autoSyncRepliesToErp?: boolean;
  usageMode?: 'auto_and_agent' | 'agent_only';
  useCustomAntiBan: boolean;
  antiBan: AntiBanSettings;
  effectiveAntiBan: AntiBanSettings;
  ready: boolean;
  initializing: boolean;
  autoRecovering?: boolean;
  recoveryAttempts?: number;
  hasSavedSession?: boolean;
  qrDataUrl: string | null;
  hasQr: boolean;
  clientInfo: { wid: string | null; phone: string; pushname: string; platform: string } | null;
  lastError: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  chromeDetected: boolean;
  proxyActive: boolean;
  proxyConfigured: boolean;
  proxyUrl: string;
  activeProxyMasked: string;
  activeProxySource: string | null;
  queueDepth: number;
  maxQueueDepth: number;
  workerActive: boolean;
  quota: LineQuotaSnapshot;
  canManage: boolean;
  canAdjustLimits: boolean;
}

interface ApiKeyMeta {
  id: string;
  label: string;
  keyPrefix: string;
  last4: string;
  ownerUserId: string;
  ownerName: string;
  lineId?: string;
  lineLabel?: string;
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
  geminiGemUrl?: string;
  updatedAt: string | null;
}

interface McpConfigResponse {
  mcpUrl: string;
  restBaseUrl?: string;
  protocolVersion: string;
  geminiGemInstructions?: string;
  tools: Array<{ name: string; category?: 'purchase_request' | 'whatsapp'; description: string; readOnly: boolean }>;
  geminiCli: any;
  cursorOrGeneric: any;
  claudeDesktop: any;
  restApiCurl?: string;
  n8nHttpConfig?: any;
  profile?: UserAgentProfile;
}

interface OAuthClientMeta {
  clientId: string;
  secretLast4: string;
  label: string;
  ownerUserId: string;
  ownerName: string;
  lineId?: string;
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
  activeLineId: LineId;
  lines: LineStatusSnapshot[];
  validLineIds?: LineId[];
  allowAssignedUsersAdjustLimits: boolean;
  canManageActiveLine: boolean;
  canAdjustActiveLineLimits: boolean;
  maxQueueDepth?: number;
  maxAutoInquirySuppliers?: number;
  maxApiKeyDailyQuota?: number;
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
  activeLinePaused?: boolean;
  dryRunMode: boolean;
  registeredPhone: string;
  allowlistMode: 'off' | 'warn' | 'strict';
  approvedSupplierPhones: string[];
  antiBan: AntiBanSettings;
  activeLineAntiBan?: AntiBanSettings;
  autoInquiry?: {
    enabledOnCreate: boolean;
    autoSendWhatsApp: boolean;
    maxSuppliers: number;
    crawlWebsites: boolean;
    excludeAggregators: boolean;
    lineSelectionMode?: 'single' | 'selected' | 'all';
    enabledLineIds?: LineId[];
    preferredLineId?: string;
  };
  nationalInternetGuard?: {
    nationalInternetMode: boolean;
    circuitOpen: boolean;
    retryAfterSec: number;
    consecutiveFailures: number;
    lastFailureAt: string | null;
    lastFailureReason: string | null;
    lastSuccessAt: string | null;
    activeJobs: number;
  } | null;
  quota: LineQuotaSnapshot;
  allowedUserIds: string[];
  allowedUsers: Array<{ id: string; username: string; fullName: string; role: string }>;
  maxAllowedNonAdminUsers: number;
  apiKeys: ApiKeyMeta[];
  canManageConfig: boolean;
  healthWarnings: string[];
  availableUsers: Array<{ id: string; username: string; fullName: string; role: string; isAdmin?: boolean }>;
}

interface AuditLogEntry {
  id: string;
  timestamp: string;
  timeStr: string;
  lineId?: string;
  lineLabel?: string;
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
  lineId?: string;
  lineLabel?: string;
  timeStr: string;
  phone: string;
  senderName: string;
  message: string;
  hasMedia: boolean;
}

const DEFAULT_ANTIBAN: AntiBanSettings = {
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
};

const LIMIT_PRESETS: Array<{
  id: string;
  title: string;
  subtitle: string;
  tone: string;
  values: Partial<AntiBanSettings>;
}> = [
  {
    id: 'safe',
    title: 'ایمن ضد بن',
    subtitle: '۶۰ پیام/روز • تاخیر ۱۵ث',
    tone: 'border-emerald-300 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200',
    values: { minDelaySec: 15, jitterSec: 15, maxPerMinute: 3, maxPerHour: 20, maxPerDay: 60, recipientCooldownSec: 120, duplicateWindowMin: 30 }
  },
  {
    id: 'balanced',
    title: 'متعادل',
    subtitle: '۲۰۰ پیام/روز • تاخیر ۱۰ث',
    tone: 'border-blue-300 bg-blue-50/70 text-blue-900 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-200',
    values: { minDelaySec: 10, jitterSec: 10, maxPerMinute: 6, maxPerHour: 60, maxPerDay: 200, recipientCooldownSec: 60, duplicateWindowMin: 15 }
  },
  {
    id: 'high',
    title: 'پرتعداد',
    subtitle: '۶۰۰ پیام/روز • تاخیر ۶ث',
    tone: 'border-amber-300 bg-amber-50/70 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200',
    values: { minDelaySec: 6, jitterSec: 6, maxPerMinute: 15, maxPerHour: 180, maxPerDay: 600, recipientCooldownSec: 15, duplicateWindowMin: 5 }
  },
  {
    id: 'max',
    title: 'حداکثری',
    subtitle: '۲۰۰۰ پیام/روز • تاخیر ۳ث',
    tone: 'border-rose-300 bg-rose-50/70 text-rose-900 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200',
    values: { minDelaySec: 3, jitterSec: 3, maxPerMinute: 30, maxPerHour: 350, maxPerDay: 2000, recipientCooldownSec: 0, duplicateWindowMin: 0 }
  }
];

const ANTIBAN_FIELDS: Array<{ key: keyof AntiBanSettings; label: string; min: number; max: number }> = [
  { key: 'minDelaySec', label: 'حداقل فاصله (ثانیه)', min: 3, max: 300 },
  { key: 'jitterSec', label: 'رندوم اضافه (ثانیه)', min: 0, max: 180 },
  { key: 'maxPerMinute', label: 'سقف در دقیقه', min: 1, max: 60 },
  { key: 'maxPerHour', label: 'سقف در ساعت', min: 1, max: 500 },
  { key: 'maxPerDay', label: 'سقف در روز', min: 1, max: 5000 },
  { key: 'recipientCooldownSec', label: 'فاصله یک نفر (۰=آزاد)', min: 0, max: 86400 },
  { key: 'duplicateWindowMin', label: 'بلاک تکراری دق (۰=آزاد)', min: 0, max: 1440 },
  { key: 'businessStartHour', label: 'شروع ساعت کاری', min: 0, max: 23 },
  { key: 'businessEndHour', label: 'پایان ساعت کاری', min: 1, max: 24 }
];

const LINE_LABELS_FALLBACK: Record<string, string> = {
  line_1: 'خط ۱ خرید',
  line_2: 'خط ۲ خرید',
  line_3: 'خط ۳ خرید'
};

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
  config_updated: { label: 'تغییر تنظیمات کلی', cls: 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200' },
  line_config_updated: { label: 'تغییر تنظیمات خط', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300' }
};

export const PurchaseWhatsAppPanel: React.FC<{ currentUser: User }> = ({ currentUser }) => {
  const [status, setStatus] = useState<PurchaseWaStatus | null>(null);
  const [activeLineId, setActiveLineId] = useState<LineId>('line_1');
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [replies, setReplies] = useState<ReplyEntry[]>([]);
  const [logsScopeAll, setLogsScopeAll] = useState(false);
  const [agentBaseUrl, setAgentBaseUrl] = useState('');
  const [agentSchema, setAgentSchema] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [accessDeniedMsg, setAccessDeniedMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string>('');
  const [subTab, setSubTab] = useState<'CONNECTION' | 'BALE_WEB' | 'API' | 'ANTIBAN' | 'LOGS'>('CONNECTION');

  // Inline confirmation states (no window.confirm — safe for Android WebView & iframes)
  const [confirmLogoutLine, setConfirmLogoutLine] = useState(false);
  const [confirmRevokeKeyId, setConfirmRevokeKeyId] = useState('');
  const [confirmRevokeOAuthId, setConfirmRevokeOAuthId] = useState('');

  // Active line draft (editable by Admin on any line, or assigned user on their own line)
  const [lineLabelDraft, setLineLabelDraft] = useState('');
  const [linePhoneDraft, setLinePhoneDraft] = useState('');
  const [lineProxyDraft, setLineProxyDraft] = useState('');
  const [lineAssignedUserDraft, setLineAssignedUserDraft] = useState('');
  const [lineAllowAutoInquiryDraft, setLineAllowAutoInquiryDraft] = useState(true);
  const [lineAutoSyncRepliesDraft, setLineAutoSyncRepliesDraft] = useState(true);
  const [lineUseCustomAntiBan, setLineUseCustomAntiBan] = useState(false);
  const [lineAntiBanDraft, setLineAntiBanDraft] = useState<AntiBanSettings>(DEFAULT_ANTIBAN);

  // Admin global config draft
  const [proxyUrl, setProxyUrl] = useState('');
  const [selectedAllowedIds, setSelectedAllowedIds] = useState<string[]>([]);
  const [allowAssignedUsersAdjustLimits, setAllowAssignedUsersAdjustLimits] = useState(true);
  const [allowlistMode, setAllowlistMode] = useState<'off' | 'warn' | 'strict'>('off');
  const [approvedPhonesText, setApprovedPhonesText] = useState('');
  const [dryRunMode, setDryRunMode] = useState(false);
  const [antiBanDraft, setAntiBanDraft] = useState<AntiBanSettings>(DEFAULT_ANTIBAN);
  const [autoInquiryDraft, setAutoInquiryDraft] = useState<{
    enabledOnCreate: boolean;
    autoSendWhatsApp: boolean;
    maxSuppliers: number;
    crawlWebsites: boolean;
    excludeAggregators: boolean;
    lineSelectionMode: 'single' | 'selected' | 'all';
    enabledLineIds: LineId[];
    preferredLineId: string;
  }>({
    enabledOnCreate: true,
    autoSendWhatsApp: true,
    maxSuppliers: 4,
    crawlWebsites: true,
    excludeAggregators: true,
    lineSelectionMode: 'single',
    enabledLineIds: ['line_1'],
    preferredLineId: 'line_1'
  });
  const [lineAssignmentDraft, setLineAssignmentDraft] = useState<Record<LineId, { label: string; assignedUserId: string; registeredPhone: string }>>({
    line_1: { label: 'خط ۱ خرید', assignedUserId: '', registeredPhone: '' },
    line_2: { label: 'خط ۲ خرید', assignedUserId: '', registeredPhone: '' },
    line_3: { label: 'خط ۳ خرید', assignedUserId: '', registeredPhone: '' }
  });

  // New API/MCP key form
  const [newKeyLabel, setNewKeyLabel] = useState('ایجنت خرید - MCP');
  const [newKeyOwnerId, setNewKeyOwnerId] = useState('');
  const [newKeyLineId, setNewKeyLineId] = useState<string>('line_1');
  const [newKeyScope, setNewKeyScope] = useState<'full' | 'read_only'>('full');
  const [newKeyQuota, setNewKeyQuota] = useState(100);
  const [newKeyDays, setNewKeyDays] = useState(90);
  const [revealedNewKey, setRevealedNewKey] = useState<string | null>(null);
  const [showKeyValue, setShowKeyValue] = useState(true);
  const [copiedId, setCopiedId] = useState('');

  // Per-user MCP config & profile state
  const [mcpConfig, setMcpConfig] = useState<McpConfigResponse | null>(null);
  const [selectedMcpClient, setSelectedMcpClient] = useState<'gemini_cli' | 'cursor' | 'claude_desktop' | 'http_generic' | 'rest_n8n'>('gemini_cli');
  const [myAgentLabel, setMyAgentLabel] = useState('');
  const [myExternalMcpUrl, setMyExternalMcpUrl] = useState('');
  const [myGeminiGemUrl, setMyGeminiGemUrl] = useState('');
  const [mcpTestResult, setMcpTestResult] = useState<{ protocolVersion: string; toolCount: number; tools: Array<{ name: string; readOnly: boolean }> } | null>(null);
  const [showLegacyOpenApi, setShowLegacyOpenApi] = useState(false);

  // OAuth 2.0 + PKCE clients for Gemini Custom App (+ Custom)
  const [oauthClients, setOauthClients] = useState<OAuthClientMeta[]>([]);
  const [oauthMcpUrl, setOauthMcpUrl] = useState('https://dlkam.ir/api/public/purchase-whatsapp/mcp');
  const [newOAuthLabel, setNewOAuthLabel] = useState('Gemini Custom App - واتساپ خرید');
  const [newOAuthLineId, setNewOAuthLineId] = useState<string>('line_1');
  const [newOAuthScope, setNewOAuthScope] = useState<'full' | 'read_only'>('full');
  const [newOAuthQuota, setNewOAuthQuota] = useState(100);
  const [newOAuthRedirect, setNewOAuthRedirect] = useState('');
  const [revealedOAuth, setRevealedOAuth] = useState<{ clientId: string; clientSecret: string; label: string; lineId?: string } | null>(null);

  // Test send form
  const [testPhone, setTestPhone] = useState('');
  const [testSupplier, setTestSupplier] = useState('');
  const [testRef, setTestRef] = useState('');
  const [testMessage, setTestMessage] = useState('سلام وقت بخیر، جهت استعلام قیمت و موجودی کالای درخواستی پیام داده شد.');
  const [replyFilter, setReplyFilter] = useState('');

  const syncLineDraftFromSnapshot = useCallback((line: LineStatusSnapshot | undefined) => {
    if (!line) return;
    setLineLabelDraft(line.label || LINE_LABELS_FALLBACK[line.id] || line.id);
    setLinePhoneDraft(line.registeredPhone || '');
    setLineProxyDraft(line.proxyUrl || '');
    setLineAssignedUserDraft(line.assignedUserId || '');
    setLineAllowAutoInquiryDraft(line.allowAutoInquiry !== undefined ? Boolean(line.allowAutoInquiry) : line.id === 'line_1');
    setLineAutoSyncRepliesDraft(line.autoSyncRepliesToErp !== undefined ? Boolean(line.autoSyncRepliesToErp) : line.id === 'line_1');
    setLineUseCustomAntiBan(Boolean(line.useCustomAntiBan));
    setLineAntiBanDraft({ ...DEFAULT_ANTIBAN, ...(line.effectiveAntiBan || line.antiBan || {}) });
  }, []);

  const syncDraftFromStatus = useCallback((st: PurchaseWaStatus) => {
    setProxyUrl(st.proxyUrl || '');
    setSelectedAllowedIds(st.allowedUserIds || []);
    setAllowAssignedUsersAdjustLimits(st.allowAssignedUsersAdjustLimits !== false);
    setAllowlistMode(st.allowlistMode || 'off');
    setApprovedPhonesText((st.approvedSupplierPhones || []).join('\n'));
    setDryRunMode(Boolean(st.dryRunMode));
    if (st.antiBan) setAntiBanDraft({ ...DEFAULT_ANTIBAN, ...st.antiBan });
    if (st.autoInquiry) {
      const mode = st.autoInquiry.lineSelectionMode === 'all' || st.autoInquiry.lineSelectionMode === 'selected'
        ? st.autoInquiry.lineSelectionMode
        : 'single';
      const enabledFromServer = Array.isArray(st.autoInquiry.enabledLineIds)
        ? st.autoInquiry.enabledLineIds
        : (st.lines || []).filter((l) => l.allowAutoInquiry).map((l) => l.id);
      const pref = st.autoInquiry.preferredLineId || enabledFromServer[0] || 'line_1';
      setAutoInquiryDraft({
        enabledOnCreate: st.autoInquiry.enabledOnCreate !== false,
        autoSendWhatsApp: st.autoInquiry.autoSendWhatsApp !== false,
        maxSuppliers: st.autoInquiry.maxSuppliers || 4,
        crawlWebsites: st.autoInquiry.crawlWebsites !== false,
        excludeAggregators: st.autoInquiry.excludeAggregators !== false,
        lineSelectionMode: mode,
        enabledLineIds: enabledFromServer.length > 0 || mode === 'selected' ? enabledFromServer : [pref as LineId],
        preferredLineId: pref
      });
    }
    if (Array.isArray(st.lines) && st.lines.length > 0) {
      setLineAssignmentDraft((prev) => {
        const next = { ...prev };
        st.lines.forEach((l) => {
          next[l.id] = {
            label: l.label || LINE_LABELS_FALLBACK[l.id],
            assignedUserId: l.assignedUserId || '',
            registeredPhone: l.registeredPhone || ''
          };
        });
        return next;
      });
      const act = st.lines.find((l) => l.id === st.activeLineId) || st.lines[0];
      syncLineDraftFromSnapshot(act);
    }
  }, [syncLineDraftFromSnapshot]);

  const loadAll = useCallback(async (silent = false, targetLine?: LineId, allLinesLogs?: boolean) => {
    const lid = targetLine || activeLineId;
    const useAllLogs = typeof allLinesLogs === 'boolean' ? allLinesLogs : logsScopeAll;
    if (!silent) setLoading(true);
    try {
      const logLineQuery = useAllLogs ? '' : `&lineId=${encodeURIComponent(lid)}`;
      const [stRes, logsRes, repliesRes] = await Promise.all([
        apiCall<PurchaseWaStatus & { success?: boolean }>(`/purchase-whatsapp/status?lineId=${encodeURIComponent(lid)}`),
        apiCall<{ logs?: AuditLogEntry[] }>(`/purchase-whatsapp/logs?limit=60${logLineQuery}`),
        apiCall<{ replies?: ReplyEntry[] }>(`/purchase-whatsapp/replies?limit=50${logLineQuery}`)
      ]);
      setAccessDeniedMsg(null);
      if (stRes) {
        setStatus(stRes);
        if (stRes.activeLineId && stRes.activeLineId !== lid) {
          setActiveLineId(stRes.activeLineId);
        }
        if (!silent) {
          syncDraftFromStatus(stRes);
          setNewKeyLineId(stRes.activeLineId || 'line_1');
          setNewOAuthLineId(stRes.activeLineId || 'line_1');
        }
      }
      setLogs(Array.isArray(logsRes?.logs) ? logsRes.logs : []);
      setReplies(Array.isArray(repliesRes?.replies) ? repliesRes.replies : []);
    } catch (err: any) {
      const msg = err?.message || 'خطا در دریافت وضعیت واتساپ خرید';
      if (!silent) {
        if (/مجاز|دسترسی|403/.test(msg)) {
          setAccessDeniedMsg(msg);
        } else {
          toast.error(msg);
        }
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [activeLineId, logsScopeAll, syncDraftFromStatus]);

  const loadSchema = useCallback(async (targetLine?: LineId) => {
    const lid = targetLine || activeLineId;
    try {
      const [schemaRes, mcpRes, oauthRes] = await Promise.all([
        apiCall<{ baseUrl?: string; schema?: any }>('/purchase-whatsapp/agent-schema'),
        apiCall<McpConfigResponse & { success?: boolean }>(`/purchase-whatsapp/mcp-config?lineId=${encodeURIComponent(lid)}`),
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
          setMyGeminiGemUrl(mcpRes.profile.geminiGemUrl || '');
        }
      }
      if (oauthRes?.mcpUrl) setOauthMcpUrl(oauthRes.mcpUrl);
      if (Array.isArray(oauthRes?.clients)) setOauthClients(oauthRes.clients);
    } catch {}
  }, [activeLineId]);

  useEffect(() => {
    loadAll(false);
    loadSchema();
  }, [currentUser?.id]);

  // Poll smoothly while any visible line is connecting/awaiting QR or sending
  useEffect(() => {
    if (!status) return;
    const anyLineBusy = (status.lines || []).some((l) => l.initializing || l.hasQr || l.queueDepth > 0 || !l.ready);
    if (!anyLineBusy) return;
    const timer = setInterval(() => {
      loadAll(true);
    }, 3500);
    return () => clearInterval(timer);
  }, [status, loadAll]);

  const handleSelectLine = async (lid: LineId) => {
    setActiveLineId(lid);
    setConfirmLogoutLine(false);
    setNewKeyLineId(lid);
    setNewOAuthLineId(lid);
    const localLine = status?.lines?.find((l) => l.id === lid);
    if (localLine) syncLineDraftFromSnapshot(localLine);
    await Promise.all([loadAll(false, lid), loadSchema(lid)]);
  };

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
      const res = await apiCall<{ status?: PurchaseWaStatus }>('/purchase-whatsapp/init', 'POST', { lineId: activeLineId });
      if (res?.status) setStatus(res.status);
      toast.success('در حال راه‌اندازی نشست واتساپ این خط و دریافت QR...');
      await loadAll(true, activeLineId);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در فعال‌سازی نشست');
    } finally {
      setBusyAction('');
    }
  };

  const handleRestart = async (clean = false) => {
    setBusyAction(clean ? 'restart-clean' : 'restart');
    try {
      const res = await apiCall<{ status?: PurchaseWaStatus }>('/purchase-whatsapp/restart', 'POST', { lineId: activeLineId, clean });
      if (res?.status) setStatus(res.status);
      toast.success(clean ? 'نشست این خط پاکسازی و مجدداً راه‌اندازی شد' : 'در حال راه‌اندازی مجدد نشست این خط...');
      await loadAll(true, activeLineId);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در راه‌اندازی مجدد');
    } finally {
      setBusyAction('');
    }
  };

  const handleLogout = async () => {
    setBusyAction('logout');
    try {
      const res = await apiCall<{ status?: PurchaseWaStatus }>('/purchase-whatsapp/logout', 'POST', { lineId: activeLineId });
      if (res?.status) setStatus(res.status);
      setConfirmLogoutLine(false);
      toast.success('خروج از نشست واتساپ این خط انجام شد (سایر خط‌ها تغییری نکردند)');
      await loadAll(true, activeLineId);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در خروج از نشست');
    } finally {
      setBusyAction('');
    }
  };

  const handleToggleLinePause = async () => {
    if (!status) return;
    const activeLine = status.lines?.find((l) => l.id === activeLineId);
    const nextPaused = !Boolean(activeLine?.paused);
    setBusyAction('pause-line');
    try {
      await apiCall('/purchase-whatsapp/toggle-pause', 'POST', { paused: nextPaused, lineId: activeLineId });
      toast.success(nextPaused ? 'صف ارسال این خط متوقف شد' : 'صف ارسال این خط فعال شد');
      await loadAll(true, activeLineId);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در تغییر وضعیت صف خط');
    } finally {
      setBusyAction('');
    }
  };

  const handleToggleGlobalPause = async () => {
    if (!status?.canManageConfig) return;
    const nextPaused = !status.paused;
    setBusyAction('pause-global');
    try {
      await apiCall('/purchase-whatsapp/toggle-pause', 'POST', { paused: nextPaused });
      toast.success(nextPaused ? 'توقف اضطراری برای همه ۳ خط فعال شد (Global Kill Switch)' : 'ارسال در کل سیستم مجدداً فعال شد');
      await loadAll(true, activeLineId);
    } catch (e: any) {
      toast.error(e?.message || 'خطا در تغییر وضعیت سراسری');
    } finally {
      setBusyAction('');
    }
  };

  const handleSaveLineConfig = async () => {
    if (!status) return;
    setBusyAction('line-config');
    try {
      const payload: any = {
        lineId: activeLineId,
        label: lineLabelDraft,
        registeredPhone: linePhoneDraft
      };
      if (status.canManageConfig) {
        payload.assignedUserId = lineAssignedUserDraft;
        payload.proxyUrl = lineProxyDraft.trim();
        payload.allowAutoInquiry = lineAllowAutoInquiryDraft;
        payload.autoSyncRepliesToErp = lineAutoSyncRepliesDraft;
      }
      if (status.canAdjustActiveLineLimits) {
        payload.useCustomAntiBan = lineUseCustomAntiBan;
        if (lineUseCustomAntiBan) {
          payload.antiBan = lineAntiBanDraft;
        }
      }
      const res = await apiCall<{ status?: PurchaseWaStatus }>('/purchase-whatsapp/line-config', 'POST', payload);
      if (res?.status) {
        setStatus(res.status);
        syncDraftFromStatus(res.status);
      }
      toast.success('تنظیمات و سقف ارسال این خط با موفقیت ذخیره شد ✓');
    } catch (e: any) {
      toast.error(e?.message || 'خطا در ذخیره تنظیمات خط');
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
        proxyUrl: proxyUrl.trim(),
        allowedUserIds: selectedAllowedIds,
        allowAssignedUsersAdjustLimits,
        allowlistMode,
        approvedSupplierPhones: approvedList,
        dryRunMode,
        antiBan: antiBanDraft,
        autoInquiry: autoInquiryDraft,
        lines: lineAssignmentDraft
      });
      if (res?.status) {
        setStatus(res.status);
        syncDraftFromStatus(res.status);
      }
      toast.success('تنظیمات سراسری، تخصیص ۳ خط و سقف‌های ارسال ذخیره شد ✓');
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
        toast.error(`حداکثر ${maxAllowed} کاربر غیرمدیر قابل انتخاب است.`);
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
        lineId: newKeyLineId || activeLineId,
        scope: newKeyScope,
        dailyQuota: Number(newKeyQuota) || 100,
        expiresInDays: Number(newKeyDays) || 90
      });
      if (res?.apiKey) {
        setRevealedNewKey(res.apiKey);
        setShowKeyValue(true);
        toast.success('کلید MCP/API ساخته شد — همین الان آن را کپی کنید');
        await loadAll(true, activeLineId);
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
      const safeClient = selectedMcpClient === 'rest_n8n' ? 'http_generic' : selectedMcpClient;
      const res = await apiCall<{ profile?: UserAgentProfile }>('/purchase-whatsapp/user-profile', 'POST', {
        preferredClient: safeClient,
        agentLabel: myAgentLabel,
        externalMcpUrl: myExternalMcpUrl,
        geminiGemUrl: myGeminiGemUrl
      });
      if (res?.profile) {
        setMyAgentLabel(res.profile.agentLabel || '');
        setMyExternalMcpUrl(res.profile.externalMcpUrl || '');
        setMyGeminiGemUrl(res.profile.geminiGemUrl || '');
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
      const res = await apiCall<{ protocolVersion: string; toolCount: number; tools: Array<{ name: string; readOnly: boolean }> }>('/purchase-whatsapp/mcp-test', 'POST', { lineId: activeLineId });
      setMcpTestResult(res);
      toast.success(`سرور MCP آماده است (${res.toolCount} ابزار فعال)`);
    } catch (err: any) {
      toast.error(err?.message || 'تست سرور MCP ناموفق بود');
    } finally {
      setBusyAction('');
    }
  };

  const handleRevokeKey = async (keyId: string) => {
    setBusyAction(`revoke-${keyId}`);
    try {
      await apiCall(`/purchase-whatsapp/api-keys/${keyId}`, 'DELETE');
      setConfirmRevokeKeyId('');
      toast.success('کلید API با موفقیت لغو شد');
      await loadAll(true, activeLineId);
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
        lineId: newOAuthLineId || activeLineId,
        scope: newOAuthScope,
        dailyQuota: Number(newOAuthQuota) || 100,
        allowedRedirectUris: newOAuthRedirect.trim()
      });
      if (res?.mcpUrl) setOauthMcpUrl(res.mcpUrl);
      if (res?.clientId && res?.clientSecret) {
        setRevealedOAuth({
          clientId: res.clientId,
          clientSecret: res.clientSecret,
          label: res.client?.label || newOAuthLabel,
          lineId: res.client?.lineId || newOAuthLineId
        });
        toast.success('OAuth Client ID و Secret ساخته شد — همین یک‌بار ذخیره کنید!');
        await loadSchema(activeLineId);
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
      await loadSchema(activeLineId);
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
        lineId: activeLineId,
        phone: testPhone,
        message: testMessage,
        supplierName: testSupplier,
        requestRef: testRef
      });
      toast.success(
        res?.status === 'dry_run'
          ? 'پیام در حالت Dry-Run ثبت شد (ارسال واقعی انجام نشد).'
          : `پیام در صف خط فعال ثبت شد (شناسه: ${res?.jobId || '-'})`
      );
      if (res?.warning) toast(res.warning);
      await loadAll(true, activeLineId);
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
    toast.success('فایل OpenAPI برای اتصال به ایجنت دانلود شد');
  };

  if (loading && !status) {
    return (
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-10 flex flex-col items-center justify-center gap-3 text-gray-500">
        <Loader2 className="animate-spin text-emerald-600" size={28} />
        <span className="text-sm font-bold">در حال بررسی وضعیت خط‌های مستقل واتساپ خرید...</span>
      </div>
    );
  }

  if (accessDeniedMsg || !status) {
    return (
      <div className="bg-rose-50 dark:bg-rose-950/40 rounded-2xl border border-rose-200 dark:border-rose-800 p-6 text-rose-700 dark:text-rose-300 text-sm font-bold flex items-center gap-2.5" dir="rtl">
        <Lock size={18} className="shrink-0" />
        <span>{accessDeniedMsg || 'دسترسی شما به بخش واتساپ خرید فعال نیست. مدیر سیستم باید یکی از ۳ خط واتساپ را به حساب کاربری شما اختصاص دهد.'}</span>
      </div>
    );
  }

  const lines = Array.isArray(status.lines) && status.lines.length > 0 ? status.lines : [];
  const activeLine = lines.find((l) => l.id === activeLineId) || lines[0];
  const maxQuotaCap = status.maxApiKeyDailyQuota || 5000;
  const maxSuppliersCap = status.maxAutoInquirySuppliers || 30;
  const dayPct = Math.min(100, Math.round((status.quota.usedDay / Math.max(1, status.quota.maxPerDay)) * 100));

  const curlExample = (mcpConfig?.restApiCurl || `curl -X POST "${agentBaseUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/v1'}/send" \\
  -H "Authorization: Bearer YOUR_PERSONAL_DLK_PWA_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"lineId":"${activeLineId}","phone":"09121234567","supplierName":"فروشنده نمونه","requestRef":"PR-1405-101","message":"سلام وقت بخیر، لطفاً قیمت و موجودی را اعلام بفرمایید."}'`).replace(
    /YOUR_PERSONAL_DLK_PWA_KEY/g,
    revealedNewKey || 'YOUR_PERSONAL_DLK_PWA_KEY'
  );

  const filteredReplies = replies.filter((r) => {
    const q = replyFilter.trim();
    if (!q) return true;
    return r.phone.includes(q) || r.senderName.includes(q) || r.message.includes(q);
  });

  const renderLineLimitsEditor = (compact = false) => {
    if (!activeLine) return null;
    const canEditLimits = Boolean(status.canAdjustActiveLineLimits);
    return (
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
              <Sliders size={17} className="text-emerald-600" />
              تنظیمات و سقف ارسال {activeLine.label}
            </h3>
            <p className="text-[11px] text-gray-500 mt-0.5">
              می‌توانید محدودیت ارسال پیام این خط را کم (ضد بن) یا زیاد (تا ۵۰۰۰ پیام در روز) کنید.
            </p>
          </div>
          {!canEditLimits && (
            <span className="px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-[10px] font-bold">
              تغییر سقف توسط مدیر قفل شده
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">نام نمایشی خط</label>
            <input
              type="text"
              value={lineLabelDraft}
              onChange={(e) => setLineLabelDraft(e.target.value)}
              disabled={!status.canManageActiveLine}
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-500 mb-1">شماره واتساپ خط (مرجع)</label>
            <input
              type="text"
              value={linePhoneDraft}
              onChange={(e) => setLinePhoneDraft(e.target.value)}
              disabled={!status.canManageActiveLine}
              placeholder="09121234567"
              dir="ltr"
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left disabled:opacity-60"
            />
          </div>
          {status.canManageConfig && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">کاربر صاحب این خط</label>
                <select
                  value={lineAssignedUserDraft}
                  onChange={(e) => setLineAssignedUserDraft(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                >
                  <option value="">آزاد / فقط مدیر سیستم</option>
                  {status.availableUsers.map((u) => (
                    <option key={u.id} value={u.id}>{u.fullName} ({u.username})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-500 mb-1">پروکسی اختصاصی این خط (اختیاری)</label>
                <input
                  type="text"
                  value={lineProxyDraft}
                  onChange={(e) => setLineProxyDraft(e.target.value)}
                  placeholder="خالی = پروکسی پیش‌فرض سیستم"
                  dir="ltr"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left"
                />
              </div>
              <label className="sm:col-span-2 flex items-center justify-between gap-3 p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 cursor-pointer">
                <div>
                  <div className="text-xs font-black text-indigo-950 dark:text-indigo-200">
                    شرکت {activeLine.label} در استعلام خودکار درخواست‌های خرید
                  </div>
                  <div className="text-[10.5px] text-indigo-700/90 dark:text-indigo-300/90">
                    {lineAllowAutoInquiryDraft
                      ? 'فعال: این خط هم برای استعلام خودکار درخواست‌های خرید و هم ایجنت استفاده می‌شود.'
                      : 'خاموش (فقط ایجنت شخصی): این خط هرگز در استعلام خودکار خرید دخالت نمی‌کند و فقط برای ارتباط شخصی با ایجنت است.'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lineAllowAutoInquiryDraft}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setLineAllowAutoInquiryDraft(checked);
                    setLineAutoSyncRepliesDraft(checked);
                  }}
                  className="accent-indigo-600 w-5 h-5 shrink-0"
                />
              </label>
              <label className="sm:col-span-2 flex items-center justify-between gap-3 p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 cursor-pointer">
                <div>
                  <div className="text-[11.5px] font-bold text-gray-800 dark:text-gray-200">
                    ثبت خودکار پاسخ‌های واتساپ این خط در درخواست خرید ERP
                  </div>
                  <div className="text-[10px] text-gray-500">
                    برای خطوط «فقط ایجنت شخصی» خاموش بگذارید تا چت‌های شخصی وارد درخواست خرید نشوند.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={lineAutoSyncRepliesDraft}
                  onChange={(e) => setLineAutoSyncRepliesDraft(e.target.checked)}
                  className="accent-indigo-600 w-4 h-4 shrink-0"
                />
              </label>
            </>
          )}
        </div>

        <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
          <div>
            <div className="text-xs font-black text-emerald-950 dark:text-emerald-200">استفاده از سقف ارسال اختصاصی برای {activeLine.label}</div>
            <div className="text-[10.5px] text-emerald-700/90 dark:text-emerald-300/90">
              اگر خاموش باشد از سقف پیش‌فرض سیستم استفاده می‌شود؛ اگر روشن باشد محدودیت دلخواه زیر روی همین خط اعمال می‌شود.
            </div>
          </div>
          <input
            type="checkbox"
            checked={lineUseCustomAntiBan}
            disabled={!canEditLimits}
            onChange={(e) => setLineUseCustomAntiBan(e.target.checked)}
            className="accent-emerald-600 w-5 h-5 shrink-0"
          />
        </label>

        {lineUseCustomAntiBan && (
          <div className="space-y-3">
            {/* Quick Volume Presets */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {LIMIT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  disabled={!canEditLimits}
                  onClick={() => setLineAntiBanDraft((prev) => ({ ...prev, ...preset.values }))}
                  className={`p-2.5 rounded-xl border text-right transition cursor-pointer disabled:opacity-50 ${preset.tone}`}
                >
                  <div className="text-xs font-black">{preset.title}</div>
                  <div className="text-[10px] opacity-85 mt-0.5">{preset.subtitle}</div>
                </button>
              ))}
            </div>

            <div className={`grid grid-cols-2 ${compact ? 'sm:grid-cols-3' : 'sm:grid-cols-3 lg:grid-cols-5'} gap-2.5`}>
              {ANTIBAN_FIELDS.map((f) => (
                <div key={f.key}>
                  <label className="block text-[10px] font-bold text-gray-500 mb-1">{f.label}</label>
                  <input
                    type="number"
                    min={f.min}
                    max={f.max}
                    disabled={!canEditLimits}
                    value={(lineAntiBanDraft as any)[f.key]}
                    onChange={(e) => setLineAntiBanDraft((prev) => ({ ...prev, [f.key]: Number(e.target.value) }))}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono disabled:opacity-60"
                  />
                </div>
              ))}
              <label className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-gray-200 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={lineAntiBanDraft.businessHoursEnabled}
                  disabled={!canEditLimits}
                  onChange={(e) => setLineAntiBanDraft((prev) => ({ ...prev, businessHoursEnabled: e.target.checked }))}
                  className="accent-emerald-600 w-4 h-4"
                />
                محدودیت ساعت کاری
              </label>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleSaveLineConfig}
          disabled={busyAction === 'line-config' || !status.canManageActiveLine}
          className="w-full sm:w-auto px-5 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {busyAction === 'line-config' ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
          ذخیره تنظیمات و محدودیت {activeLine.label}
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-4" dir="rtl">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-l from-emerald-700 via-teal-700 to-slate-900 text-white p-4 sm:p-5 shadow-lg border border-emerald-500/30">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-xs font-bold">
                <Smartphone size={13} /> {activeLine?.label || 'خط واتساپ خرید'} ({lines.length} خط در دسترس)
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
              {(status.paused || status.activeLinePaused) && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500 text-white text-xs font-black">
                  <PauseCircle size={13} /> {status.paused ? 'توقف سراسری (Kill Switch)' : 'این خط متوقف است'}
                </span>
              )}
              {status.dryRunMode && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black">
                  حالت تست (Dry-Run)
                </span>
              )}
            </div>
            <h2 className="text-base sm:text-xl font-black">واتساپ وب خرید (۳ خط مجزا برای ۳ کاربر) و اتصال به ایجنت هوشمند</h2>
            <p className="text-xs text-emerald-100/90 leading-relaxed max-w-3xl">
              هر ۳ خط خرید نشست، پوشه و صف ارسال کاملاً مستقل از هم و مستقل از واتساپ حواله‌ها دارند. هر کاربر روی خط اختصاصی خودش می‌تواند QR اسکن کند، سقف ارسال پیام را کم یا زیاد کند و ایجنت هوش مصنوعی خودش را متصل نماید.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleLinePause}
              disabled={busyAction === 'pause-line' || !status.canManageActiveLine}
              className={`px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-black flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
                activeLine?.paused
                  ? 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'
                  : 'bg-amber-400 text-slate-950 hover:bg-amber-300'
              }`}
            >
              {activeLine?.paused ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
              {activeLine?.paused ? 'ادامه ارسال این خط' : 'توقف صف این خط'}
            </button>
            {status.canManageConfig && (
              <button
                type="button"
                onClick={handleToggleGlobalPause}
                disabled={busyAction === 'pause-global'}
                className={`px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-black flex items-center gap-1.5 transition cursor-pointer ${
                  status.paused
                    ? 'bg-emerald-500 text-white hover:bg-emerald-400'
                    : 'bg-rose-500/90 text-white hover:bg-rose-500'
                }`}
              >
                {status.paused ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
                {status.paused ? 'رفع توقف کل ۳ خط' : 'Kill Switch کل ۳ خط'}
              </button>
            )}
            <button
              type="button"
              onClick={() => loadAll(false, activeLineId)}
              className="px-3 py-2 min-h-[40px] rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} /> بروزرسانی
            </button>
          </div>
        </div>
      </div>

      {/* 3-Line Selector Cards (Desktop 3-col, Mobile/Android stacked touch cards) */}
      {lines.length > 0 && (
        <div className={`grid grid-cols-1 ${lines.length === 2 ? 'md:grid-cols-2' : lines.length >= 3 ? 'md:grid-cols-3' : ''} gap-2.5`}>
          {lines.map((line) => {
            const isSelected = line.id === activeLineId;
            const pct = Math.min(100, Math.round((line.quota.usedDay / Math.max(1, line.quota.maxPerDay)) * 100));
            return (
              <button
                key={line.id}
                type="button"
                onClick={() => handleSelectLine(line.id)}
                className={`text-right p-3.5 rounded-2xl border-2 transition cursor-pointer space-y-2 ${
                  isSelected
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 shadow-sm'
                    : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:border-emerald-300 dark:hover:border-emerald-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      line.ready ? 'bg-emerald-500 animate-pulse' : line.hasQr || line.initializing ? 'bg-amber-500 animate-pulse' : 'bg-gray-400'
                    }`} />
                    <span className="font-black text-xs sm:text-sm text-gray-900 dark:text-gray-100 truncate">{line.label}</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
                    line.effectivePaused
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                      : line.ready
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : line.hasQr
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
                  }`}>
                    {line.effectivePaused ? 'متوقف' : line.ready ? 'متصل' : line.hasQr ? 'QR آماده' : line.initializing ? 'اتصال...' : 'قطع'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-gray-600 dark:text-gray-300">
                  <span className="truncate">
                    کاربر: <strong className="text-gray-900 dark:text-gray-100">{line.assignedUserName || 'آزاد / مدیر'}</strong>
                  </span>
                  <span className="font-mono text-[10.5px] text-gray-500 shrink-0" dir="ltr">
                    {line.clientInfo?.phone || line.registeredPhone || 'بدون شماره'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                    line.allowAutoInquiry
                      ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                  }`}>
                    {line.allowAutoInquiry ? 'استعلام خودکار خرید + ایجنت' : 'فقط ایجنت / استفاده شخصی'}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-gray-500">
                    <span>ارسال امروز {line.useCustomAntiBan ? '(سقف اختصاصی)' : '(پیش‌فرض)'}</span>
                    <span className="font-mono font-bold" dir="ltr">{line.quota.usedDay}/{line.quota.maxPerDay}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${pct >= 85 ? 'bg-rose-500' : pct >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Warnings */}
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

      {/* Quick KPI Strip for Active Line */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Activity size={14} className="text-emerald-600" /> سهمیه امروز ({activeLine?.label})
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
            در صف انتظار: <span className="font-bold text-blue-600">{status.queueDepth}</span> از {status.maxQueueDepth || 250}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <Users size={14} className="text-indigo-600" /> صاحب خط فعال
          </div>
          <div className="mt-1.5 text-base sm:text-lg font-black text-gray-800 dark:text-gray-100 truncate">
            {activeLine?.assignedUserName || 'آزاد / مدیر سیستم'}
          </div>
          <div className="mt-1 text-[11px] text-gray-500">
            خطوط متصل: <span className="font-bold text-emerald-600">{lines.filter((l) => l.ready).length} از {lines.length}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-3.5">
          <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
            <KeyRound size={14} className="text-amber-600" /> کلیدهای ایجنت فعال
          </div>
          <div className="mt-1.5 text-lg font-black text-gray-800 dark:text-gray-100">
            {status.apiKeys.filter((k) => k.enabled).length} کلید
          </div>
          <div className="mt-1 text-[11px] text-gray-500">
            OAuth فعال: <span className="font-bold">{oauthClients.filter((c) => c.enabled).length}</span>
          </div>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="grid grid-cols-2 sm:flex gap-1.5 p-1 bg-gray-200/80 dark:bg-gray-800 rounded-xl">
        {[
          { id: 'CONNECTION', label: 'اتصال، QR و سقف خط', icon: QrCode },
          { id: 'BALE_WEB', label: 'بله وب کاربر (گزارش و ایجنت)', icon: MessageCircle },
          { id: 'API', label: 'روش‌های اتصال ایجنت', icon: Bot },
          { id: 'ANTIBAN', label: status.canManageConfig ? 'مدیریت ۳ خط و محدودیت‌ها' : 'محدودیت ارسال خط من', icon: ShieldCheck },
          { id: 'LOGS', label: 'پاسخ‌ها و لاگ ممیزی', icon: MessageSquare }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as any)}
              className={`sm:flex-1 min-h-[40px] py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                active
                  ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-300 shadow-sm font-black'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
              }`}
            >
              <Icon size={14} className="shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONNECTION, QR & QUICK LINE LIMITS */}
      {subTab === 'CONNECTION' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                  <QrCode size={18} className="text-emerald-600" /> وضعیت نشست {activeLine?.label}
                </h3>
                <span className="text-[10.5px] font-mono px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-500" dir="ltr">
                  {activeLineId}
                </span>
              </div>

              {activeLine?.autoRecovering && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-800 dark:text-amber-200 flex items-center gap-2 leading-relaxed">
                  <Loader2 size={15} className="animate-spin shrink-0" />
                  <span>
                    در حال بازیابی خودکار نشست {activeLine.label} (تلاش {activeLine.recoveryAttempts || 1})؛ اطلاعات ورود و QR شما محفوظ است و نیازی به اسکن مجدد نیست.
                  </span>
                </div>
              )}

              {status.lastError && !activeLine?.autoRecovering && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 leading-relaxed space-y-1.5">
                  <div>{status.lastError}</div>
                  {status.canManageConfig && /ERR_CONNECTION_RESET|ERR_TIMED_OUT|ERR_PROXY|ERR_CONNECTION_REFUSED|پروکسی/i.test(status.lastError) && (
                    <button
                      type="button"
                      onClick={() => setSubTab('ANTIBAN')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer hover:bg-rose-700"
                    >
                      <ShieldCheck size={12} /> تنظیم پروکسی سرور
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-gray-800/70 border border-slate-200 dark:border-gray-700 text-[11px]">
                <span className="font-bold text-gray-600 dark:text-gray-300">
                  پروکسی اتصال:{' '}
                  <strong className={status.proxyActive ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                    {status.proxyActive ? `فعال ${status.activeProxyMasked ? `(${status.activeProxyMasked})` : ''}` : 'اتصال مستقیم'}
                  </strong>
                </span>
                {status.canManageConfig && (
                  <button
                    type="button"
                    onClick={() => setSubTab('ANTIBAN')}
                    className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline cursor-pointer"
                  >
                    مدیریت پروکسی
                  </button>
                )}
              </div>

              {status.ready ? (
                <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-2">
                  <div className="text-sm font-black text-emerald-800 dark:text-emerald-300">
                    ✓ {activeLine?.label} متصل و آماده ارسال است
                  </div>
                  <div className="text-xs text-emerald-700 dark:text-emerald-400 space-y-1">
                    <div>شماره متصل: <span className="font-mono font-bold" dir="ltr">{status.clientInfo?.phone || status.registeredPhone || 'نامشخص'}</span></div>
                    {status.clientInfo?.pushname && <div>نام حساب واتساپ: <span className="font-bold">{status.clientInfo.pushname}</span></div>}
                    <div>کاربر تخصیص‌یافته: <span className="font-bold">{activeLine?.assignedUserName || 'آزاد / مدیر سیستم'}</span></div>
                  </div>
                </div>
              ) : status.qrDataUrl ? (
                <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-dashed border-emerald-400">
                  <img src={status.qrDataUrl} alt={`QR ${activeLine?.label}`} className="w-56 h-56 sm:w-60 sm:h-60 rounded-xl bg-white p-2 shadow-md" />
                  <p className="text-xs text-center text-gray-600 dark:text-gray-300 font-bold leading-relaxed">
                    در واتساپ گوشی خود به بخش <span className="text-emerald-700 dark:text-emerald-400">Linked Devices (دستگاه‌های متصل)</span> بروید و این کد را برای <strong>{activeLine?.label}</strong> اسکن کنید.
                  </p>
                </div>
              ) : (
                <div className="p-6 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-dashed border-gray-300 dark:border-gray-700 text-center space-y-2">
                  <QrCode size={36} className="mx-auto text-gray-400" />
                  <div className="text-sm font-bold text-gray-700 dark:text-gray-200">
                    {status.initializing ? `در حال راه‌اندازی مرورگر ایزوله ${activeLine?.label} و دریافت QR...` : `${activeLine?.label} هنوز روشن نشده است`}
                  </div>
                  <p className="text-xs text-gray-500 leading-relaxed">
                    پس از اولین اسکن QR، این خط به‌صورت مستقل ذخیره می‌شود و بعد از ری‌استارت سرور خودکار دوباره متصل می‌گردد.
                  </p>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {!status.ready && !status.initializing && (
                  <button
                    type="button"
                    onClick={handleInit}
                    disabled={busyAction === 'init' || !status.canManageActiveLine}
                    className="px-4 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {busyAction === 'init' ? <Loader2 size={15} className="animate-spin" /> : <QrCode size={15} />}
                    فعال‌سازی و دریافت QR
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRestart(false)}
                  disabled={Boolean(busyAction) || !status.canManageActiveLine}
                  className="px-3.5 py-2.5 min-h-[42px] rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw size={14} /> راه‌اندازی مجدد
                </button>
                <button
                  type="button"
                  onClick={() => handleRestart(true)}
                  disabled={Boolean(busyAction) || !status.canManageActiveLine}
                  className="px-3.5 py-2.5 min-h-[42px] rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw size={14} /> QR جدید (پاکسازی این خط)
                </button>
                {(status.ready || status.initializing) && (
                  confirmLogoutLine ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleLogout}
                        disabled={Boolean(busyAction)}
                        className="px-3.5 py-2.5 min-h-[42px] rounded-xl bg-rose-600 text-white text-xs font-black cursor-pointer"
                      >
                        تأیید خروج از {activeLine?.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmLogoutLine(false)}
                        className="px-3 py-2.5 min-h-[42px] rounded-xl bg-gray-200 dark:bg-gray-700 text-xs font-bold cursor-pointer"
                      >
                        انصراف
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmLogoutLine(true)}
                      disabled={Boolean(busyAction) || !status.canManageActiveLine}
                      className="px-3.5 py-2.5 min-h-[42px] rounded-xl bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <LogOut size={14} /> خروج کامل
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Safe Test Send Form */}
            <form onSubmit={handleSendTest} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <Send size={17} className="text-blue-600" /> تست ارسال پیام از {activeLine?.label}
              </h3>
              <p className="text-[11px] text-gray-500 leading-relaxed">
                این تست دقیقاً از صف و محدودیت‌های فعلی <strong>{activeLine?.label}</strong> عبور می‌کند (سقف روزانه فعلی: <strong>{status.quota.maxPerDay}</strong> پیام).
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="شماره فروشنده (مثال: 09121234567)"
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left"
                  dir="ltr"
                  required
                />
                <input
                  type="text"
                  value={testSupplier}
                  onChange={(e) => setTestSupplier(e.target.value)}
                  placeholder="نام فروشنده (اختیاری)"
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                />
              </div>
              <input
                type="text"
                value={testRef}
                onChange={(e) => setTestRef(e.target.value)}
                placeholder="شماره درخواست خرید مرتبط (اختیاری، مثال: PR-1405-102)"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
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
                className="w-full min-h-[42px] py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'test-send' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                {status.dryRunMode ? 'ثبت پیام تست (Dry-Run)' : `ارسال پیام از ${activeLine?.label}`}
              </button>
            </form>
          </div>

          {/* Quick per-line adjustable limits right on Connection tab */}
          {renderLineLimitsEditor(true)}
        </div>
      )}

      {/* TAB 2: AGENT CONNECTION HUB, OAUTH, MCP & REST API */}
      {subTab === 'API' && (
        <div className="space-y-4">
          {/* 3-Path Agent Connection Overview Hub */}
          <div className="bg-gradient-to-l from-indigo-50 via-white to-emerald-50 dark:from-indigo-950/30 dark:via-gray-900 dark:to-emerald-950/20 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-black text-sm sm:text-base text-gray-900 dark:text-gray-100 flex items-center gap-2">
                <Sparkles size={18} className="text-indigo-600" />
                از چه طریقی به ایجنت هوش مصنوعی متصل می‌شود؟ (۳ روش آماده)
              </h3>
              <span className="px-2.5 py-1 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 text-[10.5px] font-black">
                همین کلیدها و OAuth به واتساپ (خط ۱ تا ۳)، بله وب کاربر و گزارش‌های جامع متصل می‌شوند
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-white dark:bg-gray-900/90 border border-indigo-200/80 dark:border-indigo-900/60 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                    <Bot size={15} /> ۱. ایجنت داخلی خود سیستم (اتوماتیک)
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${status.autoInquiry?.enabledOnCreate ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-200 text-gray-600'}`}>
                    {status.autoInquiry?.enabledOnCreate ? 'فعال' : 'خاموش'}
                  </span>
                </div>
                <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                  <strong>نیازی به نصب هیچ برنامه بیرونی ندارد.</strong> به‌محض ثبت درخواست خرید، سرور مستقیم به جمینای وصل می‌شود، سایت فروشنده‌ها را می‌خواند و از خط واتساپ کاربر ثبت‌کننده (یا خط پیش‌فرض) پیام می‌دهد.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-white dark:bg-gray-900/90 border border-emerald-200/80 dark:border-emerald-900/60 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                    <Lock size={15} /> ۲. چت Gemini (+ Custom / OAuth)
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-700">
                    آماده
                  </span>
                </div>
                <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                  در صفحه Connectors جمینای روی <strong>+ Custom</strong> بزنید، آدرس HTTPS سرور MCP و <strong>Client ID / Secret</strong> ساخته‌شده در کارت زیر را وارد کنید و روی خط دلخواهتان متصل شوید.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-white dark:bg-gray-900/90 border border-blue-200/80 dark:border-blue-900/60 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-blue-700 dark:text-blue-300 flex items-center gap-1.5">
                    <Plug size={15} /> ۳. MCP / REST (Claude، Cursor، n8n)
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-700">
                    Bearer Key
                  </span>
                </div>
                <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                  یک کلید شخصی <code className="font-mono">dlk_pwa_...</code> متصل به خط خودتان بسازید و با JSON آماده زیر به <strong>Gemini CLI، Claude Desktop، Cursor، ChatGPT یا n8n</strong> وصل کنید.
                </p>
              </div>
            </div>
          </div>

          {/* Direct Gemini Custom App (+ Custom / OAuth 2.0 + PKCE) Connection Card */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border-2 border-emerald-300 dark:border-emerald-800 p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[11px] font-black">
                  <Lock size={12} /> روش ۲ • OAuth 2.0 + PKCE مخصوص اتصال مستقیم به چت Gemini
                </div>
                <h3 className="font-black text-sm sm:text-base text-gray-900 dark:text-gray-100">
                  اتصال مستقیم به جمینای (Custom App / بخش + Custom)
                </h3>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1.5">
              <div className="text-[11px] font-black text-emerald-900 dark:text-emerald-200">۱. آدرس سرور MCP دوطرفه (فیلد Server URL در جمینای — بدون نیاز به تغییر اتصال قبلی):</div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 text-xs font-mono font-bold text-emerald-800 dark:text-emerald-200 truncate" dir="ltr">
                  {oauthMcpUrl || mcpConfig?.mcpUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/mcp'}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy(oauthMcpUrl || mcpConfig?.mcpUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/mcp', 'gemini-mcp-url', 'آدرس HTTPS سرور MCP کپی شد ✓')}
                  className="px-3 py-2 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedId === 'gemini-mcp-url' ? <Check size={14} /> : <Copy size={14} />} کپی آدرس
                </button>
              </div>
            </div>

            {/* Two-Way Bridge Overview & 1-Click Gem Instructions */}
            <div className="p-3.5 sm:p-4 rounded-xl bg-gradient-to-br from-violet-50/80 via-white to-indigo-50/70 dark:from-violet-950/30 dark:via-gray-900 dark:to-indigo-950/20 border border-violet-200 dark:border-violet-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs sm:text-sm font-black text-violet-900 dark:text-violet-200">
                    اتصال دوطرفه درخواست خرید ↔ ایجنت داخل جمینای (۱۳ ابزار فعال روی همین MCP)
                  </div>
                  <p className="text-[11px] text-gray-600 dark:text-gray-400 leading-relaxed">
                    بدون نیاز به ساخت اتصال جدید! همین سرور MCP قبلی اکنون هم <strong>خواندن و ثبت درخواست خرید / پیش‌فاکتور / یادداشت در ERP</strong> و هم <strong>ارسال و دریافت واتساپ</strong> را هم‌زمان در اختیار ایجنت جمینای قرار می‌دهد.
                  </p>
                </div>
                {mcpConfig?.geminiGemInstructions && (
                  <button
                    type="button"
                    onClick={() => handleCopy(mcpConfig.geminiGemInstructions || '', 'gem-instructions', 'دستورالعمل آماده Gem کپی شد ✓')}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-black inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedId === 'gem-instructions' ? <Check size={14} /> : <Copy size={14} />}
                    <span>کپی دستورالعمل Gem جمینای</span>
                  </button>
                )}
              </div>

              {Array.isArray(mcpConfig?.tools) && mcpConfig.tools.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-xl bg-white/90 dark:bg-gray-900/80 border border-violet-200/70 dark:border-violet-800/60 space-y-1.5">
                    <div className="text-[11px] font-black text-violet-800 dark:text-violet-300">
                      ابزارهای دوطرفه درخواست خرید (ERP ↔ Gemini)
                    </div>
                    <div className="flex flex-wrap gap-1.5" dir="ltr">
                      {mcpConfig.tools
                        .filter((t) => t.category === 'purchase_request' || t.name.startsWith('purchase_request_'))
                        .map((t) => (
                          <span
                            key={t.name}
                            title={t.description}
                            className="px-2 py-0.5 rounded-md bg-violet-100/80 dark:bg-violet-950/60 text-violet-900 dark:text-violet-200 font-mono text-[10px] font-bold"
                          >
                            {t.name}
                          </span>
                        ))}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/90 dark:bg-gray-900/80 border border-emerald-200/70 dark:border-emerald-800/60 space-y-1.5">
                    <div className="text-[11px] font-black text-emerald-800 dark:text-emerald-300">
                      ابزارهای واتساپ خرید (Gemini ↔ ۳ خط واتساپ)
                    </div>
                    <div className="flex flex-wrap gap-1.5" dir="ltr">
                      {mcpConfig.tools
                        .filter((t) => t.category !== 'purchase_request' && !t.name.startsWith('purchase_request_'))
                        .map((t) => (
                          <span
                            key={t.name}
                            title={t.description}
                            className="px-2 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 font-mono text-[10px] font-bold"
                          >
                            {t.name}
                          </span>
                        ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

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
                      <input readOnly value={revealedOAuth.clientId} dir="ltr" className="flex-1 min-h-[38px] px-2.5 py-2 rounded-lg bg-white dark:bg-gray-900 border border-amber-300 font-mono text-[11px] font-bold" />
                      <button type="button" onClick={() => handleCopy(revealedOAuth.clientId, 'oauth-cid', 'Client ID کپی شد ✓')} className="px-3 py-2 min-h-[38px] rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black cursor-pointer shrink-0">
                        {copiedId === 'oauth-cid' ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-amber-900 dark:text-amber-200">OAuth Client Secret</div>
                    <div className="flex items-center gap-1.5">
                      <input readOnly value={revealedOAuth.clientSecret} dir="ltr" className="flex-1 min-h-[38px] px-2.5 py-2 rounded-lg bg-white dark:bg-gray-900 border border-amber-300 font-mono text-[11px] font-bold" />
                      <button type="button" onClick={() => handleCopy(revealedOAuth.clientSecret, 'oauth-csec', 'Client Secret کپی شد ✓')} className="px-3 py-2 min-h-[38px] rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black cursor-pointer shrink-0">
                        {copiedId === 'oauth-csec' ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <form onSubmit={handleCreateOAuthClient} className="p-4 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-2.5">
                <div className="text-xs font-black text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                  <Plus size={15} className="text-emerald-600" /> ۲. ساخت OAuth Client ID و Secret برای خط دلخواه
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">نام اتصال</label>
                  <input
                    type="text"
                    value={newOAuthLabel}
                    onChange={(e) => setNewOAuthLabel(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                    required
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">خط واتساپ متصل</label>
                    <select
                      value={newOAuthLineId}
                      onChange={(e) => setNewOAuthLineId(e.target.value)}
                      className="w-full min-h-[38px] px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                    >
                      {status.canManageConfig && <option value="">همه / خودکار</option>}
                      {lines.map((ln) => (
                        <option key={ln.id} value={ln.id}>{ln.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">سطح دسترسی</label>
                    <select
                      value={newOAuthScope}
                      onChange={(e) => setNewOAuthScope(e.target.value === 'read_only' ? 'read_only' : 'full')}
                      className="w-full min-h-[38px] px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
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
                      max={maxQuotaCap}
                      value={newOAuthQuota}
                      onChange={(e) => setNewOAuthQuota(Number(e.target.value))}
                      className="w-full min-h-[38px] px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">Redirect URI اضافی (اختیاری)</label>
                  <input
                    type="url"
                    value={newOAuthRedirect}
                    onChange={(e) => setNewOAuthRedirect(e.target.value)}
                    placeholder="https://oauth-redirect.googleusercontent.com/r/..."
                    dir="ltr"
                    className="w-full min-h-[38px] px-2.5 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-[11px] font-mono text-left"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction === 'create-oauth'}
                  className="w-full min-h-[42px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'create-oauth' ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
                  ساخت Client ID و Secret
                </button>
              </form>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-gray-800/50 border border-slate-200 dark:border-gray-700 space-y-2.5 text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
                <div className="font-black text-gray-900 dark:text-gray-100">۳. مراحل اتصال در صفحه Connectors جمینای:</div>
                <ol className="list-decimal pr-5 space-y-1.5 text-[11.5px]">
                  <li>وارد بخش Connectors / Apps در Gemini شوید و روی <strong>+ Custom</strong> بزنید.</li>
                  <li>آدرس <strong dir="ltr" className="font-mono">{oauthMcpUrl}</strong> را وارد کنید.</li>
                  <li>در <strong>Additional settings</strong> مقادیر <strong>OAuth Client ID</strong> و <strong>Client Secret</strong> ساخته‌شده را جای‌گذاری کنید.</li>
                  <li>روی <strong>Next</strong> بزنید؛ صفحه ورود امن سیستم باز می‌شود. با نام کاربری و رمز خودتان (مدیر یا صاحب خط) تأیید کنید تا اتصال به همان خط واتساپ برقرار شود.</li>
                </ol>
              </div>
            </div>

            {oauthClients.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-black text-gray-600 dark:text-gray-300">اتصالات OAuth ثبت‌شده:</div>
                <div className="space-y-1.5">
                  {oauthClients.map((c) => (
                    <div key={c.clientId} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-gray-800 dark:text-gray-100">{c.label}</span>
                          {c.lineId && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                              {lines.find((l) => l.id === c.lineId)?.label || LINE_LABELS_FALLBACK[c.lineId] || c.lineId}
                            </span>
                          )}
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
                            <button type="button" onClick={() => handleRevokeOAuthClient(c.clientId)} disabled={busyAction === `revoke-oauth-${c.clientId}`} className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-black cursor-pointer">
                              تأیید لغو
                            </button>
                            <button type="button" onClick={() => setConfirmRevokeOAuthId('')} className="px-2.5 py-1.5 rounded-lg bg-gray-200 dark:bg-gray-700 text-[11px] font-bold cursor-pointer">
                              انصراف
                            </button>
                          </div>
                        ) : (
                          <button type="button" onClick={() => setConfirmRevokeOAuthId(c.clientId)} className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer">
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
                <input readOnly type={showKeyValue ? 'text' : 'password'} value={revealedNewKey} dir="ltr" className="flex-1 min-h-[40px] px-3 py-2 rounded-xl bg-white dark:bg-gray-900 border border-amber-300 font-mono text-xs font-bold" />
                <button type="button" onClick={() => setShowKeyValue((p) => !p)} className="px-3 py-2 min-h-[40px] rounded-xl bg-white dark:bg-gray-800 border border-amber-300 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer">
                  {showKeyValue ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button type="button" onClick={() => handleCopy(revealedNewKey, 'new-key', 'کلید کپی شد ✓')} className="px-4 py-2 min-h-[40px] rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer">
                  {copiedId === 'new-key' ? <Check size={14} /> : <Copy size={14} />} کپی کلید
                </button>
                <button type="button" onClick={() => setRevealedNewKey(null)} className="px-3 py-2 min-h-[40px] rounded-xl bg-gray-200 dark:bg-gray-800 text-xs font-bold cursor-pointer">
                  بستن
                </button>
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                تا وقتی این کادر باز است، تمام کانفیگ‌های MCP و cURL پایین به صورت خودکار با کلید جدید پر شده‌اند.
              </p>
            </div>
          )}

          {/* Primary MCP & REST Connection Center */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                  <ShieldCheck size={18} className="text-indigo-600" />
                  روش ۳ • اتصال MCP و REST برای Gemini CLI، Claude Desktop، Cursor و n8n
                </h3>
                <p className="text-[11px] text-gray-500 mt-0.5">
                  کلید شخصی خود را از فرم زیر بسازید و کانفیگ آماده را در ابزار ایجنت خود قرار دهید. هر کلید به خط اختصاصی خودش محدود است.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestMcp}
                disabled={busyAction === 'mcp-test'}
                className="px-3.5 py-2 min-h-[40px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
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

            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'gemini_cli', label: 'Gemini CLI' },
                { id: 'cursor', label: 'Cursor / HTTP' },
                { id: 'claude_desktop', label: 'Claude Desktop' },
                { id: 'rest_n8n', label: 'n8n / REST (cURL)' },
                { id: 'http_generic', label: 'سایر کلاینت‌ها' }
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedMcpClient(c.id as any)}
                  className={`px-3 py-2 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    selectedMcpClient === c.id
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {selectedMcpClient === 'rest_n8n' ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-gray-500">نمونه cURL آماده برای ارسال مستقیم از خط {activeLine?.label}:</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(curlExample, 'curl-main', 'دستور cURL کپی شد ✓')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === 'curl-main' ? <Check size={13} /> : <Copy size={13} />} کپی cURL
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-slate-950 text-emerald-300 text-[10.5px] font-mono overflow-x-auto leading-relaxed" dir="ltr">
                  {curlExample}
                </pre>
                {mcpConfig?.n8nHttpConfig && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-gray-500">تنظیم نود HTTP Request در n8n / Make:</span>
                      <button
                        type="button"
                        onClick={() => handleCopy(JSON.stringify(mcpConfig.n8nHttpConfig, null, 2).replace(/YOUR_PERSONAL_DLK_PWA_KEY/g, revealedNewKey || 'YOUR_PERSONAL_DLK_PWA_KEY'), 'n8n-json', 'کانفیگ n8n کپی شد ✓')}
                        className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === 'n8n-json' ? <Check size={13} /> : <Copy size={13} />} کپی n8n JSON
                      </button>
                    </div>
                    <pre className="p-3 rounded-xl bg-slate-950 text-cyan-200 text-[10.5px] font-mono overflow-x-auto leading-relaxed" dir="ltr">
                      {JSON.stringify(mcpConfig.n8nHttpConfig, null, 2).replace(/YOUR_PERSONAL_DLK_PWA_KEY/g, revealedNewKey || 'YOUR_PERSONAL_DLK_PWA_KEY')}
                    </pre>
                  </div>
                )}
              </div>
            ) : (() => {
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-gray-500">
                      {revealedNewKey ? 'کانفیگ آماده (کلید جدید شما درج شده است)' : 'کانفیگ نمونه MCP (کلید شخصی خود را جایگزین کنید)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(serialized, 'mcp-snippet', 'کانفیگ MCP کپی شد ✓')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === 'mcp-snippet' ? <Check size={13} /> : <Copy size={13} />} کپی کانفیگ MCP
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-950 text-cyan-200 text-[10.5px] font-mono overflow-x-auto leading-relaxed" dir="ltr">
                    {serialized}
                  </pre>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Create Personal Scoped MCP/API Key */}
            <form onSubmit={handleCreateApiKey} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <Plus size={17} className="text-indigo-600" /> ساخت کلید شخصی MCP / REST API
              </h3>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">عنوان کلید</label>
                  <input
                    type="text"
                    value={newKeyLabel}
                    onChange={(e) => setNewKeyLabel(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                    required
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">خط واتساپ متصل به کلید</label>
                    <select
                      value={newKeyLineId}
                      onChange={(e) => setNewKeyLineId(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                    >
                      {status.canManageConfig && <option value="">همه / خودکار</option>}
                      {lines.map((ln) => (
                        <option key={ln.id} value={ln.id}>{ln.label}</option>
                      ))}
                    </select>
                  </div>
                  {status.canManageConfig && (
                    <div>
                      <label className="block text-[11px] font-bold text-gray-500 mb-1">متعلق به کاربر</label>
                      <select
                        value={newKeyOwnerId || currentUser.id}
                        onChange={(e) => setNewKeyOwnerId(e.target.value)}
                        className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                      >
                        <option value={currentUser.id}>{currentUser.fullName || currentUser.username} (مدیر)</option>
                        {Array.from(
                          new Map(
                            [
                              ...(status.allowedUsers || []),
                              ...lines
                                .filter((ln) => ln.assignedUserId && ln.assignedUserId !== currentUser.id)
                                .map((ln) => ({
                                  id: ln.assignedUserId,
                                  fullName: ln.assignedUserName || ln.assignedUsername || ln.assignedUserId,
                                  username: ln.assignedUsername || ''
                                }))
                            ]
                              .filter((u) => u.id && u.id !== currentUser.id)
                              .map((u) => [u.id, u])
                          ).values()
                        ).map((u) => (
                          <option key={u.id} value={u.id}>{u.fullName}{u.username ? ` (${u.username})` : ''}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">سطح دسترسی کلید</label>
                  <select
                    value={newKeyScope}
                    onChange={(e) => setNewKeyScope(e.target.value === 'read_only' ? 'read_only' : 'full')}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                  >
                    <option value="full">کامل (جستجو، مشاهده و ارسال استعلام)</option>
                    <option value="read_only">فقط خواندنی (مشاهده وضعیت، درخواست‌ها و پاسخ‌ها)</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">سهمیه روزانه کلید (تا {maxQuotaCap})</label>
                    <input
                      type="number"
                      min={1}
                      max={maxQuotaCap}
                      value={newKeyQuota}
                      onChange={(e) => setNewKeyQuota(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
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
                      className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>
              <button
                type="submit"
                disabled={busyAction === 'create-key'}
                className="w-full min-h-[42px] py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'create-key' ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}
                تولید کلید امن MCP / Bearer
              </button>
            </form>

            {/* Per-user own MCP profile preferences */}
            <form onSubmit={handleSaveMyMcpProfile} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-3">
              <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                <Users size={17} className="text-emerald-600" /> پروفایل ایجنت شخصی من ({currentUser.fullName || currentUser.username})
              </h3>
              <p className="text-[11px] text-gray-500 leading-relaxed">
                هر کاربر تنظیمات ایجنت شخصی خودش را جداگانه نگهداری می‌کند. کلیدها و دسترسی کاربران به خطوط واتساپ کاملاً ایزوله است.
              </p>
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">نام ایجنت شما</label>
                  <input
                    type="text"
                    value={myAgentLabel}
                    onChange={(e) => setMyAgentLabel(e.target.value)}
                    placeholder="مثلاً: ایجنت خرید من"
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">لینک مستقیم Gem / چت جمینای شما (اختیاری — برای دکمه ۱-کلیکی روی درخواست‌ها)</label>
                  <input
                    type="url"
                    value={myGeminiGemUrl}
                    onChange={(e) => setMyGeminiGemUrl(e.target.value)}
                    placeholder="https://gemini.google.com/gem/..."
                    dir="ltr"
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left"
                  />
                  <div className="text-[10px] text-gray-400 mt-1">
                    فقط لینک رسمی gemini.google.com یا aistudio.google.com مجاز است. در صورت خالی بودن، صفحه اصلی چت Gemini باز می‌شود.
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-500 mb-1">آدرس MCP خارجی اختصاصی (اختیاری — فقط HTTPS عمومی)</label>
                  <input
                    type="url"
                    value={myExternalMcpUrl}
                    onChange={(e) => setMyExternalMcpUrl(e.target.value)}
                    placeholder="https://agent.example.com/mcp"
                    dir="ltr"
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busyAction === 'save-profile'}
                className="w-full min-h-[42px] py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'save-profile' ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
                ذخیره پروفایل ایجنت من
              </button>
            </form>
          </div>

          {/* Active Keys List */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-3">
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
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-black text-gray-800 dark:text-gray-100">{k.label}</span>
                        <code className="px-2 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-[10px] font-mono" dir="ltr">
                          {k.keyPrefix}***{k.last4}
                        </code>
                        {k.lineId && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                            {k.lineLabel || LINE_LABELS_FALLBACK[k.lineId] || k.lineId}
                          </span>
                        )}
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
                      confirmRevokeKeyId === k.id ? (
                        <div className="flex items-center gap-1.5 self-start sm:self-center">
                          <button type="button" onClick={() => handleRevokeKey(k.id)} disabled={busyAction === `revoke-${k.id}`} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-black cursor-pointer">
                            تأیید لغو
                          </button>
                          <button type="button" onClick={() => setConfirmRevokeKeyId('')} className="px-2.5 py-1.5 rounded-lg bg-gray-200 dark:bg-gray-700 text-xs font-bold cursor-pointer">
                            انصراف
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeKeyId(k.id)}
                          className="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1 self-start sm:self-center cursor-pointer"
                        >
                          <Trash2 size={13} /> لغو فوری
                        </button>
                      )
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Collapsible OpenAPI 3.1 REST Section */}
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
            <button
              type="button"
              onClick={() => setShowLegacyOpenApi((p) => !p)}
              className="w-full flex items-center justify-between text-xs font-black text-gray-600 dark:text-gray-300 cursor-pointer"
            >
              <span>اسکیمای OpenAPI 3.1 (برای ChatGPT Custom GPT Actions و ابزارهای REST)</span>
              <span>{showLegacyOpenApi ? 'بستن ▲' : 'نمایش ▼'}</span>
            </button>
            {showLegacyOpenApi && (
              <div className="space-y-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-2.5 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 text-[11px] font-mono truncate" dir="ltr">
                    {agentBaseUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/v1'}
                  </code>
                  <button type="button" onClick={() => handleCopy(agentBaseUrl || 'https://dlkam.ir/api/public/purchase-whatsapp/v1', 'base-url')} className="p-2 rounded-xl bg-gray-200 dark:bg-gray-700 cursor-pointer">
                    {copiedId === 'base-url' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => handleCopy(JSON.stringify(agentSchema || {}, null, 2), 'schema', 'اسکیمای OpenAPI کپی شد ✓')} className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    {copiedId === 'schema' ? <Check size={14} /> : <Copy size={14} />} کپی OpenAPI
                  </button>
                  <button type="button" onClick={handleDownloadOpenApi} className="px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <Download size={14} /> دانلود JSON
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: 3-LINE USER ASSIGNMENT, ADJUSTABLE LIMITS & GLOBAL SETTINGS */}
      {subTab === 'ANTIBAN' && (
        <div className="space-y-4">
          {/* Active line limits editor (visible to BOTH Admin & Assigned User) */}
          {renderLineLimitsEditor(false)}

          {/* Admin-only global management */}
          {status.canManageConfig && (
            <>
              {/* 3-Line User Assignment Matrix */}
              <div className="bg-white dark:bg-gray-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/70 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                      <Users size={17} className="text-indigo-600" /> تخصیص ۳ خط واتساپ مجزا به ۳ کاربر متفاوت
                    </h3>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      هر کاربر انتخاب‌شده فقط به خط خودش دسترسی دارد، می‌تواند QR واتساپ خودش را اسکن کند و کلید ایجنت خودش را بسازد.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(['line_1', 'line_2', 'line_3'] as LineId[]).map((lid, idx) => {
                    const row = lineAssignmentDraft[lid] || { label: LINE_LABELS_FALLBACK[lid], assignedUserId: '', registeredPhone: '' };
                    return (
                      <div key={lid} className="p-3.5 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-black text-indigo-700 dark:text-indigo-300">خط شماره {idx + 1}</span>
                          <span className="text-[10px] font-mono text-gray-400" dir="ltr">{lid}</span>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-gray-500 mb-1">نام خط</label>
                          <input
                            type="text"
                            value={row.label}
                            onChange={(e) => setLineAssignmentDraft((prev) => ({ ...prev, [lid]: { ...row, label: e.target.value } }))}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-gray-500 mb-1">کاربر مسئول این خط</label>
                          <select
                            value={row.assignedUserId}
                            onChange={(e) => setLineAssignmentDraft((prev) => ({ ...prev, [lid]: { ...row, assignedUserId: e.target.value } }))}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                          >
                            <option value="">آزاد / فقط مدیر سیستم</option>
                            {status.availableUsers.map((u) => (
                              <option key={u.id} value={u.id}>{u.fullName} ({u.username})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10.5px] font-bold text-gray-500 mb-1">شماره مرجع (اختیاری)</label>
                          <input
                            type="text"
                            value={row.registeredPhone}
                            onChange={(e) => setLineAssignmentDraft((prev) => ({ ...prev, [lid]: { ...row, registeredPhone: e.target.value } }))}
                            placeholder="09121234567"
                            dir="ltr"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono text-left"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 cursor-pointer">
                  <div>
                    <div className="text-xs font-black text-emerald-950 dark:text-emerald-200">اجازه تغییر سقف ارسال پیام توسط کاربر هر خط</div>
                    <div className="text-[10.5px] text-emerald-700/90 dark:text-emerald-300/90">
                      وقتی فعال باشد، هر کدام از ۳ کاربر می‌توانند محدودیت ارسال خط خودشان را کم یا زیاد کنند (تا سقف ۵۰۰۰ پیام/روز).
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={allowAssignedUsersAdjustLimits}
                    onChange={(e) => setAllowAssignedUsersAdjustLimits(e.target.checked)}
                    className="accent-emerald-600 w-5 h-5 shrink-0"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Global Proxy & Allowed Users */}
                <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-3">
                  <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                    <Users size={17} className="text-indigo-600" /> پروکسی پیش‌فرض و کاربران مجاز
                  </h3>
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-800/60 border border-slate-200 dark:border-gray-700 space-y-1.5">
                    <label className="block text-[11px] font-black text-gray-700 dark:text-gray-200">
                      آدرس پروکسی پیش‌فرض خط‌های خرید
                    </label>
                    <input
                      type="text"
                      value={proxyUrl}
                      onChange={(e) => setProxyUrl(e.target.value)}
                      placeholder="http://127.0.0.1:7890 یا socks5://127.0.0.1:10808"
                      dir="ltr"
                      className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-mono text-left"
                    />
                    {status.activeProxyMasked && (
                      <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-bold" dir="ltr">
                        Active: {status.activeProxyMasked} ({status.activeProxySource || 'env'})
                      </div>
                    )}
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                    {status.availableUsers.filter((u) => !u.isAdmin).map((u) => {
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
                            <input type="checkbox" checked={checked} onChange={() => handleToggleAllowedUser(u.id)} className="accent-indigo-600 w-4 h-4" />
                            {u.fullName} ({u.username})
                          </span>
                          <span className="text-[10px] font-mono text-gray-500">{u.role}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Supplier Allowlist & Dry-Run */}
                <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-3">
                  <h3 className="font-black text-sm text-gray-800 dark:text-gray-100 flex items-center gap-2">
                    <ShieldCheck size={17} className="text-emerald-600" /> لیست فروشندگان مجاز و حالت تست
                  </h3>
                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 cursor-pointer">
                    <div>
                      <div className="text-xs font-black text-amber-900 dark:text-amber-200">حالت تست امن (Dry-Run Mode)</div>
                      <div className="text-[10px] text-amber-700 dark:text-amber-300">درخواست‌ها را بررسی و لاگ می‌کند بدون ارسال واقعی در واتساپ</div>
                    </div>
                    <input type="checkbox" checked={dryRunMode} onChange={(e) => setDryRunMode(e.target.checked)} className="accent-amber-600 w-5 h-5" />
                  </label>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">سیاست لیست مجاز فروشندگان</label>
                    <select value={allowlistMode} onChange={(e) => setAllowlistMode(e.target.value as any)} className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs">
                      <option value="off">خاموش (ارسال به هر شماره موبایل معتبر)</option>
                      <option value="warn">هشدار (ارسال انجام می‌شود + هشدار در لاگ)</option>
                      <option value="strict">سخت‌گیرانه (فقط شماره‌های لیست زیر مجازند)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-gray-500 mb-1">شماره فروشندگان تأییدشده (هر شماره در یک خط)</label>
                    <textarea value={approvedPhonesText} onChange={(e) => setApprovedPhonesText(e.target.value)} rows={3} dir="ltr" placeholder={'09121234567\n09127654321'} className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-left" />
                  </div>
                </div>
              </div>

              {/* Global Default Rate Limits */}
              <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-black text-sm text-gray-800 dark:text-gray-100">محدودیت پیش‌فرض سراسری (برای خط‌هایی که سقف اختصاصی ندارند)</h3>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {LIMIT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setAntiBanDraft((prev) => ({ ...prev, ...preset.values }))}
                      className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${preset.tone}`}
                    >
                      <div className="text-xs font-black">{preset.title}</div>
                      <div className="text-[10px] opacity-85 mt-0.5">{preset.subtitle}</div>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {ANTIBAN_FIELDS.map((f) => (
                    <div key={f.key}>
                      <label className="block text-[10px] font-bold text-gray-500 mb-1">{f.label}</label>
                      <input
                        type="number"
                        min={f.min}
                        max={f.max}
                        value={(antiBanDraft as any)[f.key]}
                        onChange={(e) => setAntiBanDraft((prev) => ({ ...prev, [f.key]: Number(e.target.value) }))}
                        className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono"
                      />
                    </div>
                  ))}
                  <label className="flex items-center gap-2 text-xs font-bold text-gray-700 dark:text-gray-200 pt-4 cursor-pointer">
                    <input type="checkbox" checked={antiBanDraft.businessHoursEnabled} onChange={(e) => setAntiBanDraft((prev) => ({ ...prev, businessHoursEnabled: e.target.checked }))} className="accent-emerald-600 w-4 h-4" />
                    محدودیت ساعت کاری
                  </label>
                </div>
              </div>

              {/* Autonomous AI Purchase Inquiry & National Internet Protection */}
              <div className="bg-white dark:bg-gray-900 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-black text-sm text-gray-800 dark:text-gray-100">
                      ایجنت خودکار استعلام خرید (خزش سایت‌های واقعی + واتساپ + محافظ نت ملی)
                    </h3>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      به‌محض ثبت هر درخواست خرید، سایت‌های تخصصی بررسی، شماره‌ها استخراج و از خط مناسب واتساپ ارسال می‌شود.
                    </p>
                  </div>
                  {status.nationalInternetGuard?.circuitOpen ? (
                    <span className="px-3 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      حالت نت ملی فعال (بررسی مجدد تا {status.nationalInternetGuard.retryAfterSec}ث)
                    </span>
                  ) : (
                    <span className="px-3 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      محافظ نت ملی آماده
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/60 cursor-pointer">
                    <div>
                      <div className="text-xs font-black text-indigo-950 dark:text-indigo-200">اجرای خودکار هنگام ثبت درخواست خرید</div>
                      <div className="text-[10px] text-indigo-700/80 dark:text-indigo-300/80">هر درخواست جدید اتوماتیک به ایجنت داخلی وصل می‌شود</div>
                    </div>
                    <input type="checkbox" checked={autoInquiryDraft.enabledOnCreate} onChange={(e) => setAutoInquiryDraft((prev) => ({ ...prev, enabledOnCreate: e.target.checked }))} className="accent-indigo-600 w-5 h-5 shrink-0" />
                  </label>

                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/60 cursor-pointer">
                    <div>
                      <div className="text-xs font-black text-emerald-950 dark:text-emerald-200">ارسال خودکار پیام استعلام در واتساپ</div>
                      <div className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80">با رعایت سقف ارسال و فاصله زمانی خط انتخابی</div>
                    </div>
                    <input type="checkbox" checked={autoInquiryDraft.autoSendWhatsApp} onChange={(e) => setAutoInquiryDraft((prev) => ({ ...prev, autoSendWhatsApp: e.target.checked }))} className="accent-emerald-600 w-5 h-5 shrink-0" />
                  </label>

                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 cursor-pointer">
                    <div>
                      <div className="text-xs font-black text-gray-800 dark:text-gray-200">ورود واقعی به سایت فروشندگان و استخراج شماره</div>
                      <div className="text-[10px] text-gray-500">صفحه اصلی و تماس با ما را می‌خواند و شماره موبایل/واتساپ استخراج می‌کند</div>
                    </div>
                    <input type="checkbox" checked={autoInquiryDraft.crawlWebsites} onChange={(e) => setAutoInquiryDraft((prev) => ({ ...prev, crawlWebsites: e.target.checked }))} className="accent-indigo-600 w-5 h-5 shrink-0" />
                  </label>

                  <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 cursor-pointer">
                    <div>
                      <div className="text-xs font-black text-gray-800 dark:text-gray-200">حذف دیجی‌کالا / ترب / ایمالز</div>
                      <div className="text-[10px] text-gray-500">تمرکز بر وب‌سایت‌های مستقل بازرگانی‌ها و فروشگاه‌های تخصصی</div>
                    </div>
                    <input type="checkbox" checked={autoInquiryDraft.excludeAggregators} onChange={(e) => setAutoInquiryDraft((prev) => ({ ...prev, excludeAggregators: e.target.checked }))} className="accent-indigo-600 w-5 h-5 shrink-0" />
                  </label>
                </div>

                <div className="space-y-3 pt-1">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-gray-800/60 border border-indigo-200/80 dark:border-indigo-900/70 space-y-3">
                    <div className="space-y-0.5">
                      <div className="text-xs font-black text-indigo-950 dark:text-indigo-200">
                        تعیین خطوط مجاز برای استعلام خودکار خرید (سایر خطوط در حالت «فقط ایجنت شخصی» می‌مانند)
                      </div>
                      <p className="text-[10.5px] text-gray-500 leading-relaxed">
                        مشخص کنید استعلام خودکار درخواست‌های خرید فقط از یک خط خاص انجام شود، چند خط هم‌زمان ارسال کنند، یا همه ۳ خط هم‌زمان فعال باشند. خطوطی که انتخاب نشوند، کاملاً در اختیار ایجنت شخصی کاربر خود باقی می‌مانند.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[
                        {
                          id: 'single' as const,
                          title: 'فقط یک خط مشخص',
                          desc: 'بقیه خطوط فقط ایجنت شخصی'
                        },
                        {
                          id: 'selected' as const,
                          title: 'چند خط انتخابی هم‌زمان',
                          desc: 'تیک‌دارها هم‌زمان، بقیه شخصی'
                        },
                        {
                          id: 'all' as const,
                          title: 'همه خطوط هم‌زمان',
                          desc: 'ارسال موازی با کل ۳ خط'
                        }
                      ].map((opt) => {
                        const active = autoInquiryDraft.lineSelectionMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setAutoInquiryDraft((prev) => {
                                if (opt.id === 'all') {
                                  return { ...prev, lineSelectionMode: 'all', enabledLineIds: ['line_1', 'line_2', 'line_3'] };
                                }
                                if (opt.id === 'single') {
                                  const singleId = (prev.preferredLineId || prev.enabledLineIds[0] || 'line_1') as LineId;
                                  return { ...prev, lineSelectionMode: 'single', preferredLineId: singleId, enabledLineIds: [singleId] };
                                }
                                const nextList: LineId[] = prev.enabledLineIds.length > 0 ? prev.enabledLineIds : ['line_1'];
                                return { ...prev, lineSelectionMode: 'selected', enabledLineIds: nextList, preferredLineId: nextList[0] || '' };
                              });
                            }}
                            className={`p-3 rounded-xl border-2 text-right transition cursor-pointer min-h-[56px] ${
                              active
                                ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-100'
                                : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 hover:border-indigo-300'
                            }`}
                          >
                            <div className="text-xs font-black">{opt.title}</div>
                            <div className="text-[10px] opacity-80 mt-0.5">{opt.desc}</div>
                          </button>
                        );
                      })}
                    </div>

                    {autoInquiryDraft.lineSelectionMode === 'single' && (
                      <div>
                        <label className="block text-[11px] font-bold text-gray-600 dark:text-gray-300 mb-1">
                          خط اختصاصی استعلام خودکار خرید (۲ خط دیگر فقط ایجنت شخصی خواهند بود):
                        </label>
                        <select
                          value={autoInquiryDraft.preferredLineId || 'line_1'}
                          onChange={(e) => {
                            const picked = (e.target.value || 'line_1') as LineId;
                            setAutoInquiryDraft((prev) => ({
                              ...prev,
                              lineSelectionMode: 'single',
                              preferredLineId: picked,
                              enabledLineIds: [picked]
                            }));
                          }}
                          className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs"
                        >
                          {lines.map((ln) => (
                            <option key={ln.id} value={ln.id}>
                              {ln.label} ({ln.assignedUserName || 'آزاد / مدیر'})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {autoInquiryDraft.lineSelectionMode === 'selected' && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-bold text-gray-600 dark:text-gray-300">
                          خطوطی که می‌خواهید استعلام خرید را هم‌زمان انجام دهند انتخاب کنید (خطوط بدون تیک = فقط ایجنت شخصی):
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {lines.map((ln) => {
                            const checked = autoInquiryDraft.enabledLineIds.includes(ln.id);
                            return (
                              <label
                                key={ln.id}
                                className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition min-h-[48px] ${
                                  checked
                                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-100'
                                    : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-black truncate">{ln.label}</div>
                                  <div className="text-[10px] opacity-80 truncate">
                                    {checked ? 'استعلام خودکار + ایجنت' : 'فقط ایجنت شخصی'}
                                  </div>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const isOn = e.target.checked;
                                    setAutoInquiryDraft((prev) => {
                                      const next = isOn
                                        ? Array.from(new Set([...prev.enabledLineIds, ln.id])) as LineId[]
                                        : prev.enabledLineIds.filter((x) => x !== ln.id);
                                      return { ...prev, enabledLineIds: next, preferredLineId: next[0] || '' };
                                    });
                                  }}
                                  className="accent-indigo-600 w-5 h-5 shrink-0"
                                />
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1">
                      <span className="font-bold text-gray-600 dark:text-gray-300">خلاصه وضعیت:</span>
                      {lines.map((ln) => {
                        const isAuto = autoInquiryDraft.lineSelectionMode === 'all'
                          || (autoInquiryDraft.lineSelectionMode === 'single'
                            ? (autoInquiryDraft.preferredLineId || 'line_1') === ln.id
                            : autoInquiryDraft.enabledLineIds.includes(ln.id));
                        return (
                          <span
                            key={ln.id}
                            className={`px-2 py-0.5 rounded-md font-bold ${
                              isAuto
                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200'
                                : 'bg-violet-100 text-violet-800 dark:bg-violet-950/70 dark:text-violet-200'
                            }`}
                          >
                            {ln.label}: {isAuto ? 'استعلام خودکار' : 'فقط ایجنت شخصی'}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 dark:text-gray-300 mb-1">
                      حداکثر تعداد فروشنده برای ارسال در هر درخواست (۱ تا {maxSuppliersCap})
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={maxSuppliersCap}
                      value={autoInquiryDraft.maxSuppliers}
                      onChange={(e) => setAutoInquiryDraft((prev) => ({ ...prev, maxSuppliers: Math.max(1, Math.min(maxSuppliersCap, Number(e.target.value) || 4)) }))}
                      className="w-full sm:w-32 min-h-[38px] px-3 py-1.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs font-mono text-center"
                    />
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleSaveConfig}
                    disabled={busyAction === 'config'}
                    className="w-full sm:w-auto px-5 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {busyAction === 'config' ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                    ذخیره تنظیمات سراسری، ۳ خط و استعلام خودکار
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: REPLIES & AUDIT LOGS */}
      {subTab === 'LOGS' && (
        <div className="space-y-3">
          {status.canManageConfig && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 px-3.5 py-2.5 text-xs">
              <span className="font-bold text-gray-600 dark:text-gray-300">نمایش گزارش‌ها:</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => { setLogsScopeAll(false); loadAll(false, activeLineId, false); }}
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${!logsScopeAll ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  فقط {activeLine?.label}
                </button>
                <button
                  type="button"
                  onClick={() => { setLogsScopeAll(true); loadAll(false, activeLineId, true); }}
                  className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer ${logsScopeAll ? 'bg-emerald-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}
                >
                  همه ۳ خط
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Incoming Supplier Replies */}
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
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
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {r.lineLabel && (
                            <span className="px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                              {r.lineLabel}
                            </span>
                          )}
                          <span className="font-black text-emerald-700 dark:text-emerald-400">
                            {r.senderName || 'فروشنده'} <span className="font-mono text-gray-500" dir="ltr">({r.phone})</span>
                          </span>
                        </div>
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
                            {l.lineLabel && (
                              <span className="px-2 py-0.5 rounded-full font-bold bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                                {l.lineLabel}
                              </span>
                            )}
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
        </div>
      )}

      {/* TAB: BALE WEB USER SESSION & UNIFIED REPORTS */}
      {subTab === 'BALE_WEB' && (
        <BaleWebPanel canManageConfig={Boolean(status.canManageConfig)} />
      )}
    </div>
  );
};

export default PurchaseWhatsAppPanel;
