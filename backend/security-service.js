import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = fs.existsSync(path.join(process.cwd(), 'package.json'))
  ? process.cwd()
  : path.resolve(__dirname, '..');
const DATA_ROOT = process.env.DELKAM_DATA_DIR ? path.resolve(process.env.DELKAM_DATA_DIR) : ROOT_DIR;

const AUTH_SECRET_FILE = path.join(DATA_ROOT, '.delkam-auth-secret');

export const FORBIDDEN_UPLOAD_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.vbs', '.js', '.mjs', '.cjs',
  '.php', '.phtml', '.php3', '.php4', '.php5', '.py', '.elf', '.dll',
  '.jar', '.jsp', '.cgi', '.scr', '.hta', '.msi', '.com', '.wsf', '.vbe',
  '.reg', '.lnk', '.cpl', '.sys', '.html', '.htm', '.xhtml', '.shtml', '.asp', '.aspx'
]);

let cachedSigningSecret = null;

export function getAuthSigningSecret() {
  if (cachedSigningSecret) return cachedSigningSecret;

  const envSecret = String(
    process.env.DELKAM_AUTH_SECRET || process.env.JWT_SECRET || ''
  ).trim();
  if (envSecret && envSecret.length >= 32) {
    cachedSigningSecret = envSecret;
    return cachedSigningSecret;
  }

  try {
    if (fs.existsSync(AUTH_SECRET_FILE)) {
      const fromDisk = fs.readFileSync(AUTH_SECRET_FILE, 'utf8').trim();
      if (fromDisk.length >= 32) {
        cachedSigningSecret = fromDisk;
        return cachedSigningSecret;
      }
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(AUTH_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    cachedSigningSecret = generated;
    return cachedSigningSecret;
  } catch {
    cachedSigningSecret = crypto.randomBytes(48).toString('hex');
    return cachedSigningSecret;
  }
}

export function isPasswordHashed(storedPassword) {
  if (typeof storedPassword !== 'string') return false;
  const parts = storedPassword.split('$');
  return parts.length === 4 && parts[0] === 'scrypt' && parts[1] === 'v1' && parts[2].length >= 16 && parts[3].length >= 64;
}

export function hashPassword(plainPassword) {
  const plain = String(plainPassword ?? '');
  if (!plain) {
    throw new Error('Password cannot be empty');
  }
  if (isPasswordHashed(plain)) {
    return plain;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$v1$${salt}$${derived}`;
}

export function verifyPassword(plainPassword, storedPassword) {
  const plain = String(plainPassword ?? '');
  const stored = String(storedPassword ?? '');
  if (!plain || !stored) {
    return { valid: false, needsUpgrade: false };
  }

  if (isPasswordHashed(stored)) {
    const parts = stored.split('$');
    const salt = parts[2];
    const expectedHex = parts[3];
    const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 });
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expectedBuf.length) {
      return { valid: false, needsUpgrade: false };
    }
    return {
      valid: crypto.timingSafeEqual(derived, expectedBuf),
      needsUpgrade: false
    };
  }

  // Legacy plaintext transition path: constant-time digest comparison so plaintext users still log in once and auto-upgrade
  const dA = crypto.createHash('sha256').update(plain, 'utf8').digest();
  const dB = crypto.createHash('sha256').update(stored, 'utf8').digest();
  const valid = crypto.timingSafeEqual(dA, dB);
  return { valid, needsUpgrade: valid };
}

function scryptAsync(plain, salt, keyLen = 64, options = { N: 16384, r: 8, p: 1 }) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(plain, salt, keyLen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPasswordAsync(plainPassword) {
  const plain = String(plainPassword ?? '');
  if (!plain) {
    throw new Error('Password cannot be empty');
  }
  if (isPasswordHashed(plain)) {
    return plain;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(plain, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$v1$${salt}$${derived.toString('hex')}`;
}

export async function verifyPasswordAsync(plainPassword, storedPassword) {
  const plain = String(plainPassword ?? '');
  const stored = String(storedPassword ?? '');
  if (!plain || !stored) {
    return { valid: false, needsUpgrade: false };
  }

  if (isPasswordHashed(stored)) {
    const parts = stored.split('$');
    const salt = parts[2];
    const expectedHex = parts[3];
    const derived = await scryptAsync(plain, salt, 64, { N: 16384, r: 8, p: 1 });
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expectedBuf.length) {
      return { valid: false, needsUpgrade: false };
    }
    return {
      valid: crypto.timingSafeEqual(derived, expectedBuf),
      needsUpgrade: false
    };
  }

  const dA = crypto.createHash('sha256').update(plain, 'utf8').digest();
  const dB = crypto.createHash('sha256').update(stored, 'utf8').digest();
  const valid = crypto.timingSafeEqual(dA, dB);
  return { valid, needsUpgrade: valid };
}

export function migrateUserPasswordsInDb(db) {
  if (!db || !Array.isArray(db.users)) return { migratedCount: 0 };
  let migratedCount = 0;
  for (const u of db.users) {
    if (!u || typeof u !== 'object') continue;
    const raw = u.password;
    if (typeof raw === 'string' && raw.length > 0 && !isPasswordHashed(raw)) {
      u.password = hashPassword(raw);
      if (!u.passwordUpdatedAt) {
        u.passwordUpdatedAt = Date.now();
      }
      migratedCount++;
    }
  }
  return { migratedCount };
}

export function sanitizeUserForClient(user) {
  if (!user || typeof user !== 'object') return user;
  const copy = { ...user };
  delete copy.password;
  delete copy.passwordHash;
  delete copy.salt;
  return copy;
}

export function sanitizeUsersListForClient(users) {
  if (!Array.isArray(users)) return [];
  return users.map(sanitizeUserForClient);
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, 'base64');
}

export function signToken(payload, ttlSeconds = 43200) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const fullPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + Math.max(60, Number(ttlSeconds) || 43200)
  };
  const hB64 = base64UrlEncode(JSON.stringify(header));
  const pB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const data = `${hB64}.${pB64}`;
  const sig = crypto
    .createHmac('sha256', getAuthSigningSecret())
    .update(data)
    .digest();
  return `${data}.${base64UrlEncode(sig)}`;
}

