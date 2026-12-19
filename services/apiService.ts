
import { PaymentOrder, User, UserRole, SystemSettings, ChatMessage, ChatGroup, GroupTask, TradeRecord, WarehouseItem, WarehouseTransaction } from '../types';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { isTauriDesktop, isTauriDesktopOnly, isElectronServerMode, isElectronClientMode, isClientOnlyRuntime, requiresPreLoginServerConfig } from '../utils/platformDetection';

// تنظیمات آدرس سرور با اولویت متغیر محیطی
const ENV_API_URL = typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL;
let DEFAULT_SERVER_URL = ENV_API_URL || 'https://dlkam.ir';

export type ApiConnectionState = 'connecting' | 'connected' | 'disconnected';
export interface ApiConnectionStatus {
    state: ApiConnectionState;
    serverUrl: string;
    error?: string;
    statusCode?: number;
    updatedAt: number;
}

let currentConnectionStatus: ApiConnectionStatus = {
    state: 'connecting',
    serverUrl: '',
    updatedAt: Date.now()
};

const connectionListeners = new Set<(status: ApiConnectionStatus) => void>();

export const emitConnectionStatus = (next: Partial<ApiConnectionStatus> & { state: ApiConnectionState }): void => {
    currentConnectionStatus = {
        ...currentConnectionStatus,
        ...next,
        updatedAt: Date.now()
    };
    connectionListeners.forEach((cb) => {
        try { cb(currentConnectionStatus); } catch {}
    });
    try {
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('dlkam-connection-status', { detail: currentConnectionStatus }));
        }
    } catch {}
};

export const getConnectionStatus = (): ApiConnectionStatus => currentConnectionStatus;

export const subscribeConnectionStatus = (cb: (status: ApiConnectionStatus) => void): (() => void) => {
    connectionListeners.add(cb);
    try { cb(currentConnectionStatus); } catch {}
    return () => { connectionListeners.delete(cb); };
};

const isInvalidNativeLoopbackHost = (url: string): boolean => {
    const clean = String(url || '').trim().toLowerCase();
    if (!clean) return true;
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) return true;
    return (
        clean.includes('://localhost') ||
        clean.includes('://127.0.0.1') ||
        clean.includes('://0.0.0.0') ||
        clean.startsWith('capacitor://') ||
        clean.startsWith('ionic://')
    );
};

const normalizeHostUrl = (url: string): string => {
    let clean = String(url || '').trim();
    if (!clean) return '';
    if (!/^https?:\/\//i.test(clean) && !/^[a-z]+:\/\//i.test(clean)) {
        clean = `http://${clean}`;
    }
    clean = clean.replace(/\/+$/, '').replace(/\/api\/?$/i, '');
    return clean;
};

export let serverTimeOffset = 0;
export const getServerTime = (): number => Date.now() + serverTimeOffset;

// Authentication Token & Refresh Token Management
const AUTH_TOKEN_KEY = 'app_auth_token';
const REFRESH_TOKEN_KEY = 'app_refresh_token';

export const getClientPlatformTag = (): string => {
    try {
        if (Capacitor.isNativePlatform()) return 'android';
        if (isTauriDesktop()) return 'tauri-desktop';
        if (typeof window !== 'undefined' && (window as any).electronAPI) return 'electron-desktop';
        if (typeof window !== 'undefined' && window.innerWidth < 768) return 'mobile-web';
        return 'desktop-web';
    } catch {
        return 'web';
    }
};

export const getActorHeaders = (): Record<string, string> => {
    const out: Record<string, string> = {
        'X-Client-Platform': getClientPlatformTag()
    };
    try {
        if (typeof window === 'undefined') return out;
        const rawSession = typeof sessionStorage !== 'undefined'
            ? sessionStorage.getItem('dlkam_web_session_user')
            : null;
        const rawLocal = typeof localStorage !== 'undefined'
            ? localStorage.getItem('app_current_user')
            : null;
        const raw = rawSession || rawLocal;
        if (!raw) return out;
        const user = JSON.parse(raw);
        if (user && typeof user === 'object') {
            if (user.id || user._id) out['X-Actor-Id'] = encodeURIComponent(String(user.id || user._id));
            if (user.username) out['X-Actor-Username'] = encodeURIComponent(String(user.username));
            if (user.fullName || user.name) out['X-Actor-Name'] = encodeURIComponent(String(user.fullName || user.name));
            if (user.role) out['X-Actor-Role'] = encodeURIComponent(String(user.role));
        }
    } catch {}
    return out;
};

export const getAuthToken = (): string | null => {
    try {
        return localStorage.getItem(AUTH_TOKEN_KEY);
    } catch {
        return null;
    }
};

export const setAuthToken = (token: string | null): void => {
    try {
        if (token) {
            localStorage.setItem(AUTH_TOKEN_KEY, token);
        } else {
            localStorage.removeItem(AUTH_TOKEN_KEY);
        }
    } catch {}
    try {
        if (Capacitor.isNativePlatform()) {
            if (token) {
                Preferences.set({ key: AUTH_TOKEN_KEY, value: token }).catch(() => {});
            } else {
                Preferences.remove({ key: AUTH_TOKEN_KEY }).catch(() => {});
            }
        }
    } catch {}
};

export const getRefreshToken = (): string | null => {
    try {
        return localStorage.getItem(REFRESH_TOKEN_KEY);
    } catch {
        return null;
    }
};

