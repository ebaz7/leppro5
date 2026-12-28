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
import {
    sleep,
    findChromeExecutable as sharedFindChromeExecutable,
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
import * as securityService from './security-service.js';
import { validateExternalMcpUrl, validateGeminiGemUrl } from './purchase-mcp-service.js';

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

// Completely isolated directory & clientIds — intentionally avoid "wauth" substring
// so Dispatch WhatsApp's cleanSessionLocks() can NEVER kill any Purchasing line's Chrome process.
// line_1 keeps the exact legacy clientId 'purchase_line_session' for 100% zero-logout backward compatibility.
const DATA_ROOT = process.env.DELKAM_DATA_DIR
    ? path.resolve(process.env.DELKAM_DATA_DIR)
    : path.join(__dirname, '..');
const PURCHASE_WA_AUTH_DIR = path.join(DATA_ROOT, 'purchase_wa_auth');

export const VALID_LINE_IDS = ['line_1', 'line_2', 'line_3'];
export const DEFAULT_LINE_ID = 'line_1';
export const LINE_CLIENT_IDS = {
    line_1: 'purchase_line_session',
    line_2: 'purchase_line_session_2',
    line_3: 'purchase_line_session_3'
};
const DEFAULT_LINE_LABELS = {
    line_1: 'خط واتساپ خرید ۱',
    line_2: 'خط واتساپ خرید ۲',
    line_3: 'خط واتساپ خرید ۳'
};

const STORE_DIR = path.join(DATA_ROOT, 'purchase_wa_data');
const STORE_FILE = path.join(STORE_DIR, 'store.json');

const MAX_ALLOWED_NON_ADMIN_USERS = 3;
const MAX_QUEUE_DEPTH = 250; // Per line — supports high-volume outreach when user raises limits
const MAX_AUDIT_LOGS = 500;
const MAX_REPLIES = 350;
const MAX_DEDUP_ENTRIES = 2000;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const ALLOWED_MEDIA_MIMES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf'
]);
const BOOT_HEAP_LIMIT_BYTES = 1750 * 1024 * 1024;

// Expanded adjustable limit bounds so users can freely lower OR increase sending throughput
export const ANTI_BAN_BOUNDS = {
    minDelaySec: { min: 3, max: 300, fallback: 12 },
    jitterSec: { min: 0, max: 180, fallback: 10 },
    maxPerMinute: { min: 1, max: 60, fallback: 3 },
    maxPerHour: { min: 1, max: 500, fallback: 25 },
    maxPerDay: { min: 1, max: 5000, fallback: 100 },
    recipientCooldownSec: { min: 0, max: 86400, fallback: 120 },
    duplicateWindowMin: { min: 0, max: 1440, fallback: 30 },
    businessStartHour: { min: 0, max: 23, fallback: 8 },
    businessEndHour: { min: 1, max: 24, fallback: 21 }
};
export const MAX_API_KEY_DAILY_QUOTA = 5000;
export const MAX_AUTO_INQUIRY_SUPPLIERS = 30;

// Brute-force guard for invalid API keys on /api/public/purchase-whatsapp/v1/*
const AUTH_FAIL_WINDOW_MS = 5 * 60 * 1000;
const AUTH_FAIL_MAX = 20;
const authFailuresByIp = new Map();
const incomingReplyListeners = new Set();

export function registerIncomingReplyListener(listener) {
    if (typeof listener !== 'function') return () => {};
    incomingReplyListeners.add(listener);
    return () => incomingReplyListeners.delete(listener);
}

function createRuntimeLineState(lineId) {
    return {
        lineId,
        client: null,
        browserPid: null,
        isReady: false,
        isInitializing: false,
        autoRecovering: false,
        recoveryAttempts: 0,
        recoveryTimer: null,
        intentionalStop: false,
        initGeneration: 0,
        lastGetDbFn: null,
        qrRaw: null,
        qrDataUrl: null,
        clientInfo: null,
        lastError: null,
        connectedAt: null,
        disconnectedAt: null,
        lastChromePath: null,
        activeProxyConfig: null,
        sendWorkerRunning: false,
        lastSentTimestamp: 0,
        sendQueue: [] // { jobId, waPhone, displayPhone, message, media, supplierName, requestRef, sourceLabel, allowlistWarning, queuedAt }
    };
}

const runtimeLines = new Map(VALID_LINE_IDS.map((id) => [id, createRuntimeLineState(id)]));
const jobStatusMap = new Map(); // jobId -> status record (bounded)
const MAX_JOB_CACHE = 800;

let storeCache = null;

export function normalizeLineId(rawLineId, fallback = DEFAULT_LINE_ID) {
    const clean = String(rawLineId || '').trim().toLowerCase();
    if (VALID_LINE_IDS.includes(clean)) return clean;
    return fallback;
}

function getSessionFolderForLine(lineId) {
    const safeId = normalizeLineId(lineId);
    return `session-${LINE_CLIENT_IDS[safeId]}`;
}

function getRuntimeLine(lineId = DEFAULT_LINE_ID) {
    const safeId = normalizeLineId(lineId);
    let rt = runtimeLines.get(safeId);
    if (!rt) {
        rt = createRuntimeLineState(safeId);
        runtimeLines.set(safeId, rt);
    }
    return rt;
}

function defaultAntiBan() {
    return {
        minDelaySec: 12,
        jitterSec: 10,
        maxPerMinute: 3,
        maxPerHour: 25,
        maxPerDay: 100,
        recipientCooldownSec: 120,
        duplicateWindowMin: 30,
        businessHoursEnabled: true,
        businessStartHour: 8,
        businessEndHour: 21
    };
}

function defaultLineConfig(lineId) {
    const safeId = normalizeLineId(lineId);
    const isPrimary = safeId === DEFAULT_LINE_ID;
    return {
        id: safeId,
        label: DEFAULT_LINE_LABELS[safeId] || `خط واتساپ خرید`,
        assignedUserId: '',
        registeredPhone: '',
        proxyUrl: '',
        paused: false,
        allowAutoInquiry: isPrimary, // Default: only line_1 runs automated PR inquiries; line_2 & line_3 default to Personal Agent-Only!
        autoSyncRepliesToErp: isPrimary, // Default: only auto-inquiry lines auto-sync supplier replies into ERP PRs
        useCustomAntiBan: false,
        antiBan: defaultAntiBan()
    };
}

