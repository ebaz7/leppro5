import fs from 'fs';
import path from 'path';

const MAX_RING_ENTRIES = 400;
const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per rotated file
const SLOW_API_THRESHOLD_MS = 800;
const SLOW_DB_THRESHOLD_MS = 400;
const EVENT_LOOP_LAG_THRESHOLD_MS = 350;

const SENSITIVE_KEY_RE = /(pass(word)?|token|secret|authorization|cookie|apikey|api_key|privatekey|credential|sheba|pin)/i;

let logDirPath = null;
let logFilePath = null;
let initialized = false;
let lagWatchdogTimer = null;
let writeQueue = [];
let flushTimer = null;

const ringBuffer = [];
const counters = {
  startedAt: Date.now(),
  totalErrors: 0,
  totalWarnings: 0,
  slowApiCount: 0,
  api5xxCount: 0,
  slowDbCount: 0,
  dbErrorCount: 0,
  clientCrashCount: 0,
  chunkErrorCount: 0,
  eventLoopLagSpikes: 0,
  maxEventLoopLagMs: 0,
};

function truncateStr(val, maxLen = 600) {
  const s = String(val ?? '');
  return s.length > maxLen ? `${s.slice(0, maxLen)}…` : s;
}

function sanitizeMeta(value, depth = 0) {
  if (value == null) return value;
  if (depth > 3) return '[Truncated]';
  if (typeof value === 'string') return truncateStr(value, 600);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) {
    return {
      name: value.name,
      message: truncateStr(value.message, 500),
      code: value.code || undefined,
      stack: truncateStr(value.stack || '', 1200),
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeMeta(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    const keys = Object.keys(value).slice(0, 30);
    for (const k of keys) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeMeta(value[k], depth + 1);
      }
    }
    return out;
  }
  return truncateStr(value, 200);
}

function rotateLogIfNeeded() {
  if (!logFilePath) return;
  try {
    if (!fs.existsSync(logFilePath)) return;
    const stat = fs.statSync(logFilePath);
    if (stat.size < MAX_LOG_FILE_BYTES) return;
    const bak2 = `${logFilePath}.2`;
    const bak1 = `${logFilePath}.1`;
    if (fs.existsSync(bak2)) {
      try { fs.unlinkSync(bak2); } catch (_) {}
    }
    if (fs.existsSync(bak1)) {
      try { fs.renameSync(bak1, bak2); } catch (_) {}
    }
    try { fs.renameSync(logFilePath, bak1); } catch (_) {}
  } catch (_) {
    // Never throw inside logger
  }
}

function flushWriteQueue() {
  flushTimer = null;
  if (!logFilePath || writeQueue.length === 0) return;
  const chunk = writeQueue.join('');
  writeQueue = [];
  try {
    if (logDirPath && !fs.existsSync(logDirPath)) {
      fs.mkdirSync(logDirPath, { recursive: true });
    }
    rotateLogIfNeeded();
    fs.appendFile(logFilePath, chunk, 'utf8', () => {});
  } catch (_) {
    // Silent fallback — logging must never destabilize production
  }
}

function enqueueDiskWrite(entry) {
  if (!logFilePath) return;
  try {
    writeQueue.push(`${JSON.stringify(entry)}\n`);
    if (writeQueue.length >= 25) {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      flushWriteQueue();
    } else if (!flushTimer) {
      flushTimer = setTimeout(flushWriteQueue, 500);
      if (typeof flushTimer.unref === 'function') flushTimer.unref();
    }
  } catch (_) {}
}

export function flushDiagnosticLogsSync() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!logFilePath || writeQueue.length === 0) return;
  const chunk = writeQueue.join('');
  writeQueue = [];
  try {
    if (logDirPath && !fs.existsSync(logDirPath)) {
      fs.mkdirSync(logDirPath, { recursive: true });
    }
    rotateLogIfNeeded();
    fs.appendFileSync(logFilePath, chunk, 'utf8');
  } catch (_) {}
}