export const setRefreshToken = (token: string | null): void => {
    try {
        if (token) {
            localStorage.setItem(REFRESH_TOKEN_KEY, token);
        } else {
            localStorage.removeItem(REFRESH_TOKEN_KEY);
        }
    } catch {}
    try {
        if (Capacitor.isNativePlatform()) {
            if (token) {
                Preferences.set({ key: REFRESH_TOKEN_KEY, value: token }).catch(() => {});
            } else {
                Preferences.remove({ key: REFRESH_TOKEN_KEY }).catch(() => {});
            }
        }
    } catch {}
};

let lastAuthExpiredDispatchAt = 0;
export const notifyAuthExpired = (reason?: string): void => {
    setAuthToken(null);
    setRefreshToken(null);
    try {
        if (typeof window === 'undefined') return;
        const now = Date.now();
        if (now - lastAuthExpiredDispatchAt < 2000) return;
        lastAuthExpiredDispatchAt = now;
        window.dispatchEvent(new CustomEvent('dlkam-auth-expired', {
            detail: {
                reason: reason || 'نشست امنیتی شما منقضی شده یا سرور به‌روزرسانی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.'
            }
        }));
    } catch {}
};

export const clearCachedAppData = (): void => {
    try {
        const extraKeys = [
            'app_data_balances',
            'app_data_balances_mappings',
            'app_data_balances_statements',
            'app_data_secretariat'
        ];
        [...Object.values(LS_KEYS), ...extraKeys].forEach((k) => {
            try { localStorage.removeItem(k); } catch {}
        });
    } catch {}
};

// Unwrapped fetch reference preserved for auth refresh & apiCall (prevents double-interception stamps)
let rawNativeFetch: typeof fetch | null = typeof window !== 'undefined' && typeof window.fetch === 'function'
    ? window.fetch.bind(window)
    : null;

const getDirectFetch = (): typeof fetch => {
    if (rawNativeFetch) return rawNativeFetch;
    if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
        return window.fetch.bind(window);
    }
    return fetch;
};

export const isJwtExpiredOrExpiringSoon = (token: string | null | undefined, skewSeconds: number = 120): boolean => {
    if (!token || typeof token !== 'string') return true;
    try {
        const parts = token.trim().split('.');
        if (parts.length !== 3) return true;
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
        const decoded = atob(b64 + pad);
        const payload = JSON.parse(decoded);
        if (!payload || typeof payload.exp !== 'number') return false;
        const nowSec = Math.floor(Date.now() / 1000);
        return payload.exp <= nowSec + Math.max(0, skewSeconds);
    } catch {
        return false;
    }
};

const isPublicEndpointPath = (ep: string): boolean => {
    const clean = String(ep || '').split('?')[0].toLowerCase();
    return (
        clean.includes('/login') ||
        clean.includes('/auth/refresh') ||
        clean.includes('/auth/logout') ||
        clean.includes('/auth/session-status') ||
        clean.endsWith('/health') ||
        clean.endsWith('/ping') ||
        clean.endsWith('/version') ||
        clean.includes('/public/') ||
        clean.includes('/desktop/check-update') ||
        clean.includes('/desktop/updater.json')
    );
};

// Probes /api/health (always HTTP 200 + CORS headers even behind WCDN/CDNs that strip CORS on 4xx error pages)
const probeServerReachable = async (apiBaseUrl: string): Promise<boolean> => {
    try {
        const directFetch = getDirectFetch();
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 5000);
        const healthUrl = `${String(apiBaseUrl || '/api').replace(/\/+$/, '')}/health`;
        const res = await directFetch(healthUrl, {
            method: 'GET',
            cache: 'no-store',
            signal: ctrl.signal
        });
        clearTimeout(tid);
        return res.ok;
    } catch {
        return false;
    }
};

export type TokenRefreshOutcome =
    | { status: 'refreshed'; token: string }
    | { status: 'rejected'; reason?: string }
    | { status: 'network_error'; error?: any };

// Single shared 401 Token Refresh Mutex across both apiCall() and global wrappedFetch()
let activeRefreshPromise: Promise<TokenRefreshOutcome> | null = null;

export const refreshAccessTokenLocked = async (): Promise<TokenRefreshOutcome> => {
    if (activeRefreshPromise) {
        return activeRefreshPromise;
    }

    activeRefreshPromise = (async (): Promise<TokenRefreshOutcome> => {
        const refreshToken = getRefreshToken();
        if (!refreshToken) {
            return { status: 'rejected', reason: 'توکن بازیابی یافت نشد. لطفاً مجدداً وارد شوید.' };
        }

        let baseUrl = '';
        const host = getServerHost();
        if (Capacitor.isNativePlatform() || isClientOnlyRuntime()) {
            baseUrl = `${host || DEFAULT_SERVER_URL}/api`;
        } else {
            baseUrl = host ? `${host}/api` : '/api';
        }

        try {
            const directFetch = getDirectFetch();
            const res = await directFetch(`${baseUrl}/auth/refresh`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Client-Platform': getClientPlatformTag()
                },
                body: JSON.stringify({ refreshToken })
            });

            if (res.ok) {
                const data = await res.json().catch(() => ({}));
                const newToken = data?.token || data?.accessToken;
                if (newToken) {
                    const nextRefresh = data?.refreshToken ? String(data.refreshToken) : refreshToken;
                    setAuthToken(String(newToken));
                    if (data?.refreshToken) {
                        setRefreshToken(nextRefresh);
                    }
                    try {
                        if (typeof window !== 'undefined') {
                            window.dispatchEvent(new CustomEvent('dlkam-auth-refreshed', {
                                detail: { token: String(newToken), refreshToken: nextRefresh }
                            }));
                        }
                    } catch {}
                    return { status: 'refreshed', token: String(newToken) };
                }
                return { status: 'network_error', error: new Error('Invalid refresh payload') };
            }

            // Explicit rejection by server (401/403) means refresh token is invalid, revoked, or rotated
            if (res.status === 401 || res.status === 403) {
                let serverMsg = '';
                try {
                    const errBody = await res.json();
                    serverMsg = errBody?.error || errBody?.message || '';
                } catch {}
                return { status: 'rejected', reason: serverMsg || 'نشست امنیتی شما منقضی شده است.' };
            }

            // 5xx or transient gateway error — DO NOT log out the user
            return { status: 'network_error', error: new Error(`HTTP ${res.status}`) };
        } catch (e) {
            // If a reverse-proxy/CDN (e.g. WCDN) intercepts 401 on /api/auth/refresh and strips CORS headers,
            // fetch() throws TypeError: Failed to fetch even though the server is online. Disambiguate via /api/health!
            const serverIsOnline = await probeServerReachable(baseUrl);
            if (serverIsOnline) {
                return { status: 'rejected', reason: 'نشست امنیتی شما منقضی یا لغو شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.' };
            }
            // Server truly unreachable — DO NOT destroy valid tokens
            console.warn('Token refresh network failure (session preserved):', e);
            return { status: 'network_error', error: e };
        }
    })().finally(() => {
        activeRefreshPromise = null;
    });

    return activeRefreshPromise;
};

