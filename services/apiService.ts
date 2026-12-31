
import { PaymentOrder, User, UserRole, SystemSettings, ChatMessage, ChatGroup, GroupTask, TradeRecord, WarehouseItem, WarehouseTransaction } from '../types';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { isTauriDesktop, isTauriDesktopOnly, isElectronServerMode, isElectronClientMode, isClientOnlyRuntime, requiresPreLoginServerConfig } from '../utils/platformDetection';
import { recordClientApiTiming } from '../utils/diagnosticLogger';
import { invisibleCache, deriveTagsFromEndpoint } from './invisibleCache';
import { perfTelemetry } from './perfTelemetry';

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

let consecutiveNetFailures = 0;
let lastFailureAt = 0;
let firstFailureInWindowAt = 0;
let lastConnectedAt = 0;
const DISCONNECT_FAILURE_THRESHOLD = 3;
const DISCONNECT_FAILURE_WINDOW_MS = 18000;
const DISCONNECT_MIN_DURATION_MS = 4000;

export const emitConnectionStatus = (next: Partial<ApiConnectionStatus> & { state: ApiConnectionState }, force: boolean = false): void => {
    if (next.state === 'connected') {
        consecutiveNetFailures = 0;
        lastFailureAt = 0;
        firstFailureInWindowAt = 0;
        lastConnectedAt = Date.now();
    } else if (next.state === 'disconnected' && !force) {
        const now = Date.now();
        // Ignore a single transient 502/503 burst right after a healthy response unless failures persist across time
        if (now - lastFailureAt > DISCONNECT_FAILURE_WINDOW_MS) {
            consecutiveNetFailures = 1;
            firstFailureInWindowAt = now;
        } else {
            // Do not double-count parallel requests failing within the same 400ms tick
            if (now - lastFailureAt >= 400) {
                consecutiveNetFailures += 1;
            }
        }
        lastFailureAt = now;
        const failureDurationMs = now - (firstFailureInWindowAt || now);
        const recentlyConnected = lastConnectedAt > 0 && (now - lastConnectedAt) < 8000;
        const isTransientGateway = next.statusCode === 502 || next.statusCode === 503 || next.statusCode === 504;
        if (
            currentConnectionStatus.state === 'connected' &&
            (consecutiveNetFailures < DISCONNECT_FAILURE_THRESHOLD ||
                (isTransientGateway && failureDurationMs < DISCONNECT_MIN_DURATION_MS) ||
                (recentlyConnected && failureDurationMs < DISCONNECT_MIN_DURATION_MS))
        ) {
            return;
        }
    }
    if (
        currentConnectionStatus.state === next.state &&
        next.state === 'connected' &&
        (next.serverUrl === undefined || currentConnectionStatus.serverUrl === next.serverUrl)
    ) {
        return;
    }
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

const isLocalOrLanHost = (hostPart: string): boolean => {
    const clean = String(hostPart || '').trim().toLowerCase();
    const hostOnly = clean.split('/')[0].replace(/:\d+$/, '');
    if (hostOnly === 'localhost' || hostOnly === '127.0.0.1' || hostOnly === '0.0.0.0') return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostOnly)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostOnly)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostOnly)) return true;
    return false;
};

const normalizeHostUrl = (url: string): string => {
    let clean = String(url || '').trim();
    if (!clean) return '';
    if (!/^https?:\/\//i.test(clean) && !/^[a-z]+:\/\//i.test(clean)) {
        clean = `${isLocalOrLanHost(clean) ? 'http' : 'https'}://${clean}`;
    }
    clean = clean.replace(/\/+$/, '').replace(/\/api\/?$/i, '');
    // Android enforces cleartextTrafficPermitted=false: always upgrade http://dlkam.ir & subdomains to https://
    if (/^http:\/\/([a-z0-9-]+\.)*dlkam\.ir(?::\d+)?(?:\/|$)/i.test(clean)) {
        clean = clean.replace(/^http:\/\//i, 'https://').replace(/:80(?=\/|$)/, '');
    }
    return clean;
};

export let serverTimeOffset = 0;
export const getServerTime = (): number => Date.now() + serverTimeOffset;

// Authentication Token, Refresh Token & Per-Session Request Signing Key Management
const AUTH_TOKEN_KEY = 'app_auth_token';
const REFRESH_TOKEN_KEY = 'app_refresh_token';
const REQ_SIG_KEY = 'app_req_sig_key';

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

export const getActorHeaders = (method: string = 'POST'): Record<string, string> => {
    const out: Record<string, string> = {
        'X-Client-Platform': getClientPlatformTag()
    };
    const upper = String(method || 'GET').toUpperCase();
    // Audit logging (activity-logger.js) only inspects X-Actor-* on mutations; skip them on GET/HEAD to keep requests lean
    if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') {
        return out;
    }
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

let cachedSigKeyHex: string | null = null;
let cachedSigCryptoKey: CryptoKey | null = null;
let signingKeyHydrationPromise: Promise<string | null> | null = null;

export const getRequestSigningKey = (): string | null => {
    if (cachedSigKeyHex) return cachedSigKeyHex;
    try {
        const stored = localStorage.getItem(REQ_SIG_KEY);
        if (stored && stored.length >= 32) {
            cachedSigKeyHex = stored;
            return stored;
        }
    } catch {}
    return null;
};

export const setRequestSigningKey = (keyHex: string | null): void => {
    const clean = typeof keyHex === 'string' ? keyHex.trim().toLowerCase() : '';
    if (clean !== cachedSigKeyHex) {
        cachedSigKeyHex = clean.length >= 32 ? clean : null;
        cachedSigCryptoKey = null;
    }
    try {
        if (clean.length >= 32) {
            localStorage.setItem(REQ_SIG_KEY, clean);
        } else {
            localStorage.removeItem(REQ_SIG_KEY);
        }
    } catch {}
    try {
        if (Capacitor.isNativePlatform()) {
            if (clean.length >= 32) {
                Preferences.set({ key: REQ_SIG_KEY, value: clean }).catch(() => {});
            } else {
                Preferences.remove({ key: REQ_SIG_KEY }).catch(() => {});
            }
        }
    } catch {}
};

const syncClockFromResponse = (res: Response): void => {
    try {
        const xServerTime = res.headers.get('x-server-time');
        if (xServerTime) {
            const parsed = Number(xServerTime);
            if (Number.isFinite(parsed) && parsed > 1700000000000) {
                serverTimeOffset = parsed - Date.now();
                return;
            }
        }
        const serverDateStr = res.headers.get('date');
        if (serverDateStr) {
            const serverTime = new Date(serverDateStr).getTime();
            if (!isNaN(serverTime)) {
                serverTimeOffset = serverTime - Date.now();
            }
        }
    } catch {}
};

const hexToBytes = (hex: string): Uint8Array => {
    const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
};

const bytesToHex = (buf: ArrayBuffer): string => {
    const view = new Uint8Array(buf);
    let out = '';
    for (let i = 0; i < view.length; i++) {
        out += view[i].toString(16).padStart(2, '0');
    }
    return out;
};

const extractCanonicalApiPath = (rawUrl: string): string => {
    let pathname = '';
    try {
        const u = /^https?:\/\//i.test(rawUrl)
            ? new URL(rawUrl)
            : new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'https://dlkam.ir');
        pathname = u.pathname;
    } catch {
        pathname = String(rawUrl || '/').split('?')[0];
    }
    try {
        pathname = decodeURIComponent(pathname);
    } catch {}
    pathname = pathname.replace(/^\/api\/api(?=\/|$)/, '/api');
    return pathname.replace(/\/+$/, '') || '/';
};