function defaultStore() {
    return {
        config: {
            registeredPhone: '',
            proxyUrl: '',
            allowedUserIds: [],
            allowAssignedUsersAdjustLimits: true,
            paused: false,
            dryRunMode: false,
            allowlistMode: 'off', // 'off' | 'warn' | 'strict'
            approvedSupplierPhones: [],
            antiBan: defaultAntiBan(),
            autoInquiry: {
                enabledOnCreate: true,
                autoSendWhatsApp: true,
                maxSuppliers: 4,
                crawlWebsites: true,
                excludeAggregators: true,
                lineSelectionMode: 'single', // 'single' | 'selected' | 'all'
                enabledLineIds: [DEFAULT_LINE_ID],
                preferredLineId: DEFAULT_LINE_ID
            },
            lines: {
                line_1: defaultLineConfig('line_1'),
                line_2: defaultLineConfig('line_2'),
                line_3: defaultLineConfig('line_3')
            }
        },
        lineState: {
            line_1: { sentTimestamps: [], recipientLastSent: {} },
            line_2: { sentTimestamps: [], recipientLastSent: {} },
            line_3: { sentTimestamps: [], recipientLastSent: {} }
        },
        apiKeys: [], // { id, label, keyHash, keyPrefix, last4, ownerUserId, ownerName, lineId, scope, dailyQuota, enabled, createdAt, expiresAt, lastUsedAt, sentTimestamps: [] }
        userAgentProfiles: {}, // userId -> { preferredClient, agentLabel, externalMcpUrl, updatedAt }
        sentTimestamps: [], // legacy mirror of line_1 for backward compat
        recipientLastSent: {}, // legacy mirror of line_1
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

function sanitizeAntiBanPatch(patch, base) {
    const ab = patch && typeof patch === 'object' ? patch : {};
    const prev = { ...defaultAntiBan(), ...(base || {}) };
    return {
        minDelaySec: clampInt(ab.minDelaySec, ANTI_BAN_BOUNDS.minDelaySec.min, ANTI_BAN_BOUNDS.minDelaySec.max, prev.minDelaySec),
        jitterSec: clampInt(ab.jitterSec, ANTI_BAN_BOUNDS.jitterSec.min, ANTI_BAN_BOUNDS.jitterSec.max, prev.jitterSec),
        maxPerMinute: clampInt(ab.maxPerMinute, ANTI_BAN_BOUNDS.maxPerMinute.min, ANTI_BAN_BOUNDS.maxPerMinute.max, prev.maxPerMinute),
        maxPerHour: clampInt(ab.maxPerHour, ANTI_BAN_BOUNDS.maxPerHour.min, ANTI_BAN_BOUNDS.maxPerHour.max, prev.maxPerHour),
        maxPerDay: clampInt(ab.maxPerDay, ANTI_BAN_BOUNDS.maxPerDay.min, ANTI_BAN_BOUNDS.maxPerDay.max, prev.maxPerDay),
        recipientCooldownSec: clampInt(ab.recipientCooldownSec, ANTI_BAN_BOUNDS.recipientCooldownSec.min, ANTI_BAN_BOUNDS.recipientCooldownSec.max, prev.recipientCooldownSec),
        duplicateWindowMin: clampInt(ab.duplicateWindowMin, ANTI_BAN_BOUNDS.duplicateWindowMin.min, ANTI_BAN_BOUNDS.duplicateWindowMin.max, prev.duplicateWindowMin),
        businessHoursEnabled: typeof ab.businessHoursEnabled === 'boolean' ? ab.businessHoursEnabled : Boolean(prev.businessHoursEnabled),
        businessStartHour: clampInt(ab.businessStartHour, ANTI_BAN_BOUNDS.businessStartHour.min, ANTI_BAN_BOUNDS.businessStartHour.max, prev.businessStartHour),
        businessEndHour: clampInt(ab.businessEndHour, ANTI_BAN_BOUNDS.businessEndHour.min, ANTI_BAN_BOUNDS.businessEndHour.max, prev.businessEndHour)
    };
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

function ensureLinesHydrated(store, parsed = null) {
    const cfg = store.config;
    if (!cfg.lines || typeof cfg.lines !== 'object') {
        cfg.lines = {};
    }
    const hadExistingLines = Boolean(parsed?.config?.lines && typeof parsed.config.lines === 'object');

    for (const lid of VALID_LINE_IDS) {
        const def = defaultLineConfig(lid);
        const rawLine = cfg.lines[lid] && typeof cfg.lines[lid] === 'object' ? cfg.lines[lid] : {};
        const allowAuto = typeof rawLine.allowAutoInquiry === 'boolean'
            ? rawLine.allowAutoInquiry
            : def.allowAutoInquiry;
        const autoSyncReplies = typeof rawLine.autoSyncRepliesToErp === 'boolean'
            ? rawLine.autoSyncRepliesToErp
            : allowAuto;
        cfg.lines[lid] = {
            ...def,
            ...rawLine,
            id: lid,
            label: sanitizeMessageText(String(rawLine.label || def.label)).slice(0, 60) || def.label,
            assignedUserId: String(rawLine.assignedUserId || '').trim(),
            registeredPhone: normalizePhoneForDisplay(rawLine.registeredPhone || ''),
            proxyUrl: String(rawLine.proxyUrl || '').trim(),
            paused: Boolean(rawLine.paused),
            allowAutoInquiry: allowAuto,
            autoSyncRepliesToErp: autoSyncReplies,
            useCustomAntiBan: Boolean(rawLine.useCustomAntiBan),
            antiBan: sanitizeAntiBanPatch(rawLine.antiBan, cfg.antiBan || defaultAntiBan())
        };
    }

    // Seamless one-time migration from legacy single-line fields into line_1
    if (!hadExistingLines) {
        if (cfg.registeredPhone && !cfg.lines.line_1.registeredPhone) {
            cfg.lines.line_1.registeredPhone = normalizePhoneForDisplay(cfg.registeredPhone);
        }
        if (cfg.proxyUrl && !cfg.lines.line_1.proxyUrl) {
            cfg.lines.line_1.proxyUrl = cfg.proxyUrl;
        }
        if (typeof cfg.paused === 'boolean') {
            cfg.lines.line_1.paused = cfg.paused;
        }
    }

    // Hydrate & synchronize autoInquiry lineSelectionMode & enabledLineIds safely
    if (!cfg.autoInquiry || typeof cfg.autoInquiry !== 'object') {
        cfg.autoInquiry = defaultStore().config.autoInquiry;
    }
    const rawMode = String(cfg.autoInquiry.lineSelectionMode || '').trim().toLowerCase();
    const validModes = ['single', 'selected', 'all'];
    const rawEnabled = Array.isArray(cfg.autoInquiry.enabledLineIds)
        ? Array.from(new Set(cfg.autoInquiry.enabledLineIds.map((x) => normalizeLineId(x, '')).filter(Boolean)))
        : null;
    const prefClean = normalizeLineId(cfg.autoInquiry.preferredLineId, '');

    if (validModes.includes(rawMode)) {
        cfg.autoInquiry.lineSelectionMode = rawMode;
    } else if (rawEnabled && rawEnabled.length === VALID_LINE_IDS.length) {
        cfg.autoInquiry.lineSelectionMode = 'all';
    } else if (rawEnabled && rawEnabled.length > 1) {
        cfg.autoInquiry.lineSelectionMode = 'selected';
    } else {
        cfg.autoInquiry.lineSelectionMode = 'single';
    }

    if (cfg.autoInquiry.lineSelectionMode === 'all') {
        cfg.autoInquiry.enabledLineIds = [...VALID_LINE_IDS];
        for (const lid of VALID_LINE_IDS) {
            if (typeof parsed?.config?.lines?.[lid]?.allowAutoInquiry !== 'boolean') {
                cfg.lines[lid].allowAutoInquiry = true;
            }
        }
    } else if (cfg.autoInquiry.lineSelectionMode === 'single') {
        const chosenSingle = prefClean
            || (rawEnabled && rawEnabled[0])
            || VALID_LINE_IDS.find((lid) => cfg.lines[lid]?.allowAutoInquiry)
            || DEFAULT_LINE_ID;
        cfg.autoInquiry.preferredLineId = chosenSingle;
        cfg.autoInquiry.enabledLineIds = [chosenSingle];
        // Ensure non-selected lines respect single-line isolation if not explicitly saved with allowAutoInquiry
        for (const lid of VALID_LINE_IDS) {
            if (typeof parsed?.config?.lines?.[lid]?.allowAutoInquiry !== 'boolean') {
                cfg.lines[lid].allowAutoInquiry = lid === chosenSingle;
                if (typeof parsed?.config?.lines?.[lid]?.autoSyncRepliesToErp !== 'boolean') {
                    cfg.lines[lid].autoSyncRepliesToErp = lid === chosenSingle;
                }
            }
        }
    } else {
        const effectiveEnabled = rawEnabled !== null
            ? rawEnabled
            : VALID_LINE_IDS.filter((lid) => cfg.lines[lid]?.allowAutoInquiry);
        cfg.autoInquiry.enabledLineIds = effectiveEnabled;
        cfg.autoInquiry.preferredLineId = effectiveEnabled[0] || prefClean || '';
    }

    if (!store.lineState || typeof store.lineState !== 'object') {
        store.lineState = {};
    }
    const hadLineState = Boolean(parsed?.lineState && typeof parsed.lineState === 'object');
    for (const lid of VALID_LINE_IDS) {
        const rawSt = store.lineState[lid] && typeof store.lineState[lid] === 'object' ? store.lineState[lid] : {};
        store.lineState[lid] = {
            sentTimestamps: Array.isArray(rawSt.sentTimestamps) ? rawSt.sentTimestamps : [],
            recipientLastSent: rawSt.recipientLastSent && typeof rawSt.recipientLastSent === 'object' ? rawSt.recipientLastSent : {}
        };
    }
    if (!hadLineState) {
        if (Array.isArray(store.sentTimestamps) && store.sentTimestamps.length > 0) {
            store.lineState.line_1.sentTimestamps = [...store.sentTimestamps];
        }
        if (store.recipientLastSent && typeof store.recipientLastSent === 'object' && Object.keys(store.recipientLastSent).length > 0) {
            store.lineState.line_1.recipientLastSent = { ...store.recipientLastSent };
        }
    }

    if (typeof cfg.allowAssignedUsersAdjustLimits !== 'boolean') {
        cfg.allowAssignedUsersAdjustLimits = true;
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
                        antiBan: sanitizeAntiBanPatch(parsed.config?.antiBan, base.config.antiBan),
                        autoInquiry: {
                            ...base.config.autoInquiry,
                            ...(parsed.config?.autoInquiry || {}),
                            preferredLineId: VALID_LINE_IDS.includes(String(parsed.config?.autoInquiry?.preferredLineId || ''))
                                ? String(parsed.config.autoInquiry.preferredLineId)
                                : ''
                        }
                    },
                    apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
                    sentTimestamps: Array.isArray(parsed.sentTimestamps) ? parsed.sentTimestamps : [],
                    recipientLastSent: parsed.recipientLastSent && typeof parsed.recipientLastSent === 'object' ? parsed.recipientLastSent : {},
                    recentDedup: Array.isArray(parsed.recentDedup) ? parsed.recentDedup : [],
                    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
                    incomingReplies: Array.isArray(parsed.incomingReplies) ? parsed.incomingReplies : []
                };
                ensureLinesHydrated(storeCache, parsed);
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
    ensureLinesHydrated(storeCache, null);
    saveStore();
    return storeCache;
}

function saveStore() {
    if (!storeCache) return;
    ensureStoreDir();
    atomicWriteJsonSync(STORE_FILE, storeCache, { mode: 0o600 });
}

export function reloadStoreCache() {
    storeCache = null;
    return loadStore();
}

export function resetStoreCacheForTests() {
    storeCache = null;
}

function pruneTimestamps(list, maxAgeMs = 25 * 60 * 60 * 1000) {
    const cutoff = Date.now() - maxAgeMs;
    return Array.isArray(list) ? list.filter((t) => Number.isFinite(t) && t >= cutoff) : [];
}

function appendAuditLog(entry) {
    const store = loadStore();
    const now = new Date();
    const lineId = entry.lineId ? normalizeLineId(entry.lineId, DEFAULT_LINE_ID) : undefined;
    const lineLabel = lineId ? (store.config.lines?.[lineId]?.label || DEFAULT_LINE_LABELS[lineId]) : undefined;
    const item = {
        id: crypto.randomBytes(6).toString('hex'),
        timestamp: now.toISOString(),
        timeStr: `${now.toLocaleTimeString('fa-IR', { hour12: false, timeZone: 'Asia/Tehran' })} - ${now.toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
        ...(lineId ? { lineId, lineLabel } : {}),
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

export function getAssignedLineIdsForUser(userId) {
    const uid = String(userId || '').trim();
    if (!uid) return [];
    const store = loadStore();
    return VALID_LINE_IDS.filter((lid) => String(store.config.lines?.[lid]?.assignedUserId || '') === uid);
}

export function getAccessibleLineIds(user) {
    if (!user || !user.id) return [];
    if (securityService.isAdminUser(user)) return [...VALID_LINE_IDS];
    const assigned = getAssignedLineIdsForUser(user.id);
    if (assigned.length > 0) return assigned;
    const store = loadStore();
    const allowed = Array.isArray(store.config.allowedUserIds) ? store.config.allowedUserIds : [];
    if (allowed.includes(String(user.id))) {
        // Legacy allowed user without explicit line assignment can access unassigned line_1 if available
        return [DEFAULT_LINE_ID];
    }
    return [];
}

export function canUserManageLine(user, lineId) {
    if (!user || !user.id) return false;
    const safeId = normalizeLineId(lineId, '');
    if (!safeId) return false;
    if (securityService.isAdminUser(user)) return true;
    const store = loadStore();
    const lineCfg = store.config.lines?.[safeId];
    return Boolean(lineCfg && String(lineCfg.assignedUserId || '') === String(user.id));
}

export function canUserAdjustLineLimits(user, lineId) {
    if (!user || !user.id) return false;
    if (securityService.isAdminUser(user)) return true;
    const store = loadStore();
    if (store.config.allowAssignedUsersAdjustLimits === false) return false;
    return canUserManageLine(user, lineId);
}

export function hasPurchaseWaAccess(user) {
    if (!user || !user.id) return false;
    if (securityService.isAdminUser(user)) return true;
    const store = loadStore();
    const allowed = Array.isArray(store.config.allowedUserIds) ? store.config.allowedUserIds : [];
    if (allowed.includes(String(user.id))) return true;
    return getAssignedLineIdsForUser(user.id).length > 0;
}

export function getLineAssignedUserId(lineId) {
    const safeId = normalizeLineId(lineId, '');
    if (!safeId) return '';
    const store = loadStore();
    return String(store.config.lines?.[safeId]?.assignedUserId || '').trim();
}

export function getLineLabel(lineId) {
    const safeId = normalizeLineId(lineId, '');
    if (!safeId) return '';
    const store = loadStore();
    return String(store.config.lines?.[safeId]?.label || DEFAULT_LINE_LABELS[safeId] || safeId);
}

export function isLineAutoInquiryEnabled(lineId) {
    const safeId = normalizeLineId(lineId, '');
    if (!safeId) return false;
    const store = loadStore();
    const autoCfg = store.config.autoInquiry || {};
    const mode = String(autoCfg.lineSelectionMode || 'single').toLowerCase();
    if (mode === 'all') return true;
    if (mode === 'single') {
        const singleTarget = normalizeLineId(autoCfg.preferredLineId, '') ||
            (Array.isArray(autoCfg.enabledLineIds) && autoCfg.enabledLineIds[0]) ||
            VALID_LINE_IDS.find((lid) => store.config.lines?.[lid]?.allowAutoInquiry);
        return Boolean(singleTarget && singleTarget === safeId && store.config.lines?.[safeId]?.allowAutoInquiry !== false);
    }
    // 'selected' mode
    const enabledArr = Array.isArray(autoCfg.enabledLineIds) ? autoCfg.enabledLineIds : [];
    return enabledArr.includes(safeId) && store.config.lines?.[safeId]?.allowAutoInquiry !== false;
}

export function isLineAutoReplySyncEnabled(lineId) {
    const safeId = normalizeLineId(lineId, '');
    if (!safeId) return false;
    const store = loadStore();
    const lc = store.config.lines?.[safeId];
    if (!lc) return false;
    if (typeof lc.autoSyncRepliesToErp === 'boolean') {
        return lc.autoSyncRepliesToErp;
    }
    return isLineAutoInquiryEnabled(safeId);
}

export function getAutoInquiryEligibleLineIds(requestedLineId = '', options = {}) {
    const store = loadStore();
    const autoCfg = store.config.autoInquiry || {};
    const mode = ['single', 'selected', 'all'].includes(String(autoCfg.lineSelectionMode || ''))
        ? String(autoCfg.lineSelectionMode)
        : 'single';
    const reqLine = normalizeLineId(requestedLineId, '');

    let eligibleLineIds = [];
    if (reqLine) {
        if (options.allowExplicitOverride || isLineAutoInquiryEnabled(reqLine)) {
            eligibleLineIds = [reqLine];
        } else {
            const label = getLineLabel(reqLine);
            return {
                ok: false,
                mode,
                eligibleLineIds: [],
                readyLineIds: [],
                unpausedLineIds: [],
                personalOnlyLineIds: VALID_LINE_IDS.filter((lid) => !isLineAutoInquiryEnabled(lid)),
                error: `${label} در حالت «فقط ایجنت / استفاده شخصی» قرار دارد و برای استعلام خودکار خرید فعال نشده است.`
            };
        }
    } else if (mode === 'all') {
        eligibleLineIds = [...VALID_LINE_IDS];
    } else if (mode === 'single') {
        const pref = normalizeLineId(autoCfg.preferredLineId, '');
        if (pref && store.config.lines?.[pref]?.allowAutoInquiry !== false) {
            eligibleLineIds = [pref];
        } else {
            const firstEnabled = VALID_LINE_IDS.find((lid) => store.config.lines?.[lid]?.allowAutoInquiry === true);
            eligibleLineIds = firstEnabled ? [firstEnabled] : [];
        }
    } else {
        const enabledSet = new Set(Array.isArray(autoCfg.enabledLineIds) ? autoCfg.enabledLineIds : []);
        eligibleLineIds = VALID_LINE_IDS.filter((lid) => enabledSet.has(lid) && store.config.lines?.[lid]?.allowAutoInquiry !== false);
    }

    const unpausedLineIds = eligibleLineIds.filter((lid) => !store.config.paused && !store.config.lines?.[lid]?.paused);
    const readyLineIds = unpausedLineIds.filter((lid) => {
        const rt = getRuntimeLine(lid);
        return Boolean(rt.isReady || store.config.dryRunMode);
    });
    const personalOnlyLineIds = VALID_LINE_IDS.filter((lid) => !eligibleLineIds.includes(lid));

    return {
        ok: true,
        mode,
        eligibleLineIds,
        unpausedLineIds,
        readyLineIds,
        personalOnlyLineIds,
        globalPaused: Boolean(store.config.paused),
        dryRunMode: Boolean(store.config.dryRunMode)
    };
}

export function getEffectiveAntiBan(store, lineId = DEFAULT_LINE_ID) {
    const safeId = normalizeLineId(lineId);
    const lineCfg = store.config.lines?.[safeId];
    if (lineCfg && lineCfg.useCustomAntiBan && lineCfg.antiBan) {
        return sanitizeAntiBanPatch(lineCfg.antiBan, store.config.antiBan);
    }
    return sanitizeAntiBanPatch(store.config.antiBan, defaultAntiBan());
}

export function resolveTargetLineForSend({ requestedLineId = '', userId = '', isAdmin = false, apiKeyRecord = null, preferReady = false } = {}) {
    const store = loadStore();
    const reqLine = normalizeLineId(requestedLineId, '');

    if (reqLine) {
        // Enforce strict line isolation for non-admin users & line-pinned API keys
        if (apiKeyRecord?.lineId && VALID_LINE_IDS.includes(apiKeyRecord.lineId) && apiKeyRecord.lineId !== reqLine) {
            return { ok: false, status: 403, error: `این کلید ایجنت فقط مجاز به ارسال از ${store.config.lines?.[apiKeyRecord.lineId]?.label || apiKeyRecord.lineId} است.` };
        }
        if (userId && !isAdmin) {
            const assigned = getAssignedLineIdsForUser(userId);
            if (assigned.length > 0 && !assigned.includes(reqLine)) {
                return { ok: false, status: 403, error: 'شما فقط مجاز به ارسال پیام از خط واتساپ اختصاصی خودتان هستید.' };
            }
        }
        return { ok: true, lineId: reqLine };
    }

    // 1. Line pinned on API key / OAuth client
    if (apiKeyRecord?.lineId && VALID_LINE_IDS.includes(apiKeyRecord.lineId)) {
        return { ok: true, lineId: apiKeyRecord.lineId };
    }

    // 2. Caller's own assigned line (if user has one)
    const lookupUserId = userId || apiKeyRecord?.ownerUserId || '';
    if (lookupUserId) {
        const assigned = getAssignedLineIdsForUser(lookupUserId);
        if (assigned.length > 0) {
            if (preferReady) {
                const readyOwned = assigned.find((lid) => {
                    const rt = getRuntimeLine(lid);
                    return rt.isReady && !store.config.lines?.[lid]?.paused && !store.config.paused;
                });
                if (readyOwned) return { ok: true, lineId: readyOwned };
            }
            return { ok: true, lineId: assigned[0] };
        }
    }

    // 3. Auto-inquiry preferred line or first ready & unpaused line
    if (preferReady) {
        const pref = normalizeLineId(store.config.autoInquiry?.preferredLineId, '');
        if (pref) {
            const rt = getRuntimeLine(pref);
            if (rt.isReady && !store.config.lines?.[pref]?.paused) {
                return { ok: true, lineId: pref };
            }
        }
        const firstReady = VALID_LINE_IDS.find((lid) => {
            const rt = getRuntimeLine(lid);
            return rt.isReady && !store.config.lines?.[lid]?.paused;
        });
        if (firstReady) return { ok: true, lineId: firstReady };
        if (pref) return { ok: true, lineId: pref };
    }

    return { ok: true, lineId: DEFAULT_LINE_ID };
}

export function getAccessSummary(user) {
    if (!user || !user.id) {
        return { allowed: false, isAdmin: false, accessibleLineIds: [], assignedLineIds: [], lines: [] };
    }
    const isAdmin = isPurchaseWaAdmin(user);
    const allowed = hasPurchaseWaAccess(user);
    if (!allowed) {
        return { allowed: false, isAdmin: false, accessibleLineIds: [], assignedLineIds: [], lines: [] };
    }
    const store = loadStore();
    const accessibleLineIds = getAccessibleLineIds(user);
    const assignedLineIds = getAssignedLineIdsForUser(user.id);
    const primaryLineId = accessibleLineIds[0] || DEFAULT_LINE_ID;
    const primaryRt = getRuntimeLine(primaryLineId);
    const primaryCfg = store.config.lines?.[primaryLineId] || defaultLineConfig(primaryLineId);
    const quota = computeQuotaSnapshot(store, null, primaryLineId);

    const anyReadyLineId = accessibleLineIds.find((lid) => getRuntimeLine(lid).isReady && !store.config.lines?.[lid]?.paused) || primaryLineId;
    const activeRt = getRuntimeLine(anyReadyLineId);

    const lines = accessibleLineIds.map((lid) => {
        const rt = getRuntimeLine(lid);
        const lc = store.config.lines?.[lid] || defaultLineConfig(lid);
        const lq = computeQuotaSnapshot(store, null, lid);
        return {
            id: lid,
            label: lc.label,
            assignedUserId: lc.assignedUserId || '',
            allowAutoInquiry: Boolean(lc.allowAutoInquiry),
            autoSyncRepliesToErp: Boolean(lc.autoSyncRepliesToErp),
            usageMode: lc.allowAutoInquiry ? 'auto_and_agent' : 'agent_only',
            ready: Boolean(rt.isReady),
            initializing: Boolean(rt.isInitializing),
            hasQr: Boolean(!rt.isReady && rt.qrRaw),
            paused: Boolean(store.config.paused || lc.paused),
            phone: rt.clientInfo?.phone || lc.registeredPhone || '',
            remainingDay: lq.remainingDay,
            maxPerDay: lq.maxPerDay
        };
    });

    return {
        allowed: true,
        isAdmin,
        canManageOwnLine: isAdmin || assignedLineIds.length > 0,
        accessibleLineIds,
        assignedLineIds,
        primaryLineId,
        lines,
        waReady: Boolean(activeRt.isReady),
        waInitializing: Boolean(primaryRt.isInitializing),
        waHasQr: Boolean(!primaryRt.isReady && primaryRt.qrRaw),
        dryRunMode: Boolean(store.config.dryRunMode),
        paused: Boolean(store.config.paused || primaryCfg.paused),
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

export function resolvePurchaseWaProxy(db = null, configProxy = '', lineProxy = '') {
    const candidates = [
        { val: lineProxy, source: 'line_config' },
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
    if (isBrowserAlreadyRunningError(err) || isRetryableWindowsFsError(err)) {
        return formatResilientBrowserError(err, 'واتساپ خرید');
    }
    if (/ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_SOCKS_CONNECTION_FAILED/i.test(raw)) {
        return `اتصال به پروکسی سرور ناموفق بود (${raw}). لطفاً مطمئن شوید سرویس پروکسی روی سرور روشن است و آدرس/پورت آن صحیح است.`;
    }
    if (/ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_CONNECTION_REFUSED|ERR_TIMED_OUT|ERR_SSL_PROTOCOL_ERROR/i.test(raw)) {
        return proxyActive
            ? `اتصال به web.whatsapp.com از طریق پروکسی فعلی قطع شد (${raw}). پایداری یا آدرس پروکسی را بررسی کنید.`
            : `ارتباط مستقیم سرور با web.whatsapp.com قطع یا مسدود شد (${raw}). در تب «محدودیت و دسترسی‌ها» آدرس پروکسی فعال سرور (مثلاً http://127.0.0.1:7890 یا socks5://127.0.0.1:10808) را ثبت و مجدداً تلاش کنید.`;
    }
    if (/ERR_NAME_NOT_RESOLVED/i.test(raw)) {
        return `خطای DNS در شناسایی دامنه web.whatsapp.com (${raw}). اینترنت یا پروکسی سرور را بررسی کنید.`;
    }
    if (/Client is not a constructor|WWEBJS_CORRUPTED/i.test(raw)) {
        return 'فایل پکیج whatsapp-web.js روی سرور آسیب دیده یا صفر بایت شده است. روی سرور npm install را اجرا و سرویس را ری‌استارت کنید.';
    }
    return `خطا در راه‌اندازی واتساپ خرید: ${raw}`;
}

function findChromeExecutable() {
    return sharedFindChromeExecutable();
}

const RECOVERY_BACKOFF_MS = [4000, 10000, 20000, 40000, 60000, 120000];

function clearLineRecoveryTimer(rt) {
    if (rt?.recoveryTimer) {
        try { clearTimeout(rt.recoveryTimer); } catch {}
        rt.recoveryTimer = null;
    }
}

function scheduleLineAutoRecovery(lineId, reason = 'transient_error', getDbFn = null) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    if (rt.intentionalStop) return false;
    if (process.env.DISABLE_WHATSAPP_DEV === 'true') return false;
    if (process.env.BACKGROUND_WORKERS_ENABLED === 'false') return false;
    if (!hasExistingPurchaseWaSession(safeId)) return false;
    if (rt.recoveryTimer || rt.isInitializing || rt.isReady) return false;
    if (rt.recoveryAttempts >= RECOVERY_BACKOFF_MS.length) {
        rt.autoRecovering = false;
        return false;
    }

    const delayMs = RECOVERY_BACKOFF_MS[rt.recoveryAttempts] || 60000;
    rt.recoveryAttempts += 1;
    rt.autoRecovering = true;
    const effectiveGetDb = getDbFn || rt.lastGetDbFn || null;
    console.log(`[PurchaseWA:${safeId}] Auto-recovery #${rt.recoveryAttempts} scheduled in ${Math.round(delayMs / 1000)}s (reason: ${reason}). Session preserved.`);

    const timer = setTimeout(async () => {
        rt.recoveryTimer = null;
        if (rt.intentionalStop || rt.isReady || rt.isInitializing) {
            rt.autoRecovering = false;
            return;
        }
        try {
            if (rt.client) {
                const oldClient = rt.client;
                rt.client = null;
                await closeClientGracefully({
                    client: oldClient,
                    sessionFolder: getSessionFolderForLine(safeId),
                    knownPid: rt.browserPid,
                    timeoutMs: 2500
                });
                rt.browserPid = null;
            }
            await initPurchaseWhatsApp({ lineId: safeId, getDbFn: effectiveGetDb, isAutoRecovery: true });
        } catch (recErr) {
            console.warn(`[PurchaseWA:${safeId}] Auto-recovery attempt warning:`, recErr?.message || recErr);
            rt.autoRecovering = false;
        }
    }, delayMs);
    timer.unref?.();
    rt.recoveryTimer = timer;
    return true;
}

export function cleanPurchaseSessionLocks(lineId = DEFAULT_LINE_ID, knownPid = null) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    const sessionFolder = getSessionFolderForLine(safeId);
    try {
        sweepQuarantinedSessionDirs(PURCHASE_WA_AUTH_DIR);
        return prepareSessionForLaunch(PURCHASE_WA_AUTH_DIR, sessionFolder, {
            knownPid: knownPid || rt.browserPid
        });
    } catch (err) {
        console.warn(`[PurchaseWA:${safeId}] cleanPurchaseSessionLocks warning:`, err.message);
        return { killedPids: [], removedLocks: [] };
    }
}

export async function initPurchaseWhatsApp({ lineId = DEFAULT_LINE_ID, getDbFn = null, isAutoRecovery = false, inlineLockRetryDone = false } = {}) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    const clientId = LINE_CLIENT_IDS[safeId];

    if (isAutoRecovery && process.env.BACKGROUND_WORKERS_ENABLED === 'false') {
        rt.autoRecovering = false;
        return { started: false, skippedStandby: true, lineId: safeId };
    }

    if (rt.client && (rt.isReady || rt.isInitializing)) {
        return { started: false, alreadyActive: true, lineId: safeId };
    }

    if (getDbFn) rt.lastGetDbFn = getDbFn;
    clearLineRecoveryTimer(rt);
    rt.intentionalStop = false;
    const myGen = ++rt.initGeneration;
    if (!isAutoRecovery) {
        rt.recoveryAttempts = 0;
        rt.autoRecovering = false;
    }

    // Protect server from OOM if main Node heap is already critically loaded
    try {
        const heapUsed = v8.getHeapStatistics().used_heap_size;
        if (heapUsed > BOOT_HEAP_LIMIT_BYTES) {
            const msg = 'حافظه سرور در حال حاضر پر است؛ راه‌اندازی واتساپ خرید موقتاً متوقف شد تا سرور پایدار بماند.';
            rt.lastError = msg;
            if (hasExistingPurchaseWaSession(safeId)) {
                scheduleLineAutoRecovery(safeId, 'low_heap', rt.lastGetDbFn);
            }
            return { started: false, lineId: safeId, error: msg };
        }
    } catch {}

    rt.isInitializing = true;
    rt.lastError = isAutoRecovery ? 'در حال بازیابی خودکار نشست ذخیره‌شده واتساپ خرید...' : null;
    rt.qrRaw = null;
    rt.qrDataUrl = null;

    try {
        if (!fs.existsSync(PURCHASE_WA_AUTH_DIR)) {
            fs.mkdirSync(PURCHASE_WA_AUTH_DIR, { recursive: true });
        }
        cleanPurchaseSessionLocks(safeId, rt.browserPid);
        rt.browserPid = null;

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
            '--js-flags=--max-old-space-size=384',
            '--no-default-browser-check'
        ];

        let db = null;
        try { db = getDbFn ? getDbFn() : null; } catch {}
        const store = loadStore();
        const lineCfg = store.config.lines?.[safeId] || defaultLineConfig(safeId);
        const resolvedProxy = resolvePurchaseWaProxy(db, store.config.proxyUrl || '', lineCfg.proxyUrl || '');

        if (resolvedProxy.proxy) {
            rt.activeProxyConfig = resolvedProxy.proxy;
            puppeteerArgs.push(`--proxy-server=${resolvedProxy.proxy}`);
            puppeteerArgs.push('--proxy-bypass-list=<-loopback>');
        } else {
            rt.activeProxyConfig = null;
        }

        const executablePath = findChromeExecutable();
        rt.lastChromePath = executablePath;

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
                clientId,
                dataPath: PURCHASE_WA_AUTH_DIR
            }),
            puppeteer: puppeteerConfig,
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
            takeoverOnConflict: true,
            takeoverTimeoutMs: 0,
            webVersionCache: { type: 'none' }
        });

        rt.client = instance;

        instance.on('qr', async (qr) => {
            if (rt.initGeneration !== myGen) return;
            rt.qrRaw = qr;
            rt.isReady = false;
            rt.autoRecovering = false;
            rt.lastError = null;
            rt.browserPid = extractBrowserPid(instance) || rt.browserPid;
            try {
                rt.qrDataUrl = await QRCodeLib.toDataURL(qr, { width: 280, margin: 2 });
            } catch {
                rt.qrDataUrl = null;
            }
        });

        instance.on('authenticated', () => {
            if (rt.initGeneration !== myGen) return;
            rt.qrRaw = null;
            rt.qrDataUrl = null;
            rt.lastError = null;
            rt.autoRecovering = false;
            rt.browserPid = extractBrowserPid(instance) || rt.browserPid;
        });

        instance.on('auth_failure', (msg) => {
            if (rt.initGeneration !== myGen) return;
            rt.isReady = false;
            rt.isInitializing = false;
            rt.autoRecovering = false;
            rt.lastError = `خطای احراز هویت واتساپ (${safeId}): ${String(msg || '')}`;
            appendAuditLog({
                lineId: safeId,
                direction: 'system',
                status: 'error',
                source: 'system',
                message: rt.lastError
            });
        });

        instance.on('ready', () => {
            if (rt.initGeneration !== myGen) return;
            rt.isReady = true;
            rt.isInitializing = false;
            rt.autoRecovering = false;
            rt.recoveryAttempts = 0;
            clearLineRecoveryTimer(rt);
            rt.qrRaw = null;
            rt.qrDataUrl = null;
            rt.lastError = null;
            rt.connectedAt = new Date().toISOString();
            rt.browserPid = extractBrowserPid(instance) || rt.browserPid;
            try {
                const info = instance.info || {};
                rt.clientInfo = {
                    wid: info.wid?._serialized || null,
                    phone: normalizePhoneForDisplay(info.wid?.user || ''),
                    pushname: info.pushname || '',
                    platform: info.platform || ''
                };
            } catch {
                rt.clientInfo = null;
            }
            const curStore = loadStore();
            const label = curStore.config.lines?.[safeId]?.label || DEFAULT_LINE_LABELS[safeId];
            appendAuditLog({
                lineId: safeId,
                direction: 'system',
                status: 'connected',
                source: 'system',
                phone: rt.clientInfo?.phone || '',
                message: `${label} با موفقیت متصل شد.`
            });
            processSendQueue(safeId);
        });

        instance.on('disconnected', (reason) => {
            if (rt.initGeneration !== myGen) return;
            const reasonStr = String(reason || 'unknown');
            rt.isReady = false;
            rt.isInitializing = false;
            rt.qrRaw = null;
            rt.qrDataUrl = null;
            rt.clientInfo = null;
            rt.disconnectedAt = new Date().toISOString();
            rt.lastError = `اتصال خط واتساپ قطع شد: ${reasonStr}`;
            appendAuditLog({
                lineId: safeId,
                direction: 'system',
                status: 'disconnected',
                source: 'system',
                message: rt.lastError
            });
            const oldClient = rt.client;
            rt.client = null;
            closeClientGracefully({
                client: oldClient,
                sessionFolder: getSessionFolderForLine(safeId),
                knownPid: rt.browserPid,
                timeoutMs: 2500
            }).catch(() => {}).finally(() => {
                rt.browserPid = null;
                if (!rt.intentionalStop && !/LOGOUT/i.test(reasonStr)) {
                    scheduleLineAutoRecovery(safeId, `disconnected:${reasonStr}`, rt.lastGetDbFn);
                }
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

                const curStore = loadStore();
                const label = curStore.config.lines?.[safeId]?.label || DEFAULT_LINE_LABELS[safeId];
                const replyRecord = {
                    id: crypto.randomBytes(6).toString('hex'),
                    lineId: safeId,
                    lineLabel: label,
                    timestamp: new Date().toISOString(),
                    timeStr: `${new Date().toLocaleTimeString('fa-IR', { hour12: false, timeZone: 'Asia/Tehran' })} - ${new Date().toLocaleDateString('fa-IR', { timeZone: 'Asia/Tehran' })}`,
                    phone: phoneDisplay,
                    waPhone: normalizePhoneForWhatsApp(rawUser) || rawUser,
                    senderName: String(senderName || '').slice(0, 120),
                    message: body || '[پیام رسانه‌ای / فایل دریافتی]',
                    hasMedia: Boolean(msg.hasMedia)
                };
                curStore.incomingReplies.unshift(replyRecord);
                if (curStore.incomingReplies.length > MAX_REPLIES) {
                    curStore.incomingReplies.length = MAX_REPLIES;
                }
                saveStore();

                // Notify autonomous background listeners (e.g. Gemini two-way quote sync) without blocking WhatsApp client
                if (incomingReplyListeners.size > 0) {
                    setImmediate(() => {
                        for (const fn of incomingReplyListeners) {
                            try {
                                Promise.resolve(fn(replyRecord)).catch((hookErr) => {
                                    console.warn(`[PurchaseWA:${safeId}] Incoming reply hook warning:`, hookErr?.message || hookErr);
                                });
                            } catch {}
                        }
                    });
                }
            } catch (err) {
                console.warn(`[PurchaseWA:${safeId}] Incoming message record warning:`, err.message);
            }
        });

        instance.initialize().catch(async (err) => {
            if (rt.initGeneration !== myGen) return;
            const prevPid = extractBrowserPid(instance) || rt.browserPid;
            rt.isInitializing = false;
            rt.isReady = false;
            rt.client = null;
            rt.browserPid = null;

            // Automatic inline self-healing once if a stale orphan Chrome process held the profile dir
            if (!rt.intentionalStop && !inlineLockRetryDone && isBrowserAlreadyRunningError(err)) {
                console.warn(`[PurchaseWA:${safeId}] Profile lock detected on launch — terminating orphan browser tree and retrying once automatically...`);
                rt.lastError = 'مرورگر قبلی بسته نشده بود؛ سیستم به‌طور خودکار قفل را آزاد کرده و مجدداً متصل می‌شود (نیازی به اسکن QR نیست).';
                await closeClientGracefully({
                    client: instance,
                    sessionFolder: getSessionFolderForLine(safeId),
                    knownPid: prevPid,
                    timeoutMs: 2500
                });
                await sleep(1200);
                if (!rt.intentionalStop) {
                    await initPurchaseWhatsApp({
                        lineId: safeId,
                        getDbFn: rt.lastGetDbFn,
                        isAutoRecovery,
                        inlineLockRetryDone: true
                    });
                }
                return;
            }

            rt.lastError = formatPurchaseWaInitError(err, Boolean(rt.activeProxyConfig));
            console.error(`[PurchaseWA:${safeId}] init error:`, err);
            await closeClientGracefully({
                client: instance,
                sessionFolder: getSessionFolderForLine(safeId),
                knownPid: prevPid,
                timeoutMs: 2000
            });
            if (!rt.intentionalStop && isTransientLaunchError(err) && hasExistingPurchaseWaSession(safeId)) {
                scheduleLineAutoRecovery(safeId, 'init_transient_error', rt.lastGetDbFn);
            } else {
                rt.autoRecovering = false;
            }
        });

        return { started: true, lineId: safeId };
    } catch (err) {
        rt.isInitializing = false;
        rt.isReady = false;
        rt.client = null;
        rt.browserPid = null;
        rt.lastError = formatPurchaseWaInitError(err, Boolean(rt.activeProxyConfig));
        if (!rt.intentionalStop && isTransientLaunchError(err) && hasExistingPurchaseWaSession(safeId)) {
            scheduleLineAutoRecovery(safeId, 'init_sync_error', rt.lastGetDbFn);
        } else {
            rt.autoRecovering = false;
        }
        return { started: false, lineId: safeId, error: rt.lastError };
    }
}

