/**
 * Persistent Bale Web (`https://web.bale.ai`) user session service.
 *
 * Designed to run alongside Purchasing WhatsApp with:
 * 1. Fully isolated persistent profile dir: `<DELKAM_DATA_DIR>/bale_web_auth/session-bale_user_1`
 * 2. Fully isolated persistent store: `<DELKAM_DATA_DIR>/bale_web_data/store.json`
 * 3. Shared Windows/Linux browser resilience (exact PID tree cleanup, stale lock clearing,
 *    EPERM retry + quarantine fallback, bounded auto-recovery preserving login cookies/IndexedDB).
 * 4. Direct domestic network connection by default (`--no-proxy-server`) so WhatsApp proxy issues
 *    never break Bale Web; optional explicit proxy URL override supported.
 * 5. Lightweight Chromium memory flags tailored for 4 GB Windows production servers.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import v8 from 'v8';
import puppeteer from 'puppeteer';
import { fileURLToPath } from 'url';
import {
    sleep,
    findChromeExecutable,
    prepareSessionForLaunch,
    removeSessionDirWithRetry,
    sweepQuarantinedSessionDirs,
    atomicWriteJsonSync,
    extractBrowserPid,
    closeClientGracefully,
    isBrowserAlreadyRunningError,
    isRetryableWindowsFsError,
    isTransientLaunchError,
    formatResilientBrowserError
} from './browser-session-resilience.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_ROOT = process.env.DELKAM_DATA_DIR
    ? path.resolve(process.env.DELKAM_DATA_DIR)
    : path.join(__dirname, '..');

export const BALE_WEB_URL = 'https://web.bale.ai';
export const BALE_SESSION_FOLDER = 'session-bale_user_1';
const BALE_WEB_AUTH_DIR = path.join(DATA_ROOT, 'bale_web_auth');
const BALE_STORE_DIR = path.join(DATA_ROOT, 'bale_web_data');
const BALE_STORE_FILE = path.join(BALE_STORE_DIR, 'store.json');

const MAX_QUEUE_DEPTH = 150;
const MAX_AUDIT_LOGS = 400;
const MAX_REPLIES = 300;
const MAX_DEDUP_ENTRIES = 1000;
const MAX_MESSAGE_LENGTH = 3000;
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const ALLOWED_BALE_MEDIA_MIMES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf'
]);
const BALE_MIME_EXT_MAP = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/pdf': '.pdf'
};
const MAX_JOB_CACHE = 400;
const BOOT_HEAP_LIMIT_BYTES = 1850 * 1024 * 1024;
const RECOVERY_BACKOFF_MS = [5000, 12000, 25000, 45000, 90000];

const runtime = {
    browser: null,
    page: null,
    browserPid: null,
    isReady: false,
    isInitializing: false,
    authStage: 'disconnected', // 'disconnected' | 'loading' | 'needs_login' | 'awaiting_code' | 'awaiting_password' | 'connected' | 'error'
    loginScreenshotDataUrl: null,
    loginScreenshotAt: null,
    accountInfo: null, // { displayName, phone, url }
    lastError: null,
    connectedAt: null,
    disconnectedAt: null,
    autoRecovering: false,
    recoveryAttempts: 0,
    recoveryTimer: null,
    syncInterval: null,
    intentionalStop: false,
    initGeneration: 0,
    lastChromePath: null,
    sendWorkerRunning: false,
    lastSentTimestamp: 0,
    sendQueue: [],
    cachedChats: [],
    cachedChatsAt: null,
    opLock: Promise.resolve()
};

const jobStatusMap = new Map();
let storeCache = null;

function withPageLock(fn) {
    const next = runtime.opLock.then(() => fn(), () => fn());
    runtime.opLock = next.catch(() => {});
    return next;
}

function defaultStore() {
    return {
        config: {
            enabled: false,
            autoReconnect: true,
            paused: false,
            dryRunMode: false,
            registeredPhone: '',
            defaultReportTarget: '',
            proxyUrl: '', // Empty = direct Iranian connection (--no-proxy-server)
            rateLimit: {
                minDelaySec: 4,
                maxPerMinute: 12,
                maxPerHour: 120,
                maxPerDay: 500,
                duplicateWindowMin: 15
            }
        },
        sentTimestamps: [],
        recentDedup: [],
        auditLogs: [],
        incomingReplies: []
    };
}

function clampInt(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeText(raw, maxLen = MAX_MESSAGE_LENGTH) {
    return String(raw ?? '')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim()
        .slice(0, maxLen);
}

function toEnglishDigits(str) {
    return String(str || '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

function normalizeIranPhone(raw) {
    const digits = toEnglishDigits(raw).replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0098') && digits.length === 14) return `0${digits.slice(4)}`;
    if (digits.startsWith('989') && digits.length === 12) return `0${digits.slice(2)}`;
    if (digits.startsWith('9') && digits.length === 10) return `0${digits}`;
    return digits;
}

function sha256Hex(value) {
    return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function pruneTimestamps(list, maxAgeMs = 25 * 60 * 60 * 1000) {
    const cutoff = Date.now() - maxAgeMs;
    return Array.isArray(list) ? list.filter((t) => Number.isFinite(t) && t >= cutoff) : [];
}

function ensureStoreDir() {
    if (!fs.existsSync(BALE_STORE_DIR)) {
        fs.mkdirSync(BALE_STORE_DIR, { recursive: true });
    }
}

function loadStore() {
    if (storeCache) return storeCache;
    ensureStoreDir();
    const base = defaultStore();
    if (fs.existsSync(BALE_STORE_FILE)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(BALE_STORE_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object') {
                storeCache = {
                    ...base,
                    ...parsed,
                    config: {
                        ...base.config,
                        ...(parsed.config || {}),
                        rateLimit: {
                            ...base.config.rateLimit,
                            ...(parsed.config?.rateLimit || {})
                        }
                    },
                    sentTimestamps: Array.isArray(parsed.sentTimestamps) ? parsed.sentTimestamps : [],
                    recentDedup: Array.isArray(parsed.recentDedup) ? parsed.recentDedup : [],
                    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
                    incomingReplies: Array.isArray(parsed.incomingReplies) ? parsed.incomingReplies : []
                };
                return storeCache;
            }
        } catch (err) {
            console.warn('[BaleWeb] Store parse error, preserving backup:', err?.message || err);
            try {
                fs.copyFileSync(BALE_STORE_FILE, `${BALE_STORE_FILE}.corrupt.${Date.now()}.bak`);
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
    atomicWriteJsonSync(BALE_STORE_FILE, storeCache, { mode: 0o600 });
}

export function reloadStoreCache() {
    storeCache = null;
    return loadStore();
}

export function resetStoreCacheForTests() {
    storeCache = null;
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

export function getBaleSessionDir() {
    return path.join(BALE_WEB_AUTH_DIR, BALE_SESSION_FOLDER);
}

export function hasExistingBaleWebSession() {
    try {
        const dir = getBaleSessionDir();
        if (!fs.existsSync(dir)) return false;
        return fs.existsSync(path.join(dir, 'Default')) || fs.existsSync(path.join(dir, 'Local State'));
    } catch {
        return false;
    }
}

export function shouldAutoBootBaleWeb() {
    try {
        const store = loadStore();
        return Boolean(store.config.autoReconnect !== false && hasExistingBaleWebSession());
    } catch {
        return false;
    }
}

function computeQuotaSnapshot(store) {
    const now = Date.now();
    const rl = store.config.rateLimit || defaultStore().config.rateLimit;
    store.sentTimestamps = pruneTimestamps(store.sentTimestamps, 24 * 60 * 60 * 1000);
    const usedMin = store.sentTimestamps.filter((t) => now - t < 60_000).length;
    const usedHour = store.sentTimestamps.filter((t) => now - t < 3600_000).length;
    const usedDay = store.sentTimestamps.length;
    return {
        usedMin,
        maxPerMinute: rl.maxPerMinute,
        usedHour,
        maxPerHour: rl.maxPerHour,
        usedDay,
        maxPerDay: rl.maxPerDay,
        remainingDay: Math.max(0, rl.maxPerDay - usedDay)
    };
}

function clearRecoveryTimer() {
    if (runtime.recoveryTimer) {
        try { clearTimeout(runtime.recoveryTimer); } catch {}
        runtime.recoveryTimer = null;
    }
}

function clearSyncInterval() {
    if (runtime.syncInterval) {
        try { clearInterval(runtime.syncInterval); } catch {}
        runtime.syncInterval = null;
    }
}

function scheduleAutoRecovery(reason = 'transient_error') {
    const store = loadStore();
    if (runtime.intentionalStop) return false;
    if (store.config.autoReconnect === false) return false;
    if (process.env.BACKGROUND_WORKERS_ENABLED === 'false') return false;
    if (process.env.DISABLE_BALE_WEB_DEV === 'true') return false;
    if (!hasExistingBaleWebSession()) return false;
    if (runtime.recoveryTimer || runtime.isInitializing || runtime.isReady) return false;
    if (runtime.recoveryAttempts >= RECOVERY_BACKOFF_MS.length) {
        runtime.autoRecovering = false;
        return false;
    }

    const delayMs = RECOVERY_BACKOFF_MS[runtime.recoveryAttempts] || 60000;
    runtime.recoveryAttempts += 1;
    runtime.autoRecovering = true;
    console.log(`[BaleWeb] Auto-recovery #${runtime.recoveryAttempts} scheduled in ${Math.round(delayMs / 1000)}s (reason: ${reason}). Session preserved.`);

    const timer = setTimeout(async () => {
        runtime.recoveryTimer = null;
        if (runtime.intentionalStop || runtime.isInitializing || runtime.isReady) {
            runtime.autoRecovering = false;
            return;
        }
        await initBaleWeb({ isAutoRecovery: true });
    }, delayMs);
    timer.unref?.();
    runtime.recoveryTimer = timer;
    return true;
}

const BALE_LOGGED_IN_NAV_TOKENS = [
    'گفتگو',
    'تماس',
    'هوش مصنوعی',
    'خدمات',
    'مخاطبین'
];

const BALE_FILTER_TAB_TOKENS = [
    'همه',
    'ایران',
    'شخصی',
    'کانال',
    'گروه',
    'بات'
];

const BALE_STRONG_PHRASE_RE = /برای شروع یکی از گفتگوها را انتخاب کنید|فعال کردن اعلان پیام.?ها|پیام.?های ذخیره.?شده|select a chat to start messaging|enable notifications|saved messages/i;
const BALE_LOGIN_SCREEN_RE = /شماره تلفن خود را وارد|ورود با شماره موبایل|کد را اسکن کنید|اسکن کنید|qr code|enter your phone number|login with phone|welcome to bale/i;

/**
 * Pure, testable classifier for a DOM snapshot collected from `web.bale.ai`.
 */