const SIGNATURE_ERROR_CODES = new Set([
    'INVALID_SIGNATURE',
    'SIGNATURE_EXPIRED',
    'SIGNATURE_REPLAY',
    'SIGNATURE_REQUIRED'
]);

const readResponseErrorCode = async (res: Response): Promise<string> => {
    try {
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return '';
        const body = await res.clone().json();
        return String(body?.code || '').trim().toUpperCase();
    } catch {
        return '';
    }
};

export const buildRequestSignatureHeaders = async (
    method: string,
    fullUrl: string,
    token: string | null
): Promise<Record<string, string>> => {
    const appTag = getClientPlatformTag();
    const out: Record<string, string> = {
        'X-Delkam-App': appTag
    };
    const keyHex = getRequestSigningKey();
    if (!keyHex || !token) return out;
    if (typeof globalThis === 'undefined' || !globalThis.crypto?.subtle) return out;

    try {
        if (!cachedSigCryptoKey) {
            const keyBytes = hexToBytes(keyHex);
            cachedSigCryptoKey = await globalThis.crypto.subtle.importKey(
                'raw',
                keyBytes,
                { name: 'HMAC', hash: 'SHA-256' },
                false,
                ['sign']
            );
        }
        const ts = String(getServerTime());
        const upperMethod = String(method || 'GET').toUpperCase();
        const reqPath = extractCanonicalApiPath(fullUrl);
        const tokenTail = String(token).slice(-16);
        const canonical = `${ts}.${upperMethod}.${reqPath}.${tokenTail}`;
        const enc = new TextEncoder().encode(canonical);
        const sigBuf = await globalThis.crypto.subtle.sign('HMAC', cachedSigCryptoKey, enc);
        out['X-Delkam-Ts'] = ts;
        out['X-Delkam-Sig'] = bytesToHex(sigBuf);
    } catch {}
    return out;
};

const fetchWithTimeout = async (
    fetchFn: typeof fetch,
    input: RequestInfo | URL,
    init: RequestInit | undefined,
    timeoutMs: number
): Promise<Response> => {
    const ctrl = new AbortController();
    const externalSignal = init?.signal;
    let onExternalAbort: (() => void) | null = null;
    if (externalSignal) {
        if (externalSignal.aborted) {
            ctrl.abort();
        } else {
            onExternalAbort = () => ctrl.abort();
            externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
    }
    const tid = setTimeout(() => ctrl.abort(), Math.max(1000, timeoutMs));
    try {
        return await fetchFn(input, { ...init, signal: ctrl.signal });
    } finally {
        clearTimeout(tid);
        if (externalSignal && onExternalAbort) {
            try { externalSignal.removeEventListener('abort', onExternalAbort); } catch {}
        }
    }
};

const SAFE_ERROR_ENVELOPE_HEADER = 'DlkamApp-SafeError';

const createTimeoutError = (msg: string = 'زمان انتظار پاسخ از سرور به پایان رسید.'): any => {
    const err: any = new Error(msg);
    err.status = 0;
    err.isTimeout = true;
    return err;
};

const readWithHardTimeout = async <R>(
    fn: () => Promise<R>,
    timeoutMs: number,
    options?: {
        signal?: AbortSignal;
        onTimeout?: () => void;
        timeoutMessage?: string;
    }
): Promise<R> => {
    const safeMs = Math.max(1000, Number(timeoutMs) || 20000);
    const signal = options?.signal;
    if (signal?.aborted) {
        const abortErr: any = new Error('درخواست همگام‌سازی لغو شد.');
        abortErr.name = 'AbortError';
        abortErr.status = 0;
        abortErr.isCallerAborted = true;
        throw abortErr;
    }

    let tid: ReturnType<typeof setTimeout> | null = null;
    let onAbort: (() => void) | null = null;
    try {
        return await Promise.race<R>([
            fn(),
            new Promise<R>((_, reject) => {
                tid = setTimeout(() => {
                    try { options?.onTimeout?.(); } catch {}
                    reject(createTimeoutError(options?.timeoutMessage || 'زمان انتظار دریافت کامل اطلاعات از سرور به پایان رسید.'));
                }, safeMs);
                if (signal) {
                    onAbort = () => {
                        const abortErr: any = new Error('درخواست همگام‌سازی لغو شد.');
                        abortErr.name = 'AbortError';
                        abortErr.status = 0;
                        abortErr.isCallerAborted = true;
                        reject(abortErr);
                    };
                    signal.addEventListener('abort', onAbort, { once: true });
                }
            })
        ]);
    } finally {
        if (tid !== null) clearTimeout(tid);
        if (signal && onAbort) {
            try { signal.removeEventListener('abort', onAbort); } catch {}
        }
    }
};

const unwrapSafeErrorResponse = async (response: Response, forceInspectSmallJson: boolean = false): Promise<Response> => {
    try {
        if (!response || response.status !== 200) return response;
        const ct = String(response.headers.get('content-type') || '').toLowerCase();
        if (!ct.includes('application/json')) return response;

        const headerRealStatus = Number(response.headers.get('x-dlkam-real-status') || 0);
        const contentLen = Number(response.headers.get('content-length') || 0);
        const shouldInspect =
            (headerRealStatus >= 400 && headerRealStatus < 600) ||
            forceInspectSmallJson ||
            (contentLen > 0 && contentLen <= 4096);

        if (!shouldInspect) return response;

        const cloned = response.clone();
        const text = await readWithHardTimeout(() => cloned.text(), 5000, {
            timeoutMessage: 'زمان انتظار خواندن پاسخ خطای امن سرور به پایان رسید.'
        });
        if (!text || !text.includes('__dlkamHttpError')) {
            return response;
        }
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && parsed.__dlkamHttpError === true) {
            const realStatus = Number(parsed.__httpStatus || headerRealStatus || 500);
            if (realStatus >= 400 && realStatus < 600) {
                const { __dlkamHttpError: _flag, __httpStatus: _st, ...cleanBody } = parsed;
                const nextHeaders = new Headers(response.headers);
                nextHeaders.delete('content-length');
                nextHeaders.delete('content-encoding');
                nextHeaders.set('content-type', 'application/json; charset=utf-8');
                return new Response(JSON.stringify(cleanBody), {
                    status: realStatus,
                    statusText: `HTTP ${realStatus}`,
                    headers: nextHeaders
                });
            }
        }
    } catch {}
    return response;
};

