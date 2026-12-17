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
  '.reg', '.lnk', '.cpl', '.sys'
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

  return { token, refreshToken, expiresInSeconds: accessTtl };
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

export function resolveAuthenticatedUser(db, req, expectedType = 'access') {
  const token = extractBearerToken(req);
  if (!token) return null;
  const payload = verifyToken(token, expectedType);
  if (!payload) return null;

  const users = Array.isArray(db?.users) ? db.users : [];
  let found = null;
  if (payload.sub) {
    found = users.find((u) => String(u?.id || u?._id || '') === String(payload.sub)) || null;
  }
  if (!found && payload.usr) {
    const lowerUsr = String(payload.usr).toLowerCase();
    found = users.find((u) => String(u?.username || '').toLowerCase() === lowerUsr) || null;
  }
  if (!found) return null;
  if (found.isActive === false || found.disabled === true) return null;

  const currentPv = Number(found.passwordUpdatedAt || 0) || 0;
  if (currentPv && Number(payload.pv || 0) !== currentPv) {
    return null;
  }

  return { user: found, tokenPayload: payload };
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
  'POST:/api/sayan-mirror/native-mssql/upload'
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
      // Optionally attach user if a valid Bearer token was passed even on public routes
      try {
        const db = getDbFn();
        const auth = resolveAuthenticatedUser(db, req, 'access');
        if (auth) {
          req.authUser = auth.user;
          req.authPayload = auth.tokenPayload;
        }
      } catch {}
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

    req.authUser = auth.user;
    req.authPayload = auth.tokenPayload;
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
