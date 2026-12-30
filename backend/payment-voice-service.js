/**
 * Payment Order Offline Voice-to-Document Service (دستور پرداخت صوتی آفلاین)
 *
 * Mirrors `backend/security-voice-service.js` architecture:
 * STRICTLY 100% OFFLINE — NO GEMINI, NO CLOUD AI, NO EXTERNAL API CALLS.
 *
 * Pipeline:
 *   1. Voice audio buffer (OGG/OPUS/MP3/WAV/M4A/etc.) is transcribed locally on
 *      the server via **Telegram TinyASR** (`backend/offline-stt-service.js` with
 *      `domain: 'payment'`).
 *   2. The raw Persian transcript is parsed deterministically in pure JS code
 *      (`parsePaymentOrderText`) into exact `PaymentOrder` + `PaymentDetail` fields
 *      (100% schema-compatible with `types.ts` & `components/CreateOrder.tsx`).
 *   3. The resulting `PaymentOrder` is saved directly into `db.orders` with the
 *      exact active fiscal year sequence and `در انتظار بررسی مالی` status, and
 *      optional accounting-group notification via `notifyPaymentOrderStep`.
 */
import crypto from 'crypto';
import * as utils from './utils.js';
import { getDb, saveDb } from './db-manager.js';
import { toEnglishDigits, normalizePersianText, getTehranNowParts } from './security-voice-service.js';

export const PAYMENT_STATUS_PENDING_FINANCE = 'در انتظار بررسی مالی';

export const DEFAULT_PAYMENT_ALLOWED_ROLES = new Set([
    'admin',
    'ceo',
    'manager',
    'financial',
    'sales_manager',
    'user'
]);

const PAYMENT_METHOD_MAP = [
    { method: 'حواله داخلی', re: /(?:حواله\s+داخلی|انتقال\s+داخلی)/ },
    { method: 'چک', re: /(?:^|\s)(?:چک\s+صیادی|چک)(?=\s|$|[،,:;])/ },
    { method: 'پایا', re: /(?:^|\s)پایا(?=\s|$|[،,:;])/ },
    { method: 'ساتنا', re: /(?:^|\s)ساتنا(?=\s|$|[،,:;])/ },
    { method: 'شبا', re: /(?:^|\s)(?:شبا|شماره\s+شبا)(?=\s|$|[،,:;])/ },
    { method: 'کارتخوان', re: /(?:^|\s)(?:کارتخوان|کارت\s*خوان|پوز|دستگاه\s+پوز)(?=\s|$|[،,:;])/ },
    { method: 'نقد', re: /(?:^|\s)(?:نقدی|نقد|صندوق)(?=\s|$|[،,:;])/ },
    { method: 'حواله بانکی', re: /(?:حواله\s+بانکی|حواله|کارت\s*به\s*کارت|واریز\s+بانکی|واریز)/ }
];

const KNOWN_IRANIAN_BANKS = [
    'مهر ایران',
    'قرض الحسنه مهر ایران',
    'قرض الحسنه رسالت',
    'اقتصاد نوین',
    'پست بانک',
    'خاورمیانه',
    'پاسارگاد',
    'گردشگری',
    'کشاورزی',
    'صادرات',
    'تجارت',
    'پارسیان',
    'سرمایه',
    'انصار',
    'حکمت',
    'آینده',
    'سامان',
    'رفاه',
    'مسکن',
    'ملت',
    'ملی',
    'سپه',
    'سینا',
    'شهر',
    'رسالت',
    'توسعه تعاون',
    'توسعه صادرات',
    'صنعت و معدن',
    'دی',
    'کارآفرین'
];

const NUMBER_WORDS = {
    'صفر': 0,
    'یک': 1, 'یه': 1,
    'دو': 2,
    'سه': 3,
    'چهار': 4, 'چار': 4,
    'پنج': 5,
    'شش': 6, 'شیش': 6,
    'هفت': 7,
    'هشت': 8,
    'نه': 9,
    'ده': 10,
    'یازده': 11, 'دوازده': 12, 'سیزده': 13, 'چهارده': 14, 'چارده': 14,
    'پانزده': 15, 'پونزده': 15, 'شانزده': 16, 'شونزده': 16,
    'هفده': 17, 'هیفده': 17, 'هجده': 18, 'هیجده': 18, 'نوزده': 19,
    'بیست': 20, 'سی': 30, 'چهل': 40, 'چل': 40, 'پنجاه': 50,
    'شصت': 60, 'شست': 60, 'هفتاد': 70, 'هشتاد': 80, 'نود': 90,
    'صد': 100, 'یکصد': 100, 'دویست': 200, 'سیصد': 300,
    'چهارصد': 400, 'چارصد': 400, 'پانصد': 500, 'پونصد': 500,
    'ششصد': 600, 'شیشصد': 600, 'هفتصد': 700, 'هشتصد': 800, 'نهصد': 900
};

const SCALE_WORDS = {
    'هزار': 1_000,
    'میلیون': 1_000_000,
    'ملیون': 1_000_000,
    'میلیارد': 1_000_000_000,
    'ملیارد': 1_000_000_000
};

const STOP_PAY_KEYWORDS =
    'مبلغ|در\\s+وجه|ذینفع|بابت|شرح|توضیحات|جهت|از\\s+بانک|از\\s+حساب|بانک\\s+مقصد|بانک|با\\s+چک|چک\\s+شماره|شماره\\s+چک|صیادی|سررسید|تاریخ\\s+چک|تاریخ|شبا|شماره\\s+شبا|پایا|ساتنا|نقدی|نقد|حواله|کارتخوان|پوز|شرکت|از\\s+شرکت|برای\\s+شرکت|محل\\s+پرداخت|مرکز\\s+هزینه|ثبت\\s*کن';