export async function restartPurchaseWhatsApp({ lineId = DEFAULT_LINE_ID, clean = false, getDbFn = null } = {}) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    const sessionFolder = getSessionFolderForLine(safeId);
    try {
        rt.intentionalStop = true;
        clearLineRecoveryTimer(rt);
        rt.initGeneration += 1;

        const oldClient = rt.client;
        const oldPid = rt.browserPid;
        rt.client = null;
        rt.browserPid = null;
        rt.isReady = false;
        rt.isInitializing = false;
        rt.autoRecovering = false;
        rt.recoveryAttempts = 0;
        rt.qrRaw = null;
        rt.qrDataUrl = null;
        rt.clientInfo = null;

        await closeClientGracefully({
            client: oldClient,
            sessionFolder,
            knownPid: oldPid,
            timeoutMs: 3000
        });

        if (clean) {
            const rmRes = await removeSessionDirWithRetry(PURCHASE_WA_AUTH_DIR, sessionFolder, {
                knownPid: oldPid,
                maxAttempts: 5
            });
            if (!rmRes.ok) {
                rt.lastError = formatResilientBrowserError(rmRes.error, 'واتساپ خرید');
                return { started: false, lineId: safeId, error: rt.lastError };
            }
        } else {
            cleanPurchaseSessionLocks(safeId, oldPid);
        }

        await sleep(900);
        return await initPurchaseWhatsApp({ lineId: safeId, getDbFn });
    } catch (err) {
        rt.lastError = formatPurchaseWaInitError(err, Boolean(rt.activeProxyConfig));
        return { started: false, lineId: safeId, error: rt.lastError };
    }
}

