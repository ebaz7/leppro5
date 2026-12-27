import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import * as securityService from './security-service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_ACTIVE_CLIENTS = 15;
const MAX_AUTH_CODES = 50;
const MAX_TOKENS = 60;
const VALID_LINE_IDS = ['line_1', 'line_2', 'line_3'];
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const ACCESS_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const CSRF_TTL_MS = 10 * 60 * 1000; // 10 minutes
const AUTH_FAIL_WINDOW_MS = 5 * 60 * 1000;
const AUTH_FAIL_MAX = 15;

export const OAUTH_TOKEN_PREFIX = 'dlk_oauth_';
export const OAUTH_REFRESH_PREFIX = 'dlk_oart_';
export const OAUTH_CODE_PREFIX = 'dlk_oac_';
export const OAUTH_CLIENT_PREFIX = 'dlk_cid_';
export const OAUTH_SECRET_PREFIX = 'dlk_cs_';

export const OAUTH_SCOPES = ['purchase_wa:full', 'purchase_wa:read'];

const TRUSTED_REDIRECT_HOSTS = [
    'oauth-redirect.googleusercontent.com',
    'gemini.google.com',
    'accounts.google.com',
    'claude.ai',
    'chatgpt.com',
    'chat.openai.com'
];

const TRUSTED_REDIRECT_SUFFIXES = [
    '.googleusercontent.com',
    '.googleapis.com',
    '.google.com',
    '.claude.ai',
    '.openai.com'
];

const authFailuresByIp = new Map();
let storeCache = null;
let loadedStoreFile = null;

function getStoreFile() {
    const dataRoot = process.env.DELKAM_DATA_DIR
        ? path.resolve(process.env.DELKAM_DATA_DIR)
        : path.join(__dirname, '..');
    return path.join(dataRoot, 'purchase_wa_data', 'oauth_store.json');
}

function defaultOAuthStore() {
    return {
        version: 1,
        csrfSecret: crypto.randomBytes(32).toString('hex'),
        clients: [], // { clientId, secretHash, secretLast4, label, ownerUserId, ownerName, scope, dailyQuota, allowedRedirectUris, enabled, createdAt, revokedAt, lastUsedAt, sentTimestamps }
        authCodes: [], // { codeHash, clientId, redirectUri, codeChallenge, codeChallengeMethod, scope, ownerUserId, ownerName, createdAt, expiresAt }
        tokens: [] // { id, clientId, accessHash, refreshHash, scope, ownerUserId, ownerName, createdAt, accessExpiresAt, refreshExpiresAt, revokedAt, lastUsedAt }
    };
}

function sha256Hex(val) {
    return crypto.createHash('sha256').update(String(val || ''), 'utf8').digest('hex');
}

function sha256Base64Url(val) {
    return crypto
        .createHash('sha256')
        .update(String(val || ''), 'utf8')
        .digest('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function timingSafeHexEqual(hexA, hexB) {
    const a = String(hexA || '');
    const b = String(hexB || '');
    if (!a || !b || a.length !== b.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    } catch {
        return false;
    }
}

function timingSafeStringEqual(strA, strB) {
    const bufA = Buffer.from(String(strA || ''), 'utf8');
    const bufB = Buffer.from(String(strB || ''), 'utf8');
    if (!bufA.length || bufA.length !== bufB.length) return false;
    try {
        return crypto.timingSafeEqual(bufA, bufB);
    } catch {
        return false;
    }
}

function ensureStoreDir(storeFile) {
    const dir = path.dirname(storeFile);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
}

function loadOAuthStore() {
    const storeFile = getStoreFile();
    if (storeCache && loadedStoreFile === storeFile) {
        return storeCache;
    }
    ensureStoreDir(storeFile);
    if (fs.existsSync(storeFile)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                const base = defaultOAuthStore();
                storeCache = {
                    ...base,
                    ...parsed,
                    csrfSecret: typeof parsed.csrfSecret === 'string' && parsed.csrfSecret.length >= 32
                        ? parsed.csrfSecret
                        : base.csrfSecret,
                    clients: Array.isArray(parsed.clients) ? parsed.clients : [],
                    authCodes: Array.isArray(parsed.authCodes) ? parsed.authCodes : [],
                    tokens: Array.isArray(parsed.tokens) ? parsed.tokens : []
                };
                loadedStoreFile = storeFile;
                return storeCache;
            }
        } catch {
            // Fall through to clean store
        }
    }
    storeCache = defaultOAuthStore();
    loadedStoreFile = storeFile;
    saveOAuthStore();
    return storeCache;
}

function saveOAuthStore() {
    const storeFile = getStoreFile();
    if (!storeCache) return;
    ensureStoreDir(storeFile);
    const tmpFile = `${storeFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(storeCache, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, storeFile);
    try {
        fs.chmodSync(storeFile, 0o600);
    } catch {}
    loadedStoreFile = storeFile;
}

export function resetOAuthStoreCacheForTests() {
    storeCache = null;
    loadedStoreFile = null;
    authFailuresByIp.clear();
}

function pruneEphemeral(store) {
    const now = Date.now();
    store.authCodes = store.authCodes
        .filter((c) => c && Number(c.expiresAt) > now)
        .slice(-MAX_AUTH_CODES);
    store.tokens = store.tokens
        .filter((t) => t && !t.revokedAt && Number(t.refreshExpiresAt) > now)
        .slice(-MAX_TOKENS);
}

function pruneTimestamps(arr, windowMs) {
    const cutoff = Date.now() - windowMs;
    if (!Array.isArray(arr)) return [];
    return arr.filter((ts) => Number.isFinite(Number(ts)) && Number(ts) >= cutoff);
}

function clampInt(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

function isLocalHostname(hostname) {
    const h = String(hostname || '').toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export function getCanonicalHttpsBaseUrl(req) {
    const configured = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
    if (configured) {
        try {
            const parsed = new URL(configured);
            if (!isLocalHostname(parsed.hostname) && parsed.protocol === 'http:') {
                parsed.protocol = 'https:';
            }
            return parsed.origin;
        } catch {
            // Fall back to request host
        }
    }
    const rawHost = String(req?.get?.('host') || req?.headers?.host || 'dlkam.ir')
        .split(',')[0]
        .trim()
        .replace(/[^a-zA-Z0-9.\-:\[\]]/g, '');
    const hostOnly = rawHost.startsWith('[')
        ? rawHost.slice(0, rawHost.indexOf(']') + 1)
        : rawHost.split(':')[0];
    if (isLocalHostname(hostOnly)) {
        const proto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http')
            .split(',')[0]
            .trim();
        return `${proto === 'https' ? 'https' : 'http'}://${rawHost}`;
    }
    return `https://${rawHost || 'dlkam.ir'}`;
}