export const PAYMENT_VOICE_GUIDE_TEXT = [
    '💰 *الگوی راهنمای ثبت صوتی آفلاین دستور پرداخت*',
    '⚙️ _پردازش ۱۰۰٪ آفلاین با موتور TinyASR + کدنویسی قطعی (بدون هوش مصنوعی)_',
    '',
    'کافیست یک ویس کوتاه مطابق الگوی زیر بفرستید تا درجا تبدیل به متن شود و دقیقاً داخل *دستورات پرداخت* نرم‌افزار ثبت شود:',
    '',
    '🏦 *الگوی حواله / پایا / ساتنا:*',
    '«دستور پرداخت از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان پایا بابت خرید مواد اولیه شرکت لپان بافت»',
    '',
    '🧾 *الگوی چک:*',
    '«در وجه آقای علی رضایی مبلغ ۱۲۰ میلیون ریال از بانک ملی با چک شماره ۱۲۳۴۵۶ سررسید ۱۴۰۵/۱۰/۱۵ بابت تسویه فاکتور»',
    '',
    '⚡ *الگوی سریع:*',
    '«پرداخت به علی رضایی ۱۲ میلیون تومان بابت کرایه حمل»',
    '',
    '💡 *نکات مهم برای دقت بالا:*',
    '• حتماً *مبلغ* را با واحد *تومان* یا *ریال* بگویید (در صورت گفتن *تومان*، سیستم خودکار ×۱۰ به *ریال* تبدیل می‌کند).',
    '• کلمات کلیدی *«در وجه / به»*، *«مبلغ»*، *«از بانک»*، *«چک شماره»*، *«سررسید»*، *«بابت»* و *«شرکت»* را واضح بیان کنید.',
    '• اگر روش پرداخت نگویید، پیش‌فرض *حواله بانکی* ثبت می‌شود.',
    '• بعد از ثبت می‌توانید با یک لمس *فاکتور/رسید* را پیوست کنید یا در صورت نیاز سند را *لغو* کنید.'
].join('\n');

export const PAYMENT_VOICE_SHORT_GUIDE = [
    '🎙️ *حالت ثبت صوتی آفلاین دستور پرداخت (TinyASR) فعال است*',
    '',
    'لطفاً الان ویس خود را (یا متن آن را) طبق این الگوی ساده بفرستید:',
    '',
    '• «از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان پایا بابت خرید مواد اولیه»',
    '• «در وجه آقای علی رضایی مبلغ ۱۲ میلیون تومان با چک شماره ۱۲۳۴۵۶ سررسید ۱۴۰۵/۱۰/۱۵ بابت تسویه فاکتور»',
    '',
    '❌ برای انصراف بنویسید: «لغو»'
].join('\n');

// ---------------------------------------------------------------------------
// Role / Authorization helper (matches `services/authService.ts` + `types.ts`)
// ---------------------------------------------------------------------------
export function canUserCreatePaymentOrder(user, db = null) {
    if (!user) return false;
    const primaryRole = String(user.role || '').trim().toLowerCase();
    if (primaryRole === 'customer' || primaryRole === 'guest') return false;

    const roles = Array.from(
        new Set([
            primaryRole,
            ...(Array.isArray(user.roles) ? user.roles.map((r) => String(r || '').trim().toLowerCase()) : [])
        ].filter(Boolean))
    );

    if (roles.includes('admin')) return true;

    const rolePerms = db?.settings?.rolePermissions || {};
    let hasExplicitTrue = false;
    let hasExplicitFalse = false;
    let hasDefaultRole = false;

    for (const r of roles) {
        if (DEFAULT_PAYMENT_ALLOWED_ROLES.has(r)) hasDefaultRole = true;
        const cfg = rolePerms[r] || rolePerms[user.role];
        if (cfg && typeof cfg.canCreatePaymentOrder === 'boolean') {
            if (cfg.canCreatePaymentOrder === true) hasExplicitTrue = true;
            else hasExplicitFalse = true;
        }
    }

    if (hasExplicitTrue) return true;
    if (hasExplicitFalse && !hasExplicitTrue) return false;
    return hasDefaultRole;
}