export function classifyBaleAuthSnapshot(snap = {}) {
    const rawText = String(snap.text || '').trim();
    const normalizedText = rawText.replace(/\u200c/g, ' ').replace(/\s+/g, ' ');
    const lowerText = normalizedText.toLowerCase();

    const hasStrongPhrase = BALE_STRONG_PHRASE_RE.test(rawText) || BALE_STRONG_PHRASE_RE.test(normalizedText);
    const navMatchCount = BALE_LOGGED_IN_NAV_TOKENS.filter((t) => normalizedText.includes(t)).length;
    const filterMatchCount = BALE_FILTER_TAB_TOKENS.filter((t) => normalizedText.includes(t)).length;

    const chatItemsCount = Number(snap.chatItemsCount) || 0;
    const timeLikeRowsCount = Number(snap.timeLikeRowsCount) || 0;
    const hasComposer = Boolean(snap.hasComposer);
    const hasSearchInput = Boolean(snap.hasSearchInput);
    const hasSearchButton = Boolean(snap.hasSearchButton);
    const hasSidebarLinks = Boolean(snap.hasSidebarLinks);
    const hasPassword = Boolean(snap.hasPassword);
    const hasTelOrPhone = Boolean(snap.hasTelOrPhone);
    const hasOtpInput = Boolean(snap.hasOtpInput);
    const hasOtpText = /کد تأیید|کد تایید|کد ارسال|verification code|enter code|کد را وارد/.test(lowerText);
    const accountName = String(snap.accountName || '').trim().slice(0, 60);

    const hasStrongWorkspaceUi =
        hasStrongPhrase ||
        navMatchCount >= 3 ||
        (filterMatchCount >= 2 && (navMatchCount >= 1 || timeLikeRowsCount >= 1 || hasSearchButton || hasSearchInput)) ||
        (timeLikeRowsCount >= 2 && !hasTelOrPhone && !hasOtpInput && !hasPassword);

    const hasLegacyWorkspaceUi =
        (hasSearchInput && (chatItemsCount > 0 || hasSidebarLinks)) ||
        hasComposer;

    // Only treat text as a login screen when the real chat workspace is NOT mounted.
    // Note: Bale's official system chat preview literally says "دستگاه جدیدی وارد حساب شما شد",
    // so never match generic "ورود" / "وارد" words when workspace UI is present.
    const looksLikeLoginScreen =
        !hasStrongWorkspaceUi &&
        !hasComposer &&
        !hasSearchInput &&
        (hasTelOrPhone || hasOtpInput || BALE_LOGIN_SCREEN_RE.test(lowerText));

    if ((hasStrongWorkspaceUi || hasLegacyWorkspaceUi) && !hasPassword && !hasOtpInput && !hasTelOrPhone && !looksLikeLoginScreen) {
        return { stage: 'connected', hasChatUi: true, accountName };
    }
    if (hasPassword && !hasStrongWorkspaceUi && !hasSearchInput) {
        return { stage: 'awaiting_password', hasChatUi: false, accountName: '' };
    }
    if ((hasOtpInput || hasOtpText) && !hasStrongWorkspaceUi && !hasSearchInput) {
        return { stage: 'awaiting_code', hasChatUi: false, accountName: '' };
    }
    if (hasTelOrPhone || looksLikeLoginScreen) {
        return { stage: 'needs_login', hasChatUi: false, accountName: '' };
    }
    if (rawText.length < 30) {
        return { stage: 'loading', hasChatUi: false, accountName: '' };
    }
    return { stage: 'needs_login', hasChatUi: false, accountName: '' };
}

/**
 * Inspect `web.bale.ai` DOM inside the browser page to determine auth state and account hint.
 */
async function detectAuthState(page) {
    if (!page || page.isClosed()) {
        return { stage: 'disconnected', hasChatUi: false, accountName: '' };
    }
    try {
        const snapshot = await page.evaluate(() => {
            const isVisible = (el) => {
                if (!el) return false;
                const r = el.getBoundingClientRect?.();
                if (!r || r.width < 8 || r.height < 8) return false;
                const st = window.getComputedStyle?.(el);
                if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false;
                return true;
            };
            const isSearchLikeInput = (el) => {
                const hint = `${el.type || ''} ${el.name || ''} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
                return el.type === 'search' || /جستجو|search/.test(hint);
            };

            const text = (document.body?.innerText || '').trim();
            const inputs = Array.from(document.querySelectorAll('input')).filter(isVisible);
            const hasPassword = inputs.some((el) => el.type === 'password');
            const hasTelOrPhone = inputs.some((el) => {
                if (isSearchLikeInput(el)) return false;
                const hint = `${el.type || ''} ${el.name || ''} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''} ${el.inputMode || ''}`.toLowerCase();
                return el.type === 'tel' || /phone|mobile|شماره|موبایل/.test(hint);
            });
            const hasOtpInput = inputs.some((el) => {
                if (isSearchLikeInput(el)) return false;
                return el.maxLength === 1 || el.autocomplete === 'one-time-code' || /کد|code|otp/i.test(`${el.placeholder || ''} ${el.name || ''} ${el.getAttribute('aria-label') || ''}`);
            });

            const chatItems = document.querySelectorAll(
                '[data-testid*="chat"], [data-testid*="dialog"], [class*="dialog"], [class*="chat-list"] > *, [role="listitem"], [class*="DialogItem"], [class*="conversation"]'
            );
            const hasComposer = Boolean(
                document.querySelector('[contenteditable="true"], [contenteditable="plaintext-only"], div[role="textbox"], textarea[placeholder*="پیام"], textarea[placeholder*="نوشتن"], textarea[placeholder*="message" i], [data-testid*="message-input"]')
            );
            const hasSearchInput = inputs.some(isSearchLikeInput);
            const hasSearchButton = Array.from(document.querySelectorAll('button, [role="button"]')).some((el) => {
                const label = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`.toLowerCase();
                return /جستجو|search/.test(label);
            });
            const hasSidebarLinks = document.querySelectorAll('aside a, nav a, [class*="sidebar"] button, [class*="dialog-list"] *').length > 5;

            // Count compact rows that display a Persian/English clock time or Persian calendar month
            const timeRe = /(?:[0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2})|(?:[0-9۰-۹٠-٩]{1,2}\s+(?:فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند))|(?:دیروز|امروز)/;
            let timeLikeRowsCount = 0;
            const potentialRows = document.querySelectorAll('div, li, a, button');
            for (let i = 0; i < potentialRows.length && timeLikeRowsCount < 8; i++) {
                const el = potentialRows[i];
                const r = el.getBoundingClientRect();
                if (r.width < 150 || r.width > 560 || r.height < 42 || r.height > 115) continue;
                const txt = String(el.innerText || '').trim();
                if (txt.length < 4 || txt.length > 420 || !timeRe.test(txt)) continue;
                // Prefer leaf-ish rows (avoid counting nested parent wrappers)
                const childMatch = Array.from(el.children).some((ch) => {
                    const cr = ch.getBoundingClientRect();
                    return cr.width >= 150 && cr.height >= 42 && cr.height <= 115 && timeRe.test(String(ch.innerText || ''));
                });
                if (!childMatch) timeLikeRowsCount += 1;
            }

            let accountName = '';
            try {
                const headerEl = document.querySelector('[class*="profile"] [class*="name"], [class*="user-name"], [data-testid*="profile-name"]');
                if (headerEl?.textContent) accountName = headerEl.textContent.trim().slice(0, 60);
            } catch {}

            return {
                text,
                hasPassword,
                hasTelOrPhone,
                hasOtpInput,
                chatItemsCount: chatItems.length,
                timeLikeRowsCount,
                hasComposer,
                hasSearchInput,
                hasSearchButton,
                hasSidebarLinks,
                accountName
            };
        });
        return classifyBaleAuthSnapshot(snapshot);
    } catch {
        return { stage: 'loading', hasChatUi: false, accountName: '' };
    }
}

async function capturePageScreenshotSafe(page) {
    if (!page || page.isClosed()) return null;
    try {
        const b64 = await page.screenshot({
            type: 'jpeg',
            quality: 68,
            fullPage: false
        });
        const dataUrl = `data:image/jpeg;base64,${b64.toString('base64')}`;
        runtime.loginScreenshotDataUrl = dataUrl;
        runtime.loginScreenshotAt = new Date().toISOString();
        return dataUrl;
    } catch {
        return null;
    }
}

/**
 * Pure helper to normalize & filter scraped Bale Web chat rows (unit-testable without Puppeteer).
 */
export function normalizeScrapedBaleChats(rawRows, search = '', limit = 30) {
    const safeSearch = String(search || '').trim().toLowerCase();
    const safeLimit = clampInt(limit, 1, 80, 30);
    const chromeOnlyRe = /^(جستجو|تنظیمات|گفتگو|گفتگوها|مخاطبین|تماس|تماس‌ها|هوش مصنوعی|خدمات|همه|ایران|شخصی|کانال|کانال‌ها|گروه|گروه‌ها|بات|بات‌ها|بله|search|settings|all|channels|groups|bots|contacts|calls|chats)$/i;
    const chromePhraseRe = /فعال کردن اعلان پیام.?ها|برای شروع یکی از گفتگوها را انتخاب کنید/i;
    const timeTokenRe = /(?:[0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2})|(?:[0-9۰-۹٠-٩]{1,2}\s+(?:فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند))|(?:دیروز|امروز)/;
    const unreadNumRe = /^[0-9۰-۹٠-٩]{1,4}$/;

    const seen = new Set();
    const out = [];
    for (const row of (Array.isArray(rawRows) ? rawRows : [])) {
        if (out.length >= Math.max(safeLimit * 2, 40)) break;
        const rawText = String(row?.text || '').trim();
        if (!rawText || rawText.length < 2) continue;
        if (chromePhraseRe.test(rawText)) continue;

        const lines = rawText
            .split(/\n+/)
            .map((l) => l.trim().replace(/\s+/g, ' '))
            .filter(Boolean);
        if (lines.length === 0) continue;

        // If the first line is only a time or unread count (e.g., RTL flex order), pick the first text-rich line as title
        let titleIdx = lines.findIndex((l) => !timeTokenRe.test(l) && !unreadNumRe.test(l) && l.length >= 2);
        if (titleIdx === -1) titleIdx = 0;
        const title = lines[titleIdx].slice(0, 80);

        const timeLine = lines.find((l) => timeTokenRe.test(l) && l.length <= 28) || '';
        const previewCandidates = lines.filter((l, idx) => idx !== titleIdx && l !== timeLine && !unreadNumRe.test(l));
        const lastMessage = previewCandidates.join(' ').slice(0, 220);

        // Allow official "بله" channel row when it actually has a preview or timestamp; skip bare header label
        if (chromeOnlyRe.test(title) && !timeLine && !lastMessage) continue;
        if (/^(همه|ایران|شخصی|گفتگو|تماس|هوش مصنوعی|خدمات|مخاطبین|جستجو|تنظیمات)$/.test(title) && !timeLine) continue;

        const dedupKey = title.toLowerCase();
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        let unreadCount = Number(row?.unreadCount) || 0;
        if (!unreadCount) {
            const standaloneBadge = lines.find((l, idx) => idx !== titleIdx && unreadNumRe.test(l));
            if (standaloneBadge) {
                const digits = toEnglishDigits(standaloneBadge).replace(/\D/g, '');
                if (digits) unreadCount = Math.min(9999, parseInt(digits, 10) || 0);
            }
        }

        out.push({
            id: `chat_${out.length + 1}`,
            title,
            lastMessage,
            timeText: timeLine.slice(0, 25),
            unreadCount
        });
    }

    const filtered = safeSearch
        ? out.filter((r) => `${r.title} ${r.lastMessage}`.toLowerCase().includes(safeSearch))
        : out;
    return filtered.slice(0, safeLimit);
}

