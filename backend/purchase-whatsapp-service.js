import '../patch-dependencies.js';
import wwebjs from 'whatsapp-web.js';
import QRCodeLib from 'qrcode';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import v8 from 'v8';
import puppeteer from 'puppeteer';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import * as securityService from './security-service.js';
import { validateExternalMcpUrl } from './purchase-mcp-service.js';

const requireCjs = createRequire(import.meta.url);
const resolveWwebConstructors = () => {
    const candidates = [wwebjs, wwebjs?.default];
    try {
        const cjsMod = requireCjs('whatsapp-web.js');
        if (cjsMod) candidates.push(cjsMod, cjsMod.default);
    } catch {}
    let resolvedClient = null;
    let resolvedLocalAuth = null;
    let resolvedMessageMedia = null;
    for (const c of candidates) {
        if (!c || typeof c !== 'object') continue;
        if (typeof resolvedClient !== 'function') {
            const cl = typeof c.Client === 'function' ? c.Client : (typeof c.Client?.default === 'function' ? c.Client.default : null);
            if (cl) resolvedClient = cl;
        }
        if (typeof resolvedLocalAuth !== 'function') {
            const la = typeof c.LocalAuth === 'function' ? c.LocalAuth : (typeof c.LocalAuth?.default === 'function' ? c.LocalAuth.default : null);
            if (la) resolvedLocalAuth = la;
        }
        if (typeof resolvedMessageMedia !== 'function') {
            const mm = typeof c.MessageMedia === 'function' ? c.MessageMedia : (typeof c.MessageMedia?.default === 'function' ? c.MessageMedia.default : null);
            if (mm) resolvedMessageMedia = mm;
        }
    }
    return {
        Client: resolvedClient,
        LocalAuth: resolvedLocalAuth,
        MessageMedia: resolvedMessageMedia
    };
};

let { Client, LocalAuth, MessageMedia } = resolveWwebConstructors();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Completely isolated directory & clientId — intentionally avoids "wauth" substring
// so Dispatch WhatsApp's cleanSessionLocks() can NEVER kill this Purchasing session's Chrome process.
const DATA_ROOT = process.env.DELKAM_DATA_DIR
    ? path.resolve(process.env.DELKAM_DATA_DIR)
    : path.join(__dirname, '..');
const PURCHASE_WA_AUTH_DIR = path.join(DATA_ROOT, 'purchase_wa_auth');
const PURCHASE_WA_CLIENT_ID = 'purchase_line_session';
const PURCHASE_WA_SESSION_FOLDER = `session-${PURCHASE_WA_CLIENT_ID}`;
const STORE_DIR = path.join(DATA_ROOT, 'purchase_wa_data');
const STORE_FILE = path.join(STORE_DIR, 'store.json');

const MAX_ALLOWED_NON_ADMIN_USERS = 3;
const MAX_QUEUE_DEPTH = 25;
const MAX_AUDIT_LOGS = 300;
const MAX_REPLIES = 200;
const MAX_DEDUP_ENTRIES = 1000;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const ALLOWED_MEDIA_MIMES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf'
]);
const BOOT_HEAP_LIMIT_BYTES = 1750 * 1024 * 1024;

// Brute-force guard for invalid API keys on /api/public/purchase-whatsapp/v1/*
const AUTH_FAIL_WINDOW_MS = 5 * 60 * 1000;
const AUTH_FAIL_MAX = 20;
const authFailuresByIp = new Map();

let client = null;
let isReady = false;
let isInitializing = false;
let qrRaw = null;
let qrDataUrl = null;
let clientInfo = null;
let lastError = null;
let connectedAt = null;
let disconnectedAt = null;
let lastChromePath = null;
let activeProxyConfig = null;
let sendWorkerRunning = false;
let lastSentTimestamp = 0;

const sendQueue = []; // { jobId, payload, sourceInfo, resolve }
const jobStatusMap = new Map(); // jobId -> status record (bounded)
const MAX_JOB_CACHE = 400;

let storeCache = null;

function defaultStore() {
    return {
        config: {
            registeredPhone: '',
            proxyUrl: '',
            allowedUserIds: [],
            paused: false,
            dryRunMode: false,
            allowlistMode: 'off', // 'off' | 'warn' | 'strict'
            approvedSupplierPhones: [],
            antiBan: {
                minDelaySec: 12,
                jitterSec: 13,
                maxPerMinute: 3,
                maxPerHour: 18,
                maxPerDay: 60,
                recipientCooldownSec: 120,
                duplicateWindowMin: 30,
                businessHoursEnabled: true,
                businessStartHour: 8,
                businessEndHour: 21
            }
        },
        apiKeys: [], // { id, label, keyHash, keyPrefix, last4, ownerUserId, ownerName, scope, dailyQuota, enabled, createdAt, expiresAt, lastUsedAt, sentTimestamps: [] }
        userAgentProfiles: {}, // userId -> { preferredClient, agentLabel, externalMcpUrl, updatedAt }
        sentTimestamps: [], // epoch ms for global rate-limit counters
        recipientLastSent: {}, // normalizedPhone -> epoch ms
        recentDedup: [], // { hash, at }
        auditLogs: [], // newest first
        incomingReplies: [] // newest first
    };
}

function clampInt(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

function toEnglishDigits(str) {
    if (!str) return '';
    return String(str)
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function normalizePhoneForDisplay(rawPhone) {
    if (!rawPhone) return '';
    let digits = toEnglishDigits(rawPhone).replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0098') && digits.length === 14) {
        digits = '0' + digits.slice(4);
    } else if (digits.startsWith('989') && digits.length === 12) {
        digits = '0' + digits.slice(2);
    } else if (digits.startsWith('9') && digits.length === 10) {
        digits = '0' + digits;
    }
    return digits;
}

export function normalizePhoneForWhatsApp(rawPhone) {
    if (!rawPhone || typeof rawPhone !== 'string') return null;
    const trimmed = toEnglishDigits(rawPhone).trim();
    if (/@g\.us|@broadcast|@newsletter|status@/i.test(trimmed)) {
        return null; // Strictly 1-to-1 supplier numbers only
    }
    let digits = trimmed.replace(/@c\.us$/i, '').replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('09') && digits.length === 11) {
        digits = '98' + digits.slice(1);
    } else if (digits.startsWith('9') && digits.length === 10) {
        digits = '98' + digits;
    } else if (digits.startsWith('0') && digits.length >= 10) {
        // Reject Iranian local landlines (021, 031, 024, etc.) and malformed 09 mobiles
        if (/^0[1-8]/.test(digits)) return null;
        if (digits.startsWith('09') && digits.length !== 11) return null;
    }
    if (digits.length < 10 || digits.length > 15) return null;
    return digits;
}

export function isPlaceholderOrSequentialPhone(rawPhone) {
    const waDigits = normalizePhoneForWhatsApp(rawPhone);
    if (!waDigits) return true;
    const tail = waDigits.slice(-9);
    if (/^(\d)\1{6,}$/.test(tail)) return true; // repeated single digit
    const knownFake = ['123456789', '987654321', '123456780', '000000000', '111111111', '222222222', '333333333', '1234567'];
    if (knownFake.some((p) => waDigits.endsWith(p))) return true;
    return false;
}

