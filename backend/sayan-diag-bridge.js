import crypto from 'node:crypto';
import { executeSayanQuery } from './sayan-order-automation.js';
import * as sayanProductionWrite from './sayan-production-write-service.js';

/**
 * Private Sayan Diagnostic & Document-Sync Bridge
 * ----------------------------------------------
 * Disabled by default. Can be activated in either of two zero-Git ways:
 * 1. One-click from Settings (Admin only): generates a random temporary key,
 *    stores ONLY its SHA-256 hash in `db.sayanDiagBridgeConfig` (gitignored),
 *    shows the plaintext key ONCE, auto-expires (1–72h), and revokes in 1 click.
 * 2. Server `.env`: `SAYAN_DIAG_API_KEY` (>= 24 chars) + optional
 *    `SAYAN_DIAG_ALLOW_WRITE=true` / `SAYAN_DIAG_EXPIRES_AT` / `SAYAN_DIAG_ALLOWED_IPS`.
 *
 * Security guarantees:
 * - Zero hardcoded keys, tokens, or secrets in source code / Git.
 * - Constant-time SHA-256 token verification (`crypto.timingSafeEqual`).
 * - Read-only SQL enforcement on `/query`; mandatory WHERE & no DDL/EXEC/xp_/sp_ on `/sql-write`.
 * - Admin-only `/api/admin/sayan-diag/*` management endpoints behind `requireApiAuth`.
 */

const MIN_KEY_LENGTH = 24;
const MAX_READ_SQL_LENGTH = 4000;
const MAX_WRITE_SQL_LENGTH = 16000;
const DEFAULT_MAX_ROWS = 100;
const ABSOLUTE_MAX_ROWS = 200;
const MAX_RESPONSE_BYTES = 512 * 1024;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const DEFAULT_TTL_HOURS = 24;
const MAX_TTL_HOURS = 72;

const rateBuckets = new Map();

const FORBIDDEN_READ_KEYWORD_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|MERGE|EXEC|EXECUTE|GRANT|REVOKE|DENY|INTO|BACKUP|RESTORE|SHUTDOWN|OPENROWSET|OPENDATASOURCE|OPENQUERY|OPENXML|BULK|WAITFOR|DBCC|USE|SET|DECLARE|BEGIN|COMMIT|ROLLBACK|SAVE|PRINT|RAISERROR|THROW|KILL|RECONFIGURE|WRITETEXT|UPDATETEXT|READTEXT|CHAR|NCHAR)\b/i;

const FORBIDDEN_WRITE_KEYWORD_RE =
  /\b(DROP|ALTER|TRUNCATE|CREATE|EXEC|EXECUTE|GRANT|REVOKE|DENY|BACKUP|RESTORE|SHUTDOWN|OPENROWSET|OPENDATASOURCE|OPENQUERY|OPENXML|BULK|WAITFOR|DBCC|USE|KILL|RECONFIGURE|WRITETEXT|UPDATETEXT|READTEXT)\b/i;

const FORBIDDEN_PROC_PREFIX_RE = /\b(xp_|sp_)[a-z0-9_]*\b/i;

const HEX_64_RE = /^[a-f0-9]{64}$/i;

const normalizeClientIp = (req) => {
  const raw = String(req.ip || req.socket?.remoteAddress || '').trim();
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
};

const sha256Buffer = (value) => {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
};

const sha256Hex = (value) => {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
};

const timingSafeMatchHash = (expectedHex, providedToken) => {
  if (!HEX_64_RE.test(String(expectedHex || '')) || !providedToken) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = sha256Buffer(providedToken);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const extractProvidedToken = (req) => {
  const authHeader = String(req.headers?.authorization || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  const altHeader = String(req.headers?.['x-sayan-diag-api-key'] || '').trim();
  if (altHeader) return altHeader;
  return '';
};

const isRateLimited = (ip) => {
  const now = Date.now();
  const entry = rateBuckets.get(ip);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    if (rateBuckets.size > 500) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now >= v.resetAt) rateBuckets.delete(k);
      }
    }
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX_REQUESTS;
};

