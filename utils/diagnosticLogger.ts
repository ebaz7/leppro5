export type DiagnosticLevel = 'error' | 'warn' | 'info' | 'perf';

export interface FrontendDiagnosticEntry {
  ts: string;
  t: number;
  level: DiagnosticLevel;
  category: string;
  message: string;
  route?: string;
  platform: string;
  stack?: string;
  extra?: Record<string, any>;
}

const MAX_LOCAL_ENTRIES = 150;
const SESSION_STORAGE_KEY = 'dlkam_diag_ring_v1';
const REMOTE_DEDUP_WINDOW_MS = 15000;
const SLOW_API_CLIENT_THRESHOLD_MS = 2500;

const localEntries: FrontendDiagnosticEntry[] = [];
const recentRemoteKeys = new Map<string, number>();
let initialized = false;

function detectPlatform(): string {
  try {
    if (typeof window === 'undefined') return 'unknown';
    const w = window as any;
    if (w.electronAPI || navigator.userAgent.includes('Electron')) return 'electron-windows';
    if (w.__TAURI__ || w.__TAURI_INTERNALS__) return 'tauri-windows';
    if (w.Capacitor?.isNativePlatform?.()) return `capacitor-${w.Capacitor.getPlatform?.() || 'android'}`;
    if (/Android/i.test(navigator.userAgent)) return 'mobile-web-android';
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return 'mobile-web-ios';
    return 'desktop-web';
  } catch {
    return 'web';
  }
}

function getCurrentRoute(): string {
  try {
    if (typeof window === 'undefined') return '';
    return `${window.location.pathname}${window.location.hash || ''}`.slice(0, 160);
  } catch {
    return '';
  }
}

function resolveClientLogEndpoint(): string {
  try {
    if (typeof window === 'undefined') return '/api/diagnostics/client-log';
    const base =
      (window as any).__DLKAM_API_BASE__ ||
      localStorage.getItem('app_api_url') ||
      '';
    const trimmed = String(base || '').trim().replace(/\/+$/, '');
    if (trimmed) {
      if (trimmed.endsWith('/api')) return `${trimmed}/diagnostics/client-log`;
      return `${trimmed}/api/diagnostics/client-log`;
    }
  } catch {}
  return '/api/diagnostics/client-log';
}

function persistRingToSession() {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(localEntries.slice(-60)));
  } catch {}
}

function flushEntryToServer(entry: FrontendDiagnosticEntry) {
  try {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const dedupKey = `${entry.category}:${entry.message.slice(0, 80)}`;
    const now = Date.now();
    const lastSent = recentRemoteKeys.get(dedupKey) || 0;
    if (now - lastSent < REMOTE_DEDUP_WINDOW_MS) return;
    recentRemoteKeys.set(dedupKey, now);
    if (recentRemoteKeys.size > 100) {
      for (const [k, ts] of recentRemoteKeys.entries()) {
        if (now - ts > REMOTE_DEDUP_WINDOW_MS * 2) recentRemoteKeys.delete(k);
      }
    }

    const token =
      localStorage.getItem('app_auth_token') ||
      sessionStorage.getItem('app_auth_token') ||
      '';
    if (!token) return; // Protected endpoint — only report authenticated client diagnostics

    const url = resolveClientLogEndpoint();
    const payload = JSON.stringify({
      level: entry.level,
      category: entry.category,
      message: entry.message,
      platform: entry.platform,
      route: entry.route,
      stack: entry.stack,
      extra: entry.extra,
    });

    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export function recordFrontendDiagnostic(
  level: DiagnosticLevel,
  category: string,
  message: string,
  extra?: Record<string, any>,
  opts?: { stack?: string; reportToServer?: boolean }
) {
  const entry: FrontendDiagnosticEntry = {
    ts: new Date().toISOString(),
    t: Date.now(),
    level,
    category: String(category || 'client').slice(0, 60),
    message: String(message || '').slice(0, 500),
    route: getCurrentRoute(),
    platform: detectPlatform(),
    ...(opts?.stack ? { stack: String(opts.stack).slice(0, 1200) } : {}),
    ...(extra ? { extra } : {}),
  };

  localEntries.push(entry);
  if (localEntries.length > MAX_LOCAL_ENTRIES) {
    localEntries.splice(0, localEntries.length - MAX_LOCAL_ENTRIES);
  }
  persistRingToSession();

  const shouldSend =
    opts?.reportToServer ??
    (level === 'error' || category === 'chunk_error' || category === 'react_error_boundary');
  if (shouldSend) {
    flushEntryToServer(entry);
  }

  return entry;
}

export function recordClientApiTiming(endpoint: string, durationMs: number, status?: number) {
  const ms = Math.round(durationMs);
  if (ms >= SLOW_API_CLIENT_THRESHOLD_MS) {
    recordFrontendDiagnostic(
      'perf',
      'slow_api_client',
      `Slow client API call (${ms}ms): ${endpoint}`,
      { endpoint, durationMs: ms, status },
      { reportToServer: ms >= 5000 }
    );
  }
}

export function recordZoneLoadMetric(zone: string, durationMs: number, source: 'ram' | 'idb' | 'network' | 'zone-network') {
  recordFrontendDiagnostic(
    'perf',
    'zone_load',
    `Zone "${zone}" ready in ${Math.round(durationMs)}ms (${source})`,
    { zone, durationMs: Math.round(durationMs), source },
    { reportToServer: false }
  );
}

export function getFrontendDiagnostics(): FrontendDiagnosticEntry[] {
  return [...localEntries];
}

export function initFrontendDiagnostics() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // Hydrate previous crash entries from sessionStorage so reloads after crash still keep context
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed.slice(-50)) {
          if (item && typeof item === 'object') localEntries.push(item);
        }
      }
    }
  } catch {}

  window.addEventListener('error', (event) => {
    const msg = event?.message || String(event?.error?.message || 'Unhandled window error');
    const isChunk = /chunk|dynamically imported module|loading css chunk|failed to fetch/i.test(msg);
    recordFrontendDiagnostic(
      'error',
      isChunk ? 'chunk_error' : 'window_error',
      msg,
      {
        filename: event?.filename,
        lineno: event?.lineno,
        colno: event?.colno,
      },
      { stack: event?.error?.stack, reportToServer: true }
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event?.reason;
    const msg =
      typeof reason === 'string'
        ? reason
        : reason?.message || String(reason || 'Unhandled promise rejection');
    const isChunk = /chunk|dynamically imported module|failed to fetch|mime type/i.test(msg);
    recordFrontendDiagnostic(
      'error',
      isChunk ? 'chunk_error' : 'unhandled_rejection',
      msg,
      undefined,
      { stack: reason?.stack, reportToServer: true }
    );
  });

  window.addEventListener('vite:preloadError', (event: any) => {
    const msg = event?.payload?.message || 'Vite dynamic preload error';
    recordFrontendDiagnostic('error', 'chunk_error', msg, undefined, {
      stack: event?.payload?.stack,
      reportToServer: true,
    });
  });

  // Expose lightweight read-only inspection handle for engineers & support
  (window as any).__dlkamDiagnostics = {
    getLogs: getFrontendDiagnostics,
    getSummary: () => ({
      count: localEntries.length,
      errors: localEntries.filter((e) => e.level === 'error').length,
      perf: localEntries.filter((e) => e.level === 'perf').length,
      platform: detectPlatform(),
      recent: localEntries.slice(-20),
    }),
  };
}