/**
 * Scrape visible chats/groups/channels from `web.bale.ai` safely across legacy and hashed CSS builds.
 */
async function scrapeVisibleChatsFromPage(page, search = '', limit = 30) {
    if (!page || page.isClosed()) return [];
    const safeLimit = clampInt(limit, 1, 80, 30);

    try {
        const rawRows = await page.evaluate((maxItems) => {
            const timeRe = /(?:[0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2})|(?:[0-9۰-۹٠-٩]{1,2}\s+(?:فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند))|(?:دیروز|امروز)/;
            const selectors = [
                '[data-testid*="dialog-item"]',
                '[data-testid*="chat-item"]',
                '[class*="DialogItem"]',
                '[class*="dialog-item"]',
                '[class*="chat-item"]',
                '[role="listbox"] [role="option"]',
                '[role="listitem"]',
                '[class*="dialog-list"] > div',
                '[class*="chat-list"] > div'
            ];

            let nodes = [];
            for (const sel of selectors) {
                const found = Array.from(document.querySelectorAll(sel)).filter((el) => (el.innerText || '').trim().length >= 2);
                if (found.length >= 2) {
                    nodes = found;
                    break;
                }
            }

            // Tier 2: Interactive row fallback (tabindex / links / role=button / li / button)
            if (nodes.length < 2) {
                const interactive = Array.from(document.querySelectorAll('div[tabindex="0"], a[href*="/chat"], div[role="button"], li, button')).filter((el) => {
                    const r = el.getBoundingClientRect();
                    if (r.width < 150 || r.width > 560 || r.height < 42 || r.height > 125) return false;
                    const txt = String(el.innerText || '').trim();
                    return txt.length >= 2 && txt.length <= 450;
                });
                const withTime = interactive.filter((el) => timeRe.test(String(el.innerText || '')));
                nodes = withTime.length >= 2 ? withTime : interactive;
            }

            // Tier 3: Structural geometry fallback for hashed React onClick rows
            if (nodes.length < 2) {
                const divs = Array.from(document.querySelectorAll('div')).filter((el) => {
                    const r = el.getBoundingClientRect();
                    if (r.width < 160 || r.width > 520 || r.height < 44 || r.height > 115) return false;
                    const txt = String(el.innerText || '').trim();
                    if (txt.length < 4 || txt.length > 420 || !timeRe.test(txt)) return false;
                    // Skip outer containers wrapping another row with its own timestamp
                    const hasChildRow = Array.from(el.children).some((ch) => {
                        const cr = ch.getBoundingClientRect();
                        return cr.width >= 160 && cr.height >= 44 && cr.height <= 115 && timeRe.test(String(ch.innerText || ''));
                    });
                    if (hasChildRow) return false;
                    return true;
                });
                nodes = divs;
            }

            return nodes.slice(0, maxItems).map((el) => {
                let unreadCount = 0;
                const badgeEl = el.querySelector('[class*="badge"], [class*="unread"], [data-testid*="unread"]');
                if (badgeEl) {
                    const digits = String(badgeEl.textContent || '')
                        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
                        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                        .replace(/\D/g, '');
                    if (digits) unreadCount = Math.min(9999, parseInt(digits, 10) || 0);
                }
                return {
                    text: String(el.innerText || '').trim(),
                    unreadCount
                };
            });
        }, Math.max(safeLimit * 3, 60));

        return normalizeScrapedBaleChats(rawRows, search, safeLimit);
    } catch {
        return [];
    }
}

async function openChatByQuery(page, targetQuery) {
    const clean = sanitizeText(targetQuery, 120);
    if (!clean) return { ok: false, error: 'نام مخاطب، گروه، کانال یا شماره مقصد الزامی است.' };

    const normalizedPhone = normalizeIranPhone(clean);
    const searchToken = normalizedPhone.length >= 10 ? normalizedPhone : clean;

    try {
        // 1. First try clicking the innermost visible chat row matching directly
        const clickedDirect = await page.evaluate((needle) => {
            const q = String(needle || '').trim().toLowerCase();
            if (!q) return false;
            const candidates = Array.from(document.querySelectorAll(
                '[data-testid*="dialog-item"], [data-testid*="chat-item"], [class*="DialogItem"], [class*="dialog-item"], [class*="chat-item"], [role="listitem"], [role="option"], div[tabindex="0"], div[role="button"], li, a, button, div'
            )).filter((el) => {
                const r = el.getBoundingClientRect();
                if (r.width < 120 || r.width > 560 || r.height < 36 || r.height > 125) return false;
                const txt = String(el.innerText || '').trim().toLowerCase();
                return txt && txt.length <= 420 && txt.includes(q);
            });
            // Sort smallest area first so we click the exact row, never a wrapper panel
            candidates.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (ra.width * ra.height) - (rb.width * rb.height);
            });
            if (candidates.length > 0) {
                candidates[0].click();
                return true;
            }
            return false;
        }, clean);

        if (clickedDirect) {
            await sleep(900);
            return { ok: true, method: 'direct_list' };
        }

        // 2. Otherwise use the Bale Web search box (clicking the magnifying glass button first if hidden)
        const searchSel = 'input[type="search"], input[placeholder*="جستجو"], input[placeholder*="search" i]';
        let searchInput = await page.$(searchSel);
        if (!searchInput) {
            const openedSearch = await page.evaluate(() => {
                const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
                const btn = btns.find((b) => {
                    const hint = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''}`.toLowerCase();
                    return /جستجو|search/.test(hint);
                });
                if (btn) {
                    btn.click();
                    return true;
                }
                return false;
            });
            if (openedSearch) {
                await sleep(600);
                searchInput = await page.$(searchSel);
            }
        }
        if (!searchInput) {
            return { ok: false, error: 'کادر جستجوی بله وب پیدا نشد (احتمالاً صفحه هنوز کاملاً بارگذاری نشده است).' };
        }

        await searchInput.click({ clickCount: 3 });
        await page.keyboard.press('Backspace');
        await searchInput.type(searchToken, { delay: 30 });
        await sleep(1600);

        const clickedSearch = await page.evaluate((needle) => {
            const q = String(needle || '').trim().toLowerCase();
            const candidates = Array.from(document.querySelectorAll(
                '[data-testid*="dialog-item"], [data-testid*="chat-item"], [data-testid*="search-result"], [class*="DialogItem"], [class*="dialog-item"], [class*="chat-item"], [class*="search-item"], [role="listitem"], [role="option"], div[tabindex="0"], div[role="button"], li'
            )).filter((el) => {
                const r = el.getBoundingClientRect();
                return r.width >= 120 && r.width <= 560 && r.height >= 36 && r.height <= 125 && (el.innerText || '').trim().length > 1;
            });
            const matches = candidates.filter((el) => {
                const txt = String(el.innerText || '').trim().toLowerCase();
                return txt && (txt.includes(q) || q.includes(txt.split('\n')[0].trim()));
            });
            const list = matches.length > 0 ? matches : candidates.filter((el) => el.getBoundingClientRect().top > 90);
            list.sort((a, b) => {
                const ra = a.getBoundingClientRect();
                const rb = b.getBoundingClientRect();
                return (ra.width * ra.height) - (rb.width * rb.height);
            });
            if (list.length > 0) {
                list[0].click();
                return true;
            }
            return false;
        }, clean);

        if (!clickedSearch) {
            await page.keyboard.press('Escape').catch(() => {});
            return { ok: false, error: `گفتگو یا مخاطب «${clean}» در بله وب پیدا نشد.` };
        }

        await sleep(1100);
        return { ok: true, method: 'search' };
    } catch (err) {
        return { ok: false, error: `خطا در باز کردن گفتگو در بله وب: ${err?.message || err}` };
    }
}

async function readMessagesFromOpenChat(page, limit = 25) {
    const safeLimit = clampInt(limit, 1, 80, 25);
    try {
        return await page.evaluate((maxCount) => {
            const msgNodes = Array.from(document.querySelectorAll(
                '[data-testid*="message"], [class*="MessageItem"], [class*="message-item"], [class*="bubble"], [class*="Bubble"]'
            )).filter((el) => {
                const txt = String(el.innerText || '').trim();
                return txt.length > 0 && txt.length < 4000;
            });

            const tail = msgNodes.slice(-maxCount);
            return tail.map((el, idx) => {
                const cls = String(el.className || '');
                const isOut = /\b(out|outgoing|sent|from-me|self|own)\b/i.test(cls);
                const lines = String(el.innerText || '').trim().split(/\n+/).map((l) => l.trim()).filter(Boolean);
                const timeText = lines.find((l) => /^[0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}$/.test(l)) || '';
                const textLines = lines.filter((l) => l !== timeText);
                return {
                    index: idx + 1,
                    direction: isOut ? 'outbound' : 'inbound',
                    text: textLines.join('\n').slice(0, 1200),
                    timeText
                };
            });
        }, safeLimit);
    } catch {
        return [];
    }
}

async function markBaleConnectedFromDetection(detected) {
    const wasReady = runtime.isReady;
    const store = loadStore();
    runtime.isReady = true;
    runtime.authStage = 'connected';
    runtime.autoRecovering = false;
    runtime.recoveryAttempts = 0;
    runtime.lastError = null;
    runtime.loginScreenshotDataUrl = null;
    if (!wasReady) {
        runtime.connectedAt = new Date().toISOString();
    }
    runtime.accountInfo = {
        displayName: detected?.accountName || runtime.accountInfo?.displayName || store.config.registeredPhone || 'کاربر بله',
        phone: store.config.registeredPhone || '',
        url: BALE_WEB_URL
    };
    if (!store.config.enabled) {
        store.config.enabled = true;
        saveStore();
    }
    if (!wasReady) {
        appendAuditLog({
            direction: 'system',
            status: 'connected',
            source: 'system',
            message: 'نشست کاربری بله وب با موفقیت متصل شد.'
        });
    }
    startSyncInterval();
    processSendQueue();
}

async function pollBaleChatsAndReplies() {
    if (!runtime.page || runtime.page.isClosed()) return;
    await withPageLock(async () => {
        if (!runtime.page || runtime.page.isClosed()) return;
        const auth = await detectAuthState(runtime.page);
        if (auth.stage !== 'connected') {
            runtime.isReady = false;
            runtime.authStage = auth.stage;
            await capturePageScreenshotSafe(runtime.page);
            return;
        }
        if (!runtime.isReady) {
            await markBaleConnectedFromDetection(auth);
        } else if (auth.accountName && (!runtime.accountInfo || !runtime.accountInfo.displayName)) {
            runtime.accountInfo = { ...(runtime.accountInfo || {}), displayName: auth.accountName };
        }
        const chats = await scrapeVisibleChatsFromPage(runtime.page, '', 40);
        if (chats.length > 0) {
            const store = loadStore();
            const prevByTitle = new Map((runtime.cachedChats || []).map((c) => [c.title, c.lastMessage]));
            let added = false;
            for (const c of chats) {
                const prevMsg = prevByTitle.get(c.title);
                if (c.lastMessage && prevMsg !== undefined && prevMsg !== c.lastMessage && c.unreadCount > 0) {
                    const replyRec = {
                        id: crypto.randomBytes(6).toString('hex'),
                        timestamp: new Date().toISOString(),
                        timeStr: `${new Date().toLocaleTimeString('fa-IR', { hour12: false, timeZone: 'Asia/Tehran' })} - ${new Date().toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
                        chatTitle: c.title,
                        message: c.lastMessage,
                        unreadCount: c.unreadCount
                    };
                    store.incomingReplies.unshift(replyRec);
                    added = true;
                }
            }
            if (added) {
                if (store.incomingReplies.length > MAX_REPLIES) {
                    store.incomingReplies.length = MAX_REPLIES;
                }
                saveStore();
            }
            runtime.cachedChats = chats;
            runtime.cachedChatsAt = new Date().toISOString();
        }
    });
}