export function recordDiagnosticEvent(level = 'info', category = 'system', message = '', meta = null) {
  const normLevel = ['error', 'warn', 'info', 'perf'].includes(level) ? level : 'info';
  if (normLevel === 'error') counters.totalErrors += 1;
  else if (normLevel === 'warn') counters.totalWarnings += 1;

  const entry = {
    ts: new Date().toISOString(),
    t: Date.now(),
    level: normLevel,
    category: truncateStr(category, 60),
    message: truncateStr(message, 600),
    ...(meta ? { meta: sanitizeMeta(meta) } : {}),
  };

  ringBuffer.push(entry);
  if (ringBuffer.length > MAX_RING_ENTRIES) {
    ringBuffer.splice(0, ringBuffer.length - MAX_RING_ENTRIES);
  }

  enqueueDiskWrite(entry);
  return entry;
}

export function recordSlowDbQuery(label, durationMs, meta = null) {
  const ms = Math.round(Number(durationMs || 0));
  if (ms < SLOW_DB_THRESHOLD_MS) return;
  counters.slowDbCount += 1;
  recordDiagnosticEvent('perf', 'db_slow', `Slow DB operation (${ms}ms): ${label}`, {
    durationMs: ms,
    ...(meta || {}),
  });
}

export function recordDbError(context, error, meta = null) {
  counters.dbErrorCount += 1;
  recordDiagnosticEvent('error', 'db_error', `${context}: ${error?.message || error}`, {
    code: error?.code,
    ...(meta || {}),
  });
}

export function recordClientDiagnosticReport(report, reqMeta = {}) {
  if (!report || typeof report !== 'object') return null;
  const category = truncateStr(report.category || 'client_error', 60);
  const level = ['error', 'warn', 'info', 'perf'].includes(report.level) ? report.level : 'error';
  if (category.includes('crash') || category === 'react_error_boundary' || category === 'window_error') {
    counters.clientCrashCount += 1;
  }
  if (category.includes('chunk') || category.includes('preload')) {
    counters.chunkErrorCount += 1;
  }
  return recordDiagnosticEvent(level, `client:${category}`, truncateStr(report.message || 'Client diagnostic event', 500), {
    platform: truncateStr(report.platform || 'web', 40),
    route: truncateStr(report.route || '', 180),
    stack: report.stack ? truncateStr(report.stack, 1200) : undefined,
    extra: report.extra ? sanitizeMeta(report.extra) : undefined,
    user: reqMeta.username || undefined,
    ip: reqMeta.ip || undefined,
  });
}

export function createDiagnosticRequestMiddleware() {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      try {
        const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        const status = Number(res.locals?.dlkamRealStatusCode || res.statusCode || 200);
        const routePath = String(req.originalUrl || req.url || '').split('?')[0];

        if (status >= 500) {
          counters.api5xxCount += 1;
          recordDiagnosticEvent('error', 'api_5xx', `${req.method} ${routePath} -> ${status} (${Math.round(durationMs)}ms)`, {
            method: req.method,
            path: routePath,
            status,
            durationMs: Math.round(durationMs),
            user: req.authUser?.username,
          });
        } else if (durationMs >= SLOW_API_THRESHOLD_MS) {
          counters.slowApiCount += 1;
          recordDiagnosticEvent('perf', 'api_slow', `Slow API ${req.method} ${routePath} (${Math.round(durationMs)}ms)`, {
            method: req.method,
            path: routePath,
            status,
            durationMs: Math.round(durationMs),
            user: req.authUser?.username,
          });
        }
      } catch (_) {}
    });
    next();
  };
}

const heapProbes = new Map();
let lastHeapBlameAt = 0;

export function registerHeapProbe(name, fn) {
  if (!name || typeof fn !== 'function') return;
  heapProbes.set(String(name), fn);
}

