import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns';

try { dns.setDefaultResultOrder('ipv4first'); } catch (_) {}

const DATA_ROOT_DIR = process.env.DELKAM_DATA_DIR
  ? path.resolve(process.env.DELKAM_DATA_DIR)
  : process.cwd();

const PUBLIC_PORT = Number(process.env.PROXY_PORT || process.env.PUBLIC_PORT || process.env.PORT || 80);
const CONTROL_PORT = Number(process.env.BG_CONTROL_PORT || 3099);
const STATE_FILE = path.join(DATA_ROOT_DIR, 'bg-state.json');
const TOKEN_FILE = path.join(DATA_ROOT_DIR, '.bg-control-token');

const DEFAULT_SLOTS = {
  blue: { host: '127.0.0.1', port: Number(process.env.BG_BLUE_PORT || 3001) },
  green: { host: '127.0.0.1', port: Number(process.env.BG_GREEN_PORT || 3002) }
};

function ensureControlToken() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      const existing = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
      if (existing.length >= 24) return existing;
    }
    const token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(TOKEN_FILE, token, { encoding: 'utf8', mode: 0o600 });
    return token;
  } catch (err) {
    console.warn('[BG-Proxy] Could not persist control token:', err?.message || err);
    return crypto.randomBytes(32).toString('hex');
  }
}

const CONTROL_TOKEN = ensureControlToken();

function safeAtomicWriteJson(filePath, obj) {
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function normalizeState(raw) {
  const bluePort = Number(raw?.slots?.blue?.port || DEFAULT_SLOTS.blue.port);
  const greenPort = Number(raw?.slots?.green?.port || DEFAULT_SLOTS.green.port);
  const activeSlot = raw?.activeSlot === 'green' ? 'green' : 'blue';
  const previousSlot = raw?.previousSlot === 'green' || raw?.previousSlot === 'blue'
    ? raw.previousSlot
    : (activeSlot === 'blue' ? 'green' : 'blue');
  return {
    activeSlot,
    previousSlot,
    slots: {
      blue: {
        host: '127.0.0.1',
        port: bluePort,
        version: String(raw?.slots?.blue?.version || ''),
        updatedAt: raw?.slots?.blue?.updatedAt || null
      },
      green: {
        host: '127.0.0.1',
        port: greenPort,
        version: String(raw?.slots?.green?.version || ''),
        updatedAt: raw?.slots?.green?.updatedAt || null
      }
    },
    lastSwitchAt: raw?.lastSwitchAt || null,
    lastSwitchReason: String(raw?.lastSwitchReason || 'init'),
    history: Array.isArray(raw?.history) ? raw.history.slice(-20) : []
  };
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      return normalizeState(parsed);
    }
  } catch (err) {
    console.warn('[BG-Proxy] Failed reading bg-state.json:', err?.message || err);
  }
  const initial = normalizeState({ activeSlot: 'blue', previousSlot: 'green' });
  try { safeAtomicWriteJson(STATE_FILE, initial); } catch (_) {}
  return initial;
}

let state = loadState();
let lastStateMtimeMs = (() => {
  try { return fs.statSync(STATE_FILE).mtimeMs; } catch (_) { return 0; }
})();

const inFlightBySlot = { blue: 0, green: 0 };
const activeNonSseBySlot = { blue: 0, green: 0 };
const upstreamAgentBySlot = {
  blue: new http.Agent({ keepAlive: true, keepAliveMsecs: 60000, maxSockets: 256, maxFreeSockets: 64 }),
  green: new http.Agent({ keepAlive: true, keepAliveMsecs: 60000, maxSockets: 256, maxFreeSockets: 64 })
};

let quiesceActive = false;
let quiesceSafetyTimer = null;
const quiesceQueue = [];
let drainWaiters = [];

function notifyDrainWaiters() {
  if (drainWaiters.length === 0) return;
  const activeCount = activeNonSseBySlot[state.activeSlot] || 0;
  if (activeCount === 0) {
    const waiters = drainWaiters;
    drainWaiters = [];
    for (const w of waiters) {
      try { w(true); } catch (_) {}
    }
  }
}

function waitForNonSseDrain(slotName, maxDrainMs = 8000) {
  if ((activeNonSseBySlot[slotName] || 0) === 0) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (drained) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      resolve(drained);
    };
    const t = setTimeout(() => {
      drainWaiters = drainWaiters.filter((fn) => fn !== finish);
      finish((activeNonSseBySlot[slotName] || 0) === 0);
    }, Math.max(500, Math.min(Number(maxDrainMs) || 8000, 15000)));
    t.unref?.();
    drainWaiters.push(finish);
  });
}