const parseAllowedIps = () => {
  const raw = String(process.env.SAYAN_DIAG_ALLOWED_IPS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.startsWith('::ffff:') ? s.slice(7) : s));
};

const getConfiguredMaxRows = () => {
  const raw = parseInt(String(process.env.SAYAN_DIAG_MAX_ROWS || ''), 10);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_MAX_ROWS;
  return Math.min(raw, ABSOLUTE_MAX_ROWS);
};

const safePersistDb = (saveDb, db) => {
  if (typeof saveDb !== 'function') return;
  try {
    saveDb(db);
  } catch (saveErr) {
    console.warn('[sayan-diag] Failed to persist Delkam state:', saveErr?.message || saveErr);
  }
};

export const resolveActiveDiagConfig = (db) => {
  const envKey = String(process.env.SAYAN_DIAG_API_KEY || '').trim();
  if (envKey.length >= MIN_KEY_LENGTH) {
    const expiresRaw = String(process.env.SAYAN_DIAG_EXPIRES_AT || '').trim() || null;
    const expiresMs = expiresRaw ? Date.parse(expiresRaw) : NaN;
    const expired = Boolean(expiresRaw && (!Number.isFinite(expiresMs) || Date.now() > expiresMs));
    return {
      source: 'env',
      active: !expired,
      expired,
      keyHash: sha256Hex(envKey),
      keyPreview: `••••${envKey.slice(-4)}`,
      allowWrite: String(process.env.SAYAN_DIAG_ALLOW_WRITE || '').trim().toLowerCase() === 'true',
      expiresAt: expiresRaw,
      createdAt: null,
      createdBy: '.env'
    };
  }

  const saved = db?.sayanDiagBridgeConfig;
  if (saved && saved.active && HEX_64_RE.test(String(saved.keyHash || ''))) {
    const expiresRaw = typeof saved.expiresAt === 'string' && saved.expiresAt.trim() ? saved.expiresAt.trim() : null;
    const expiresMs = expiresRaw ? Date.parse(expiresRaw) : NaN;
    const expired = Boolean(!expiresRaw || !Number.isFinite(expiresMs) || Date.now() > expiresMs);
    return {
      source: 'settings',
      active: !expired,
      expired,
      keyHash: saved.keyHash,
      keyPreview: String(saved.keyPreview || '••••'),
      allowWrite: Boolean(saved.allowWrite),
      expiresAt: expiresRaw,
      createdAt: saved.createdAt || null,
      createdBy: saved.createdBy || 'admin'
    };
  }

  return null;
};

export const buildPublicDiagStatus = (db) => {
  const cfg = resolveActiveDiagConfig(db);
  if (!cfg) {
    return {
      active: false,
      expired: false,
      source: 'none',
      allowWrite: false,
      expiresAt: null,
      createdAt: null,
      createdBy: '',
      keyPreview: ''
    };
  }
  return {
    active: cfg.active,
    expired: cfg.expired,
    source: cfg.source,
    allowWrite: cfg.allowWrite,
    expiresAt: cfg.expiresAt,
    createdAt: cfg.createdAt,
    createdBy: cfg.createdBy,
    keyPreview: cfg.keyPreview
  };
};

/**
 * Strips single-quoted SQL string literals ('...' / N'...' with '' escapes)
 * and rejects unclosed quotes, SQL comments, null bytes, and semicolons.
 */