function startSyncInterval() {
    if (runtime.syncInterval) return;
    const iv = setInterval(() => {
        if (runtime.intentionalStop || !runtime.page || runtime.page.isClosed()) return;
        // Gently poll both when connected (chat/reply sync) and while waiting for delayed session load
        pollBaleChatsAndReplies().catch(() => {});
    }, 30000);
    iv.unref?.();
    runtime.syncInterval = iv;
}

export async function initBaleWeb({ isAutoRecovery = false, inlineLockRetryDone = false } = {}) {
    if (isAutoRecovery && process.env.BACKGROUND_WORKERS_ENABLED === 'false') {
        runtime.autoRecovering = false;
        return { started: false, skippedStandby: true };
    }
    if (runtime.browser && (runtime.isInitializing || runtime.isReady)) {
        return { started: false, alreadyActive: true, authStage: runtime.authStage };
    }

    clearRecoveryTimer();
    runtime.intentionalStop = false;
    const myGen = ++runtime.initGeneration;
    if (!isAutoRecovery) {
        runtime.recoveryAttempts = 0;
        runtime.autoRecovering = false;
    }

    try {
        const heapUsed = v8.getHeapStatistics().used_heap_size;
        if (heapUsed > BOOT_HEAP_LIMIT_BYTES) {
            const msg = 'حافظه سرور در حال حاضر بالاست؛ راه‌اندازی بله وب موقتاً متوقف شد تا سرور پایدار بماند.';
            runtime.lastError = msg;
            if (hasExistingBaleWebSession()) scheduleAutoRecovery('low_heap');
            return { started: false, error: msg };
        }
    } catch {}

    runtime.isInitializing = true;
    runtime.authStage = 'loading';
    runtime.lastError = isAutoRecovery ? 'در حال بازیابی خودکار نشست بله وب...' : null;

    try {
        if (!fs.existsSync(BALE_WEB_AUTH_DIR)) {
            fs.mkdirSync(BALE_WEB_AUTH_DIR, { recursive: true });
        }
        sweepQuarantinedSessionDirs(BALE_WEB_AUTH_DIR);
        prepareSessionForLaunch(BALE_WEB_AUTH_DIR, BALE_SESSION_FOLDER, { knownPid: runtime.browserPid });
        runtime.browserPid = null;

        const store = loadStore();
        const proxyUrl = String(store.config.proxyUrl || '').trim();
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
            '--js-flags=--max-old-space-size=320',
            '--no-default-browser-check',
            '--window-size=1100,780'
        ];
        if (proxyUrl && /^(https?|socks5h?):\/\//i.test(proxyUrl)) {
            puppeteerArgs.push(`--proxy-server=${proxyUrl}`);
            puppeteerArgs.push('--proxy-bypass-list=<-loopback>');
        } else {
            // Bale is a domestic Iranian service — bypass broken/foreign proxy by default!
            puppeteerArgs.push('--no-proxy-server');
        }

        const executablePath = findChromeExecutable();
        runtime.lastChromePath = executablePath;

        const launchOpts = {
            headless: true,
            userDataDir: getBaleSessionDir(),
            args: puppeteerArgs,
            defaultViewport: { width: 1080, height: 760 }
        };
        if (executablePath) {
            launchOpts.executablePath = executablePath;
        }

        const browser = await puppeteer.launch(launchOpts);
        if (runtime.initGeneration !== myGen || runtime.intentionalStop) {
            await closeClientGracefully({ client: browser, sessionFolder: BALE_SESSION_FOLDER, timeoutMs: 2000 });
            return { started: false };
        }

        runtime.browser = browser;
        runtime.browserPid = extractBrowserPid(browser);

        browser.on('disconnected', () => {
            if (runtime.initGeneration !== myGen) return;
            clearSyncInterval();
            runtime.browser = null;
            runtime.page = null;
            runtime.browserPid = null;
            runtime.isReady = false;
            runtime.isInitializing = false;
            runtime.authStage = 'disconnected';
            runtime.disconnectedAt = new Date().toISOString();
            if (!runtime.intentionalStop) {
                runtime.lastError = 'ارتباط مرورگر بله وب قطع شد؛ در حال بازیابی خودکار نشست...';
                scheduleAutoRecovery('browser_disconnected');
            }
        });

        const pages = await browser.pages();
        const page = pages[0] || await browser.newPage();
        runtime.page = page;
        await page.setUserAgent(
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'
        );
        page.setDefaultTimeout(25000);

        // Navigate asynchronously so HTTP endpoint returns quickly
        (async () => {
            try {
                await page.goto(BALE_WEB_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
                await sleep(3500);
                if (runtime.initGeneration !== myGen) return;

                await dismissBaleInstallAndIntroModals(page);
                let detected = await detectAuthState(page);
                for (let retry = 0; retry < 3 && detected.stage === 'loading'; retry++) {
                    await sleep(3200);
                    if (runtime.initGeneration !== myGen) return;
                    await dismissBaleInstallAndIntroModals(page);
                    detected = await detectAuthState(page);
                }

                runtime.isInitializing = false;
                runtime.authStage = detected.stage;
                if (detected.stage === 'connected') {
                    await markBaleConnectedFromDetection(detected);
                    pollBaleChatsAndReplies().catch(() => {});
                } else {
                    runtime.isReady = false;
                    runtime.autoRecovering = false;
                    await capturePageScreenshotSafe(page);
                    // Keep lightweight watcher active so delayed IndexedDB session restores auto-flip to connected
                    startSyncInterval();
                }
            } catch (navErr) {
                if (runtime.initGeneration !== myGen) return;
                runtime.isInitializing = false;
                runtime.isReady = false;
                runtime.authStage = 'error';
                runtime.lastError = `خطا در باز کردن web.bale.ai: ${navErr?.message || navErr}`;
                if (!runtime.intentionalStop && isTransientLaunchError(navErr) && hasExistingBaleWebSession()) {
                    scheduleAutoRecovery('nav_error');
                }
            }
        })();

        return { started: true, authStage: 'loading' };
    } catch (err) {
        const prevPid = runtime.browserPid;
        runtime.isInitializing = false;
        runtime.isReady = false;
        runtime.browser = null;
        runtime.page = null;
        runtime.browserPid = null;

        if (!runtime.intentionalStop && !inlineLockRetryDone && isBrowserAlreadyRunningError(err)) {
            await closeClientGracefully({ client: null, sessionFolder: BALE_SESSION_FOLDER, knownPid: prevPid, timeoutMs: 2000 });
            await sleep(1200);
            return await initBaleWeb({ isAutoRecovery, inlineLockRetryDone: true });
        }

        runtime.authStage = 'error';
        runtime.lastError = formatResilientBrowserError(err, 'بله وب');
        if (!runtime.intentionalStop && isTransientLaunchError(err) && hasExistingBaleWebSession()) {
            scheduleAutoRecovery('init_error');
        }
        return { started: false, error: runtime.lastError };
    }
}

export async function restartBaleWeb({ clean = false } = {}) {
    runtime.intentionalStop = true;
    clearRecoveryTimer();
    clearSyncInterval();
    runtime.initGeneration += 1;

    const oldBrowser = runtime.browser;
    const oldPid = runtime.browserPid;
    runtime.browser = null;
    runtime.page = null;
    runtime.browserPid = null;
    runtime.isReady = false;
    runtime.isInitializing = false;
    runtime.autoRecovering = false;
    runtime.recoveryAttempts = 0;
    runtime.authStage = 'disconnected';
    runtime.loginScreenshotDataUrl = null;
    runtime.accountInfo = null;

    await closeClientGracefully({
        client: oldBrowser,
        sessionFolder: BALE_SESSION_FOLDER,
        knownPid: oldPid,
        timeoutMs: 3000
    });

    if (clean) {
        const rmRes = await removeSessionDirWithRetry(BALE_WEB_AUTH_DIR, BALE_SESSION_FOLDER, {
            knownPid: oldPid,
            maxAttempts: 5
        });
        if (!rmRes.ok) {
            runtime.lastError = formatResilientBrowserError(rmRes.error, 'بله وب');
            return { started: false, error: runtime.lastError };
        }
        runtime.cachedChats = [];
    } else {
        prepareSessionForLaunch(BALE_WEB_AUTH_DIR, BALE_SESSION_FOLDER, { knownPid: oldPid });
    }

    await sleep(900);
    return await initBaleWeb();
}