export function buildPersonalizedSupplierRfq({ supplierName = '', requestNumber = '', items = [], additionalNotes = '', variantIndex = 0 } = {}) {
    const greetings = [
        'با سلام و احترام',
        'سلام و وقت بخیر',
        'با عرض سلام و ادب',
        'سلام، خداقوت و احترام'
    ];
    const openers = [
        'واحد تدارکات و بازرگانی جهت تأمین اقلام زیر نیازمند استعلام قیمت و پیش‌فاکتور رسمی می‌باشد:',
        'احتراماً در خصوص تأمین اقلام درخواست خرید زیر، لطفاً موجودی و قیمت همکاری خود را اعلام فرمایید:',
        'پیرو نیاز فنی خط تولید، خواهشمند است قیمت، موجودی و شرایط فروش اقلام زیر را ارسال کنید:',
        'جهت خرید اقلام زیر از مجموعه شما استعلام قیمت داریم؛ لطفاً پیش‌فاکتور یا قیمت به‌روز را اعلام بفرمایید:'
    ];
    const closers = [
        'لطفاً زمان تحویل و شرایط پرداخت را نیز ذکر فرمایید. با سپاس',
        'سپاسگزار خواهیم بود در صورت موجودی، مدت اعتبار قیمت و زمان تحویل را بفرمایید.',
        'ممنون می‌شویم همراه قیمت، شرایط تسویه و زمان ارسال را هم اعلام کنید.',
        'پیشاپیش از همکاری و پاسخ‌گویی شما سپاسگزاریم.'
    ];

    const g = greetings[Math.abs(variantIndex) % greetings.length];
    const o = openers[Math.abs(variantIndex) % openers.length];
    const c = closers[Math.abs(variantIndex) % closers.length];
    const cleanVendor = sanitizeMessageText(String(supplierName || '')).slice(0, 70);
    const cleanRef = sanitizeMessageText(String(requestNumber || '')).slice(0, 40);

    const lines = [
        cleanVendor ? `${g} خدمت ${cleanVendor}،` : `${g}،`,
        cleanRef ? `شماره استعلام: ${cleanRef}` : '',
        o,
        ''
    ].filter((l, i) => i === 3 || l !== '');

    const safeItems = Array.isArray(items) ? items.slice(0, 8) : [];
    safeItems.forEach((it, idx) => {
        const name = sanitizeMessageText(String(it?.itemName || '')).slice(0, 120);
        if (!name) return;
        const qty = it?.quantity ? `${it.quantity} ${sanitizeMessageText(String(it.unit || 'عدد')).slice(0, 25)}` : '';
        const spec = sanitizeMessageText(String(it?.specifications || '')).slice(0, 140);
        const code = sanitizeMessageText(String(it?.itemCode || '')).slice(0, 40);
        let row = `${idx + 1}. ${name}`;
        if (qty) row += ` — مقدار: ${qty}`;
        if (spec) row += ` (${spec})`;
        if (code) row += ` [کد: ${code}]`;
        lines.push(row);
    });

    const notes = sanitizeMessageText(String(additionalNotes || '')).slice(0, 240);
    if (notes) {
        lines.push('', `توضیحات تکمیلی: ${notes}`);
    }
    lines.push('', c);
    return lines.join('\n').trim().slice(0, MAX_MESSAGE_LENGTH);
}

function sanitizeMessageText(rawText) {
    if (typeof rawText !== 'string') return '';
    return rawText
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
}

function sha256Hex(value) {
    return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function timingSafeHexEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    } catch {
        return false;
    }
}

function ensureStoreDir() {
    if (!fs.existsSync(STORE_DIR)) {
        fs.mkdirSync(STORE_DIR, { recursive: true });
    }
}

function loadStore() {
    if (storeCache) return storeCache;
    ensureStoreDir();
    const base = defaultStore();
    if (fs.existsSync(STORE_FILE)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                storeCache = {
                    ...base,
                    ...parsed,
                    config: {
                        ...base.config,
                        ...(parsed.config || {}),
                        antiBan: {
                            ...base.config.antiBan,
                            ...(parsed.config?.antiBan || {})
                        }
                    },
                    apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
                    sentTimestamps: Array.isArray(parsed.sentTimestamps) ? parsed.sentTimestamps : [],
                    recipientLastSent: parsed.recipientLastSent && typeof parsed.recipientLastSent === 'object' ? parsed.recipientLastSent : {},
                    recentDedup: Array.isArray(parsed.recentDedup) ? parsed.recentDedup : [],
                    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
                    incomingReplies: Array.isArray(parsed.incomingReplies) ? parsed.incomingReplies : []
                };
                return storeCache;
            }
        } catch (err) {
            console.error('[PurchaseWA] Store parse error, preserving backup:', err.message);
            try {
                fs.copyFileSync(STORE_FILE, `${STORE_FILE}.corrupt.${Date.now()}.bak`);
            } catch {}
        }
    }
    storeCache = base;
    saveStore();
    return storeCache;
}

function saveStore() {
    if (!storeCache) return;
    ensureStoreDir();
    const tmpFile = `${STORE_FILE}.tmp`;
    const serialized = JSON.stringify(storeCache, null, 2);
    fs.writeFileSync(tmpFile, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, STORE_FILE);
}

function pruneTimestamps(list, maxAgeMs = 25 * 60 * 60 * 1000) {
    const cutoff = Date.now() - maxAgeMs;
    return Array.isArray(list) ? list.filter((t) => Number.isFinite(t) && t >= cutoff) : [];
}

function appendAuditLog(entry) {
    const store = loadStore();
    const now = new Date();
    const item = {
        id: crypto.randomBytes(6).toString('hex'),
        timestamp: now.toISOString(),
        timeStr: `${now.toLocaleTimeString('fa-IR', { hour12: false, timeZone: 'Asia/Tehran' })} - ${now.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
        ...entry
    };
    store.auditLogs.unshift(item);
    if (store.auditLogs.length > MAX_AUDIT_LOGS) {
        store.auditLogs.length = MAX_AUDIT_LOGS;
    }
    saveStore();
    return item;
}

function setJobStatus(jobId, data) {
    jobStatusMap.set(jobId, { ...jobStatusMap.get(jobId), ...data, jobId, updatedAt: new Date().toISOString() });
    if (jobStatusMap.size > MAX_JOB_CACHE) {
        const firstKey = jobStatusMap.keys().next().value;
        if (firstKey) jobStatusMap.delete(firstKey);
    }
}

export function isPurchaseWaAdmin(user) {
    return securityService.isAdminUser(user);
}

export function hasPurchaseWaAccess(user) {
    if (!user || !user.id) return false;
    if (securityService.isAdminUser(user)) return true;
    const store = loadStore();
    const allowed = Array.isArray(store.config.allowedUserIds) ? store.config.allowedUserIds : [];
    return allowed.includes(String(user.id));
}

export function getAccessSummary(user) {
    if (!user || !user.id) {
        return { allowed: false, isAdmin: false };
    }
    const isAdmin = isPurchaseWaAdmin(user);
    const allowed = hasPurchaseWaAccess(user);
    if (!allowed) {
        return { allowed: false, isAdmin: false };
    }
    const store = loadStore();
    const quota = computeQuotaSnapshot(store);
    return {
        allowed: true,
        isAdmin,
        waReady: Boolean(isReady),
        waInitializing: Boolean(isInitializing),
        waHasQr: Boolean(!isReady && qrRaw),
        dryRunMode: Boolean(store.config.dryRunMode),
        paused: Boolean(store.config.paused),
        remainingDay: quota.remainingDay
    };
}

export function normalizeProxyUrl(rawProxy) {
    if (rawProxy == null) return '';
    const trimmed = String(rawProxy).trim();
    if (!trimmed) return '';
    if (/[\s\u0000-\u001F\u007F"'`;\\]/.test(trimmed) || trimmed.startsWith('-')) {
        throw new Error('آدرس پروکسی نامعتبر است (نباید فاصله یا کاراکتر غیرمجاز داشته باشد).');
    }
    const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
    const withScheme = hasExplicitScheme ? trimmed : `http://${trimmed}`;
    let parsed;
    try {
        parsed = new URL(withScheme);
    } catch {
        throw new Error('فرمت آدرس پروکسی نامعتبر است. مثال صحیح: http://127.0.0.1:7890 یا socks5://127.0.0.1:10808');
    }
    if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) {
        throw new Error('پروتکل پروکسی فقط باید http، https یا socks5 باشد.');
    }
    if (!parsed.hostname) {
        throw new Error('نام میزبان یا IP پروکسی مشخص نشده است.');
    }
    if (parsed.port) {
        const portNum = Number(parsed.port);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
            throw new Error('شماره پورت پروکسی نامعتبر است (باید بین ۱ تا ۶۵۵۳۵ باشد).');
        }
    }
    return withScheme;
}

export function maskProxyForClient(proxyStr) {
    if (!proxyStr || typeof proxyStr !== 'string') return '';
    try {
        const withScheme = /^(https?|socks5h?):\/\//i.test(proxyStr.trim()) ? proxyStr.trim() : `http://${proxyStr.trim()}`;
        const parsed = new URL(withScheme);
        const portPart = parsed.port ? `:${parsed.port}` : '';
        if (parsed.username || parsed.password) {
            return `${parsed.protocol}//***:***@${parsed.hostname}${portPart}`;
        }
        return `${parsed.protocol}//${parsed.hostname}${portPart}`;
    } catch {
        return '';
    }
}

export function resolvePurchaseWaProxy(db = null, configProxy = '') {
    const candidates = [
        { val: process.env.PURCHASE_WHATSAPP_PROXY, source: 'env_purchase' },
        { val: configProxy, source: 'purchase_config' },
        { val: db?.settings?.purchaseWhatsappProxy, source: 'settings_purchase' },
        { val: db?.settings?.whatsappProxy, source: 'settings_whatsapp' },
        { val: db?.settings?.proxyUrl, source: 'settings_proxy' },
        { val: process.env.WHATSAPP_PROXY, source: 'env_whatsapp' },
        { val: process.env.PROXY_URL, source: 'env_proxy' },
        { val: process.env.HTTPS_PROXY, source: 'env_https' },
        { val: process.env.HTTP_PROXY, source: 'env_http' },
        { val: process.env.ALL_PROXY, source: 'env_all' }
    ];
    for (const c of candidates) {
        if (typeof c.val === 'string' && c.val.trim()) {
            try {
                const normalized = normalizeProxyUrl(c.val);
                if (normalized) return { proxy: normalized, source: c.source };
            } catch {
                // Skip invalid candidate and check next fallback
            }
        }
    }
    return { proxy: null, source: null };
}