function collectHeapBlameMeta(mem) {
  const probes = {};
  for (const [k, fn] of heapProbes.entries()) {
    try {
      probes[k] = fn();
    } catch (e) {
      probes[k] = { err: String(e?.message || e) };
    }
  }
  return {
    rssMb: Math.round(mem.rss / 1048576),
    heapUsedMb: Math.round(mem.heapUsed / 1048576),
    heapTotalMb: Math.round(mem.heapTotal / 1048576),
    externalMb: Math.round((mem.external || 0) / 1048576),
    arrayBuffersMb: Math.round((mem.arrayBuffers || 0) / 1048576),
    activeHeavySync: globalThis._sayanHeavySyncActive || null,
    probes,
  };
}

export function initDiagnosticLogger({ dataDir } = {}) {
  if (initialized) return;
  initialized = true;
  if (dataDir) {
    logDirPath = path.join(dataDir, 'logs');
    logFilePath = path.join(logDirPath, 'system-diagnostics.log');
  }

  recordDiagnosticEvent('info', 'lifecycle', 'Diagnostic logger initialized', {
    pid: process.pid,
    nodeVersion: process.version,
    platform: process.platform,
    logFile: logFilePath ? path.basename(logFilePath) : 'memory-only',
  });

  // Lightweight Event-Loop Lag Watchdog: detects synchronous CPU/JSON/DB freezes >350ms
  let expectedTs = Date.now() + 2000;
  lagWatchdogTimer = setInterval(() => {
    const now = Date.now();
    const lagMs = Math.max(0, now - expectedTs);
    expectedTs = now + 2000;
    if (lagMs > counters.maxEventLoopLagMs) {
      counters.maxEventLoopLagMs = lagMs;
    }
    const mem = process.memoryUsage();
    const heapUsedMb = Math.round(mem.heapUsed / 1048576);
    if (lagMs >= EVENT_LOOP_LAG_THRESHOLD_MS) {
      counters.eventLoopLagSpikes += 1;
      recordDiagnosticEvent('warn', 'event_loop_lag', `Server event-loop stalled for ${lagMs}ms`, {
        lagMs,
        rssMb: Math.round(mem.rss / 1048576),
        heapUsedMb,
        heapTotalMb: Math.round(mem.heapTotal / 1048576),
        externalMb: Math.round((mem.external || 0) / 1048576),
        activeHeavySync: globalThis._sayanHeavySyncActive || null,
      });
    }
    if (heapUsedMb >= 750 && now - lastHeapBlameAt >= 15000) {
      lastHeapBlameAt = now;
      recordDiagnosticEvent('warn', 'memory_blame', `High heap usage: ${heapUsedMb}MB`, collectHeapBlameMeta(mem));
    }
  }, 2000);
  if (typeof lagWatchdogTimer.unref === 'function') {
    lagWatchdogTimer.unref();
  }
}

export function getDiagnosticLogFilePath() {
  return logFilePath;
}

export function getDiagnosticSnapshot({ limit = 120, level = '', category = '' } = {}) {
  const maxItems = Math.max(10, Math.min(400, Number(limit) || 120));
  const normLevel = String(level || '').trim().toLowerCase();
  const normCategory = String(category || '').trim().toLowerCase();

  let items = ringBuffer;
  if (normLevel) {
    items = items.filter((e) => e.level === normLevel);
  }
  if (normCategory) {
    items = items.filter((e) => String(e.category || '').toLowerCase().includes(normCategory));
  }

  const mem = process.memoryUsage();
  return {
    ok: true,
    serverTime: Date.now(),
    uptimeSec: Math.round(process.uptime()),
    memory: {
      rssMb: Math.round(mem.rss / 1048576),
      heapUsedMb: Math.round(mem.heapUsed / 1048576),
      heapTotalMb: Math.round(mem.heapTotal / 1048576),
      externalMb: Math.round(mem.external / 1048576),
    },
    counters: { ...counters },
    logFile: logFilePath,
    entries: items.slice(-maxItems).reverse(),
  };
}