export async function logoutPurchaseWhatsApp(lineId = DEFAULT_LINE_ID) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    const sessionFolder = getSessionFolderForLine(safeId);
    try {
        rt.intentionalStop = true;
        clearLineRecoveryTimer(rt);
        rt.initGeneration += 1;

        const oldClient = rt.client;
        const oldPid = rt.browserPid;
        rt.client = null;
        rt.browserPid = null;
        rt.isReady = false;
        rt.isInitializing = false;
        rt.autoRecovering = false;
        rt.recoveryAttempts = 0;
        rt.qrRaw = null;
        rt.qrDataUrl = null;
        rt.clientInfo = null;
        rt.lastError = null;

        if (oldClient) {
            try { await Promise.race([oldClient.logout(), sleep(3000)]); } catch {}
        }
        await closeClientGracefully({
            client: oldClient,
            sessionFolder,
            knownPid: oldPid,
            timeoutMs: 3000
        });

        const rmRes = await removeSessionDirWithRetry(PURCHASE_WA_AUTH_DIR, sessionFolder, {
            knownPid: oldPid,
            maxAttempts: 5
        });
        if (!rmRes.ok) {
            rt.lastError = formatResilientBrowserError(rmRes.error, 'واتساپ خرید');
            return { success: false, lineId: safeId, error: rt.lastError };
        }

        const store = loadStore();
        const label = store.config.lines?.[safeId]?.label || DEFAULT_LINE_LABELS[safeId];
        appendAuditLog({
            lineId: safeId,
            direction: 'system',
            status: 'logout',
            source: 'system',
            message: `خروج کامل از ${label} انجام شد.`
        });
        return { success: true, lineId: safeId };
    } catch (err) {
        return { success: false, lineId: safeId, error: formatResilientBrowserError(err, 'واتساپ خرید') };
    }
}