export async function logoutBaleWeb() {
    runtime.intentionalStop = true;
    clearRecoveryTimer();
    clearSyncInterval();
    runtime.initGeneration += 1;

    const oldBrowser = runtime.browser;
    const oldPid = runtime.browserPid;
    runtime.browser = null;
    runtime.page = null;
    runtime.browserPid = null;
    runtime.isReady = false;
    runtime.isInitializing = false;
    runtime.autoRecovering = false;
    runtime.recoveryAttempts = 0;
    runtime.authStage = 'disconnected';
    runtime.loginScreenshotDataUrl = null;
    runtime.accountInfo = null;
    runtime.lastError = null;
    runtime.cachedChats = [];

    await closeClientGracefully({
        client: oldBrowser,
        sessionFolder: BALE_SESSION_FOLDER,
        knownPid: oldPid,
        timeoutMs: 3000
    });

    const rmRes = await removeSessionDirWithRetry(BALE_WEB_AUTH_DIR, BALE_SESSION_FOLDER, {
        knownPid: oldPid,
        maxAttempts: 5
    });
    if (!rmRes.ok) {
        runtime.lastError = formatResilientBrowserError(rmRes.error, 'بله وب');
        return { success: false, error: runtime.lastError };
    }

    const store = loadStore();
    store.config.enabled = false;
    store.config.registeredPhone = '';
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'logout',
        source: 'system',
        message: 'خروج کامل از نشست بله وب انجام شد.'
    });
    return { success: true };
}

export async function shutdownBaleWebGracefully() {
    runtime.intentionalStop = true;
    clearRecoveryTimer();
    clearSyncInterval();
    runtime.initGeneration += 1;
    const active = runtime.browser;
    const knownPid = runtime.browserPid;
    runtime.browser = null;
    runtime.page = null;
    runtime.browserPid = null;
    runtime.isReady = false;
    runtime.isInitializing = false;
    runtime.autoRecovering = false;
    if (active || knownPid) {
        await closeClientGracefully({
            client: active,
            sessionFolder: BALE_SESSION_FOLDER,
            knownPid,
            timeoutMs: 2500
        });
    }
}

async function dismissBaleInstallAndIntroModals(page) {
    let clickedTotal = 0;
    for (let round = 0; round < 2; round++) {
        try {
            const clicked = await page.evaluate(() => {
                const dismissRe = /^(متوجه شدم|باشه|فهمیدم|رد کردن|فعلا نه|فعلاً نه|بعدا|بعداً|بستن|انصراف|got it|ok|okay|dismiss|close|skip|not now)$/i;
                const candidates = Array.from(document.querySelectorAll('button, [role="button"], a'));
                for (const el of candidates) {
                    const rect = el.getBoundingClientRect();
                    if (!rect || rect.width < 12 || rect.height < 12) continue;
                    const txt = String(el.innerText || el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
                    if (!txt) continue;
                    if (dismissRe.test(txt) || /متوجه شدم|نصب نسخه وب|got it/i.test(txt)) {
                        if (txt.length <= 32) {
                            el.click();
                            return txt;
                        }
                    }
                }
                // Fallback: close icon button inside a visible modal/dialog
                const closeBtn = document.querySelector('[role="dialog"] button[aria-label*="close" i], [role="dialog"] button[aria-label*="بستن"], .modal button.close');
                if (closeBtn) {
                    closeBtn.click();
                    return 'dialog_close';
                }
                return null;
            });
            if (clicked) {
                clickedTotal += 1;
                await sleep(450);
            } else {
                break;
            }
        } catch {
            break;
        }
    }
    return clickedTotal;
}

async function clickBaleStartLoginButtonIfPresent(page) {
    try {
        const clicked = await page.evaluate(() => {
            const startRe = /ورود با شماره|ورود به بله|شروع گفتگو|شروع|ورود|login|sign in|log in|start messaging/i;
            const btns = Array.from(document.querySelectorAll('button, [role="button"], a'));
            for (const b of btns) {
                const rect = b.getBoundingClientRect();
                if (!rect || rect.width < 20 || rect.height < 20) continue;
                const txt = String(b.innerText || b.textContent || '').trim().replace(/\s+/g, ' ');
                if (txt && txt.length <= 36 && startRe.test(txt) && !b.disabled) {
                    b.click();
                    return txt;
                }
            }
            return null;
        });
        if (clicked) {
            await sleep(900);
            return true;
        }
    } catch {}
    return false;
}

async function findVisibleBaleInput(page, selectorList) {
    for (const sel of selectorList) {
        const handles = await page.$$(sel);
        for (const h of handles) {
            try {
                const box = await h.boundingBox();
                if (box && box.width > 20 && box.height > 12) {
                    return h;
                }
            } catch {}
        }
    }
    return null;
}

export async function refreshBaleSnapshot() {
    if (!runtime.page || runtime.page.isClosed()) {
        return getBaleWebStatus();
    }
    await withPageLock(async () => {
        if (!runtime.isReady) {
            await dismissBaleInstallAndIntroModals(runtime.page);
        }
        const detected = await detectAuthState(runtime.page);
        runtime.authStage = detected.stage;
        if (detected.stage === 'connected') {
            if (!runtime.isReady) {
                runtime.isReady = true;
                runtime.connectedAt = new Date().toISOString();
                runtime.lastError = null;
                runtime.loginScreenshotDataUrl = null;
                startSyncInterval();
                processSendQueue();
            }
            const store = loadStore();
            store.config.enabled = true;
            saveStore();
            runtime.accountInfo = {
                displayName: detected.accountName || runtime.accountInfo?.displayName || '',
                phone: store.config.registeredPhone || '',
                url: BALE_WEB_URL
            };
            const chats = await scrapeVisibleChatsFromPage(runtime.page, '', 35);
            if (chats.length > 0) {
                runtime.cachedChats = chats;
                runtime.cachedChatsAt = new Date().toISOString();
            }
        } else {
            runtime.isReady = false;
            await capturePageScreenshotSafe(runtime.page);
        }
    });
    return getBaleWebStatus();
}

export async function submitBalePhone(rawPhone) {
    const cleanPhone = normalizeIranPhone(rawPhone);
    if (!/^09\d{9}$/.test(cleanPhone)) {
        return { ok: false, status: 400, error: 'شماره موبایل نامعتبر است (مثال صحیح: 09121234567).' };
    }
    if (!runtime.page || runtime.page.isClosed()) {
        return { ok: false, status: 409, error: 'مرورگر بله وب هنوز فعال نشده است. ابتدا روی «فعال‌سازی بله وب» بزنید.' };
    }

    return await withPageLock(async () => {
        try {
            const page = runtime.page;
            const phoneSelectors = [
                'input[type="tel"]',
                'input[inputmode="tel"]',
                'input[placeholder*="شماره"]',
                'input[placeholder*="موبایل"]',
                'input[placeholder*="phone" i]',
                'input[inputmode="numeric"]',
                'input[type="text"]'
            ];

            await dismissBaleInstallAndIntroModals(page);
            let phoneInput = await findVisibleBaleInput(page, phoneSelectors);
            if (!phoneInput) {
                // Handle welcome/splash screen button (e.g. "ورود" / "شروع") after dismissing install popup
                await clickBaleStartLoginButtonIfPresent(page);
                await dismissBaleInstallAndIntroModals(page);
                phoneInput = await findVisibleBaleInput(page, phoneSelectors);
            }
            if (!phoneInput) {
                await capturePageScreenshotSafe(page);
                return { ok: false, status: 409, error: 'فیلد ورود شماره موبایل روی صفحه web.bale.ai یافت نشد. دکمه «تازه‌سازی صفحه» را بزنید و تصویر را بررسی کنید.' };
            }
            await phoneInput.click({ clickCount: 3 });
            await page.keyboard.press('Backspace');
            await phoneInput.type(cleanPhone, { delay: 45 });
            await sleep(300);

            // Try clicking primary submit button or pressing Enter
            const clicked = await page.evaluate(() => {
                const btns = Array.from(document.querySelectorAll('button[type="submit"], button'));
                const target = btns.find((b) => /ادامه|بعدی|ارسال|دریافت کد|ورود|next|continue|submit|send/i.test(String(b.innerText || '')));
                if (target && !target.disabled) {
                    target.click();
                    return true;
                }
                return false;
            });
            if (!clicked) {
                await page.keyboard.press('Enter');
            }

            const store = loadStore();
            store.config.registeredPhone = cleanPhone;
            saveStore();

            await sleep(2800);
            const detected = await detectAuthState(page);
            runtime.authStage = detected.stage === 'connected' ? 'connected' : (detected.stage === 'awaiting_password' ? 'awaiting_password' : 'awaiting_code');
            if (detected.stage === 'connected') {
                runtime.isReady = true;
                runtime.connectedAt = new Date().toISOString();
                runtime.loginScreenshotDataUrl = null;
                startSyncInterval();
            } else {
                await capturePageScreenshotSafe(page);
            }
            return { ok: true, status: getBaleWebStatus() };
        } catch (err) {
            return { ok: false, status: 500, error: `خطا در ارسال شماره به بله وب: ${err?.message || err}` };
        }
    });
}

export async function submitBaleCode(rawCode) {
    const code = toEnglishDigits(rawCode).replace(/\D/g, '');
    if (code.length < 4 || code.length > 8) {
        return { ok: false, status: 400, error: 'کد تأیید نامعتبر است.' };
    }
    if (!runtime.page || runtime.page.isClosed()) {
        return { ok: false, status: 409, error: 'مرورگر بله وب فعال نیست.' };
    }

    return await withPageLock(async () => {
        try {
            const page = runtime.page;
            await dismissBaleInstallAndIntroModals(page);
            const singleBoxes = await page.$$('input[maxlength="1"]');
            if (singleBoxes.length >= 4) {
                for (let i = 0; i < Math.min(singleBoxes.length, code.length); i++) {
                    await singleBoxes[i].click();
                    await singleBoxes[i].type(code[i], { delay: 35 });
                }
            } else {
                const otpInput = await findVisibleBaleInput(page, [
                    'input[autocomplete="one-time-code"]',
                    'input[inputmode="numeric"]',
                    'input[type="tel"]',
                    'input[type="number"]',
                    'input[type="text"]'
                ]);
                if (!otpInput) {
                    await capturePageScreenshotSafe(page);
                    return { ok: false, status: 409, error: 'کادر وارد کردن کد تأیید روی صفحه بله وب پیدا نشد.' };
                }
                await otpInput.click({ clickCount: 3 });
                await page.keyboard.press('Backspace');
                await otpInput.type(code, { delay: 45 });
            }

            await sleep(400);
            const clicked = await page.evaluate(() => {
                const btns = Array.from(document.querySelectorAll('button[type="submit"], button'));
                const target = btns.find((b) => /تأیید|تایید|ورود|ادامه|بعدی|confirm|verify|next|submit/i.test(String(b.innerText || '')));
                if (target && !target.disabled) {
                    target.click();
                    return true;
                }
                return false;
            });
            if (!clicked) {
                await page.keyboard.press('Enter');
            }

            await sleep(3800);
            const detected = await detectAuthState(page);
            runtime.authStage = detected.stage;
            if (detected.stage === 'connected') {
                runtime.isReady = true;
                runtime.lastError = null;
                runtime.connectedAt = new Date().toISOString();
                runtime.loginScreenshotDataUrl = null;
                const store = loadStore();
                store.config.enabled = true;
                saveStore();
                runtime.accountInfo = {
                    displayName: detected.accountName || '',
                    phone: store.config.registeredPhone || '',
                    url: BALE_WEB_URL
                };
                appendAuditLog({
                    direction: 'system',
                    status: 'connected',
                    source: 'auth',
                    message: 'ورود به حساب کاربری بله وب با موفقیت تکمیل شد.'
                });
                startSyncInterval();
                pollBaleChatsAndReplies().catch(() => {});
            } else {
                await capturePageScreenshotSafe(page);
            }
            return { ok: true, status: getBaleWebStatus() };
        } catch (err) {
            return { ok: false, status: 500, error: `خطا در ثبت کد تأیید بله وب: ${err?.message || err}` };
        }
    });
}

export async function submitBalePassword(rawPassword) {
    const password = String(rawPassword || '');
    if (!password) {
        return { ok: false, status: 400, error: 'رمز عبور دو مرحله‌ای الزامی است.' };
    }
    if (!runtime.page || runtime.page.isClosed()) {
        return { ok: false, status: 409, error: 'مرورگر بله وب فعال نیست.' };
    }

    return await withPageLock(async () => {
        try {
            const page = runtime.page;
            const pwInput = await page.$('input[type="password"]');
            if (!pwInput) {
                await capturePageScreenshotSafe(page);
                return { ok: false, status: 409, error: 'فیلد رمز عبور دو مرحله‌ای روی صفحه بله وب پیدا نشد.' };
            }
            await pwInput.click({ clickCount: 3 });
            await page.keyboard.press('Backspace');
            await pwInput.type(password, { delay: 35 });
            await page.keyboard.press('Enter');
            await sleep(3800);

            const detected = await detectAuthState(page);
            runtime.authStage = detected.stage;
            if (detected.stage === 'connected') {
                runtime.isReady = true;
                runtime.lastError = null;
                runtime.connectedAt = new Date().toISOString();
                runtime.loginScreenshotDataUrl = null;
                const store = loadStore();
                store.config.enabled = true;
                saveStore();
                startSyncInterval();
                pollBaleChatsAndReplies().catch(() => {});
            } else {
                await capturePageScreenshotSafe(page);
            }
            return { ok: true, status: getBaleWebStatus() };
        } catch (err) {
            return { ok: false, status: 500, error: `خطا در ثبت رمز دو مرحله‌ای بله وب: ${err?.message || err}` };
        }
    });
}

export async function listBaleChats({ search = '', limit = 30 } = {}) {
    if (!runtime.isReady || !runtime.page || runtime.page.isClosed()) {
        // Return cached snapshot honestly when offline so UI/agent can still inspect last known state
        const safeSearch = String(search || '').trim().toLowerCase();
        const filtered = safeSearch
            ? runtime.cachedChats.filter((c) => `${c.title} ${c.lastMessage}`.toLowerCase().includes(safeSearch))
            : runtime.cachedChats;
        return {
            ok: false,
            connected: false,
            error: 'نشست بله وب در حال حاضر متصل نیست.',
            cached: true,
            cachedAt: runtime.cachedChatsAt,
            chats: filtered.slice(0, clampInt(limit, 1, 80, 30))
        };
    }

    return await withPageLock(async () => {
        const chats = await scrapeVisibleChatsFromPage(runtime.page, search, limit);
        if (!search && chats.length > 0) {
            runtime.cachedChats = chats;
            runtime.cachedChatsAt = new Date().toISOString();
        }
        return {
            ok: true,
            connected: true,
            count: chats.length,
            fetchedAt: new Date().toISOString(),
            chats
        };
    });
}

export async function readBaleChatMessages({ chatQuery = '', limit = 25 } = {}) {
    const cleanQuery = sanitizeText(chatQuery, 120);
    if (!cleanQuery) {
        return { ok: false, error: 'نام گفتگو، گروه، کانال یا شماره مخاطب الزامی است.' };
    }
    if (!runtime.isReady || !runtime.page || runtime.page.isClosed()) {
        return { ok: false, connected: false, error: 'نشست بله وب متصل نیست.' };
    }

    return await withPageLock(async () => {
        const opened = await openChatByQuery(runtime.page, cleanQuery);
        if (!opened.ok) return { ok: false, connected: true, error: opened.error };
        const messages = await readMessagesFromOpenChat(runtime.page, limit);
        return {
            ok: true,
            connected: true,
            chatQuery: cleanQuery,
            count: messages.length,
            messages: messages.map((m) => ({ ...m, untrustedExternalData: true }))
        };
    });
}

export function validateAndDecodeBaleMedia(mediaBase64, mediaMimeType, mediaFileName) {
    if (!mediaBase64) return { ok: true, media: null };
    const dataUrlMatch = String(mediaBase64).match(/^data:([^;]+);base64,/i);
    const inferredMime = dataUrlMatch ? dataUrlMatch[1] : '';
    let cleanMime = String(mediaMimeType || inferredMime || '').trim().toLowerCase();
    if (cleanMime === 'image/jpg') cleanMime = 'image/jpeg';
    if (!ALLOWED_BALE_MEDIA_MIMES.has(cleanMime)) {
        return { ok: false, error: 'فرمت فایل پیوست در بله مجاز نیست (فقط JPG, PNG, WEBP, GIF, PDF).' };
    }
    const rawB64 = String(mediaBase64).replace(/^data:[^;]+;base64,/i, '').trim();
    const estBytes = Math.floor((rawB64.length * 3) / 4);
    if (estBytes <= 0 || estBytes > MAX_MEDIA_BYTES) {
        return { ok: false, error: 'حجم فایل پیوست برای بله باید کمتر از ۵ مگابایت باشد.' };
    }
    const buf = Buffer.from(rawB64, 'base64');
    if (!buf.length || buf.length > MAX_MEDIA_BYTES) {
        return { ok: false, error: 'داده فایل پیوست معتبر نیست یا حجم آن بیش از ۵ مگابایت است.' };
    }
    const expectedExt = BALE_MIME_EXT_MAP[cleanMime] || '.bin';
    const rawName = String(mediaFileName || `attachment${expectedExt}`)
        .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF ]/g, '')
        .trim()
        .slice(0, 80) || `attachment${expectedExt}`;
    const safeName = rawName.toLowerCase().endsWith(expectedExt)
        ? rawName
        : `${rawName.replace(/\.[^.]+$/, '')}${expectedExt}`;
    return {
        ok: true,
        media: {
            base64: rawB64,
            mimeType: cleanMime,
            fileName: safeName,
            ext: expectedExt,
            sizeBytes: buf.length,
            isImage: cleanMime.startsWith('image/')
        }
    };
}