export const hasConfiguredServerHost = (): boolean => {
    try {
        if (isElectronServerMode()) return true;
        const stored = getServerHost();
        return Boolean(stored && stored.trim().length > 0);
    } catch {
        return false;
    }
};

export const hydrateRuntimeServerHost = async (): Promise<string> => {
    try {
        if (isElectronServerMode()) {
            return getServerHost();
        }

        // 1. Capacitor Android: hydrate from native Preferences & purge any stale localhost value
        if (Capacitor.isNativePlatform()) {
            try {
                const rawLs = localStorage.getItem('app_server_host') || '';
                if (rawLs && isInvalidNativeLoopbackHost(rawLs)) {
                    localStorage.removeItem('app_server_host');
                }
                const pref = await Preferences.get({ key: 'server_url' }).catch(() => ({ value: null }));
                const prefUrl = normalizeHostUrl(pref?.value || '');
                if (prefUrl && !isInvalidNativeLoopbackHost(prefUrl) && !localStorage.getItem('app_server_host')) {
                    localStorage.setItem('app_server_host', prefUrl);
                    localStorage.setItem('sayan_remote_server_url', prefUrl);
                }
            } catch {}
        }

        // 2. Electron Client: hydrate from main process persistentKV store if localStorage was wiped
        if (isElectronClientMode()) {
            try {
                const api = (window as any).electronAPI;
                if (api && typeof api.getPersistentKV === 'function') {
                    const kv = await api.getPersistentKV();
                    const kvHost = normalizeHostUrl(kv?.app_server_host || kv?.sayan_remote_server_url || '');
                    if (kvHost && !localStorage.getItem('app_server_host')) {
                        localStorage.setItem('app_server_host', kvHost);
                        localStorage.setItem('sayan_remote_server_url', kvHost);
                        localStorage.setItem('sayan_active_api_url', kvHost);
                    }
                }
            } catch {}
        }

        // 3. Tauri Client: hydrate from native <app_config_dir>/config.json if localStorage lacks host
        if (isTauriDesktopOnly()) {
            try {
                const tauri = (window as any).__TAURI__;
                if (tauri && typeof tauri.invoke === 'function') {
                    const cfg = await tauri.invoke('get_client_config').catch(() => null);
                    const tauriUrl = normalizeHostUrl(cfg?.server_url || '');
                    if (tauriUrl && !tauriUrl.toLowerCase().includes('tauri.localhost') && !localStorage.getItem('app_server_host')) {
                        localStorage.setItem('app_server_host', tauriUrl);
                        localStorage.setItem('sayan_remote_server_url', tauriUrl);
                        localStorage.setItem('sayan_active_api_url', tauriUrl);
                    }
                }
            } catch {}
        }

        // 4. Enforce Client role & default central server URL (https://dlkam.ir) on Android & Windows Client apps
        if (isClientOnlyRuntime()) {
            try {
                if (localStorage.getItem('sayan_network_role') !== 'Client') {
                    localStorage.setItem('sayan_network_role', 'Client');
                }
                if (!localStorage.getItem('app_server_host') && DEFAULT_SERVER_URL) {
                    const defUrl = DEFAULT_SERVER_URL.replace(/\/+$/, '');
                    localStorage.setItem('app_server_host', defUrl);
                    localStorage.setItem('sayan_remote_server_url', defUrl);
                    localStorage.setItem('sayan_active_api_url', defUrl);
                }
            } catch {}
        }
    } catch {}
    return getServerHost();
};