const scanAndStripSql = (rawSql, maxLength) => {
  if (typeof rawSql !== 'string') {
    return { ok: false, error: 'SQL query must be a string.' };
  }
  const sql = rawSql.trim();
  if (!sql) {
    return { ok: false, error: 'SQL query cannot be empty.' };
  }
  if (sql.length > maxLength) {
    return { ok: false, error: `SQL query exceeds max length (${maxLength} chars).` };
  }

  let stripped = '';
  let inQuote = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inQuote) {
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        inQuote = false;
        stripped += ' ';
      }
      continue;
    }

    if (ch === "'") {
      inQuote = true;
      stripped += ' ';
      continue;
    }
    if (ch === ';') {
      return { ok: false, error: 'Multiple statements (semicolons) are not permitted.' };
    }
    if (ch === '-' && next === '-') {
      return { ok: false, error: 'SQL line comments (--) are not permitted.' };
    }
    if (ch === '/' && next === '*') {
      return { ok: false, error: 'SQL block comments (/*) are not permitted.' };
    }
    if (ch === '*' && next === '/') {
      return { ok: false, error: 'SQL block comments (*/) are not permitted.' };
    }
    if (ch === '\u0000') {
      return { ok: false, error: 'Null bytes are not permitted.' };
    }
    stripped += ch;
  }

  if (inQuote) {
    return { ok: false, error: 'Unclosed string literal in SQL query.' };
  }

  return { ok: true, sql, normalized: stripped.replace(/\s+/g, ' ').trim() };
};

export const validateReadOnlySelectSql = (rawSql) => {
  const scanned = scanAndStripSql(rawSql, MAX_READ_SQL_LENGTH);
  if (!scanned.ok) return scanned;

  if (!/^(SELECT|WITH)\b/i.test(scanned.normalized)) {
    return { ok: false, error: 'Only read-only SELECT or WITH queries are permitted.' };
  }
  const kwMatch = scanned.normalized.match(FORBIDDEN_READ_KEYWORD_RE);
  if (kwMatch) {
    return { ok: false, error: `Forbidden SQL keyword detected: ${kwMatch[1].toUpperCase()}` };
  }
  const procMatch = scanned.normalized.match(FORBIDDEN_PROC_PREFIX_RE);
  if (procMatch) {
    return { ok: false, error: `Stored procedure calls are not permitted: ${procMatch[0]}` };
  }

  return { ok: true, sql: scanned.sql };
};

export const validateControlledWriteSql = (rawSql) => {
  const scanned = scanAndStripSql(rawSql, MAX_WRITE_SQL_LENGTH);
  if (!scanned.ok) return scanned;

  const opMatch = scanned.normalized.match(/^(INSERT|UPDATE|DELETE)\b/i);
  if (!opMatch) {
    return { ok: false, error: 'Only single INSERT, UPDATE, or DELETE statements are permitted on sql-write.' };
  }
  const operation = opMatch[1].toUpperCase();

  const kwMatch = scanned.normalized.match(FORBIDDEN_WRITE_KEYWORD_RE);
  if (kwMatch) {
    return { ok: false, error: `Forbidden destructive/server SQL keyword detected: ${kwMatch[1].toUpperCase()}` };
  }
  const procMatch = scanned.normalized.match(FORBIDDEN_PROC_PREFIX_RE);
  if (procMatch) {
    return { ok: false, error: `Stored procedure calls are not permitted: ${procMatch[0]}` };
  }

  if ((operation === 'UPDATE' || operation === 'DELETE') && !/\bWHERE\b/i.test(scanned.normalized)) {
    return { ok: false, error: `${operation} requires an explicit WHERE clause.` };
  }

  return { ok: true, sql: scanned.sql, operation };
};

export const createSayanDiagAuthMiddleware = (getDb) => (req, res, next) => {
  let db = null;
  try {
    db = typeof getDb === 'function' ? getDb() : null;
  } catch {
    db = null;
  }

  const cfg = resolveActiveDiagConfig(db);
  if (!cfg) {
    return res.status(404).json({ error: 'Not found' });
  }

  const ip = normalizeClientIp(req);
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Rate limit exceeded. Try again in a minute.' });
  }

  if (cfg.expired) {
    return res.status(403).json({ error: 'Diagnostic API key has expired.' });
  }

  const allowedIps = parseAllowedIps();
  if (allowedIps.length > 0 && !allowedIps.includes(ip)) {
    console.warn(`[sayan-diag] Rejected disallowed IP: ${ip}`);
    return res.status(403).json({ error: 'Client IP is not allowlisted.' });
  }

  const providedToken = extractProvidedToken(req);
  if (!timingSafeMatchHash(cfg.keyHash, providedToken)) {
    console.warn(`[sayan-diag] Rejected invalid token from IP: ${ip} (${req.method} ${req.path})`);
    return res.status(401).json({ error: 'Unauthorized' });
  }

  req.sayanDiagConfig = cfg;
  console.info(`[sayan-diag] Authorized ${req.method} ${req.path} (${cfg.source}) from IP: ${ip}`);
  next();
};