async function typeMultilineText(page, text) {
    const lines = String(text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        if (lines[i]) await page.keyboard.type(lines[i], { delay: 10 });
        if (i < lines.length - 1) {
            await page.keyboard.down('Shift');
            await page.keyboard.press('Enter');
            await page.keyboard.up('Shift');
        }
    }
}

async function sendMediaViaBalePage(page, media, caption = '') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delkam-bale-'));
    const tempFilePath = path.join(tmpDir, media.fileName || `upload${media.ext || '.jpg'}`);
    try {
        fs.writeFileSync(tempFilePath, Buffer.from(media.base64, 'base64'));

        // Strategy A: reuse an existing file input inside Bale Web chat view
        const inputHandle = await page.evaluateHandle((isImage) => {
            const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
            if (!inputs.length) return null;
            if (isImage) {
                const imgInput = inputs.find((el) => /image|\*/i.test(String(el.getAttribute('accept') || '')));
                if (imgInput) return imgInput;
            }
            return inputs[inputs.length - 1];
        }, Boolean(media.isImage));

        let uploaded = false;
        const fileInputEl = inputHandle.asElement();
        if (fileInputEl) {
            await fileInputEl.uploadFile(tempFilePath);
            uploaded = true;
        }
        await inputHandle.dispose().catch(() => {});

        // Strategy B: click the Bale Web attachment/paperclip button next to the composer
        if (!uploaded) {
            const chooserPromise = page.waitForFileChooser({ timeout: 5000 }).catch(() => null);
            const clickedAttach = await page.evaluate(() => {
                const btns = Array.from(document.querySelectorAll('button, [role="button"], label'));
                const match = btns.find((el) => {
                    const r = el.getBoundingClientRect();
                    if (r.width === 0 || r.height === 0 || r.top < window.innerHeight * 0.55) return false;
                    const hint = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''} ${el.getAttribute('data-testid') || ''} ${el.className || ''}`.toLowerCase();
                    return /پیوست|فایل|عکس|تصویر|attach|clip|paperclip|file|media|upload/.test(hint);
                });
                if (match) {
                    match.click();
                    return true;
                }
                return false;
            });
            if (!clickedAttach) {
                throw new Error('دکمه پیوست/ارسال فایل در صفحه بله وب یافت نشد.');
            }
            const chooser = await chooserPromise;
            if (chooser) {
                await chooser.accept([tempFilePath]);
                uploaded = true;
            } else {
                await sleep(500);
                const lateInput = await page.$('input[type="file"]');
                if (lateInput) {
                    await lateInput.uploadFile(tempFilePath);
                    uploaded = true;
                }
            }
        }

        if (!uploaded) {
            throw new Error('امکان بارگذاری فایل پیوست در کادر بله وب فراهم نشد.');
        }

        // Wait for Bale Web media preview modal/overlay to render
        await sleep(1400);

        const cleanCaption = sanitizeText(caption || '', 1000);
        if (cleanCaption) {
            const focusedCaption = await page.evaluate(() => {
                const scopes = Array.from(document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="Modal"], [class*="preview" i], [class*="Preview"], [class*="overlay" i]'));
                for (const sc of scopes) {
                    const r = sc.getBoundingClientRect();
                    if (r.width < 120 || r.height < 120) continue;
                    const input = sc.querySelector('[contenteditable="true"], [contenteditable="plaintext-only"], div[role="textbox"], textarea, input[type="text"]');
                    if (input) {
                        input.focus();
                        if (typeof input.click === 'function') input.click();
                        return true;
                    }
                }
                return false;
            });
            if (focusedCaption) {
                await sleep(200);
                await typeMultilineText(page, cleanCaption);
                await sleep(250);
            }
        }

        // Click the confirm/send button inside the media preview dialog
        const clickedSend = await page.evaluate(() => {
            const scopes = Array.from(document.querySelectorAll('[role="dialog"], [class*="modal" i], [class*="Modal"], [class*="preview" i], [class*="Preview"], [class*="overlay" i]'));
            for (const sc of scopes) {
                const r = sc.getBoundingClientRect();
                if (r.width < 120 || r.height < 120) continue;
                const btns = Array.from(sc.querySelectorAll('button, [role="button"]')).filter((b) => {
                    const br = b.getBoundingClientRect();
                    return br.width > 0 && br.height > 0 && !b.disabled;
                });
                const byLabel = btns.find((b) => {
                    const label = `${b.innerText || ''} ${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''}`.toLowerCase();
                    return /ارسال|بفرست|send|submit/.test(label);
                });
                if (byLabel) {
                    byLabel.click();
                    return true;
                }
                const submitBtn = btns.find((b) => b.getAttribute('type') === 'submit');
                if (submitBtn) {
                    submitBtn.click();
                    return true;
                }
            }
            return false;
        });

        if (!clickedSend) {
            await page.keyboard.press('Enter');
        }
        await sleep(1800);
    } finally {
        try {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch { /* ignore temp cleanup errors */ }
    }
}

export function enqueueBaleMessage(input = {}, sourceInfo = {}) {
    const store = loadStore();
    const cfg = store.config;
    const jobId = `bw_${crypto.randomBytes(6).toString('hex')}`;
    const target = sanitizeText(input.target || input.chat || input.phone || '', 120);
    const mediaCheck = validateAndDecodeBaleMedia(input.mediaBase64, input.mediaMimeType, input.mediaFileName);
    if (!mediaCheck.ok) {
        return { ok: false, status: 400, error: mediaCheck.error };
    }
    const media = mediaCheck.media;
    const rawMessage = sanitizeText(input.message || '', MAX_MESSAGE_LENGTH);
    const message = rawMessage || (media ? `تصویر پیوست: ${media.fileName}` : '');
    const sourceLabel = sanitizeText(sourceInfo.agentLabel || sourceInfo.username || 'system', 60);

    if (cfg.paused) {
        return { ok: false, status: 423, error: 'صف ارسال بله وب متوقف (Pause) شده است.' };
    }
    if (!target) {
        return { ok: false, status: 400, error: 'نام مخاطب/گروه/کانال یا شماره موبایل مقصد در بله الزامی است.' };
    }
    if (!message && !media) {
        return { ok: false, status: 400, error: 'متن پیام یا فایل پیوست (عکس/PDF) الزامی است.' };
    }

    const now = Date.now();
    const rl = cfg.rateLimit || defaultStore().config.rateLimit;
    const dedupSeed = media
        ? `${target.toLowerCase()}::${message.toLowerCase().replace(/\s+/g, ' ')}::${media.fileName}::${media.sizeBytes}`
        : `${target.toLowerCase()}::${message.toLowerCase().replace(/\s+/g, ' ')}`;
    const dedupHash = sha256Hex(dedupSeed);
    if (rl.duplicateWindowMin > 0 && sourceInfo.bypassDedup !== true) {
        const cutoff = now - rl.duplicateWindowMin * 60_000;
        store.recentDedup = store.recentDedup.filter((d) => d && d.at >= cutoff).slice(0, MAX_DEDUP_ENTRIES);
        if (store.recentDedup.some((d) => d.hash === dedupHash)) {
            return { ok: false, status: 429, error: `پیام مشابه به این مقصد در ${rl.duplicateWindowMin} دقیقه گذشته ارسال شده است.` };
        }
    }

    const quota = computeQuotaSnapshot(store);
    if (runtime.sendQueue.length >= MAX_QUEUE_DEPTH) {
        return { ok: false, status: 429, error: 'صف ارسال بله وب پر است. کمی بعد تلاش کنید.' };
    }
    if (quota.usedMin >= rl.maxPerMinute && sourceInfo.bypassDedup !== true) {
        return { ok: false, status: 429, error: `سقف دقیقه‌ای بله وب (${rl.maxPerMinute}) تکمیل شده است.` };
    }
    if (quota.usedHour >= rl.maxPerHour) {
        return { ok: false, status: 429, error: `سقف ساعتی بله وب (${rl.maxPerHour}) تکمیل شده است.` };
    }
    if (quota.usedDay >= rl.maxPerDay) {
        return { ok: false, status: 429, error: `سقف روزانه بله وب (${rl.maxPerDay}) تکمیل شده است.` };
    }

    const mediaMeta = media ? { fileName: media.fileName, mimeType: media.mimeType, sizeBytes: media.sizeBytes, isImage: media.isImage } : null;

    if (cfg.dryRunMode || input.dryRun === true) {
        appendAuditLog({
            direction: 'outbound',
            status: 'dry_run',
            jobId,
            source: sourceLabel,
            target,
            requestRef: sanitizeText(input.requestRef || '', 60),
            message: mediaMeta ? `[پیوست: ${mediaMeta.fileName}] ${message.slice(0, 350)}` : message.slice(0, 400)
        });
        setJobStatus(jobId, { status: 'dry_run', target, ...(mediaMeta ? { media: mediaMeta } : {}) });
        return {
            ok: true,
            status: 200,
            data: {
                success: true,
                jobId,
                status: 'dry_run',
                dryRun: true,
                target,
                hasMedia: Boolean(mediaMeta),
                ...(mediaMeta ? { media: mediaMeta } : {}),
                messagePreview: message.slice(0, 200)
            }
        };
    }

    if (!runtime.isReady) {
        return { ok: false, status: 503, error: 'نشست کاربری بله وب هنوز متصل نیست. ابتدا از تب «بله وب کاربر» وارد حساب خود شوید.' };
    }

    store.sentTimestamps.push(now);
    if (rl.duplicateWindowMin > 0) {
        store.recentDedup.unshift({ hash: dedupHash, at: now });
    }
    saveStore();

    runtime.sendQueue.push({
        jobId,
        target,
        message,
        media,
        sourceLabel,
        supplierName: sanitizeText(input.supplierName || '', 80),
        requestRef: sanitizeText(input.requestRef || '', 60),
        queuedAt: new Date(now).toISOString()
    });
    setJobStatus(jobId, { status: 'queued', target, queuedAt: new Date(now).toISOString(), ...(mediaMeta ? { media: mediaMeta } : {}) });
    appendAuditLog({
        direction: 'outbound',
        status: 'queued',
        jobId,
        source: sourceLabel,
        target,
        requestRef: sanitizeText(input.requestRef || '', 60),
        message: mediaMeta ? `[پیوست: ${mediaMeta.fileName}] ${message.slice(0, 350)}` : message.slice(0, 400)
    });

    processSendQueue();
    return {
        ok: true,
        status: 202,
        data: {
            success: true,
            jobId,
            status: 'queued',
            target,
            hasMedia: Boolean(mediaMeta),
            ...(mediaMeta ? { media: mediaMeta } : {}),
            queuePosition: runtime.sendQueue.length,
            remainingDay: Math.max(0, quota.remainingDay - 1)
        }
    };
}

async function processSendQueue() {
    if (runtime.sendWorkerRunning) return;
    runtime.sendWorkerRunning = true;
    try {
        while (runtime.sendQueue.length > 0) {
            const store = loadStore();
            if (store.config.paused || !runtime.isReady || !runtime.page || runtime.page.isClosed()) {
                break;
            }
            const job = runtime.sendQueue.shift();
            if (!job) continue;

            const minDelayMs = (store.config.rateLimit?.minDelaySec || 4) * 1000;
            const elapsed = Date.now() - runtime.lastSentTimestamp;
            if (runtime.lastSentTimestamp > 0 && elapsed < minDelayMs) {
                await sleep(minDelayMs - elapsed);
            }

            try {
                await withPageLock(async () => {
                    const page = runtime.page;
                    const opened = await openChatByQuery(page, job.target);
                    if (!opened.ok) {
                        throw new Error(opened.error);
                    }
                    if (job.media) {
                        await sendMediaViaBalePage(page, job.media, job.message);
                    } else {
                        const composer = await page.$('[contenteditable="true"], [contenteditable="plaintext-only"], div[role="textbox"], textarea[placeholder*="پیام"], textarea[placeholder*="نوشتن"], textarea[placeholder*="message" i], [data-testid*="message-input"]');
                        if (!composer) {
                            throw new Error('کادر نوشتن پیام در این گفتگو/کانال یافت نشد (احتمالاً دسترسی ارسال ندارید).');
                        }
                        await composer.click();
                        await typeMultilineText(page, job.message);
                        await sleep(250);
                        await page.keyboard.press('Enter');
                        await sleep(600);
                    }
                });

                runtime.lastSentTimestamp = Date.now();
                setJobStatus(job.jobId, { status: 'sent', sentAt: new Date().toISOString() });
                appendAuditLog({
                    direction: 'outbound',
                    status: 'sent',
                    jobId: job.jobId,
                    source: job.sourceLabel,
                    target: job.target,
                    requestRef: job.requestRef,
                    message: job.media ? `[پیوست: ${job.media.fileName}] ${job.message.slice(0, 350)}` : job.message.slice(0, 400)
                });
            } catch (err) {
                const errText = err?.message || String(err);
                setJobStatus(job.jobId, { status: 'failed', error: errText });
                appendAuditLog({
                    direction: 'outbound',
                    status: 'failed',
                    jobId: job.jobId,
                    source: job.sourceLabel,
                    target: job.target,
                    requestRef: job.requestRef,
                    message: `خطا در ارسال پیام بله وب: ${errText}`
                });
            }
        }
    } finally {
        runtime.sendWorkerRunning = false;
    }
}

export function updateBaleWebConfig(patch = {}, actor = null) {
    const store = loadStore();
    const cfg = store.config;
    if (typeof patch.autoReconnect === 'boolean') cfg.autoReconnect = patch.autoReconnect;
    if (typeof patch.paused === 'boolean') cfg.paused = patch.paused;
    if (typeof patch.dryRunMode === 'boolean') cfg.dryRunMode = patch.dryRunMode;
    if (patch.defaultReportTarget !== undefined) {
        cfg.defaultReportTarget = sanitizeText(patch.defaultReportTarget, 120);
    }
    if (patch.proxyUrl !== undefined) {
        const clean = String(patch.proxyUrl || '').trim();
        cfg.proxyUrl = clean && /^(https?|socks5h?):\/\//i.test(clean) ? clean : '';
    }
    if (patch.rateLimit && typeof patch.rateLimit === 'object') {
        const prev = cfg.rateLimit || defaultStore().config.rateLimit;
        cfg.rateLimit = {
            minDelaySec: clampInt(patch.rateLimit.minDelaySec, 1, 120, prev.minDelaySec),
            maxPerMinute: clampInt(patch.rateLimit.maxPerMinute, 1, 60, prev.maxPerMinute),
            maxPerHour: clampInt(patch.rateLimit.maxPerHour, 1, 500, prev.maxPerHour),
            maxPerDay: clampInt(patch.rateLimit.maxPerDay, 1, 5000, prev.maxPerDay),
            duplicateWindowMin: clampInt(patch.rateLimit.duplicateWindowMin, 0, 1440, prev.duplicateWindowMin)
        };
    }
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'config_updated',
        source: actor?.username || 'admin',
        message: 'تنظیمات نشست بله وب به‌روزرسانی شد.'
    });
    if (!cfg.paused && runtime.isReady) {
        processSendQueue();
    }
    return getBaleWebStatus();
}

export function getBaleWebStatus() {
    const store = loadStore();
    const quota = computeQuotaSnapshot(store);
    return {
        ready: Boolean(runtime.isReady),
        initializing: Boolean(runtime.isInitializing),
        authStage: runtime.authStage,
        autoRecovering: Boolean(runtime.autoRecovering),
        recoveryAttempts: runtime.recoveryAttempts,
        hasSavedSession: hasExistingBaleWebSession(),
        loginScreenshotDataUrl: !runtime.isReady ? runtime.loginScreenshotDataUrl : null,
        loginScreenshotAt: runtime.loginScreenshotAt,
        accountInfo: runtime.accountInfo,
        registeredPhone: store.config.registeredPhone || '',
        defaultReportTarget: store.config.defaultReportTarget || '',
        proxyConfigured: Boolean(store.config.proxyUrl),
        autoReconnect: store.config.autoReconnect !== false,
        paused: Boolean(store.config.paused),
        dryRunMode: Boolean(store.config.dryRunMode),
        rateLimit: store.config.rateLimit,
        quota,
        queueDepth: runtime.sendQueue.length,
        workerActive: Boolean(runtime.sendWorkerRunning),
        recentChatsCount: runtime.cachedChats.length,
        cachedChatsAt: runtime.cachedChatsAt,
        unreadTotal: runtime.cachedChats.reduce((acc, c) => acc + (Number(c.unreadCount) || 0), 0),
        repliesCount: store.incomingReplies.length,
        lastError: runtime.lastError,
        connectedAt: runtime.connectedAt,
        disconnectedAt: runtime.disconnectedAt,
        chromeDetected: Boolean(runtime.lastChromePath)
    };
}

export function getBaleAuditLogs(limit = 60) {
    const store = loadStore();
    return store.auditLogs.slice(0, clampInt(limit, 1, MAX_AUDIT_LOGS, 60));
}

export function getBaleIncomingReplies({ chatQuery = '', since = '', limit = 50 } = {}) {
    const store = loadStore();
    const q = String(chatQuery || '').trim().toLowerCase();
    const sinceMs = since ? new Date(since).getTime() : 0;
    return store.incomingReplies
        .filter((r) => {
            if (q && !String(r.chatTitle || '').toLowerCase().includes(q) && !String(r.message || '').toLowerCase().includes(q)) return false;
            if (sinceMs && Number.isFinite(sinceMs) && new Date(r.timestamp).getTime() <= sinceMs) return false;
            return true;
        })
        .slice(0, clampInt(limit, 1, MAX_REPLIES, 50));
}

export function getBaleJobStatus(jobId) {
    return jobStatusMap.get(String(jobId || '')) || null;
}

/**
 * Build a unified executive cross-channel report covering ERP Purchase Requests,
 * Purchasing WhatsApp lines, and Bale Web user activity.
 */
export function buildUnifiedChannelReport({
    db = null,
    pwa = null,
    period = 'today',
    includeErp = true,
    includeWhatsApp = true,
    includeBale = true
} = {}) {
    const periodKey = ['today', '7d', '30d'].includes(String(period)) ? String(period) : 'today';
    const windowMs = periodKey === '30d' ? 30 * 86400_000 : (periodKey === '7d' ? 7 * 86400_000 : 86400_000);
    const periodLabel = periodKey === '30d' ? '۳۰ روز گذشته' : (periodKey === '7d' ? '۷ روز گذشته' : '۲۴ ساعت اخیر (امروز)');
    const cutoff = Date.now() - windowMs;

    const sections = {};
    const textLines = [
        `📊 گزارش جامع هوشمند کانال‌ها و تدارکات (${periodLabel})`,
        `زمان تهیه: ${new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
        ''
    ];

    if (includeErp && db) {
        const list = Array.isArray(db.purchaseRequests) ? db.purchaseRequests : [];
        const closedStates = new Set(['COMPLETED', 'REJECTED', 'CANCELLED', 'ARCHIVED']);
        const openCount = list.filter((p) => p && !closedStates.has(String(p.status || '').toUpperCase())).length;
        const recent = list.filter((p) => {
            const ts = new Date(p?.updatedAt || p?.createdAt || 0).getTime();
            return Number.isFinite(ts) && ts >= cutoff;
        });
        const pendingAgent = list.filter((p) => p && !closedStates.has(String(p.status || '').toUpperCase()) && p.geminiAgentSync?.status === 'pending_agent').length;
        const quotesCollected = recent.filter((p) => p?.geminiAgentSync?.status === 'quotes_collected' || (Array.isArray(p?.proformas) && p.proformas.length > 0)).length;
        const urgentOpen = list.filter((p) => p && !closedStates.has(String(p.status || '').toUpperCase()) && ['urgent', 'critical'].includes(String(p.priority || '').toLowerCase())).length;

        sections.erp = {
            totalRequests: list.length,
            openRequests: openCount,
            urgentOpen,
            updatedInPeriod: recent.length,
            pendingAgent,
            quotesCollectedInPeriod: quotesCollected
        };
        textLines.push(
            '🛒 درخواست‌های خرید (ERP):',
            `• درخواست‌های باز: ${openCount} (فوری/بحرانی: ${urgentOpen})`,
            `• در انتظار اقدام ایجنت: ${pendingAgent}`,
            `• تغییریافته در بازه: ${recent.length} | دارای پیش‌فاکتور/استعلام: ${quotesCollected}`,
            ''
        );
    }

    if (includeWhatsApp && pwa) {
        try {
            const logs = pwa.getAuditLogs ? pwa.getAuditLogs(300) : [];
            const replies = pwa.getIncomingReplies ? pwa.getIncomingReplies({ limit: 300 }) : [];
            const periodLogs = logs.filter((l) => new Date(l.timestamp).getTime() >= cutoff);
            const periodReplies = replies.filter((r) => new Date(r.timestamp).getTime() >= cutoff);
            const sentCount = periodLogs.filter((l) => l.status === 'sent').length;
            const failedCount = periodLogs.filter((l) => l.status === 'failed').length;
            const blockedCount = periodLogs.filter((l) => String(l.status || '').startsWith('blocked_')).length;
            const statusSnap = pwa.getAgentStatusSnapshot ? pwa.getAgentStatusSnapshot(null, '') : null;
            const connectedLines = Array.isArray(statusSnap?.lines) ? statusSnap.lines.filter((l) => l.connected).length : 0;

            sections.whatsapp = {
                connectedLines,
                sentInPeriod: sentCount,
                failedInPeriod: failedCount,
                blockedInPeriod: blockedCount,
                repliesInPeriod: periodReplies.length,
                latestRepliesPreview: periodReplies.slice(0, 5).map((r) => ({
                    lineId: r.lineId,
                    phone: r.phone,
                    senderName: r.senderName,
                    message: String(r.message || '').slice(0, 140),
                    timeStr: r.timeStr
                }))
            };
            textLines.push(
                '💬 واتساپ خرید:',
                `• خطوط متصل: ${connectedLines} از ۳`,
                `• پیام‌های ارسال‌شده در بازه: ${sentCount} | ناموفق: ${failedCount} | مسدودشده توسط ضد بن: ${blockedCount}`,
                `• پاسخ‌های دریافتی فروشندگان: ${periodReplies.length}`,
                ''
            );
        } catch {}
    }

    if (includeBale) {
        const store = loadStore();
        const baleStatus = getBaleWebStatus();
        const periodLogs = store.auditLogs.filter((l) => new Date(l.timestamp).getTime() >= cutoff);
        const periodReplies = store.incomingReplies.filter((r) => new Date(r.timestamp).getTime() >= cutoff);
        const sentCount = periodLogs.filter((l) => l.status === 'sent').length;
        const failedCount = periodLogs.filter((l) => l.status === 'failed').length;
        const unreadChats = runtime.cachedChats.filter((c) => (Number(c.unreadCount) || 0) > 0).slice(0, 8);

        sections.baleWeb = {
            connected: baleStatus.ready,
            authStage: baleStatus.authStage,
            sentInPeriod: sentCount,
            failedInPeriod: failedCount,
            incomingInPeriod: periodReplies.length,
            trackedChatsCount: runtime.cachedChats.length,
            unreadTotal: baleStatus.unreadTotal,
            unreadChats: unreadChats.map((c) => ({
                title: c.title,
                unreadCount: c.unreadCount,
                lastMessage: String(c.lastMessage || '').slice(0, 120)
            }))
        };
        textLines.push(
            '🟦 بله وب کاربر:',
            `• وضعیت نشست: ${baleStatus.ready ? 'متصل' : (baleStatus.autoRecovering ? 'در حال بازیابی خودکار' : 'غیرمتصل')}`,
            `• پیام‌های ارسال‌شده در بازه: ${sentCount} | ناموفق: ${failedCount}`,
            `• پیام‌های ورودی ثبت‌شده: ${periodReplies.length} | مجموع خوانده‌نشده: ${baleStatus.unreadTotal}`,
            ''
        );
        if (unreadChats.length > 0) {
            textLines.push('📌 چت‌های دارای پیام جدید در بله:');
            unreadChats.slice(0, 5).forEach((c) => {
                textLines.push(`  - ${c.title} (${c.unreadCount} پیام): ${String(c.lastMessage || '').slice(0, 70)}`);
            });
            textLines.push('');
        }
    }

    return {
        ok: true,
        period: periodKey,
        periodLabel,
        generatedAt: new Date().toISOString(),
        sections,
        summaryText: textLines.join('\n').trim()
    };
}