function releaseQuiesce() {
  if (quiesceSafetyTimer) {
    clearTimeout(quiesceSafetyTimer);
    quiesceSafetyTimer = null;
  }
  quiesceActive = false;
  const pending = quiesceQueue.splice(0, quiesceQueue.length);
  for (const item of pending) {
    if (item.res.writableEnded || item.res.destroyed || item.req.destroyed) continue;
    dispatchProxyRequest(item.req, item.res);
  }
  return pending.length;
}

function reloadStateIfChangedOnDisk() {
  try {
    if (!fs.existsSync(STATE_FILE)) return;
    const st = fs.statSync(STATE_FILE);
    if (st.mtimeMs > lastStateMtimeMs) {
      const next = normalizeState(JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')));
      const prev = state.activeSlot;
      state = next;
      lastStateMtimeMs = st.mtimeMs;
      if (prev !== next.activeSlot) {
        console.log(`[BG-Proxy] Hot-reloaded active slot: ${prev.toUpperCase()} -> ${next.activeSlot.toUpperCase()} (port ${next.slots[next.activeSlot].port})`);
      }
    }
  } catch (_) {}
}

setInterval(reloadStateIfChangedOnDisk, 1000).unref?.();

function checkSlotHealth(slotName, timeoutMs = 4000) {
  const target = state.slots[slotName];
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: target.host,
        port: target.port,
        path: '/api/health',
        timeout: timeoutMs,
        headers: { Host: `127.0.0.1:${target.port}` }
      },
      (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          try {
            const json = JSON.parse(body || '{}');
            resolve({ ok: res.statusCode === 200 && Boolean(json.ok), statusCode: res.statusCode, data: json });
          } catch (_) {
            resolve({ ok: false, statusCode: res.statusCode, error: 'Invalid JSON health response' });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Health check timeout' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: err?.message || String(err) });
    });
  });
}