export const verifySayanDiagAuth = createSayanDiagAuthMiddleware(() => null);

export const requireSayanDiagWrite = (req, res, next) => {
  const allowFromReq = Boolean(req?.sayanDiagConfig?.allowWrite);
  const allowFromEnv = String(process.env.SAYAN_DIAG_ALLOW_WRITE || '').trim().toLowerCase() === 'true';
  const hasReqCfg = Boolean(req?.sayanDiagConfig);
  const allowed = hasReqCfg ? allowFromReq : allowFromEnv;
  if (!allowed) {
    return res.status(403).json({
      success: false,
      error: 'Write mode is disabled for this key. Enable write permission when generating the key in Settings (or set SAYAN_DIAG_ALLOW_WRITE=true in server .env).'
    });
  }
  next();
};

export const registerSayanDiagRoutes = (app, { getDb, saveDb, isAdminUser }) => {
  const authDiag = createSayanDiagAuthMiddleware(getDb);
  const checkAdmin = (req, res) => {
    if (typeof isAdminUser !== 'function' || !isAdminUser(req.authUser)) {
      res.status(403).json({
        success: false,
        error: 'فقط مدیر سیستم مجاز به مدیریت کلید موقت اتصال سایان است.'
      });
      return false;
    }
    return true;
  };

  // --- Admin-ONLY Settings Management Endpoints (behind requireApiAuth) ---
  app.get('/api/admin/sayan-diag/status', (req, res) => {
    if (!checkAdmin(req, res)) return;
    try {
      const db = getDb();
      res.json({
        success: true,
        status: buildPublicDiagStatus(db)
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e?.message || 'خطا در دریافت وضعیت کلید موقت سایان' });
    }
  });

  app.post('/api/admin/sayan-diag/generate', (req, res) => {
    if (!checkAdmin(req, res)) return;
    try {
      const db = getDb();
      const rawTtl = parseInt(String(req.body?.ttlHours ?? DEFAULT_TTL_HOURS), 10);
      const ttlHours = Number.isFinite(rawTtl)
        ? Math.min(MAX_TTL_HOURS, Math.max(1, rawTtl))
        : DEFAULT_TTL_HOURS;
      const allowWrite = req.body?.allowWrite !== false;

      const rawKey = `dlk_diag_${crypto.randomBytes(24).toString('hex')}`;
      const nowMs = Date.now();
      const expiresAt = new Date(nowMs + ttlHours * 3600 * 1000).toISOString();
      const actor = String(req.authUser?.fullName || req.authUser?.username || 'admin').slice(0, 80);

      // Persist ONLY the SHA-256 hash — never the raw key
      db.sayanDiagBridgeConfig = {
        active: true,
        keyHash: sha256Hex(rawKey),
        keyPreview: `••••${rawKey.slice(-4)}`,
        allowWrite,
        ttlHours,
        createdAt: new Date(nowMs).toISOString(),
        createdBy: actor,
        expiresAt
      };
      safePersistDb(saveDb, db);

      console.info(`[sayan-diag] Admin ${actor} generated temporary key (allowWrite=${allowWrite}, ttlHours=${ttlHours})`);

      res.json({
        success: true,
        key: rawKey,
        status: buildPublicDiagStatus(db),
        message: `کلید موقت با اعتبار ${ttlHours} ساعت ساخته شد. همین الان کپی کنید؛ دیگر دوباره نمایش داده نمی‌شود.`
      });
    } catch (e) {
      console.error('[sayan-diag] Key generation error:', e?.message || e);
      res.status(500).json({ success: false, error: e?.message || 'خطا در ساخت کلید موقت سایان' });
    }
  });

  app.post('/api/admin/sayan-diag/revoke', (req, res) => {
    if (!checkAdmin(req, res)) return;
    try {
      const db = getDb();
      const actor = String(req.authUser?.fullName || req.authUser?.username || 'admin').slice(0, 80);
      db.sayanDiagBridgeConfig = {
        active: false,
        keyHash: '',
        keyPreview: '',
        allowWrite: false,
        expiresAt: null,
        revokedAt: new Date().toISOString(),
        revokedBy: actor
      };
      safePersistDb(saveDb, db);

      console.info(`[sayan-diag] Admin ${actor} revoked temporary diagnostic key.`);
      res.json({
        success: true,
        status: buildPublicDiagStatus(db),
        message: 'کلید موقت اتصال سایان بلافاصله لغو و غیرفعال شد.'
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e?.message || 'خطا در لغو کلید موقت سایان' });
    }
  });

  // --- Remote Diagnostic & Sync Endpoints (guarded by authDiag) ---
  app.get('/api/sayan-diag/ping', authDiag, (req, res) => {
    const cfg = req.sayanDiagConfig;
    res.json({
      success: true,
      active: true,
      source: cfg?.source || 'unknown',
      readEnabled: true,
      writeEnabled: Boolean(cfg?.allowWrite),
      maxRows: getConfiguredMaxRows(),
      expiresAt: cfg?.expiresAt || null,
      serverTime: new Date().toISOString()
    });
  });

  app.get('/api/sayan-diag/schema', authDiag, async (req, res) => {
    try {
      const db = getDb();
      const report = await sayanProductionWrite.discoverSayanProductionWriteSchema(db);
      res.json({
        success: true,
        ...report
      });
    } catch (e) {
      console.error('[sayan-diag] Schema discovery error:', e?.message || e);
      res.status(500).json({
        success: false,
        error: e?.message || 'Failed to discover Sayan schema'
      });
    }
  });

  app.post('/api/sayan-diag/query', authDiag, async (req, res) => {
    try {
      const validation = validateReadOnlySelectSql(req.body?.sql);
      if (!validation.ok) {
        return res.status(400).json({
          success: false,
          error: validation.error
        });
      }

      const configuredCap = getConfiguredMaxRows();
      const requestedMax = parseInt(String(req.body?.maxRows ?? configuredCap), 10);
      const effectiveMax = Number.isFinite(requestedMax) && requestedMax > 0
        ? Math.min(requestedMax, configuredCap)
        : configuredCap;

      const rawRows = await executeSayanQuery(validation.sql, 20000);
      const allRows = Array.isArray(rawRows) ? rawRows : [];
      let truncated = allRows.length > effectiveMax;
      let rows = allRows.slice(0, effectiveMax);

      let serialized = JSON.stringify(rows);
      while (serialized.length > MAX_RESPONSE_BYTES && rows.length > 1) {
        rows = rows.slice(0, Math.max(1, Math.floor(rows.length / 2)));
        truncated = true;
        serialized = JSON.stringify(rows);
      }

      res.json({
        success: true,
        rowCount: rows.length,
        totalReturnedBeforeCap: allRows.length,
        truncated,
        rows
      });
    } catch (e) {
      console.error('[sayan-diag] Query error:', e?.message || e);
      res.status(500).json({
        success: false,
        error: e?.message || 'Sayan read-only query failed'
      });
    }
  });

  app.post('/api/sayan-diag/sql-write', authDiag, requireSayanDiagWrite, async (req, res) => {
    try {
      const validation = validateControlledWriteSql(req.body?.sql);
      if (!validation.ok) {
        return res.status(400).json({
          success: false,
          error: validation.error
        });
      }

      const ip = normalizeClientIp(req);
      console.info(`[sayan-diag] Controlled SQL ${validation.operation} from IP: ${ip} (len=${validation.sql.length})`);

      const result = await executeSayanQuery(validation.sql, 25000);
      res.json({
        success: true,
        operation: validation.operation,
        result
      });
    } catch (e) {
      console.error('[sayan-diag] Controlled SQL write error:', e?.message || e);
      res.status(500).json({
        success: false,
        error: e?.message || 'Sayan controlled SQL write failed'
      });
    }
  });

  app.get('/api/sayan-diag/production-config', authDiag, (req, res) => {
    try {
      const db = getDb();
      res.json({
        success: true,
        config: sayanProductionWrite.getSayanProductionWriteConfig(db)
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to read production config' });
    }
  });

  app.post('/api/sayan-diag/production-config', authDiag, requireSayanDiagWrite, (req, res) => {
    try {
      const db = getDb();
      const config = sayanProductionWrite.saveSayanProductionWriteConfig(db, req.body || {}, 'sayan-diag-api');
      safePersistDb(saveDb, db);
      res.json({
        success: true,
        config
      });
    } catch (e) {
      res.status(e?.statusCode || 500).json({
        success: false,
        error: e?.message || 'Failed to save production config'
      });
    }
  });

  app.get('/api/sayan-diag/production-logs', authDiag, (req, res) => {
    try {
      const db = getDb();
      const limit = Math.min(200, Math.max(1, parseInt(String(req.query?.limit || '50'), 10) || 50));
      res.json({
        success: true,
        logs: sayanProductionWrite.getSayanProductionWriteLogs(db, limit)
      });
    } catch (e) {
      res.status(500).json({ success: false, error: e?.message || 'Failed to read production logs' });
    }
  });

  app.post('/api/sayan-diag/sync-production', authDiag, async (req, res) => {
    try {
      const db = getDb();
      const voucher = req.body?.voucher;
      const cartons = Array.isArray(req.body?.cartons) ? req.body.cartons : [];
      const modeOverride = typeof req.body?.modeOverride === 'string' ? req.body.modeOverride.trim() : null;

      if (!voucher || typeof voucher !== 'object') {
        return res.status(400).json({ success: false, error: 'voucher object is required.' });
      }

      const effectiveCfg = sayanProductionWrite.getSayanProductionWriteConfig(db);
      const requestedMode = modeOverride && sayanProductionWrite.SAYAN_SYNC_MODES.includes(modeOverride)
        ? modeOverride
        : effectiveCfg.mode;

      if (requestedMode !== 'DRY_RUN' && !req.sayanDiagConfig?.allowWrite) {
        return res.status(403).json({
          success: false,
          error: `Mode ${requestedMode} writes to live Sayan. Enable write permission on the key first, or use modeOverride: "DRY_RUN".`
        });
      }

      const result = await sayanProductionWrite.syncProductionBatchToSayan({
        db,
        voucher,
        cartons,
        modeOverride,
        actor: 'sayan-diag-api'
      });
      safePersistDb(saveDb, db);
      res.json(result);
    } catch (e) {
      console.error('[sayan-diag] sync-production error:', e?.message || e);
      res.status(e?.statusCode || 500).json({
        success: false,
        error: e?.message || 'Production sync failed'
      });
    }
  });

  app.post('/api/sayan-diag/test-production-write', authDiag, async (req, res) => {
    try {
      const db = getDb();
      const result = await sayanProductionWrite.runProductionWriteDiagnosticTest({
        db,
        actor: 'sayan-diag-api'
      });
      safePersistDb(saveDb, db);
      res.json(result);
    } catch (e) {
      console.error('[sayan-diag] Diagnostic write test error:', e?.message || e);
      res.status(500).json({
        success: false,
        error: e?.message || 'Failed to execute self-cleaning diagnostic test'
      });
    }
  });
};