export const getServerHost = (): string => {
    const inDesktop = isTauriDesktop();
    const isNativeCapacitor = Capacitor.isNativePlatform();

    if (isElectronServerMode()) {
        try {
            const api = (window as any).electronAPI;
            if (api && typeof api.getLocalServerUrlSync === 'function') {
                const localUrl = api.getLocalServerUrlSync();
                if (localUrl && typeof localUrl === 'string') {
                    return localUrl.trim().replace(/\/+$/, '');
                }
            }
        } catch {}
        return 'http://127.0.0.1:3000';
    }

    // Check if we are running strictly in the AI Studio preview sandbox environment
    const isDevEnvironment = !isNativeCapacitor && !inDesktop && (
        typeof window !== 'undefined' && (
          window.location.hostname.includes('run.app') || 
          window.location.hostname.includes('google.com')
        )
    );

    if (isDevEnvironment) {
        if (localStorage.getItem('app_server_host')) {
            try { localStorage.removeItem('app_server_host'); } catch (e) {}
        }
        return '';
    }

    // Top Priority: Explicitly configured central server host in localStorage (Network Role / Settings)
    try {
        const candidateKeys = ['app_server_host', 'sayan_remote_server_url', 'sayan_active_api_url'];
        for (const key of candidateKeys) {
            const rawVal = localStorage.getItem(key);
            if (!rawVal || !rawVal.trim()) continue;
            const cleanStored = normalizeHostUrl(rawVal);
            if (!cleanStored) continue;
            if (isNativeCapacitor && isInvalidNativeLoopbackHost(cleanStored)) {
                try { localStorage.removeItem(key); } catch {}
                continue;
            }
            if (inDesktop && cleanStored.toLowerCase().includes('tauri.localhost')) {
                try { localStorage.removeItem(key); } catch {}
                continue;
            }
            // If stored host matches current origin on regular web, return empty string for clean relative requests
            if (typeof window !== 'undefined' && !inDesktop && !isNativeCapacitor && cleanStored === window.location.origin) {
                return '';
            }
            return cleanStored;
        }
    } catch (_) {}

    // Fallback for Electron Client: read synchronous persistentKV cache if localStorage had not yet hydrated
    if (isElectronClientMode()) {
        try {
            const api = (window as any).electronAPI;
            if (api && typeof api.getPersistentKVSync === 'function') {
                const disk = api.getPersistentKVSync();
                const diskHost = normalizeHostUrl(disk?.app_server_host || disk?.sayan_remote_server_url || '');
                if (diskHost) {
                    try { localStorage.setItem('app_server_host', diskHost); } catch {}
                    return diskHost;
                }
            }
        } catch {}
    }

    // On Android APK, Windows Tauri Client, and Windows Electron Client:
    // ALWAYS operate as Client and default directly to https://dlkam.ir if no custom host is configured.
    if (inDesktop || isNativeCapacitor || isClientOnlyRuntime()) {
        try {
            if (isClientOnlyRuntime() && localStorage.getItem('sayan_network_role') !== 'Client') {
                localStorage.setItem('sayan_network_role', 'Client');
            }
        } catch {}
        if (DEFAULT_SERVER_URL) {
            return DEFAULT_SERVER_URL.replace(/\/+$/, '');
        }
        return 'https://dlkam.ir';
    }

    // Default Web Browser
    return '';
};

export const getEffectiveApiUrl = (path: string = ''): string => {
    const host = getServerHost();
    const rawPath = String(path ?? '').trim();
    let cleanPath = !rawPath ? '' : rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    // Deduplicate /api prefix if host or cleanPath causes doubling
    if (host) {
        cleanPath = cleanPath.replace(/^\/api(?=\/|$)/, '');
        return `${host}/api${cleanPath}`;
    }
    if (!cleanPath) {
        return '/api';
    }
    if (!cleanPath.startsWith('/api')) {
        cleanPath = `/api${cleanPath}`;
    }
    return cleanPath;
};

export const resolveImageUrl = (url: string | null | undefined): string => {
    if (!url) return '';
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) {
        return url;
    }
    const host = getServerHost();
    const cleanUrl = url.startsWith('/') ? url : `/${url}`;
    
    // On web, if no host is configured, we use relative paths to current origin.
    // On native or Tauri desktop, getServerHost() will return either stored host or DEFAULT_SERVER_URL.
    if (!host && !Capacitor.isNativePlatform() && !isTauriDesktop()) {
        return cleanUrl;
    }
    
    // Fallback for native, Tauri desktop, or if host is set
    const effectiveHost = host || DEFAULT_SERVER_URL;
    return `${effectiveHost}${cleanUrl}`;
};

export const setServerHost = (url: string) => {
    const cleanUrl = normalizeHostUrl(url);
    if (!cleanUrl) return;
    if (Capacitor.isNativePlatform() && isInvalidNativeLoopbackHost(cleanUrl)) {
        console.warn('[setServerHost] Rejected invalid native loopback server URL:', cleanUrl);
        return;
    }
    let prevUrl = '';
    try { prevUrl = (localStorage.getItem('app_server_host') || '').trim().replace(/\/+$/, ''); } catch {}
    try {
        localStorage.setItem('app_server_host', cleanUrl);
        localStorage.setItem('sayan_remote_server_url', cleanUrl);
        localStorage.setItem('sayan_active_api_url', cleanUrl);
        localStorage.setItem('sayan_network_role', 'Client');
    } catch {}
    if (prevUrl && cleanUrl && prevUrl !== cleanUrl) {
        clearCachedAppData();
    }
    try {
        if (Capacitor.isNativePlatform() && cleanUrl) {
            Preferences.set({ key: 'server_url', value: cleanUrl }).catch(() => {});
        }
    } catch {}
    try {
        const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;
        if (api && typeof api.syncPersistentKV === 'function') {
            api.syncPersistentKV('app_server_host', cleanUrl).catch?.(() => {});
            api.syncPersistentKV('sayan_remote_server_url', cleanUrl).catch?.(() => {});
        }
    } catch {}
    try {
        const tauri = typeof window !== 'undefined' ? (window as any).__TAURI__ : null;
        if (tauri && typeof tauri.invoke === 'function') {
            const port = parseInt(localStorage.getItem('sayan_server_port') || '8080', 10) || 8080;
            tauri.invoke('save_client_config', {
                config: {
                    role: 'Client',
                    local_server_url: `http://127.0.0.1:${port}`,
                    server_url: cleanUrl,
                    port,
                    update_url: ''
                }
            }).catch(() => {});
        }
    } catch {}
    try {
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('dlkam-server-host-changed', { detail: { serverUrl: cleanUrl } }));
        }
    } catch {}
};