export function formatPurchaseWaInitError(err, proxyActive = false) {
    const raw = String(err?.message || err || '').slice(0, 400);
    if (/ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_SOCKS_CONNECTION_FAILED/i.test(raw)) {
        return `اتصال به پروکسی سرور ناموفق بود (${raw}). لطفاً مطمئن شوید سرویس پروکسی روی سرور روشن است و آدرس/پورت آن صحیح است.`;
    }
    if (/ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_CONNECTION_REFUSED|ERR_TIMED_OUT|ERR_SSL_PROTOCOL_ERROR/i.test(raw)) {
        return proxyActive
            ? `اتصال به web.whatsapp.com از طریق پروکسی فعلی قطع شد (${raw}). پایداری یا آدرس پروکسی را بررسی کنید.`
            : `ارتباط مستقیم سرور با web.whatsapp.com قطع یا مسدود شد (${raw}). در تب «ضد بن و دسترسی‌ها» آدرس پروکسی فعال سرور (مثلاً http://127.0.0.1:7890 یا socks5://127.0.0.1:10808) را ثبت و مجدداً تلاش کنید.`;
    }
    if (/ERR_NAME_NOT_RESOLVED/i.test(raw)) {
        return `خطای DNS در شناسایی دامنه web.whatsapp.com (${raw}). اینترنت یا پروکسی سرور را بررسی کنید.`;
    }
    if (/Client is not a constructor|WWEBJS_CORRUPTED/i.test(raw)) {
        return 'فایل پکیج whatsapp-web.js روی سرور آسیب دیده یا صفر بایت شده است (احتمالاً به علت کمبود فضای دیسک در گذشته). یک‌بار با manager.bat آپدیت بزنید یا روی سرور پوشه node_modules\\whatsapp-web.js را پاک کرده و npm install اجرا و سرویس را ری‌استارت کنید.';
    }
    return `خطا در راه‌اندازی واتساپ خرید: ${raw}`;
}

function findChromeExecutable() {
    if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
        return process.env.PUPPETEER_EXECUTABLE_PATH;
    }
    try {
        const pPath = puppeteer.executablePath();
        if (pPath && fs.existsSync(pPath)) return pPath;
    } catch {}

    const candidates = process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : null,
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft\\Edge\\Application\\msedge.exe') : null
        ].filter(Boolean)
        : process.platform === 'darwin'
            ? [
                '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
            ]
            : [
                '/usr/bin/google-chrome',
                '/usr/bin/google-chrome-stable',
                '/usr/bin/chromium',
                '/usr/bin/chromium-browser',
                '/snap/bin/chromium'
            ];

    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

export function cleanPurchaseSessionLocks() {
    try {
        if (process.platform === 'win32') {
            const psScript = `Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'chrome|edge' -and $_.CommandLine -like '*${PURCHASE_WA_SESSION_FOLDER}*' } | Stop-Process -Force -ErrorAction SilentlyContinue`;
            try {
                execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', psScript], { stdio: 'ignore', timeout: 5000 });
            } catch {}
        } else {
            try {
                execFileSync('pkill', ['-9', '-f', PURCHASE_WA_SESSION_FOLDER], { stdio: 'ignore', timeout: 5000 });
            } catch {}
        }

        const sessionDir = path.join(PURCHASE_WA_AUTH_DIR, PURCHASE_WA_SESSION_FOLDER);
        if (!fs.existsSync(sessionDir)) return;
        const removeLocks = (dir) => {
            let entries = [];
            try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
            for (const entry of entries) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    removeLocks(full);
                } else {
                    const lower = entry.name.toLowerCase();
                    if (
                        lower.includes('singleton') ||
                        lower === 'devtoolsactiveport' ||
                        lower === 'lockfile' ||
                        lower === 'lock' ||
                        lower.endsWith('.lock')
                    ) {
                        try { fs.unlinkSync(full); } catch {}
                    }
                }
            }
        };
        removeLocks(sessionDir);
    } catch (err) {
        console.warn('[PurchaseWA] cleanPurchaseSessionLocks warning:', err.message);
    }
}