export function buildProtectedResourceMetadata(baseUrl) {
    const cleanBase = String(baseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
    return {
        resource: `${cleanBase}/api/public/purchase-whatsapp/mcp`,
        authorization_servers: [cleanBase],
        bearer_methods_supported: ['header'],
        scopes_supported: OAUTH_SCOPES,
        resource_documentation: cleanBase
    };
}

export function buildAuthorizationServerMetadata(baseUrl) {
    const cleanBase = String(baseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
    return {
        issuer: cleanBase,
        authorization_endpoint: `${cleanBase}/api/public/purchase-whatsapp/oauth/authorize`,
        token_endpoint: `${cleanBase}/api/public/purchase-whatsapp/oauth/token`,
        revocation_endpoint: `${cleanBase}/api/public/purchase-whatsapp/oauth/revoke`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        scopes_supported: OAUTH_SCOPES,
        service_documentation: cleanBase
    };
}

export function buildWwwAuthenticateHeader(baseUrl) {
    const cleanBase = String(baseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
    return `Bearer realm="delkam-purchase-whatsapp-mcp", resource_metadata="${cleanBase}/.well-known/oauth-protected-resource/api/public/purchase-whatsapp/mcp"`;
}

export function validateRedirectUri(rawUri, client = null) {
    const candidate = String(rawUri || '').trim();
    if (!candidate) {
        return { ok: false, error: 'redirect_uri الزامی است.' };
    }
    let parsed;
    try {
        parsed = new URL(candidate);
    } catch {
        return { ok: false, error: 'فرمت redirect_uri نامعتبر است.' };
    }
    if (parsed.username || parsed.password || parsed.hash) {
        return { ok: false, error: 'redirect_uri مجاز نیست (credential یا fragment غیرمجاز است).' };
    }

    const hostname = parsed.hostname.toLowerCase();
    const isLocal = isLocalHostname(hostname);

    if (isLocal && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
        return { ok: true, uri: parsed.toString(), host: parsed.host };
    }

    if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'redirect_uri باید با https:// باشد.' };
    }

    // Check explicit admin-configured redirect URIs on this client
    const explicitList = Array.isArray(client?.allowedRedirectUris) ? client.allowedRedirectUris : [];
    if (explicitList.some((allowed) => String(allowed).trim() === parsed.toString())) {
        return { ok: true, uri: parsed.toString(), host: parsed.host };
    }

    const trustedExact = TRUSTED_REDIRECT_HOSTS.includes(hostname);
    const trustedSuffix = TRUSTED_REDIRECT_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
    if (trustedExact || trustedSuffix) {
        return { ok: true, uri: parsed.toString(), host: parsed.host };
    }

    return {
        ok: false,
        error: `دامنه بازگشت (${hostname}) در لیست مجاز نیست. در صورت نیاز این آدرس را در تنظیمات OAuth پنل مدیر ثبت کنید.`
    };
}

function normalizeAllowedRedirectList(rawInput) {
    const items = Array.isArray(rawInput)
        ? rawInput
        : String(rawInput || '')
            .split(/[\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean);
    const out = [];
    for (const item of items) {
        let parsed;
        try {
            parsed = new URL(item);
        } catch {
            throw new Error(`آدرس Redirect نامعتبر است: ${item}`);
        }
        const isLocal = isLocalHostname(parsed.hostname);
        if (!isLocal && parsed.protocol !== 'https:') {
            throw new Error(`آدرس Redirect باید با https:// باشد: ${item}`);
        }
        if (parsed.username || parsed.password || parsed.hash) {
            throw new Error(`آدرس Redirect نباید شامل رمز یا # باشد: ${item}`);
        }
        const normalized = parsed.toString();
        if (!out.includes(normalized)) out.push(normalized);
        if (out.length >= 10) break;
    }
    return out;
}

function normalizeClientScope(rawScope) {
    const s = String(rawScope || '').trim().toLowerCase();
    if (s === 'read_only' || s === 'purchase_wa:read' || s === 'read') return 'read_only';
    return 'full';
}

function resolveEffectiveOAuthScope(requestedScopeRaw, clientScope) {
    const requested = String(requestedScopeRaw || '').trim().toLowerCase();
    if (clientScope === 'read_only') {
        return { internalScope: 'read_only', oauthScope: 'purchase_wa:read' };
    }
    if (!requested) {
        return { internalScope: 'full', oauthScope: 'purchase_wa:full' };
    }
    const tokens = requested.split(/\s+/).filter(Boolean);
    if (tokens.includes('purchase_wa:full') || tokens.includes('full')) {
        return { internalScope: 'full', oauthScope: 'purchase_wa:full' };
    }
    if (tokens.includes('purchase_wa:read') || tokens.includes('read_only') || tokens.includes('read')) {
        return { internalScope: 'read_only', oauthScope: 'purchase_wa:read' };
    }
    return { internalScope: 'full', oauthScope: 'purchase_wa:full' };
}

function checkRateLimit(ip) {
    const now = Date.now();
    const list = (authFailuresByIp.get(ip) || []).filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
    authFailuresByIp.set(ip, list);
    return list.length < AUTH_FAIL_MAX;
}

function recordAuthFailure(ip) {
    const now = Date.now();
    const list = (authFailuresByIp.get(ip) || []).filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
    list.push(now);
    authFailuresByIp.set(ip, list);
    if (authFailuresByIp.size > 500) {
        const firstKey = authFailuresByIp.keys().next().value;
        if (firstKey) authFailuresByIp.delete(firstKey);
    }
}

export function createOAuthClient(input = {}, actor = null, options = {}) {
    const isAdmin = Boolean(actor && securityService.isAdminUser(actor));
    const allowedLineIds = Array.isArray(options.allowedLineIds) ? options.allowedLineIds : [];
    if (!actor || (!isAdmin && allowedLineIds.length === 0)) {
        return { ok: false, status: 403, error: 'فقط مدیر سیستم یا کاربران دارای خط واتساپ اختصاصی مجاز به ساخت اتصال OAuth هستند.' };
    }
    const store = loadOAuthStore();
    pruneEphemeral(store);
    const activeCount = store.clients.filter((c) => c.enabled).length;
    if (activeCount >= MAX_ACTIVE_CLIENTS) {
        return {
            ok: false,
            status: 400,
            error: `حداکثر ${MAX_ACTIVE_CLIENTS} کلاینت OAuth فعال مجاز است. ابتدا یکی را لغو کنید.`
        };
    }

    const reqLine = String(input.lineId || '').trim().toLowerCase();
    let boundLineId = VALID_LINE_IDS.includes(reqLine) ? reqLine : '';
    if (!isAdmin) {
        if (boundLineId && !allowedLineIds.includes(boundLineId)) {
            return { ok: false, status: 403, error: 'شما فقط مجاز به ساخت اتصال OAuth برای خط واتساپ اختصاصی خودتان هستید.' };
        }
        boundLineId = boundLineId || allowedLineIds[0] || '';
    }

    const label = String(input.label || 'Gemini Custom App - واتساپ خرید')
        .replace(/[\r\n<>]/g, ' ')
        .trim()
        .slice(0, 80) || 'Gemini Custom App - واتساپ خرید';
    const scope = normalizeClientScope(input.scope);
    const dailyQuota = clampInt(input.dailyQuota, 1, 5000, 100);

    let allowedRedirectUris = [];
    try {
        allowedRedirectUris = normalizeAllowedRedirectList(input.allowedRedirectUris || input.redirectUri || '');
    } catch (err) {
        return { ok: false, status: 400, error: err.message };
    }

    const clientId = `${OAUTH_CLIENT_PREFIX}${crypto.randomBytes(12).toString('hex')}`;
    const clientSecret = `${OAUTH_SECRET_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const nowIso = new Date().toISOString();

    const effectiveOwner = (isAdmin && options.targetOwnerUser && options.targetOwnerUser.id)
        ? options.targetOwnerUser
        : actor;

    const record = {
        clientId,
        secretHash: sha256Hex(clientSecret),
        secretLast4: clientSecret.slice(-4),
        label,
        ownerUserId: String(effectiveOwner.id),
        ownerName: String(effectiveOwner.fullName || effectiveOwner.username || 'کاربر سیستم'),
        createdByUserId: String(actor.id),
        lineId: boundLineId,
        scope,
        dailyQuota,
        allowedRedirectUris,
        enabled: true,
        createdAt: nowIso,
        revokedAt: null,
        lastUsedAt: null,
        sentTimestamps: []
    };

    store.clients.unshift(record);
    saveOAuthStore();

    return {
        ok: true,
        clientId,
        clientSecret, // Returned ONCE only!
        client: toPublicClientMeta(record)
    };
}

function toPublicClientMeta(c) {
    const recentSent = pruneTimestamps(c.sentTimestamps, 24 * 60 * 60 * 1000);
    return {
        clientId: c.clientId,
        secretLast4: c.secretLast4,
        label: c.label,
        ownerUserId: c.ownerUserId,
        ownerName: c.ownerName,
        lineId: VALID_LINE_IDS.includes(c.lineId) ? c.lineId : '',
        scope: c.scope,
        dailyQuota: c.dailyQuota,
        usedToday: recentSent.length,
        allowedRedirectUris: Array.isArray(c.allowedRedirectUris) ? c.allowedRedirectUris : [],
        enabled: Boolean(c.enabled),
        createdAt: c.createdAt,
        revokedAt: c.revokedAt || null,
        lastUsedAt: c.lastUsedAt || null
    };
}

export function listOAuthClients(actor = null, options = {}) {
    const store = loadOAuthStore();
    pruneEphemeral(store);
    const isAdmin = !actor || securityService.isAdminUser(actor);
    const allowedLineIds = Array.isArray(options.allowedLineIds) ? options.allowedLineIds : [];
    const list = isAdmin
        ? store.clients
        : store.clients.filter((c) =>
            String(c.ownerUserId) === String(actor.id) ||
            (c.lineId && allowedLineIds.includes(c.lineId))
        );
    return list.map(toPublicClientMeta);
}

export function revokeOAuthClient(clientId, actor = null, options = {}) {
    const targetId = String(clientId || '').trim();
    if (!targetId) {
        return { ok: false, status: 400, error: 'شناسه کلاینت نامعتبر است.' };
    }
    const store = loadOAuthStore();
    const client = store.clients.find((c) => c.clientId === targetId);
    if (!client) {
        return { ok: false, status: 404, error: 'کلاینت OAuth یافت نشد.' };
    }
    const allowedLineIds = Array.isArray(options.allowedLineIds) ? options.allowedLineIds : [];
    const ownsByUser = actor && String(client.ownerUserId) === String(actor.id);
    const ownsByLine = Boolean(client.lineId && allowedLineIds.includes(client.lineId));
    if (actor && !securityService.isAdminUser(actor) && !ownsByUser && !ownsByLine) {
        return { ok: false, status: 403, error: 'شما فقط مجاز به لغو اتصالات OAuth خودتان هستید.' };
    }
    const nowIso = new Date().toISOString();
    client.enabled = false;
    client.revokedAt = nowIso;
    store.authCodes = store.authCodes.filter((c) => c.clientId !== targetId);
    for (const t of store.tokens) {
        if (t.clientId === targetId && !t.revokedAt) {
            t.revokedAt = nowIso;
        }
    }
    saveOAuthStore();
    return { ok: true };
}

export function getOAuthClientById(clientId) {
    const targetId = String(clientId || '').trim();
    if (!targetId) return null;
    const store = loadOAuthStore();
    const client = store.clients.find((c) => c.clientId === targetId && c.enabled);
    return client || null;
}

export function verifyClientCredentials(clientId, clientSecret) {
    const cid = String(clientId || '').trim();
    const secret = String(clientSecret || '').trim();
    if (!cid || !secret || !cid.startsWith(OAUTH_CLIENT_PREFIX)) {
        return null;
    }
    const store = loadOAuthStore();
    const client = store.clients.find((c) => c.clientId === cid && c.enabled);
    if (!client) return null;
    const candidateHash = sha256Hex(secret);
    if (!timingSafeHexEqual(client.secretHash, candidateHash)) {
        return null;
    }
    return client;
}

export function extractBasicOrBodyClientAuth(req) {
    const authHeader = String(req?.headers?.authorization || '').trim();
    if (authHeader.toLowerCase().startsWith('basic ')) {
        try {
            const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
            const sep = decoded.indexOf(':');
            if (sep > 0) {
                const rawId = decoded.slice(0, sep);
                const rawSecret = decoded.slice(sep + 1);
                // RFC 6749 §2.3.1 allows form-urlencoded client_id/secret inside Basic auth
                const safeDecode = (s) => {
                    try {
                        return decodeURIComponent(s.replace(/\+/g, '%20'));
                    } catch {
                        return s;
                    }
                };
                return { clientId: safeDecode(rawId), clientSecret: safeDecode(rawSecret), method: 'client_secret_basic' };
            }
        } catch {}
    }
    const body = req?.body || {};
    return {
        clientId: String(body.client_id || '').trim(),
        clientSecret: String(body.client_secret || '').trim(),
        method: 'client_secret_post'
    };
}

function signCsrfPayload(payloadObj) {
    const store = loadOAuthStore();
    const jsonB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', store.csrfSecret).update(jsonB64).digest('base64url');
    return `${jsonB64}.${sig}`;
}

function verifyCsrfToken(token) {
    const raw = String(token || '').trim();
    const dot = raw.indexOf('.');
    if (dot <= 0) return null;
    const jsonB64 = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const store = loadOAuthStore();
    const expectedSig = crypto.createHmac('sha256', store.csrfSecret).update(jsonB64).digest('base64url');
    if (!timingSafeStringEqual(sig, expectedSig)) return null;
    try {
        const parsed = JSON.parse(Buffer.from(jsonB64, 'base64url').toString('utf8'));
        if (!parsed || !Number.isFinite(Number(parsed.issuedAt))) return null;
        if (Date.now() - Number(parsed.issuedAt) > CSRF_TTL_MS) return null;
        return parsed;
    } catch {
        return null;
    }
}

export function validateAuthorizeRequest(query = {}) {
    const responseType = String(query.response_type || '').trim();
    const clientId = String(query.client_id || '').trim();
    const redirectUriRaw = String(query.redirect_uri || '').trim();
    if (Array.isArray(query.state)) {
        return { ok: false, status: 400, error: 'مقدار پارامتر state نامعتبر است.' };
    }
    const state = query.state === undefined || query.state === null ? '' : String(query.state);
    if (state.length > 16384) {
        return { ok: false, status: 400, error: 'طول پارامتر state بیش از حد مجاز است.' };
    }
    const codeChallenge = String(query.code_challenge || '').trim();
    const codeChallengeMethod = String(query.code_challenge_method || (codeChallenge ? 'S256' : '')).trim();
    const requestedScope = String(query.scope || '').trim();

    if (responseType !== 'code') {
        return { ok: false, status: 400, error: 'پشتیبانی فقط از response_type=code فعال است.' };
    }
    const client = getOAuthClientById(clientId);
    if (!client) {
        return { ok: false, status: 400, error: 'OAuth Client ID نامعتبر یا لغو شده است.' };
    }
    const redirectCheck = validateRedirectUri(redirectUriRaw, client);
    if (!redirectCheck.ok) {
        return { ok: false, status: 400, error: redirectCheck.error };
    }
    if (codeChallenge) {
        if (codeChallengeMethod !== 'S256') {
            return { ok: false, status: 400, error: 'فقط روش PKCE S256 مجاز است.' };
        }
        if (codeChallenge.length < 43 || codeChallenge.length > 128 || !/^[A-Za-z0-9\-_]+$/.test(codeChallenge)) {
            return { ok: false, status: 400, error: 'مقدار code_challenge نامعتبر است.' };
        }
    }

    const effective = resolveEffectiveOAuthScope(requestedScope, client.scope);
    const csrfPayload = {
        clientId: client.clientId,
        redirectUri: redirectCheck.uri,
        state,
        codeChallenge,
        codeChallengeMethod: codeChallenge ? 'S256' : '',
        internalScope: effective.internalScope,
        oauthScope: effective.oauthScope,
        issuedAt: Date.now(),
        nonce: crypto.randomBytes(12).toString('hex')
    };

    return {
        ok: true,
        client,
        redirectHost: redirectCheck.host,
        redirectUri: redirectCheck.uri,
        state,
        internalScope: effective.internalScope,
        oauthScope: effective.oauthScope,
        csrfToken: signCsrfPayload(csrfPayload)
    };
}

function escapeHtml(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function setOAuthSecurityHeaders(res, allowRedirectForm = false) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (allowRedirectForm) {
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'"
        );
    }
}

export function renderConsentPageHtml({ clientLabel, redirectHost, oauthScope, internalScope, dailyQuota, csrfToken, lineId = '', lineLabel = '', errorMessage = '' }) {
    const scopeLabel = internalScope === 'read_only'
        ? 'فقط خواندنی (مشاهده وضعیت، تأمین‌کنندگان و پاسخ‌ها)'
        : 'کامل (جستجو، مشاهده و ارسال استعلام با صف ضد بن)';
    const lineDisplay = lineLabel
        ? (lineId ? `${lineLabel} (${lineId})` : lineLabel)
        : (lineId || 'خودکار (خط کاربر تأییدکننده)');
    const errorHtml = errorMessage
        ? `<div class="err" role="alert">${escapeHtml(errorMessage)}</div>`
        : '';

    return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>اتصال امن واتساپ خرید به Gemini</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: linear-gradient(135deg, #064e3b 0%, #0f172a 60%, #1e293b 100%);
      font-family: Tahoma, "Segoe UI", system-ui, -apple-system, sans-serif;
      color: #0f172a;
    }
    .card {
      width: 100%;
      max-width: 460px;
      background: #ffffff;
      border-radius: 20px;
      box-shadow: 0 25px 60px rgba(0,0,0,0.4);
      padding: 28px 24px;
      border: 1px solid rgba(16,185,129,0.25);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: #ecfdf5;
      color: #047857;
      border: 1px solid #a7f3d0;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      margin-bottom: 12px;
    }
    h1 {
      margin: 0 0 8px 0;
      font-size: 18px;
      line-height: 1.5;
      color: #0f172a;
    }
    p.sub {
      margin: 0 0 16px 0;
      font-size: 12px;
      line-height: 1.8;
      color: #475569;
    }
    .meta {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 12px 14px;
      margin-bottom: 16px;
      font-size: 12px;
      line-height: 1.9;
    }
    .meta div { display: flex; justify-content: space-between; gap: 10px; }
    .meta span.k { color: #64748b; }
    .meta span.v { font-weight: 700; color: #0f172a; word-break: break-all; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; direction: ltr; unicode-bidi: embed; }
    .err {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
      border-radius: 12px;
      padding: 10px 12px;
      font-size: 12px;
      font-weight: 700;
      margin-bottom: 14px;
      line-height: 1.6;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 700;
      color: #334155;
      margin-bottom: 6px;
    }
    input[type="text"], input[type="password"] {
      width: 100%;
      padding: 11px 12px;
      border-radius: 12px;
      border: 1px solid #cbd5e1;
      font-size: 13px;
      margin-bottom: 12px;
      outline: none;
      direction: ltr;
      text-align: left;
    }
    input:focus {
      border-color: #059669;
      box-shadow: 0 0 0 3px rgba(5,150,105,0.15);
    }
    .actions {
      display: flex;
      gap: 10px;
      margin-top: 8px;
    }
    button {
      flex: 1;
      border: none;
      border-radius: 12px;
      padding: 12px 14px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-primary {
      background: #059669;
      color: #fff;
    }
    .btn-primary:hover { background: #047857; }
    .btn-cancel {
      background: #f1f5f9;
      color: #334155;
      flex: 0.55;
    }
    .btn-cancel:hover { background: #e2e8f0; }
    .warn {
      margin-top: 14px;
      font-size: 11px;
      line-height: 1.7;
      color: #92400e;
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 10px;
      padding: 9px 11px;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">OAuth 2.0 + PKCE • اتصال امن واتساپ خرید</div>
    <h1>تأیید اتصال واتساپ خرید به ایجنت خارجی</h1>
    <p class="sub">برنامه زیر درخواست اتصال به سرور MCP خط اختصاصی واتساپ خرید را دارد. برای تأیید، نام کاربری و رمز عبور مدیر سیستم یا کاربر مجازِ صاحب این خط را وارد کنید.</p>

    <div class="meta">
      <div><span class="k">برنامه درخواست‌کننده:</span><span class="v">${escapeHtml(clientLabel)}</span></div>
      <div><span class="k">خط واتساپ متصل:</span><span class="v">${escapeHtml(lineDisplay)}</span></div>
      <div><span class="k">آدرس بازگشت (Redirect):</span><span class="v mono">${escapeHtml(redirectHost)}</span></div>
      <div><span class="k">سطح دسترسی:</span><span class="v">${escapeHtml(scopeLabel)}</span></div>
      <div><span class="k">شناسه Scope:</span><span class="v mono">${escapeHtml(oauthScope)}</span></div>
      <div><span class="k">سهمیه روزانه:</span><span class="v">${escapeHtml(dailyQuota)} پیام</span></div>
    </div>

    ${errorHtml}

    <form method="POST" action="/api/public/purchase-whatsapp/oauth/authorize" autocomplete="off">
      <input type="hidden" name="csrfToken" value="${escapeHtml(csrfToken)}" />
      <label for="username">نام کاربری (مدیر یا صاحب خط)</label>
      <input id="username" name="username" type="text" required autocomplete="username" placeholder="username" />
      <label for="password">رمز عبور</label>
      <input id="password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••" />
      <div class="actions">
        <button class="btn-primary" type="submit" name="decision" value="approve">تأیید و اتصال امن</button>
        <button class="btn-cancel" type="submit" name="decision" value="deny" formnovalidate>انصراف</button>
      </div>
    </form>

    <div class="warn">
      تمام پیام‌های ارسالی از طریق این اتصال همچنان از صف ضد بن، محدودیت سقف، لیست مجاز و لاگ ممیزی عبور می‌کنند و هر لحظه از پنل قابل لغو هستند.
    </div>
  </main>
</body>
</html>`;
}

export function renderErrorPageHtml(message) {
    return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>خطا در احراز هویت OAuth</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; background: #0f172a; font-family: Tahoma, system-ui, sans-serif; color: #0f172a; }
    .box { max-width: 440px; width: 100%; background: #fff; border-radius: 18px; padding: 26px; box-shadow: 0 20px 50px rgba(0,0,0,0.4); }
    h1 { margin: 0 0 10px 0; font-size: 17px; color: #b91c1c; }
    p { margin: 0; font-size: 13px; line-height: 1.8; color: #334155; }
  </style>
</head>
<body>
  <div class="box">
    <h1>امکان تکمیل اتصال وجود ندارد</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

export async function handleAuthorizeSubmit(body = {}, getDbFn, ip = 'unknown', isAuthorizedUserFn = null) {
    const csrfPayload = verifyCsrfToken(body.csrfToken);
    if (!csrfPayload) {
        return { ok: false, kind: 'html', status: 400, error: 'نشست تأیید منقضی شده یا نامعتبر است. لطفاً مجدداً از داخل Gemini روی اتصال کلیک کنید.' };
    }

    const client = getOAuthClientById(csrfPayload.clientId);
    if (!client) {
        return { ok: false, kind: 'html', status: 400, error: 'این کلاینت OAuth لغو شده یا یافت نشد.' };
    }

    const redirectCheck = validateRedirectUri(csrfPayload.redirectUri, client);
    if (!redirectCheck.ok) {
        return { ok: false, kind: 'html', status: 400, error: redirectCheck.error };
    }

    const decision = String(body.decision || '').trim().toLowerCase();
    if (decision === 'deny') {
        const denyUrl = new URL(redirectCheck.uri);
        denyUrl.searchParams.set('error', 'access_denied');
        denyUrl.searchParams.set('error_description', 'User denied access');
        if (csrfPayload.state) denyUrl.searchParams.set('state', csrfPayload.state);
        return { ok: true, redirectUrl: denyUrl.toString() };
    }

    if (!checkRateLimit(ip)) {
        return {
            ok: false,
            kind: 'retry',
            status: 429,
            client,
            redirectHost: redirectCheck.host,
            oauthScope: csrfPayload.oauthScope,
            internalScope: csrfPayload.internalScope,
            csrfToken: signCsrfPayload({ ...csrfPayload, issuedAt: Date.now() }),
            error: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً ۵ دقیقه صبر کنید.'
        };
    }

    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const db = getDbFn ? getDbFn() : null;
    const users = Array.isArray(db?.users) ? db.users : [];
    const matchedUser = users.find((u) => String(u.username || '').trim().toLowerCase() === username.toLowerCase());

    if (!matchedUser || matchedUser.isActive === false) {
        recordAuthFailure(ip);
        return {
            ok: false,
            kind: 'retry',
            status: 401,
            client,
            redirectHost: redirectCheck.host,
            oauthScope: csrfPayload.oauthScope,
            internalScope: csrfPayload.internalScope,
            csrfToken: signCsrfPayload({ ...csrfPayload, issuedAt: Date.now() }),
            error: 'نام کاربری یا رمز عبور اشتباه است.'
        };
    }

    const pwCheck = await securityService.verifyPasswordAsync(password, matchedUser.password);
    if (!pwCheck || !pwCheck.valid) {
        recordAuthFailure(ip);
        return {
            ok: false,
            kind: 'retry',
            status: 401,
            client,
            redirectHost: redirectCheck.host,
            oauthScope: csrfPayload.oauthScope,
            internalScope: csrfPayload.internalScope,
            csrfToken: signCsrfPayload({ ...csrfPayload, issuedAt: Date.now() }),
            error: 'نام کاربری یا رمز عبور اشتباه است.'
        };
    }

    const isAdmin = securityService.isAdminUser(matchedUser);
    const hasAuthorizedAccess = typeof isAuthorizedUserFn === 'function'
        ? Boolean(isAuthorizedUserFn(matchedUser, client.lineId || ''))
        : false;
    // Allow approval if:
    // 1) System Admin, OR
    // 2) Client is bound to a specific lineId and this user is authorized for that exact line (even when Admin created the OAuth client on their behalf!), OR
    // 3) Client has no fixed lineId and this user is the client owner with Purchasing WhatsApp access.
    const isAuthorizedForThisClient = client.lineId
        ? hasAuthorizedAccess
        : (String(matchedUser.id) === String(client.ownerUserId) && hasAuthorizedAccess);

    if (!isAdmin && !isAuthorizedForThisClient) {
        recordAuthFailure(ip);
        const lineHint = client.lineId
            ? ` این کلاینت به خط «${client.lineId}» متصل است؛ مدیر باید این خط را در پنل واتساپ خرید به حساب شما اختصاص دهد یا برای خط خودتان کلاینت بسازید.`
            : ' لطفاً مطمئن شوید خط واتساپ اختصاصی شما در پنل مدیر تنظیم شده باشد.';
        return {
            ok: false,
            kind: 'retry',
            status: 403,
            client,
            redirectHost: redirectCheck.host,
            oauthScope: csrfPayload.oauthScope,
            internalScope: csrfPayload.internalScope,
            csrfToken: signCsrfPayload({ ...csrfPayload, issuedAt: Date.now() }),
            error: `فقط مدیر سیستم یا کاربر مجازِ صاحب این خط واتساپ اجازه تأیید اتصال را دارد.${lineHint}`
        };
    }

    const store = loadOAuthStore();
    pruneEphemeral(store);
    const rawCode = `${OAUTH_CODE_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const now = Date.now();
    store.authCodes.push({
        codeHash: sha256Hex(rawCode),
        clientId: client.clientId,
        redirectUri: redirectCheck.uri,
        codeChallenge: csrfPayload.codeChallenge || '',
        codeChallengeMethod: csrfPayload.codeChallengeMethod || '',
        internalScope: csrfPayload.internalScope,
        oauthScope: csrfPayload.oauthScope,
        ownerUserId: String(matchedUser.id),
        ownerName: String(matchedUser.fullName || matchedUser.username || 'مدیر سیستم'),
        createdAt: now,
        expiresAt: now + AUTH_CODE_TTL_MS
    });
    saveOAuthStore();

    const okUrl = new URL(redirectCheck.uri);
    okUrl.searchParams.set('code', rawCode);
    if (csrfPayload.state) okUrl.searchParams.set('state', csrfPayload.state);
    return {
        ok: true,
        redirectUrl: okUrl.toString(),
        actor: matchedUser,
        clientLabel: client.label
    };
}

export function handleTokenRequest(req, getDbFn, isAuthorizedUserFn = null) {
    const ip = String(req?.ip || req?.socket?.remoteAddress || 'unknown');
    if (!checkRateLimit(ip)) {
        return { status: 429, body: { error: 'temporarily_unavailable', error_description: 'Too many failed attempts' } };
    }

    const creds = extractBasicOrBodyClientAuth(req);
    const client = verifyClientCredentials(creds.clientId, creds.clientSecret);
    if (!client) {
        recordAuthFailure(ip);
        return { status: 401, body: { error: 'invalid_client', error_description: 'Invalid OAuth client credentials' } };
    }

    const body = req?.body || {};
    const grantType = String(body.grant_type || '').trim();
    const store = loadOAuthStore();
    pruneEphemeral(store);
    const now = Date.now();

    if (grantType === 'authorization_code') {
        const rawCode = String(body.code || '').trim();
        const redirectUri = String(body.redirect_uri || '').trim();
        const codeVerifier = String(body.code_verifier || '').trim();

        if (!rawCode) {
            return { status: 400, body: { error: 'invalid_request', error_description: 'Missing authorization code' } };
        }

        const codeHash = sha256Hex(rawCode);
        const idx = store.authCodes.findIndex((c) => timingSafeHexEqual(c.codeHash, codeHash));
        if (idx === -1) {
            recordAuthFailure(ip);
            return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid or already used authorization code' } };
        }

        // Single-use atomic removal before any further checks
        const [codeRec] = store.authCodes.splice(idx, 1);
        saveOAuthStore();

        if (Number(codeRec.expiresAt) <= now) {
            return { status: 400, body: { error: 'invalid_grant', error_description: 'Authorization code expired' } };
        }
        if (codeRec.clientId !== client.clientId) {
            return { status: 400, body: { error: 'invalid_grant', error_description: 'Authorization code does not belong to this client' } };
        }
        if (redirectUri && redirectUri !== codeRec.redirectUri) {
            return { status: 400, body: { error: 'invalid_grant', error_description: 'redirect_uri mismatch' } };
        }

        // PKCE S256 check
        if (codeRec.codeChallenge) {
            if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) {
                return { status: 400, body: { error: 'invalid_grant', error_description: 'Valid PKCE code_verifier is required' } };
            }
            const computed = sha256Base64Url(codeVerifier);
            if (!timingSafeStringEqual(computed, codeRec.codeChallenge)) {
                recordAuthFailure(ip);
                return { status: 400, body: { error: 'invalid_grant', error_description: 'PKCE verification failed' } };
            }
        }

        const accessToken = `${OAUTH_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
        const refreshToken = `${OAUTH_REFRESH_PREFIX}${crypto.randomBytes(28).toString('base64url')}`;
        const tokenRecord = {
            id: `oat_${crypto.randomBytes(8).toString('hex')}`,
            clientId: client.clientId,
            accessHash: sha256Hex(accessToken),
            refreshHash: sha256Hex(refreshToken),
            internalScope: codeRec.internalScope,
            oauthScope: codeRec.oauthScope,
            ownerUserId: codeRec.ownerUserId,
            ownerName: codeRec.ownerName,
            createdAt: new Date(now).toISOString(),
            accessExpiresAt: now + ACCESS_TOKEN_TTL_MS,
            refreshExpiresAt: now + REFRESH_TOKEN_TTL_MS,
            revokedAt: null,
            lastUsedAt: null
        };
        store.tokens.push(tokenRecord);
        client.lastUsedAt = new Date(now).toISOString();
        saveOAuthStore();

        return {
            status: 200,
            body: {
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
                refresh_token: refreshToken,
                scope: codeRec.oauthScope
            }
        };
    }

    if (grantType === 'refresh_token') {
        const rawRefresh = String(body.refresh_token || '').trim();
        if (!rawRefresh || !rawRefresh.startsWith(OAUTH_REFRESH_PREFIX)) {
            return { status: 400, body: { error: 'invalid_request', error_description: 'Missing or invalid refresh_token' } };
        }
        const refreshHash = sha256Hex(rawRefresh);
        const tokenRec = store.tokens.find(
            (t) => !t.revokedAt && t.clientId === client.clientId && timingSafeHexEqual(t.refreshHash, refreshHash)
        );
        if (!tokenRec || Number(tokenRec.refreshExpiresAt) <= now) {
            recordAuthFailure(ip);
            return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid or expired refresh_token' } };
        }

        const db = getDbFn ? getDbFn() : null;
        if (Array.isArray(db?.users) && db.users.length > 0) {
            const owner = db.users.find((u) => String(u.id) === String(tokenRec.ownerUserId));
            const stillPermitted = owner && owner.isActive !== false && (
                securityService.isAdminUser(owner) ||
                (typeof isAuthorizedUserFn === 'function' && Boolean(isAuthorizedUserFn(owner, client.lineId || '')))
            );
            if (!stillPermitted) {
                tokenRec.revokedAt = new Date(now).toISOString();
                saveOAuthStore();
                return { status: 400, body: { error: 'invalid_grant', error_description: 'Owner is no longer authorized' } };
            }
        }

        // Rotate both access and refresh tokens
        const newAccess = `${OAUTH_TOKEN_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
        const newRefresh = `${OAUTH_REFRESH_PREFIX}${crypto.randomBytes(28).toString('base64url')}`;
        tokenRec.accessHash = sha256Hex(newAccess);
        tokenRec.refreshHash = sha256Hex(newRefresh);
        tokenRec.accessExpiresAt = now + ACCESS_TOKEN_TTL_MS;
        tokenRec.refreshExpiresAt = now + REFRESH_TOKEN_TTL_MS;
        tokenRec.lastUsedAt = new Date(now).toISOString();
        client.lastUsedAt = new Date(now).toISOString();
        saveOAuthStore();

        return {
            status: 200,
            body: {
                access_token: newAccess,
                token_type: 'Bearer',
                expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
                refresh_token: newRefresh,
                scope: tokenRec.oauthScope
            }
        };
    }

    return { status: 400, body: { error: 'unsupported_grant_type', error_description: 'Supported grants: authorization_code, refresh_token' } };
}

export function handleRevokeRequest(req) {
    const body = req?.body || {};
    const rawToken = String(body.token || '').trim();
    if (!rawToken) return { status: 200, body: {} };

    const creds = extractBasicOrBodyClientAuth(req);
    const client = creds.clientId ? verifyClientCredentials(creds.clientId, creds.clientSecret) : null;
    if (creds.clientId && !client) {
        return { status: 401, body: { error: 'invalid_client' } };
    }

    const tokenHash = sha256Hex(rawToken);
    const store = loadOAuthStore();
    const nowIso = new Date().toISOString();
    let changed = false;
    for (const t of store.tokens) {
        if (t.revokedAt) continue;
        if (client && t.clientId !== client.clientId) continue;
        if (timingSafeHexEqual(t.accessHash, tokenHash) || timingSafeHexEqual(t.refreshHash, tokenHash)) {
            t.revokedAt = nowIso;
            changed = true;
        }
    }
    if (changed) saveOAuthStore();
    return { status: 200, body: {} };
}

export function verifyOAuthAccessToken(rawToken, getDbFn, isAuthorizedUserFn = null) {
    const token = String(rawToken || '').trim();
    if (!token || !token.startsWith(OAUTH_TOKEN_PREFIX)) {
        return { ok: false, status: 401, error: 'توکن OAuth معتبر نیست.' };
    }
    const store = loadOAuthStore();
    const now = Date.now();
    const candidateHash = sha256Hex(token);
    const tokenRec = store.tokens.find((t) => !t.revokedAt && timingSafeHexEqual(t.accessHash, candidateHash));
    if (!tokenRec) {
        return { ok: false, status: 401, error: 'توکن OAuth نامعتبر یا لغو شده است.' };
    }
    if (Number(tokenRec.accessExpiresAt) <= now) {
        return { ok: false, status: 401, error: 'اعتبار توکن OAuth به پایان رسیده است. لطفاً refresh_token ارسال کنید.' };
    }
    const client = store.clients.find((c) => c.clientId === tokenRec.clientId && c.enabled);
    if (!client) {
        return { ok: false, status: 401, error: 'کلاینت OAuth این اتصال لغو شده است.' };
    }

    const db = getDbFn ? getDbFn() : null;
    let owner = null;
    if (Array.isArray(db?.users) && db.users.length > 0) {
        owner = db.users.find((u) => String(u.id) === String(tokenRec.ownerUserId)) || null;
        const stillPermitted = owner && owner.isActive !== false && (
            securityService.isAdminUser(owner) ||
            (typeof isAuthorizedUserFn === 'function' && Boolean(isAuthorizedUserFn(owner, client.lineId || '')))
        );
        if (!stillPermitted) {
            return { ok: false, status: 403, error: 'دسترسی صاحب این اتصال OAuth لغو شده است.' };
        }
    }

    tokenRec.lastUsedAt = new Date(now).toISOString();
    client.lastUsedAt = new Date(now).toISOString();
    client.sentTimestamps = pruneTimestamps(client.sentTimestamps, 24 * 60 * 60 * 1000);
    saveOAuthStore();

    return {
        ok: true,
        owner,
        apiKeyRecord: {
            id: `oauth:${client.clientId}`,
            clientId: client.clientId,
            isOAuth: true,
            label: `${client.label} (OAuth)`,
            last4: client.secretLast4,
            lineId: VALID_LINE_IDS.includes(client.lineId) ? client.lineId : '',
            scope: tokenRec.internalScope,
            ownerUserId: tokenRec.ownerUserId,
            ownerName: tokenRec.ownerName,
            dailyQuota: client.dailyQuota,
            sentTimestamps: client.sentTimestamps
        }
    };
}

export function recordOAuthClientSend(clientId) {
    const cid = String(clientId || '').trim();
    if (!cid) return;
    const store = loadOAuthStore();
    const client = store.clients.find((c) => c.clientId === cid);
    if (!client) return;
    client.sentTimestamps = pruneTimestamps(client.sentTimestamps, 24 * 60 * 60 * 1000);
    client.sentTimestamps.push(Date.now());
    saveOAuthStore();
}