let isFetchInterceptorInstalled = false;

export const installGlobalApiFetchInterceptor = () => {
    if (isFetchInterceptorInstalled || typeof window === 'undefined') return;

    const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
    if (!nativeFetch) return;
    rawNativeFetch = nativeFetch;

    const wrappedFetch = async function (input: RequestInfo | URL, init?: RequestInit) {
        let urlString = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input as Request).url);

        const isRelativeApiCall = urlString.startsWith('/api/') || urlString === '/api' || urlString.startsWith('api/');
        let isAbsoluteOwnApiCall = false;
        if (!isRelativeApiCall && (urlString.startsWith('http://') || urlString.startsWith('https://'))) {
            const candidateHosts = new Set<string>();
            const activeHost = getServerHost();
            if (activeHost) candidateHosts.add(activeHost.replace(/\/+$/, '').toLowerCase());
            if (DEFAULT_SERVER_URL) candidateHosts.add(DEFAULT_SERVER_URL.replace(/\/+$/, '').toLowerCase());
            if (typeof window !== 'undefined' && window.location?.origin) {
                candidateHosts.add(window.location.origin.replace(/\/+$/, '').toLowerCase());
            }
            const lowerUrl = urlString.toLowerCase();
            for (const h of candidateHosts) {
                if (lowerUrl.startsWith(`${h}/api/`) || lowerUrl === `${h}/api` || lowerUrl.startsWith(`${h}/api?`)) {
                    isAbsoluteOwnApiCall = true;
                    break;
                }
            }
        }
        const isApiCall = isRelativeApiCall || isAbsoluteOwnApiCall;
        const isUploadCall = urlString.startsWith('/uploads/');

        if (isApiCall) {
            const effectiveUrl = isRelativeApiCall ? getEffectiveApiUrl(urlString) : urlString;
            const isPublicReq = isPublicEndpointPath(effectiveUrl);
            let token = getAuthToken();

            // Proactively refresh expired/expiring JWT BEFORE hitting a CDN that might strip CORS on 401
            if (!isPublicReq && (!token || isJwtExpiredOrExpiringSoon(token, 120)) && getRefreshToken()) {
                const preOutcome = await refreshAccessTokenLocked();
                if (preOutcome.status === 'refreshed') {
                    token = preOutcome.token;
                } else if (preOutcome.status === 'rejected') {
                    notifyAuthExpired(preOutcome.reason);
                }
            }

            let headers: Headers;
            if (init?.headers) {
                headers = new Headers(init.headers);
            } else if (input instanceof Request && input.headers) {
                headers = new Headers(input.headers);
            } else {
                headers = new Headers();
            }

            if (token && !headers.has('Authorization')) {
                headers.set('Authorization', `Bearer ${token}`);
            }
            const actorHeaders = getActorHeaders();
            for (const [hk, hv] of Object.entries(actorHeaders)) {
                if (!headers.has(hk) && hv) {
                    headers.set(hk, hv);
                }
            }

            const updatedInit: RequestInit = {
                ...init,
                headers
            };

            const activeBaseUrl = (() => {
                const h = getServerHost();
                return h ? `${h}/api` : (Capacitor.isNativePlatform() || isClientOnlyRuntime() ? `${DEFAULT_SERVER_URL}/api` : '/api');
            })();

            let res: Response;
            try {
                res = (typeof input === 'string' || input instanceof URL)
                    ? await nativeFetch(effectiveUrl, updatedInit)
                    : await nativeFetch(new Request(effectiveUrl, input), updatedInit);
            } catch (fetchErr: any) {
                // Handle CDN/WCDN stripping Access-Control-Allow-Origin on HTTP 401 responses for cross-origin apps
                if (!isPublicReq) {
                    const serverOnline = await probeServerReachable(activeBaseUrl);
                    if (serverOnline) {
                        if (getRefreshToken()) {
                            const outcome = await refreshAccessTokenLocked();
                            if (outcome.status === 'refreshed') {
                                const retryHeaders = new Headers(headers);
                                retryHeaders.set('Authorization', `Bearer ${outcome.token}`);
                                const retryInit: RequestInit = { ...init, headers: retryHeaders };
                                const retryRes = (typeof input === 'string' || input instanceof URL)
                                    ? await nativeFetch(effectiveUrl, retryInit)
                                    : await nativeFetch(new Request(effectiveUrl, input), retryInit);
                                if (retryRes.ok) {
                                    emitConnectionStatus({ state: 'connected', serverUrl: getServerHost() || DEFAULT_SERVER_URL });
                                }
                                return retryRes;
                            } else if (outcome.status === 'rejected') {
                                notifyAuthExpired(outcome.reason);
                                throw fetchErr;
                            }
                        } else {
                            notifyAuthExpired('برای تکمیل به‌روزرسانی امنیتی، لطفاً یک‌بار مجدداً وارد حساب کاربری خود شوید.');
                            throw fetchErr;
                        }
                    }
                }
                emitConnectionStatus({
                    state: 'disconnected',
                    serverUrl: getServerHost() || DEFAULT_SERVER_URL,
                    statusCode: 0,
                    error: fetchErr?.message || 'خطا در برقراری ارتباط با سرور'
                });
                throw fetchErr;
            }

            if (res.status === 401 && !urlString.includes('/login') && !urlString.includes('/auth/refresh')) {
                const outcome = await refreshAccessTokenLocked();
                if (outcome.status === 'refreshed') {
                    const retryHeaders = new Headers(headers);
                    retryHeaders.set('Authorization', `Bearer ${outcome.token}`);
                    const retryInit: RequestInit = { ...init, headers: retryHeaders };
                    const retryRes = (typeof input === 'string' || input instanceof URL)
                        ? await nativeFetch(effectiveUrl, retryInit)
                        : await nativeFetch(new Request(effectiveUrl, input), retryInit);
                    if (retryRes.status === 401) {
                        notifyAuthExpired();
                    } else if (retryRes.ok) {
                        emitConnectionStatus({ state: 'connected', serverUrl: getServerHost() || DEFAULT_SERVER_URL });
                    }
                    return retryRes;
                } else if (outcome.status === 'rejected') {
                    notifyAuthExpired(outcome.reason);
                } else {
                    emitConnectionStatus({
                        state: 'disconnected',
                        serverUrl: getServerHost() || DEFAULT_SERVER_URL,
                        statusCode: 0,
                        error: 'عدم دسترسی به سرور جهت تمدید نشست (حالت قطع شبکه)'
                    });
                }
            } else if (res.ok) {
                emitConnectionStatus({ state: 'connected', serverUrl: getServerHost() || DEFAULT_SERVER_URL });
            }
            return res;
        } else if (isUploadCall) {
            const effectiveUrl = resolveImageUrl(urlString);
            if (typeof input === 'string' || input instanceof URL) {
                return nativeFetch(effectiveUrl, init);
            } else {
                return nativeFetch(new Request(effectiveUrl, input), init);
            }
        }

        return nativeFetch(input, init);
    };

    try {
        const ownDesc = Object.getOwnPropertyDescriptor(window, 'fetch');
        if (ownDesc && ownDesc.writable) {
            window.fetch = wrappedFetch;
            isFetchInterceptorInstalled = true;
            return;
        }
        if (!ownDesc || ownDesc.configurable) {
            Object.defineProperty(window, 'fetch', {
                value: wrappedFetch,
                configurable: true,
                writable: true,
                enumerable: ownDesc ? ownDesc.enumerable !== false : true,
            });
            isFetchInterceptorInstalled = true;
            return;
        }
        if (ownDesc.set) {
            window.fetch = wrappedFetch;
            isFetchInterceptorInstalled = true;
            return;
        }
        // Fallback: Host froze window.fetch non-configurable & getter-only (e.g. sandboxed iframe); apiCall still resolves URLs safely.
        console.warn('[apiService] Global window.fetch is read-only in this environment; using apiCall resolver.');
    } catch (e) {
        console.warn('[apiService] Skipping global fetch override in restricted host:', e);
    }
};

