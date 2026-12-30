
import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import Layout from './components/Layout';
import Dashboard from './components/Dashboard';
import Login from './components/Login';
import PrintVoucher from './components/PrintVoucher';
import NotificationController from './components/NotificationController';
import ErrorBoundary from './components/ErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { ThemeSelectorModal, AppThemeMode } from './components/ThemeSelectorModal';
import { applyThemeAppearanceToRoot, THEME_APPEARANCE_EVENT } from './services/themeAppearance';
import { NetworkRoleSettingsModal } from './components/NetworkRoleSettingsModal';
import { SendToChatModal } from './components/SendToChatModal';
import { WorkstationDock } from './components/WorkstationDock';
import { SplitViewSelectorModal } from './components/SplitViewSelectorModal';
import { WorkstationFloatingWindow } from './components/WorkstationFloatingWindow';
import { SplitViewDragOverlay } from './components/SplitViewDragOverlay';
import { FloatingCalculator } from './components/FloatingCalculator';
import { Toaster } from 'react-hot-toast';

const CreateOrder = lazyWithRetry(() => import('./components/CreateOrder'), 'CreateOrder');
const ManageOrders = lazyWithRetry(() => import('./components/ManageOrders'), 'ManageOrders');
const ManageUsers = lazyWithRetry(() => import('./components/ManageUsers'), 'ManageUsers');
const Settings = lazyWithRetry(() => import('./components/Settings'), 'Settings');
const ChatRoom = lazyWithRetry(() => import('./components/ChatRoom'), 'ChatRoom');
const TradeModule = lazyWithRetry(() => import('./components/TradeModule'), 'TradeModule');
const CreateExitPermit = lazyWithRetry(() => import('./components/CreateExitPermit'), 'CreateExitPermit');
const ManageExitPermits = lazyWithRetry(() => import('./components/ManageExitPermits'), 'ManageExitPermits');
const WarehouseModule = lazyWithRetry(() => import('./components/WarehouseModule'), 'WarehouseModule');
const SecurityModule = lazyWithRetry(() => import('./components/SecurityModule'), 'SecurityModule');
const MeetingModule = lazyWithRetry(() => import('./components/MeetingModule'), 'MeetingModule');
const PurchaseModule = lazyWithRetry(() => import('./components/PurchaseModule'), 'PurchaseModule');
const SalesCRMModule = lazyWithRetry(() => import('./components/SalesCRMModule'), 'SalesCRMModule');
const ProductsModule = lazyWithRetry(() => import('./components/ProductsModule'), 'ProductsModule');
const Tickets = lazyWithRetry(() => import('./components/Tickets').then(m => ({ default: m.Tickets })), 'Tickets');
const KnowledgeBaseModule = lazyWithRetry(() => import('./components/KnowledgeBaseModule'), 'KnowledgeBaseModule');
const CustomerBalanceModule = lazyWithRetry(() => import('./components/CustomerBalanceModule').then(m => ({ default: m.CustomerBalanceModule })), 'CustomerBalanceModule');
const CctiConverter = lazyWithRetry(() => import('./components/CctiConverter'), 'CctiConverter');
const SayanReports = lazyWithRetry(() => import('./components/SayanReports'), 'SayanReports');
const SayanRegistrationsModule = lazyWithRetry(() => import('./components/SayanRegistrationsModule'), 'SayanRegistrationsModule');
const BarcodeToPcBridge = lazyWithRetry(() => import('./components/BarcodeToPcBridge'), 'BarcodeToPcBridge');
const SecretariatModule = lazyWithRetry(() => import('./components/SecretariatModule'), 'SecretariatModule');
const ChequeReceiptModule = lazyWithRetry(() => import('./components/ChequeReceiptModule').then(m => ({ default: m.ChequeReceiptModule })), 'ChequeReceiptModule');
const AiExecutiveCopilot = lazyWithRetry(() => import('./components/AiExecutiveCopilot').then(m => ({ default: m.AiExecutiveCopilot })), 'AiExecutiveCopilot');
const AiDocumentScannerModal = lazyWithRetry(() => import('./components/AiDocumentScannerModal').then(m => ({ default: m.AiDocumentScannerModal })), 'AiDocumentScannerModal');
const DigitalCardModule = lazyWithRetry(() => import('./components/DigitalCardModule').then(m => ({ default: m.DigitalCardModule })), 'DigitalCardModule');
const IndustrialAccountingErpModule = lazyWithRetry(() => import('./components/IndustrialAccountingErpModule').then(m => ({ default: m.IndustrialAccountingErpModule })), 'IndustrialAccountingErpModule');
const PublicBioPage = lazyWithRetry(() => import('./components/PublicBioPage').then(m => ({ default: m.PublicBioPage })), 'PublicBioPage');
const PublicCustomerSurveyPage = lazyWithRetry(() => import('./components/PublicCustomerSurveyPage').then(m => ({ default: m.PublicCustomerSurveyPage })), 'PublicCustomerSurveyPage');
const PublicLotteryChoicePage = lazyWithRetry(() => import('./components/PublicLotteryChoicePage').then(m => ({ default: m.PublicLotteryChoicePage })), 'PublicLotteryChoicePage');
const InvisiblePerformanceCenter = lazyWithRetry(() => import('./components/InvisiblePerformanceCenter').then(m => ({ default: m.InvisiblePerformanceCenter })), 'InvisiblePerformanceCenter');
import { perfTelemetry } from './services/perfTelemetry';
import { scheduleIdlePrefetch } from './services/routePrefetcher';
import { AppNavItem, getAppNavItems, getSidebarLabel } from './utils/navigationItems';
import { getOrders, getSettings, getMessages, saveSettings, getSystemAnnouncements, getGroups, getTaskGroups, getTasks, getBioLinkConfig } from './services/storageService'; 
import { getCurrentUser, getUsers, getRolePermissions, logout as authLogout, setLogoutReason, touchWebActivity, WEB_LAST_ACTIVITY_KEY, WEB_IDLE_LIMIT_MS } from './services/authService';
import { logoutGoogleWorkspace } from './services/googleWorkspaceService';
import { PaymentOrder, User, OrderStatus, UserRole, AppNotification, SystemSettings, PaymentMethod, ChatMessage, SystemAnnouncement, ChatGroup, TaskGroup, GroupTask, BioLinkConfig } from './types';
import { Loader2, Bell, X, MessageSquare, AlertTriangle, FileWarning, CreditCard, BellRing, Columns, Maximize2, Minimize2, ArrowRightLeft, Minus, ExternalLink, Calculator, Monitor, WifiOff, RefreshCw, Server } from 'lucide-react';
import { toJpeg } from 'html-to-image';
import { generateUUID, parsePersianDate, formatCurrency } from './constants';
import { apiCall, getLocalData, LS_KEYS, getServerHost, getAuthToken, getRefreshToken, setAuthToken, setRefreshToken, setServerHost, hydrateRuntimeServerHost, subscribeConnectionStatus, clearCachedAppData, refreshAccessTokenLocked, isJwtExpiredOrExpiringSoon } from './services/apiService';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { App as CapacitorApp } from '@capacitor/app'; 
import { PushNotifications } from '@capacitor/push-notifications'; 
import { LocalNotifications } from '@capacitor/local-notifications';
import { sendNotification, hasNotificationBeenShown, markNotificationAsShown, markNotificationsAsShownBatch, syncNativeShownNotifications, syncServiceWorkerShownNotifications, clearAllActiveNotifications, setupNativePushNotifications, unsubscribeFromPushNotifications, syncServiceWorkerAuth } from './services/notificationService';
import { initSSENotificationClient, disconnectSSENotificationClient } from './services/sseNotificationClient';
import { playNotificationSound, playTaskAlarmSound } from './services/soundService';
import { motion, AnimatePresence } from 'motion/react';
import { initGraphicsEngine } from './services/graphicsEngine';
import { isTauriDesktop, isElectronDesktop, isMobileApp, isWebApp, isPersistentClientApp, shouldEnforceIdleTimeout, isClientOnlyRuntime } from './utils/platformDetection';
import { parseNotificationDeepLink, mapNotificationUrlToTab as mapNotifUrlToTab } from './utils/notificationDeepLink';

const FALLBACK_BIO_CONFIG: BioLinkConfig = {
    slug: 'lepanbaft',
    companyTitle: 'شرکت تولیدی لیان بافت',
    companySubtitle: 'تولید انواع نخ پلی استر ، کش ، اسپندکس ، POY و ساپورت',
    avatarUrl: '/lepan-logo.png',
    coverUrl: '/lepan-logo.png',
    theme: 'lepan_light',
    addressText: 'تهران، بازار، خیابان خیام، پلاک ۱۲۰ / کارخانه: جاده قدیم قم، شهرک صنعتی',
    blocks: []
};

// Keep-Alive wrapper for Industrial ERP so switching to Organizational Management and back is 0ms instant without unmounting or re-hydrating
const IndustrialErpKeepAlivePane = React.memo<{ isActive: boolean; children: React.ReactNode }>(
  ({ isActive, children }) => (
    <div className={isActive ? 'flex-1 flex flex-col w-full min-h-0 h-full overflow-hidden page-transition' : 'hidden'}>
      {children}
    </div>
  ),
  (prev, next) => !prev.isActive && !next.isActive
);