// ---------------------------------------------------------------------------
// Clean helpers
// ---------------------------------------------------------------------------
function cleanSegment(seg, maxLen = 120) {
    return String(seg || '')
        .replace(/^[،,:;\-\s]+|[،,:;\-\s.]+$/g, '')
        .replace(/\s*(?:ثبت\s*کن|ثبت\s*بشه|ثبت\s*شود|ذخیره\s*کن|لطفا|لطفاً)\s*$/g, '')
        .replace(/\s+(?:می\s*باشد|باشد|هست|است)\s*$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}

function normalizeCompanyKey(name) {
    return normalizePersianText(name)
        .replace(/^شرکت\s+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function getAllCompanyNames(db) {
    const out = [];
    const seen = new Set();
    const push = (name) => {
        const clean = String(name || '').trim();
        if (!clean) return;
        const key = normalizeCompanyKey(clean);
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(clean);
    };
    const settings = db?.settings || {};
    if (Array.isArray(settings.companies)) {
        for (const c of settings.companies) push(c?.name);
    }
    if (Array.isArray(settings.companyNames)) {
        for (const n of settings.companyNames) push(n);
    }
    return out;
}

function matchBankName(rawText, db) {
    const norm = normalizePersianText(rawText);
    if (!norm) return '';

    const settingsBanks = [];
    const s = db?.settings || {};
    if (Array.isArray(s.operatingBankNames)) settingsBanks.push(...s.operatingBankNames);
    if (Array.isArray(s.bankNames)) settingsBanks.push(...s.bankNames);
    if (Array.isArray(s.companies)) {
        for (const c of s.companies) {
            if (Array.isArray(c?.banks)) {
                for (const b of c.banks) {
                    if (b?.bankName) settingsBanks.push(b.bankName);
                }
            }
        }
    }

    // Prefer exact/longest configured operating bank match first
    const uniqueSettings = Array.from(new Set(settingsBanks.map((x) => String(x || '').trim()).filter(Boolean)))
        .sort((a, b) => b.length - a.length);
    for (const b of uniqueSettings) {
        const bn = normalizePersianText(b).replace(/^بانک\s+/g, '').trim();
        if (bn.length >= 2 && norm.includes(bn)) {
            if (!b.startsWith('بانک') && !b.includes('-') && !b.includes('صندوق') && !b.includes('حساب')) {
                return `بانک ${b}`;
            }
            return b;
        }
    }

    const sortedKnown = [...KNOWN_IRANIAN_BANKS].sort((a, b) => b.length - a.length);
    for (const b of sortedKnown) {
        const bn = normalizePersianText(b);
        if (new RegExp(`(?:^|\\s)${bn}(?=\\s|$|[،,:;])`).test(norm)) {
            return b.startsWith('بانک') ? b : `بانک ${b}`;
        }
    }
    return '';
}

function parseSpokenAmountSequence(tokens) {
    let total = 0;
    let current = 0;
    let consumed = 0;
    let sawNumber = false;
    let sawScale = false;
    let lastWasAnd = false;
    let lastScale = 0;

    for (let i = 0; i < tokens.length; i++) {
        const rawTok = String(tokens[i] || '').replace(/[،,:;()]/g, '').trim();
        if (!rawTok) break;

        if (rawTok === 'و') {
            if (!sawNumber) break;
            const nextTok = String(tokens[i + 1] || '').replace(/[،,:;()]/g, '').trim();
            if (
                nextTok &&
                (NUMBER_WORDS[nextTok] !== undefined ||
                    SCALE_WORDS[nextTok] !== undefined ||
                    nextTok === 'نیم' ||
                    /^\d+(?:[.,/]\d+)?$/.test(nextTok))
            ) {
                lastWasAnd = true;
                consumed++;
                continue;
            }
            break;
        }

        if (/^\d{1,3}(?:,\d{3})+$/.test(rawTok)) {
            if (sawNumber && !lastWasAnd) break;
            current += parseFloat(rawTok.replace(/,/g, ''));
            sawNumber = true;
            lastWasAnd = false;
            consumed++;
            continue;
        }

        if (/^\d+(?:\.\d+)?$/.test(rawTok)) {
            if (sawNumber && !lastWasAnd) break;
            current += parseFloat(rawTok);
            sawNumber = true;
            lastWasAnd = false;
            consumed++;
            continue;
        }

        if (rawTok === 'نیم') {
            if (!sawNumber) break;
            // "یک و نیم میلیون" -> add 0.5 before scale; "دو میلیون و نیم" -> add 0.5 * lastScale
            if (lastScale > 0 && current === 0) {
                total += 0.5 * lastScale;
            } else {
                current += 0.5;
            }
            lastWasAnd = false;
            consumed++;
            continue;
        }

        if (NUMBER_WORDS[rawTok] !== undefined) {
            const val = NUMBER_WORDS[rawTok];
            if (sawNumber && !lastWasAnd) {
                const canImplicitCombine =
                    (current >= 100 && current % 100 === 0 && val > 0 && val < 100) ||
                    (current % 100 >= 20 && current % 10 === 0 && val >= 1 && val <= 9);
                if (!canImplicitCombine) break;
            }
            current += val;
            sawNumber = true;
            lastWasAnd = false;
            consumed++;
            continue;
        }

        if (SCALE_WORDS[rawTok] !== undefined) {
            const scale = SCALE_WORDS[rawTok];
            total += (current > 0 ? current : 1) * scale;
            current = 0;
            lastScale = scale;
            sawNumber = true;
            sawScale = true;
            lastWasAnd = false;
            consumed++;
            continue;
        }

        break;
    }

    if (!sawNumber) return null;
    while (consumed > 0 && tokens[consumed - 1] === 'و') consumed--;
    const value = Math.round(total + current);
    if (!Number.isFinite(value) || value <= 0) return null;
    return { value, consumed, sawScale };
}

function extractAmount(normalized) {
    // 1) Explicit "مبلغ <...>" clause first (highest precision)
    const explicitMatch = normalized.match(
        new RegExp(`مبلغ\\s*[:\\-]?\\s*([^\\n،,;]+?)(?=\\s+(?:بابت|شرح|توضیحات|جهت|از\\s+بانک|از\\s+حساب|با\\s+چک|چک\\s+شماره|شماره\\s+چک|صیادی|سررسید|تاریخ|شبا|پایا|ساتنا|نقدی|حواله|کارتخوان|پوز|در\\s+وجه|ذینفع|شرکت|محل|ثبت\\s*کن)|$)`)
    );

    const tryParseClause = (clause) => {
        if (!clause) return null;
        const cleanClause = String(clause)
            .replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
            .replace(/[،,;]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const tokens = cleanClause.split(' ').filter(Boolean);
        let best = null;
        for (let i = 0; i < tokens.length; i++) {
            const seq = parseSpokenAmountSequence(tokens.slice(i, i + 10));
            if (!seq) continue;
            // Detect currency unit immediately after the number phrase
            const nextTok = tokens[i + seq.consumed] || '';
            let sourceUnit = 'unknown';
            if (/^(?:تومان|تومن|تومانی|تومنی)$/.test(nextTok)) sourceUnit = 'toman';
            else if (/^(?:ریال|ریالی)$/.test(nextTok)) sourceUnit = 'rial';

            // Avoid confusing cheque numbers/dates with amounts when no label/scale/unit
            if (i > 0 && /^(?:چک|شماره|سررسید|تاریخ|فاکتور|سند|پیگیری|پلاک|ایران|شبا|تلفن|موبایل)$/.test(tokens[i - 1])) {
                continue;
            }
            const score =
                (sourceUnit !== 'unknown' ? 100 : 0) +
                (seq.sawScale ? 50 : 0) +
                (seq.value >= 1000 ? 20 : 0);
            if (!best || score > best.score || (score === best.score && seq.value > best.value)) {
                best = { value: seq.value, sourceUnit, score };
            }
        }
        return best;
    };

    const pick = (explicitMatch && explicitMatch[1] ? tryParseClause(explicitMatch[1]) : null) || tryParseClause(normalized);
    if (!pick) {
        return { amountRial: 0, sourceUnit: 'unknown', currencyAssumed: false };
    }

    if (pick.sourceUnit === 'toman') {
        return {
            amountRial: Math.round(pick.value * 10),
            sourceUnit: 'toman',
            currencyAssumed: false
        };
    }
    if (pick.sourceUnit === 'rial') {
        return {
            amountRial: Math.round(pick.value),
            sourceUnit: 'rial',
            currencyAssumed: false
        };
    }
    // No unit spoken: store canonical Rial and explicitly mark currencyAssumed so UI shows a 1-tap ×10 button!
    return {
        amountRial: Math.round(pick.value),
        sourceUnit: 'unknown',
        currencyAssumed: true
    };
}

function extractChequeNumber(normalized) {
    const m = normalized.match(
        /(?:شماره\s+چک|چک\s+(?:صیادی\s+)?(?:به\s+)?شماره|شناسه\s+صیادی|صیادی)\s*[:\-]?\s*([0-9\s\-]{4,22})/
    );
    if (!m || !m[1]) return '';
    return m[1].replace(/[^\d]/g, '').slice(0, 20);
}

function extractSheba(normalized) {
    const m = normalized.replace(/\s+/g, '').match(/(?:IR|ir)?(\d{24})/);
    if (!m) return '';
    if (!/شبا|ir/i.test(normalized)) return '';
    return `IR${m[1]}`;
}

function extractChequeDate(normalized) {
    const m = normalized.match(
        /(?:سررسید|تاریخ\s+چک|به\s+تاریخ)\s*[:\-]?\s*(14\d{2})\s*[\/\-]\s*(\d{1,2})\s*[\/\-]\s*(\d{1,2})/
    );
    if (m) {
        return `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}`;
    }
    const monthNames = {
        'فروردین': '01', 'اردیبهشت': '02', 'خرداد': '03', 'تیر': '04',
        'مرداد': '05', 'شهریور': '06', 'مهر': '07', 'آبان': '08', 'ابان': '08',
        'آذر': '09', 'اذر': '09', 'دی': '10', 'بهمن': '11', 'اسفند': '12'
    };
    const wordRe = /(?:سررسید|تاریخ\s+چک)\s*[:\-]?\s*(\d{1,2})\s+(فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|ابان|آذر|اذر|دی|بهمن|اسفند)(?:\s+(14\d{2}))?/;
    const wm = normalized.match(wordRe);
    if (wm) {
        const day = wm[1].padStart(2, '0');
        const month = monthNames[wm[2]];
        const yr = wm[3] || String(getTehranNowParts().shamsiDate).split('/')[0] || '1405';
        return `${yr}/${month}/${day}`;
    }
    return '';
}

function extractPayingCompany(normalized, db, defaultCompany = '') {
    const companyList = getAllCompanyNames(db);
    // 1) Explicit "از شرکت / برای شرکت / شرکت <name>"
    const explicit = normalized.match(
        new RegExp(`(?:از\\s+شرکت|برای\\s+شرکت|بابت\\s+شرکت)\\s+(.+?)(?=\\s+(?:${STOP_PAY_KEYWORDS})|$)`)
    );
    if (explicit && explicit[1]) {
        const candidate = normalizeCompanyKey(explicit[1]);
        for (const c of companyList) {
            const ck = normalizeCompanyKey(c);
            if (ck && (candidate.includes(ck) || ck.includes(candidate))) return c;
        }
    }
    // 2) Direct mention of any configured company name (longest first)
    const sorted = [...companyList].sort((a, b) => b.length - a.length);
    for (const c of sorted) {
        const ck = normalizeCompanyKey(c);
        if (ck.length >= 3 && normalized.includes(ck)) {
            // Avoid mistaking payee "به شرکت <name>" for payingCompany when payee isn't separated
            const payeeHit = new RegExp(`(?:در\\s+وجه|به)\\s+(?:شرکت\\s+)?${ck.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(normalized);
            if (!payeeHit) return c;
        }
    }
    return String(defaultCompany || db?.settings?.defaultCompany || companyList[0] || '').trim();
}

/**
 * Pure deterministic Persian code parser for `PaymentOrder` + `PaymentDetail`.
 * 100% offline, zero AI, zero network calls.
 */
export function parsePaymentOrderText(rawText, { db = null, defaultCompany = '', nowParts = null } = {}) {
    const normalized = normalizePersianText(rawText);
    const stopAhead = `(?=\\s+(?:${STOP_PAY_KEYWORDS})|$)`;

    if (!normalized) {
        return {
            rawText: '',
            amount: 0,
            sourceUnit: 'unknown',
            currencyAssumed: false,
            payee: '',
            method: 'حواله بانکی',
            bankName: '',
            recipientBank: '',
            chequeNumber: '',
            chequeDate: '',
            sheba: '',
            description: '',
            payingCompany: String(defaultCompany || db?.settings?.defaultCompany || '').trim(),
            paymentPlace: ''
        };
    }

    const { amountRial, sourceUnit, currencyAssumed } = extractAmount(normalized);

    let method = 'حواله بانکی';
    for (const entry of PAYMENT_METHOD_MAP) {
        if (entry.re.test(normalized)) {
            method = entry.method;
            break;
        }
    }

    const chequeNumber = extractChequeNumber(normalized);
    if (chequeNumber && method === 'حواله بانکی') method = 'چک';
    const sheba = extractSheba(normalized);
    if (sheba && method === 'حواله بانکی') method = 'شبا';
    const chequeDate = extractChequeDate(normalized);

    // Banks
    let bankName = '';
    const srcBankClause = normalized.match(new RegExp(`(?:از\\s+بانک|از\\s+حساب|بانک\\s+پرداخت)\\s*[:\\-]?\\s*(.+?)${stopAhead}`));
    if (srcBankClause && srcBankClause[1]) {
        bankName = matchBankName(srcBankClause[1], db) || cleanSegment(srcBankClause[1], 50);
    } else {
        bankName = matchBankName(normalized, db);
    }

    let recipientBank = '';
    const dstBankClause = normalized.match(new RegExp(`(?:بانک\\s+مقصد|به\\s+بانک)\\s*[:\\-]?\\s*(.+?)${stopAhead}`));
    if (dstBankClause && dstBankClause[1]) {
        recipientBank = matchBankName(dstBankClause[1], db) || cleanSegment(dstBankClause[1], 50);
    }

    // Payee (ذینفع / در وجه)
    let payee = '';
    const payeePatterns = [
        new RegExp(`(?:در\\s+وجه|ذینفع|به\\s+نام)\\s*[:\\-]?\\s*(.+?)${stopAhead}`),
        new RegExp(`(?:پرداخت\\s+به|واریز\\s+به|حواله\\s+به|چک\\s+به|به)\\s+(.+?)${stopAhead}`),
        new RegExp(`(?:برای)\\s+(.+?)${stopAhead}`)
    ];
    const payeeTrailingAmountRe = new RegExp(
        `\\s+(?:\\d[\\d.,]*|${Object.keys(NUMBER_WORDS).join('|')}|${Object.keys(SCALE_WORDS).join('|')}|تومان|تومن|ریال)(?:\\s.*)?$`
    );
    for (const re of payeePatterns) {
        const m = normalized.match(re);
        if (m && m[1]) {
            const candidate = cleanSegment(m[1], 80)
                .replace(payeeTrailingAmountRe, '')
                .replace(/^(?:حساب|بانک)\s+\S+\s+/g, '')
                .replace(/^(?:جناب\s+آقای|سرکار\s+خانم|آقای|خانم|اقای)\s+/g, '')
                .trim();
            if (candidate.length >= 2 && !/^(?:مبلغ|تاریخ|شماره|صفر|پایا|ساتنا|نقد|چک)$/.test(candidate)) {
                payee = candidate;
                break;
            }
        }
    }

    // Description (بابت / شرح)
    let description = '';
    const descMatch = normalized.match(
        /(?:بابت|شرح|توضیحات|جهت|به\s+دلیل)\s*[:\-]?\s*(.+?)(?=\s+(?:از\s+شرکت|برای\s+شرکت|محل\s+پرداخت|مرکز\s+هزینه|ثبت\s*کن|شبا|سررسید|چک\s+شماره|شماره\s+چک)|$)/
    );
    if (descMatch && descMatch[1]) {
        description = cleanSegment(descMatch[1], 240);
    }

    const paymentPlaceMatch = normalized.match(new RegExp(`(?:محل\\s+پرداخت|مرکز\\s+هزینه)\\s*[:\\-]?\\s*(.+?)${stopAhead}`));
    const paymentPlace = paymentPlaceMatch && paymentPlaceMatch[1] ? cleanSegment(paymentPlaceMatch[1], 80) : '';

    const payingCompany = extractPayingCompany(normalized, db, defaultCompany);

    return {
        rawText: String(rawText || '').trim(),
        amount: amountRial,
        sourceUnit,
        currencyAssumed,
        payee,
        method,
        bankName,
        recipientBank,
        chequeNumber,
        chequeDate,
        sheba,
        description,
        payingCompany,
        paymentPlace,
        date: nowParts?.isoDate || getTehranNowParts().isoDate
    };
}

/**
 * Decides whether a free-form voice transcript looks like a Payment Order creation request
 * (strict enough to never hijack general questions or report queries!).
 */
export function isLikelyPaymentVoiceText(text) {
    const norm = normalizePersianText(text);
    if (!norm || norm.length < 8) return false;
    // Never intercept queries / reports / security logs
    if (/(?:گزارش|آمار|چندتا|چند\s+تا|لیست|موجودی|بدهکار|مانده|تراز|بفرست|پلاک|ساعت\s+ورود|ساعت\s+خروج)/.test(norm)) {
        return false;
    }
    const hasExplicitCmd = /(?:دستور\s+پرداخت|ثبت\s+پرداخت|درخواست\s+پرداخت)/.test(norm);
    const hasPayeeCue = /(?:در\s+وجه|ذینفع|واریز\s+به|پرداخت\s+به|حواله\s+به)/.test(norm);
    const hasMoneyCue = /(?:تومان|تومن|ریال|میلیون|ملیون|میلیارد|ملیارد|مبلغ)/.test(norm);
    return (hasExplicitCmd && (hasMoneyCue || hasPayeeCue)) || (hasPayeeCue && hasMoneyCue);
}

/**
 * STRICTLY OFFLINE extraction pipeline:
 *   Audio -> local TinyASR (`offline-stt-service.js`, domain='payment') -> pure deterministic `parsePaymentOrderText`
 */
export async function extractPaymentOrderFromVoice({
    audioBuffer = null,
    mimeType = 'audio/ogg',
    textOverride = '',
    db = null,
    defaultCompany = '',
    nowDate = new Date(),
    offlineTranscribeFn = null
} = {}) {
    const nowParts = getTehranNowParts(nowDate);
    let transcript = String(textOverride || '').trim();
    let usedEngine = transcript ? 'offline-parser' : 'tinyasr';
    let sttError = '';
    let needsEngine = false;
    let needsModel = false;

    if (!transcript && audioBuffer && Buffer.isBuffer(audioBuffer) && audioBuffer.length > 0) {
        try {
            let sttRes;
            if (typeof offlineTranscribeFn === 'function') {
                sttRes = await offlineTranscribeFn(audioBuffer, mimeType, { domain: 'payment' });
            } else {
                const sttMod = await import('./offline-stt-service.js');
                const ext = sttMod.extFromMimeType ? sttMod.extFromMimeType(mimeType) : '.ogg';
                sttRes = await sttMod.transcribeAudioBuffer(audioBuffer, ext, { language: 'fa', domain: 'payment' });
            }
            const rawSttText = String(sttRes?.text ?? sttRes?.transcript ?? '').trim();
            if (sttRes?.success && rawSttText) {
                transcript = rawSttText;
                const eng = sttRes.engine || 'tinyasr';
                const mdl = sttRes.model ? `:${sttRes.model}` : '';
                usedEngine = `${eng}${mdl}`;
            } else {
                sttError = sttRes?.error || 'گفتار واضحی توسط موتور آفلاین TinyASR تشخیص داده نشد.';
                needsEngine = Boolean(sttRes?.needsEngine);
                needsModel = Boolean(sttRes?.needsModel);
                usedEngine = 'tinyasr-error';
            }
        } catch (err) {
            sttError = err?.message || 'خطا در اجرای موتور آفلاین TinyASR روی سرور.';
            usedEngine = 'tinyasr-error';
        }
    }

    const extracted = parsePaymentOrderText(transcript, { db, defaultCompany, nowParts });

    const missingFields = [];
    if (!extracted.amount || extracted.amount <= 0) missingFields.push('مبلغ');
    if (!extracted.payee) missingFields.push('نام ذینفع (در وجه)');
    if (!extracted.description) missingFields.push('بابت / شرح');
    if (extracted.method === 'چک' && !extracted.chequeNumber) missingFields.push('شماره چک');
    if (extracted.currencyAssumed && extracted.amount > 0) missingFields.push('واحد پول (ریال/تومان)');

    return {
        extracted,
        rawTranscript: transcript,
        usedEngine,
        sttError,
        needsEngine,
        needsModel,
        nowParts,
        missingFields
    };
}

// ---------------------------------------------------------------------------
// Exact `PaymentOrder` persistence (matches `bot-core.js:3588-3642` + `types.ts`)
// ---------------------------------------------------------------------------
export function saveVoicePaymentOrder(db, saveDbFn, extracted, {
    senderUser,
    companyOverride = '',
    nowDate = new Date()
} = {}) {
    if (!db.orders) db.orders = [];
    const nowParts = getTehranNowParts(nowDate);
    const settings = db.settings || {};
    const company = String(companyOverride || extracted.payingCompany || settings.defaultCompany || '').trim();

    let minStart = settings.currentTrackingNumber || 1000;
    let activeYear = null;
    if (settings.activeFiscalYearId) {
        activeYear = (settings.fiscalYears || []).find((y) => y.id === settings.activeFiscalYearId) || null;
        if (activeYear && company && activeYear.companySequences) {
            const target = company.trim().replace(/\s+/g, ' ');
            const foundKey = Object.keys(activeYear.companySequences).find(
                (k) => k.trim().replace(/\s+/g, ' ') === target
            );
            if (foundKey && activeYear.companySequences[foundKey]) {
                minStart = parseInt(String(activeYear.companySequences[foundKey].startTrackingNumber), 10) || minStart;
            }
        }
    }

    let yearOrders = db.orders || [];
    if (activeYear) {
        yearOrders = yearOrders.filter((o) => {
            if (!o) return false;
            if (o.fiscalYearId) return o.fiscalYearId === activeYear.id;
            if (activeYear.label) {
                const shamsiYM = utils.toShamsiYearMonth(o.date);
                if (shamsiYM && shamsiYM.startsWith(activeYear.label + '/')) return true;
            }
            if (activeYear.startDate && activeYear.endDate && o.date) {
                return o.date >= activeYear.startDate && o.date <= activeYear.endDate;
            }
            return false;
        });
    }

    let trackingNumber = utils.findNextGapNumber(yearOrders, company, 'trackingNumber', minStart);
    while (utils.checkForDuplicate(yearOrders, 'trackingNumber', trackingNumber, 'payingCompany', company)) {
        trackingNumber++;
    }

    const amount = Math.round(Number(extracted.amount) || 0);
    const detail = {
        id: crypto.randomUUID(),
        method: extracted.method || 'حواله بانکی',
        amount,
        ...(extracted.bankName ? { bankName: extracted.bankName } : {}),
        ...(extracted.recipientBank ? { recipientBank: extracted.recipientBank } : {}),
        ...(extracted.chequeNumber ? { chequeNumber: extracted.chequeNumber } : {}),
        ...(extracted.chequeDate ? { chequeDate: extracted.chequeDate } : {}),
        ...(extracted.sheba ? { sheba: extracted.sheba } : {}),
        ...(extracted.description ? { description: extracted.description } : {})
    };

    const order = {
        id: crypto.randomUUID(),
        trackingNumber,
        date: nowParts.isoDate,
        payee: extracted.payee || 'نامشخص',
        totalAmount: amount,
        description: extracted.description || 'ثبت صوتی دستور پرداخت',
        status: PAYMENT_STATUS_PENDING_FINANCE,
        requester: senderUser?.fullName || senderUser?.username || 'کاربر ربات',
        payingCompany: company,
        ...(extracted.paymentPlace ? { paymentPlace: extracted.paymentPlace } : {}),
        ...(activeYear ? { fiscalYearId: activeYear.id } : {}),
        createdAt: Date.now(),
        paymentDetails: [detail]
    };

    db.orders.unshift(order);
    saveDbFn(db);
    return { action: 'created', record: order, nowParts };
}

export function undoVoicePaymentOrder(db, saveDbFn, orderId) {
    if (!Array.isArray(db?.orders)) return { undone: false, reason: 'not_found' };
    const idx = db.orders.findIndex((o) => o && o.id === orderId);
    if (idx === -1) return { undone: false, reason: 'not_found' };
    const target = db.orders[idx];
    if (target.status !== PAYMENT_STATUS_PENDING_FINANCE) {
        return { undone: false, reason: 'already_processed', record: target };
    }
    const [removed] = db.orders.splice(idx, 1);
    saveDbFn(db);
    return { undone: true, record: removed };
}

export function adjustVoicePaymentOrderCurrency(db, saveDbFn, orderId, direction) {
    if (!Array.isArray(db?.orders)) return { updated: false, reason: 'not_found' };
    const target = db.orders.find((o) => o && o.id === orderId);
    if (!target) return { updated: false, reason: 'not_found' };
    if (target.status !== PAYMENT_STATUS_PENDING_FINANCE) {
        return { updated: false, reason: 'already_processed', record: target };
    }
    const cur = Math.round(Number(target.totalAmount) || 0);
    if (cur <= 0) return { updated: false, reason: 'invalid_amount' };

    const nextAmount = direction === 'mul10' ? Math.round(cur * 10) : Math.max(1, Math.round(cur / 10));
    target.totalAmount = nextAmount;
    target.updatedAt = Date.now();
    if (Array.isArray(target.paymentDetails) && target.paymentDetails.length > 0) {
        target.paymentDetails[0].amount = nextAmount;
    }
    saveDbFn(db);
    return { updated: true, record: target };
}

// ---------------------------------------------------------------------------
// Confirmation Card & Shared Handler for Bale + Telegram
// ---------------------------------------------------------------------------
export function formatPaymentOrderConfirmation(record, {
    rawTranscript = '',
    missingFields = [],
    usedEngine = '',
    shamsiDate = '',
    sourceUnit = '',
    currencyAssumed = false
} = {}) {
    const detail = Array.isArray(record.paymentDetails) && record.paymentDetails.length > 0
        ? record.paymentDetails[0]
        : {};
    const rialNum = Math.round(Number(record.totalAmount) || 0);
    const tomanNum = Math.round(rialNum / 10);
    const unitNote = sourceUnit === 'toman'
        ? ' (تبدیل‌شده از تومان)'
        : currencyAssumed
            ? ' (واحد گفته نشد — پیش‌فرض ریال)'
            : '';

    const lines = [
        '✅ *دستور پرداخت صوتی با موفقیت ثبت شد*',
        '━━━━━━━━━━━━━━',
        `🔢 *شماره پیگیری:* #${record.trackingNumber}  |  📅 *تاریخ:* ${shamsiDate || record.date}`,
        `🚦 *وضعیت:* ${record.status}`,
        `🏢 *شرکت:* ${record.payingCompany || '—'}`,
        `👤 *در وجه (ذینفع):* ${record.payee || '—'}`,
        `💰 *مبلغ (ریال):* ${rialNum.toLocaleString()} ریال${unitNote}`,
        `💵 *معادل تومان:* ${tomanNum.toLocaleString()} تومان`,
        `💳 *روش پرداخت:* ${detail.method || 'حواله بانکی'}`,
        detail.bankName ? `🏦 *بانک مبدأ:* ${detail.bankName}` : null,
        detail.recipientBank ? `🏦 *بانک مقصد:* ${detail.recipientBank}` : null,
        detail.chequeNumber ? `🧾 *شماره چک:* ${detail.chequeNumber}` : null,
        detail.chequeDate ? `📆 *سررسید چک:* ${detail.chequeDate}` : null,
        detail.sheba ? `🔢 *شبا:* ${detail.sheba}` : null,
        record.paymentPlace ? `📍 *محل پرداخت:* ${record.paymentPlace}` : null,
        `📝 *بابت / شرح:* ${record.description || '—'}`,
        `👤 *درخواست‌کننده:* ${record.requester || '—'}`,
        '━━━━━━━━━━━━━━'
    ].filter(Boolean);

    if (rawTranscript) {
        lines.push(`🎙️ *متن تبدیل‌شده (آفلاین):* «${rawTranscript}»`);
    }
    if (missingFields.length > 0) {
        lines.push(`⚠️ *نیاز به بررسی/تکمیل (در صورت لزوم):* ${missingFields.join('، ')}`);
    }
    const engLabel = String(usedEngine || '').startsWith('tinyasr')
        ? 'آفلاین (TinyASR + کد)'
        : usedEngine === 'offline-parser'
            ? 'آفلاین (پارسر کدی)'
            : `آفلاین (${usedEngine || 'TinyASR'})`;
    lines.push(`⚙️ _پردازش: ${engLabel}_`);

    return lines.join('\n');
}

export function buildPaymentConfirmationKeyboard(record, { currencyAssumed = false } = {}) {
    const rows = [
        [{ text: `📎 افزودن پیوست (فاکتور/رسید) #${record.trackingNumber}`, callback_data: `ACT_ATTACH_PAY_FOR_${record.id}` }]
    ];
    if (currencyAssumed) {
        rows.push([
            { text: '×۱۰ (مبلغ به تومان بود)', callback_data: `PAYVOICE_MUL10_${record.id}` },
            { text: '÷۱۰ (مبلغ زیاد است)', callback_data: `PAYVOICE_DIV10_${record.id}` }
        ]);
    }
    rows.push([
        { text: '🗑️ لغو / بازگردانی', callback_data: `PAYVOICE_UNDO_${record.id}` },
        { text: '🎙️ ثبت پرداخت جدید', callback_data: 'PAYVOICE_START' }
    ]);
    rows.push([
        { text: '📋 الگوی ویس', callback_data: 'PAYVOICE_GUIDE' },
        { text: '💰 منوی پرداخت', callback_data: 'MENU_PAYMENT' }
    ]);
    return { inline_keyboard: rows };
}

/**
 * Unified STRICTLY OFFLINE handler invoked by Bale, Telegram, and bot-core.
 * Never calls Gemini or any cloud AI.
 */
export async function handlePaymentVoiceSubmission({
    platform,
    chatId,
    user,
    session,
    audioBuffer = null,
    mimeType = 'audio/ogg',
    textOverride = '',
    sendFn,
    onOrderCreated = null,
    dbOverride = null,
    saveDbOverride = null,
    offlineTranscribeFn = null
}) {
    const db = dbOverride || getDb();
    const saveDbFn = saveDbOverride || saveDb;
    const inPaymentVoiceState = session?.state === 'PAYVOICE_WAIT_VOICE';

    // Fast path: if NOT explicitly in payment voice mode and text-only doesn't look like a payment order, skip
    if (!inPaymentVoiceState && !audioBuffer && !isLikelyPaymentVoiceText(textOverride)) {
        return { handled: false };
    }

    if (inPaymentVoiceState && !canUserCreatePaymentOrder(user, db)) {
        if (session) session.state = 'IDLE';
        await sendFn(chatId, '⛔ شما دسترسی ثبت دستور پرداخت را ندارید.');
        return { handled: true, saved: false };
    }

    if (!inPaymentVoiceState && !canUserCreatePaymentOrder(user, db)) {
        return { handled: false };
    }

    const defaultCompany = session?.data?.company || db?.settings?.defaultCompany || '';
    const { extracted, rawTranscript, usedEngine, sttError, needsEngine, needsModel, nowParts, missingFields } =
        await extractPaymentOrderFromVoice({
            audioBuffer,
            mimeType,
            textOverride,
            db,
            defaultCompany,
            offlineTranscribeFn
        });

    // When NOT explicitly in payment voice mode, only intercept genuinely payment-related speech
    if (!inPaymentVoiceState) {
        if (!isLikelyPaymentVoiceText(rawTranscript)) {
            return { handled: false, rawTranscript, usedEngine, sttError };
        }
    }

    if (!rawTranscript && (!extracted.amount || !extracted.payee)) {
        const safeReason = String(sttError || '').replace(/([_*`\[])/g, '\\$1');
        const isServerSetupIssue = Boolean(needsEngine || needsModel);
        const errorBody = isServerSetupIssue
            ? [
                '⚠️ *تبدیل خودکار پیام صوتی روی سرور موقتاً در دسترس نیست.*',
                safeReason ? `_(دلیل: ${safeReason})_` : '',
                '',
                'این خطا مربوط به میکروفون یا کیفیت ویس شما نیست. تا زمان راه‌اندازی موتور سرور، لطفاً متن دستور پرداخت را تایپ کنید:',
                '',
                '• «از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان پایا بابت خرید مواد اولیه»',
                '❌ برای انصراف بنویسید: «لغو»'
            ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n')
            : [
                '⚠️ *تبدیل گفتار با موتور آفلاین TinyASR انجام نشد.*',
                safeReason ? `_(دلیل: ${safeReason})_` : '',
                '',
                'لطفاً ویس را واضح‌تر و نزدیک به میکروفون بفرستید یا متن را طبق الگو تایپ کنید:',
                '• «از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان پایا بابت خرید مواد اولیه»',
                '❌ برای انصراف بنویسید: «لغو»'
            ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');

        await sendFn(chatId, errorBody, {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [
                    [{ text: '📋 الگوی راهنمای کامل', callback_data: 'PAYVOICE_GUIDE' }],
                    [{ text: '💰 منوی پرداخت', callback_data: 'MENU_PAYMENT' }]
                ]
            }
        });
        return { handled: true, saved: false, usedEngine, sttError, needsEngine, needsModel };
    }

    // Require BOTH positive amount AND payee before writing a financial PaymentOrder!
    if (!extracted.amount || extracted.amount <= 0 || !extracted.payee) {
        const missingReq = [];
        if (!extracted.amount || extracted.amount <= 0) missingReq.push('*مبلغ*');
        if (!extracted.payee) missingReq.push('*نام ذینفع (در وجه)*');
        await sendFn(
            chatId,
            `⚠️ برای ثبت دستور پرداخت مالی، ${missingReq.join(' و ')} تشخیص داده نشد؛ بنابراین سندی ثبت نشد.\n\n🎙️ متن TinyASR: «${rawTranscript || 'نامشخص'}»\n\nلطفاً دوباره طبق الگو بفرستید:\n«از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان پایا بابت خرید مواد اولیه»`,
            {
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: '📋 الگوی راهنمای کامل', callback_data: 'PAYVOICE_GUIDE' }],
                        [{ text: '🔙 انصراف', callback_data: 'MENU_PAYMENT' }]
                    ]
                }
            }
        );
        return { handled: true, saved: false, rawTranscript, usedEngine };
    }

    const savedRes = saveVoicePaymentOrder(db, saveDbFn, extracted, {
        senderUser: user,
        companyOverride: defaultCompany
    });

    if (session) {
        session.state = 'IDLE';
        session.data = session.data || {};
        session.data.lastPaymentVoiceUndoId = savedRes.record.id;
    }

    if (typeof onOrderCreated === 'function') {
        try {
            Promise.resolve(onOrderCreated(savedRes.record, db)).catch(() => {});
        } catch {}
    }

    const msg = formatPaymentOrderConfirmation(savedRes.record, {
        rawTranscript,
        missingFields,
        usedEngine,
        shamsiDate: savedRes.nowParts.shamsiDate,
        sourceUnit: extracted.sourceUnit,
        currencyAssumed: extracted.currencyAssumed
    });

    await sendFn(chatId, msg, {
        parse_mode: 'Markdown',
        reply_markup: buildPaymentConfirmationKeyboard(savedRes.record, {
            currencyAssumed: extracted.currencyAssumed
        })
    });

    return {
        handled: true,
        saved: true,
        action: savedRes.action,
        record: savedRes.record,
        rawTranscript,
        usedEngine
    };
}