installGlobalApiFetchInterceptor();

const isNativeApp = Capacitor.isNativePlatform();

const MOCK_USERS: User[] = [
    { id: '1', username: 'admin', password: '', fullName: 'مدیر سیستم (آفلاین)', role: UserRole.ADMIN, canManageTrade: true }
];

export const LS_KEYS = {
    ORDERS: 'app_data_orders',
    USERS: 'app_data_users',
    SETTINGS: 'app_data_settings',
    CHAT: 'app_data_chat',
    GROUPS: 'app_data_groups',
    TASKS: 'app_data_tasks',
    TRADE: 'app_data_trade',
    WH_ITEMS: 'app_data_wh_items',
    WH_TX: 'app_data_wh_tx',
    NOTES: 'app_data_notes',
    EXIT_PERMITS: 'app_data_exit_permits',
    MEETINGS: 'app_data_meetings',
    PURCHASE_REQS: 'app_data_purchase_reqs',
    ANNOUNCEMENTS: 'app_data_announcements',
    TASK_GROUPS: 'app_data_task_groups'
};

// Exported so App.tsx can use it for instant load
export const getLocalData = <T>(key: string, defaultData: T): T => {
    try {
        const item = localStorage.getItem(key);
        return item ? JSON.parse(item) : defaultData;
    } catch {
        return defaultData;
    }
};

export interface ApiCallOptions {
    method?: string;
    body?: any;
    retries?: number;
    headers?: Record<string, string>;
    allowOfflineCache?: boolean;
}