function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<SystemSettings | undefined>(() => {
    try {
      const cached = getLocalData<SystemSettings | undefined>(LS_KEYS.SETTINGS, undefined);
      return cached && typeof cached === 'object' ? cached : undefined;
    } catch {
      return undefined;
    }
  });

  // Memoized user navigation items strictly derived from user role permissions
  const allowedNavItems = useMemo(() => {
    return getAppNavItems(currentUser, settings || null);
  }, [currentUser, settings]);
  const [activeTab, setActiveTabState] = useState<string>(() => {
    try {
      if (typeof window !== 'undefined' && window.location.hash) {
        const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
        if (rawHash && rawHash !== 'dashboard') {
          return rawHash;
        }
      }
    } catch {}
    return 'dashboard';
  });
  const [tabHistory, setTabHistory] = useState<string[]>(() => {
    try {
      if (typeof window !== 'undefined' && window.location.hash) {
        const rawHash = window.location.hash.replace(/^#\/?/, '').trim();
        if (rawHash && rawHash !== 'dashboard') {
          return ['dashboard', rawHash];
        }
      }
    } catch {}
    return ['dashboard'];
  });
  const [directChatTarget, setDirectChatTarget] = useState<{ type: 'private' | 'group' | 'public' | 'task_group' | 'system', id: string, taskId?: string } | null>(null);
  const [activeChatChannel, setActiveChatChannel] = useState<{ type: 'public' | 'private' | 'group' | 'task_group' | 'system', id: string | null } | null>(null);
  const [showAiScannerModal, setShowAiScannerModal] = useState(false);
  const [globalSendToChat, setGlobalSendToChat] = useState<{
    isOpen: boolean;
    attachment?: { fileName: string; url: string };
    attachmentPromise?: Promise<{ fileName: string; url: string } | null>;
    isGeneratingAttachment?: boolean;
    defaultMessage?: string;
    title?: string;
  }>({ isOpen: false });

  // Multi-window & Split-view Workstation State
  const [secondaryTab, setSecondaryTab] = useState<string | null>(() => {
    try {
      return localStorage.getItem('app_secondary_tab') || null;
    } catch {
      return null;
    }
  });
  const [splitRatio, setSplitRatio] = useState<'50-50' | '60-40' | '40-60'>('50-50');
  const [isSplitSelectorOpen, setIsSplitSelectorOpen] = useState(false);
  const [openWorkstationTabs, setOpenWorkstationTabs] = useState<string[]>(['dashboard']);
  const [floatingTab, setFloatingTab] = useState<string | null>(null);
  const [isFloatingMinimized, setIsFloatingMinimized] = useState(false);
  const [mobileActiveSplitPane, setMobileActiveSplitPane] = useState<'primary' | 'secondary'>('primary');

  // Floating Calculator State
  const [isCalculatorOpen, setIsCalculatorOpen] = useState(false);
  const [isCalculatorMinimized, setIsCalculatorMinimized] = useState(false);
  // Defer mounting the heavy ChatRoom bundle (575KB) until the user opens Chat at least once
  const [hasVisitedChat, setHasVisitedChat] = useState<boolean>(() => activeTab === 'chat');
  useEffect(() => {
    if (!hasVisitedChat && (activeTab === 'chat' || secondaryTab === 'chat' || floatingTab === 'chat')) {
      setHasVisitedChat(true);
    }
  }, [hasVisitedChat, activeTab, secondaryTab, floatingTab]);

  // Keep Industrial ERP mounted after first visit so navigating back from Dashboard/Tasks/Chat is 0ms instant without reloading
  const [hasVisitedIndustrialErp, setHasVisitedIndustrialErp] = useState<boolean>(() => activeTab === 'industrial-erp');
  useEffect(() => {
    if (!hasVisitedIndustrialErp && activeTab === 'industrial-erp') {
      setHasVisitedIndustrialErp(true);
    }
  }, [hasVisitedIndustrialErp, activeTab]);

  // Keep frequent ERP/CRM/Sayan/Performance modules mounted after first visit for zero-flicker state preservation
  const [visitedKeepAliveTabs, setVisitedKeepAliveTabs] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    if (activeTab === 'manage' || activeTab === 'manage-orders') initial.manage = true;
    if (activeTab === 'sales') initial.sales = true;
    if (activeTab === 'sayan') initial.sayan = true;
    if (activeTab === 'performance') initial.performance = true;
    return initial;
  });
  useEffect(() => {
    const key = activeTab === 'manage-orders' ? 'manage' : activeTab;
    if (key === 'manage' || key === 'sales' || key === 'sayan' || key === 'performance') {
      setVisitedKeepAliveTabs((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
    }
  }, [activeTab]);

  // Listen to zero-reload fiscal year switches dispatched by Layout
  useEffect(() => {
    const onFiscalYearChanged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.settings) {
        setSettings(detail.settings);
        const match = detail.settings.fiscalYears?.find((fy: any) => fy.id === detail.fiscalYearId);
        if (match?.label) setFinancialYearState(match.label);
      }
      void loadData(true);
    };
    window.addEventListener('APP_FISCAL_YEAR_CHANGED', onFiscalYearChanged);
    return () => window.removeEventListener('APP_FISCAL_YEAR_CHANGED', onFiscalYearChanged);
  }, []);

  // Helper to determine if current URL is a public bio / digital card page
  
  // Helper to determine if current URL is a public customer survey page
  const checkIsPublicSurveyRoute = (): boolean => {
    try {
      const rawHash = (window.location.hash || '').toLowerCase();
      const rawPath = (window.location.pathname || '').toLowerCase();
      const rawSearch = (window.location.search || '').toLowerCase();
      return (
        rawHash.startsWith('#customer-survey') ||
        rawHash.startsWith('#survey') ||
        rawPath.startsWith('/survey') ||
        rawSearch.includes('customer-survey') ||
        rawSearch.includes('survey=')
      );
    } catch {
      return false;
    }
  };

  const checkIsPublicBioRoute = (): boolean => {
    try {
      const rawHash = (window.location.hash || '').toLowerCase();
      const rawPath = (window.location.pathname || '').toLowerCase();
      const rawSearch = (window.location.search || '').toLowerCase();
      return (
        rawHash.startsWith('#p/') ||
        rawHash.startsWith('#/p/') ||
        rawHash === '#p' ||
        rawPath.startsWith('/p/') ||
        rawSearch.includes('p=') ||
        rawSearch.includes('public_bio') ||
        rawHash.includes('bio') ||
        rawHash.includes('lepanlink')
      );
    } catch {
      return false;
    }
  };

  const checkIsPublicLotteryRoute = (): boolean => {
    try {
      const rawHash = (window.location.hash || '').toLowerCase();
      const rawPath = (window.location.pathname || '').toLowerCase();
      const rawSearch = (window.location.search || '').toLowerCase();
      return (
        rawHash.startsWith('#lottery') ||
        rawHash.startsWith('#/lottery') ||
        rawPath.startsWith('/lottery') ||
        rawSearch.includes('lottery=')
      );
    } catch {
      return false;
    }
  };

  // Public Bio / QR Code Card Public Page View State
  const [isPublicBioView, setIsPublicBioView] = useState<boolean>(() => checkIsPublicBioRoute());
  const [isPublicSurveyView, setIsPublicSurveyView] = useState<boolean>(() => checkIsPublicSurveyRoute());
  const [isPublicLotteryView, setIsPublicLotteryView] = useState<boolean>(() => checkIsPublicLotteryRoute());
  const [publicBioConfig, setPublicBioConfig] = useState<BioLinkConfig | null>(null);

  const activeTabRef = useRef(activeTab);
  const tabHistoryRef = useRef(tabHistory);
  const customBackRef = useRef<(() => void) | null>(null);
  const lastBackTimestampRef = useRef<number>(0);
  const currentUserRef = useRef<User | null>(currentUser);
  const appGroupsRef = useRef<ChatGroup[]>([]);
  const appTaskGroupsRef = useRef<TaskGroup[]>([]);
  const appUsersRef = useRef<User[]>([]);
  const activeChatChannelRef = useRef<{ type: 'public' | 'private' | 'group' | 'task_group' | 'system', id: string | null } | null>(null);
  const pendingNotificationUrlRef = useRef<string | null>(null);
  const pendingNotificationPayloadRef = useRef<{ url?: string; title?: string; body?: string; extra?: any } | null>(null);
  const lastHandledTapRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  useEffect(() => {
    // Launch Zero-Lag Hybrid Graphics Pipeline (GPU Compositor + Server Offload)
    initGraphicsEngine();

    const registerBack = (e: any) => { customBackRef.current = e.detail; };
    const unregisterBack = () => { customBackRef.current = null; };
    window.addEventListener('REGISTER_BACK_ACTION', registerBack);
    window.addEventListener('UNREGISTER_BACK_ACTION', unregisterBack);

    const handleOpenSendToChat = (e: any) => {
      if (e?.detail) {
        setGlobalSendToChat({
          isOpen: true,
          attachment: e.detail.attachment,
          attachmentPromise: e.detail.attachmentPromise,
          isGeneratingAttachment: Boolean(e.detail.isGeneratingAttachment && !e.detail.attachment),
          defaultMessage: e.detail.defaultMessage || '',
          title: e.detail.title || 'ارسال به گفتگوی سازمانی'
        });
      }
    };

    const handleAttachmentReady = (e: any) => {
      if (e?.detail?.attachment) {
        setGlobalSendToChat(prev => ({
          ...prev,
          attachment: e.detail.attachment,
          isGeneratingAttachment: false
        }));
      }
    };

    window.addEventListener('app_open_send_to_chat', handleOpenSendToChat);
    window.addEventListener('app_send_to_chat_attachment_ready', handleAttachmentReady);

    return () => {
        window.removeEventListener('REGISTER_BACK_ACTION', registerBack);
        window.removeEventListener('UNREGISTER_BACK_ACTION', unregisterBack);
        window.removeEventListener('app_open_send_to_chat', handleOpenSendToChat);
        window.removeEventListener('app_send_to_chat_attachment_ready', handleAttachmentReady);
    }
  }, []);

  useEffect(() => {
      activeTabRef.current = activeTab;
      tabHistoryRef.current = tabHistory;
  }, [activeTab, tabHistory]);


  useEffect(() => {
      activeChatChannelRef.current = activeChatChannel;
  }, [activeChatChannel]);

  const mapNotificationUrlToTab = (url: string | undefined): string | null => {
      return mapNotifUrlToTab(url);
  };

  const dispatchTimedDeepLinkEvent = (eventName: string, detail: any) => {
      try {
          window.dispatchEvent(new CustomEvent(eventName, { detail }));
      } catch (_) {}
      setTimeout(() => {
          try { window.dispatchEvent(new CustomEvent(eventName, { detail })); } catch (_) {}
      }, 150);
      setTimeout(() => {
          try { window.dispatchEvent(new CustomEvent(eventName, { detail })); } catch (_) {}
      }, 450);
      setTimeout(() => {
          try { window.dispatchEvent(new CustomEvent(eventName, { detail })); } catch (_) {}
      }, 950);
  };

  const readNativePendingNotificationPayload = (): { url: string; title?: string; body?: string } | null => {
      try {
          const dlkamBridge = (window as any).DlkamAndroid;
          if (!dlkamBridge) return null;
          if (typeof dlkamBridge.consumePendingNotificationPayload === 'function') {
              const rawJson = dlkamBridge.consumePendingNotificationPayload();
              if (rawJson && typeof rawJson === 'string') {
                  try {
                      const parsedPayload = JSON.parse(rawJson);
                      if (parsedPayload && (parsedPayload.url || parsedPayload.title || parsedPayload.body)) {
                          return {
                              url: parsedPayload.url || '',
                              title: parsedPayload.title || undefined,
                              body: parsedPayload.body || undefined
                          };
                      }
                  } catch {
                      return { url: rawJson };
                  }
              }
          }
          if (typeof dlkamBridge.consumePendingNotificationUrl === 'function') {
              const rawUrl = dlkamBridge.consumePendingNotificationUrl();
              if (rawUrl) return { url: rawUrl };
          }
      } catch (_) {}
      return null;
  };

  const navigateFromNotificationUrl = (
      rawUrl: string | undefined,
      notifTitle?: string,
      notifBody?: string,
      extraData?: Record<string, any> | null
  ) => {
      const cleanRawUrl = (rawUrl || '').trim();
      const hasContext = Boolean(cleanRawUrl || notifTitle || notifBody || (extraData && Object.keys(extraData).length > 0));
      if (!hasContext) return;

      const stripMetaParams = (u: string) =>
          u.replace(/([?&])_(nt|nb)=[^&]*/g, '').replace(/[?&]$/, '');
      const baseDedupeUrl = stripMetaParams(cleanRawUrl);
      const dedupeKey = `${baseDedupeUrl}|${extraData?.id || ''}`;
      const now = Date.now();
      if (baseDedupeUrl && lastHandledTapRef.current.key === dedupeKey && now - lastHandledTapRef.current.at < 700) {
          return;
      }
      lastHandledTapRef.current = { key: dedupeKey, at: now };

      if (!currentUserRef.current) {
          pendingNotificationUrlRef.current = cleanRawUrl || 'pending';
          pendingNotificationPayloadRef.current = {
              url: cleanRawUrl,
              title: notifTitle,
              body: notifBody,
              extra: extraData
          };
          return;
      }

      const parsed = parseNotificationDeepLink(cleanRawUrl, notifTitle, notifBody, extraData);

      // Ensure mobile split view switches to primary pane where notification targets open
      setMobileActiveSplitPane('primary');
      if (floatingTab) {
          setFloatingTab(null);
      }

      if (parsed.pv) {
          const pvLower = parsed.pv.trim().toLowerCase();
          const matchedUser =
              appUsersRef.current.find(u => u.username?.trim().toLowerCase() === pvLower) ||
              appUsersRef.current.find(u => u.fullName?.trim().toLowerCase() === pvLower) ||
              appUsersRef.current.find(u => u.fullName?.trim().toLowerCase().includes(pvLower));
          const resolvedPv = matchedUser?.username || parsed.pv.trim();
          const chatTarget = { type: 'private' as const, id: resolvedPv };
          setDirectChatTarget(chatTarget);
          setActiveTab('chat');
          try { window.dispatchEvent(new CustomEvent('DLKAM_OPEN_DIRECT_CHAT', { detail: chatTarget })); } catch (_) {}
      } else if (parsed.group) {
          const isTaskGrp = Boolean(parsed.task) || appTaskGroupsRef.current.some(g => g.id === parsed.group);
          const chatTarget = {
              type: (isTaskGrp ? 'task_group' : 'group') as 'task_group' | 'group',
              id: parsed.group,
              taskId: parsed.task || undefined
          };
          setDirectChatTarget(chatTarget);
          setActiveTab('chat');
          try { window.dispatchEvent(new CustomEvent('DLKAM_OPEN_DIRECT_CHAT', { detail: chatTarget })); } catch (_) {}
      } else if (parsed.groupNameHint) {
          const hintLower = parsed.groupNameHint.trim().toLowerCase();
          const matchedGrp = appGroupsRef.current.find(g => g.name?.trim().toLowerCase() === hintLower);
          const matchedTaskGrp = appTaskGroupsRef.current.find(g => g.name?.trim().toLowerCase() === hintLower);
          const chatTarget = matchedTaskGrp
              ? { type: 'task_group' as const, id: matchedTaskGrp.id }
              : matchedGrp
                  ? { type: 'group' as const, id: matchedGrp.id }
                  : { type: 'group' as const, id: parsed.groupNameHint.trim() };
          setDirectChatTarget(chatTarget);
          setActiveTab('chat');
          try { window.dispatchEvent(new CustomEvent('DLKAM_OPEN_DIRECT_CHAT', { detail: chatTarget })); } catch (_) {}
      } else if (parsed.task) {
          const chatTarget = { type: 'task_group' as const, id: '', taskId: parsed.task };
          setDirectChatTarget(chatTarget);
          setActiveTab('chat');
          try { window.dispatchEvent(new CustomEvent('DLKAM_OPEN_DIRECT_CHAT', { detail: chatTarget })); } catch (_) {}
      } else if (parsed.tab === 'chat') {
          const chatTarget = { type: 'public' as const, id: 'public' };
          setDirectChatTarget(chatTarget);
          setActiveTab('chat');
          try { window.dispatchEvent(new CustomEvent('DLKAM_OPEN_DIRECT_CHAT', { detail: chatTarget })); } catch (_) {}
      } else if (parsed.tab) {
          setActiveTab(parsed.tab);
          if (parsed.tab !== 'warehouse') setWarehouseInitialTab('dashboard');
          if (parsed.tab !== 'manage-exit') setExitPermitStatusFilter(null);
          if (parsed.tab !== 'manage') setDashboardStatusFilter(null);
          if (parsed.tab !== 'purchase') setPurchaseInitialTab('REQUESTS');
      }

      if (parsed.task) {
          dispatchTimedDeepLinkEvent('OPEN_TASK_DETAILS', { taskId: parsed.task });
      }
      if (parsed.exitStatus === 'pending') setExitPermitStatusFilter('pending');
      if (parsed.filterStatus) setDashboardStatusFilter(parsed.filterStatus);
      if (parsed.filter && parsed.tab === 'warehouse') setWarehouseInitialTab('approvals');

      // 1. Meeting Minutes (صورتجلسه) item deep-link
      if (parsed.meetingId || parsed.meetingNumber) {
          const payload = {
              meetingId: parsed.meetingId,
              meetingNumber: parsed.meetingNumber,
              at: now
          };
          try { sessionStorage.setItem('pending_meeting_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_MEETING_RECORD', payload);
      }

      // 2. Payment Order (دستور پرداخت) item deep-link
      if (parsed.orderId || parsed.trackingNumber) {
          setDashboardStatusFilter(null);
          const payload = {
              orderId: parsed.orderId,
              trackingNumber: parsed.trackingNumber,
              at: now
          };
          try { sessionStorage.setItem('pending_payment_order_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_PAYMENT_ORDER', payload);
      }

      // 3. Exit Permit (مجوز خروج / حواله خروج) item deep-link
      if (parsed.permitId || parsed.permitNumber) {
          setExitPermitStatusFilter(null);
          const payload = {
              permitId: parsed.permitId,
              permitNumber: parsed.permitNumber,
              at: now
          };
          try { sessionStorage.setItem('pending_exit_permit_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_EXIT_PERMIT', payload);
      }

      // 4. Purchase Request (درخواست خرید) item deep-link
      if (parsed.requestId || parsed.requestNumber) {
          setPurchaseInitialTab('REQUESTS');
          const payload = {
              requestId: parsed.requestId || parsed.requestNumber,
              requestNumber: parsed.requestNumber,
              subTab: parsed.subTab || 'comments',
              at: now
          };
          try { sessionStorage.setItem('pending_purchase_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_PURCHASE_REQUEST_DETAILS', payload);
      }

      // 5. Secretariat Letter (دبیرخانه / نامه) item deep-link
      if (parsed.letterId || parsed.letterNumber) {
          const payload = {
              letterId: parsed.letterId,
              letterNumber: parsed.letterNumber,
              at: now
          };
          try { sessionStorage.setItem('pending_secretariat_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_SECRETARIAT_LETTER', payload);
      }

      // 6. Warehouse Bijak / Transaction (انبار / بیجک) item deep-link
      if (parsed.txId || parsed.txNumber) {
          const payload = {
              txId: parsed.txId,
              txNumber: parsed.txNumber,
              at: now
          };
          try { sessionStorage.setItem('pending_warehouse_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_WAREHOUSE_TX', payload);
      }

      // 7. Trade Dossier (بازرگانی) item deep-link
      if (parsed.tradeId) {
          const payload = {
              recordId: parsed.tradeId,
              id: parsed.tradeId,
              at: now
          };
          try { sessionStorage.setItem('pending_trade_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_TRADE_RECORD', payload);
      }

      // 8. Support Ticket (تیکت) item deep-link
      if (parsed.ticketId) {
          const payload = {
              ticketId: parsed.ticketId,
              at: now
          };
          try { sessionStorage.setItem('pending_ticket_deep_link', JSON.stringify(payload)); } catch {}
          dispatchTimedDeepLinkEvent('OPEN_TICKET_RECORD', payload);
      }

      // Trigger background refresh so newly created server records are immediately available
      try { loadData(true); } catch (_) {}
  };

  useEffect(() => {
      currentUserRef.current = currentUser;
      if (currentUser) {
          // Consume any cold-start native Android notification intent URL once session is ready
          try {
              const nativePayload = readNativePendingNotificationPayload();
              const queuedPayload = pendingNotificationPayloadRef.current;
              const queuedUrl =
                  (queuedPayload?.url) ||
                  (pendingNotificationUrlRef.current && pendingNotificationUrlRef.current !== 'pending' ? pendingNotificationUrlRef.current : '') ||
                  nativePayload?.url ||
                  '';
              const queuedTitle = queuedPayload?.title || nativePayload?.title;
              const queuedBody = queuedPayload?.body || nativePayload?.body;
              if (queuedUrl || queuedPayload || nativePayload) {
                  pendingNotificationUrlRef.current = null;
                  pendingNotificationPayloadRef.current = null;
                  setTimeout(() => {
                      navigateFromNotificationUrl(
                          queuedUrl,
                          queuedTitle,
                          queuedBody,
                          queuedPayload?.extra
                      );
                  }, 60);
              }
          } catch (_) {}
      }
      if (currentUser) {
          scheduleIdlePrefetch(['manage', 'sales', 'sayan', 'industrial-erp', 'warehouse', 'performance']);
      }
  }, [currentUser]);

  const setActiveTab = (tab: string, addToHistory = true) => {
      setOpenWorkstationTabs(prev => prev.includes(tab) ? prev : [...prev, tab]);

      if (tab === secondaryTab) {
        setSecondaryTab(null);
        localStorage.removeItem('app_secondary_tab');
      }

      if (tab === floatingTab) {
        setFloatingTab(null);
      }

      if (tab === activeTabRef.current) return;
      
      // Clear custom back ref when changing tab to avoid leaks
      customBackRef.current = null;
      const navStartedAt = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      setActiveTabState(tab);
      if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
              const navEnd = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
              perfTelemetry.recordNavigation(tab, navEnd - navStartedAt);
          });
      }
      if (addToHistory) {
          setTabHistory(prev => {
              if (prev[prev.length - 1] === tab) return prev;
              return [...prev.slice(-14), tab]; // Keep last 15
          });
          
          // Browser history support
          const hash = `#${tab}`;
          if (window.location.hash !== hash) {
              try {
                  window.history.pushState({ tab }, '', hash);
              } catch (e) {
                  window.location.hash = hash;
              }
          }
      }
  };

  const handleSwapSplitPanes = () => {
    if (!secondaryTab) return;
    const oldPrimary = activeTab;
    const oldSecondary = secondaryTab;
    setActiveTabState(oldSecondary);
    setSecondaryTab(oldPrimary);
    localStorage.setItem('app_secondary_tab', oldPrimary);
  };

  const handleCloseSecondaryTab = () => {
    setSecondaryTab(null);
    localStorage.removeItem('app_secondary_tab');
  };

  const handleSelectSecondaryTab = (tabId: string) => {
    if (!tabId || tabId === activeTab) {
      handleCloseSecondaryTab();
      return;
    }
    // Prevent unauthorized tab opening in Split View
    if (allowedNavItems.length > 0 && !allowedNavItems.some(i => i.id === tabId)) {
      return;
    }
    setSecondaryTab(tabId);
    setOpenWorkstationTabs(prev => prev.includes(tabId) ? prev : [...prev, tabId]);
    localStorage.setItem('app_secondary_tab', tabId);
    setMobileActiveSplitPane('secondary');
  };

  const handleDropToSplitLeft = (tabId: string) => {
    if (!tabId) return;
    if (allowedNavItems.length > 0 && !allowedNavItems.some(i => i.id === tabId)) {
      return;
    }

    if (tabId === activeTab) {
      // User dragged current active tab into split pane
      if (secondaryTab && secondaryTab !== tabId) {
        // Swap primary and secondary
        const oldActive = activeTab;
        const oldSecondary = secondaryTab;
        setActiveTab(oldSecondary);
        setSecondaryTab(oldActive);
        localStorage.setItem('app_secondary_tab', oldActive);
        setMobileActiveSplitPane('secondary');
      } else {
        // Split with another open tab or allow selecting
        const candidate = openWorkstationTabs.find(t => t !== tabId && allowedNavItems.some(i => i.id === t))
          || allowedNavItems.find(i => i.id !== tabId)?.id;
        if (candidate) {
          setActiveTab(candidate);
          setSecondaryTab(tabId);
          localStorage.setItem('app_secondary_tab', tabId);
          setOpenWorkstationTabs(prev => prev.includes(candidate) ? prev : [...prev, candidate]);
          setMobileActiveSplitPane('secondary');
        } else {
          setIsSplitSelectorOpen(true);
        }
      }
    } else {
      handleSelectSecondaryTab(tabId);
    }
  };

  const handleDropToSplitRight = (tabId: string) => {
    if (!tabId) return;
    if (allowedNavItems.length > 0 && !allowedNavItems.some(i => i.id === tabId)) {
      return;
    }

    if (tabId === secondaryTab) {
      // Secondary tab dragged to right (primary) -> swap
      const oldActive = activeTab;
      setActiveTab(tabId);
      setSecondaryTab(oldActive);
      localStorage.setItem('app_secondary_tab', oldActive);
      setMobileActiveSplitPane('primary');
    } else {
      setActiveTab(tabId);
      setOpenWorkstationTabs(prev => prev.includes(tabId) ? prev : [...prev, tabId]);
      setMobileActiveSplitPane('primary');
    }
  };

  const handleDropToFloat = (tabId: string) => {
    if (!tabId) return;
    if (allowedNavItems.length > 0 && !allowedNavItems.some(i => i.id === tabId)) return;
    if (tabId === secondaryTab) {
      handleCloseSecondaryTab();
    }
    handlePopOutFloating(tabId);
  };

  // Security guard: Ensure activeTab, secondaryTab, floatingTab and open tabs are strictly permitted
  useEffect(() => {
    if (!currentUser || allowedNavItems.length === 0) return;
    const allowedSet = new Set(allowedNavItems.map(i => i.id));

    if (secondaryTab && !allowedSet.has(secondaryTab)) {
      handleCloseSecondaryTab();
    }

    if (floatingTab && !allowedSet.has(floatingTab)) {
      handleCloseFloating();
    }

    if (activeTab && !allowedSet.has(activeTab)) {
      const fallbackTab = allowedSet.has('dashboard') ? 'dashboard' : allowedNavItems[0]?.id || 'dashboard';
      setActiveTab(fallbackTab);
    }

    setOpenWorkstationTabs(prev => {
      const filtered = prev.filter(t => allowedSet.has(t));
      return filtered.length > 0 ? filtered : ['dashboard'];
    });
  }, [currentUser?.username, currentUser?.role, allowedNavItems]);

  const handlePopOutFloating = (tabId: string) => {
    setFloatingTab(tabId);
    setIsFloatingMinimized(false);
    if (secondaryTab === tabId) {
      handleCloseSecondaryTab();
    }
  };

  const handleCloseFloating = () => {
    setFloatingTab(null);
    setIsFloatingMinimized(false);
  };

  const handleCloseWorkstationTab = (tabId: string) => {
    setOpenWorkstationTabs(prev => prev.filter(t => t !== tabId));
    if (secondaryTab === tabId) {
      handleCloseSecondaryTab();
    }
    if (floatingTab === tabId) {
      handleCloseFloating();
    }
    if (activeTab === tabId) {
      const remaining = openWorkstationTabs.filter(t => t !== tabId);
      setActiveTab(remaining.length > 0 ? remaining[remaining.length - 1] : 'dashboard');
    }
  };

  const goBack = (isPopState: boolean = false) => {
      // 0. Debounce duplicate rapid invocations (e.g. Capacitor backButton + browser popstate firing within 350ms)
      const now = Date.now();
      if (now - lastBackTimestampRef.current < 350) {
          return true;
      }
      lastBackTimestampRef.current = now;

      // 1. Registered custom handler (e.g. viewer open, sub-dialogs)
      if (customBackRef.current) {
          try {
              customBackRef.current();
              return true;
          } catch (e) {
              console.warn('Error in custom back handler:', e);
          }
      }
      
      // 2. Modals and drawers check (close top-most open modal/drawer first)
      const mobileDrawerEl = document.querySelector('[data-mobile-menu-drawer="true"]') as HTMLElement | null;
      if (mobileDrawerEl) {
          const drawerStyle = window.getComputedStyle(mobileDrawerEl);
          if (drawerStyle.display !== 'none' && drawerStyle.visibility !== 'hidden' && drawerStyle.opacity !== '0') {
              window.dispatchEvent(new CustomEvent('CLOSE_MOBILE_MENU'));
              setTimeout(() => window.dispatchEvent(new CustomEvent('APP_MODAL_CHECK')), 60);
              setTimeout(() => window.dispatchEvent(new CustomEvent('APP_MODAL_CHECK')), 260);
              return true;
          }
      }

      const activeModals = Array.from(
          document.querySelectorAll('.fixed.inset-0:not(.pointer-events-none):not(.invisible):not(.opacity-0), [role="dialog"], .notification-dropdown-container, .glass-panel.fixed:not(.pointer-events-none):not(.bottom-nav-bar), .modal-active')
      ).filter(el => {
          const style = window.getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' && !el.classList.contains('pointer-events-none');
      });

      if (activeModals.length > 0) {
          const lastModal = activeModals[activeModals.length - 1];
          const closeBtn = lastModal.querySelector('[data-close-modal="true"], [data-close-announcement="true"], .modal-close-btn, [aria-label="بستن"], button[onClick]') as HTMLElement;
          if (closeBtn) {
              closeBtn.click();
          } else {
              // Brute force click the first button that looks like a close/cancel
              const fallbackBtn = Array.from(lastModal.querySelectorAll('button')).find(btn => {
                  const txt = (btn.textContent || '').trim();
                  const hasCloseIcon = btn.querySelector('.lucide-x, .lucide-x-circle, .lucide-chevron-right, .lucide-arrow-right');
                  const hasRedText = btn.className.includes('red');
                  return txt.includes('بستن') || txt.includes('انصراف') || txt.includes('✕') || hasCloseIcon || hasRedText;
              }) as HTMLElement;
              
              if (fallbackBtn) {
                  fallbackBtn.click();
              } else {
                   window.dispatchEvent(new CustomEvent('CLOSE_ACTIVE_MODALS'));
              }
          }
          setTimeout(() => window.dispatchEvent(new CustomEvent('APP_MODAL_CHECK')), 60);
          setTimeout(() => window.dispatchEvent(new CustomEvent('APP_MODAL_CHECK')), 260);
          return true;
      }

      // 3. Sub-view / Detail view check inside active module (e.g. Trade record detail, Purchase request detail)
      const subviewBackBtn = document.querySelector('button[data-subtab-back="true"], button[data-module-back="true"], .subtab-back-btn') as HTMLElement;
      if (subviewBackBtn) {
          const style = window.getComputedStyle(subviewBackBtn);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
              subviewBackBtn.click();
              return true;
          }
      }

      // 4. Tab history back (pop exactly ONE tab step)
      if (tabHistoryRef.current.length > 1) {
          setTabHistory(prev => {
              if (prev.length <= 1) return prev;
              const newHist = [...prev];
              newHist.pop();
              const prevTab = newHist[newHist.length - 1];
              setActiveTabState(prevTab);
              safeReplaceState({ tab: prevTab }, '', `#${prevTab}`);
              return newHist;
          });
          return true;
      }

      // 5. Force back to dashboard if not at dashboard
      if (activeTabRef.current !== 'dashboard') {
          setActiveTab('dashboard', false);
          activeTabRef.current = 'dashboard';
          return true;
      }

      return false; // Let native behavior handle exit
  };

  const safePushState = (state: any, title: string, url: string) => {
    try { window.history.pushState(state, title, url); } catch (e) { window.location.hash = url; }
  };
  
  const safeReplaceState = (state: any, title: string, url: string) => {
    try { window.history.replaceState(state, title, url); } catch (e) { window.location.hash = url; }
  };
  const [financialYear, setFinancialYearState] = useState<string>(new Date().toLocaleDateString('fa-IR-u-nu-latn').split('/')[0]);
  const [theme, setTheme] = useState<string>(() => localStorage.getItem('theme') || 'light-aurora');
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => localStorage.getItem('app_dark_mode') === 'true');
  const [showThemeModal, setShowThemeModal] = useState(false);
  const [showNetworkRoleModal, setShowNetworkRoleModal] = useState<boolean>(false);

  useEffect(() => {
    // Android APK, Windows Tauri Client, and Windows Electron Client ALWAYS default to Client mode (https://dlkam.ir)
    if (isClientOnlyRuntime()) {
      try {
        if (localStorage.getItem('sayan_network_role') !== 'Client') {
          localStorage.setItem('sayan_network_role', 'Client');
        }
      } catch {}
    }
    const handleOpenRoleModal = () => setShowNetworkRoleModal(true);
    window.addEventListener('open-network-role-settings', handleOpenRoleModal);
    return () => window.removeEventListener('open-network-role-settings', handleOpenRoleModal);
  }, []);

  const DARK_SIGNATURE_THEMES = ['theme-frosted-lime', 'theme-gold-noir', 'theme-bento'];

  const applyThemeToRoot = (themeName: string, dark: boolean) => {
    const root = document.documentElement;
    root.classList.remove(
      'dark',
      'light-aurora',
      'theme-light-aurora',
      'theme-bento',
      'theme-claymorphism',
      'theme-skeuomorphism',
      'theme-minimalism',
      'theme-maximalism',
      'theme-gold-noir',
      'theme-frosted-lime'
    );
    const normalizedThemeClass = themeName === 'light-aurora' ? 'theme-light-aurora' : themeName;
    if (normalizedThemeClass && normalizedThemeClass !== 'light') {
      root.classList.add(normalizedThemeClass);
    }
    if (dark) {
      root.classList.add('dark');
    }
    applyThemeAppearanceToRoot(undefined, {
      isDarkMode: dark,
      lowSpecMode: root.classList.contains('low-spec-mode'),
    });
  };

  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'light-aurora';
    let savedDark = localStorage.getItem('app_dark_mode') === 'true';
    // Dark-signature themes open in their signature dark mode by default unless user explicitly switched to light for that theme
    if (DARK_SIGNATURE_THEMES.includes(savedTheme) && !savedDark && localStorage.getItem('app_theme_light_override') !== savedTheme) {
      savedDark = true;
      localStorage.setItem('app_dark_mode', 'true');
    }
    setTheme(savedTheme);
    setIsDarkMode(savedDark);
    applyThemeToRoot(savedTheme, savedDark);
  }, []);

  useEffect(() => {
    const handleBgChange = () => {
      // Just notify components of background change without forcing light theme override
    };
    const handleAppearanceOrPerfSync = () => {
      applyThemeAppearanceToRoot(undefined, {
        isDarkMode: document.documentElement.classList.contains('dark'),
        lowSpecMode: document.documentElement.classList.contains('low-spec-mode'),
      });
    };

    handleBgChange();
    window.addEventListener('APP_THEME_BG_CHANGED', handleBgChange);
    window.addEventListener('APP_LOW_SPEC_MODE_CHANGED', handleAppearanceOrPerfSync);
    window.addEventListener(THEME_APPEARANCE_EVENT, handleAppearanceOrPerfSync);
    return () => {
      window.removeEventListener('APP_THEME_BG_CHANGED', handleBgChange);
      window.removeEventListener('APP_LOW_SPEC_MODE_CHANGED', handleAppearanceOrPerfSync);
      window.removeEventListener(THEME_APPEARANCE_EVENT, handleAppearanceOrPerfSync);
    };
  }, []);

  const toggleTheme = () => {
    setShowThemeModal(true);
  };

  const handleToggleDarkMode = () => {
    setIsDarkMode(prev => {
      const next = !prev;
      localStorage.setItem('app_dark_mode', next ? 'true' : 'false');
      if (DARK_SIGNATURE_THEMES.includes(theme)) {
        if (!next) {
          localStorage.setItem('app_theme_light_override', theme);
        } else {
          localStorage.removeItem('app_theme_light_override');
        }
      }
      applyThemeToRoot(theme, next);
      return next;
    });
  };

  const handleSelectTheme = (newTheme: AppThemeMode) => {
    setTheme(newTheme);
    localStorage.setItem('theme', newTheme);
    if (DARK_SIGNATURE_THEMES.includes(newTheme)) {
      localStorage.removeItem('app_theme_light_override');
      localStorage.setItem('app_dark_mode', 'true');
      setIsDarkMode(true);
      applyThemeToRoot(newTheme, true);
    } else {
      applyThemeToRoot(newTheme, isDarkMode);
    }
  };
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [appGroups, setAppGroups] = useState<ChatGroup[]>([]);
  const [appTaskGroups, setAppTaskGroups] = useState<TaskGroup[]>([]);
  const [appUsers, setAppUsers] = useState<User[]>([]);
  const [dbConnectionStatus, setDbConnectionStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [dbConnectionError, setDbConnectionError] = useState<string>('');
  const [lowDiskAlert, setLowDiskAlert] = useState<{ message: string; freeMB: number | null; critical: boolean } | null>(null);
  const [hasLiveSync, setHasLiveSync] = useState<boolean>(false);
  const hasLiveSyncRef = useRef<boolean>(false);
  const disconnectBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disconnectSilentRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const locallyReadMessageIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
      hasLiveSyncRef.current = hasLiveSync;
  }, [hasLiveSync]);
  useEffect(() => {
      appGroupsRef.current = appGroups;
  }, [appGroups]);
  useEffect(() => {
      appTaskGroupsRef.current = appTaskGroups;
  }, [appTaskGroups]);
  useEffect(() => {
      appUsersRef.current = appUsers;
  }, [appUsers]);
  const [loading, setLoading] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const notificationsRef = useRef<AppNotification[]>([]);
  const sessionStartTimeRef = useRef(Date.now());
  const [manageOrdersInitialTab, setManageOrdersInitialTab] = useState<'current' | 'archive'>('current');
  const [dashboardStatusFilter, setDashboardStatusFilter] = useState<any>(null); 
  const [exitPermitStatusFilter, setExitPermitStatusFilter] = useState<'pending' | null>(null);

  const [toast, setToast] = useState<{show: boolean, title: string, message: string, url?: string} | null>(null);
  const toastTimeoutRef = useRef<any>(null);

  const [backgroundJobs, setBackgroundJobs] = useState<{order: PaymentOrder, type: 'create' | 'approve'}[]>([]);
  const [sharedData, setSharedData] = useState<{ fileUrl?: string; text?: string; title?: string } | null>(null);
  const processingJobRef = useRef(false);

  const isSyncingRef = useRef(false);
  const syncPendingRef = useRef(false);
  const isFirstLoad = useRef(true);
  const idleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const IDLE_LIMIT = 60 * 60 * 1000; 
  const NOTIFICATION_CHECK_KEY = 'last_notification_check';
  
  const lastChatMsgIdRef = useRef<string | null>(null);
  const isNative = Capacitor.isNativePlatform();

  useEffect(() => {
    // Listen for direct notification taps across ALL platforms (Android MainActivity, Capacitor Push/Local, Web Notification onclick)
    const handleGlobalNotificationTap = (e: any) => {
        try {
            const bridgePayload = isNative ? readNativePendingNotificationPayload() : null;
            const detail = e?.detail || {};
            const targetUrl = detail.url || detail.targetUrl || detail.link || detail.tab || bridgePayload?.url || '';
            const title = detail.title || bridgePayload?.title || '';
            const body = detail.body || bridgePayload?.body || '';
            if (targetUrl || title || body) {
                navigateFromNotificationUrl(targetUrl, title, body, e?.detail || null);
            }
        } catch (_) {}
    };
    window.addEventListener('dlkam-notification-tap' as any, handleGlobalNotificationTap);
    if (isNative) {
        handleGlobalNotificationTap(null);
    }

    if (isNative) {
        let backListener: any;
        try {
            CapacitorApp.addListener('backButton', ({ canGoBack }) => {
                const handled = goBack();
                if (!handled && !canGoBack && activeTabRef.current === 'dashboard') {
                    CapacitorApp.exitApp();
                }
            }).then(l => { backListener = l; });
        } catch(e) { console.error("Back button listener error", e); }
        
        try {
            PushNotifications.addListener('pushNotificationActionPerformed', (notification) => {
                const data = notification.notification?.data || {};
                const title = notification.notification?.title || data.title || '';
                const body = notification.notification?.body || data.body || '';
                navigateFromNotificationUrl(data.url || data.targetUrl || data.link || data.tab || '', title, body, data);
            });

            LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
                const data = action.notification?.extra || {};
                const title = action.notification?.title || data.title || '';
                const body = action.notification?.body || data.body || '';
                navigateFromNotificationUrl(data.url || data.targetUrl || data.link || data.tab || '', title, body, data);
            });
        } catch(e) { console.error("Notification Listener Error", e); }

        // --- ANDROID INTENT SUPPORT (Simplified) & SHARE TARGET plugin ---
        try {
            CapacitorApp.addListener('appRestoredResult', (data: any) => {
                if (data.pluginId === 'Share' || data.pluginId === 'App' || !data.pluginId) {
                    const result = data.data;
                    if (result && (result.url || result.text || result.uri)) {
                         setSharedData({ fileUrl: result.url || result.uri, text: result.text, title: result.title });
                         setTimeout(() => setActiveTab('chat'), 500);
                    }
                }
            });
            
            // Also try to catch it in appUrlOpen
            CapacitorApp.addListener('appUrlOpen', (data: any) => {
                if (data.url && (data.url.includes('sharedFileUrl') || data.url.includes('sharedText'))) {
                    setTimeout(() => setActiveTab('chat'), 500);
                }
            });

            // Register @capgo/capacitor-share-target listener
            const initShareTarget = async () => {
                try {
                    const { CapacitorShareTarget } = await import('@capgo/capacitor-share-target');
                    CapacitorShareTarget.addListener('shareReceived', (event: any) => {
                        console.log("CapacitorShareTarget shareReceived event:", event);
                        if (event) {
                            const text = event.text || (event.texts && event.texts.length > 0 ? event.texts[0] : undefined);
                            const fileUrl = event.files && event.files.length > 0 ? (event.files[0].uri || event.files[0].url || event.files[0].path) : undefined;
                            const title = event.title || undefined;
                            
                            if (text || fileUrl) {
                                setSharedData({ fileUrl, text, title });
                                setTimeout(() => setActiveTab('chat'), 500);
                            }
                        }
                    });
                } catch (err) {
                    console.error("Failed to load optional CapacitorShareTarget", err);
                }
            };
            initShareTarget();
        } catch (e) { console.error("App Restored Error", e); }

        return () => {
            if (backListener) backListener.remove();
            window.removeEventListener('dlkam-notification-tap' as any, handleGlobalNotificationTap);
        };
    }

    return () => {
        window.removeEventListener('dlkam-notification-tap' as any, handleGlobalNotificationTap);
    };
  }, []);

  useEffect(() => {
      const handleJob = (e: CustomEvent) => { setBackgroundJobs(prev => [...prev, e.detail]); };
      const handleGoBack = () => { goBack(); };
      window.addEventListener('QUEUE_WHATSAPP_JOB' as any, handleJob);
      window.addEventListener('GO_BACK', handleGoBack);
      return () => {
          window.removeEventListener('QUEUE_WHATSAPP_JOB' as any, handleJob);
          window.removeEventListener('GO_BACK', handleGoBack);
      };
  }, []);

  useEffect(() => { if (backgroundJobs.length > 0 && !processingJobRef.current) { processNextJob(); } }, [backgroundJobs]);

  const processNextJob = async () => {
      if (backgroundJobs.length === 0) return;
      processingJobRef.current = true;
      try {
          const job = backgroundJobs[0];
          const { order, type } = job;
          const mode = settings?.botPaymentNotificationMode || 'step_by_step';
          const isFinal = order.status === OrderStatus.APPROVED_CEO || order.status === OrderStatus.PAID;
          
          if (type === 'approve') {
              if (mode === 'after_submit' || (mode === 'after_final' && !isFinal)) {
                  setBackgroundJobs(prev => prev.slice(1));
                  return;
              }
          }

          // Small yield to let DOM mount without blocking UI
          await new Promise(resolve => setTimeout(resolve, 200));
          const element = document.getElementById(`bg-print-voucher-${order.id}`);
          if (element) {
              try {
                  let base64 = '';
                  try {
                      const dataUrl = await toJpeg(element, { quality: 0.9, pixelRatio: 1.5, backgroundColor: '#ffffff' });
                      base64 = dataUrl.split(',')[1] || '';
                  } catch (renderErr) {
                      // Fallback to html2canvas if available
                      // @ts-ignore
                      if (window.html2canvas) {
                          // @ts-ignore
                          const canvas = await window.html2canvas(element, { scale: 1.5, backgroundColor: '#ffffff', useCORS: true });
                          base64 = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
                      }
                  }

                  let usersList = getLocalData<User[]>(LS_KEYS.USERS, []);
                  if (!usersList || usersList.length === 0) {
                      try {
                          usersList = await getUsers();
                      } catch {
                          usersList = [];
                      }
                  }

                  let targetUser: User | undefined;
                  let caption = '';
                  
                  if (type === 'create') {
                      targetUser = usersList.find(u => u.role === UserRole.FINANCIAL && u.phoneNumber);
                      caption = `📢 *درخواست پرداخت جدید*\nشماره: ${order.trackingNumber}\nمبلغ: ${formatCurrency(order.totalAmount)}\nدرخواست کننده: ${order.requester}\n\nلطفا بررسی نمایید.`;
                  } else if (type === 'approve') {
                      if (order.status === OrderStatus.APPROVED_FINANCE) { 
                          targetUser = usersList.find(u => u.role === UserRole.MANAGER && u.phoneNumber); 
                          caption = `✅ *تایید مالی انجام شد*\nشماره: ${order.trackingNumber}\nمنتظر تایید مدیریت.`; 
                      } else if (order.status === OrderStatus.APPROVED_MANAGER) { 
                          targetUser = usersList.find(u => u.role === UserRole.CEO && u.phoneNumber); 
                          caption = `✅ *تایید مدیریت انجام شد*\nشماره: ${order.trackingNumber}\nمنتظر تایید نهایی مدیرعامل.`; 
                      } else if (order.status === OrderStatus.APPROVED_CEO) { 
                          targetUser = usersList.find(u => u.role === UserRole.FINANCIAL && u.phoneNumber); 
                          caption = `💰 *دستور پرداخت تایید نهایی شد*\nشماره: ${order.trackingNumber}\nلطفا پرداخت نمایید.`; 
                      }
                  }
                  if (targetUser && targetUser.phoneNumber && base64) {
                      try {
                          await apiCall('/send-whatsapp', 'POST', { 
                              number: targetUser.phoneNumber, 
                              message: caption, 
                              mediaData: { data: base64, mimeType: 'image/jpeg', filename: `Order_${order.trackingNumber}.jpg` } 
                          });
                      } catch (waErr) {
                          console.warn("Non-blocking background WhatsApp notification skipped:", waErr);
                      }
                  }

                  if (settings?.botAccountingGroupIdWhatsApp && base64) {
                      try {
                          await apiCall('/send-whatsapp', 'POST', { 
                              number: settings.botAccountingGroupIdWhatsApp, 
                              message: caption, 
                              mediaData: { data: base64, mimeType: 'image/jpeg', filename: `Order_${order.trackingNumber}.jpg` } 
                          });
                      } catch (gErr) {
                          console.warn("Non-blocking background group WhatsApp notification skipped:", gErr);
                      }
                  }
              } catch (e) { 
                  console.warn("Background Job execution warning:", e); 
              }
          }
      } catch (globalErr) {
          console.error("Background Job Queue Error", globalErr);
      } finally {
          setBackgroundJobs(prev => prev.slice(1));
          processingJobRef.current = false;
      }
  };

  useEffect(() => {
    const isPublic = checkIsPublicBioRoute();
    setIsPublicBioView(isPublic);

    if (isPublic) {
      getBioLinkConfig().then(cfg => {
        if (cfg) setPublicBioConfig(cfg);
      }).catch(console.error);
    }

    const handleRouteCheck = () => {
      const stillPublic = checkIsPublicBioRoute();
      setIsPublicBioView(stillPublic);
      const stillSurvey = checkIsPublicSurveyRoute();
      setIsPublicSurveyView(stillSurvey);
      const stillLottery = checkIsPublicLotteryRoute();
      setIsPublicLotteryView(stillLottery);
      if (stillPublic) {
        getBioLinkConfig().then(cfg => {
          if (cfg) setPublicBioConfig(cfg);
        }).catch(console.error);
      }
    };

    window.addEventListener('popstate', handleRouteCheck);
    window.addEventListener('hashchange', handleRouteCheck);

    if (isNative || isPublic || isPublicSurveyView || isPublicLotteryView) {
      return () => {
        window.removeEventListener('popstate', handleRouteCheck);
        window.removeEventListener('hashchange', handleRouteCheck);
      };
    }

    // Ensure we have a base history entry ONLY when not in public bio view
    if (window.history.length <= 1) {
        safeReplaceState({ tab: 'dashboard' }, '', '#dashboard');
        safePushState({ tab: 'dashboard', root: true }, '', '#dashboard');
    }

    const defaultTab = (window.location.hash || '').replace(/^#\/?/, '') || 'dashboard';
    const validTabs = ['dashboard', 'create', 'manage', 'chat', 'trade', 'users', 'settings', 'create-exit', 'manage-exit', 'manage-invoices', 'warehouse', 'industrial-erp', 'security', 'meetings', 'secretariat', 'purchase', 'balances', 'knowledge', 'notes', 'ccti', 'sayan', 'sayan-operations', 'barcode-to-pc', 'cheque-receipts', 'digital-card', 'products', 'sales', 'tickets'];

    if (validTabs.includes(defaultTab)) {
        setActiveTabState(defaultTab); 
        safeReplaceState({ tab: defaultTab }, '', `#${defaultTab}`);
    } else { 
        safeReplaceState({ tab: 'dashboard' }, '', '#dashboard'); 
    }

    const handlePopState = (event: PopStateEvent) => {
        if (checkIsPublicBioRoute() || checkIsPublicSurveyRoute()) return;
        const handled = goBack(true);
        if (!handled && event.state?.tab) {
            setActiveTab(event.state.tab, false);
        }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handleRouteCheck);
      window.removeEventListener('hashchange', handleRouteCheck);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Idle-time background prefetch of Industrial Accounting ERP chunk for authorized users
  // Eliminates the blank "در حال بارگذاری بخش..." wait when navigating to #industrial-erp
  useEffect(() => {
    if (!currentUser) return;
    const canErp =
      currentUser.role === UserRole.ADMIN ||
      getRolePermissions(currentUser.role, settings, currentUser).canAccessIndustrialErp === true;
    if (!canErp) return;
    let cancelled = false;
    const prefetchErp = () => {
      if (cancelled) return;
      import('./components/IndustrialAccountingErpModule').catch(() => {});
    };
    const w = window as any;
    let idleId: any = null;
    let timerId: any = null;
    // Defer heavy ERP chunk prefetch so login & initial active-zone render have 100% bandwidth/CPU priority
    timerId = window.setTimeout(() => {
      if (cancelled) return;
      if (typeof w.requestIdleCallback === 'function') {
        idleId = w.requestIdleCallback(prefetchErp, { timeout: 6000 });
      } else {
        prefetchErp();
      }
    }, 5000);
    return () => {
      cancelled = true;
      if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [currentUser?.id, currentUser?.role, settings]);

  useEffect(() => {
    const handleUrlOpen = (data: any) => {
        try {
            const url = new URL(data.url);
            const params = new URLSearchParams(url.search);
            const sUrl = params.get('sharedFileUrl');
            const sText = params.get('sharedText');
            if (sUrl || sText) {
                setSharedData({ fileUrl: sUrl || undefined, text: sText || undefined });
                setActiveTab('chat');
            }
            
            // Extract chat direct targeting on deep link opening
            const pv = params.get('pv');
            const group = params.get('group');
            if (pv || group) {
                setDirectChatTarget({
                    type: pv ? 'private' : 'group',
                    id: pv || group || ''
                });
                setActiveTab('chat');
            }
        } catch (e) {}
    };

    if (isNative) {
        CapacitorApp.addListener('appUrlOpen', handleUrlOpen);
    }

    const handleServiceWorkerMessage = (event: MessageEvent) => {
        if (event.data && event.data.type === 'NAVIGATE') {
            try {
                const payloadData = event.data.data || event.data || {};
                const rawMsgUrl = event.data.url || event.data.targetHref || payloadData.url || '';
                navigateFromNotificationUrl(
                    rawMsgUrl,
                    event.data.title || payloadData.title,
                    event.data.body || payloadData.body,
                    payloadData
                );
            } catch(e) {}
        }
    };
    
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    }

    const params = new URLSearchParams(window.location.search);
    const sharedFileUrl = params.get('sharedFileUrl');
    const sharedText = params.get('sharedText');
    const sharedTitle = params.get('sharedTitle');
    
    if (sharedFileUrl || sharedText || sharedTitle) {
      setSharedData({
        fileUrl: sharedFileUrl || undefined,
        text: sharedText || undefined,
        title: sharedTitle || undefined,
      });
      setActiveTab('chat');
      try {
        const urlWithoutParams = window.location.protocol + "//" + window.location.host + "/#chat";
        window.history.replaceState({ path: urlWithoutParams, tab: 'chat' }, '', urlWithoutParams);
      } catch (e) {}
    } else {
      const hasDeepLinkParam = ['pv', 'group', 'task', 'tab', 'permitId', 'permitNumber', 'orderId', 'trackingNumber', 'meetingId', 'meetingNumber', 'requestId', 'requestNumber', 'letterId', 'letterNumber', 'txId', 'txNumber', 'tradeId', 'chequeId', 'ticketId'].some(k => params.has(k));
      const cleanPath = window.location.pathname.replace(/^\/+/, '');
      if (hasDeepLinkParam || (cleanPath && cleanPath !== 'index.html')) {
        const fullUrl = window.location.pathname + window.location.search + window.location.hash;
        navigateFromNotificationUrl(fullUrl, params.get('_nt') || undefined, params.get('_nb') || undefined);
      }
    }
  }, []);

  useEffect(() => { 
    if (isPublicBioView) return;
    const restoreSession = async () => {
      // Hydrate central server URL first across Tauri (config.json), Electron (persistentKV), and Android (Preferences)
      await hydrateRuntimeServerHost();

      // On native Android / Capacitor, only hit native Preferences bridge for keys missing in localStorage
      if (Capacitor.isNativePlatform()) {
        try {
          const needHost = !localStorage.getItem('app_server_host');
          const needToken = !getAuthToken();
          const needRefresh = !getRefreshToken();
          if (needHost || needToken || needRefresh) {
            const [prefServerUrl, prefToken, prefRefresh] = await Promise.all([
              needHost ? Preferences.get({ key: 'server_url' }).catch(() => ({ value: null })) : Promise.resolve({ value: null }),
              needToken ? Preferences.get({ key: 'app_auth_token' }).catch(() => ({ value: null })) : Promise.resolve({ value: null }),
              needRefresh ? Preferences.get({ key: 'app_refresh_token' }).catch(() => ({ value: null })) : Promise.resolve({ value: null })
            ]);
            const savedHost = (prefServerUrl?.value || '').trim();
            const lowerSavedHost = savedHost.toLowerCase();
            if (
              needHost &&
              savedHost &&
              !lowerSavedHost.includes('://localhost') &&
              !lowerSavedHost.includes('://127.0.0.1') &&
              !lowerSavedHost.startsWith('capacitor://') &&
              (lowerSavedHost.startsWith('http://') || lowerSavedHost.startsWith('https://'))
            ) {
              setServerHost(savedHost);
            }
            if (needToken && prefToken?.value) {
              setAuthToken(prefToken.value);
            }
            if (needRefresh && prefRefresh?.value) {
              setRefreshToken(prefRefresh.value);
            }
          }
        } catch (e) {
          console.warn('[NativeAuth] Could not restore tokens/host from Preferences:', e);
        }
      }

      let user = getCurrentUser();
      // On native Android / Capacitor, fallback to Preferences user object ONLY when a valid JWT/refresh token exists
      if (!user && Capacitor.isNativePlatform() && (getAuthToken() || getRefreshToken())) {
        try {
          const pref = await Preferences.get({ key: 'app_current_user_data' });
          if (pref.value) {
            user = JSON.parse(pref.value);
            if (user) {
              localStorage.setItem('app_current_user', JSON.stringify(user));
            }
          }
        } catch (e) {
          console.warn('[NativeAuth] Could not restore user from Preferences:', e);
        }
      }

      // Upgraded pre-JWT session has user object but zero tokens: require clean 1-time re-login instead of hitting 401/CORS loops
      if (user && !getAuthToken() && !getRefreshToken()) {
        setLogoutReason('به‌روزرسانی امنیتی جدید اعمال شده است. لطفاً یک‌بار مجدداً وارد حساب کاربری خود شوید.');
        authLogout();
        setCurrentUser(null);
        return;
      }

      // Only block startup refresh when the access token is actually missing or already expired (not 2 min before expiry)
      if (user && (!getAuthToken() || isJwtExpiredOrExpiringSoon(getAuthToken(), 0)) && getRefreshToken()) {
        const outcome = await refreshAccessTokenLocked();
        if (outcome.status === 'rejected') {
          setLogoutReason(outcome.reason || 'نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد شوید.');
          authLogout();
          setCurrentUser(null);
          return;
        }
      }

      if (user) {
        setCurrentUser(user);
        syncServiceWorkerAuth(user).catch(console.error);
      } else {
        syncServiceWorkerAuth(null).catch(console.error);
        if (isWebApp()) {
          unsubscribeFromPushNotifications(null, localStorage.getItem('push_endpoint')).catch(() => {});
        }
      }
      syncNativeShownNotifications().catch(console.error);
      syncServiceWorkerShownNotifications().catch(console.error);
    };
    restoreSession();
  }, [isPublicBioView]);

  const scheduleDeferredDisconnectBanner = useCallback((errMsg?: string, opts?: { isTimeout?: boolean }) => {
    const isOfflineBrowser = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOfflineBrowser) {
      if (disconnectBannerTimerRef.current) {
        clearTimeout(disconnectBannerTimerRef.current);
        disconnectBannerTimerRef.current = null;
      }
      setDbConnectionStatus('disconnected');
      if (errMsg) setDbConnectionError(errMsg);
      return;
    }
    // Wait silently and run a background retry before flashing the red banner to the user.
    // Brief timeouts during live sessions get extra grace so a few-second server hiccup recovers invisibly.
    const graceMs = opts?.isTimeout && hasLiveSyncRef.current
      ? 12000
      : hasLiveSyncRef.current
        ? 7500
        : 4500;
    if (!disconnectSilentRetryTimerRef.current && currentUserRef.current) {
      disconnectSilentRetryTimerRef.current = setTimeout(() => {
        disconnectSilentRetryTimerRef.current = null;
        if (currentUserRef.current) {
          loadData(true);
        }
      }, 2200);
    }
    if (!disconnectBannerTimerRef.current) {
      disconnectBannerTimerRef.current = setTimeout(() => {
        disconnectBannerTimerRef.current = null;
        setDbConnectionStatus('disconnected');
        if (errMsg) setDbConnectionError(errMsg);
      }, graceMs);
    }
  }, []);

  const clearDeferredDisconnectBanner = useCallback(() => {
    if (disconnectBannerTimerRef.current) {
      clearTimeout(disconnectBannerTimerRef.current);
      disconnectBannerTimerRef.current = null;
    }
    if (disconnectSilentRetryTimerRef.current) {
      clearTimeout(disconnectSilentRetryTimerRef.current);
      disconnectSilentRetryTimerRef.current = null;
    }
    setDbConnectionStatus('connected');
    setDbConnectionError('');
  }, []);

  useEffect(() => {
    const unsubscribeConn = subscribeConnectionStatus((st) => {
      if (st.state === 'disconnected') {
        scheduleDeferredDisconnectBanner(st.error);
      } else if (st.state === 'connected') {
        clearDeferredDisconnectBanner();
      }
    });
    const handleForceSync = () => {
      if (currentUserRef.current) {
        loadData(false);
      }
    };
    const handleAuthRefreshed = (e: any) => {
      const detail = e?.detail || {};
      const activeUser = currentUserRef.current;
      if (!activeUser) return;
      const host = getServerHost() || 'https://dlkam.ir';
      try {
        const win = window as any;
        if (win.DlkamAndroid && typeof win.DlkamAndroid.syncSessionCredentialsNative === 'function') {
          win.DlkamAndroid.syncSessionCredentialsNative(
            activeUser.username,
            activeUser.role,
            host,
            String(detail.token || getAuthToken() || ''),
            String(detail.refreshToken || getRefreshToken() || '')
          );
        }
      } catch {}
    };
    const handleTabChange = (e: any) => {
        if (e.detail) setActiveTab(e.detail);
    };
    const handleOpenNotes = () => setActiveTab('notes');
    const resetSessionNavigationToDashboard = () => {
        setActiveTab('dashboard');
        setTabHistory(['dashboard']);
        setSecondaryTab(null);
        setFloatingTab(null);
        setOpenWorkstationTabs(['dashboard']);
        try {
            localStorage.removeItem('app_secondary_tab');
            if (typeof window !== 'undefined' && window.location.hash && window.location.hash !== '#dashboard') {
                window.history.replaceState({ tab: 'dashboard' }, '', `${window.location.pathname}${window.location.search}`);
            }
        } catch {}
    };
    const handleDesktopAutoLogout = () => {
        const active = getCurrentUser();
        const endpoint = localStorage.getItem('push_endpoint');
        disconnectSSENotificationClient();
        authLogout();
        unsubscribeFromPushNotifications(active, endpoint).catch(() => {});
        setHasLiveSync(false);
        setCurrentUser(null);
        resetSessionNavigationToDashboard();
    };
    const handleAuthExpired = (e: any) => {
        const reason = e?.detail?.reason || 'نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.';
        setLogoutReason(reason);
        disconnectSSENotificationClient();
        authLogout();
        if (Capacitor.isNativePlatform()) {
            Preferences.remove({ key: 'app_current_user_data' }).catch(() => {});
            Preferences.remove({ key: 'app_auth_token' }).catch(() => {});
            Preferences.remove({ key: 'app_refresh_token' }).catch(() => {});
            Preferences.remove({ key: 'user_logged_in' }).catch(() => {});
        }
        setHasLiveSync(false);
        setCurrentUser(null);
        resetSessionNavigationToDashboard();
        isFirstLoad.current = true;
    };
    const handleLowDiskSpace = (e: any) => {
        const d = e?.detail || {};
        setLowDiskAlert({
            message: d.message || 'فضای دیسک سرور بسیار کم است. برای جلوگیری از آسیب به دیتابیس، اول فضا خالی کنید و سپس دوباره تلاش کنید.',
            freeMB: typeof d.freeMB === 'number' ? d.freeMB : null,
            critical: d.critical !== false,
        });
    };
    window.addEventListener('dlkam-force-sync' as any, handleForceSync);
    window.addEventListener('dlkam-server-host-changed' as any, handleForceSync);
    window.addEventListener('dlkam-auth-refreshed' as any, handleAuthRefreshed);
    window.addEventListener('CHANGE_TAB' as any, handleTabChange);
    window.addEventListener('OPEN_NOTES_TAB' as any, handleOpenNotes);
    window.addEventListener('desktop-auto-logout' as any, handleDesktopAutoLogout);
    window.addEventListener('dlkam-auth-expired' as any, handleAuthExpired);
    window.addEventListener('dlkam-low-disk-space' as any, handleLowDiskSpace);
    return () => {
        unsubscribeConn();
        window.removeEventListener('dlkam-force-sync' as any, handleForceSync);
        window.removeEventListener('dlkam-server-host-changed' as any, handleForceSync);
        window.removeEventListener('dlkam-auth-refreshed' as any, handleAuthRefreshed);
        window.removeEventListener('CHANGE_TAB' as any, handleTabChange);
        window.removeEventListener('OPEN_NOTES_TAB' as any, handleOpenNotes);
        window.removeEventListener('desktop-auto-logout' as any, handleDesktopAutoLogout);
        window.removeEventListener('dlkam-auth-expired' as any, handleAuthExpired);
        window.removeEventListener('dlkam-low-disk-space' as any, handleLowDiskSpace);
    };
  }, []);

  const checkServerDiskStatus = useCallback(async () => {
    try {
      const st = await apiCall<{ freeMB?: number | null; lowSpace?: boolean; criticalSpace?: boolean; message?: string }>('/system/disk-status', 'GET');
      if (st?.criticalSpace || st?.lowSpace) {
        setLowDiskAlert({
          message: st.message || 'فضای دیسک سرور کم است. لطفاً اول فضا خالی کنید.',
          freeMB: typeof st.freeMB === 'number' ? st.freeMB : null,
          critical: Boolean(st.criticalSpace),
        });
      } else {
        setLowDiskAlert(null);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setLowDiskAlert(null);
      return;
    }
    checkServerDiskStatus();
  }, [currentUser, checkServerDiskStatus]);

  const handleLogout = async () => { 
      const endpoint = localStorage.getItem('push_endpoint');
      const user = currentUser;
      
      // Clear Google OAuth active session so the next user doesn't inherit it
      logoutGoogleWorkspace(user?.id).catch(console.error);

      // 1. Clear local user session state immediately
      authLogout(); 
      if (Capacitor.isNativePlatform()) {
        Preferences.remove({ key: 'app_current_user_data' }).catch(() => {});
        Preferences.remove({ key: 'app_auth_token' }).catch(() => {});
        Preferences.remove({ key: 'app_refresh_token' }).catch(() => {});
        Preferences.remove({ key: 'user_username' }).catch(() => {});
        Preferences.remove({ key: 'user_role' }).catch(() => {});
        Preferences.remove({ key: 'user_logged_in' }).catch(() => {});
      }
      try {
        const win = window as any;
        if (win.DlkamAndroid && typeof win.DlkamAndroid.clearSessionCredentialsNative === 'function') {
          win.DlkamAndroid.clearSessionCredentialsNative();
        }
      } catch (_) {}
      setCurrentUser(null); 
      setOrders([]);
      setChatMessages([]);
      setActiveTab('dashboard');
      setTabHistory(['dashboard']);
      setSecondaryTab(null);
      setFloatingTab(null);
      setOpenWorkstationTabs(['dashboard']);
      try {
        localStorage.removeItem('app_secondary_tab');
        if (typeof window !== 'undefined' && window.location.hash) {
          window.history.replaceState({ tab: 'dashboard' }, '', `${window.location.pathname}${window.location.search}`);
        }
      } catch {}
      isFirstLoad.current = true;
      if (idleTimeoutRef.current) {
        clearTimeout(idleTimeoutRef.current);
        idleTimeoutRef.current = null;
      }

      // 2. Perform thorough push manager unsubscription, cache clearance, and backend cleanup
      unsubscribeFromPushNotifications(user, endpoint).catch(e => {
          console.error("Unregister push token failed on logout", e);
      });
  };

  useEffect(() => {
    if (settings) {
        // Meta Updates
        if (settings.appName) {
            document.title = settings.appName;
            const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
            if (appleTitle) appleTitle.setAttribute('content', settings.appName);
        }

        const iconUrl = settings.pwaIcon || "/lepan-logo.png";

        // Favicon update
        let favicon = document.querySelector('link[rel="icon"]');
        if (!favicon) {
            favicon = document.createElement('link');
            // @ts-ignore
            favicon.rel = 'icon';
            document.head.appendChild(favicon);
        }
        favicon.setAttribute('href', iconUrl);

        // Apple Touch Icon
        let appleIcon = document.querySelector('link[rel="apple-touch-icon"]');
        if (!appleIcon) {
            appleIcon = document.createElement('link');
            // @ts-ignore
            appleIcon.rel = 'apple-touch-icon';
            document.head.appendChild(appleIcon);
        }
        appleIcon.setAttribute('href', iconUrl);

        // Manifest - Use the server-side generated route
        let manifestLink = document.querySelector('link[rel="manifest"]');
        if (!manifestLink) {
            manifestLink = document.createElement('link');
            // @ts-ignore
            manifestLink.rel = 'manifest';
            document.head.appendChild(manifestLink);
        }
        // Force refresh manifest if icon changes by adding dynamic version
        const iconHash = iconUrl.substring(iconUrl.length - 10);
        manifestLink.setAttribute('href', `/manifest.json?v=${iconHash}`);
    }
  }, [settings]);

  // Inactivity timeout:
  // Strictly applies ONLY to standard Web browsers (URL in browser / Web PWA).
  // Native Android and Windows Desktop apps MUST NEVER have an idle timeout or auto-logout;
  // they remain permanently authenticated until logout (or close on Windows),
  // allowing background notifications and SSE to operate continuously.
  useEffect(() => {
    const enforceIdle = shouldEnforceIdleTimeout();
    if (currentUser && enforceIdle) {
        let lastReset = 0;
        let hasExpired = false;

        const expireWebSession = () => {
            if (hasExpired) return;
            hasExpired = true;
            setLogoutReason('به دلیل عدم فعالیت به مدت ۱ ساعت در مرورگر وب، از سیستم خارج شدید.');
            handleLogout();
        };

        const checkElapsedExpiry = (): boolean => {
            try {
                const rawLast = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(WEB_LAST_ACTIVITY_KEY) : null;
                const lastTs = rawLast ? Number(rawLast) : 0;
                if (lastTs > 0 && Date.now() - lastTs >= WEB_IDLE_LIMIT_MS) {
                    expireWebSession();
                    return true;
                }
            } catch {}
            return false;
        };

        const resetIdleTimer = () => {
            if (checkElapsedExpiry()) return;
            const now = Date.now();
            if (now - lastReset < 5000) return;
            lastReset = now;
            touchWebActivity();
            if (idleTimeoutRef.current) clearTimeout(idleTimeoutRef.current);
            idleTimeoutRef.current = setTimeout(expireWebSession, IDLE_LIMIT);
        };

        const onVisibilityOrFocus = () => {
            if (typeof document === 'undefined' || !document.hidden) {
                checkElapsedExpiry();
            }
        };

        const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'];
        events.forEach(event => window.addEventListener(event, resetIdleTimer, { passive: true }));
        window.addEventListener('focus', onVisibilityOrFocus);
        document.addEventListener('visibilitychange', onVisibilityOrFocus);

        const watchdogId = setInterval(() => {
            checkElapsedExpiry();
        }, 15000);

        resetIdleTimer();
        return () => {
            events.forEach(event => window.removeEventListener(event, resetIdleTimer));
            window.removeEventListener('focus', onVisibilityOrFocus);
            document.removeEventListener('visibilitychange', onVisibilityOrFocus);
            clearInterval(watchdogId);
            if (idleTimeoutRef.current) {
                clearTimeout(idleTimeoutRef.current);
                idleTimeoutRef.current = null;
            }
        };
    } else {
        // Clear any lingering idle timer immediately for Android and Windows desktop
        if (idleTimeoutRef.current) {
            clearTimeout(idleTimeoutRef.current);
            idleTimeoutRef.current = null;
        }
    }
  }, [currentUser]);

  const playNotificationSound = () => { 
      try { 
          const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioContextClass) {
              const ctx = new AudioContextClass();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.type = 'sine';
              osc.frequency.setValueAtTime(880, ctx.currentTime);
              gain.gain.setValueAtTime(0.15, ctx.currentTime);
              gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
              osc.start(ctx.currentTime);
              osc.stop(ctx.currentTime + 0.25);
          }
      } catch (e) { } 
  };

  const showToast = (title: string, message: string, url?: string) => {
      if (isPublicBioView) return;
      playNotificationSound();
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      setToast({ show: true, title, message, url });
      toastTimeoutRef.current = setTimeout(() => setToast(null), 3500);
  };

  const addAppNotification = (title: string, message: string, url?: string) => { 
      if (isPublicBioView) return;
      const newNotif: AppNotification = {
          id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          title,
          message,
          timestamp: Date.now(),
          read: false,
          url
      };
      setNotifications(prev => [newNotif, ...prev]);
      notificationsRef.current = [newNotif, ...notificationsRef.current];
      showToast(title, message, url);
      sendNotification(title, message, { id: newNotif.id, url });
  };

  const removeNotification = (id: string) => { 
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
      notificationsRef.current = notificationsRef.current.map(n => n.id === id ? { ...n, read: true } : n);
      markNotificationAsShown(id);
      if (currentUser) apiCall('/notifications/read', 'POST', { username: currentUser.username, id }).catch(console.error);
  };

  const deleteNotification = (id: string) => {
      setNotifications(prev => prev.filter(n => n.id !== id));
      notificationsRef.current = notificationsRef.current.filter(n => n.id !== id);
      markNotificationAsShown(id);
      if (currentUser) apiCall('/notifications/delete', 'POST', { username: currentUser.username, id }).catch(console.error);
  };
  const closeToast = () => { setToast(null); if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current); };

  const setFinancialYear = async (yearLabel: string) => {
      setFinancialYearState(yearLabel);
      if (settings && settings.fiscalYears) {
          const year = settings.fiscalYears.find(y => y.label === yearLabel);
          if (year && year.id !== settings.activeFiscalYearId) {
              const updated = { ...settings, activeFiscalYearId: year.id };
              await saveSettings(updated);
              setSettings(updated);
          }
      }
  };

  const loadData = async (silent = false) => {
    if (!currentUser || isPublicBioView) return;
    const nowTs = Date.now();
    const winAny = window as any;
    if (silent && winAny.__dlkamLastSilentLoadAt && (nowTs - winAny.__dlkamLastSilentLoadAt < 10000)) {
        return;
    }
    if (isSyncingRef.current) {
        if (!silent) syncPendingRef.current = true;
        return;
    }
    isSyncingRef.current = true;
    if (silent) winAny.__dlkamLastSilentLoadAt = nowTs;

    // Deduplicate background push shown alerts in background (non-blocking so real DB data loads immediately)
    syncNativeShownNotifications().catch(() => {});
    syncServiceWorkerShownNotifications().catch(() => {});

    if (!silent && orders.length === 0) setLoading(true);

    try {
        // --- OPTIMIZATION: LOAD SETTINGS SEPARATELY FIRST ---
        // This ensures the UI renders correctly (permissions etc.) even if heavy data lags
        getSettings().then(settingsData => {
            if (settingsData) {
                // Sanitize settings arrays just in case
                if (!Array.isArray(settingsData.companies)) settingsData.companies = [];
                if (!Array.isArray(settingsData.companyNames)) settingsData.companyNames = [];
                if (!Array.isArray(settingsData.fiscalYears)) settingsData.fiscalYears = [];
                if (!Array.isArray(settingsData.savedContacts)) settingsData.savedContacts = [];

                const normCompName = (s: any) => String(s || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, ' ').replace(/\s+/g, ' ').trim();
                // Sync companyNames with companies
                const companyMap = new Map<string, any>();
                settingsData.companies.forEach((c: any) => {
                    if (c && c.name && c.name.trim()) {
                        const key = normCompName(c.name);
                        companyMap.set(key, {
                            ...c,
                            name: c.name.trim(),
                            isAccountingEnabled: c.isAccountingEnabled !== undefined ? c.isAccountingEnabled : true,
                            banks: Array.isArray(c.banks) ? c.banks : []
                        });
                    }
                });
                settingsData.companyNames.forEach((name: string) => {
                    const key = normCompName(name);
                    if (key && !companyMap.has(key)) {
                        companyMap.set(key, {
                            id: Math.random().toString(36).substring(2, 11),
                            name: name.trim(),
                            showInWarehouse: true,
                            isAccountingEnabled: true,
                            banks: []
                        });
                    }
                });

                let mergedCompanies = Array.from(companyMap.values());
                // Filter out default "شرکت اصلی" if other custom companies exist and default was not modified
                if (mergedCompanies.length > 1 && mergedCompanies.some(c => c.name !== 'شرکت اصلی')) {
                    mergedCompanies = mergedCompanies.filter(c => 
                        c.name !== 'شرکت اصلی' || 
                        c.logo || 
                        c.registrationNumber || 
                        c.nationalId || 
                        c.address || 
                        c.economicCode || 
                        (c.banks && c.banks.length > 0)
                    );
                }

                if (mergedCompanies.length === 0) {
                    mergedCompanies = [{ id: 'comp_default', name: 'شرکت اصلی', showInWarehouse: true, banks: [] }];
                }

                settingsData.companies = mergedCompanies;
                settingsData.companyNames = mergedCompanies.map((c: any) => c.name);

                const settingsFingerprint = JSON.stringify({
                    id: settingsData.activeFiscalYearId,
                    tn: settingsData.currentTrackingNumber,
                    bgM: settingsData.bgMode,
                    bgP: settingsData.bgPreset,
                    bgB: settingsData.customBgBlur,
                    bgA: settingsData.customBgAdapt,
                    bgILen: typeof settingsData.customBgImage === 'string' ? settingsData.customBgImage.length : 0,
                    cLen: settingsData.companies?.length || 0,
                    scLen: settingsData.savedContacts?.length || 0,
                    rpKeys: settingsData.rolePermissions ? Object.keys(settingsData.rolePermissions).length : 0,
                    ver: (settingsData as any).updatedAt || (settingsData as any)._rev || 0
                });
                const prevSettingsFp = (window as any).__dlkamLastSettingsFp;
                if (!silent || prevSettingsFp !== settingsFingerprint) {
                    (window as any).__dlkamLastSettingsFp = settingsFingerprint;
                    setSettings(settingsData);
                }
                
                // Sync global background image & theme settings ONLY when actually changed (prevents Layout thrashing)
                let themeBgChanged = false;
                if (settingsData.customBgImage) {
                    if (localStorage.getItem('app_custom_bg_image') !== settingsData.customBgImage) {
                        localStorage.setItem('app_custom_bg_image', settingsData.customBgImage);
                        themeBgChanged = true;
                    }
                } else if (settingsData.customBgImage === null) {
                    if (localStorage.getItem('app_custom_bg_image') !== null) {
                        localStorage.removeItem('app_custom_bg_image');
                        themeBgChanged = true;
                    }
                }
                if (settingsData.bgMode && localStorage.getItem('app_bg_mode') !== settingsData.bgMode) {
                    localStorage.setItem('app_bg_mode', settingsData.bgMode);
                    themeBgChanged = true;
                }
                if (settingsData.bgPreset && localStorage.getItem('app_preset_bg') !== settingsData.bgPreset) {
                    localStorage.setItem('app_preset_bg', settingsData.bgPreset);
                    themeBgChanged = true;
                }
                if (settingsData.customBgBlur !== undefined) {
                    const nextBlur = settingsData.customBgBlur.toString();
                    if (localStorage.getItem('app_custom_bg_blur') !== nextBlur) {
                        localStorage.setItem('app_custom_bg_blur', nextBlur);
                        themeBgChanged = true;
                    }
                }
                if (settingsData.customBgAdapt !== undefined) {
                    const nextAdapt = settingsData.customBgAdapt ? 'true' : 'false';
                    if (localStorage.getItem('app_custom_bg_adapt') !== nextAdapt) {
                        localStorage.setItem('app_custom_bg_adapt', nextAdapt);
                        themeBgChanged = true;
                    }
                }
                if (themeBgChanged) {
                    window.dispatchEvent(new Event('APP_THEME_BG_CHANGED'));
                }

                // Sync financial year state from server settings
                if (settingsData.activeFiscalYearId && settingsData.fiscalYears) {
                    const activeYear = settingsData.fiscalYears.find(y => y.id === settingsData.activeFiscalYearId);
                    if (activeYear) setFinancialYearState(prev => (prev === activeYear.label ? prev : activeYear.label));
                }
            }
        }).catch(err => console.error("Settings load error", err));

        if (!silent && !hasLiveSync) {
            setDbConnectionStatus('connecting');
        }

        const areOrdersEqual = (arr1: PaymentOrder[], arr2: PaymentOrder[]) => {
            if (arr1.length !== arr2.length) return false;
            for (let i = 0; i < arr1.length; i++) {
                if (arr1[i].id !== arr2[i].id || arr1[i].status !== arr2[i].status || arr1[i].updatedAt !== arr2[i].updatedAt) {
                    return false;
                }
            }
            return true;
        };
        const areChatEqual = (arr1: ChatMessage[], arr2: ChatMessage[]) => {
            if (arr1.length !== arr2.length) return false;
            const checkCount = Math.min(arr1.length, 15);
            for (let i = 0; i < checkCount; i++) {
                const idx1 = arr1.length - 1 - i;
                const idx2 = arr2.length - 1 - i;
                if (arr1[idx1].id !== arr2[idx2].id || arr1[idx1].timestamp !== arr2[idx2].timestamp || arr1[idx1].isEdited !== arr2[idx2].isEdited || (arr1[idx1].readBy?.length || 0) !== (arr2[idx2].readBy?.length || 0)) {
                    return false;
                }
            }
            let readSum1 = 0;
            let readSum2 = 0;
            for (let i = 0; i < arr1.length; i++) {
                readSum1 += arr1[i].readBy?.length || 0;
                readSum2 += arr2[i].readBy?.length || 0;
            }
            return readSum1 === readSum2;
        };

        const applyOrdersList = (rawOrders: any) => {
            const safeList = Array.isArray(rawOrders) ? rawOrders.map((o: any) => ({
                ...o,
                paymentDetails: Array.isArray(o.paymentDetails) ? o.paymentDetails : [],
                attachments: Array.isArray(o.attachments) ? o.attachments : []
            })) : [];
            setHasLiveSync(true);
            setDbConnectionStatus('connected');
            setDbConnectionError('');
            setOrders(prev => areOrdersEqual(prev, safeList) ? prev : safeList);
            return safeList;
        };

        const applyUsersList = (rawUsers: any) => {
            if (Array.isArray(rawUsers) && rawUsers.length > 0) {
                setAppUsers(prev => {
                    if (prev.length === rawUsers.length && prev.every((u, i) => u.id === rawUsers[i]?.id && u.role === rawUsers[i]?.role && u.fullName === rawUsers[i]?.fullName && (u as any).lastSeen === (rawUsers[i] as any)?.lastSeen)) {
                        return prev;
                    }
                    return rawUsers;
                });
            }
            return rawUsers;
        };

        const applyGroupsList = (rawGroups: any) => {
            if (Array.isArray(rawGroups)) {
                setAppGroups(prev => {
                    if (prev.length === rawGroups.length && prev.every((g, i) => g.id === rawGroups[i]?.id && g.name === rawGroups[i]?.name && (g.members?.length || 0) === (rawGroups[i]?.members?.length || 0))) {
                        return prev;
                    }
                    return rawGroups;
                });
            }
            return rawGroups;
        };

        const applyTaskGroupsList = (rawTaskGroups: any) => {
            if (Array.isArray(rawTaskGroups)) {
                setAppTaskGroups(prev => {
                    if (prev.length === rawTaskGroups.length && prev.every((g, i) => g.id === rawTaskGroups[i]?.id && g.name === rawTaskGroups[i]?.name && (g.members?.length || 0) === (rawTaskGroups[i]?.members?.length || 0))) {
                        return prev;
                    }
                    return rawTaskGroups;
                });
            }
            return rawTaskGroups;
        };

        const applyMessagesList = (rawMessages: any) => {
            const currentULower = currentUser.username.toLowerCase();
            const safeMsgs = (Array.isArray(rawMessages) ? rawMessages : []).map((m: any) => {
                if (locallyReadMessageIdsRef.current.has(m.id)) {
                    const alreadyRead = m.readBy?.some((u: string) => u.toLowerCase() === currentULower);
                    if (alreadyRead) {
                        locallyReadMessageIdsRef.current.delete(m.id);
                        return m;
                    }
                    return { ...m, readBy: [...(m.readBy || []), currentUser.username] };
                }
                return m;
            });
            setChatMessages(prev => areChatEqual(prev, safeMsgs) ? prev : safeMsgs);
            return safeMsgs;
        };

        // =========================================================================
        // GTA6-STYLE LOGIN ZONE STREAMING:
        // On initial login / non-silent load, load ONLY the active landing zone immediately
        // so the user enters their exact module in milliseconds without waiting for all 8 ERP collections!
        // Non-active zones stream quietly right afterward during browser idle time.
        // =========================================================================
        const currentTabKey = String(activeTabRef.current || activeTab || 'dashboard');
        const isFirstZoneBoot = isFirstLoad.current;
        const isOrderZone = ['dashboard', 'manage', 'create', 'reports', 'calendar', 'settings'].includes(currentTabKey);
        const isChatZone = currentTabKey === 'chat';
        const isIsolatedModuleZone = ['industrial-erp', 'warehouse', 'trade', 'purchase', 'secretariat', 'meetings', 'sayan-panel', 'customers', 'ai-assistant'].includes(currentTabKey);

        const notifsPromise = apiCall<any[]>(`/notifications?username=${encodeURIComponent(currentUser.username)}&role=${encodeURIComponent(currentUser.role)}`).catch(err => {
            if (err?.isAuthExpired) throw err;
            console.warn("Notifications fetch warning", err);
            return null;
        });

        let safeOrders: PaymentOrder[] = [];
        let safeMessages: ChatMessage[] = [];
        let groupsData: any = null;
        let notifsData: any = null;

        if (isFirstZoneBoot && isIsolatedModuleZone) {
            // Landing directly in Accounting / Warehouse / Trade / Secretariat:
            // Do NOT block entry with orders/chat/groups! Only fetch lightweight notifications immediately.
            notifsData = await notifsPromise;
            setHasLiveSync(true);
            setDbConnectionStatus('connected');
            setDbConnectionError('');
            if (!silent) setLoading(false);

            // Quietly warm non-active zones in background after active module finishes painting
            setTimeout(() => {
                Promise.allSettled([
                    getUsers().then(applyUsersList),
                    getOrders().then((o) => {
                        const mapped = applyOrdersList(o);
                        checkChequeAlerts(mapped);
                    }),
                    getGroups().then(applyGroupsList),
                    getTaskGroups().then(applyTaskGroupsList),
                    getMessages().then(applyMessagesList),
                    getSystemAnnouncements().catch(() => [])
                ]).catch(() => {});
            }, 1400);
        } else if (isFirstZoneBoot && isChatZone) {
            // Landing directly in Chat: load chat + groups + users + notifications immediately; defer orders
            const [nRes, , msgRes, grpRes] = await Promise.all([
                notifsPromise,
                getUsers().then(applyUsersList),
                getMessages().then(applyMessagesList),
                getGroups().then(applyGroupsList),
                getTaskGroups().then(applyTaskGroupsList)
            ]);
            notifsData = nRes;
            safeMessages = msgRes;
            groupsData = grpRes;
            setHasLiveSync(true);
            setDbConnectionStatus('connected');
            setDbConnectionError('');
            if (!silent) setLoading(false);

            setTimeout(() => {
                Promise.allSettled([
                    getOrders().then((o) => {
                        const mapped = applyOrdersList(o);
                        checkChequeAlerts(mapped);
                    }),
                    getSystemAnnouncements().catch(() => [])
                ]).catch(() => {});
            }, 1000);
        } else if (isFirstZoneBoot && isOrderZone) {
            // Landing in Dashboard / Orders: load orders + notifications immediately; defer chat/groups/users slightly
            const [ordRes, nRes] = await Promise.all([
                getOrders().then(applyOrdersList),
                notifsPromise
            ]);
            safeOrders = ordRes;
            notifsData = nRes;
            setHasLiveSync(true);
            setDbConnectionStatus('connected');
            setDbConnectionError('');
            if (!silent) setLoading(false);

            setTimeout(() => {
                Promise.allSettled([
                    getUsers().then(applyUsersList),
                    getGroups().then(applyGroupsList),
                    getTaskGroups().then(applyTaskGroupsList),
                    getMessages().then(applyMessagesList),
                    getSystemAnnouncements().catch(() => [])
                ]).catch(() => {});
            }, 800);
        } else {
            // Subsequent background syncs: use allSettled so one slow endpoint never aborts the whole sync
            // or falsely triggers the global "disconnected from central database" banner.
            const [ordSettle, nSettle, usersSettle, msgSettle, , grpSettle] = await Promise.allSettled([
                getOrders().then(applyOrdersList),
                notifsPromise,
                getUsers().then(applyUsersList),
                getMessages().then(applyMessagesList),
                getSystemAnnouncements().catch(() => []),
                getGroups().then(applyGroupsList),
                getTaskGroups().then(applyTaskGroupsList)
            ]);
            const fulfilledAny =
                ordSettle.status === 'fulfilled' ||
                (nSettle.status === 'fulfilled' && nSettle.value !== null) ||
                usersSettle.status === 'fulfilled' ||
                msgSettle.status === 'fulfilled' ||
                grpSettle.status === 'fulfilled';
            if (!fulfilledAny) {
                const firstErr =
                    (ordSettle.status === 'rejected' && ordSettle.reason) ||
                    (usersSettle.status === 'rejected' && usersSettle.reason) ||
                    (msgSettle.status === 'rejected' && msgSettle.reason) ||
                    (grpSettle.status === 'rejected' && grpSettle.reason) ||
                    new Error('عدم برقراری ارتباط با دیتابیس مرکزی');
                throw firstErr;
            }
            if (ordSettle.status === 'fulfilled') safeOrders = ordSettle.value;
            if (nSettle.status === 'fulfilled') notifsData = nSettle.value;
            if (msgSettle.status === 'fulfilled') safeMessages = msgSettle.value;
            if (grpSettle.status === 'fulfilled') groupsData = grpSettle.value;
            setHasLiveSync(true);
            setDbConnectionStatus('connected');
            setDbConnectionError('');
        }

        const isNotFirstSync = !isFirstLoad.current;

        // Process server notifications under ultra smart, responsive, and deduplicated rules
        if (notifsData && Array.isArray(notifsData)) {
            const mappedNotifs = notifsData.map((n: any) => ({
                id: n.id,
                title: n.title,
                message: n.body,
                timestamp: n.createdAt,
                read: n.readBy && n.readBy.includes(currentUser.username),
                url: n.url
            }));
            
            // Clean up / Mark all read or older notifications as shown to ensure cross-device deduplication
            const notifIdsToMark = mappedNotifs
                .filter(n => n.read || isFirstLoad.current)
                .map(n => n.id);
            if (notifIdsToMark.length > 0) {
                markNotificationsAsShownBatch(notifIdsToMark, { skipBackgroundSync: isFirstLoad.current });
            }

            // Cross-Device Auto-Clear: If all notifications for this user are read (e.g. marked read on Windows),
            // automatically clear any active delivered notifications from the Android notification bar & Windows taskbar!
            if (mappedNotifs.length > 0 && mappedNotifs.every(n => n.read)) {
                clearAllActiveNotifications().catch(console.error);
            }

            // If a notification was read on another device while toast was open, auto-close toast
            if (toast && mappedNotifs.some(n => n.read && (n.title === toast.title || n.message === toast.message))) {
                setToast(null);
            }

            const prevIds = notificationsRef.current.map(n => n.id);
            // Filter unread notifications that have not been shown on this device yet
            const unnotifiedUnread = mappedNotifs.filter(n => {
                const isUnread = !n.read;
                const isNotShown = !hasNotificationBeenShown(n.id);
                // Alert if it is a dynamically received new notification (even if previous list was empty!)
                const isDynamicNew = !isFirstLoad.current && !prevIds.includes(n.id);
                
                return isUnread && isNotShown && isDynamicNew;
            });
            
            if (unnotifiedUnread.length > 0) {
                const chronNotifs = [...unnotifiedUnread].sort((a, b) => a.timestamp - b.timestamp);
                
                // Show maximum of 3 notifications elements to prevent UI alarms spam
                const alertsToShow = chronNotifs.slice(-3);
                
                alertsToShow.forEach((latest, index) => {
                    // Do not play sounds or toast ONLY if the user is actively inside THAT exact conversation & focused
                    let isLookingAtSection = false;
                    if (latest.url && activeTabRef.current === 'chat' && document.visibilityState === 'visible') {
                        const path = latest.url.replace(/^\//, '').trim();
                        const cleanPath = path.split('?')[0];
                        if (cleanPath === 'chat') {
                            const activeChat = activeChatChannelRef.current;
                            const searchPart = path.includes('?') ? path.substring(path.indexOf('?')) : '';
                            const params = new URLSearchParams(searchPart);
                            const pvParam = params.get('pv');
                            const groupParam = params.get('group');
                            if (pvParam && activeChat?.type === 'private' && activeChat.id?.toLowerCase() === pvParam.toLowerCase()) {
                                isLookingAtSection = true;
                            } else if (groupParam && (activeChat?.type === 'group' || activeChat?.type === 'task_group') && activeChat.id === groupParam) {
                                isLookingAtSection = true;
                            } else if (!pvParam && !groupParam && activeChat?.type === 'public') {
                                isLookingAtSection = true;
                            }
                        }
                    }
                    
                    if (!isLookingAtSection) {
                        if (latest.title?.includes('یادآور') || latest.title?.includes('تسک') || (latest.url && latest.url.includes('task='))) {
                            playTaskAlarmSound();
                        } else if (index === 0) {
                            playNotificationSound();
                        }
                        
                        setToast({ show: true, title: latest.title, message: latest.message, url: latest.url });
                        if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
                        toastTimeoutRef.current = setTimeout(() => setToast(null), 4000);
                        
                        // Fire native/web push notification alert
                        sendNotification(latest.title, latest.message, { id: latest.id, url: latest.url });
                    }
                });
                
                // Ensure marked as shown locally so they stay completely silent going forward
                markNotificationsAsShownBatch(unnotifiedUnread.map(n => n.id));
            }
            
            // Preserve any local test notifications created in the last 60 seconds so polling doesn't wipe them immediately
            const recentLocals = notificationsRef.current.filter(
                n => n.id.startsWith('local_') && !n.read && (Date.now() - Number(n.timestamp || 0) < 60000)
            );
            const mergedNotifs = [
                ...recentLocals,
                ...mappedNotifs.filter(m => !recentLocals.some(l => l.id === m.id))
            ];
            const prevNotifs = notificationsRef.current;
            const notifsUnchanged =
                prevNotifs.length === mergedNotifs.length &&
                prevNotifs.every((n, idx) => n.id === mergedNotifs[idx]?.id && n.read === mergedNotifs[idx]?.read && n.timestamp === mergedNotifs[idx]?.timestamp);
            notificationsRef.current = mergedNotifs;
            if (!notifsUnchanged) {
                setNotifications(mergedNotifs);
            }
        }

        if (safeMessages && safeMessages.length > 0) {
            const currentU = currentUser.username.toLowerCase();
            // 1. Cross-device read sync: mark all messages read by currentUser as shown so they never alert (batched in memory)
            const readMsgIds: string[] = [];
            for (let i = 0; i < safeMessages.length; i++) {
                const m = safeMessages[i];
                if (m.readBy?.some((u: string) => u.toLowerCase() === currentU)) {
                    readMsgIds.push(m.id);
                }
            }
            if (readMsgIds.length > 0) {
                markNotificationsAsShownBatch(readMsgIds, { skipBackgroundSync: true });
            }

            // 2. Alert for incoming chat messages across ALL tabs (Dashboard, Warehouse, Secretariat, etc.)
            if (!isFirstLoad.current) {
                const newUnreadChatMessages = safeMessages.filter(m => {
                    if (m.senderUsername?.toLowerCase() === currentU) return false;
                    if (m.readBy?.some((u: string) => u.toLowerCase() === currentU)) return false;
                    if (hasNotificationBeenShown(m.id) || hasNotificationBeenShown(`chat_pv_${m.id}`)) return false;
                    
                    // Validate intended audience
                    const isDirectPV = m.recipient && m.recipient.toLowerCase() === currentU;
                    const isGroupForMe = m.groupId && Array.isArray(groupsData) && groupsData.some((g: any) => g.id === m.groupId);
                    const isPublic = !m.recipient && !m.groupId;
                    if (!isDirectPV && !isGroupForMe && !isPublic) return false;

                    // If user is actively inside this exact conversation right now, do not fire external notification
                    const activeChat = activeChatChannelRef.current;
                    const isLookingAtThisChat = activeTabRef.current === 'chat' &&
                        document.visibilityState === 'visible' &&
                        Boolean(activeChat) && (
                            (activeChat?.type === 'private' && !m.groupId && activeChat.id?.toLowerCase() === m.senderUsername?.toLowerCase()) ||
                            ((activeChat?.type === 'group' || activeChat?.type === 'task_group') && m.groupId && activeChat.id === m.groupId) ||
                            (activeChat?.type === 'public' && !m.recipient && !m.groupId)
                        );

                    return !isLookingAtThisChat;
                });

                if (newUnreadChatMessages.length > 0) {
                    const latestChat = newUnreadChatMessages[newUnreadChatMessages.length - 1];
                    const notifKey = `chat_pv_${latestChat.id}`;
                    const title = latestChat.sender ? `پیام از ${latestChat.sender}` : 'پیام جدید در گفتگو';
                    const body = latestChat.message || (latestChat.audioUrl ? '🎤 پیام صوتی' : '📎 فایل ضمیمه');
                    const targetUrl = latestChat.groupId
                        ? `/chat?group=${latestChat.groupId}`
                        : latestChat.recipient
                            ? `/chat?pv=${latestChat.senderUsername}`
                            : '/chat';
                    
                    playNotificationSound();
                    setToast({ show: true, title, message: body, url: targetUrl });
                    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
                    toastTimeoutRef.current = setTimeout(() => setToast(null), 4000);
                    // IMPORTANT: Call sendNotification BEFORE marking notifKey as shown, otherwise sendNotification aborts immediately!
                    sendNotification(title, body, { id: notifKey, url: targetUrl, tab: 'chat', type: latestChat.recipient ? 'chat_pv' : 'chat_group' });
                    markNotificationAsShown(latestChat.id);
                }
            }

            const lastMsg = safeMessages[safeMessages.length - 1];
            lastChatMsgIdRef.current = lastMsg.id;
        }

        if (isFirstLoad.current) { checkChequeAlerts(safeOrders); }
        
        localStorage.setItem(NOTIFICATION_CHECK_KEY, Date.now().toString());
        isFirstLoad.current = false;
    } catch (error: any) { 
        console.error("Failed to load live database data", error);
        scheduleDeferredDisconnectBanner(
            error?.message || 'عدم برقراری ارتباط با دیتابیس مرکزی',
            { isTimeout: Boolean(error?.isTimeout) }
        );
    } finally { 
        if (!silent) setLoading(false); 
        isSyncingRef.current = false;
        isFirstLoad.current = false;
        if (syncPendingRef.current) {
            syncPendingRef.current = false;
            setTimeout(() => {
                loadData(true);
            }, 100);
        }
    }
  };

  const checkChequeAlerts = (list: PaymentOrder[]) => {
      const now = new Date();
      let alertCount = 0;
      list.forEach(order => {
          if (order.paymentDetails && Array.isArray(order.paymentDetails)) {
              order.paymentDetails.forEach(detail => {
                  if (detail.method === PaymentMethod.CHEQUE && detail.chequeDate) {
                      const dueDate = parsePersianDate(detail.chequeDate);
                      if (dueDate) {
                          const diffTime = dueDate.getTime() - now.getTime();
                          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                          if (diffDays <= 2 && diffDays >= 0) { alertCount++; }
                      }
                  }
              });
          }
      });
      if (alertCount > 0) { addAppNotification('هشدار سررسید چک', `${alertCount} چک در ۲ روز آینده سررسید می‌شوند.`); }
  };

  // --- REAL-TIME OPTIMISTIC ORDER SYNC (ZERO REFRESH) ---
  useEffect(() => {
    const handleOrderOptimistic = (e: any) => {
        const { orderId, targetStatus, updates, isDeleted, isNew, order } = e.detail || {};
        if (isDeleted && orderId) {
            setOrders(prev => prev.filter(o => o.id !== orderId));
        } else if (isNew && order) {
            setOrders(prev => [order, ...prev.filter(o => o.id !== order.id)]);
        } else if (orderId && targetStatus) {
            setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: targetStatus, ...(updates || {}) } : o));
        }
    };
    const handleOrderSynced = (e: any) => {
        const { allOrders } = e.detail || {};
        if (Array.isArray(allOrders) && allOrders.length > 0) {
            setOrders(allOrders);
        }
    };
    window.addEventListener('ORDER_OPTIMISTIC_APPLY' as any, handleOrderOptimistic);
    window.addEventListener('ORDER_BACKGROUND_SYNCED' as any, handleOrderSynced);
    return () => {
        window.removeEventListener('ORDER_OPTIMISTIC_APPLY' as any, handleOrderOptimistic);
        window.removeEventListener('ORDER_BACKGROUND_SYNCED' as any, handleOrderSynced);
    };
  }, []);

  useEffect(() => {
      let lastFocusTriggerAt = 0;
      const triggerReload = (force = false) => {
          if (!currentUser || isPublicBioView) return;
          const now = Date.now();
          if (!force && now - lastFocusTriggerAt < 45000) return;
          lastFocusTriggerAt = now;
          loadData(true);
      };

      const handleAppStateChange = async (state: any) => {
          if (state.isActive) {
              try {
                  const nativePayload = readNativePendingNotificationPayload();
                  if (nativePayload && (nativePayload.url || nativePayload.title || nativePayload.body)) {
                      navigateFromNotificationUrl(nativePayload.url, nativePayload.title, nativePayload.body);
                  }
              } catch (_) {}
              triggerReload();
          }
      };
      
      let listener: any;
      
      if (Capacitor.isNativePlatform()) {
          CapacitorApp.addListener('appStateChange', handleAppStateChange).then(l => { listener = l; });
      }
      
      const handleOnlineReload = () => triggerReload(true);
      const handleFocusReload = () => triggerReload(false);
      window.addEventListener('focus', handleFocusReload);
      window.addEventListener('online', handleOnlineReload);
      
      const handleVisibilityChange = () => {
          if (document.visibilityState === 'visible') {
              triggerReload(false);
          }
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => { 
        if (listener) listener.remove(); 
        window.removeEventListener('focus', handleFocusReload);
        window.removeEventListener('online', handleOnlineReload);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      };
  }, [currentUser]);

  // --- RECURRING 10-MINUTE TASK REMINDER WATCHDOG FOR TAGGED USERS ---
  useEffect(() => {
    if (!currentUser || isPublicBioView) return;

    const checkTaskAlarms = async () => {
      try {
        const taskList = await getTasks().catch(() => []);
        if (!Array.isArray(taskList) || taskList.length === 0) return;

        const now = Date.now();
        const currentUsernameLower = (currentUser.username || '').trim().toLowerCase();
        const myPendingReminderTasks = taskList.filter((t: GroupTask) => {
          if (t.status === 'completed' || !t.recurringReminder) return false;

          // Collect all specifically tagged / assigned users for this task
          const taggedUsers: string[] = [];
          if (Array.isArray(t.assignedTo) && t.assignedTo.length > 0) {
            t.assignedTo.forEach(u => {
              if (u && typeof u === 'string' && u.trim()) taggedUsers.push(u.trim().toLowerCase());
            });
          }
          if (t.assignee && typeof t.assignee === 'string' && t.assignee.trim()) {
            taggedUsers.push(t.assignee.trim().toLowerCase());
          }

          // Also check inline @mentions in title & description
          const textToCheck = `${t.title || ''} ${t.description || ''}`;
          const mentionRegex = /@([a-zA-Z0-9_\.\-\u0600-\u06FF]+)/g;
          let match;
          while ((match = mentionRegex.exec(textToCheck)) !== null) {
            const mentioned = match[1]?.trim().toLowerCase();
            if (mentioned && !taggedUsers.includes(mentioned)) {
              taggedUsers.push(mentioned);
            }
          }

          // If specific person(s) are tagged, alert ONLY if current user is among the tagged persons
          if (taggedUsers.length > 0) {
            return taggedUsers.includes(currentUsernameLower);
          }

          // If no specific person is tagged, alert only the task creator
          return (t.createdBy || '').trim().toLowerCase() === currentUsernameLower;
        });

        for (const task of myPendingReminderTasks) {
          const intervalMin = Number(task.reminderIntervalMinutes) || 10;
          const intervalMs = intervalMin * 60 * 1000;
          const storageKey = `task_alarm_sent_${task.id}_${currentUser.username}`;
          const lastSentStr = localStorage.getItem(storageKey);
          const lastSent = lastSentStr ? Number(lastSentStr) : (Number(task.createdAt) || 0);

          if (now - lastSent >= intervalMs) {
            localStorage.setItem(storageKey, String(now));
            playTaskAlarmSound();
            setToast({
              show: true,
              title: `⏰ یادآور ${intervalMin} دقیقه‌ای تسک`,
              message: `تسک "${task.title}" منتظر اقدام شماست.`
            });
            if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
            toastTimeoutRef.current = setTimeout(() => setToast(null), 4500);

            sendNotification(
              `⏰ یادآور تسک (${intervalMin} دقیقه): ${task.title}`,
              `شما در این تسک تگ شده‌اید و تسک همچنان در انتظار انجام است.`,
              { id: `task_alarm_${task.id}_${now}`, url: `/chat?task=${task.id}` }
            );
          }
        }
      } catch (e) {
        console.error("Task alarm watchdog error:", e);
      }
    };

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      checkTaskAlarms();
    }, 60000);
    const initialTimer = setTimeout(checkTaskAlarms, 6000);

    return () => {
      clearInterval(timer);
      clearTimeout(initialTimer);
    };
  }, [currentUser]);

  useEffect(() => {
    const syncSettings = async () => {
      const rawHost = getServerHost() || 'https://dlkam.ir';
      const lowerHost = rawHost.toLowerCase();
      const host =
        !rawHost ||
        lowerHost.includes('://localhost') ||
        lowerHost.includes('://127.0.0.1') ||
        lowerHost.startsWith('capacitor://')
          ? 'https://dlkam.ir'
          : rawHost;
      try {
        const win = window as any;
        const authToken = getAuthToken() || '';
        const refreshToken = getRefreshToken() || '';
        if (win.DlkamAndroid) {
          if (currentUser && typeof win.DlkamAndroid.syncSessionCredentialsNative === 'function') {
            try {
              win.DlkamAndroid.syncSessionCredentialsNative(currentUser.username, currentUser.role, host, authToken, refreshToken);
            } catch {
              win.DlkamAndroid.syncSessionCredentialsNative(currentUser.username, currentUser.role, host);
            }
          } else if (!currentUser && typeof win.DlkamAndroid.clearSessionCredentialsNative === 'function') {
            win.DlkamAndroid.clearSessionCredentialsNative();
          }
        }
      } catch (_) {}

      if (Capacitor.isNativePlatform()) {
        try {
          if (currentUser) {
            const authToken = getAuthToken();
            const refreshToken = getRefreshToken();
            await Preferences.set({ key: 'user_username', value: currentUser.username });
            await Preferences.set({ key: 'user_role', value: currentUser.role });
            await Preferences.set({ key: 'user_logged_in', value: 'true' });
            await Preferences.set({ key: 'app_current_user_data', value: JSON.stringify(currentUser) });
            if (authToken) await Preferences.set({ key: 'app_auth_token', value: authToken });
            if (refreshToken) await Preferences.set({ key: 'app_refresh_token', value: refreshToken });
          } else {
            await Preferences.remove({ key: 'user_username' });
            await Preferences.remove({ key: 'user_role' });
            await Preferences.remove({ key: 'user_logged_in' });
            await Preferences.remove({ key: 'app_current_user_data' });
            await Preferences.remove({ key: 'app_auth_token' });
            await Preferences.remove({ key: 'app_refresh_token' });
          }
          await Preferences.set({ key: 'server_url', value: host });
          console.log('[NativeSync] Synchronized user metadata across Preferences');
        } catch (err) {
          console.error('[NativeSync] Preferences sync failed:', err);
        }
      }
    };
    syncSettings();
  }, [currentUser]);

  useEffect(() => { 
      if (currentUser && !isPublicBioView) { 
          loadData(false); 
          // Ultra-efficient enterprise polling: 60s when visible, paused when hidden/minimized
          // (SSE pushes real-time background alerts; single consolidated focus/visibility listener handles resume)
          const intervalId = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            if (!isPublicBioView) loadData(true);
          }, 60000); 
          
          // Heartbeat for Last Seen (Every 2 minutes when active)
          const heartbeatId = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            if (!isPublicBioView) apiCall('/heartbeat', 'POST', { username: currentUser.username }).catch(console.error);
          }, 120000);

          return () => { 
              clearInterval(intervalId); 
              clearInterval(heartbeatId);
          }; 
      } 
  }, [currentUser, isPublicBioView]);

  useEffect(() => {
      if (!currentUser) return;
      
      let fastChatInterval: any = null;
      let isFetchingChat = false;
      if (activeTab === 'chat') {
          const fetchChatMessages = async () => {
              if (typeof document !== 'undefined' && document.hidden) return;
              if (isFetchingChat) return;
              isFetchingChat = true;
              try {
                  const messagesData = await getMessages();
                  const currentULower = currentUser.username.toLowerCase();
                  const safeMessages = (Array.isArray(messagesData) ? messagesData : []).map(m => {
                      if (locallyReadMessageIdsRef.current.has(m.id)) {
                          const alreadyRead = m.readBy?.some((u: string) => u.toLowerCase() === currentULower);
                          if (alreadyRead) {
                              locallyReadMessageIdsRef.current.delete(m.id);
                              return m;
                          }
                          return { ...m, readBy: [...(m.readBy || []), currentUser.username] };
                      }
                      return m;
                  });
                  setChatMessages(prev => {
                      if (prev.length !== safeMessages.length) return safeMessages;
                      if (prev.length > 0 && safeMessages.length > 0) {
                          const pLast = prev[prev.length - 1];
                          const sLast = safeMessages[safeMessages.length - 1];
                          const pReadSum = prev.reduce((acc, m) => acc + (m.readBy?.length || 0), 0);
                          const sReadSum = safeMessages.reduce((acc, m) => acc + (m.readBy?.length || 0), 0);
                          if (pLast.id !== sLast.id || pLast.timestamp !== sLast.timestamp || pReadSum !== sReadSum) {
                              return safeMessages;
                          }
                      }
                      return prev;
                  });
              } catch (e) {
                  console.error("Fast chat poll failed", e);
              } finally {
                  isFetchingChat = false;
              }
          };
          
          fastChatInterval = setInterval(fetchChatMessages, 8000);
      }
      
      return () => {
          if (fastChatInterval) clearInterval(fastChatInterval);
      };
  }, [currentUser, activeTab]);

  useEffect(() => {
      if (currentUser) {
          setupNativePushNotifications(currentUser.username, currentUser.role).catch(console.error);
          initSSENotificationClient(currentUser);
      } else {
          disconnectSSENotificationClient();
      }
      return () => {
          disconnectSSENotificationClient();
      };
  }, [currentUser]);

  // Real-time Chat message injection, SSE notification injection, and Windows Action Center navigation listeners
  useEffect(() => {
      const handleRealtimeChat = (e: any) => {
          const msg = e.detail;
          if (!msg || !msg.id) return;
          setChatMessages(prev => {
              if (prev.some(m => m.id === msg.id)) return prev;
              return [...prev, msg];
          });
      };

      const handleRealtimeNotification = (e: any) => {
          const data = e.detail;
          if (!data || !data.title) return;
          const notifId = data.id || `rt_${Date.now()}`;
          const newItem: AppNotification = {
              id: notifId,
              title: data.title,
              message: data.body || data.message || '',
              timestamp: data.createdAt || Date.now(),
              read: false,
              url: data.url
          };
          const alreadyExists = notificationsRef.current.some(n => n.id === notifId);
          if (!alreadyExists) {
              const next = [newItem, ...notificationsRef.current];
              notificationsRef.current = next;
              setNotifications(next);
              if (data.title?.includes('یادآور') || data.title?.includes('تسک') || (data.url && String(data.url).includes('task='))) {
                  playTaskAlarmSound();
              } else {
                  playNotificationSound();
              }
          }
          showToast(newItem.title, newItem.message, newItem.url);
      };

      window.addEventListener('CHAT_MESSAGE_REALTIME', handleRealtimeChat);
      window.addEventListener('REALTIME_NOTIFICATION_RECEIVED', handleRealtimeNotification);

      // Windows Action Center navigation from electron main process
      const electronAPI = (window as any).electronAPI;
      let cleanupElectronNav: any = null;
      if (electronAPI && typeof electronAPI.onNavigate === 'function') {
          cleanupElectronNav = electronAPI.onNavigate((data: any) => {
              navigateFromNotificationUrl(data?.url || data?.tab || '', data?.title, data?.body, data);
          });
      }

      return () => {
          window.removeEventListener('CHAT_MESSAGE_REALTIME', handleRealtimeChat);
          window.removeEventListener('REALTIME_NOTIFICATION_RECEIVED', handleRealtimeNotification);
          if (cleanupElectronNav) cleanupElectronNav();
      };
  }, []);

  // Synchronize Active Screen Views with Client and Server Notification read statuses
  useEffect(() => {
      if (!currentUser || notifications.length === 0) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      
      let targetUrls: string[] = [];
      const currentChatId = directChatTarget?.id || activeChatChannel?.id;
      const currentChatType = directChatTarget?.type || activeChatChannel?.type;
      if (activeTab === 'chat' && currentChatId) {
          // Only auto-dismiss notifications for this specific conversation, NOT all unread chats!
          if (currentChatType === 'public') {
              targetUrls = ['/chat', 'chat'];
          } else {
              targetUrls = [
                  `/chat?pv=${currentChatId}`,
                  `/chat?group=${currentChatId}`,
                  `chat?pv=${currentChatId}`,
                  `chat?group=${currentChatId}`
              ];
          }
      } else if (activeTab === 'manage' || activeTab === 'manage-orders') {
          targetUrls = ['/payment-approvals', '/payment-orders', 'payment-approvals', 'payment-orders'];
      } else if (activeTab === 'manage-exit' || activeTab === 'manage-invoices') {
          targetUrls = ['/exit-permits', '/exit-approvals', 'exit-permits', 'exit-approvals'];
      }
      
      if (targetUrls.length > 0) {
          const unreadMatched = notifications.filter(n => {
              if (n.read || !n.url) return false;
              // Match exact URL for specific chat queries, or clean base path for non-chat tabs
              if (activeTab === 'chat') {
                  return targetUrls.some(t => n.url!.toLowerCase() === t.toLowerCase());
              }
              const cleanUrl = n.url.split('?')[0];
              return targetUrls.includes(n.url) || targetUrls.includes(cleanUrl);
          });
          if (unreadMatched.length > 0) {
              unreadMatched.forEach(n => {
                  removeNotification(n.id);
              });
          }
      }
  }, [activeTab, notifications, currentUser, directChatTarget, activeChatChannel]);

  const handleOrderCreated = () => { loadData(); setManageOrdersInitialTab('current'); setDashboardStatusFilter(null); setActiveTab('manage'); };
  const handleLogin = (user: User) => { 
      currentUserRef.current = user;
      setCurrentUser(user); 
      syncServiceWorkerAuth(user).catch(console.error);
      if (!pendingNotificationUrlRef.current) {
          setActiveTab('dashboard');
          setTabHistory(['dashboard']);
          try {
              if (typeof window !== 'undefined' && window.location.hash && window.location.hash !== '#dashboard') {
                  window.history.replaceState({ tab: 'dashboard' }, '', `${window.location.pathname}${window.location.search}#dashboard`);
              }
          } catch {}
      }
  };
  const handleViewArchive = () => { setManageOrdersInitialTab('archive'); setDashboardStatusFilter(null); setActiveTab('manage'); };
  const handleDashboardFilter = (status: any) => { setDashboardStatusFilter(status); setManageOrdersInitialTab('current'); setActiveTab('manage'); };

  const handleGoToPaymentApprovals = () => {
      let filter: any = 'pending_all';
      if (currentUser) {
          const permissions = getRolePermissions(currentUser.role, settings || null);
          if (currentUser.role === UserRole.FINANCIAL || permissions.canApproveFinancial) filter = 'cartable_financial';
          else if (currentUser.role === UserRole.MANAGER || permissions.canApproveManager) filter = 'cartable_manager';
          else if (currentUser.role === UserRole.CEO || permissions.canApproveCeo) filter = 'cartable_ceo';
      }
      setDashboardStatusFilter(filter);
      setManageOrdersInitialTab('current');
      setActiveTab('manage');
  };

    const handleGoToExitApprovals = () => { 
      setExitPermitStatusFilter('pending'); 
      if (currentUser?.role === UserRole.CEO || currentUser?.role === UserRole.SALES_MANAGER) {
          setActiveTab('manage-invoices'); 
      } else {
          setActiveTab('manage-exit'); 
      }
    };
  const [warehouseInitialTab, setWarehouseInitialTab] = useState<any>('dashboard');
  const handleGoToWarehouseApprovals = () => { setWarehouseInitialTab('approvals'); setActiveTab('warehouse'); };
    const [purchaseInitialTab, setPurchaseInitialTab] = useState<'DASHBOARD' | 'REQUESTS' | 'PARTS' | 'KARDEX' | 'ARCHIVE'>('DASHBOARD');
  const handleGoToPurchaseApprovals = () => { setPurchaseInitialTab('DASHBOARD'); setActiveTab('purchase'); };

  const handleChatMessagesRead = (msgIds: string[]) => {
      if (!currentUser || !Array.isArray(msgIds) || msgIds.length === 0) return;
      const currentU = currentUser.username.toLowerCase();
      const idsSet = new Set(msgIds);
      msgIds.forEach(id => locallyReadMessageIdsRef.current.add(id));
      setChatMessages(prev => prev.map(m => {
          if (!idsSet.has(m.id)) return m;
          if (m.readBy?.some(u => u.toLowerCase() === currentU)) return m;
          return { ...m, readBy: [...(m.readBy || []), currentUser.username] };
      }));
  };

  const unreadChatCount = useMemo(() => {
      if (!currentUser || !currentUser.username) return 0;
      const currentU = currentUser.username.toLowerCase();
      const isAdmin = currentUser.role === UserRole.ADMIN;
      const knownUsersSet = appUsers.length > 0
          ? new Set(appUsers.map(u => String(u.username || '').toLowerCase()).filter(Boolean))
          : null;

      return chatMessages.filter(m => {
          if ((m as any).isDeleted) return false;
          if (Array.isArray((m as any).deletedFor) && (m as any).deletedFor.some((u: string) => String(u).toLowerCase() === currentU)) return false;

          const senderLower = String(m.senderUsername || '').toLowerCase();
          const recipientLower = String(m.recipient || '').toLowerCase();
          const isSystem = senderLower === 'system' || m.role === 'system' || m.sender === 'سیستم';

          if (!isSystem && (!senderLower || senderLower === currentU)) return false;
          if (m.readBy?.some(u => String(u || '').toLowerCase() === currentU)) return false;

          // Match exact same channel precedence & visibility rules as ChatRoom.tsx:
          // 1. System channel
          if (isSystem) {
              return !recipientLower || recipientLower === currentU;
          }
          // 2. Group / Task Group channel
          if (m.groupId) {
              const grp = appGroups.find(g => g.id === m.groupId) || appTaskGroups.find(g => g.id === m.groupId);
              if (!grp) return false; // Orphaned/deleted group messages are never visible in ChatRoom
              return isAdmin || (Array.isArray(grp.members) && grp.members.some(mem => String(mem || '').toLowerCase() === currentU)) || grp.createdBy?.toLowerCase() === currentU;
          }
          // 3. Public channel
          if (!recipientLower) {
              return true;
          }
          // 4. Private channel (only count senders who actually exist in the visible ChatRoom user list)
          if (recipientLower === currentU) {
              if (knownUsersSet && !knownUsersSet.has(senderLower)) return false;
              return true;
          }
          return false;
      }).length;
  }, [chatMessages, currentUser, appGroups, appTaskGroups, appUsers]);

  const toastStyle = useMemo(() => {
     if (!toast || !toast.title) return null;
     const titleText = toast.title.toLowerCase();
     const msgText = (toast.message || '').toLowerCase();
     const combined = `${titleText} ${msgText}`;
     
     if (combined.includes('گفتگو') || combined.includes('پیام') || combined.includes('چت') || combined.includes('گروه') || combined.includes('پیام جدید')) {
         return {
             gradient: 'from-emerald-500 to-teal-600',
             icon: <MessageSquare size={20} className="text-white" />,
             badge: 'پیام گفتگو',
             badgeBg: 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400',
             barColor: 'bg-emerald-500'
         };
     }
     
     if (combined.includes('ابطال') || combined.includes('کنسل') || combined.includes('رد شد') || combined.includes('خطا')) {
         return {
             gradient: 'from-rose-500 to-red-600',
             icon: <AlertTriangle size={20} className="text-white animate-bounce" />,
             badge: 'هشدار ابطال',
             badgeBg: 'bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400',
             barColor: 'bg-rose-500'
         };
     }

     if (combined.includes('خروج') || combined.includes('سند خروج') || combined.includes('باربری') || combined.includes('مجوز')) {
         return {
             gradient: 'from-amber-600 to-orange-500',
             icon: <FileWarning size={20} className="text-white" />,
             badge: 'حواله خروج کارخانه',
             badgeBg: 'bg-amber-50 dark:bg-amber-950/30 text-amber-600 dark:text-amber-400',
             barColor: 'bg-amber-500'
         };
     }

     if (combined.includes('پرداخت') || combined.includes('تایید مالی') || combined.includes('صندوق') || combined.includes('چک') || combined.includes('حواله')) {
         return {
             gradient: 'from-blue-500 to-indigo-600',
             icon: <CreditCard size={20} className="text-white" />,
             badge: 'مالی و پرداخت',
             badgeBg: 'bg-blue-50 dark:bg-blue-950/30 text-blue-600 dark:text-blue-400',
             barColor: 'bg-blue-500'
         };
     }

     return {
         gradient: 'from-indigo-500 to-purple-600',
         icon: <BellRing size={20} className="text-white" />,
         badge: 'اعلان سیستم',
         badgeBg: 'bg-indigo-50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400',
         barColor: 'bg-indigo-500'
     };
  }, [toast]);

  const getModuleTitle = (tabId: string): string => {
    return getSidebarLabel(tabId, allowedNavItems);
  };

  const renderModuleContent = (tabId: string, isSecondary = false) => {
    if (!currentUser) return null;
    switch (tabId) {
      case 'dashboard':
        return (
          <Dashboard 
              orders={orders} 
              settings={settings} 
              currentUser={currentUser} 
              onViewArchive={handleViewArchive} 
              onFilterByStatus={handleDashboardFilter} 
              onGoToPaymentApprovals={handleGoToPaymentApprovals} 
              onGoToExitApprovals={handleGoToExitApprovals} 
              onGoToBijakApprovals={handleGoToWarehouseApprovals} 
              onGoToPurchaseApprovals={handleGoToPurchaseApprovals} 
              onNavigate={(tab) => {
                if (isSecondary) setSecondaryTab(tab);
                else setActiveTab(tab);
              }}
              financialYear={financialYear} 
              activeTab={tabId}
              onGoToTaskGroup={(groupId, taskId) => {
                  setDirectChatTarget({ type: 'task_group', id: groupId, taskId });
                  if (isSecondary) setSecondaryTab('chat');
                  else setActiveTab('chat');
              }}
          />
        );
      case 'create':
        return <div className="page-transition w-full"><CreateOrder onSuccess={handleOrderCreated} currentUser={currentUser} /></div>;
      case 'manage':
        return <div className="page-transition w-full"><ManageOrders orders={orders} refreshData={() => loadData(true)} currentUser={currentUser} initialTab={manageOrdersInitialTab} settings={settings} statusFilter={dashboardStatusFilter} financialYear={financialYear} /></div>;
      case 'create-exit':
        return <div className="page-transition w-full"><CreateExitPermit onSuccess={() => (isSecondary ? setSecondaryTab('manage-exit') : setActiveTab('manage-exit'))} currentUser={currentUser} /></div>;
      case 'manage-invoices':
        return <div className="page-transition w-full"><ErrorBoundary><ManageExitPermits currentUser={currentUser} settings={settings} statusFilter={exitPermitStatusFilter} financialYear={financialYear} mode="INVOICE" /></ErrorBoundary></div>;
      case 'manage-exit':
        return <div className="page-transition w-full"><ErrorBoundary><ManageExitPermits currentUser={currentUser} settings={settings} statusFilter={exitPermitStatusFilter} financialYear={financialYear} mode="EXIT" /></ErrorBoundary></div>;
      case 'warehouse':
        return <div className="page-transition w-full"><WarehouseModule currentUser={currentUser} settings={settings} initialTab={warehouseInitialTab} financialYear={financialYear} /></div>;
      case 'industrial-erp':
        return (currentUser.role === UserRole.ADMIN || getRolePermissions(currentUser.role, settings, currentUser).canAccessIndustrialErp === true) ? (
          <div className="page-transition w-full"><IndustrialAccountingErpModule currentUser={currentUser} settings={settings} financialYear={financialYear} isActiveTab={isSecondary ? secondaryTab === 'industrial-erp' : (activeTab === 'industrial-erp' || floatingTab === 'industrial-erp')} /></div>
        ) : <div className="p-8 text-center font-bold text-red-500">شما دسترسی لازم برای مشاهده ماژول حسابداری صنعتی را ندارید.</div>;
      case 'trade':
        return <div className="page-transition w-full"><TradeModule currentUser={currentUser} /></div>;
      case 'balances':
        return <div className="page-transition w-full"><CustomerBalanceModule currentUser={currentUser} /></div>;
      case 'sales':
        return <div className="page-transition w-full"><SalesCRMModule /></div>;
      case 'products':
        return <div className="page-transition w-full"><ProductsModule /></div>;
      case 'tickets':
        return <div className="page-transition w-full"><Tickets /></div>;
      case 'ccti':
        return <div className="page-transition w-full"><CctiConverter financialYear={financialYear} currentUser={currentUser} canManageArchive={currentUser.role === UserRole.ADMIN || (settings && getRolePermissions(currentUser.role, settings, currentUser).canManageCctiArchive === true)} /></div>;
      case 'sayan':
        return <div className="page-transition w-full bg-transparent"><SayanReports currentUser={currentUser} settings={settings} onNavigateToChat={(target) => { setDirectChatTarget(target); if (isSecondary) setSecondaryTab('chat'); else setActiveTab('chat'); }} /></div>;
      case 'sayan-operations':
        return <div className="page-transition w-full bg-transparent"><SayanRegistrationsModule currentUser={currentUser} settings={settings} /></div>;
      case 'barcode-to-pc':
        return (currentUser.role === UserRole.ADMIN || getRolePermissions(currentUser.role, settings, currentUser).canAccessBarcodeToPc === true || (currentUser as any).canAccessBarcodeToPc === true) ? (
          <div className="page-transition w-full bg-transparent"><BarcodeToPcBridge currentUser={currentUser} /></div>
        ) : <div className="p-8 text-center font-bold text-red-500">شما دسترسی لازم برای مشاهده بخش بارکدخوان به کامپیوتر را ندارید.</div>;
      case 'users':
        return <div className="page-transition w-full"><ManageUsers /></div>;
      case 'performance':
        return <div className="page-transition w-full"><InvisiblePerformanceCenter /></div>;
      case 'settings':
        return <div className="page-transition w-full"><Settings financialYear={financialYear} settings={settings} onUpdateSettings={setSettings} /></div>;
      case 'knowledge':
      case 'notes':
        return <div className="page-transition w-full"><KnowledgeBaseModule currentUser={currentUser} settings={settings} onUpdateSettings={setSettings} /></div>;
      case 'security':
        return <div className="page-transition w-full"><SecurityModule currentUser={currentUser} financialYear={financialYear} /></div>;
      case 'meetings':
        return <div className="page-transition w-full"><MeetingModule currentUser={currentUser} /></div>;
      case 'purchase':
        return <div className="page-transition w-full"><PurchaseModule currentUser={currentUser} settings={settings || undefined} initialTab={purchaseInitialTab} /></div>;
      case 'secretariat':
        return <div className="page-transition w-full"><SecretariatModule currentUser={currentUser} /></div>;
      case 'cheque-receipts': {
        try { sessionStorage.setItem('sayan_target_sub_tab', 'CHEQUE_RECEIPTS'); } catch {}
        return <div className="page-transition w-full bg-transparent"><SayanRegistrationsModule currentUser={currentUser} settings={settings} /></div>;
      }
      case 'digital-card':
        return (currentUser && (currentUser.role === UserRole.ADMIN || (settings && (getRolePermissions(currentUser.role, settings, currentUser).canAccessDigitalCard === true || getRolePermissions(currentUser.role, settings, currentUser).canManageDigitalCard === true)) || (currentUser as any).canAccessDigitalCard === true || (currentUser as any).canManageDigitalCard === true)) ? <div className="page-transition w-full"><DigitalCardModule currentUser={currentUser} settings={settings} /></div> : <div className="p-8 text-center font-bold text-red-500">شما دسترسی لازم برای مشاهده این بخش را ندارید.</div>;
      case 'chat':
        return (
          <div className="flex-1 flex flex-col w-full min-h-0 h-full page-transition">
            <ChatRoom 
                currentUser={currentUser} 
                preloadedMessages={chatMessages}
                onRefresh={() => loadData(true)} 
                sharedData={sharedData}
                onClearSharedData={() => setSharedData(null)}
                onMessagesRead={handleChatMessagesRead}
                directChatTarget={directChatTarget}
                onClearDirectChatTarget={() => setDirectChatTarget(null)}
                onActiveChannelChange={setActiveChatChannel}
                isActiveTab={activeTab === 'chat' || secondaryTab === 'chat' || floatingTab === 'chat'}
            />
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <>
        <AnimatePresence>
            {!isPublicBioView && toast && toast.show && toastStyle && (
                <div className="fixed inset-x-0 top-6 z-[9999999] flex justify-center pointer-events-none w-full px-4">
                    <motion.div
                        initial={{ opacity: 0, y: -45, scale: 0.93 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -35, scale: 0.93 }}
                        transition={{ type: "spring", stiffness: 380, damping: 24 }}
                        drag="y"
                        dragConstraints={{ top: -30, bottom: 30 }}
                        onDragEnd={(e, info) => {
                            if (info.offset.y < -12 || info.offset.y > 20) {
                                closeToast();
                            }
                        }}
                        className="glass-panel border-2 border-white/70 dark:border-white/10 shadow-[0_15px_30px_-5px_rgba(0,0,0,0.18)] rounded-2xl p-3 flex items-center gap-3.5 min-w-[290px] max-w-sm pointer-events-auto cursor-pointer relative bg-white/95 dark:bg-gray-900/95 backdrop-blur-3xl overflow-hidden text-right select-none"
                        onClick={() => {
                            if (toast.url || toast.title || toast.message) {
                                navigateFromNotificationUrl(toast.url || '', toast.title, toast.message);
                            }
                            closeToast();
                        }}
                    >
                        {/* Elegant Left bar */}
                        <div className={`absolute top-0 bottom-0 left-0 w-1.5 ${toastStyle.gradient.split(' ')[0].replace('from-', 'bg-')} shadow-[0_0_10px_rgba(59,130,246,0.3)]`}></div>
                        
                        {/* Rounded Dynamic Icon */}
                        <div className={`bg-gradient-to-tr ${toastStyle.gradient} p-2.5 rounded-2xl text-white shadow-lg flex-shrink-0 flex items-center justify-center`}>
                            {toastStyle.icon}
                        </div>
                        
                        {/* Body labels */}
                        <div className="flex-1 min-w-0 pr-1 select-none">
                            <div className="flex justify-between items-baseline mb-0.5">
                                <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${toastStyle.badgeBg}`}>{toastStyle.badge}</span>
                                <h4 className="font-extrabold text-gray-900 dark:text-white text-xs tracking-tight select-none">{toast.title}</h4>
                            </div>
                            <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed font-semibold max-h-[36px] overflow-hidden text-ellipsis line-clamp-2 select-none">{toast.message}</p>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
        {isPublicBioView ? (
            <div className="fixed inset-0 z-[99999999] w-full h-full overflow-y-auto overscroll-y-contain bg-slate-50 dark:bg-slate-950" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}>
              <Suspense fallback={<div className="min-h-full flex items-center justify-center p-8 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری صفحه...</span></div>}>
                <PublicBioPage 
                    config={publicBioConfig || FALLBACK_BIO_CONFIG}
                />
              </Suspense>
            </div>
        ) : isPublicSurveyView ? (
            <div className="fixed inset-0 z-[99999999] w-full h-full overflow-y-auto overscroll-y-contain bg-slate-950 text-white" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}>
              <Suspense fallback={<div className="min-h-full flex items-center justify-center p-8 text-slate-300 gap-2"><Loader2 size={20} className="animate-spin text-blue-400" /><span className="text-xs font-bold">در حال بارگذاری نظرسنجی...</span></div>}>
                <PublicCustomerSurveyPage />
              </Suspense>
            </div>
        ) : isPublicLotteryView ? (
            <div id="public-lottery-scroll-view" className="public-lottery-scroll-view" tabIndex={0}>
              <Suspense fallback={<div className="min-h-full flex items-center justify-center p-8 text-slate-300 gap-2"><Loader2 size={20} className="animate-spin text-amber-400" /><span className="text-xs font-bold">در حال بارگذاری قرعه‌کشی...</span></div>}>
                <PublicLotteryChoicePage />
              </Suspense>
            </div>
        ) : !currentUser ? (
            <Login onLogin={handleLogin} />
        ) : (
            <>
                <Layout 
            onBack={goBack}
            activeTab={activeTab} 
            setActiveTab={(t) => { setActiveTab(t); if(t!=='warehouse') setWarehouseInitialTab('dashboard'); if(t!=='manage-exit') setExitPermitStatusFilter(null); if(t!=='manage') setDashboardStatusFilter(null); if(t!=='purchase') setPurchaseInitialTab('REQUESTS'); }} 
            currentUser={currentUser} 
            onLogout={handleLogout} 
            notifications={notifications} 
            clearNotifications={() => {
                setNotifications([]);
                notificationsRef.current = [];
                clearAllActiveNotifications();
                if (currentUser) apiCall('/notifications/delete', 'POST', { username: currentUser.username, id: 'all' }).catch(console.error);
            }}
            markAllNotificationsAsRead={() => {
                setNotifications(prev => prev.map(n => ({...n, read: true})));
                notificationsRef.current = notificationsRef.current.map(n => ({...n, read: true}));
                clearAllActiveNotifications();
                if (currentUser) apiCall('/notifications/read', 'POST', { username: currentUser.username, id: 'all' }).catch(console.error);
            }}
            onDeleteNotification={deleteNotification}
            onOpenNotification={(n) => {
                deleteNotification(n.id);
                navigateFromNotificationUrl(n.url || '', n.title, n.message, n as any);
            }}
            onAddNotification={addAppNotification}
            onRemoveNotification={removeNotification}
            financialYear={financialYear}
            setFinancialYear={setFinancialYear}
            settings={settings}
            theme={theme}
            toggleTheme={toggleTheme}
            isDarkMode={isDarkMode}
            onToggleDarkMode={handleToggleDarkMode}
            unreadChatCount={unreadChatCount}
            secondaryTab={secondaryTab}
            onOpenSplitView={() => setIsSplitSelectorOpen(true)}
            onCloseSecondaryTab={handleCloseSecondaryTab}
            onToggleCalculator={() => {
              setIsCalculatorOpen(prev => !prev);
              setIsCalculatorMinimized(false);
            }}
            >
            
            <NotificationController 
                currentUser={currentUser} 
                onNotificationClick={(data) => {
                    navigateFromNotificationUrl(
                        data?.url || data?.targetUrl || data?.link || data?.tab || '',
                        data?.title,
                        data?.body,
                        data
                    );
                }}
            />

            {backgroundJobs.length > 0 && (
                <div className="hidden-print-export" style={{ position: 'absolute', top: '-9999px', left: '-9999px' }}>
                    <div id={`bg-print-voucher-${backgroundJobs[0].order.id}`}>
                        <PrintVoucher order={backgroundJobs[0].order} embed settings={settings || undefined} />
                    </div>
                </div>
            )}

            <div className={`flex-1 relative flex flex-col min-h-0 ${(activeTab === 'chat' || activeTab === 'industrial-erp' || Boolean(secondaryTab)) ? 'h-full overflow-hidden' : ''}`}>
                {loading && (
                    <div className="fixed top-20 right-4 z-[999] bg-white/80 dark:bg-gray-800/80 backdrop-blur-md px-3 py-1.5 rounded-full border border-blue-200 dark:border-blue-800 shadow-lg flex items-center gap-2 animate-fade-in">
                        <Loader2 size={16} className="animate-spin text-blue-600" />
                        <span className="text-[10px] font-bold text-gray-600 dark:text-gray-300">در حال بروزرسانی دیتابیس...</span>
                    </div>
                )}

                {lowDiskAlert && (
                    <div className="mx-2 mt-2 mb-1 p-3 rounded-2xl border border-rose-400 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/80 shadow-md flex flex-wrap items-center justify-between gap-2 z-50" dir="rtl">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <div className="p-2 rounded-xl bg-rose-600 text-white shrink-0">
                                <AlertTriangle size={16} />
                            </div>
                            <div className="min-w-0">
                                <div className="text-xs font-extrabold text-rose-950 dark:text-rose-100">
                                    {lowDiskAlert.critical ? 'ثبت تغییرات متوقف شد — اول فضا خالی کنید!' : 'هشدار کمبود فضای دیسک سرور'}
                                </div>
                                <div className="text-[11px] font-semibold text-rose-800 dark:text-rose-200">
                                    {lowDiskAlert.message}
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={checkServerDiskStatus}
                                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                            >
                                <RefreshCw size={13} />
                                بررسی مجدد
                            </button>
                            {!lowDiskAlert.critical && (
                                <button
                                    type="button"
                                    onClick={() => setLowDiskAlert(null)}
                                    className="p-1.5 rounded-lg text-rose-700 hover:bg-rose-100 dark:text-rose-200 dark:hover:bg-rose-900/50"
                                    aria-label="بستن"
                                >
                                    <X size={15} />
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {dbConnectionStatus === 'disconnected' && (
                    <div className="mx-2 mt-2 mb-1 p-3 rounded-2xl border border-rose-300 dark:border-rose-800/80 bg-rose-50/95 dark:bg-rose-950/60 shadow-sm flex flex-wrap items-center justify-between gap-2 z-40" dir="rtl">
                        <div className="flex items-center gap-2.5 min-w-0">
                            <div className="p-2 rounded-xl bg-rose-500 text-white shrink-0">
                                <WifiOff size={16} />
                            </div>
                            <div className="min-w-0">
                                <div className="text-xs font-extrabold text-rose-900 dark:text-rose-100">
                                    عدم ارتباط با دیتابیس مرکزی ({getServerHost() || (typeof window !== 'undefined' ? window.location.host : '') || 'آدرس سرور نامشخص'})
                                </div>
                                <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 truncate">
                                    {dbConnectionError || 'لطفاً اینترنت یا آدرس سرور را بررسی کنید.'}
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => loadData(false)}
                                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                            >
                                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                                تلاش مجدد
                            </button>
                            {!isWebApp() && (
                                <button
                                    type="button"
                                    onClick={() => setShowNetworkRoleModal(true)}
                                    className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-900/40 transition-colors"
                                >
                                    <Server size={13} />
                                    تنظیمات سرور
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {!hasLiveSync && dbConnectionStatus === 'disconnected' && !loading && activeTab === 'dashboard' ? (
                    <div className="flex-1 flex items-center justify-center p-6">
                        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 rounded-3xl p-6 shadow-xl text-center space-y-4">
                            <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                                <WifiOff size={28} />
                            </div>
                            <h3 className="text-base font-black text-slate-900 dark:text-white">ارتباط با دیتابیس زنده برقرار نیست</h3>
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                برای جلوگیری از نمایش آمار نادرست یا قدیمی، داشبورد تا زمان اتصال موفق به سرور نمایش داده نمی‌شود.
                            </p>
                            {dbConnectionError && (
                                <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">
                                    {dbConnectionError}
                                </div>
                            )}
                            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                <button
                                    type="button"
                                    onClick={() => loadData(false)}
                                    className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-2 transition-colors"
                                >
                                    <RefreshCw size={14} />
                                    اتصال مجدد به دیتابیس
                                </button>
                                {!isWebApp() && (
                                    <button
                                        type="button"
                                        onClick={() => setShowNetworkRoleModal(true)}
                                        className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold flex items-center gap-2 transition-colors"
                                    >
                                        <Server size={14} />
                                        تنظیم آدرس سرور
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                ) : !secondaryTab ? (
                  <>
                  <ErrorBoundary resetKey={activeTab} onResetToDashboard={() => setActiveTab('dashboard')}>
                  <Suspense fallback={<div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری بخش...</span></div>}>
                    <div className={activeTab === 'dashboard' ? 'block h-full page-transition' : 'hidden'}>
                        <Dashboard 
                            orders={orders} 
                            settings={settings} 
                            currentUser={currentUser} 
                            onViewArchive={handleViewArchive} 
                            onFilterByStatus={handleDashboardFilter} 
                            onGoToPaymentApprovals={handleGoToPaymentApprovals} 
                            onGoToExitApprovals={handleGoToExitApprovals} 
                            onGoToBijakApprovals={handleGoToWarehouseApprovals} 
                            onGoToPurchaseApprovals={handleGoToPurchaseApprovals} 
                            onNavigate={(tab) => setActiveTab(tab)}
                            financialYear={financialYear} 
                            activeTab={activeTab}
                            onGoToTaskGroup={(groupId, taskId) => {
                                setDirectChatTarget({ type: 'task_group', id: groupId, taskId });
                                setActiveTab('chat');
                            }}
                        />
                    </div>
                    {activeTab === 'create' && <div className="page-transition flex flex-col flex-1 min-h-0"><CreateOrder onSuccess={handleOrderCreated} currentUser={currentUser} /></div>}
                    {activeTab === 'create-exit' && <div className="page-transition flex flex-col flex-1 min-h-0"><CreateExitPermit onSuccess={() => setActiveTab('manage-exit')} currentUser={currentUser} /></div>}
                    {activeTab === 'manage-invoices' && <div className="page-transition flex flex-col flex-1 min-h-0"><ErrorBoundary><ManageExitPermits currentUser={currentUser} settings={settings} statusFilter={exitPermitStatusFilter} financialYear={financialYear} mode="INVOICE" /></ErrorBoundary></div>}
                    {activeTab === 'manage-exit' && <div className="page-transition flex flex-col flex-1 min-h-0"><ErrorBoundary><ManageExitPermits currentUser={currentUser} settings={settings} statusFilter={exitPermitStatusFilter} financialYear={financialYear} mode="EXIT" /></ErrorBoundary></div>}
                    {activeTab === 'warehouse' && <div className="page-transition flex flex-col flex-1 min-h-0"><WarehouseModule currentUser={currentUser} settings={settings} initialTab={warehouseInitialTab} financialYear={financialYear} /></div>}
                    {activeTab === 'industrial-erp' && !(currentUser.role === UserRole.ADMIN || getRolePermissions(currentUser.role, settings, currentUser).canAccessIndustrialErp === true) && (
                      <div className="p-8 text-center font-bold text-red-500">شما دسترسی لازم برای مشاهده ماژول حسابداری صنعتی را ندارید.</div>
                    )}
                    {activeTab === 'trade' && <div className="page-transition flex flex-col flex-1 min-h-0"><TradeModule currentUser={currentUser} /></div>}
                    {activeTab === 'balances' && <div className="page-transition flex flex-col flex-1 min-h-0"><CustomerBalanceModule currentUser={currentUser} /></div>}
                    {activeTab === 'products' && <div className="page-transition flex flex-col flex-1 min-h-0"><ProductsModule /></div>}
                    {activeTab === 'tickets' && <div className="page-transition flex flex-col flex-1 min-h-0"><Tickets /></div>}
                    {activeTab === 'ccti' && <div className="page-transition flex flex-col flex-1 min-h-0"><CctiConverter financialYear={financialYear} currentUser={currentUser} canManageArchive={currentUser.role === UserRole.ADMIN || (settings && getRolePermissions(currentUser.role, settings, currentUser).canManageCctiArchive === true)} /></div>}
                    {activeTab === 'sayan-operations' && <div className="page-transition flex flex-col flex-1 min-h-0 bg-transparent"><SayanRegistrationsModule currentUser={currentUser} settings={settings} /></div>}
                    {activeTab === 'barcode-to-pc' && ((currentUser.role === UserRole.ADMIN || getRolePermissions(currentUser.role, settings, currentUser).canAccessBarcodeToPc === true || (currentUser as any).canAccessBarcodeToPc === true) ? <div className="page-transition flex flex-col flex-1 min-h-0 bg-transparent"><BarcodeToPcBridge currentUser={currentUser} /></div> : <div className="p-8 text-center font-bold text-red-500">شما دسترسی لازم برای مشاهده بخش بارکدخوان به کامپیوتر را ندارید.</div>)}
                    {activeTab === 'users' && <div className="page-transition flex flex-col flex-1 min-h-0"><ManageUsers /></div>}
                    {activeTab === 'settings' && <div className="page-transition flex flex-col flex-1 min-h-0"><Settings financialYear={financialYear} settings={settings} onUpdateSettings={setSettings} /></div>}
                    {(activeTab === 'knowledge' || activeTab === 'notes') && <div className="page-transition flex flex-col flex-1 min-h-0"><KnowledgeBaseModule currentUser={currentUser} settings={settings} onUpdateSettings={setSettings} /></div>}
                    {activeTab === 'security' && <div className="page-transition flex flex-col flex-1 min-h-0"><SecurityModule currentUser={currentUser} financialYear={financialYear} /></div>}
                    {activeTab === 'meetings' && <div className="page-transition flex flex-col flex-1 min-h-0"><MeetingModule currentUser={currentUser} /></div>}
                    {activeTab === 'purchase' && <div className="page-transition flex flex-col flex-1 min-h-0"><PurchaseModule currentUser={currentUser} settings={settings || undefined} initialTab={purchaseInitialTab} /></div>}
                    {activeTab === 'secretariat' && currentUser && <div className="page-transition flex flex-col flex-1 min-h-0"><SecretariatModule currentUser={currentUser} /></div>}
                    {activeTab === 'cheque-receipts' && currentUser && (() => {
                      try { sessionStorage.setItem('sayan_target_sub_tab', 'CHEQUE_RECEIPTS'); } catch {}
                      return <div className="page-transition flex flex-col flex-1 min-h-0 bg-transparent"><SayanRegistrationsModule currentUser={currentUser} settings={settings} /></div>;
                    })()}
                    {activeTab === 'digital-card' && currentUser && (currentUser.role === UserRole.ADMIN || (settings && (getRolePermissions(currentUser.role, settings, currentUser).canAccessDigitalCard === true || getRolePermissions(currentUser.role, settings, currentUser).canManageDigitalCard === true)) || (currentUser as any).canAccessDigitalCard === true || (currentUser as any).canManageDigitalCard === true) && <div className="page-transition flex flex-col flex-1 min-h-0"><DigitalCardModule currentUser={currentUser} settings={settings} /></div>}
                  </Suspense>
                  </ErrorBoundary>
                  {hasVisitedChat && (
                    <div className={activeTab === 'chat' ? 'flex-1 flex flex-col w-full min-h-0 h-full page-transition' : 'fixed inset-0 pointer-events-none opacity-0 invisible overflow-hidden h-0'}>
                      <ErrorBoundary resetKey={activeTab} onResetToDashboard={() => setActiveTab('dashboard')}>
                        <Suspense fallback={activeTab === 'chat' ? <div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری گفتگو...</span></div> : null}>
                          <ChatRoom 
                              currentUser={currentUser} 
                              preloadedMessages={chatMessages}
                              onRefresh={() => loadData(true)} 
                              sharedData={sharedData}
                              onClearSharedData={() => setSharedData(null)}
                              onMessagesRead={handleChatMessagesRead}
                              directChatTarget={directChatTarget}
                              onClearDirectChatTarget={() => setDirectChatTarget(null)}
                              onActiveChannelChange={setActiveChatChannel}
                              isActiveTab={activeTab === 'chat' || secondaryTab === 'chat' || floatingTab === 'chat'}
                          />
                        </Suspense>
                      </ErrorBoundary>
                    </div>
                  )}
                  {hasVisitedIndustrialErp && (currentUser.role === UserRole.ADMIN || getRolePermissions(currentUser.role, settings, currentUser).canAccessIndustrialErp === true) && (
                    <IndustrialErpKeepAlivePane isActive={activeTab === 'industrial-erp'}>
                      <ErrorBoundary resetKey="industrial-erp-keepalive" onResetToDashboard={() => setActiveTab('dashboard')}>
                        <Suspense fallback={activeTab === 'industrial-erp' ? <div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-indigo-600" /><span className="text-xs font-bold">در حال آماده‌سازی حسابداری صنعتی...</span></div> : null}>
                          <IndustrialAccountingErpModule
                            currentUser={currentUser}
                            settings={settings}
                            financialYear={financialYear}
                            isActiveTab={activeTab === 'industrial-erp'}
                          />
                        </Suspense>
                      </ErrorBoundary>
                    </IndustrialErpKeepAlivePane>
                  )}
                  {visitedKeepAliveTabs.manage && (
                    <div className={(activeTab === 'manage' || activeTab === 'manage-orders') ? 'page-transition flex flex-col flex-1 min-h-0' : 'hidden'}>
                      <ErrorBoundary resetKey="manage-keepalive" onResetToDashboard={() => setActiveTab('dashboard')}>
                        <Suspense fallback={(activeTab === 'manage' || activeTab === 'manage-orders') ? <div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال آماده‌سازی سوابق پرداخت...</span></div> : null}>
                          <ManageOrders orders={orders} refreshData={() => loadData(true)} currentUser={currentUser} initialTab={manageOrdersInitialTab} settings={settings} statusFilter={dashboardStatusFilter} financialYear={financialYear} />
                        </Suspense>
                      </ErrorBoundary>
                    </div>
                  )}
                  {visitedKeepAliveTabs.sales && (
                    <div className={activeTab === 'sales' ? 'page-transition flex flex-col flex-1 min-h-0' : 'hidden'}>
                      <ErrorBoundary resetKey="sales-keepalive" onResetToDashboard={() => setActiveTab('dashboard')}>
                        <Suspense fallback={activeTab === 'sales' ? <div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال آماده‌سازی CRM فروش...</span></div> : null}>
                          <SalesCRMModule />
                        </Suspense>
                      </ErrorBoundary>
                    </div>
                  )}
                  {visitedKeepAliveTabs.sayan && (
                    <div className={activeTab === 'sayan' ? 'page-transition flex flex-col flex-1 min-h-0 bg-transparent' : 'hidden'}>
                      <ErrorBoundary resetKey="sayan-keepalive" onResetToDashboard={() => setActiveTab('dashboard')}>
                        <Suspense fallback={activeTab === 'sayan' ? <div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال آماده‌سازی گزارشات سایان...</span></div> : null}>
                          <SayanReports currentUser={currentUser} settings={settings} onNavigateToChat={(target) => { setDirectChatTarget(target); setActiveTab('chat'); }} />
                        </Suspense>
                      </ErrorBoundary>
                    </div>
                  )}
                  {visitedKeepAliveTabs.performance && (
                    <div className={activeTab === 'performance' ? 'page-transition flex flex-col flex-1 min-h-0' : 'hidden'}>
                      <ErrorBoundary resetKey="performance-keepalive" onResetToDashboard={() => setActiveTab('dashboard')}>
                        <Suspense fallback={activeTab === 'performance' ? <div className="flex-1 flex items-center justify-center p-10 text-slate-500 gap-2"><Loader2 size={20} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری مرکز سرعت و عملکرد...</span></div> : null}>
                          <InvisiblePerformanceCenter />
                        </Suspense>
                      </ErrorBoundary>
                    </div>
                  )}
                  </>
                ) : (
                  /* Dual Split-View Container */
                  <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden">
                    {/* Mobile Dual Switcher Bar */}
                    <div className="md:hidden flex items-center justify-between p-2 mb-1.5 bg-gradient-to-r from-blue-50/90 to-purple-50/90 dark:from-blue-950/40 dark:to-purple-950/40 border border-blue-200/70 dark:border-blue-900/60 rounded-xl shrink-0">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setMobileActiveSplitPane('primary')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                            mobileActiveSplitPane === 'primary'
                              ? 'bg-blue-600 text-white shadow-sm'
                              : 'bg-white/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          {getModuleTitle(activeTab)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setMobileActiveSplitPane('secondary')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                            mobileActiveSplitPane === 'secondary'
                              ? 'bg-purple-600 text-white shadow-sm'
                              : 'bg-white/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          {getModuleTitle(secondaryTab)}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleCloseSecondaryTab}
                        className="p-1.5 text-zinc-500 hover:text-rose-600 rounded-lg hover:bg-white dark:hover:bg-zinc-800 transition-colors"
                        title="بستن پنجره دوم"
                      >
                        <X size={16} />
                      </button>
                    </div>

                    {/* Mobile View: show the active pane */}
                    <div
                      data-split-pane-scroll={(mobileActiveSplitPane === 'primary' ? activeTab : secondaryTab) === 'chat' ? 'chat' : 'mobile'}
                      className={`flex-1 md:hidden min-h-0 h-full ${
                        (mobileActiveSplitPane === 'primary' ? activeTab : secondaryTab) === 'chat'
                          ? 'flex flex-col overflow-hidden'
                          : 'overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar pb-24'
                      }`}
                    >
                      <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-slate-500 gap-2"><Loader2 size={18} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری...</span></div>}>
                        {renderModuleContent(mobileActiveSplitPane === 'primary' ? activeTab : secondaryTab, mobileActiveSplitPane === 'secondary')}
                      </Suspense>
                    </div>

                    {/* Desktop View: Side-by-Side Split Panes */}
                    <div className="hidden md:flex flex-1 min-h-0 h-full gap-2.5 relative overflow-hidden">
                      {/* Primary Pane (Right side in RTL) */}
                      <div className={`flex flex-col min-h-0 h-full bg-white dark:bg-zinc-900/80 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 shadow-sm overflow-hidden transition-all duration-200 ${
                        splitRatio === '50-50' ? 'w-1/2' : splitRatio === '60-40' ? 'w-[60%]' : 'w-[40%]'
                      }`}>
                        <div className="px-3.5 py-2 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200/70 dark:border-zinc-800/70 flex items-center justify-between shrink-0 select-none">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
                            <span className="text-xs font-black text-zinc-800 dark:text-zinc-200">
                              {getModuleTitle(activeTab)}
                            </span>
                            <span className="text-[10px] bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold px-1.5 py-0.2 rounded">اصلی</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={handleSwapSplitPanes}
                              className="px-2 py-1 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-lg text-zinc-600 dark:text-zinc-400 hover:text-blue-600 transition-colors flex items-center gap-1 text-[11px] font-bold"
                              title="جابجایی جای دو پنجره (Swap)"
                            >
                              <ArrowRightLeft size={12} />
                              <span>جابجایی</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSplitRatio(prev => prev === '50-50' ? '60-40' : prev === '60-40' ? '40-60' : '50-50')}
                              className="px-2 py-1 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-lg text-zinc-600 dark:text-zinc-400 hover:text-purple-600 transition-colors text-[11px] font-bold"
                              title="تغییر نسبت اندازه (۵۰/۵۰ یا ۶۰/۴۰ یا ۴۰/۶۰)"
                            >
                              {splitRatio === '50-50' ? '۵۰/۵۰' : splitRatio === '60-40' ? '۶۰/۴۰' : '۴۰/۶۰'}
                            </button>
                            <button
                              type="button"
                              onClick={handleCloseSecondaryTab}
                              className="p-1 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-lg text-zinc-500 hover:text-blue-600 transition-colors"
                              title="تمام‌صفحه کردن این پنجره (خروج از اسپلیت)"
                            >
                              <Maximize2 size={13} />
                            </button>
                          </div>
                        </div>
                        <div
                          id="split-pane-primary-scroll"
                          data-split-pane-scroll={activeTab === 'chat' ? 'chat' : 'primary'}
                          className={`flex-1 min-h-0 h-full ${
                            activeTab === 'chat'
                              ? 'flex flex-col overflow-hidden p-0'
                              : 'overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar p-2 pb-24'
                          }`}
                        >
                          <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-slate-500 gap-2"><Loader2 size={18} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری...</span></div>}>
                            {renderModuleContent(activeTab)}
                          </Suspense>
                        </div>
                      </div>

                      {/* Secondary Pane (Left side in RTL) */}
                      <div className={`flex flex-col min-h-0 h-full bg-white dark:bg-zinc-900/80 rounded-2xl border border-purple-200/80 dark:border-purple-900/50 shadow-sm overflow-hidden transition-all duration-200 ${
                        splitRatio === '50-50' ? 'w-1/2' : splitRatio === '60-40' ? 'w-[40%]' : 'w-[60%]'
                      }`}>
                        <div className="px-3.5 py-2 bg-purple-50/60 dark:bg-purple-950/30 border-b border-purple-100 dark:border-purple-900/40 flex items-center justify-between shrink-0 select-none">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-purple-500 animate-pulse" />
                            <span className="text-xs font-black text-purple-950 dark:text-purple-200">
                              {getModuleTitle(secondaryTab)}
                            </span>
                            <span className="text-[10px] bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 font-bold px-1.5 py-0.2 rounded">همزمان</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handlePopOutFloating(secondaryTab)}
                              className="p-1 hover:bg-purple-100 dark:hover:bg-purple-900/40 rounded-lg text-purple-600 dark:text-purple-300 transition-colors"
                              title="شناور کردن پنجره دوم (پنجره کوچک گوشه)"
                            >
                              <ExternalLink size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const target = secondaryTab;
                                handleCloseSecondaryTab();
                                setActiveTab(target);
                              }}
                              className="p-1 hover:bg-purple-100 dark:hover:bg-purple-900/40 rounded-lg text-purple-600 dark:text-purple-300 transition-colors"
                              title="تمام‌صفحه کردن پنجره دوم"
                            >
                              <Maximize2 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={handleCloseSecondaryTab}
                              className="p-1 hover:bg-rose-100 dark:hover:bg-rose-950/40 text-rose-500 rounded-lg transition-colors"
                              title="بستن پنجره دوم"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                        <div
                          id="split-pane-secondary-scroll"
                          data-split-pane-scroll={secondaryTab === 'chat' ? 'chat' : 'secondary'}
                          className={`flex-1 min-h-0 h-full ${
                            secondaryTab === 'chat'
                              ? 'flex flex-col overflow-hidden p-0'
                              : 'overflow-y-auto overflow-x-hidden overscroll-contain custom-scrollbar p-2 pb-24'
                          }`}
                        >
                          <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-slate-500 gap-2"><Loader2 size={18} className="animate-spin text-purple-600" /><span className="text-xs font-bold">در حال بارگذاری...</span></div>}>
                            {renderModuleContent(secondaryTab, true)}
                          </Suspense>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
            </div>
            <ThemeSelectorModal
                isOpen={showThemeModal}
                onClose={() => setShowThemeModal(false)}
                currentTheme={theme as AppThemeMode}
                onSelectTheme={handleSelectTheme}
                isDarkMode={isDarkMode}
                onToggleDarkMode={handleToggleDarkMode}
            />
            </Layout>

            {/* Workstation Desktop Dock (Windows-style Taskbar) */}
            {currentUser && (
              <WorkstationDock
                openTabs={openWorkstationTabs}
                activeTab={activeTab}
                secondaryTab={secondaryTab}
                onSelectTab={(tabId) => {
                  if (tabId === activeTab) {
                    if (secondaryTab) {
                      setMobileActiveSplitPane('primary');
                    }
                  } else if (tabId === secondaryTab) {
                    setMobileActiveSplitPane('secondary');
                  } else {
                    setActiveTab(tabId);
                  }
                }}
                onCloseTab={handleCloseWorkstationTab}
                onOpenSplitView={() => setIsSplitSelectorOpen(true)}
                onCloseSecondaryTab={handleCloseSecondaryTab}
                isCalculatorOpen={isCalculatorOpen}
                onToggleCalculator={() => {
                  if (!isCalculatorOpen) {
                    setIsCalculatorOpen(true);
                    setIsCalculatorMinimized(false);
                  } else {
                    setIsCalculatorMinimized(prev => !prev);
                  }
                }}
                floatingTab={floatingTab}
                currentUser={currentUser}
                settings={settings}
                allowedItems={allowedNavItems}
              />
            )}

            {/* Split View Selection Modal */}
            <SplitViewSelectorModal
              isOpen={isSplitSelectorOpen}
              onClose={() => setIsSplitSelectorOpen(false)}
              activeTab={activeTab}
              secondaryTab={secondaryTab}
              onSelectModuleForSplit={(tabId) => {
                handleSelectSecondaryTab(tabId);
                setIsSplitSelectorOpen(false);
              }}
              onCloseSplit={() => {
                handleCloseSecondaryTab();
                setIsSplitSelectorOpen(false);
              }}
              currentUser={currentUser}
              settings={settings}
              allowedItems={allowedNavItems}
            />

            {/* Windows-style Drag & Snap Overlay for Split-View */}
            <SplitViewDragOverlay
              activeTab={activeTab}
              secondaryTab={secondaryTab}
              allowedItems={allowedNavItems}
              onDropLeft={handleDropToSplitLeft}
              onDropRight={handleDropToSplitRight}
              onDropFloat={handleDropToFloat}
            />

            {/* Windows-style Picture-in-Picture Floating Window */}
            {floatingTab && (
              <WorkstationFloatingWindow
                id={floatingTab}
                tabId={floatingTab}
                title={getModuleTitle(floatingTab)}
                isOpen={!!floatingTab}
                isMinimized={isFloatingMinimized}
                onMinimize={() => setIsFloatingMinimized(true)}
                onRestore={() => setIsFloatingMinimized(false)}
                onMaximizeToMain={() => {
                  handleSelectSecondaryTab(floatingTab);
                  handleCloseFloating();
                }}
                onClose={handleCloseFloating}
              >
                <Suspense fallback={<div className="flex-1 flex items-center justify-center p-8 text-slate-500 gap-2"><Loader2 size={18} className="animate-spin text-blue-600" /><span className="text-xs font-bold">در حال بارگذاری...</span></div>}>
                  {renderModuleContent(floatingTab, true)}
                </Suspense>
              </WorkstationFloatingWindow>
            )}

            {/* Windows-style Draggable / Minimizable Floating Calculator */}
            <FloatingCalculator
              isOpen={isCalculatorOpen}
              onClose={() => setIsCalculatorOpen(false)}
              isMinimized={isCalculatorMinimized}
              onMinimize={() => setIsCalculatorMinimized(prev => !prev)}
            />

            {/* AI Voice Assistant & Executive Copilot Widget */}
            {currentUser && (
                <>
                    <Suspense fallback={null}>
                        <AiExecutiveCopilot
                            currentUser={currentUser}
                            activeTab={activeTab}
                            onOpenScanner={() => setShowAiScannerModal(true)}
                            onOpenWarehouseAdvisor={() => setActiveTab('sayan')}
                            onOpenSalesAdvisor={() => setActiveTab('sayan')}
                        />
                        <AiDocumentScannerModal
                            isOpen={showAiScannerModal}
                            onClose={() => setShowAiScannerModal(false)}
                        />
                    </Suspense>
                    <SendToChatModal
                        isOpen={globalSendToChat.isOpen}
                        onClose={() => setGlobalSendToChat(prev => ({ ...prev, isOpen: false }))}
                        attachment={globalSendToChat.attachment}
                        attachmentPromise={globalSendToChat.attachmentPromise}
                        isGeneratingAttachment={globalSendToChat.isGeneratingAttachment}
                        defaultMessage={globalSendToChat.defaultMessage}
                        title={globalSendToChat.title}
                        onGoToChat={(target) => {
                            setGlobalSendToChat(prev => ({ ...prev, isOpen: false }));
                        }}
                    />
                </>
            )}
            <NetworkRoleSettingsModal
                isOpen={showNetworkRoleModal}
                onClose={() => setShowNetworkRoleModal(false)}
            />
        </>
      )}
      <Toaster
          position="top-center"
          toastOptions={{
              duration: 5000,
              style: {
                  direction: 'rtl',
                  fontFamily: 'inherit',
                  fontSize: '13px',
                  fontWeight: 700,
                  maxWidth: '520px',
                  zIndex: 99999
              }
          }}
      />
    </>
  );
}
export default App;