export function verifyToken(token, expectedType = null) {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;
    const [hB64, pB64, sB64] = parts;
    const data = `${hB64}.${pB64}`;
    const expectedSig = crypto
      .createHmac('sha256', getAuthSigningSecret())
      .update(data)
      .digest();
    const actualSig = base64UrlDecode(sB64);
    if (actualSig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null;

    const payload = JSON.parse(base64UrlDecode(pB64).toString('utf8'));
    if (!payload || typeof payload !== 'object') return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < nowSec) return null;
    if (expectedType && payload.typ !== expectedType) return null;
    return payload;
  } catch {
    return null;
  }
}

export function deriveSessionSigningKey(sid) {
  const cleanSid = String(sid || '').trim();
  if (!cleanSid) return '';
  return crypto
    .createHmac('sha256', getAuthSigningSecret())
    .update(`dlkam-req-sig:v1:${cleanSid}`, 'utf8')
    .digest('hex');
}

const REQUEST_SIG_MAX_SKEW_MS = 5 * 60 * 1000;
const seenSigNonces = new Map(); // nonceKey -> expiresAtMs
const MAX_NONCE_CACHE_SIZE = 10000;

function cleanupExpiredNonces(nowMs) {
  if (seenSigNonces.size < 2000) return;
  for (const [k, exp] of seenSigNonces.entries()) {
    if (exp <= nowMs) seenSigNonces.delete(k);
  }
  if (seenSigNonces.size > MAX_NONCE_CACHE_SIZE) {
    const excess = seenSigNonces.size - MAX_NONCE_CACHE_SIZE;
    let removed = 0;
    for (const k of seenSigNonces.keys()) {
      seenSigNonces.delete(k);
      removed++;
      if (removed >= excess) break;
    }
  }
}