export function hasExistingPurchaseWaSession(lineId = null) {
    if (lineId) {
        try {
            const sessionDir = path.join(PURCHASE_WA_AUTH_DIR, getSessionFolderForLine(lineId));
            if (!fs.existsSync(sessionDir)) return false;
            return fs.existsSync(path.join(sessionDir, 'Default')) || fs.existsSync(path.join(sessionDir, 'Local State'));
        } catch {
            return false;
        }
    }
    return getExistingPurchaseWaSessionLineIds().length > 0;
}

export function getExistingPurchaseWaSessionLineIds() {
    return VALID_LINE_IDS.filter((lid) => hasExistingPurchaseWaSession(lid));
}

export async function shutdownPurchaseWhatsAppGracefully() {
    await Promise.all(
        VALID_LINE_IDS.map(async (lid) => {
            const rt = getRuntimeLine(lid);
            rt.intentionalStop = true;
            clearLineRecoveryTimer(rt);
            rt.initGeneration += 1;
            const active = rt.client;
            const knownPid = rt.browserPid;
            rt.client = null;
            rt.browserPid = null;
            rt.isReady = false;
            rt.isInitializing = false;
            rt.autoRecovering = false;
            if (active || knownPid) {
                await closeClientGracefully({
                    client: active,
                    sessionFolder: getSessionFolderForLine(lid),
                    knownPid,
                    timeoutMs: 2500
                });
            }
        })
    );
}

export function updatePurchaseWaConfig(patch = {}, actor = null) {
    const store = loadStore();
    const cfg = store.config;

    if (Object.prototype.hasOwnProperty.call(patch, 'registeredPhone')) {
        cfg.registeredPhone = normalizePhoneForDisplay(patch.registeredPhone || '');
        cfg.lines.line_1.registeredPhone = cfg.registeredPhone;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'proxyUrl')) {
        const rawProxy = String(patch.proxyUrl ?? '').trim();
        if (!rawProxy) {
            cfg.proxyUrl = '';
        } else if (!rawProxy.includes('***')) {
            cfg.proxyUrl = normalizeProxyUrl(rawProxy);
        }
    }
    if (typeof patch.allowAssignedUsersAdjustLimits === 'boolean') {
        cfg.allowAssignedUsersAdjustLimits = patch.allowAssignedUsersAdjustLimits;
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
        ).slice(0, 500);
    }
    if (patch.antiBan && typeof patch.antiBan === 'object') {
        cfg.antiBan = sanitizeAntiBanPatch(patch.antiBan, cfg.antiBan);
    }
    if (patch.autoInquiry && typeof patch.autoInquiry === 'object') {
        const aiCfg = patch.autoInquiry;
        const prevAuto = cfg.autoInquiry || defaultStore().config.autoInquiry;
        const rawMode = aiCfg.lineSelectionMode !== undefined
            ? String(aiCfg.lineSelectionMode || '').trim().toLowerCase()
            : String(prevAuto.lineSelectionMode || 'single');
        const lineSelectionMode = ['single', 'selected', 'all'].includes(rawMode) ? rawMode : 'single';

        let enabledLineIds = Array.isArray(aiCfg.enabledLineIds)
            ? Array.from(new Set(aiCfg.enabledLineIds.map((x) => normalizeLineId(x, '')).filter(Boolean)))
            : (Array.isArray(prevAuto.enabledLineIds) ? [...prevAuto.enabledLineIds] : [DEFAULT_LINE_ID]);

        let prefLine = aiCfg.preferredLineId !== undefined
            ? (VALID_LINE_IDS.includes(String(aiCfg.preferredLineId || '')) ? String(aiCfg.preferredLineId) : '')
            : (prevAuto.preferredLineId || DEFAULT_LINE_ID);

        if (lineSelectionMode === 'all') {
            enabledLineIds = [...VALID_LINE_IDS];
            prefLine = prefLine || DEFAULT_LINE_ID;
        } else if (lineSelectionMode === 'single') {
            prefLine = prefLine || enabledLineIds[0] || DEFAULT_LINE_ID;
            enabledLineIds = [prefLine];
        } else {
            // 'selected' mode — allow 0..3 selected lines (0 means all lines are Personal Agent-Only!)
            prefLine = enabledLineIds[0] || '';
        }

        cfg.autoInquiry = {
            enabledOnCreate: typeof aiCfg.enabledOnCreate === 'boolean' ? aiCfg.enabledOnCreate : prevAuto.enabledOnCreate,
            autoSendWhatsApp: typeof aiCfg.autoSendWhatsApp === 'boolean' ? aiCfg.autoSendWhatsApp : prevAuto.autoSendWhatsApp,
            maxSuppliers: clampInt(aiCfg.maxSuppliers, 1, MAX_AUTO_INQUIRY_SUPPLIERS, prevAuto.maxSuppliers),
            crawlWebsites: typeof aiCfg.crawlWebsites === 'boolean' ? aiCfg.crawlWebsites : prevAuto.crawlWebsites,
            excludeAggregators: typeof aiCfg.excludeAggregators === 'boolean' ? aiCfg.excludeAggregators : prevAuto.excludeAggregators,
            lineSelectionMode,
            enabledLineIds,
            preferredLineId: prefLine
        };

        // Synchronize per-line allowAutoInquiry & default autoSyncRepliesToErp with routing policy
        const enabledSet = new Set(enabledLineIds);
        for (const lid of VALID_LINE_IDS) {
            const cur = cfg.lines[lid] || defaultLineConfig(lid);
            const nextAllow = enabledSet.has(lid);
            cur.allowAutoInquiry = nextAllow;
            // Only override autoSyncRepliesToErp automatically when it isn't explicitly provided in patch.lines[lid]
            if (typeof patch.lines?.[lid]?.autoSyncRepliesToErp !== 'boolean') {
                cur.autoSyncRepliesToErp = nextAllow;
            }
            cfg.lines[lid] = cur;
        }
    }

    // Optional batch update of per-line assignments & configs from Admin panel
    if (patch.lines && typeof patch.lines === 'object') {
        let anyExplicitAllow = false;
        for (const lid of VALID_LINE_IDS) {
            const lp = patch.lines[lid];
            if (!lp || typeof lp !== 'object') continue;
            const cur = cfg.lines[lid] || defaultLineConfig(lid);
            if (lp.label !== undefined) {
                cur.label = sanitizeMessageText(String(lp.label || '')).slice(0, 60) || DEFAULT_LINE_LABELS[lid];
            }
            if (lp.assignedUserId !== undefined) {
                cur.assignedUserId = String(lp.assignedUserId || '').trim();
            }
            if (lp.registeredPhone !== undefined) {
                cur.registeredPhone = normalizePhoneForDisplay(lp.registeredPhone || '');
            }
            if (lp.proxyUrl !== undefined) {
                const rawP = String(lp.proxyUrl ?? '').trim();
                if (!rawP) cur.proxyUrl = '';
                else if (!rawP.includes('***')) cur.proxyUrl = normalizeProxyUrl(rawP);
            }
            if (typeof lp.paused === 'boolean') {
                cur.paused = lp.paused;
            }
            if (typeof lp.allowAutoInquiry === 'boolean' && !patch.autoInquiry) {
                cur.allowAutoInquiry = lp.allowAutoInquiry;
                anyExplicitAllow = true;
            }
            if (typeof lp.autoSyncRepliesToErp === 'boolean') {
                cur.autoSyncRepliesToErp = lp.autoSyncRepliesToErp;
            }
            if (typeof lp.useCustomAntiBan === 'boolean') {
                cur.useCustomAntiBan = lp.useCustomAntiBan;
            }
            if (lp.antiBan && typeof lp.antiBan === 'object') {
                cur.antiBan = sanitizeAntiBanPatch(lp.antiBan, cur.antiBan);
            }
            cfg.lines[lid] = cur;
        }
        if (anyExplicitAllow) {
            const enabledNow = VALID_LINE_IDS.filter((lid) => cfg.lines[lid]?.allowAutoInquiry);
            cfg.autoInquiry.enabledLineIds = enabledNow;
            cfg.autoInquiry.lineSelectionMode = enabledNow.length === VALID_LINE_IDS.length
                ? 'all'
                : (enabledNow.length === 1 ? 'single' : 'selected');
            cfg.autoInquiry.preferredLineId = enabledNow[0] || '';
        }
        // Keep legacy top-level registeredPhone mirrored with line_1
        cfg.registeredPhone = cfg.lines.line_1.registeredPhone || '';
    }

    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'config_updated',
        source: actor?.username || 'admin',
        message: 'تنظیمات خطوط واتساپ خرید، محدودیت ارسال و دسترسی‌ها به‌روزرسانی شد.'
    });
    return {
        ...cfg,
        proxyUrl: maskProxyForClient(cfg.proxyUrl || '')
    };
}