function sendBilingual503(res, slotName) {
  if (res.headersSent) {
    try { res.end(); } catch (_) {}
    return;
  }
  const body = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>در حال اتصال...</title></head><body style="font-family:Tahoma,sans-serif;text-align:center;padding:60px;background:#f8fafc;color:#0f172a"><h2>سیستم در حال انتقال یا راه‌اندازی کوتاه است</h2><p>لطفاً چند ثانیه صبر کنید، صفحه به‌صورت خودکار باز می‌شود.</p><p style="color:#64748b;font-size:12px" dir="ltr">Slot ${slotName.toUpperCase()} temporarily unavailable (HTTP 503)</p></body></html>`;
  res.writeHead(503, {
    'Content-Type': 'text/html; charset=utf-8',
    'Retry-After': '3',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function buildForwardedHeaders(req, clientIp) {
  const headers = { ...req.headers };
  const prevXff = headers['x-forwarded-for'] ? `${headers['x-forwarded-for']}, ` : '';
  headers['x-forwarded-for'] = `${prevXff}${clientIp}`;
  if (!headers['x-real-ip']) headers['x-real-ip'] = clientIp;
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = 'http';
  if (req.headers.host && !headers['x-forwarded-host']) {
    headers['x-forwarded-host'] = req.headers.host;
  }
  return headers;
}

function dispatchProxyRequest(req, res) {
  const slotName = state.activeSlot;
  const target = state.slots[slotName];
  const clientIp = String(req.socket?.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');
  const isSse = req.url?.includes('/events') || req.url?.includes('/stream') || String(req.headers.accept || '').includes('text/event-stream');

  inFlightBySlot[slotName] += 1;
  if (!isSse) activeNonSseBySlot[slotName] += 1;
  let decremented = false;
  const releaseSlot = () => {
    if (!decremented) {
      decremented = true;
      inFlightBySlot[slotName] = Math.max(0, inFlightBySlot[slotName] - 1);
      if (!isSse) {
        activeNonSseBySlot[slotName] = Math.max(0, activeNonSseBySlot[slotName] - 1);
        notifyDrainWaiters();
      }
    }
  };

  const proxyReq = http.request(
    {
      hostname: target.host,
      port: target.port,
      path: req.url,
      method: req.method,
      headers: buildForwardedHeaders(req, clientIp),
      agent: isSse ? false : upstreamAgentBySlot[slotName],
      timeout: 0
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      if (isSse) {
        try { res.flushHeaders(); } catch (_) {}
      }
      proxyRes.pipe(res);
      proxyRes.on('end', releaseSlot);
      proxyRes.on('error', releaseSlot);
    }
  );

  proxyReq.on('socket', (sock) => {
    try { sock.setNoDelay(true); sock.setKeepAlive(true, 30000); } catch (_) {}
  });

  proxyReq.on('error', (err) => {
    releaseSlot();
    const isApi = String(req.url || '').startsWith('/api/');
    if (isApi && !res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '2', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'Upstream temporarily unavailable', slot: slotName, detail: err?.code || err?.message }));
    } else {
      sendBilingual503(res, slotName);
    }
  });

  res.on('close', () => {
    if (!res.writableEnded) {
      try { proxyReq.destroy(); } catch (_) {}
    }
    releaseSlot();
  });

  req.pipe(proxyReq);
}

// Main Public Streaming Reverse Proxy (ParsPack CDN -> Port 80 -> Active Blue/Green Slot)
const publicServer = http.createServer((req, res) => {
  if (req.url === '/__proxy_health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      ok: true,
      proxy: true,
      activeSlot: state.activeSlot,
      previousSlot: state.previousSlot,
      activePort: state.slots[state.activeSlot].port,
      quiesced: quiesceActive,
      queuedRequests: quiesceQueue.length,
      inFlightBySlot,
      activeNonSseBySlot
    }));
    return;
  }

  // Briefly hold new incoming requests during atomic switch/flush/reload window so zero writes overlap
  if (quiesceActive) {
    quiesceQueue.push({ req, res });
    return;
  }

  dispatchProxyRequest(req, res);
});

// Zero-buffering WebSocket / Upgrade proxy (ONLYOFFICE coauthoring, docservice, etc.)
publicServer.on('upgrade', (req, clientSocket, head) => {
  const slotName = state.activeSlot;
  const target = state.slots[slotName];
  const clientIp = String(clientSocket.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');

  const proxyReq = http.request({
    hostname: target.host,
    port: target.port,
    path: req.url,
    method: req.method,
    headers: buildForwardedHeaders(req, clientIp),
    timeout: 0
  });

  proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
    const rawHeaders = Object.entries(proxyRes.headers)
      .map(([k, v]) => Array.isArray(v) ? v.map((vv) => `${k}: ${vv}`).join('\r\n') : `${k}: ${v}`)
      .join('\r\n');
    clientSocket.write(`HTTP/1.1 101 Switching Protocols\r\n${rawHeaders}\r\n\r\n`);
    if (proxyHead && proxyHead.length) clientSocket.write(proxyHead);
    if (head && head.length) proxySocket.write(head);
    proxySocket.pipe(clientSocket);
    clientSocket.pipe(proxySocket);
    proxySocket.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => proxySocket.destroy());
  });

  proxyReq.on('error', () => {
    try { clientSocket.destroy(); } catch (_) {}
  });

  proxyReq.end();
});

publicServer.requestTimeout = 0;
publicServer.keepAliveTimeout = 65000;
publicServer.headersTimeout = 66000;

// Localhost-Only Control Plane (Switch / Rollback / Status)
function verifyToken(headerVal) {
  try {
    const actual = String(headerVal || '').trim();
    if (!actual || actual.length !== CONTROL_TOKEN.length) return false;
    return crypto.timingSafeEqual(Buffer.from(CONTROL_TOKEN, 'utf8'), Buffer.from(actual, 'utf8'));
  } catch (_) {
    return false;
  }
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

async function performSwitch(targetSlot, reason = 'manual', skipHealthCheck = false) {
  if (targetSlot !== 'blue' && targetSlot !== 'green') {
    return { ok: false, statusCode: 400, error: 'targetSlot must be "blue" or "green"' };
  }
  if (!skipHealthCheck) {
    const hc = await checkSlotHealth(targetSlot, 5000);
    if (!hc.ok) {
      return { ok: false, statusCode: 503, error: `Target slot "${targetSlot}" failed health check`, health: hc };
    }
    if (hc.data?.version) {
      state.slots[targetSlot].version = String(hc.data.version);
    }
  }

  const prevSlot = state.activeSlot;
  if (prevSlot === targetSlot) {
    return { ok: true, statusCode: 200, alreadyActive: true, state };
  }

  const nowIso = new Date().toISOString();
  const nextState = normalizeState({
    ...state,
    activeSlot: targetSlot,
    previousSlot: prevSlot,
    lastSwitchAt: nowIso,
    lastSwitchReason: reason,
    history: [
      ...state.history,
      { at: nowIso, from: prevSlot, to: targetSlot, reason }
    ].slice(-20)
  });

  safeAtomicWriteJson(STATE_FILE, nextState);
  try { lastStateMtimeMs = fs.statSync(STATE_FILE).mtimeMs; } catch (_) {}
  state = nextState;

  console.log(`[BG-Proxy] SWITCH COMPLETE (${reason}): ${prevSlot.toUpperCase()} -> ${targetSlot.toUpperCase()} (port ${state.slots[targetSlot].port}) | in-flight draining on ${prevSlot}: ${inFlightBySlot[prevSlot]}`);
  return { ok: true, statusCode: 200, from: prevSlot, to: targetSlot, inFlightDraining: inFlightBySlot[prevSlot], state };
}

const controlServer = http.createServer(async (req, res) => {
  const sendJson = (code, payload) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
  };

  if (req.url === '/status' && req.method === 'GET') {
    const [blueHealth, greenHealth] = await Promise.all([
      checkSlotHealth('blue', 2500),
      checkSlotHealth('green', 2500)
    ]);
    return sendJson(200, {
      ok: true,
      proxyPort: PUBLIC_PORT,
      activeSlot: state.activeSlot,
      previousSlot: state.previousSlot,
      slots: {
        blue: { ...state.slots.blue, healthy: blueHealth.ok, liveInfo: blueHealth.data || null, healthError: blueHealth.error || null },
        green: { ...state.slots.green, healthy: greenHealth.ok, liveInfo: greenHealth.data || null, healthError: greenHealth.error || null }
      },
      inFlightBySlot,
      activeNonSseBySlot,
      quiesced: quiesceActive,
      queuedRequests: quiesceQueue.length,
      uptimeSec: Math.round(process.uptime()),
      lastSwitchAt: state.lastSwitchAt,
      lastSwitchReason: state.lastSwitchReason,
      history: state.history
    });
  }

  if (!verifyToken(req.headers['x-bg-control-token'])) {
    return sendJson(401, { ok: false, error: 'Unauthorized' });
  }

  if (req.url === '/quiesce' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const maxDrainMs = Math.max(500, Math.min(Number(body.maxDrainMs) || 8000, 15000));
    const startedAt = Date.now();
    quiesceActive = true;
    if (quiesceSafetyTimer) clearTimeout(quiesceSafetyTimer);
    quiesceSafetyTimer = setTimeout(() => {
      console.warn('[BG-Proxy] Quiesce safety auto-release triggered after 15s');
      releaseQuiesce();
    }, 15000);
    quiesceSafetyTimer.unref?.();

    const activeSlot = state.activeSlot;
    const drained = await waitForNonSseDrain(activeSlot, maxDrainMs);
    return sendJson(200, {
      ok: true,
      activeSlot,
      drained,
      remainingNonSse: activeNonSseBySlot[activeSlot] || 0,
      queuedRequests: quiesceQueue.length,
      waitedMs: Date.now() - startedAt
    });
  }

  if (req.url === '/release' && req.method === 'POST') {
    const released = releaseQuiesce();
    return sendJson(200, { ok: true, activeSlot: state.activeSlot, releasedRequests: released });
  }

  if (req.url === '/switch' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = await performSwitch(body.targetSlot, body.reason || 'deploy', Boolean(body.skipHealthCheck));
    const released = releaseQuiesce();
    return sendJson(result.statusCode, { ...result, releasedRequests: released });
  }

  if (req.url === '/rollback' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const target = state.previousSlot || (state.activeSlot === 'blue' ? 'green' : 'blue');
    const result = await performSwitch(target, body.reason || 'rollback', Boolean(body.skipHealthCheck));
    const released = releaseQuiesce();
    return sendJson(result.statusCode, { ...result, releasedRequests: released });
  }

  return sendJson(404, { ok: false, error: 'Not found' });
});

publicServer.on('error', (err) => {
  console.error(`[BG-Proxy] Public server error on port ${PUBLIC_PORT}:`, err?.message || err);
  process.exit(1);
});

controlServer.on('error', (err) => {
  console.error(`[BG-Proxy] Control server error on 127.0.0.1:${CONTROL_PORT}:`, err?.message || err);
  process.exit(1);
});

publicServer.listen(PUBLIC_PORT, '0.0.0.0', () => {
  console.log(`[BG-Proxy] Public router listening on http://0.0.0.0:${PUBLIC_PORT} -> active slot: ${state.activeSlot.toUpperCase()} (127.0.0.1:${state.slots[state.activeSlot].port})`);
});

controlServer.listen(CONTROL_PORT, '127.0.0.1', () => {
  console.log(`[BG-Proxy] Local control plane listening on http://127.0.0.1:${CONTROL_PORT}`);
});

const shutdown = () => {
  try { publicServer.close(() => {}); } catch (_) {}
  try { controlServer.close(() => {}); } catch (_) {}
  setTimeout(() => process.exit(0), 2000).unref?.();
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