function normalizeCanonicalSigPath(rawUrl) {
  let clean = String(rawUrl || '/').split('?')[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {}
  clean = clean.replace(/^\/api\/api(?=\/|$)/, '/api');
  return clean.replace(/\/+$/, '') || '/';
}

export function verifyRequestSignature(req, tokenPayload, bearerToken = '') {
  const sigHeader = String(req?.headers?.['x-delkam-sig'] || '').trim().toLowerCase();
  const tsHeader = String(req?.headers?.['x-delkam-ts'] || '').trim();
  const nonceHeader = String(req?.headers?.['x-delkam-nonce'] || '').trim();
  const enforce = String(process.env.ENFORCE_REQUEST_SIGNING || '').trim().toLowerCase() === 'true';

  if (!sigHeader && !tsHeader) {
    if (enforce) {
      return { ok: false, status: 401, code: 'SIGNATURE_REQUIRED', error: 'امضای امنیتی درخواست ارسال نشده است.' };
    }
    return { ok: true, mode: 'legacy_compat' };
  }

  if (!sigHeader || !tsHeader) {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'هدرهای امضای امنیتی درخواست ناقص است.' };
  }

  const tsNum = Number(tsHeader);
  const nowMs = Date.now();
  if (!Number.isFinite(tsNum) || Math.abs(nowMs - tsNum) > REQUEST_SIG_MAX_SKEW_MS) {
    return { ok: false, status: 401, code: 'SIGNATURE_EXPIRED', error: 'زمان امضای امنیتی درخواست منقضی شده یا ساعت دستگاه ناهماهنگ است.' };
  }

  const sid = String(tokenPayload?.sid || '').trim();
  const sessionKey = deriveSessionSigningKey(sid);
  if (!sessionKey) {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'کلید امضای نشست نامعتبر است.' };
  }

  const method = String(req?.method || 'GET').toUpperCase();
  const rawUrl = String(req?.originalUrl || req?.url || '/');
  const reqPath = normalizeCanonicalSigPath(rawUrl);
  const tokenTail = bearerToken ? String(bearerToken).slice(-16) : '';
  const canonical = `${tsHeader}.${method}.${reqPath}.${tokenTail}`;

  // Use raw 32-byte key decoded from hex to match WebCrypto importKey('raw', hexToBytes(keyHex)) on clients
  const keyBuf = Buffer.from(sessionKey, 'hex');
  const expectedHex = crypto
    .createHmac('sha256', keyBuf)
    .update(canonical, 'utf8')
    .digest('hex')
    .toLowerCase();

  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = Buffer.from(sigHeader, 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'امضای امنیتی درخواست نامعتبر است.' };
    }
  } catch {
    return { ok: false, status: 401, code: 'INVALID_SIGNATURE', error: 'فرمت امضای امنیتی درخواست نامعتبر است.' };
  }

  if (nonceHeader) {
    cleanupExpiredNonces(nowMs);
    const nonceKey = `${sid}:${nonceHeader}`;
    const existingExp = seenSigNonces.get(nonceKey);
    if (existingExp && existingExp > nowMs) {
      return { ok: false, status: 401, code: 'SIGNATURE_REPLAY', error: 'درخواست تکراری شناسایی و مسدود شد.' };
    }
    seenSigNonces.set(nonceKey, nowMs + REQUEST_SIG_MAX_SKEW_MS);
  }

  return { ok: true, mode: 'verified' };
}

export function issueAuthTokens(user) {
  const uid = String(user?.id || user?._id || '');
  const username = String(user?.username || '');
  const role = String(user?.role || '');
  const roles = Array.isArray(user?.roles) ? user.roles.map(String) : [];
  const sid = crypto.randomBytes(12).toString('hex');
  const pwdVer = Number(user?.passwordUpdatedAt || 0) || 0;

  const accessTtl = 12 * 60 * 60; // 12 hours
  const refreshTtl = 30 * 24 * 60 * 60; // 30 days

  const token = signToken(
    {
      typ: 'access',
      sid,
      sub: uid,
      usr: username,
      role,
      roles,
      pv: pwdVer
    },
    accessTtl
  );

  const refreshToken = signToken(
    {
      typ: 'refresh',
      sid,
      sub: uid,
      usr: username,
      pv: pwdVer
    },
    refreshTtl
  );

  const requestSigningKey = deriveSessionSigningKey(sid);
  return { token, refreshToken, expiresInSeconds: accessTtl, requestSigningKey, sid };
}