export function updateLineConfig(lineId, patch = {}, actor = null) {
    const safeId = normalizeLineId(lineId, '');
    if (!safeId) {
        return { ok: false, status: 400, error: 'شناسه خط واتساپ نامعتبر است (فقط line_1، line_2 یا line_3).' };
    }
    if (!canUserManageLine(actor, safeId)) {
        return { ok: false, status: 403, error: 'شما مجاز به ویرایش تنظیمات این خط واتساپ نیستید.' };
    }

    const store = loadStore();
    const isAdmin = isPurchaseWaAdmin(actor);
    const cur = store.config.lines[safeId] || defaultLineConfig(safeId);

    if (patch.label !== undefined) {
        cur.label = sanitizeMessageText(String(patch.label || '')).slice(0, 60) || DEFAULT_LINE_LABELS[safeId];
    }
    if (patch.registeredPhone !== undefined) {
        cur.registeredPhone = normalizePhoneForDisplay(patch.registeredPhone || '');
        if (safeId === 'line_1') store.config.registeredPhone = cur.registeredPhone;
    }
    if (typeof patch.paused === 'boolean') {
        cur.paused = patch.paused;
    }

    // Admin-only fields on a line
    if (isAdmin) {
        if (patch.assignedUserId !== undefined) {
            cur.assignedUserId = String(patch.assignedUserId || '').trim();
        }
        if (patch.proxyUrl !== undefined) {
            const rawP = String(patch.proxyUrl ?? '').trim();
            if (!rawP) cur.proxyUrl = '';
            else if (!rawP.includes('***')) cur.proxyUrl = normalizeProxyUrl(rawP);
        }
        if (typeof patch.allowAutoInquiry === 'boolean') {
            cur.allowAutoInquiry = patch.allowAutoInquiry;
            if (typeof patch.autoSyncRepliesToErp !== 'boolean') {
                cur.autoSyncRepliesToErp = patch.allowAutoInquiry;
            }
            // Keep global autoInquiry routing list in sync with line toggle
            const enabledNow = VALID_LINE_IDS.filter((lid) => (lid === safeId ? cur.allowAutoInquiry : Boolean(store.config.lines?.[lid]?.allowAutoInquiry)));
            store.config.autoInquiry = {
                ...defaultStore().config.autoInquiry,
                ...(store.config.autoInquiry || {}),
                enabledLineIds: enabledNow,
                lineSelectionMode: enabledNow.length === VALID_LINE_IDS.length
                    ? 'all'
                    : (enabledNow.length === 1 ? 'single' : 'selected'),
                preferredLineId: enabledNow[0] || ''
            };
        }
        if (typeof patch.autoSyncRepliesToErp === 'boolean') {
            cur.autoSyncRepliesToErp = patch.autoSyncRepliesToErp;
        }
    }

    // Adjustable sending limits (Admin always allowed; assigned user allowed when allowAssignedUsersAdjustLimits is true)
    const wantsLimitEdit = patch.useCustomAntiBan !== undefined || (patch.antiBan && typeof patch.antiBan === 'object');
    if (wantsLimitEdit) {
        if (!canUserAdjustLineLimits(actor, safeId)) {
            return { ok: false, status: 403, error: 'تغییر سقف ارسال پیام برای کاربران غیرمدیر توسط مدیر سیستم غیرفعال شده است.' };
        }
        if (typeof patch.useCustomAntiBan === 'boolean') {
            cur.useCustomAntiBan = patch.useCustomAntiBan;
        } else if (patch.antiBan && typeof patch.antiBan === 'object') {
            cur.useCustomAntiBan = true;
        }
        if (patch.antiBan && typeof patch.antiBan === 'object') {
            cur.antiBan = sanitizeAntiBanPatch(patch.antiBan, cur.antiBan);
        }
    }

    store.config.lines[safeId] = cur;
    saveStore();

    appendAuditLog({
        lineId: safeId,
        direction: 'system',
        status: 'line_config_updated',
        source: actor?.username || 'user',
        message: `تنظیمات و محدودیت ارسال ${cur.label} به‌روزرسانی شد (سقف روزانه: ${getEffectiveAntiBan(store, safeId).maxPerDay} پیام).`
    });

    const rt = getRuntimeLine(safeId);
    if (!store.config.paused && !cur.paused && rt.isReady) {
        processSendQueue(safeId);
    }

    return {
        ok: true,
        line: {
            ...cur,
            proxyUrl: isAdmin ? maskProxyForClient(cur.proxyUrl || '') : ''
        }
    };
}

export function togglePausePurchaseWa(paused, actor = null, lineId = null) {
    const store = loadStore();
    if (lineId && VALID_LINE_IDS.includes(String(lineId))) {
        const safeId = normalizeLineId(lineId);
        if (actor && !canUserManageLine(actor, safeId)) {
            throw new Error('شما مجاز به توقف یا فعال‌سازی این خط نیستید.');
        }
        store.config.lines[safeId].paused = Boolean(paused);
        saveStore();
        const label = store.config.lines[safeId].label || DEFAULT_LINE_LABELS[safeId];
        appendAuditLog({
            lineId: safeId,
            direction: 'system',
            status: store.config.lines[safeId].paused ? 'paused' : 'resumed',
            source: actor?.username || 'user',
            message: store.config.lines[safeId].paused
                ? `صف ارسال ${label} متوقف شد (Kill Switch خط).`
                : `صف ارسال ${label} مجدداً فعال شد.`
        });
        const rt = getRuntimeLine(safeId);
        if (!store.config.paused && !store.config.lines[safeId].paused && rt.isReady) {
            processSendQueue(safeId);
        }
        return store.config.lines[safeId].paused;
    }

    // Global Kill Switch (Admin)
    store.config.paused = Boolean(paused);
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: store.config.paused ? 'paused' : 'resumed',
        source: actor?.username || 'admin',
        message: store.config.paused ? 'صف ارسال تمام خطوط واتساپ خرید متوقف شد (Kill Switch سراسری).' : 'صف ارسال تمام خطوط واتساپ خرید مجدداً فعال شد.'
    });
    if (!store.config.paused) {
        for (const lid of VALID_LINE_IDS) {
            if (!store.config.lines[lid]?.paused && getRuntimeLine(lid).isReady) {
                processSendQueue(lid);
            }
        }
    }
    return store.config.paused;
}

export function createPurchaseWaApiKey({ label, ownerUserId, dailyQuota, expiresInDays, scope, lineId }, actor) {
    const store = loadStore();
    const cleanLabel = sanitizeMessageText(label || 'AI Agent Key').slice(0, 80) || 'AI Agent Key';
    const isAdmin = securityService.isAdminUser(actor);
    const cleanScope = scope === 'read_only' ? 'read_only' : 'full';

    const targetOwnerId = isAdmin && ownerUserId ? String(ownerUserId).trim() : String(actor.id);
    const activeKeysCount = store.apiKeys.filter((k) => k.enabled).length;
    if (activeKeysCount >= 25) {
        throw new Error('حداکثر ۲۵ کلید فعال هم‌زمان مجاز است. ابتدا کلیدهای قدیمی را لغو کنید.');
    }

    // Resolve bound WhatsApp line for this key
    let boundLineId = '';
    const requestedLine = normalizeLineId(lineId, '');
    if (isAdmin) {
        boundLineId = requestedLine; // '' means auto-resolve by ownerUserId
    } else {
        const owned = getAssignedLineIdsForUser(actor.id);
        if (owned.length === 0) {
            throw new Error('هیچ خط واتساپی به حساب شما اختصاص داده نشده است.');
        }
        boundLineId = requestedLine && owned.includes(requestedLine) ? requestedLine : owned[0];
    }

    const rawSecret = `dlk_pwa_${crypto.randomBytes(32).toString('base64url')}`;
    const keyHash = sha256Hex(rawSecret);
    const keyPrefix = rawSecret.slice(0, 14);
    const last4 = rawSecret.slice(-4);
    const now = Date.now();
    const safeDays = expiresInDays ? clampInt(expiresInDays, 1, 365, 90) : null;
    const effectiveLineAb = getEffectiveAntiBan(store, boundLineId || DEFAULT_LINE_ID);
    const safeQuota = clampInt(dailyQuota, 1, MAX_API_KEY_DAILY_QUOTA, Math.min(effectiveLineAb.maxPerDay || 100, MAX_API_KEY_DAILY_QUOTA));

    const record = {
        id: crypto.randomBytes(8).toString('hex'),
        label: cleanLabel,
        keyHash,
        keyPrefix,
        last4,
        ownerUserId: targetOwnerId,
        ownerName: String(actor?.fullName || actor?.username || '').slice(0, 80),
        lineId: boundLineId,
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
        ...(boundLineId ? { lineId: boundLineId } : {}),
        direction: 'system',
        status: 'key_created',
        source: actor?.username || 'user',
        agentLabel: cleanLabel,
        message: `کلید جدید ایجنت/MCP با پیشوند ${keyPrefix}***${last4} ایجاد شد${boundLineId ? ` (${store.config.lines?.[boundLineId]?.label || boundLineId})` : ''}.`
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
        ...(rec.lineId ? { lineId: rec.lineId } : {}),
        direction: 'system',
        status: 'key_revoked',
        source: actor?.username || 'user',
        agentLabel: rec.label,
        message: `کلید API (${rec.keyPrefix}***${rec.last4}) لغو شد.`
    });
    return { ok: true };
}