export const apiCall = async <T>(
    endpoint: string, 
    methodOrOptions: string | ApiCallOptions = 'GET', 
    body?: any, 
    retries: number = 2
): Promise<T> => {
    let method = 'GET';
    let requestBody = body;
    let maxRetries = retries;
    let allowOfflineCache = false;

    if (typeof methodOrOptions === 'object' && methodOrOptions !== null) {
        method = methodOrOptions.method || 'GET';
        requestBody = methodOrOptions.body !== undefined ? methodOrOptions.body : body;
        if (typeof methodOrOptions.retries === 'number') {
            maxRetries = methodOrOptions.retries;
        }
        allowOfflineCache = methodOrOptions.allowOfflineCache === true;
    } else if (typeof methodOrOptions === 'string') {
        method = methodOrOptions;
    }

    let lastError: any = null;
    let resolvedServerHost = '';
    const directFetch = getDirectFetch();
    
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 300000); 

            let baseUrl = '';
            const host = getServerHost();
            resolvedServerHost = host || (isNativeApp ? DEFAULT_SERVER_URL : (typeof window !== 'undefined' ? window.location.origin : ''));

            if (isNativeApp || isClientOnlyRuntime()) {
                baseUrl = `${host || DEFAULT_SERVER_URL}/api`;
            } else {
                if (host) {
                    baseUrl = `${host}/api`;
                } else {
                    baseUrl = '/api';
                }
            }

            let safeEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
            while (safeEndpoint.startsWith('/api/')) {
                safeEndpoint = safeEndpoint.substring(4);
            }
            if (safeEndpoint === '/api') {
                safeEndpoint = '';
            }
            const finalUrl = `${baseUrl}${safeEndpoint}`;
            const isPublicReq = isPublicEndpointPath(safeEndpoint);

            // Proactively refresh expired/expiring JWT BEFORE calling protected endpoint
            // (avoids triggering HTTP 401 that CDNs like WCDN hijack & strip CORS from!)
            let token = getAuthToken();
            if (!isPublicReq && (!token || isJwtExpiredOrExpiringSoon(token, 120)) && getRefreshToken()) {
                const preOutcome = await refreshAccessTokenLocked();
                if (preOutcome.status === 'refreshed') {
                    token = preOutcome.token;
                } else if (preOutcome.status === 'rejected') {
                    clearTimeout(timeoutId);
                    notifyAuthExpired(preOutcome.reason);
                    const authErr: any = new Error(preOutcome.reason || 'نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.');
                    authErr.status = 401;
                    authErr.isAuthExpired = true;
                    throw authErr;
                }
            }

            console.log(`API calling (attempt ${attempt + 1}/${maxRetries + 1}): ${method} ${finalUrl}`); 

            const serializedBody = requestBody === undefined
                ? undefined
                : typeof requestBody === 'string'
                    ? requestBody
                    : JSON.stringify(requestBody);

            const requestHeaders: Record<string, string> = {
                'Content-Type': 'application/json',
                ...getActorHeaders(),
                ...(typeof methodOrOptions === 'object' && methodOrOptions.headers ? methodOrOptions.headers : {})
            };
            if (token && !requestHeaders['Authorization']) {
                requestHeaders['Authorization'] = `Bearer ${token}`;
            }

            let response: Response;
            try {
                response = await directFetch(finalUrl, {
                    method,
                    headers: requestHeaders,
                    body: serializedBody,
                    signal: controller.signal
                });
            } catch (fetchErr: any) {
                clearTimeout(timeoutId);
                // If cross-origin CDN (e.g. WCDN) intercepted a 401/400 response and stripped Access-Control-Allow-Origin,
                // fetch() throws TypeError: Failed to fetch. Probe /api/health (always 200 + CORS) to disambiguate!
                if (safeEndpoint === '/login' && method === 'POST') {
                    const serverOnline = await probeServerReachable(baseUrl);
                    if (serverOnline) {
                        const badCredsErr: any = new Error('نام کاربری یا کلمه عبور نادرست است');
                        badCredsErr.status = 401;
                        throw badCredsErr;
                    }
                    throw fetchErr;
                }
                if (!isPublicReq) {
                    const serverOnline = await probeServerReachable(baseUrl);
                    if (serverOnline) {
                        if (getRefreshToken()) {
                            const outcome = await refreshAccessTokenLocked();
                            if (outcome.status === 'refreshed') {
                                requestHeaders['Authorization'] = `Bearer ${outcome.token}`;
                                response = await directFetch(finalUrl, {
                                    method,
                                    headers: requestHeaders,
                                    body: serializedBody
                                });
                            } else if (outcome.status === 'rejected') {
                                notifyAuthExpired(outcome.reason);
                                const authErr: any = new Error(outcome.reason || 'نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.');
                                authErr.status = 401;
                                authErr.isAuthExpired = true;
                                throw authErr;
                            } else {
                                throw fetchErr;
                            }
                        } else {
                            const reason = 'به‌روزرسانی امنیتی اعمال شده است. لطفاً یک‌بار مجدداً وارد حساب کاربری خود شوید.';
                            notifyAuthExpired(reason);
                            const authErr: any = new Error(reason);
                            authErr.status = 401;
                            authErr.isAuthExpired = true;
                            throw authErr;
                        }
                    } else {
                        throw fetchErr;
                    }
                } else {
                    throw fetchErr;
                }
            }
            clearTimeout(timeoutId);

            const contentType = response.headers.get("content-type");
            const isJson = contentType && contentType.includes("application/json");

            // Handle 401 Unauthorized via single shared Mutexed Token Refresh
            if (response.status === 401 && !endpoint.includes('/login') && !endpoint.includes('/auth/refresh')) {
                const outcome = await refreshAccessTokenLocked();
                if (outcome.status === 'refreshed') {
                    requestHeaders['Authorization'] = `Bearer ${outcome.token}`;
                    const retryResponse = await directFetch(finalUrl, {
                        method,
                        headers: requestHeaders,
                        body: serializedBody
                    });
                    if (retryResponse.ok) {
                        const retryCt = retryResponse.headers.get('content-type');
                        const retryIsJson = retryCt && retryCt.includes('application/json');
                        const retryData = await (retryIsJson ? retryResponse.json() : ({ success: true } as unknown as T));
                        emitConnectionStatus({ state: 'connected', serverUrl: resolvedServerHost });
                        return retryData;
                    }
                    if (retryResponse.status === 401) {
                        notifyAuthExpired();
                        const authErr: any = new Error('نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.');
                        authErr.status = 401;
                        authErr.isAuthExpired = true;
                        throw authErr;
                    }
                    const retryErr: any = new Error(`خطای سرور پس از تمدید نشست: ${retryResponse.status}`);
                    retryErr.status = retryResponse.status;
                    throw retryErr;
                } else if (outcome.status === 'rejected') {
                    notifyAuthExpired(outcome.reason);
                    const authErr: any = new Error(outcome.reason || 'نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.');
                    authErr.status = 401;
                    authErr.isAuthExpired = true;
                    throw authErr;
                } else {
                    const netErr: any = new Error('ارتباط با سرور برای تمدید نشست برقرار نشد. وضعیت شبکه و آدرس سرور را بررسی کنید.');
                    netErr.status = 0;
                    netErr.isNetworkError = true;
                    throw netErr;
                }
            }

            // Sync server and client clocks using standard response 'date' header
            const serverDateStr = response.headers.get('date');
            if (serverDateStr) {
                const serverTime = new Date(serverDateStr).getTime();
                if (!isNaN(serverTime)) {
                    serverTimeOffset = serverTime - Date.now();
                }
            }

            if (response.ok) {
                let data: T;
                if (isJson) {
                    try {
                        data = await response.json();
                    } catch (jsonErr) {
                        const parseErr: any = new Error("پاسخ سرور در قالب معتبر JSON نبود. احتمالاً مشکلی در پروکسی یا آدرس سرور وجود دارد.");
                        parseErr.status = response.status || 502;
                        throw parseErr;
                    }
                } else {
                    // Reject unexpected HTML fallback pages served with HTTP 200 on GET JSON endpoints
                    const rawText = await response.text().catch(() => '');
                    if (rawText.trim().startsWith('<!') || rawText.trim().startsWith('<html')) {
                        const htmlErr: any = new Error('سرور به جای اطلاعات دیتابیس صفحه وب (HTML) برگرداند. آدرس سرور را بررسی کنید.');
                        htmlErr.status = 502;
                        throw htmlErr;
                    }
                    data = { success: true } as unknown as T;
                }

                emitConnectionStatus({ state: 'connected', serverUrl: resolvedServerHost });

                // Persist non-sensitive UI config (settings only; avoid truncating & masquerading business tables)
                if (method === 'GET' && endpoint === '/settings' && data && typeof data === 'object') {
                    setTimeout(() => {
                        try { localStorage.setItem(LS_KEYS.SETTINGS, JSON.stringify(data)); } catch {}
                    }, 80);
                }

                return data;
            } else {
                let serverErrorMsg = `خطای سرور: ${response.status}`;
                if (isJson) {
                    try {
                        const errData = await response.json();
                        if (errData && (errData.error || errData.message)) {
                            serverErrorMsg = errData.error || errData.message;
                        }
                    } catch {}
                } else {
                    try {
                        const text = await response.text();
                        if (text && text.length < 500 && !text.startsWith('<!')) {
                            serverErrorMsg = text;
                        }
                    } catch {}
                }

                if ((response.status >= 500 || response.status === 429) && attempt < maxRetries) {
                    console.warn(`Server error ${response.status}, retrying in ${(attempt + 1) * 350}ms...`);
                    await new Promise(r => setTimeout(r, (attempt + 1) * 350));
                    continue;
                }

                const httpError: any = new Error(serverErrorMsg);
                httpError.status = response.status;
                throw httpError;
            }

        } catch (error: any) {
            lastError = error;
            if (error?.message === "SERVER_URL_MISSING") {
                emitConnectionStatus({
                    state: 'disconnected',
                    serverUrl: '',
                    statusCode: 0,
                    error: 'آدرس سرور مرکزی تنظیم نشده است.'
                });
                throw error;
            }
            const status = typeof error?.status === 'number' ? error.status : 0;
            const isNonRetryableClientErr = (status >= 400 && status < 500 && status !== 429) || Boolean(error?.isAuthExpired);
            if (!isNonRetryableClientErr && attempt < maxRetries) {
                console.warn(`Network error on ${method} ${endpoint}, retrying in ${(attempt + 1) * 350}ms...`, error);
                await new Promise(r => setTimeout(r, (attempt + 1) * 350));
                continue;
            }
            break;
        }
    }

    console.warn(`API Error for ${endpoint}:`, lastError);

    if (endpoint === '/login' && method === 'POST') {
         if (lastError?.status === 401 || lastError?.message?.includes("Server Error") || (lastError?.message && (lastError.message.includes("خطا") || lastError.message.includes("نادرست")))) throw lastError; 
         throw new Error('اتصال به سرور برقرار نشد. آدرس سرور یا اینترنت را بررسی کنید.');
    }

    const finalStatus = typeof lastError?.status === 'number' ? lastError.status : 0;
    const isIsolatedBridgeEndpoint = /\/(?:sayan-|stt\/|ai\/|google-workspace\/|whatsapp\/)/i.test(String(endpoint || ''));
    const shouldFlagDisconnected =
        !lastError?.isAuthExpired &&
        (finalStatus === 0 || finalStatus === 502 || finalStatus === 503 || finalStatus === 504 || (!isIsolatedBridgeEndpoint && finalStatus >= 500));
    if (shouldFlagDisconnected) {
        emitConnectionStatus({
            state: 'disconnected',
            serverUrl: resolvedServerHost || getServerHost() || (typeof window !== 'undefined' ? window.location.host : '') || DEFAULT_SERVER_URL,
            statusCode: finalStatus,
            error: lastError?.message || 'عدم ارتباط با دیتابیس مرکزی'
        });
    }

    if (lastError?.isAuthExpired || finalStatus === 401 || finalStatus === 403) {
        throw lastError;
    }

    if (allowOfflineCache && method === 'GET' && finalStatus === 0) {
        if (endpoint === '/settings') return getLocalData<any>(LS_KEYS.SETTINGS, { currentTrackingNumber: 1000 });
    }

    throw lastError || new Error("خطای برقراری ارتباط با سرور");
};