const ensureSigningKeyInBackgroundSync = async (baseUrl: string, token: string | null): Promise<string | null> => {
    if (!token) return null;
    if (signingKeyHydrationPromise) return signingKeyHydrationPromise;
    signingKeyHydrationPromise = (async () => {
        try {
            const directFetch = getDirectFetch();
            const rawRes = await fetchWithTimeout(
                directFetch,
                `${String(baseUrl || '/api').replace(/\/+$/, '')}/auth/signing-key`,
                {
                    method: 'GET',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'X-Delkam-App': getClientPlatformTag(),
                        'X-Requested-With': SAFE_ERROR_ENVELOPE_HEADER
                    },
                    cache: 'no-store'
                },
                10000
            );
            const res = await unwrapSafeErrorResponse(rawRes, true);
            if (res.ok) {
                syncClockFromResponse(res);
                const data = await res.json().catch(() => null);
                if (data?.requestSigningKey) {
                    setRequestSigningKey(String(data.requestSigningKey));
                    return String(data.requestSigningKey);
                }
            }
        } catch {}
        return null;
    })().finally(() => {
        signingKeyHydrationPromise = null;
    });
    return signingKeyHydrationPromise;
};

let signingKeyDeferredTimer: ReturnType<typeof setTimeout> | null = null;
const ensureSigningKeyInBackground = (baseUrl: string, token: string | null): void => {
    if (!token || getRequestSigningKey() || signingKeyHydrationPromise || signingKeyDeferredTimer) return;
    // Defer slightly so background signing-key hydration never competes with the initial DB load burst
    signingKeyDeferredTimer = setTimeout(() => {
        signingKeyDeferredTimer = null;
        if (!getRequestSigningKey() && getAuthToken()) {
            void ensureSigningKeyInBackgroundSync(baseUrl, getAuthToken());
        }
    }, 2500);
};