export function extractBearerToken(req) {
  if (!req) return null;
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  const queryToken = req.query?.token || req.query?.access_token;
  if (typeof queryToken === 'string' && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

let cachedUsersRef = null;
let cachedUsersLen = -1;
let cachedUsersBuiltAt = 0;
let cachedUsersById = new Map();
let cachedUsersByName = new Map();

function getIndexedUser(users, sub, usr) {
  if (!Array.isArray(users)) return null;
  const now = Date.now();
  if (
    users !== cachedUsersRef ||
    users.length !== cachedUsersLen ||
    now - cachedUsersBuiltAt > 10000
  ) {
    const byId = new Map();
    const byName = new Map();
    for (let i = 0; i < users.length; i++) {
      const u = users[i];
      if (!u) continue;
      const uid = String(u.id || u._id || '');
      if (uid) byId.set(uid, u);
      const uname = String(u.username || '').toLowerCase();
      if (uname) byName.set(uname, u);
    }
    cachedUsersRef = users;
    cachedUsersLen = users.length;
    cachedUsersBuiltAt = now;
    cachedUsersById = byId;
    cachedUsersByName = byName;
  }
  if (sub) {
    const byIdHit = cachedUsersById.get(String(sub));
    if (byIdHit) return byIdHit;
  }
  if (usr) {
    const byNameHit = cachedUsersByName.get(String(usr).toLowerCase());
    if (byNameHit) return byNameHit;
  }
  return null;
}

export function resolveAuthenticatedUser(db, req, expectedType = 'access') {
  const token = extractBearerToken(req);
  if (!token) return null;
  const payload = verifyToken(token, expectedType);
  if (!payload) return null;

  const users = Array.isArray(db?.users) ? db.users : [];
  const found = getIndexedUser(users, payload.sub, payload.usr);
  if (!found) return null;
  if (found.isActive === false || found.disabled === true) return null;

  const currentPv = Number(found.passwordUpdatedAt || 0) || 0;
  if (currentPv && Number(payload.pv || 0) !== currentPv) {
    return null;
  }

  return { user: found, tokenPayload: payload, token };
}

export function isAdminUser(user) {
  if (!user || typeof user !== 'object') return false;
  if (user.isSuperAdmin === true) return true;
  const roleLower = String(user.role || '').trim().toLowerCase();
  if (roleLower === 'admin') return true;
  if (Array.isArray(user.roles)) {
    return user.roles.some((r) => String(r || '').trim().toLowerCase() === 'admin');
  }
  return false;
}

export function userHasPermissionKey(db, user, permKeys = []) {
  if (!user) return false;
  if (isAdminUser(user)) return true;
  const settings = db?.settings || {};
  const roles = Array.from(
    new Set([user.role, ...(Array.isArray(user.roles) ? user.roles : [])].filter(Boolean))
  );
  for (const key of permKeys) {
    if (user[key] === true) return true;
    for (const r of roles) {
      if (settings.rolePermissions?.[r]?.[key] === true) return true;
      if (settings.purchaseRolePermissions?.[r]?.[key] === true) return true;
    }
  }
  return false;
}

const PUBLIC_EXACT_ROUTES = new Set([
  'POST:/api/login',
  'POST:/api/auth/login',
  'POST:/api/auth/refresh',
  'POST:/api/auth/logout',
  'GET:/api/auth/session-status',
  'GET:/api/version',
  'GET:/api/health',
  'GET:/api/ping',
  'GET:/api/desktop/updater.json',
  'GET:/api/desktop/check-update',
  'POST:/api/secretariat/onlyoffice/callback',
  // Sayan Windows SQL Server Backup Agent routes (each enforces timing-safe verifySayanUploadApiKey via x-sayan-api-key)
  'GET:/api/sayan-mirror/native-mssql/agent-script',
  'GET:/api/sayan-mirror/native-mssql/upload-ping',
  'POST:/api/sayan-mirror/native-mssql/upload-init',
  'POST:/api/sayan-mirror/native-mssql/upload-chunk',
  'POST:/api/sayan-mirror/native-mssql/upload-complete',
  'POST:/api/sayan-mirror/native-mssql/upload',
  // Private env-gated Sayan diagnostic bridge (each route returns 404 unless SAYAN_DIAG_API_KEY >= 24 chars and verifies timing-safe token)
  'GET:/api/sayan-diag/ping',
  'GET:/api/sayan-diag/schema',
  'POST:/api/sayan-diag/query',
  'POST:/api/sayan-diag/sql-write',
  'GET:/api/sayan-diag/production-config',
  'POST:/api/sayan-diag/production-config',
  'GET:/api/sayan-diag/production-logs',
  'POST:/api/sayan-diag/sync-production',
  'POST:/api/sayan-diag/test-production-write'
]);

const PUBLIC_GET_PREFIXES = [
  '/api/downloads/',
  '/api/public/',
  '/api/quote/',
  '/api/secretariat/onlyoffice/get-content/'
];

const PUBLIC_POST_PREFIXES = [
  '/api/public/'
];

export function isPublicApiRequest(req) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return true;
  const rawUrl = String(req.originalUrl || req.url || '').split('?')[0];
  const normalizedPath = rawUrl.replace(/\/+$/, '') || '/';
  const routeKey = `${method}:${normalizedPath}`;

  if (PUBLIC_EXACT_ROUTES.has(routeKey)) return true;

  if (method === 'GET') {
    for (const p of PUBLIC_GET_PREFIXES) {
      if (normalizedPath.startsWith(p)) return true;
    }
  }
  if (method === 'POST') {
    for (const p of PUBLIC_POST_PREFIXES) {
      if (normalizedPath.startsWith(p)) return true;
    }
  }
  return false;
}

export function createApiAuthMiddleware(getDbFn) {
  return (req, res, next) => {
    if (isPublicApiRequest(req)) {
      // Optionally attach user only when a Bearer/query token was actually passed on a public route
      if (extractBearerToken(req)) {
        try {
          const db = getDbFn();
          const auth = resolveAuthenticatedUser(db, req, 'access');
          if (auth) {
            req.authUser = auth.user;
            req.authPayload = auth.tokenPayload;
          }
        } catch {}
      }
      return next();
    }

    const db = getDbFn();
    const auth = resolveAuthenticatedUser(db, req, 'access');
    if (!auth) {
      return res.status(401).json({
        success: false,
        error: 'نشست کاربری معتبر نیست یا منقضی شده است. لطفاً مجدداً وارد شوید.',
        code: 'UNAUTHORIZED'
      });
    }

    const sigCheck = verifyRequestSignature(req, auth.tokenPayload, auth.token);
    if (!sigCheck.ok) {
      return res.status(sigCheck.status || 401).json({
        success: false,
        error: sigCheck.error || 'امضای امنیتی درخواست نامعتبر است.',
        code: sigCheck.code || 'INVALID_SIGNATURE'
      });
    }

    req.authUser = auth.user;
    req.authPayload = auth.tokenPayload;
    req.requestSignatureStatus = sigCheck.mode || 'verified';
    return next();
  };
}

export function requireAdmin(req, res, next) {
  if (!req.authUser || !isAdminUser(req.authUser)) {
    return res.status(403).json({
      success: false,
      error: 'دسترسی غیرمجاز: این عملیات منحصراً برای مدیر سیستم است.'
    });
  }
  return next();
}

export function isPathConfined(rootDir, candidatePath) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(candidatePath);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}