export async function initPurchaseWhatsApp({ getDbFn = null } = {}) {
    if (client && (isReady || isInitializing)) {
        return { started: false, alreadyActive: true };
    }

    // Protect Windows Server from OOM if main Node heap is already critically loaded
    try {
        const heapUsed = v8.getHeapStatistics().used_heap_size;
        if (heapUsed > BOOT_HEAP_LIMIT_BYTES) {
            const msg = 'حافظه سرور در حال حاضر پر است؛ راه‌اندازی واتساپ خرید موقتاً متوقف شد تا سرور پایدار بماند.';
            lastError = msg;
            return { started: false, error: msg };
        }
    } catch {}

    isInitializing = true;
    lastError = null;
    qrRaw = null;
    qrDataUrl = null;

    try {
        if (!fs.existsSync(PURCHASE_WA_AUTH_DIR)) {
            fs.mkdirSync(PURCHASE_WA_AUTH_DIR, { recursive: true });
        }
        cleanPurchaseSessionLocks();

        const puppeteerArgs = [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--no-first-run',
            '--disable-extensions',
            '--renderer-process-limit=1',
            '--disable-features=site-per-process,AudioServiceOutOfProcess,Translate,BackForwardCache',
            '--disable-background-timer-throttling',
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            '--js-flags=--max-old-space-size=512',
            '--no-default-browser-check'
        ];

        let db = null;
        try { db = getDbFn ? getDbFn() : null; } catch {}
        const store = loadStore();
        const resolvedProxy = resolvePurchaseWaProxy(db, store.config.proxyUrl || '');

        if (resolvedProxy.proxy) {
            activeProxyConfig = resolvedProxy.proxy;
            puppeteerArgs.push(`--proxy-server=${resolvedProxy.proxy}`);
            puppeteerArgs.push('--proxy-bypass-list=<-loopback>');
        } else {
            activeProxyConfig = null;
        }

        const executablePath = findChromeExecutable();
        lastChromePath = executablePath;

        const puppeteerConfig = {
            headless: true,
            args: puppeteerArgs,
            authTimeoutMs: 120000,
            takeoverOnConflict: true,
            takeoverTimeoutMs: 0
        };
        if (executablePath) {
            puppeteerConfig.executablePath = executablePath;
        }

        if (typeof Client !== 'function' || typeof LocalAuth !== 'function') {
            ({ Client, LocalAuth, MessageMedia } = resolveWwebConstructors());
        }
        if (typeof Client !== 'function' || typeof LocalAuth !== 'function') {
            throw new Error('WWEBJS_CORRUPTED: Client is not a constructor');
        }

        const instance = new Client({
            authStrategy: new LocalAuth({
                clientId: PURCHASE_WA_CLIENT_ID,
                dataPath: PURCHASE_WA_AUTH_DIR
            }),
            puppeteer: puppeteerConfig,
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
            takeoverOnConflict: true,
            takeoverTimeoutMs: 0,
            webVersionCache: { type: 'none' }
        });

        client = instance;

        instance.on('qr', async (qr) => {
            qrRaw = qr;
            isReady = false;
            try {
                qrDataUrl = await QRCodeLib.toDataURL(qr, { width: 280, margin: 2 });
            } catch {
                qrDataUrl = null;
            }
        });

        instance.on('authenticated', () => {
            qrRaw = null;
            qrDataUrl = null;
            lastError = null;
        });

        instance.on('auth_failure', (msg) => {
            isReady = false;
            isInitializing = false;
            lastError = `خطای احراز هویت واتساپ خرید: ${String(msg || '')}`;
            appendAuditLog({
                direction: 'system',
                status: 'error',
                source: 'system',
                message: lastError
            });
        });

        instance.on('ready', () => {
            isReady = true;
            isInitializing = false;
            qrRaw = null;
            qrDataUrl = null;
            lastError = null;
            connectedAt = new Date().toISOString();
            try {
                const info = instance.info || {};
                clientInfo = {
                    wid: info.wid?._serialized || null,
                    phone: normalizePhoneForDisplay(info.wid?.user || ''),
                    pushname: info.pushname || '',
                    platform: info.platform || ''
                };
            } catch {
                clientInfo = null;
            }
            appendAuditLog({
                direction: 'system',
                status: 'connected',
                source: 'system',
                phone: clientInfo?.phone || '',
                message: 'نشست مستقل واتساپ خرید با موفقیت متصل شد.'
            });
            processSendQueue();
        });

        instance.on('disconnected', (reason) => {
            isReady = false;
            isInitializing = false;
            qrRaw = null;
            qrDataUrl = null;
            clientInfo = null;
            disconnectedAt = new Date().toISOString();
            lastError = `اتصال واتساپ خرید قطع شد: ${String(reason || 'unknown')}`;
            appendAuditLog({
                direction: 'system',
                status: 'disconnected',
                source: 'system',
                message: lastError
            });
        });

        // Record incoming 1-to-1 supplier replies safely (NEVER auto-reply to avoid bot loops/bans)
        instance.on('message', async (msg) => {
            try {
                if (!msg || msg.fromMe) return;
                const from = String(msg.from || '');
                if (!from || from.endsWith('@g.us') || from.includes('broadcast') || from.includes('newsletter') || from === 'status@broadcast') {
                    return;
                }
                const rawUser = from.replace(/@(c\.us|lid)$/i, '');
                const phoneDisplay = normalizePhoneForDisplay(rawUser) || rawUser;
                const body = sanitizeMessageText(msg.body || '').slice(0, 2000);
                if (!body && !msg.hasMedia) return;

                let senderName = '';
                try {
                    const contact = await msg.getContact();
                    senderName = contact?.pushname || contact?.name || '';
                } catch {}

                const store = loadStore();
                const replyRecord = {
                    id: crypto.randomBytes(6).toString('hex'),
                    timestamp: new Date().toISOString(),
                    timeStr: `${new Date().toLocaleTimeString('fa-IR', { hour12: false, timeZone: 'Asia/Tehran' })} - ${new Date().toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
                    phone: phoneDisplay,
                    waPhone: normalizePhoneForWhatsApp(rawUser) || rawUser,
                    senderName: String(senderName || '').slice(0, 120),
                    message: body || '[پیام رسانه‌ای / فایل دریافتی]',
                    hasMedia: Boolean(msg.hasMedia)
                };
                store.incomingReplies.unshift(replyRecord);
                if (store.incomingReplies.length > MAX_REPLIES) {
                    store.incomingReplies.length = MAX_REPLIES;
                }
                saveStore();
            } catch (err) {
                console.warn('[PurchaseWA] Incoming message record warning:', err.message);
            }
        });

        instance.initialize().catch((err) => {
            isInitializing = false;
            isReady = false;
            lastError = formatPurchaseWaInitError(err, Boolean(activeProxyConfig));
            console.error('[PurchaseWA] init error:', err);
            client = null;
        });

        return { started: true };
    } catch (err) {
        isInitializing = false;
        isReady = false;
        client = null;
        lastError = formatPurchaseWaInitError(err, Boolean(activeProxyConfig));
        return { started: false, error: lastError };
    }
}

export async function restartPurchaseWhatsApp({ clean = false, getDbFn = null } = {}) {
    try {
        if (client) {
            try { await client.destroy(); } catch {}
            client = null;
        }
        isReady = false;
        isInitializing = false;
        qrRaw = null;
        qrDataUrl = null;
        clientInfo = null;

        cleanPurchaseSessionLocks();
        if (clean) {
            const sessionDir = path.join(PURCHASE_WA_AUTH_DIR, PURCHASE_WA_SESSION_FOLDER);
            if (fs.existsSync(sessionDir)) {
                fs.rmSync(sessionDir, { recursive: true, force: true });
            }
        }
        await new Promise((r) => setTimeout(r, 800));
        return await initPurchaseWhatsApp({ getDbFn });
    } catch (err) {
        lastError = err?.message || String(err);
        return { started: false, error: lastError };
    }
}

export async function logoutPurchaseWhatsApp() {
    try {
        if (client) {
            try { await client.logout(); } catch {}
            try { await client.destroy(); } catch {}
            client = null;
        }
        isReady = false;
        isInitializing = false;
        qrRaw = null;
        qrDataUrl = null;
        clientInfo = null;
        lastError = null;
        cleanPurchaseSessionLocks();
        const sessionDir = path.join(PURCHASE_WA_AUTH_DIR, PURCHASE_WA_SESSION_FOLDER);
        if (fs.existsSync(sessionDir)) {
            fs.rmSync(sessionDir, { recursive: true, force: true });
        }
        appendAuditLog({
            direction: 'system',
            status: 'logout',
            source: 'system',
            message: 'خروج کامل از نشست مستقل واتساپ خرید انجام شد.'
        });
        return { success: true };
    } catch (err) {
        return { success: false, error: err?.message || String(err) };
    }
}

export function hasExistingPurchaseWaSession() {
    try {
        const sessionDir = path.join(PURCHASE_WA_AUTH_DIR, PURCHASE_WA_SESSION_FOLDER);
        if (!fs.existsSync(sessionDir)) return false;
        const defaultDir = path.join(sessionDir, 'Default');
        const localState = path.join(sessionDir, 'Local State');
        return fs.existsSync(defaultDir) || fs.existsSync(localState);
    } catch {
        return false;
    }
}

export async function shutdownPurchaseWhatsAppGracefully() {
    try {
        if (client) {
            const active = client;
            client = null;
            isReady = false;
            isInitializing = false;
            await Promise.race([
                active.destroy(),
                new Promise((resolve) => setTimeout(resolve, 2500))
            ]);
        }
    } catch {}
}

export function updatePurchaseWaConfig(patch = {}, actor = null) {
    const store = loadStore();
    const cfg = store.config;

    if (Object.prototype.hasOwnProperty.call(patch, 'registeredPhone')) {
        cfg.registeredPhone = normalizePhoneForDisplay(patch.registeredPhone || '');
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'proxyUrl')) {
        const rawProxy = String(patch.proxyUrl ?? '').trim();
        if (!rawProxy) {
            cfg.proxyUrl = '';
        } else if (!rawProxy.includes('***')) {
            cfg.proxyUrl = normalizeProxyUrl(rawProxy);
        }
    }
    if (Array.isArray(patch.allowedUserIds)) {
        const cleaned = Array.from(
            new Set(
                patch.allowedUserIds
                    .map((id) => String(id || '').trim())
                    .filter(Boolean)
            )
        ).slice(0, MAX_ALLOWED_NON_ADMIN_USERS);
        cfg.allowedUserIds = cleaned;
    }
    if (typeof patch.paused === 'boolean') {
        cfg.paused = patch.paused;
    }
    if (typeof patch.dryRunMode === 'boolean') {
        cfg.dryRunMode = patch.dryRunMode;
    }
    if (patch.allowlistMode === 'off' || patch.allowlistMode === 'warn' || patch.allowlistMode === 'strict') {
        cfg.allowlistMode = patch.allowlistMode;
    }
    if (Array.isArray(patch.approvedSupplierPhones)) {
        cfg.approvedSupplierPhones = Array.from(
            new Set(
                patch.approvedSupplierPhones
                    .map((p) => normalizePhoneForWhatsApp(String(p || '')))
                    .filter(Boolean)
            )
        ).slice(0, 200);
    }
    if (patch.antiBan && typeof patch.antiBan === 'object') {
        const ab = patch.antiBan;
        cfg.antiBan = {
            minDelaySec: clampInt(ab.minDelaySec, 8, 120, cfg.antiBan.minDelaySec),
            jitterSec: clampInt(ab.jitterSec, 0, 60, cfg.antiBan.jitterSec),
            maxPerMinute: clampInt(ab.maxPerMinute, 1, 6, cfg.antiBan.maxPerMinute),
            maxPerHour: clampInt(ab.maxPerHour, 1, 40, cfg.antiBan.maxPerHour),
            maxPerDay: clampInt(ab.maxPerDay, 1, 150, cfg.antiBan.maxPerDay),
            recipientCooldownSec: clampInt(ab.recipientCooldownSec, 30, 3600, cfg.antiBan.recipientCooldownSec),
            duplicateWindowMin: clampInt(ab.duplicateWindowMin, 5, 1440, cfg.antiBan.duplicateWindowMin),
            businessHoursEnabled: typeof ab.businessHoursEnabled === 'boolean' ? ab.businessHoursEnabled : cfg.antiBan.businessHoursEnabled,
            businessStartHour: clampInt(ab.businessStartHour, 0, 23, cfg.antiBan.businessStartHour),
            businessEndHour: clampInt(ab.businessEndHour, 1, 24, cfg.antiBan.businessEndHour)
        };
    }

    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'config_updated',
        source: actor?.username || 'admin',
        message: 'تنظیمات امنیتی و ضد بن واتساپ خرید به‌روزرسانی شد.'
    });
    return {
        ...cfg,
        proxyUrl: maskProxyForClient(cfg.proxyUrl || '')
    };
}

export function togglePausePurchaseWa(paused, actor = null) {
    const store = loadStore();
    store.config.paused = Boolean(paused);
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: store.config.paused ? 'paused' : 'resumed',
        source: actor?.username || 'user',
        message: store.config.paused ? 'صف ارسال واتساپ خرید متوقف شد (Kill Switch).' : 'صف ارسال واتساپ خرید مجدداً فعال شد.'
    });
    if (!store.config.paused && isReady) {
        processSendQueue();
    }
    return store.config.paused;
}

export function createPurchaseWaApiKey({ label, ownerUserId, dailyQuota, expiresInDays, scope }, actor) {
    const store = loadStore();
    const cleanLabel = sanitizeMessageText(label || 'Gemini Agent').slice(0, 80) || 'Gemini Agent';
    const isAdmin = securityService.isAdminUser(actor);
    const cleanScope = scope === 'read_only' ? 'read_only' : 'full';

    const targetOwnerId = isAdmin && ownerUserId ? String(ownerUserId).trim() : String(actor.id);
    const activeKeysCount = store.apiKeys.filter((k) => k.enabled).length;
    if (activeKeysCount >= 10) {
        throw new Error('حداکثر ۱۰ کلید فعال هم‌زمان مجاز است. ابتدا کلیدهای قدیمی را لغو کنید.');
    }

    const rawSecret = `dlk_pwa_${crypto.randomBytes(32).toString('base64url')}`;
    const keyHash = sha256Hex(rawSecret);
    const keyPrefix = rawSecret.slice(0, 14);
    const last4 = rawSecret.slice(-4);
    const now = Date.now();
    const safeDays = expiresInDays ? clampInt(expiresInDays, 1, 365, 90) : null;
    const maxDayCap = store.config.antiBan.maxPerDay || 60;
    const safeQuota = clampInt(dailyQuota, 1, maxDayCap, Math.min(30, maxDayCap));

    const record = {
        id: crypto.randomBytes(8).toString('hex'),
        label: cleanLabel,
        keyHash,
        keyPrefix,
        last4,
        ownerUserId: targetOwnerId,
        ownerName: String(actor?.fullName || actor?.username || '').slice(0, 80),
        scope: cleanScope,
        dailyQuota: safeQuota,
        enabled: true,
        createdAt: new Date(now).toISOString(),
        expiresAt: safeDays ? new Date(now + safeDays * 86400_000).toISOString() : null,
        lastUsedAt: null,
        sentTimestamps: []
    };

    store.apiKeys.unshift(record);
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'key_created',
        source: actor?.username || 'user',
        agentLabel: cleanLabel,
        message: `کلید جدید API با پیشوند ${keyPrefix}***${last4} ایجاد شد.`
    });

    return {
        apiKey: rawSecret, // Returned ONCE only!
        meta: sanitizeApiKeyForClient(record)
    };
}

export function revokePurchaseWaApiKey(keyId, actor) {
    const store = loadStore();
    const idx = store.apiKeys.findIndex((k) => k.id === keyId);
    if (idx < 0) return { ok: false, status: 404, error: 'کلید API یافت نشد.' };

    const rec = store.apiKeys[idx];
    const isAdmin = securityService.isAdminUser(actor);
    if (!isAdmin && String(rec.ownerUserId) !== String(actor?.id)) {
        return { ok: false, status: 403, error: 'شما مجاز به لغو این کلید نیستید.' };
    }

    rec.enabled = false;
    rec.revokedAt = new Date().toISOString();
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'key_revoked',
        source: actor?.username || 'user',
        agentLabel: rec.label,
        message: `کلید API (${rec.keyPrefix}***${rec.last4}) لغو شد.`
    });
    return { ok: true };
}

function sanitizeApiKeyForClient(rec) {
    const now = Date.now();
    const recent = pruneTimestamps(rec.sentTimestamps, 24 * 60 * 60 * 1000);
    const expired = Boolean(rec.expiresAt && new Date(rec.expiresAt).getTime() <= now);
    return {
        id: rec.id,
        label: rec.label,
        keyPrefix: rec.keyPrefix,
        last4: rec.last4,
        ownerUserId: rec.ownerUserId,
        ownerName: rec.ownerName || '',
        scope: rec.scope === 'read_only' ? 'read_only' : 'full',
        dailyQuota: rec.dailyQuota,
        usedToday: recent.length,
        enabled: Boolean(rec.enabled) && !expired,
        expired,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt,
        revokedAt: rec.revokedAt || null,
        lastUsedAt: rec.lastUsedAt || null
    };
}

const VALID_MCP_CLIENTS = new Set(['gemini_cli', 'cursor', 'claude_desktop', 'http_generic']);

export function getUserAgentProfile(userId) {
    const store = loadStore();
    if (!store.userAgentProfiles || typeof store.userAgentProfiles !== 'object') {
        store.userAgentProfiles = {};
    }
    const existing = store.userAgentProfiles[String(userId || '')];
    if (!existing) {
        return {
            preferredClient: 'gemini_cli',
            agentLabel: '',
            externalMcpUrl: '',
            updatedAt: null
        };
    }
    return {
        preferredClient: VALID_MCP_CLIENTS.has(existing.preferredClient) ? existing.preferredClient : 'gemini_cli',
        agentLabel: String(existing.agentLabel || ''),
        externalMcpUrl: String(existing.externalMcpUrl || ''),
        updatedAt: existing.updatedAt || null
    };
}

export function updateUserAgentProfile(userId, patch = {}, actor = null) {
    const uid = String(userId || '').trim();
    if (!uid) return { ok: false, status: 400, error: 'شناسه کاربر نامعتبر است.' };
    const store = loadStore();
    if (!store.userAgentProfiles || typeof store.userAgentProfiles !== 'object') {
        store.userAgentProfiles = {};
    }
    const prev = getUserAgentProfile(uid);

    const nextClient = VALID_MCP_CLIENTS.has(patch.preferredClient) ? patch.preferredClient : prev.preferredClient;
    const nextLabel = patch.agentLabel !== undefined
        ? sanitizeMessageText(String(patch.agentLabel || '')).slice(0, 80)
        : prev.agentLabel;

    let nextUrl = prev.externalMcpUrl;
    if (patch.externalMcpUrl !== undefined) {
        const check = validateExternalMcpUrl(patch.externalMcpUrl);
        if (!check.ok) {
            return { ok: false, status: 400, error: check.error };
        }
        nextUrl = check.url;
    }

    const updated = {
        preferredClient: nextClient,
        agentLabel: nextLabel,
        externalMcpUrl: nextUrl,
        updatedAt: new Date().toISOString()
    };
    store.userAgentProfiles[uid] = updated;
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'profile_updated',
        source: actor?.username || uid,
        agentLabel: nextLabel || nextClient,
        message: 'تنظیمات اتصال MCP اختصاصی کاربر به‌روزرسانی شد.'
    });
    return { ok: true, profile: updated };
}

function extractAgentApiKey(req) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader.toLowerCase().startsWith('bearer ')) {
        return authHeader.slice(7).trim();
    }
    const xApiKey = String(req.headers['x-api-key'] || '').trim();
    if (xApiKey) return xApiKey;
    return '';
}

function checkAuthFailureThrottle(ip) {
    const now = Date.now();
    const entry = authFailuresByIp.get(ip);
    if (!entry) return true;
    const recent = entry.filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
    authFailuresByIp.set(ip, recent);
    return recent.length < AUTH_FAIL_MAX;
}

function recordAuthFailure(ip) {
    const now = Date.now();
    const entry = authFailuresByIp.get(ip) || [];
    const recent = entry.filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
    recent.push(now);
    authFailuresByIp.set(ip, recent);
    if (authFailuresByIp.size > 500) {
        const firstKey = authFailuresByIp.keys().next().value;
        if (firstKey) authFailuresByIp.delete(firstKey);
    }
}

export function verifyAgentApiKey(req, getDbFn) {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    if (!checkAuthFailureThrottle(ip)) {
        return {
            ok: false,
            status: 429,
            error: 'تعداد تلاش‌های نامعتبر بیش از حد مجاز است. لطفاً چند دقیقه دیگر تلاش کنید.'
        };
    }

    const rawKey = extractAgentApiKey(req);
    if (!rawKey || !rawKey.startsWith('dlk_pwa_') || rawKey.length < 24) {
        recordAuthFailure(ip);
        return { ok: false, status: 401, error: 'کلید API معتبر ارسال نشده است (Authorization: Bearer dlk_pwa_...).' };
    }

    const candidateHash = sha256Hex(rawKey);
    const store = loadStore();
    const matched = store.apiKeys.find((k) => k.enabled && timingSafeHexEqual(k.keyHash, candidateHash));
    if (!matched) {
        recordAuthFailure(ip);
        return { ok: false, status: 401, error: 'کلید API نامعتبر یا لغو شده است.' };
    }

    if (matched.expiresAt && new Date(matched.expiresAt).getTime() <= Date.now()) {
        return { ok: false, status: 401, error: 'اعتبار این کلید API به پایان رسیده است.' };
    }

    // Verify owner is still Admin or in the max-3 allowedUserIds list!
    const db = getDbFn ? getDbFn() : null;
    const owner = db?.users?.find((u) => String(u.id) === String(matched.ownerUserId));
    if (owner && !hasPurchaseWaAccess(owner)) {
        return { ok: false, status: 403, error: 'دسترسی صاحب این کلید API لغو شده است.' };
    }
    if (!owner && Array.isArray(db?.users) && db.users.length > 0) {
        return { ok: false, status: 403, error: 'کاربر صاحب این کلید API در سیستم یافت نشد یا حذف شده است.' };
    }
    if (!owner && !store.config.allowedUserIds.includes(String(matched.ownerUserId))) {
        return { ok: false, status: 403, error: 'کاربر صاحب این کلید API دیگر مجاز نیست.' };
    }

    matched.lastUsedAt = new Date().toISOString();
    saveStore();
    return { ok: true, apiKeyRecord: matched, owner: owner || null };
}

function getTehranHour() {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Tehran',
            hour: '2-digit',
            hour12: false
        }).formatToParts(new Date());
        const hourPart = parts.find((p) => p.type === 'hour');
        const h = Number(hourPart?.value);
        if (Number.isFinite(h)) return h === 24 ? 0 : h;
    } catch {}
    return new Date().getHours();
}

function computeQuotaSnapshot(store, apiKeyRecord = null) {
    const now = Date.now();
    const ab = store.config.antiBan;
    store.sentTimestamps = pruneTimestamps(store.sentTimestamps, 24 * 60 * 60 * 1000);
    const usedMin = store.sentTimestamps.filter((t) => now - t < 60_000).length;
    const usedHour = store.sentTimestamps.filter((t) => now - t < 60 * 60_000).length;
    const usedDay = store.sentTimestamps.length;

    let keyUsedDay = null;
    let keyDailyQuota = null;
    if (apiKeyRecord) {
        apiKeyRecord.sentTimestamps = pruneTimestamps(apiKeyRecord.sentTimestamps, 24 * 60 * 60 * 1000);
        keyUsedDay = apiKeyRecord.sentTimestamps.length;
        keyDailyQuota = apiKeyRecord.dailyQuota;
    }

    return {
        usedMin,
        maxPerMinute: ab.maxPerMinute,
        usedHour,
        maxPerHour: ab.maxPerHour,
        usedDay,
        maxPerDay: ab.maxPerDay,
        remainingDay: Math.max(0, ab.maxPerDay - usedDay),
        keyUsedDay,
        keyDailyQuota
    };
}

function validateAndDecodeMedia(mediaBase64, mediaMimeType, mediaFileName) {
    if (!mediaBase64) return { ok: true, media: null };
    const cleanMime = String(mediaMimeType || '').trim().toLowerCase();
    if (!ALLOWED_MEDIA_MIMES.has(cleanMime)) {
        return { ok: false, error: 'فرمت فایل پیوست مجاز نیست (فقط JPG, PNG, WEBP, PDF).' };
    }
    const rawB64 = String(mediaBase64).replace(/^data:[^;]+;base64,/i, '').trim();
    const estBytes = Math.floor((rawB64.length * 3) / 4);
    if (estBytes <= 0 || estBytes > MAX_MEDIA_BYTES) {
        return { ok: false, error: 'حجم فایل پیوست باید کمتر از ۵ مگابایت باشد.' };
    }
    const safeName = String(mediaFileName || 'attachment').replace(/[^a-zA-Z0-9._\-\u0600-\u06FF ]/g, '').slice(0, 80) || 'attachment';
    return {
        ok: true,
        media: { base64: rawB64, mimeType: cleanMime, fileName: safeName }
    };
}

export function enqueueOutboundMessage(input = {}, sourceInfo = {}) {
    const store = loadStore();
    const cfg = store.config;
    const ab = cfg.antiBan;
    const jobId = `pwa_${crypto.randomBytes(6).toString('hex')}`;
    const sourceLabel = sourceInfo.agentLabel || sourceInfo.username || 'unknown';
    const apiKeyRecord = sourceInfo.apiKeyId
        ? (store.apiKeys.find((k) => k.id === sourceInfo.apiKeyId) || sourceInfo.oauthClientRecord || null)
        : null;

    if (cfg.paused) {
        appendAuditLog({
            direction: 'outbound',
            status: 'blocked_paused',
            jobId,
            source: sourceLabel,
            phone: String(input.phone || ''),
            message: 'ارسال متوقف است (Kill Switch فعال است).'
        });
        return { ok: false, status: 423, error: 'صف ارسال واتساپ خرید توسط مدیر متوقف شده است.' };
    }

    const waPhone = normalizePhoneForWhatsApp(input.phone);
    if (!waPhone) {
        appendAuditLog({
            direction: 'outbound',
            status: 'blocked_invalid_phone',
            jobId,
            source: sourceLabel,
            phone: String(input.phone || '').slice(0, 32),
            message: 'شماره مقصد نامعتبر یا گروهی است (فقط شماره شخصی فروشنده مجاز است).'
        });
        return { ok: false, status: 400, error: 'شماره تلفن نامعتبر است یا مربوط به گروه/برودکست است. فقط شماره موبایل/واتساپ شخصی مجاز است.' };
    }

    const displayPhone = normalizePhoneForDisplay(waPhone);
    const cleanMessage = sanitizeMessageText(input.message || '');
    if (!cleanMessage && !input.mediaBase64) {
        return { ok: false, status: 400, error: 'متن پیام یا فایل پیوست الزامی است.' };
    }
    if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
        return { ok: false, status: 400, error: `طول پیام نباید بیشتر از ${MAX_MESSAGE_LENGTH} کاراکتر باشد.` };
    }

    const mediaCheck = validateAndDecodeMedia(input.mediaBase64, input.mediaMimeType, input.mediaFileName);
    if (!mediaCheck.ok) {
        return { ok: false, status: 400, error: mediaCheck.error };
    }

    // Supplier Allowlist Safeguard
    let allowlistWarning = null;
    if (cfg.allowlistMode !== 'off') {
        const approved = Array.isArray(cfg.approvedSupplierPhones) ? cfg.approvedSupplierPhones : [];
        if (!approved.includes(waPhone)) {
            if (cfg.allowlistMode === 'strict') {
                appendAuditLog({
                    direction: 'outbound',
                    status: 'blocked_allowlist',
                    jobId,
                    source: sourceLabel,
                    phone: displayPhone,
                    supplierName: String(input.supplierName || '').slice(0, 80),
                    message: 'شماره فروشنده در لیست مجاز (Allowlist) نیست.'
                });
                return { ok: false, status: 403, error: 'این شماره در لیست فروشندگان مجاز ثبت نشده است (حالت Strict Allowlist).' };
            }
            allowlistWarning = 'این شماره هنوز در لیست فروشندگان تأییدشده ثبت نشده است.';
        }
    }

    // Active business hours check (Asia/Tehran) — optional anti-ban guard
    if (ab.businessHoursEnabled && !sourceInfo.bypassBusinessHours) {
        const hour = getTehranHour();
        if (hour < ab.businessStartHour || hour >= ab.businessEndHour) {
            appendAuditLog({
                direction: 'outbound',
                status: 'blocked_hours',
                jobId,
                source: sourceLabel,
                phone: displayPhone,
                message: `خارج از ساعات مجاز ارسال (${ab.businessStartHour}:00 تا ${ab.businessEndHour}:00 به وقت تهران).`
            });
            return {
                ok: false,
                status: 429,
                error: `ارسال فقط در ساعات کاری (${ab.businessStartHour}:00 تا ${ab.businessEndHour}:00 به وقت تهران) مجاز است تا از ریپورت و بن شدن شماره جلوگیری شود.`
            };
        }
    }

    // Duplicate message guard
    const now = Date.now();
    const dedupCutoff = now - ab.duplicateWindowMin * 60_000;
    store.recentDedup = store.recentDedup.filter((d) => d && d.at >= dedupCutoff).slice(0, MAX_DEDUP_ENTRIES);
    const dedupHash = sha256Hex(`${waPhone}::${cleanMessage.toLowerCase().replace(/\s+/g, ' ')}`);
    if (store.recentDedup.some((d) => d.hash === dedupHash)) {
        appendAuditLog({
            direction: 'outbound',
            status: 'blocked_duplicate',
            jobId,
            source: sourceLabel,
            phone: displayPhone,
            message: 'ارسال پیام تکراری مشابه در بازه زمانی محدود مسدود شد.'
        });
        return {
            ok: false,
            status: 429,
            error: `پیام مشابه به این شماره در ${ab.duplicateWindowMin} دقیقه گذشته ارسال شده است (سپر ضد بن).`
        };
    }

    // Recipient cooldown guard
    const lastToRecipient = Number(store.recipientLastSent[waPhone] || 0);
    if (lastToRecipient && now - lastToRecipient < ab.recipientCooldownSec * 1000) {
        const waitSec = Math.ceil((ab.recipientCooldownSec * 1000 - (now - lastToRecipient)) / 1000);
        return {
            ok: false,
            status: 429,
            error: `برای جلوگیری از اسپم، لطفاً ${waitSec} ثانیه قبل از ارسال پیام بعدی به این فروشنده صبر کنید.`
        };
    }

    // Rate limit guards (minute / hour / day + per-key daily quota)
    const quota = computeQuotaSnapshot(store, apiKeyRecord);
    const pendingToQueue = sendQueue.length;
    if (pendingToQueue >= MAX_QUEUE_DEPTH) {
        return { ok: false, status: 429, error: 'صف ارسال پر است. لطفاً کمی بعد دوباره تلاش کنید.' };
    }
    if (quota.usedMin >= ab.maxPerMinute) {
        return { ok: false, status: 429, error: `سقف ارسال دقیقه‌ای (${ab.maxPerMinute} پیام/دقیقه) تکمیل شده است.` };
    }
    if (quota.usedHour >= ab.maxPerHour) {
        return { ok: false, status: 429, error: `سقف ارسال ساعتی (${ab.maxPerHour} پیام/ساعت) تکمیل شده است.` };
    }
    if (quota.usedDay >= ab.maxPerDay) {
        return { ok: false, status: 429, error: `سقف ارسال روزانه (${ab.maxPerDay} پیام/روز) تکمیل شده است.` };
    }
    if (apiKeyRecord && quota.keyUsedDay !== null && quota.keyUsedDay >= apiKeyRecord.dailyQuota) {
        return { ok: false, status: 429, error: `سهمیه روزانه این کلید API (${apiKeyRecord.dailyQuota} پیام/روز) تکمیل شده است.` };
    }

    // Dry-run mode (safe agent testing without touching WhatsApp)
    if (cfg.dryRunMode) {
        store.recentDedup.unshift({ hash: dedupHash, at: now });
        saveStore();
        setJobStatus(jobId, { status: 'dry_run', phone: displayPhone, warning: allowlistWarning });
        appendAuditLog({
            direction: 'outbound',
            status: 'dry_run',
            jobId,
            source: sourceLabel,
            phone: displayPhone,
            supplierName: String(input.supplierName || '').slice(0, 80),
            requestRef: String(input.requestRef || '').slice(0, 60),
            message: cleanMessage.slice(0, 400),
            warning: allowlistWarning
        });
        return {
            ok: true,
            status: 200,
            data: {
                success: true,
                jobId,
                status: 'dry_run',
                queuePosition: 0,
                estimatedDelayMs: 0,
                quotaRemainingToday: quota.remainingDay,
                warning: allowlistWarning || 'حالت تست (Dry-Run) فعال است؛ پیام در لاگ ثبت شد اما واقعاً ارسال نشد.'
            }
        };
    }

    if (!isReady || !client) {
        return {
            ok: false,
            status: 503,
            error: 'خط مستقل واتساپ خرید هنوز متصل نیست. مدیر باید از بخش واتساپ خرید QR را اسکن کند.'
        };
    }

    // Reserve dedup & cooldown slot immediately so rapid parallel calls from Gemini Agent cannot slip past
    store.recentDedup.unshift({ hash: dedupHash, at: now });
    store.sentTimestamps.push(now);
    store.recipientLastSent[waPhone] = now;
    if (apiKeyRecord) {
        if (apiKeyRecord.isOAuth) {
            if (typeof sourceInfo.onOAuthSend === 'function') {
                try { sourceInfo.onOAuthSend(apiKeyRecord.clientId); } catch {}
            }
        } else {
            apiKeyRecord.sentTimestamps = pruneTimestamps(apiKeyRecord.sentTimestamps, 24 * 60 * 60 * 1000);
            apiKeyRecord.sentTimestamps.push(now);
        }
    }
    saveStore();

    const queuePosition = sendQueue.length + 1;
    const avgGapMs = (ab.minDelaySec + Math.round(ab.jitterSec / 2)) * 1000;
    const estimatedDelayMs = Math.max(2000, queuePosition * avgGapMs);

    sendQueue.push({
        jobId,
        waPhone,
        displayPhone,
        message: cleanMessage,
        media: mediaCheck.media,
        supplierName: String(input.supplierName || '').slice(0, 80),
        requestRef: String(input.requestRef || '').slice(0, 60),
        sourceLabel,
        allowlistWarning,
        queuedAt: now
    });

    setJobStatus(jobId, {
        status: 'queued',
        phone: displayPhone,
        supplierName: String(input.supplierName || '').slice(0, 80),
        queuePosition,
        estimatedDelayMs
    });

    appendAuditLog({
        direction: 'outbound',
        status: 'queued',
        jobId,
        source: sourceLabel,
        phone: displayPhone,
        supplierName: String(input.supplierName || '').slice(0, 80),
        requestRef: String(input.requestRef || '').slice(0, 60),
        message: cleanMessage.slice(0, 400),
        warning: allowlistWarning
    });

    processSendQueue();

    return {
        ok: true,
        status: 202,
        data: {
            success: true,
            jobId,
            status: 'queued',
            queuePosition,
            estimatedDelayMs,
            quotaRemainingToday: Math.max(0, quota.remainingDay - 1),
            warning: allowlistWarning
        }
    };
}

async function processSendQueue() {
    if (sendWorkerRunning) return;
    sendWorkerRunning = true;

    try {
        while (sendQueue.length > 0) {
            const store = loadStore();
            if (store.config.paused || !isReady || !client) {
                break;
            }

            const job = sendQueue.shift();
            if (!job) continue;

            // Enforce randomized human-like delay since last outbound send
            const ab = store.config.antiBan;
            const jitterMs = Math.floor(Math.random() * ((ab.jitterSec + 1) * 1000));
            const targetGapMs = ab.minDelaySec * 1000 + jitterMs;
            const elapsed = Date.now() - lastSentTimestamp;
            if (lastSentTimestamp > 0 && elapsed < targetGapMs) {
                await new Promise((r) => setTimeout(r, targetGapMs - elapsed));
            }

            if (store.config.paused || !isReady || !client) {
                sendQueue.unshift(job);
                break;
            }

            try {
                // Pre-check that number is actually registered on WhatsApp (major anti-ban safeguard)
                const numberId = await client.getNumberId(job.waPhone);
                if (!numberId || !numberId._serialized) {
                    setJobStatus(job.jobId, { status: 'unregistered', error: 'این شماره در واتساپ عضو نیست.' });
                    appendAuditLog({
                        direction: 'outbound',
                        status: 'unregistered',
                        jobId: job.jobId,
                        source: job.sourceLabel,
                        phone: job.displayPhone,
                        supplierName: job.supplierName,
                        message: 'شماره مقصد در واتساپ ثبت‌نام نشده است (ارسال لغو شد تا شماره بلاک نشود).'
                    });
                    continue;
                }

                const targetChatId = numberId._serialized;

                // Simulate human typing before sending
                try {
                    const chat = await client.getChatById(targetChatId);
                    await chat.sendStateTyping();
                    const typingMs = Math.min(4500, Math.max(1500, job.message.length * 25));
                    await new Promise((r) => setTimeout(r, typingMs));
                    await chat.clearState().catch(() => {});
                } catch {
                    await new Promise((r) => setTimeout(r, 1200));
                }

                if (job.media) {
                    const mediaObj = new MessageMedia(job.media.mimeType, job.media.base64, job.media.fileName);
                    await client.sendMessage(targetChatId, mediaObj, job.message ? { caption: job.message } : undefined);
                } else {
                    await client.sendMessage(targetChatId, job.message);
                }

                lastSentTimestamp = Date.now();
                setJobStatus(job.jobId, { status: 'sent', sentAt: new Date().toISOString() });
                appendAuditLog({
                    direction: 'outbound',
                    status: 'sent',
                    jobId: job.jobId,
                    source: job.sourceLabel,
                    phone: job.displayPhone,
                    supplierName: job.supplierName,
                    requestRef: job.requestRef,
                    message: job.message.slice(0, 400)
                });
            } catch (sendErr) {
                const errText = sendErr?.message || String(sendErr);
                setJobStatus(job.jobId, { status: 'failed', error: errText });
                appendAuditLog({
                    direction: 'outbound',
                    status: 'failed',
                    jobId: job.jobId,
                    source: job.sourceLabel,
                    phone: job.displayPhone,
                    supplierName: job.supplierName,
                    message: `خطا در ارسال پیام: ${errText}`
                });
            }
        }
    } finally {
        sendWorkerRunning = false;
    }
}

export function getPublicStatus(authUser, allUsers = [], dbSettings = null) {
    const store = loadStore();
    const quota = computeQuotaSnapshot(store);
    const isAdmin = securityService.isAdminUser(authUser);
    const allowedIds = Array.isArray(store.config.allowedUserIds) ? store.config.allowedUserIds : [];
    const allowedUsers = allowedIds
        .map((id) => allUsers.find((u) => String(u.id) === String(id)))
        .filter(Boolean)
        .map((u) => ({ id: u.id, username: u.username, fullName: u.fullName || u.username, role: u.role }));

    const resolvedProxy = resolvePurchaseWaProxy(dbSettings ? { settings: dbSettings } : null, store.config.proxyUrl || '');
    const healthWarnings = [];
    if (!resolvedProxy.proxy) {
        healthWarnings.push('پروکسی فعالی برای اتصال به web.whatsapp.com شناسایی نشد. اگر سرور در ایران است و خطای ERR_CONNECTION_RESET می‌گیرید، در تب «ضد بن و دسترسی‌ها» آدرس پروکسی سرور را ثبت کنید.');
    }
    if (quota.usedDay >= Math.floor(store.config.antiBan.maxPerDay * 0.8)) {
        healthWarnings.push('نزدیک به سقف ارسال روزانه هستید؛ برای محافظت از شماره، فاصله بین پیام‌ها را افزایش دهید.');
    }
    if (store.config.allowlistMode === 'off') {
        healthWarnings.push('لیست مجاز فروشندگان خاموش است؛ برای امنیت بیشتر در کار با ایجنت، حالت Warn یا Strict را فعال کنید.');
    }
    if (store.config.antiBan.minDelaySec < 12) {
        healthWarnings.push('فاصله حداقل ارسال کمتر از ۱۲ ثانیه است؛ برای کاهش ریسک بن، مقدار ۱۲ تا ۲۰ ثانیه پیشنهاد می‌شود.');
    }

    const visibleKeys = isAdmin
        ? store.apiKeys.map(sanitizeApiKeyForClient)
        : store.apiKeys.filter((k) => String(k.ownerUserId) === String(authUser?.id)).map(sanitizeApiKeyForClient);

    return {
        ready: isReady,
        initializing: isInitializing,
        qrDataUrl: !isReady ? qrDataUrl : null,
        hasQr: Boolean(!isReady && qrRaw),
        clientInfo,
        lastError,
        connectedAt,
        disconnectedAt,
        chromeDetected: Boolean(lastChromePath),
        proxyActive: Boolean(activeProxyConfig || resolvedProxy.proxy),
        proxyConfigured: Boolean(store.config.proxyUrl),
        proxyUrl: isAdmin ? maskProxyForClient(store.config.proxyUrl || '') : '',
        activeProxyMasked: isAdmin ? maskProxyForClient(activeProxyConfig || resolvedProxy.proxy || '') : '',
        activeProxySource: isAdmin ? (activeProxyConfig ? (resolvedProxy.source || 'active') : resolvedProxy.source) : null,
        queueDepth: sendQueue.length,
        workerActive: sendWorkerRunning,
        paused: store.config.paused,
        dryRunMode: store.config.dryRunMode,
        registeredPhone: store.config.registeredPhone,
        allowlistMode: store.config.allowlistMode,
        approvedSupplierPhones: store.config.approvedSupplierPhones,
        antiBan: store.config.antiBan,
        quota,
        allowedUserIds: allowedIds,
        allowedUsers,
        maxAllowedNonAdminUsers: MAX_ALLOWED_NON_ADMIN_USERS,
        apiKeys: visibleKeys,
        myAgentProfile: getUserAgentProfile(authUser?.id),
        mcpEndpointPath: '/api/public/purchase-whatsapp/mcp',
        canManageConfig: isAdmin,
        healthWarnings,
        availableUsers: isAdmin
            ? allUsers
                .filter((u) => !securityService.isAdminUser(u))
                .map((u) => ({
                    id: u.id,
                    username: u.username,
                    fullName: u.fullName || u.username,
                    role: u.role
                }))
            : []
    };
}

export function getAgentStatusSnapshot(apiKeyRecord) {
    const store = loadStore();
    const quota = computeQuotaSnapshot(store, apiKeyRecord);
    return {
        connected: isReady,
        paused: store.config.paused,
        dryRunMode: store.config.dryRunMode,
        queueDepth: sendQueue.length,
        allowlistMode: store.config.allowlistMode,
        quota,
        businessHours: {
            enabled: store.config.antiBan.businessHoursEnabled,
            startHour: store.config.antiBan.businessStartHour,
            endHour: store.config.antiBan.businessEndHour,
            timezone: 'Asia/Tehran'
        }
    };
}

export function getAuditLogs(limit = 80) {
    const store = loadStore();
    const safeLimit = clampInt(limit, 1, MAX_AUDIT_LOGS, 80);
    return store.auditLogs.slice(0, safeLimit);
}

export function getIncomingReplies({ phone = '', since = '', limit = 50 } = {}) {
    const store = loadStore();
    const safeLimit = clampInt(limit, 1, MAX_REPLIES, 50);
    const normFilter = phone ? normalizePhoneForWhatsApp(String(phone)) || String(phone).replace(/\D/g, '') : '';
    const sinceMs = since ? new Date(since).getTime() : 0;

    return store.incomingReplies
        .filter((r) => {
            if (normFilter && !String(r.waPhone || r.phone || '').includes(normFilter)) return false;
            if (sinceMs && Number.isFinite(sinceMs) && new Date(r.timestamp).getTime() <= sinceMs) return false;
            return true;
        })
        .slice(0, safeLimit);
}

export function getJobStatus(jobId) {
    return jobStatusMap.get(String(jobId || '')) || null;
}

export function buildOpenApiSchema(baseUrl) {
    const cleanBase = String(baseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
    return {
        openapi: '3.1.0',
        info: {
            title: 'Dlkam Purchasing WhatsApp Agent API',
            version: '1.0.0',
            description: 'Isolated WhatsApp Web API strictly for contacting suppliers regarding purchase orders, with built-in anti-ban rate limiting, queue scheduling, supplier allowlisting, and reply reading.'
        },
        servers: [{ url: `${cleanBase}/api/public/purchase-whatsapp/v1` }],
        security: [{ bearerAuth: [] }],
        components: {
            securitySchemes: {
                bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    description: 'Provide your scoped Purchasing WhatsApp API key (dlk_pwa_...).'
                }
            }
        },
        paths: {
            '/status': {
                get: {
                    operationId: 'getPurchaseWhatsAppStatus',
                    summary: 'Check Purchasing WhatsApp connection status and remaining daily quota',
                    responses: { '200': { description: 'Status and quota snapshot' } }
                }
            },
            '/send': {
                post: {
                    operationId: 'sendSupplierWhatsAppMessage',
                    summary: 'Queue a 1-to-1 purchasing message to a supplier phone number',
                    requestBody: {
                        required: true,
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                    required: ['phone', 'message'],
                                    properties: {
                                        phone: { type: 'string', description: 'Supplier mobile number (e.g. 09121234567 or 989121234567)' },
                                        message: { type: 'string', description: 'Message text (max 2000 chars)' },
                                        supplierName: { type: 'string', description: 'Optional supplier name for audit logging' },
                                        requestRef: { type: 'string', description: 'Optional purchase request number (e.g. PR-1405-102)' }
                                    }
                                }
                            }
                        }
                    },
                    responses: {
                        '202': { description: 'Message queued safely with anti-ban delay' },
                        '429': { description: 'Rate limit, cooldown, duplicate, or business-hours guard triggered' },
                        '403': { description: 'Blocked by supplier allowlist' }
                    }
                }
            },
            '/replies': {
                get: {
                    operationId: 'getSupplierWhatsAppReplies',
                    summary: 'Read recent incoming replies from suppliers',
                    parameters: [
                        { name: 'phone', in: 'query', schema: { type: 'string' } },
                        { name: 'since', in: 'query', schema: { type: 'string', format: 'date-time' } },
                        { name: 'limit', in: 'query', schema: { type: 'integer', default: 30 } }
                    ],
                    responses: { '200': { description: 'List of incoming supplier replies' } }
                }
            },
            '/jobs/{jobId}': {
                get: {
                    operationId: 'getPurchaseWhatsAppJobStatus',
                    summary: 'Check delivery status of a queued message job',
                    parameters: [
                        { name: 'jobId', in: 'path', required: true, schema: { type: 'string' } }
                    ],
                    responses: { '200': { description: 'Job delivery status' } }
                }
            }
        }
    };
}