let lastAuthExpiredDispatchAt = 0;
export const notifyAuthExpired = (reason?: string): void => {
    setAuthToken(null);
    setRefreshToken(null);
    setRequestSigningKey(null);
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

export const clearCachedAppData = (options?: { clearAll?: boolean }): void => {
    try {
        const extraKeys = [
            'app_data_balances',
            'app_data_balances_mappings',
            'app_data_balances_statements',
            'app_data_secretariat',
            'delkam_invisible_sync_outbox_v1'
        ];
        [...Object.values(LS_KEYS), ...extraKeys].forEach((k) => {
            try { localStorage.removeItem(k); } catch {}
        });
        try {
            if (options?.clearAll) invisibleCache.clearAll();
            else invisibleCache.clearPrivate();
        } catch {}
        try {
            if (typeof sessionStorage !== 'undefined') {
                const viewKeys: string[] = [];
                for (let i = 0; i < sessionStorage.length; i++) {
                    const key = sessionStorage.key(i);
                    if (key && key.startsWith('delkam_view_state:')) viewKeys.push(key);
                }
                viewKeys.forEach((k) => sessionStorage.removeItem(k));
            }
        } catch {}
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

const isAbortLikeError = (err: any): boolean => {
    if (!err) return false;
    return err.name === 'AbortError' || err.code === 20 || /aborted/i.test(String(err.message || ''));
};

let activeHealthProbePromise: Promise<boolean> | null = null;
let lastHealthProbeResult = true;
let lastHealthProbeAt = 0;
const HEALTH_PROBE_CACHE_MS = 3000;

// Probes /api/health with deduplication mutex & short cache so parallel errors never cause a probe storm
const probeServerReachable = async (apiBaseUrl: string): Promise<boolean> => {
    const now = Date.now();
    if (now - lastHealthProbeAt < HEALTH_PROBE_CACHE_MS) {
        return lastHealthProbeResult;
    }
    if (activeHealthProbePromise) {
        return activeHealthProbePromise;
    }
    activeHealthProbePromise = (async () => {
        try {
            const directFetch = getDirectFetch();
            const healthUrl = `${String(apiBaseUrl || '/api').replace(/\/+$/, '')}/health`;
            const res = await fetchWithTimeout(
                directFetch,
                healthUrl,
                {
                    method: 'GET',
                    cache: 'no-store'
                },
                8000
            );
            if (res.ok) syncClockFromResponse(res);
            lastHealthProbeResult = res.ok;
            lastHealthProbeAt = Date.now();
            return res.ok;
        } catch {
            lastHealthProbeResult = false;
            lastHealthProbeAt = Date.now();
            return false;
        }
    })().finally(() => {
        activeHealthProbePromise = null;
    });
    return activeHealthProbePromise;
};

// Pre-warm DNS + TCP + TLS keep-alive socket immediately on Login/App boot across Web, Windows Electron, and Android
let lastPrewarmAt = 0;
export const prewarmServerConnection = (): void => {
    try {
        if (typeof window === 'undefined') return;
        const now = Date.now();
        if (now - lastPrewarmAt < 5000) return;
        lastPrewarmAt = now;
        const host = getServerHost();
        const baseUrl = host
            ? `${host}/api`
            : (Capacitor.isNativePlatform() || isClientOnlyRuntime() ? `${DEFAULT_SERVER_URL}/api` : '/api');
        const directFetch = getDirectFetch();
        fetchWithTimeout(
            directFetch,
            `${baseUrl.replace(/\/+$/, '')}/ping`,
            {
                method: 'GET',
                cache: 'no-store',
                keepalive: true,
                headers: { 'X-Delkam-App': getClientPlatformTag() }
            },
            3500
        )
            .then((res) => {
                if (res && res.ok) {
                    syncClockFromResponse(res);
                    emitConnectionStatus({ state: 'connected', serverUrl: host || DEFAULT_SERVER_URL });
                }
            })
            .catch(() => {});
    } catch {}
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
            const rawRes = await fetchWithTimeout(
                directFetch,
                `${baseUrl}/auth/refresh`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Client-Platform': getClientPlatformTag(),
                        'X-Requested-With': SAFE_ERROR_ENVELOPE_HEADER
                    },
                    body: JSON.stringify({ refreshToken })
                },
                12000
            );
            const res = await unwrapSafeErrorResponse(rawRes, true);

            if (res.ok) {
                syncClockFromResponse(res);
                const data = await res.json().catch(() => ({}));
                const newToken = data?.token || data?.accessToken;
                if (newToken) {
                    const nextRefresh = data?.refreshToken ? String(data.refreshToken) : refreshToken;
                    setAuthToken(String(newToken));
                    if (data?.refreshToken) {
                        setRefreshToken(nextRefresh);
                    }
                    if (data?.requestSigningKey) {
                        setRequestSigningKey(String(data.requestSigningKey));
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
            // Never destroy valid sessions on a single transient network/proxy hiccup!
            // Preserve tokens so the app recovers seamlessly on the next retry.
            console.warn('Token refresh transient error (session preserved):', e);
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
        clearCachedAppData({ clearAll: true });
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
            const reqMethod = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
            const actorHeaders = getActorHeaders(reqMethod);
            for (const [hk, hv] of Object.entries(actorHeaders)) {
                if (!headers.has(hk) && hv) {
                    headers.set(hk, hv);
                }
            }

            const activeBaseUrl = (() => {
                const h = getServerHost();
                return h ? `${h}/api` : (Capacitor.isNativePlatform() || isClientOnlyRuntime() ? `${DEFAULT_SERVER_URL}/api` : '/api');
            })();

            if (!isPublicReq && token && !getRequestSigningKey() && !effectiveUrl.includes('/auth/signing-key')) {
                ensureSigningKeyInBackground(activeBaseUrl, token);
            }

            const sigHeaders = !isPublicReq
                ? await buildRequestSignatureHeaders(init?.method || (input instanceof Request ? input.method : 'GET'), effectiveUrl, token)
                : { 'X-Delkam-App': getClientPlatformTag() };
            for (const [sk, sv] of Object.entries(sigHeaders)) {
                if (!headers.has(sk) && sv) {
                    headers.set(sk, sv);
                }
            }
            if (!headers.has('X-Requested-With')) {
                headers.set('X-Requested-With', SAFE_ERROR_ENVELOPE_HEADER);
            }

            const updatedInit: RequestInit = {
                ...init,
                headers
            };

            let res: Response;
            const reqStartMs = performance.now();
            try {
                const rawFetchRes = (typeof input === 'string' || input instanceof URL)
                    ? await nativeFetch(effectiveUrl, updatedInit)
                    : await nativeFetch(new Request(effectiveUrl, input), updatedInit);
                res = await unwrapSafeErrorResponse(rawFetchRes, effectiveUrl.includes('/login') || effectiveUrl.includes('/auth/'));
                const elapsedMs = performance.now() - reqStartMs;
                if (elapsedMs >= 2500 && !effectiveUrl.includes('/diagnostics/client-log')) {
                    recordClientApiTiming(extractCanonicalApiPath(effectiveUrl), elapsedMs, res.status);
                }
            } catch (fetchErr: any) {
                // Ignore intentional cancellations / tab switches — never flash disconnect banner!
                if (isAbortLikeError(fetchErr)) {
                    throw fetchErr;
                }
                const serverOnline = await probeServerReachable(activeBaseUrl);
                if (!isPublicReq && serverOnline && getRefreshToken()) {
                    const outcome = await refreshAccessTokenLocked();
                    if (outcome.status === 'refreshed') {
                        const retryHeaders = new Headers(headers);
                        retryHeaders.set('Authorization', `Bearer ${outcome.token}`);
                        const retrySig = await buildRequestSignatureHeaders(
                            init?.method || (input instanceof Request ? input.method : 'GET'),
                            effectiveUrl,
                            outcome.token
                        );
                        for (const [sk, sv] of Object.entries(retrySig)) {
                            if (sv) retryHeaders.set(sk, sv);
                        }
                        const retryInit: RequestInit = { ...init, headers: retryHeaders };
                        const rawRetryRes = (typeof input === 'string' || input instanceof URL)
                            ? await fetchWithTimeout(nativeFetch, effectiveUrl, retryInit, 20000)
                            : await fetchWithTimeout(nativeFetch, new Request(effectiveUrl, input), retryInit, 20000);
                        const retryRes = await unwrapSafeErrorResponse(rawRetryRes);
                        if (retryRes.ok) {
                            syncClockFromResponse(retryRes);
                            emitConnectionStatus({ state: 'connected', serverUrl: getServerHost() || DEFAULT_SERVER_URL });
                        }
                        return retryRes;
                    } else if (outcome.status === 'rejected') {
                        notifyAuthExpired(outcome.reason);
                        throw fetchErr;
                    }
                }
                if (!serverOnline) {
                    emitConnectionStatus({
                        state: 'disconnected',
                        serverUrl: getServerHost() || DEFAULT_SERVER_URL,
                        statusCode: 0,
                        error: fetchErr?.message || 'خطا در برقراری ارتباط با سرور'
                    });
                }
                throw fetchErr;
            }

            syncClockFromResponse(res);

            if (res.status === 401 && !urlString.includes('/login') && !urlString.includes('/auth/refresh')) {
                const errCode = await readResponseErrorCode(res);
                if (SIGNATURE_ERROR_CODES.has(errCode)) {
                    // Self-heal signature mismatch / clock skew without kicking the user out to Login
                    setRequestSigningKey(null);
                    syncClockFromResponse(res);
                    const freshKey = await ensureSigningKeyInBackgroundSync(activeBaseUrl, token);
                    const retryHeaders = new Headers(headers);
                    retryHeaders.delete('X-Delkam-Sig');
                    retryHeaders.delete('X-Delkam-Ts');
                    retryHeaders.delete('X-Delkam-Nonce');
                    if (freshKey && token) {
                        const retrySig = await buildRequestSignatureHeaders(
                            init?.method || (input instanceof Request ? input.method : 'GET'),
                            effectiveUrl,
                            token
                        );
                        for (const [sk, sv] of Object.entries(retrySig)) {
                            if (sv) retryHeaders.set(sk, sv);
                        }
                    }
                    const retryInit: RequestInit = { ...init, headers: retryHeaders };
                    const rawSigRetryRes = (typeof input === 'string' || input instanceof URL)
                        ? await fetchWithTimeout(nativeFetch, effectiveUrl, retryInit, 20000)
                        : await fetchWithTimeout(nativeFetch, new Request(effectiveUrl, input), retryInit, 20000);
                    const sigRetryRes = await unwrapSafeErrorResponse(rawSigRetryRes);
                    if (sigRetryRes.ok) {
                        syncClockFromResponse(sigRetryRes);
                        emitConnectionStatus({ state: 'connected', serverUrl: getServerHost() || DEFAULT_SERVER_URL });
                    }
                    return sigRetryRes;
                }

                const outcome = await refreshAccessTokenLocked();
                if (outcome.status === 'refreshed') {
                    const retryHeaders = new Headers(headers);
                    retryHeaders.set('Authorization', `Bearer ${outcome.token}`);
                    const retrySig = await buildRequestSignatureHeaders(
                        init?.method || (input instanceof Request ? input.method : 'GET'),
                        effectiveUrl,
                        outcome.token
                    );
                    for (const [sk, sv] of Object.entries(retrySig)) {
                        if (sv) retryHeaders.set(sk, sv);
                    }
                    const retryInit: RequestInit = { ...init, headers: retryHeaders };
                    const rawRetryRes = (typeof input === 'string' || input instanceof URL)
                        ? await fetchWithTimeout(nativeFetch, effectiveUrl, retryInit, 20000)
                        : await fetchWithTimeout(nativeFetch, new Request(effectiveUrl, input), retryInit, 20000);
                    const retryRes = await unwrapSafeErrorResponse(rawRetryRes);
                    if (retryRes.status === 401) {
                        const retryCode = await readResponseErrorCode(retryRes);
                        if (!SIGNATURE_ERROR_CODES.has(retryCode)) {
                            notifyAuthExpired();
                        }
                    } else if (retryRes.ok) {
                        syncClockFromResponse(retryRes);
                        emitConnectionStatus({ state: 'connected', serverUrl: getServerHost() || DEFAULT_SERVER_URL });
                    }
                    return retryRes;
                } else if (outcome.status === 'rejected') {
                    notifyAuthExpired(outcome.reason);
                } else {
                    const stillOnline = await probeServerReachable(activeBaseUrl);
                    if (!stillOnline) {
                        emitConnectionStatus({
                            state: 'disconnected',
                            serverUrl: getServerHost() || DEFAULT_SERVER_URL,
                            statusCode: 0,
                            error: 'عدم دسترسی به سرور جهت تمدید نشست (حالت قطع شبکه)'
                        });
                    }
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

export interface ApiCacheConfig {
    staleMs?: number;
    ttlMs?: number;
    tags?: string[];
    forceRefresh?: boolean;
    persistL2?: boolean;
}

export interface ApiCallOptions {
    method?: string;
    body?: any;
    retries?: number;
    headers?: Record<string, string>;
    allowOfflineCache?: boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
    cache?: boolean | ApiCacheConfig;
    dedup?: boolean;
}

const DEFAULT_CACHEABLE_GET_PREFIXES = [
    '/settings', '/users', '/groups', '/task-groups', '/tasks',
    '/sales-contacts', '/products', '/warehouse/items', '/announcements', '/bio-link'
];

const isDefaultCacheableGet = (endpoint: string): boolean => {
    const clean = String(endpoint || '').split('?')[0];
    if (!clean.startsWith('/') || clean.includes('/perf/')) return false;
    return DEFAULT_CACHEABLE_GET_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
};

const buildCacheKey = (endpoint: string): string => `GET:${endpoint}`;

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
    let requestTimeoutMs: number | undefined;
    let externalSignal: AbortSignal | undefined;
    let cacheOpt: boolean | ApiCacheConfig | undefined;
    let dedupOpt: boolean | undefined;

    if (typeof methodOrOptions === 'object' && methodOrOptions !== null) {
        method = methodOrOptions.method || 'GET';
        requestBody = methodOrOptions.body !== undefined ? methodOrOptions.body : body;
        if (typeof methodOrOptions.retries === 'number') maxRetries = methodOrOptions.retries;
        allowOfflineCache = methodOrOptions.allowOfflineCache === true;
        if (typeof methodOrOptions.timeoutMs === 'number' && methodOrOptions.timeoutMs > 0) requestTimeoutMs = methodOrOptions.timeoutMs;
        if (methodOrOptions.signal) externalSignal = methodOrOptions.signal;
        cacheOpt = methodOrOptions.cache;
        dedupOpt = methodOrOptions.dedup;
    } else if (typeof methodOrOptions === 'string') {
        method = methodOrOptions;
    }

    const upperMethod = String(method || 'GET').toUpperCase();
    const isPerfRoute = String(endpoint || '').includes('/perf/');
    const cacheCfg: ApiCacheConfig | null = (() => {
        if (upperMethod !== 'GET' || isPerfRoute || cacheOpt === false) return null;
        if (typeof cacheOpt === 'object' && cacheOpt !== null) return cacheOpt;
        if (cacheOpt === true || isDefaultCacheableGet(endpoint)) return { staleMs: 30_000, ttlMs: 10 * 60_000, persistL2: true };
        return null;
    })();
    const shouldDedup = upperMethod === 'GET' && !isPerfRoute && dedupOpt !== false && !externalSignal;
    const cacheKey = buildCacheKey(endpoint);

    if (cacheCfg && !cacheCfg.forceRefresh) {
        const l1Lookup = invisibleCache.getSync<T>(cacheKey);
        if (l1Lookup.status === 'fresh' && l1Lookup.value !== undefined) {
            perfTelemetry.recordApiSample({ endpoint, method: upperMethod, durationMs: 0.1, status: 200, source: 'l1', bytes: 0 });
            return l1Lookup.value;
        }
        if (l1Lookup.status === 'stale' && l1Lookup.value !== undefined) {
            perfTelemetry.recordApiSample({ endpoint, method: upperMethod, durationMs: 0.2, status: 200, source: 'l1', bytes: 0 });
            void apiCall<T>(endpoint, { method: 'GET', retries: 1, cache: { ...cacheCfg, forceRefresh: true }, dedup: false }).catch(() => {});
            return l1Lookup.value;
        }
    }

    if (shouldDedup && !cacheCfg?.forceRefresh) {
        const { promise, coalesced } = invisibleCache.dedup<T>(cacheKey, () =>
            apiCall<T>(endpoint, { method: 'GET', retries: maxRetries, allowOfflineCache, timeoutMs: requestTimeoutMs, cache: cacheCfg ? { ...cacheCfg, forceRefresh: true } : false, dedup: false })
        );
        if (coalesced) {
            perfTelemetry.recordApiSample({ endpoint, method: upperMethod, durationMs: 0.3, status: 200, source: 'dedup', bytes: 0 });
        }
        return promise;
    }

    const apiCallStartedAt = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const normalizedEndpointPath = String(endpoint || '').split('?')[0].replace(/^\/+/, '');
    const isLoginPostRequest = (normalizedEndpointPath === 'login' || normalizedEndpointPath === 'api/login') && upperMethod === 'POST';
    if (isLoginPostRequest) maxRetries = Math.min(maxRetries, 1);

    const isHeavyLongRoute = /\/(?:upload|sayan-|backup|restore|import|migration|export|sync|ocr\/install-helpers|ocr\/auto-install|report-delivery\/execute-now|send-bot|send-manual|send-compare|send-negative-alert|send-ai-advisor)/i.test(String(endpoint || ''));
    const isLargeErpStateRoute = /\/industrial-erp\/state(?:\/|\?|$)/i.test(String(endpoint || ''));
    const effectiveTimeoutMs = requestTimeoutMs || (isHeavyLongRoute ? 300000 : isLargeErpStateRoute ? 65000 : 20000);

    let lastError: any = null;
    let resolvedServerHost = '';
    const directFetch = getDirectFetch();
    
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (externalSignal?.aborted) {
            const abortErr: any = new Error('درخواست همگام‌سازی لغو شد.');
            abortErr.name = 'AbortError';
            abortErr.status = 0;
            abortErr.isCallerAborted = true;
            throw abortErr;
        }
        let timedOut = false;
        let timeoutId: ReturnType<typeof setTimeout> | null = null;
        let onExternalAbort: (() => void) | null = null;
        try {
            const controller = new AbortController();
            timeoutId = setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, effectiveTimeoutMs);
            if (externalSignal) {
                onExternalAbort = () => controller.abort();
                externalSignal.addEventListener('abort', onExternalAbort, { once: true });
            }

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

            if (!isPublicReq && token && !getRequestSigningKey() && !safeEndpoint.includes('/auth/signing-key')) {
                ensureSigningKeyInBackground(baseUrl, token);
            }
            const sigHeaders = !isPublicReq
                ? await buildRequestSignatureHeaders(method, finalUrl, token)
                : { 'X-Delkam-App': getClientPlatformTag() };

            const upperMethod = String(method || 'GET').toUpperCase();
            const requestHeaders: Record<string, string> = {
                ...(serializedBody !== undefined && upperMethod !== 'GET' && upperMethod !== 'HEAD' ? { 'Content-Type': 'application/json' } : {}),
                'X-Requested-With': SAFE_ERROR_ENVELOPE_HEADER,
                ...getActorHeaders(upperMethod),
                ...sigHeaders,
                ...(typeof methodOrOptions === 'object' && methodOrOptions.headers ? methodOrOptions.headers : {})
            };
            if (token && !requestHeaders['Authorization']) {
                requestHeaders['Authorization'] = `Bearer ${token}`;
            }

            let response: Response;
            try {
                const rawApiRes = await directFetch(finalUrl, {
                    method,
                    headers: requestHeaders,
                    body: serializedBody,
                    signal: controller.signal
                });
                response = await unwrapSafeErrorResponse(rawApiRes, isLoginPostRequest || safeEndpoint.includes('/auth/'));
            } catch (fetchErr: any) {
                clearTimeout(timeoutId);
                if (externalSignal && onExternalAbort) {
                    externalSignal.removeEventListener('abort', onExternalAbort);
                    onExternalAbort = null;
                }
                if (isAbortLikeError(fetchErr)) {
                    if (externalSignal?.aborted && !timedOut) {
                        const abortErr: any = new Error('درخواست همگام‌سازی لغو شد.');
                        abortErr.name = 'AbortError';
                        abortErr.status = 0;
                        abortErr.isCallerAborted = true;
                        throw abortErr;
                    }
                    const timeoutErr: any = new Error('زمان انتظار پاسخ از سرور به پایان رسید.');
                    timeoutErr.status = 0;
                    timeoutErr.isTimeout = true;
                    throw timeoutErr;
                }
                if (safeEndpoint === '/login' && method === 'POST') {
                    throw fetchErr;
                }
                if (!isPublicReq) {
                    const serverOnline = await probeServerReachable(baseUrl);
                    if (serverOnline && getRefreshToken()) {
                        const outcome = await refreshAccessTokenLocked();
                        if (outcome.status === 'refreshed') {
                            requestHeaders['Authorization'] = `Bearer ${outcome.token}`;
                            const retrySig = await buildRequestSignatureHeaders(method, finalUrl, outcome.token);
                            Object.assign(requestHeaders, retrySig);
                            const rawNetRetry = await fetchWithTimeout(directFetch, finalUrl, {
                                method,
                                headers: requestHeaders,
                                body: serializedBody
                            }, effectiveTimeoutMs);
                            response = await unwrapSafeErrorResponse(rawNetRetry);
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
                        throw fetchErr;
                    }
                } else {
                    throw fetchErr;
                }
            }
            let bodyDeadlineMs = effectiveTimeoutMs;
            const requestStartedAt = Date.now();
            const getRemainingBodyTimeoutMs = (floorMs: number = 5000): number => {
                const elapsed = Date.now() - requestStartedAt;
                return Math.max(floorMs, bodyDeadlineMs - elapsed);
            };

            // Keep timeoutId alive across BOTH headers AND body download so chunked streams on Android/CDN cannot hang forever.
            const contentType = response.headers.get("content-type");
            const isJson = contentType && contentType.includes("application/json");

            // Handle 401 Unauthorized via self-healing signature retry or single shared Mutexed Token Refresh
            if (response.status === 401 && !endpoint.includes('/login') && !endpoint.includes('/auth/refresh')) {
                clearTimeout(timeoutId);
                const errCode = await readWithHardTimeout(() => readResponseErrorCode(response), 4000).catch(() => '');
                if (SIGNATURE_ERROR_CODES.has(errCode)) {
                    setRequestSigningKey(null);
                    syncClockFromResponse(response);
                    const freshKey = await ensureSigningKeyInBackgroundSync(baseUrl, token);
                    delete requestHeaders['X-Delkam-Sig'];
                    delete requestHeaders['X-Delkam-Ts'];
                    delete requestHeaders['X-Delkam-Nonce'];
                    if (freshKey && token) {
                        const retrySig = await buildRequestSignatureHeaders(method, finalUrl, token);
                        Object.assign(requestHeaders, retrySig);
                    }
                    const sigRetryStarted = Date.now();
                    const rawSigRetryRes = await fetchWithTimeout(directFetch, finalUrl, {
                        method,
                        headers: requestHeaders,
                        body: serializedBody,
                        signal: externalSignal
                    }, effectiveTimeoutMs);
                    const sigRetryRes = await unwrapSafeErrorResponse(rawSigRetryRes);
                    if (sigRetryRes.ok) {
                        syncClockFromResponse(sigRetryRes);
                        const retryCt = sigRetryRes.headers.get('content-type');
                        const retryIsJson = retryCt && retryCt.includes('application/json');
                        const retryData = retryIsJson
                            ? await readWithHardTimeout<T>(() => sigRetryRes.json(), Math.max(5000, effectiveTimeoutMs - (Date.now() - sigRetryStarted)), {
                                signal: externalSignal,
                                timeoutMessage: 'زمان انتظار دریافت کامل اطلاعات پس از همگام‌سازی امضا به پایان رسید.'
                            })
                            : ({ success: true } as unknown as T);
                        emitConnectionStatus({ state: 'connected', serverUrl: resolvedServerHost });
                        return retryData;
                    }
                    const sigErr: any = new Error('امضای امنیتی درخواست هماهنگ نشد. لطفاً دوباره تلاش کنید.');
                    sigErr.status = sigRetryRes.status;
                    throw sigErr;
                }

                const outcome = await refreshAccessTokenLocked();
                if (outcome.status === 'refreshed') {
                    requestHeaders['Authorization'] = `Bearer ${outcome.token}`;
                    const retrySig = await buildRequestSignatureHeaders(method, finalUrl, outcome.token);
                    Object.assign(requestHeaders, retrySig);
                    const tokRetryStarted = Date.now();
                    const rawRetryRes = await fetchWithTimeout(directFetch, finalUrl, {
                        method,
                        headers: requestHeaders,
                        body: serializedBody,
                        signal: externalSignal
                    }, effectiveTimeoutMs);
                    const retryResponse = await unwrapSafeErrorResponse(rawRetryRes);
                    if (retryResponse.ok) {
                        const retryCt = retryResponse.headers.get('content-type');
                        const retryIsJson = retryCt && retryCt.includes('application/json');
                        const retryData = retryIsJson
                            ? await readWithHardTimeout<T>(() => retryResponse.json(), Math.max(5000, effectiveTimeoutMs - (Date.now() - tokRetryStarted)), {
                                signal: externalSignal,
                                timeoutMessage: 'زمان انتظار دریافت کامل اطلاعات پس از تمدید نشست به پایان رسید.'
                            })
                            : ({ success: true } as unknown as T);
                        emitConnectionStatus({ state: 'connected', serverUrl: resolvedServerHost });
                        return retryData;
                    }
                    if (retryResponse.status === 401) {
                        const retryCode = await readWithHardTimeout(() => readResponseErrorCode(retryResponse), 4000).catch(() => '');
                        if (!SIGNATURE_ERROR_CODES.has(retryCode)) {
                            notifyAuthExpired();
                        }
                        const authErr: any = new Error(
                            SIGNATURE_ERROR_CODES.has(retryCode)
                                ? 'امضای امنیتی درخواست هماهنگ نشد. لطفاً دوباره تلاش کنید.'
                                : 'نشست امنیتی شما منقضی شده است. لطفاً مجدداً وارد حساب کاربری خود شوید.'
                        );
                        authErr.status = 401;
                        authErr.isAuthExpired = !SIGNATURE_ERROR_CODES.has(retryCode);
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

            // Sync server and client clocks using X-Server-Time or standard 'date' header
            syncClockFromResponse(response);

            if (response.ok) {
                let data: T;
                if (isJson) {
                    try {
                        data = await readWithHardTimeout<T>(
                            () => response.json(),
                            getRemainingBodyTimeoutMs(isLargeErpStateRoute ? 8000 : 5000),
                            {
                                signal: externalSignal,
                                onTimeout: () => {
                                    timedOut = true;
                                    try { controller.abort(); } catch {}
                                },
                                timeoutMessage: 'زمان انتظار دریافت کامل اطلاعات از سرور به پایان رسید.'
                            }
                        );
                    } catch (jsonErr: any) {
                        if (jsonErr?.isTimeout || jsonErr?.isCallerAborted || isAbortLikeError(jsonErr)) {
                            if (externalSignal?.aborted && !timedOut) {
                                const abortErr: any = new Error('درخواست همگام‌سازی لغو شد.');
                                abortErr.name = 'AbortError';
                                abortErr.status = 0;
                                abortErr.isCallerAborted = true;
                                throw abortErr;
                            }
                            throw createTimeoutError('زمان انتظار دریافت کامل اطلاعات از سرور به پایان رسید.');
                        }
                        const parseErr: any = new Error("پاسخ سرور در قالب معتبر JSON نبود. احتمالاً مشکلی در پروکسی یا آدرس سرور وجود دارد.");
                        parseErr.status = response.status || 502;
                        throw parseErr;
                    }
                } else {
                    // Reject unexpected HTML fallback pages served with HTTP 200 on GET JSON endpoints
                    const rawText = await readWithHardTimeout<string>(
                        () => response.text(),
                        getRemainingBodyTimeoutMs(4000),
                        {
                            signal: externalSignal,
                            onTimeout: () => {
                                timedOut = true;
                                try { controller.abort(); } catch {}
                            }
                        }
                    ).catch(() => '');
                    if (rawText.trim().startsWith('<!') || rawText.trim().startsWith('<html')) {
                        const htmlErr: any = new Error('سرور به جای اطلاعات دیتابیس صفحه وب (HTML) برگرداند. آدرس سرور را بررسی کنید.');
                        htmlErr.status = 502;
                        throw htmlErr;
                    }
                    data = { success: true } as unknown as T;
                }

                clearTimeout(timeoutId);
                if (externalSignal && onExternalAbort) {
                    externalSignal.removeEventListener('abort', onExternalAbort);
                    onExternalAbort = null;
                }

                // Automatically store per-session request signing key returned by /login or /auth/refresh
                if ((endpoint.includes('/login') || endpoint.includes('/auth/refresh')) && data && typeof data === 'object' && (data as any).requestSigningKey) {
                    setRequestSigningKey(String((data as any).requestSigningKey));
                }

                emitConnectionStatus({ state: 'connected', serverUrl: resolvedServerHost });

                const elapsedMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - apiCallStartedAt;
                if (!isPerfRoute) {
                    let approxBytes = 0;
                    try { approxBytes = data ? JSON.stringify(data).length : 0; } catch {}
                    perfTelemetry.recordApiSample({ endpoint, method: upperMethod, durationMs: elapsedMs, status: response.status || 200, source: 'network', bytes: approxBytes });
                    recordClientApiTiming(endpoint, elapsedMs, response.status || 200);
                    if (cacheCfg && data !== undefined && data !== null) {
                        invisibleCache.set(cacheKey, data, { staleMs: cacheCfg.staleMs, ttlMs: cacheCfg.ttlMs, tags: cacheCfg.tags, persistL2: cacheCfg.persistL2 });
                    } else if (upperMethod !== 'GET') {
                        deriveTagsFromEndpoint(endpoint).forEach((tag) => invisibleCache.invalidateByTag(tag));
                    }
                }

                // Persist non-sensitive UI config (settings only; avoid truncating & masquerading business tables)
                if (method === 'GET' && endpoint === '/settings' && data && typeof data === 'object') {
                    setTimeout(() => {
                        try { localStorage.setItem(LS_KEYS.SETTINGS, JSON.stringify(data)); } catch {}
                    }, 80);
                }

                return data;
            } else {
                let serverErrorMsg = `خطای سرور: ${response.status}`;
                let serverErrorCode = '';
                let serverFreeMB: number | null = null;
                if (isJson) {
                    try {
                        const errData = await readWithHardTimeout<any>(() => response.json(), 5000, {
                            onTimeout: () => { try { controller.abort(); } catch {} }
                        });
                        if (errData && (errData.error || errData.message)) {
                            serverErrorMsg = errData.error || errData.message;
                        }
                        if (errData?.code) serverErrorCode = String(errData.code);
                        if (typeof errData?.freeMB === 'number') serverFreeMB = errData.freeMB;
                    } catch {}
                } else {
                    try {
                        const text = await readWithHardTimeout<string>(() => response.text(), 5000, {
                            onTimeout: () => { try { controller.abort(); } catch {} }
                        });
                        const trimmed = text ? text.trim() : '';
                        const isHtmlBody = /^<!|^<html/i.test(trimmed);
                        if (trimmed && trimmed.length < 500 && !isHtmlBody) {
                            serverErrorMsg = trimmed;
                        }
                    } catch {}
                }

                clearTimeout(timeoutId);
                if (externalSignal && onExternalAbort) {
                    externalSignal.removeEventListener('abort', onExternalAbort);
                    onExternalAbort = null;
                }

                // Some CDNs (e.g. WCDN) replace JSON 401 error bodies with HTML pages.
                if (isLoginPostRequest && response.status === 401 && serverErrorMsg === `خطای سرور: 401`) {
                    serverErrorMsg = 'نام کاربری یا کلمه عبور نادرست است';
                }

                if (response.status === 507 || serverErrorCode === 'LOW_DISK_SPACE') {
                    try {
                        window.dispatchEvent(new CustomEvent('dlkam-low-disk-space', {
                            detail: { message: serverErrorMsg, freeMB: serverFreeMB, critical: true }
                        }));
                    } catch {}
                    const diskErr: any = new Error(serverErrorMsg);
                    diskErr.status = 507;
                    diskErr.code = 'LOW_DISK_SPACE';
                    throw diskErr;
                }

                const isTransientGatewayStatus = response.status === 502 || response.status === 503 || response.status === 504;
                const effectiveMaxRetries = (method === 'GET' && isTransientGatewayStatus) ? Math.max(maxRetries, 3) : maxRetries;
                const shouldRetryHttpStatus =
                    ((response.status >= 500 && response.status !== 507) || (response.status === 429 && !isLoginPostRequest)) &&
                    attempt < effectiveMaxRetries;
                if (shouldRetryHttpStatus) {
                    const retryDelayMs = isTransientGatewayStatus
                        ? Math.min(2800, 650 * (attempt + 1) + attempt * 250)
                        : (attempt + 1) * 350;
                    console.warn(`Server error ${response.status}, retrying in ${retryDelayMs}ms...`);
                    await new Promise(r => setTimeout(r, retryDelayMs));
                    continue;
                }

                const httpError: any = new Error(serverErrorMsg);
                httpError.status = response.status;
                throw httpError;
            }

        } catch (error: any) {
            if (timeoutId) {
                clearTimeout(timeoutId);
                timeoutId = null;
            }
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
            if (externalSignal && onExternalAbort) {
                externalSignal.removeEventListener('abort', onExternalAbort);
                onExternalAbort = null;
            }
            if (error?.isCallerAborted) {
                throw error;
            }
            const status = typeof error?.status === 'number' ? error.status : 0;
            const isGetRequest = String(method || 'GET').toUpperCase() === 'GET';
            const canRetryGetTimeout = isGetRequest && Boolean(error?.isTimeout) && attempt === 0 && maxRetries > 0;
            const isNonRetryableClientErr =
                (status >= 400 && status < 500 && (status !== 429 || isLoginPostRequest)) ||
                Boolean(error?.isAuthExpired) ||
                (Boolean(error?.isTimeout) && !canRetryGetTimeout);
            if (!isNonRetryableClientErr && attempt < maxRetries) {
                console.warn(`Network error on ${method} ${endpoint}, retrying in ${(attempt + 1) * 350}ms...`, error);
                await new Promise(r => setTimeout(r, (attempt + 1) * 350));
                continue;
            }
            break;
        }
    }

    console.warn(`API Error for ${endpoint}:`, lastError);

    if (isLoginPostRequest) {
         const loginErrStatus = typeof lastError?.status === 'number' ? lastError.status : 0;
         if (loginErrStatus > 0 || lastError?.isTimeout) {
             throw lastError;
         }
         const netErr: any = new Error('اتصال به سرور برقرار نشد. آدرس سرور یا اینترنت را بررسی کنید.');
         netErr.status = 0;
         netErr.isNetworkError = true;
         throw netErr;
    }

    const finalStatus = typeof lastError?.status === 'number' ? lastError.status : 0;
    const isIsolatedBridgeEndpoint = /\/(?:sayan-|stt\/|ai\/|google-workspace\/|whatsapp\/)/i.test(String(endpoint || ''));
    const shouldFlagDisconnected =
        !lastError?.isAuthExpired &&
        !lastError?.isTimeout &&
        !lastError?.isCallerAborted &&
        !isAbortLikeError(lastError) &&
        !isIsolatedBridgeEndpoint &&
        (finalStatus === 0 || finalStatus === 502 || finalStatus === 503 || finalStatus === 504);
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

    const errorElapsedMs = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - apiCallStartedAt;
    if (!isPerfRoute) {
        perfTelemetry.recordApiSample({ endpoint, method: upperMethod, durationMs: errorElapsedMs, status: finalStatus || 0, source: 'network', bytes: 0 });
    }

    if (allowOfflineCache && upperMethod === 'GET' && finalStatus === 0) {
        try {
            const l2Lookup = await invisibleCache.get<T>(cacheKey);
            if (l2Lookup.value !== undefined && l2Lookup.status !== 'miss') {
                perfTelemetry.recordApiSample({ endpoint, method: upperMethod, durationMs: 2, status: 200, source: 'l2', bytes: 0 });
                return l2Lookup.value;
            }
        } catch {}
        if (endpoint === '/settings') return getLocalData<any>(LS_KEYS.SETTINGS, { currentTrackingNumber: 1000 });
    }

    throw lastError || new Error("خطای برقراری ارتباط با سرور");
};