export function sanitizeZipRelativePath(rawEntryName) {
  const cleaned = String(rawEntryName || '')
    .replace(/\0/g, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!cleaned) return null;
  if (/^[a-zA-Z]:/.test(cleaned)) return null;

  const segments = cleaned.split('/').filter((seg) => seg && seg !== '.');
  if (segments.length === 0) return null;
  if (segments.some((seg) => seg === '..' || seg.includes(':'))) return null;

  const lastSeg = segments[segments.length - 1];
  const ext = path.extname(lastSeg).toLowerCase();
  if (FORBIDDEN_UPLOAD_EXTENSIONS.has(ext)) {
    return { rejectedExtension: ext, relPath: segments.join('/') };
  }

  return { relPath: segments.join('/'), rejectedExtension: null };
}

export function isAllowedCorsOrigin(origin, reqHostHeader = '') {
  if (!origin) return true; // Non-browser clients, Electron file:// (null origin), Tauri/Capacitor native requests
  if (origin === 'null' || origin === 'file://') return true;
  try {
    const u = new URL(origin);
    const host = String(u.hostname || '').toLowerCase();
    // Standard native app wrappers + loopback + LAN private ranges + configured allowed origins
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === 'tauri.localhost' ||
      host.endsWith('.tauri.localhost') ||
      u.protocol === 'tauri:' ||
      u.protocol === 'capacitor:' ||
      u.protocol === 'ionic:'
    ) {
      return true;
    }
    if (reqHostHeader) {
      const firstHost = String(reqHostHeader).split(',')[0].trim().toLowerCase();
      const reqHostOnly = firstHost.startsWith('[')
        ? firstHost.slice(0, firstHost.indexOf(']') + 1)
        : firstHost.split(':')[0];
      if (reqHostOnly && host === reqHostOnly) return true;
    }
    // Private RFC1918 LAN IPv4 subnets for factory LAN deployments
    if (
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)
    ) {
      return true;
    }
    // Explicit env allowlist + known production domain
    const extraAllowed = String(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (
      host === 'dlkam.ir' ||
      host.endsWith('.dlkam.ir') ||
      host.endsWith('.run.app') ||
      extraAllowed.includes(origin.toLowerCase()) ||
      extraAllowed.includes(host)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export const SENSITIVE_SETTINGS_KEYS = new Set([
  'sayanApiKey',
  'sayanHmacSecret',
  'telegramBotToken',
  'baleBotToken',
  'geminiApiKey',
  'openRouterApiKey',
  'openaiApiKey',
  'smtpPassword',
  'dbPassword',
  'postgresPassword',
  'sqlPassword',
  'firebaseServiceAccount',
  'privateKey',
  'apiSecret',
  'webhookSecret',
  'encryptionKey',
  'botToken',
  'vapidPrivateKey'
]);

export const MASKED_SECRET_PLACEHOLDER = '••••••••';

export function sanitizeSettingsForClient(settings, includeSecrets = false) {
  if (!settings || typeof settings !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(settings)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (!includeSecrets && SENSITIVE_SETTINGS_KEYS.has(k)) {
      const hasVal = typeof v === 'string' ? v.trim().length > 0 : Boolean(v);
      out[`has_${k}`] = hasVal;
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function mergeSafeSettingsPatch(existingSettings, incomingPatch) {
  const safeCurrent = existingSettings && typeof existingSettings === 'object' ? { ...existingSettings } : {};
  if (!incomingPatch || typeof incomingPatch !== 'object' || Array.isArray(incomingPatch)) {
    return safeCurrent;
  }
  for (const [k, v] of Object.entries(incomingPatch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (k.startsWith('has_')) continue;
    // Never overwrite real stored secrets with a UI mask placeholder
    if (SENSITIVE_SETTINGS_KEYS.has(k) && typeof v === 'string' && v.trim() === MASKED_SECRET_PLACEHOLDER) {
      continue;
    }
    safeCurrent[k] = v;
  }
  return safeCurrent;
}

export function userCanAccessErpCompany(user, company) {
  if (!user || typeof user !== 'object') return false;
  if (isAdminUser(user)) return true;
  if (!company || typeof company !== 'object') return false;
  const allowed = company.erpAllowedUserIds;
  if (!Array.isArray(allowed) || allowed.length === 0) return true;
  const uid = String(user.id || user._id || '').trim();
  const uname = String(user.username || '').trim().toLowerCase();
  return allowed.some((entry) => {
    const val = String(entry || '').trim();
    if (!val) return false;
    return val === uid || val.toLowerCase() === uname;
  });
}

const DISALLOWED_PROXY_SQL_REGEX = /\b(DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|SHUTDOWN|BACKUP|RESTORE|DBCC|OPENROWSET|OPENDATASOURCE|BULK\s+INSERT|XP_CMDSHELL|SP_CONFIGURE|SP_EXECUTESQL|INTO\s+OUTFILE|DELETE\s+FROM|UPDATE\s+\S+\s+SET|INSERT\s+INTO)\b/i;

export function validateSayanProxyRequest(targetPath, targetMethod = 'GET', targetBody = null, baseUrl = '') {
  if (!targetPath || typeof targetPath !== 'string') {
    return { ok: false, error: 'مسیر درخواست (path) الزامی است.' };
  }
  let decodedPath = '';
  try {
    decodedPath = decodeURIComponent(targetPath.trim());
  } catch {
    return { ok: false, error: 'مسیر درخواست دارای کدگذاری نامعتبر است.' };
  }
  if (
    !decodedPath ||
    decodedPath.includes('\0') ||
    decodedPath.includes('\\') ||
    decodedPath.includes('..') ||
    decodedPath.includes('@') ||
    /^https?:\/\//i.test(decodedPath) ||
    /^[a-z]+:/i.test(decodedPath) ||
    decodedPath.startsWith('//')
  ) {
    return { ok: false, error: 'مسیر درخواست نامعتبر یا غیرمجاز است.' };
  }

  const upperMethod = String(targetMethod || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PUT'].includes(upperMethod)) {
    return { ok: false, error: `متد HTTP (${upperMethod}) از طریق پروکسی مجاز نیست.` };
  }

  const cleanPath = decodedPath.replace(/^\/+/, '');
  if (baseUrl) {
    try {
      const baseParsed = new URL(baseUrl);
      const candidate = new URL(`${baseUrl.replace(/\/+$/, '')}/${cleanPath}`);
      if (candidate.origin !== baseParsed.origin) {
        return { ok: false, error: 'تغییر مبدا (Origin) در درخواست پروکسی مسدود شد.' };
      }
      if (!candidate.pathname.startsWith(baseParsed.pathname.replace(/\/+$/, ''))) {
        return { ok: false, error: 'خروج از مسیر مجاز وب‌سرویس سایان مسدود شد.' };
      }
    } catch {
      return { ok: false, error: 'آدرس مقصد پروکسی نامعتبر است.' };
    }
  }

  // Enforce read-only SQL protection on generic proxy query endpoints
  const isSqlEndpoint = cleanPath === 'query' || cleanPath === 'sql' || cleanPath.endsWith('/query') || cleanPath.endsWith('/sql');
  if (isSqlEndpoint && targetBody && typeof targetBody.query === 'string') {
    const q = targetBody.query.trim();
    if (!q) {
      return { ok: false, error: 'متن کوئری خالی است.' };
    }
    // Strip single-quoted string literals and comments before keyword inspection
    const stripped = q
      .replace(/--[^\r\n]*/g, ' ')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/'(?:''|[^'])*'/g, "''");
    if (stripped.includes(';')) {
      const statements = stripped.split(';').map((s) => s.trim()).filter(Boolean);
      if (statements.length > 1) {
        return { ok: false, error: 'اجرای چند کوئری همزمان از طریق پروکسی عمومی مجاز نیست.' };
      }
    }
    if (DISALLOWED_PROXY_SQL_REGEX.test(stripped)) {
      return { ok: false, error: 'فقط کوئری‌های خواندنی (SELECT) از طریق پروکسی عمومی سایان مجاز هستند.' };
    }
  }

  return { ok: true, cleanPath, upperMethod };
}

export function isSafeSayanTestUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'فقط پروتکل‌های http و https مجاز هستند.' };
    }
    const host = String(parsed.hostname || '').toLowerCase();
    // Always block cloud metadata & unspecified addresses (SSRF guard)
    if (
      host === '169.254.169.254' ||
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      host === '0.0.0.0' ||
      host === '[::]' ||
      host.startsWith('169.254.')
    ) {
      return { ok: false, error: 'اتصال به آدرس‌های متادیتا یا سیستمی مسدود شده است.' };
    }
    if (
      process.env.ALLOW_LOCAL_SAYAN_TEST !== 'true' &&
      (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]')
    ) {
      return { ok: false, error: 'اتصال تست به آدرس loopback محلی سرور مسدود شده است.' };
    }
    return { ok: true, parsed };
  } catch {
    return { ok: false, error: 'فرمت آدرس سرور سایان نامعتبر است.' };
  }
}

export function isValidHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizePlainObjectKeys(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = v;
  }
  return out;
}