function sanitizeApiKeyForClient(rec) {
    const store = loadStore();
    const now = Date.now();
    const recent = pruneTimestamps(rec.sentTimestamps, 24 * 60 * 60 * 1000);
    const expired = Boolean(rec.expiresAt && new Date(rec.expiresAt).getTime() <= now);
    const lid = VALID_LINE_IDS.includes(rec.lineId) ? rec.lineId : '';
    return {
        id: rec.id,
        label: rec.label,
        keyPrefix: rec.keyPrefix,
        last4: rec.last4,
        ownerUserId: rec.ownerUserId,
        ownerName: rec.ownerName || '',
        lineId: lid,
        lineLabel: lid ? (store.config.lines?.[lid]?.label || DEFAULT_LINE_LABELS[lid]) : 'خودکار (خط کاربر)',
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
            geminiGemUrl: '',
            updatedAt: null
        };
    }
    return {
        preferredClient: VALID_MCP_CLIENTS.has(existing.preferredClient) ? existing.preferredClient : 'gemini_cli',
        agentLabel: String(existing.agentLabel || ''),
        externalMcpUrl: String(existing.externalMcpUrl || ''),
        geminiGemUrl: String(existing.geminiGemUrl || ''),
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

    let nextGeminiUrl = prev.geminiGemUrl;
    if (patch.geminiGemUrl !== undefined) {
        const gemCheck = validateGeminiGemUrl(patch.geminiGemUrl);
        if (!gemCheck.ok) {
            return { ok: false, status: 400, error: gemCheck.error };
        }
        nextGeminiUrl = gemCheck.url;
    }

    const updated = {
        preferredClient: nextClient,
        agentLabel: nextLabel,
        externalMcpUrl: nextUrl,
        geminiGemUrl: nextGeminiUrl,
        updatedAt: new Date().toISOString()
    };
    store.userAgentProfiles[uid] = updated;
    saveStore();
    appendAuditLog({
        direction: 'system',
        status: 'profile_updated',
        source: actor?.username || uid,
        agentLabel: nextLabel || nextClient,
        message: 'تنظیمات اتصال MCP / جمینای اختصاصی کاربر به‌روزرسانی شد.'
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

    // Verify owner is still Admin, in allowedUserIds, OR assigned to one of the 3 WhatsApp lines
    const db = getDbFn ? getDbFn() : null;
    const owner = db?.users?.find((u) => String(u.id) === String(matched.ownerUserId));
    if (owner && !hasPurchaseWaAccess(owner)) {
        return { ok: false, status: 403, error: 'دسترسی صاحب این کلید API لغو شده است.' };
    }
    if (!owner && Array.isArray(db?.users) && db.users.length > 0) {
        return { ok: false, status: 403, error: 'کاربر صاحب این کلید API در سیستم یافت نشد یا حذف شده است.' };
    }
    if (!owner && !store.config.allowedUserIds.includes(String(matched.ownerUserId)) && getAssignedLineIdsForUser(matched.ownerUserId).length === 0) {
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

function computeQuotaSnapshot(store, apiKeyRecord = null, lineId = DEFAULT_LINE_ID) {
    const safeId = normalizeLineId(lineId);
    const now = Date.now();
    const ab = getEffectiveAntiBan(store, safeId);
    const lst = store.lineState?.[safeId] || { sentTimestamps: [], recipientLastSent: {} };
    lst.sentTimestamps = pruneTimestamps(lst.sentTimestamps, 24 * 60 * 60 * 1000);
    if (!store.lineState[safeId]) store.lineState[safeId] = lst;

    const usedMin = lst.sentTimestamps.filter((t) => now - t < 60_000).length;
    const usedHour = lst.sentTimestamps.filter((t) => now - t < 60 * 60_000).length;
    const usedDay = lst.sentTimestamps.length;

    let keyUsedDay = null;
    let keyDailyQuota = null;
    if (apiKeyRecord) {
        apiKeyRecord.sentTimestamps = pruneTimestamps(apiKeyRecord.sentTimestamps, 24 * 60 * 60 * 1000);
        keyUsedDay = apiKeyRecord.sentTimestamps.length;
        keyDailyQuota = apiKeyRecord.dailyQuota;
    }

    return {
        lineId: safeId,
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
    const jobId = `pwa_${crypto.randomBytes(6).toString('hex')}`;
    const sourceLabel = sourceInfo.agentLabel || sourceInfo.username || 'unknown';
    const apiKeyRecord = sourceInfo.apiKeyId
        ? (store.apiKeys.find((k) => k.id === sourceInfo.apiKeyId) || sourceInfo.oauthClientRecord || null)
        : null;

    const lineResolution = resolveTargetLineForSend({
        requestedLineId: input.lineId || sourceInfo.lineId || '',
        userId: sourceInfo.userId || '',
        isAdmin: Boolean(sourceInfo.isAdmin),
        apiKeyRecord,
        preferReady: Boolean(sourceInfo.preferReady)
    });
    if (!lineResolution.ok) {
        return { ok: false, status: lineResolution.status || 403, error: lineResolution.error };
    }
    const lineId = lineResolution.lineId;
    const lineCfg = cfg.lines?.[lineId] || defaultLineConfig(lineId);
    const lineLabel = lineCfg.label || DEFAULT_LINE_LABELS[lineId];
    const rt = getRuntimeLine(lineId);
    const ab = getEffectiveAntiBan(store, lineId);
    const lst = store.lineState[lineId] || (store.lineState[lineId] = { sentTimestamps: [], recipientLastSent: {} });

    if (cfg.paused || lineCfg.paused) {
        appendAuditLog({
            lineId,
            direction: 'outbound',
            status: 'blocked_paused',
            jobId,
            source: sourceLabel,
            phone: String(input.phone || ''),
            message: cfg.paused ? 'ارسال متوقف است (Kill Switch سراسری فعال است).' : `صف ارسال ${lineLabel} متوقف است.`
        });
        return {
            ok: false,
            status: 423,
            error: cfg.paused
                ? 'صف ارسال واتساپ خرید توسط مدیر متوقف شده است.'
                : `صف ارسال ${lineLabel} متوقف (Pause) شده است.`
        };
    }

    const waPhone = normalizePhoneForWhatsApp(input.phone);
    if (!waPhone) {
        appendAuditLog({
            lineId,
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
                    lineId,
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
                lineId,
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
                error: `ارسال فقط در ساعات کاری (${ab.businessStartHour}:00 تا ${ab.businessEndHour}:00 به وقت تهران) مجاز است. می‌توانید این محدودیت را در تنظیمات خط تغییر دهید.`
            };
        }
    }

    // Duplicate message guard (scoped per line; 0 disables it)
    const now = Date.now();
    const dedupHash = sha256Hex(`${lineId}::${waPhone}::${cleanMessage.toLowerCase().replace(/\s+/g, ' ')}`);
    if (ab.duplicateWindowMin > 0) {
        const dedupCutoff = now - ab.duplicateWindowMin * 60_000;
        store.recentDedup = store.recentDedup.filter((d) => d && d.at >= dedupCutoff).slice(0, MAX_DEDUP_ENTRIES);
        if (store.recentDedup.some((d) => d.hash === dedupHash)) {
            appendAuditLog({
                lineId,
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
                error: `پیام مشابه به این شماره در ${ab.duplicateWindowMin} دقیقه گذشته از این خط ارسال شده است.`
            };
        }
    }

    // Recipient cooldown guard (scoped per line; 0 disables it; bypassed only for internal multi-attachment RFQ batches)
    if (ab.recipientCooldownSec > 0 && !sourceInfo.bypassRecipientCooldown) {
        const lastToRecipient = Number(lst.recipientLastSent[waPhone] || 0);
        if (lastToRecipient && now - lastToRecipient < ab.recipientCooldownSec * 1000) {
            const waitSec = Math.ceil((ab.recipientCooldownSec * 1000 - (now - lastToRecipient)) / 1000);
            return {
                ok: false,
                status: 429,
                error: `برای جلوگیری از اسپم، لطفاً ${waitSec} ثانیه قبل از ارسال پیام بعدی به این فروشنده صبر کنید.`
            };
        }
    }

    // Rate limit guards (minute / hour / day per line + per-key daily quota)
    const quota = computeQuotaSnapshot(store, apiKeyRecord, lineId);
    if (rt.sendQueue.length >= MAX_QUEUE_DEPTH) {
        return { ok: false, status: 429, error: `صف ارسال ${lineLabel} پر است (حداکثر ${MAX_QUEUE_DEPTH} پیام در صف). کمی بعد تلاش کنید.` };
    }
    if (quota.usedMin >= ab.maxPerMinute) {
        return { ok: false, status: 429, error: `سقف ارسال دقیقه‌ای ${lineLabel} (${ab.maxPerMinute} پیام/دقیقه) تکمیل شده است.` };
    }
    if (quota.usedHour >= ab.maxPerHour) {
        return { ok: false, status: 429, error: `سقف ارسال ساعتی ${lineLabel} (${ab.maxPerHour} پیام/ساعت) تکمیل شده است.` };
    }
    if (quota.usedDay >= ab.maxPerDay) {
        return { ok: false, status: 429, error: `سقف ارسال روزانه ${lineLabel} (${ab.maxPerDay} پیام/روز) تکمیل شده است.` };
    }
    if (apiKeyRecord && quota.keyUsedDay !== null && quota.keyUsedDay >= apiKeyRecord.dailyQuota) {
        return { ok: false, status: 429, error: `سهمیه روزانه این کلید API (${apiKeyRecord.dailyQuota} پیام/روز) تکمیل شده است.` };
    }

    // Dry-run mode (safe agent testing without touching WhatsApp)
    if (cfg.dryRunMode) {
        if (ab.duplicateWindowMin > 0) {
            store.recentDedup.unshift({ hash: dedupHash, at: now });
        }
        saveStore();
        setJobStatus(jobId, { status: 'dry_run', lineId, lineLabel, phone: displayPhone, warning: allowlistWarning });
        appendAuditLog({
            lineId,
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
                lineId,
                lineLabel,
                status: 'dry_run',
                queuePosition: 0,
                estimatedDelayMs: 0,
                quotaRemainingToday: quota.remainingDay,
                warning: allowlistWarning || 'حالت تست (Dry-Run) فعال است؛ پیام در لاگ ثبت شد اما واقعاً ارسال نشد.'
            }
        };
    }

    if (!rt.isReady || !rt.client) {
        return {
            ok: false,
            status: 503,
            error: `${lineLabel} هنوز به واتساپ متصل نیست. لطفاً از بخش واتساپ خرید QR این خط را اسکن کنید.`
        };
    }

    // Reserve dedup & cooldown slot immediately so rapid parallel calls cannot slip past
    if (ab.duplicateWindowMin > 0) {
        store.recentDedup.unshift({ hash: dedupHash, at: now });
    }
    lst.sentTimestamps.push(now);
    lst.recipientLastSent[waPhone] = now;
    if (lineId === 'line_1') {
        store.sentTimestamps = lst.sentTimestamps;
        store.recipientLastSent = lst.recipientLastSent;
    }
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

    const queuePosition = rt.sendQueue.length + 1;
    const avgGapMs = (ab.minDelaySec + Math.round(ab.jitterSec / 2)) * 1000;
    const estimatedDelayMs = Math.max(1500, queuePosition * avgGapMs);

    rt.sendQueue.push({
        jobId,
        lineId,
        lineLabel,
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
        lineId,
        lineLabel,
        phone: displayPhone,
        supplierName: String(input.supplierName || '').slice(0, 80),
        queuePosition,
        estimatedDelayMs
    });

    appendAuditLog({
        lineId,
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

    processSendQueue(lineId);

    return {
        ok: true,
        status: 202,
        data: {
            success: true,
            jobId,
            lineId,
            lineLabel,
            status: 'queued',
            queuePosition,
            estimatedDelayMs,
            quotaRemainingToday: Math.max(0, quota.remainingDay - 1),
            warning: allowlistWarning
        }
    };
}

async function processSendQueue(lineId = DEFAULT_LINE_ID) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    if (rt.sendWorkerRunning) return;
    rt.sendWorkerRunning = true;

    try {
        while (rt.sendQueue.length > 0) {
            const store = loadStore();
            const lineCfg = store.config.lines?.[safeId];
            if (store.config.paused || lineCfg?.paused || !rt.isReady || !rt.client) {
                break;
            }

            const job = rt.sendQueue.shift();
            if (!job) continue;

            // Enforce randomized human-like delay since last outbound send on this line
            const ab = getEffectiveAntiBan(store, safeId);
            const jitterMs = Math.floor(Math.random() * ((ab.jitterSec + 1) * 1000));
            const targetGapMs = ab.minDelaySec * 1000 + jitterMs;
            const elapsed = Date.now() - rt.lastSentTimestamp;
            if (rt.lastSentTimestamp > 0 && elapsed < targetGapMs) {
                await new Promise((r) => setTimeout(r, targetGapMs - elapsed));
            }

            const freshStore = loadStore();
            if (freshStore.config.paused || freshStore.config.lines?.[safeId]?.paused || !rt.isReady || !rt.client) {
                rt.sendQueue.unshift(job);
                break;
            }

            try {
                // Pre-check that number is actually registered on WhatsApp (major anti-ban safeguard)
                const numberId = await rt.client.getNumberId(job.waPhone);
                if (!numberId || !numberId._serialized) {
                    setJobStatus(job.jobId, { status: 'unregistered', error: 'این شماره در واتساپ عضو نیست.' });
                    appendAuditLog({
                        lineId: safeId,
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

                // Simulate natural typing before sending (scales down gently when user chooses fast delay)
                try {
                    const chat = await rt.client.getChatById(targetChatId);
                    await chat.sendStateTyping();
                    const maxTyping = ab.minDelaySec <= 5 ? 1600 : 4000;
                    const minTyping = ab.minDelaySec <= 5 ? 600 : 1200;
                    const typingMs = Math.min(maxTyping, Math.max(minTyping, job.message.length * 20));
                    await new Promise((r) => setTimeout(r, typingMs));
                    await chat.clearState().catch(() => {});
                } catch {
                    await new Promise((r) => setTimeout(r, 800));
                }

                if (job.media) {
                    const mediaObj = new MessageMedia(job.media.mimeType, job.media.base64, job.media.fileName);
                    await rt.client.sendMessage(targetChatId, mediaObj, job.message ? { caption: job.message } : undefined);
                } else {
                    await rt.client.sendMessage(targetChatId, job.message);
                }

                rt.lastSentTimestamp = Date.now();
                setJobStatus(job.jobId, { status: 'sent', sentAt: new Date().toISOString() });
                appendAuditLog({
                    lineId: safeId,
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
                    lineId: safeId,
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
        rt.sendWorkerRunning = false;
    }
}

function buildLinePublicSnapshot(lineId, store, allUsers, dbSettings, isAdmin, authUser) {
    const safeId = normalizeLineId(lineId);
    const rt = getRuntimeLine(safeId);
    const lc = store.config.lines?.[safeId] || defaultLineConfig(safeId);
    const effectiveAntiBan = getEffectiveAntiBan(store, safeId);
    const quota = computeQuotaSnapshot(store, null, safeId);
    const resolvedProxy = resolvePurchaseWaProxy(dbSettings ? { settings: dbSettings } : null, store.config.proxyUrl || '', lc.proxyUrl || '');
    const assignedUser = lc.assignedUserId
        ? allUsers.find((u) => String(u.id) === String(lc.assignedUserId)) || null
        : null;

    return {
        id: safeId,
        label: lc.label,
        assignedUserId: lc.assignedUserId || '',
        assignedUserName: assignedUser ? (assignedUser.fullName || assignedUser.username) : '',
        assignedUsername: assignedUser?.username || '',
        registeredPhone: lc.registeredPhone || '',
        paused: Boolean(lc.paused),
        effectivePaused: Boolean(store.config.paused || lc.paused),
        allowAutoInquiry: Boolean(lc.allowAutoInquiry),
        autoSyncRepliesToErp: Boolean(lc.autoSyncRepliesToErp),
        usageMode: lc.allowAutoInquiry ? 'auto_and_agent' : 'agent_only',
        useCustomAntiBan: Boolean(lc.useCustomAntiBan),
        antiBan: lc.antiBan,
        effectiveAntiBan,
        ready: Boolean(rt.isReady),
        initializing: Boolean(rt.isInitializing),
        autoRecovering: Boolean(rt.autoRecovering),
        recoveryAttempts: Number(rt.recoveryAttempts || 0),
        hasSavedSession: hasExistingPurchaseWaSession(safeId),
        qrDataUrl: !rt.isReady ? rt.qrDataUrl : null,
        hasQr: Boolean(!rt.isReady && rt.qrRaw),
        clientInfo: rt.clientInfo,
        lastError: rt.lastError,
        connectedAt: rt.connectedAt,
        disconnectedAt: rt.disconnectedAt,
        chromeDetected: Boolean(rt.lastChromePath),
        proxyActive: Boolean(rt.activeProxyConfig || resolvedProxy.proxy),
        proxyConfigured: Boolean(lc.proxyUrl || store.config.proxyUrl),
        proxyUrl: isAdmin ? maskProxyForClient(lc.proxyUrl || '') : '',
        activeProxyMasked: isAdmin ? maskProxyForClient(rt.activeProxyConfig || resolvedProxy.proxy || '') : '',
        activeProxySource: isAdmin ? (rt.activeProxyConfig ? (resolvedProxy.source || 'active') : resolvedProxy.source) : null,
        queueDepth: rt.sendQueue.length,
        maxQueueDepth: MAX_QUEUE_DEPTH,
        workerActive: Boolean(rt.sendWorkerRunning),
        quota,
        canManage: canUserManageLine(authUser, safeId),
        canAdjustLimits: canUserAdjustLineLimits(authUser, safeId)
    };
}

export function getPublicStatus(authUser, allUsers = [], dbSettings = null, requestedLineId = '') {
    const store = loadStore();
    const isAdmin = securityService.isAdminUser(authUser);
    const accessibleIds = getAccessibleLineIds(authUser);
    const visibleLineIds = isAdmin ? VALID_LINE_IDS : accessibleIds;

    const reqClean = normalizeLineId(requestedLineId, '');
    const activeLineId = (reqClean && visibleLineIds.includes(reqClean))
        ? reqClean
        : (visibleLineIds[0] || DEFAULT_LINE_ID);

    const lines = visibleLineIds.map((lid) => buildLinePublicSnapshot(lid, store, allUsers, dbSettings, isAdmin, authUser));
    const activeLine = lines.find((l) => l.id === activeLineId) || buildLinePublicSnapshot(activeLineId, store, allUsers, dbSettings, isAdmin, authUser);

    const allowedIds = Array.isArray(store.config.allowedUserIds) ? store.config.allowedUserIds : [];
    const allowedUsers = allowedIds
        .map((id) => allUsers.find((u) => String(u.id) === String(id)))
        .filter(Boolean)
        .map((u) => ({ id: u.id, username: u.username, fullName: u.fullName || u.username, role: u.role }));

    const resolvedGlobalProxy = resolvePurchaseWaProxy(dbSettings ? { settings: dbSettings } : null, store.config.proxyUrl || '');
    const healthWarnings = [];
    if (!activeLine.proxyActive) {
        healthWarnings.push('پروکسی فعالی برای اتصال به web.whatsapp.com شناسایی نشد. اگر سرور در ایران است و خطای ERR_CONNECTION_RESET می‌گیرید، آدرس پروکسی سرور را در تنظیمات ثبت کنید.');
    }
    if (activeLine.quota.usedDay >= Math.floor(activeLine.effectiveAntiBan.maxPerDay * 0.85)) {
        healthWarnings.push(`مصرف روزانه ${activeLine.label} به سقف نزدیک شده است (${activeLine.quota.usedDay}/${activeLine.effectiveAntiBan.maxPerDay}). در صورت نیاز می‌توانید سقف ارسال را افزایش دهید.`);
    }
    if (activeLine.effectiveAntiBan.minDelaySec < 8 || activeLine.effectiveAntiBan.maxPerDay > 250) {
        healthWarnings.push('سقف ارسال روی حالت پرتعداد/سریع تنظیم شده است؛ برای کاهش ریسک محدودیت از سمت واتساپ، از شماره‌های باسابقه استفاده کنید و پیام‌ها را متنوع بفرستید.');
    }
    if (isAdmin && store.config.allowlistMode === 'off') {
        healthWarnings.push('لیست مجاز فروشندگان خاموش است؛ برای کنترل بیشتر روی ایجنت‌های خارجی، حالت Warn یا Strict پیشنهاد می‌شود.');
    }

    const visibleKeys = isAdmin
        ? store.apiKeys.map(sanitizeApiKeyForClient)
        : store.apiKeys.filter((k) => String(k.ownerUserId) === String(authUser?.id)).map(sanitizeApiKeyForClient);

    return {
        // Multi-line core fields
        activeLineId,
        lines,
        validLineIds: VALID_LINE_IDS,
        allowAssignedUsersAdjustLimits: store.config.allowAssignedUsersAdjustLimits !== false,
        canManageActiveLine: Boolean(activeLine.canManage),
        canAdjustActiveLineLimits: Boolean(activeLine.canAdjustLimits),
        antiBanBounds: ANTI_BAN_BOUNDS,
        maxQueueDepth: MAX_QUEUE_DEPTH,
        maxAutoInquirySuppliers: MAX_AUTO_INQUIRY_SUPPLIERS,
        maxApiKeyDailyQuota: MAX_API_KEY_DAILY_QUOTA,

        // Top-level compatibility mirrors of activeLine
        ready: activeLine.ready,
        initializing: activeLine.initializing,
        qrDataUrl: activeLine.qrDataUrl,
        hasQr: activeLine.hasQr,
        clientInfo: activeLine.clientInfo,
        lastError: activeLine.lastError,
        connectedAt: activeLine.connectedAt,
        disconnectedAt: activeLine.disconnectedAt,
        chromeDetected: activeLine.chromeDetected,
        proxyActive: activeLine.proxyActive,
        proxyConfigured: Boolean(store.config.proxyUrl || activeLine.proxyConfigured),
        proxyUrl: isAdmin ? maskProxyForClient(store.config.proxyUrl || '') : '',
        activeProxyMasked: activeLine.activeProxyMasked || (isAdmin ? maskProxyForClient(resolvedGlobalProxy.proxy || '') : ''),
        activeProxySource: activeLine.activeProxySource,
        queueDepth: activeLine.queueDepth,
        workerActive: activeLine.workerActive,
        paused: Boolean(store.config.paused),
        activeLinePaused: Boolean(activeLine.paused),
        dryRunMode: Boolean(store.config.dryRunMode),
        registeredPhone: activeLine.registeredPhone,
        allowlistMode: store.config.allowlistMode,
        approvedSupplierPhones: store.config.approvedSupplierPhones,
        antiBan: store.config.antiBan,
        activeLineAntiBan: activeLine.effectiveAntiBan,
        autoInquiry: store.config.autoInquiry || defaultStore().config.autoInquiry,
        quota: activeLine.quota,
        allowedUserIds: allowedIds,
        allowedUsers,
        maxAllowedNonAdminUsers: MAX_ALLOWED_NON_ADMIN_USERS,
        apiKeys: visibleKeys,
        myAgentProfile: getUserAgentProfile(authUser?.id),
        mcpEndpointPath: '/api/public/purchase-whatsapp/mcp',
        canManageConfig: isAdmin,
        healthWarnings,
        availableUsers: isAdmin
            ? allUsers.map((u) => ({
                id: u.id,
                username: u.username,
                fullName: u.fullName || u.username,
                role: u.role,
                isAdmin: securityService.isAdminUser(u)
            }))
            : []
    };
}

export function getAutoInquiryConfig() {
    const store = loadStore();
    return {
        ...defaultStore().config.autoInquiry,
        ...(store.config.autoInquiry || {})
    };
}

export function getAgentStatusSnapshot(apiKeyRecord, requestedLineId = '') {
    const store = loadStore();
    const res = resolveTargetLineForSend({
        requestedLineId,
        apiKeyRecord,
        preferReady: !requestedLineId && !apiKeyRecord?.lineId
    });
    const lineId = res.ok ? res.lineId : DEFAULT_LINE_ID;
    const rt = getRuntimeLine(lineId);
    const lc = store.config.lines?.[lineId] || defaultLineConfig(lineId);
    const ab = getEffectiveAntiBan(store, lineId);
    const quota = computeQuotaSnapshot(store, apiKeyRecord, lineId);

    const linesSummary = VALID_LINE_IDS.map((lid) => {
        const lrt = getRuntimeLine(lid);
        const lcfg = store.config.lines?.[lid] || defaultLineConfig(lid);
        const lq = computeQuotaSnapshot(store, null, lid);
        return {
            lineId: lid,
            label: lcfg.label,
            allowAutoInquiry: Boolean(lcfg.allowAutoInquiry),
            usageMode: lcfg.allowAutoInquiry ? 'auto_and_agent' : 'agent_only',
            connected: Boolean(lrt.isReady),
            paused: Boolean(store.config.paused || lcfg.paused),
            remainingDay: lq.remainingDay,
            maxPerDay: lq.maxPerDay
        };
    });

    return {
        lineId,
        lineLabel: lc.label,
        connected: Boolean(rt.isReady),
        paused: Boolean(store.config.paused || lc.paused),
        dryRunMode: Boolean(store.config.dryRunMode),
        queueDepth: rt.sendQueue.length,
        allowlistMode: store.config.allowlistMode,
        quota,
        lines: linesSummary,
        businessHours: {
            enabled: ab.businessHoursEnabled,
            startHour: ab.businessStartHour,
            endHour: ab.businessEndHour,
            timezone: 'Asia/Tehran'
        }
    };
}

export function getAuditLogs(limit = 80, lineId = '', allowedLineIds = null) {
    const store = loadStore();
    const safeLimit = clampInt(limit, 1, MAX_AUDIT_LOGS, 80);
    const filterLine = normalizeLineId(lineId, '');
    const allowedSet = Array.isArray(allowedLineIds) ? new Set(allowedLineIds) : null;

    return store.auditLogs
        .filter((entry) => {
            const entryLine = entry.lineId || DEFAULT_LINE_ID;
            if (allowedSet && !allowedSet.has(entryLine)) return false;
            if (filterLine && entryLine !== filterLine) return false;
            return true;
        })
        .slice(0, safeLimit);
}

export function getIncomingReplies({ phone = '', since = '', limit = 50, lineId = '', allowedLineIds = null } = {}) {
    const store = loadStore();
    const safeLimit = clampInt(limit, 1, MAX_REPLIES, 50);
    const normFilter = phone ? normalizePhoneForWhatsApp(String(phone)) || String(phone).replace(/\D/g, '') : '';
    const sinceMs = since ? new Date(since).getTime() : 0;
    const filterLine = normalizeLineId(lineId, '');
    const allowedSet = Array.isArray(allowedLineIds) ? new Set(allowedLineIds) : null;

    return store.incomingReplies
        .filter((r) => {
            const rLine = r.lineId || DEFAULT_LINE_ID;
            if (allowedSet && !allowedSet.has(rLine)) return false;
            if (filterLine && rLine !== filterLine) return false;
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
            title: 'Dlkam Purchasing WhatsApp Agent API (Multi-Line)',
            version: '2.0.0',
            description: 'Isolated 3-line WhatsApp Web API for contacting suppliers regarding purchase orders, with adjustable rate limits, queue scheduling, supplier allowlisting, and reply reading.'
        },
        servers: [{ url: `${cleanBase}/api/public/purchase-whatsapp/v1` }],
        security: [{ bearerAuth: [] }],
        components: {
            securitySchemes: {
                bearerAuth: {
                    type: 'http',
                    scheme: 'bearer',
                    description: 'Provide your scoped Purchasing WhatsApp API key (dlk_pwa_...) or OAuth token.'
                }
            }
        },
        paths: {
            '/status': {
                get: {
                    operationId: 'getPurchaseWhatsAppStatus',
                    summary: 'Check Purchasing WhatsApp connection status and remaining daily quota for your assigned line (or specified lineId)',
                    parameters: [
                        { name: 'lineId', in: 'query', schema: { type: 'string', enum: VALID_LINE_IDS } }
                    ],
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
                                        lineId: { type: 'string', enum: VALID_LINE_IDS, description: 'Optional WhatsApp line (line_1, line_2, line_3); defaults to the key/user assigned line.' },
                                        supplierName: { type: 'string', description: 'Optional supplier name for audit logging' },
                                        requestRef: { type: 'string', description: 'Optional purchase request number (e.g. PR-1405-102)' }
                                    }
                                }
                            }
                        }
                    },
                    responses: {
                        '202': { description: 'Message queued safely' },
                        '429': { description: 'Rate limit, cooldown, duplicate, or business-hours guard triggered' },
                        '403': { description: 'Blocked by supplier allowlist or line ownership' }
                    }
                }
            },
            '/replies': {
                get: {
                    operationId: 'getSupplierWhatsAppReplies',
                    summary: 'Read recent incoming replies from suppliers',
                    parameters: [
                        { name: 'lineId', in: 'query', schema: { type: 'string', enum: VALID_LINE_IDS } },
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
