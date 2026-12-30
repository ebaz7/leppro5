/**
 * Security Entry/Exit Offline Voice-to-Document Service (انتظامات - سند ورود و خروج)
 *
 * STRICTLY 100% OFFLINE — NO GEMINI, NO CLOUD AI, NO EXTERNAL API CALLS.
 *
 * Pipeline:
 *   1. Voice audio buffer (OGG/OPUS/MP3/WAV/M4A/etc.) is transcribed locally on
 *      the server via **Telegram TinyASR** (`backend/offline-stt-service.js` ->
 *      `./models/stt/tinyasr/` WASM + INT4 `fa.tzf` + Silero VAD).
 *   2. The raw Persian transcript is parsed deterministically in pure JS code
 *      (`parseSecurityLogText`) into every exact field of `SecurityLog`
 *      (100% schema-compatible with `types.ts` & `components/SecurityModule.tsx`).
 *   3. The resulting `SecurityLog` record is immediately saved into `db.securityLogs`
 *      (or updates today's open Entry row in-place when logging an Exit for the
 *      same license plate).
 */
import crypto from 'crypto';
import * as utils from './utils.js';
import { getDb, saveDb } from './db-manager.js';

export const SECURITY_STATUS_PENDING_SUPERVISOR = 'در انتظار تایید سرپرست';

export const SECURITY_ALLOWED_ROLES = new Set([
    'admin',
    'ceo',
    'manager',
    'factory_manager',
    'security_head',
    'security_guard',
    'security_supervisor',
    'security'
]);

export const SECURITY_VOICE_GUIDE_TEXT = [
    '🛡️ *الگوی راهنمای ثبت صوتی آفلاین ورود و خروج (انتظامات)*',
    '⚙️ _پردازش ۱۰۰٪ آفلاین با موتور TinyASR + کدنویسی قطعی (بدون هوش مصنوعی)_',
    '',
    'کافیست یک ویس کوتاه مطابق الگوی زیر بفرستید تا درجا تبدیل به متن شود و دقیقاً داخل فرم *ورود و خروج* نرم‌افزار ثبت شود:',
    '',
    '📥 *الگوی ورود (کامل):*',
    '«ورود پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی شماره تماس ۰۹۱۲۳۴۵۶۷۸۹ ساعت ورود ۸ و نیم ۲۰۰ کیسه سیمان مبدا تهران مقصد کارخانه تحویل گیرنده انبار مجوز دهنده مهندس حسینی توضیحات بار سالم است»',
    '',
    '📥 *الگوی ورود (سریع):*',
    '«ورود پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی ساعت ۸ و نیم مبدا تهران ۲۰۰ کیسه سیمان»',
    '',
    '📤 *الگوی خروج:*',
    '«خروج پلاک ۱۲ ب ۳۴۵ ایران ۶۶ ساعت خروج ۱۴ و ۲۰ دقیقه ۵۰ کارتن نخ و ۲۰ عدد پالت تحویل به آقای کریمی»',
    '',
    '💡 *نکات مهم برای دقت بالا در TinyASR:*',
    '• کلمات کلیدی *«ورود/خروج»*، *«پلاک»*، *«ایران»*، *«راننده»*، *«ساعت»*، *«مبدا»*، *«مقصد»*، *«تحویل گیرنده»*، *«مجوز دهنده»* و *«توضیحات»* را واضح و با مکث کوتاه بیان کنید.',
    '• برای خروج خودرویی که امروز وارد شده، با گفتن همان پلاک، ساعت خروج روی همان ردیف ثبت می‌شود.',
    '• اگر ساعت نگویید، ساعت فعلی تهران خودکار ثبت می‌شود.',
    '• اگر کرایه راننده دارد در انتها بگویید: «*دارای پرداخت راننده*».'
].join('\n');

export const SECURITY_VOICE_SHORT_GUIDE = [
    '🎙️ *حالت ثبت صوتی آفلاین انتظامات (TinyASR) فعال است*',
    '',
    'لطفاً الان ویس خود را (یا متن آن را) طبق این الگوی ساده بفرستید:',
    '',
    '📥 *ورود:* «ورود پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی ساعت ورود ۸ و نیم ۲۰۰ کیسه سیمان مبدا تهران تحویل گیرنده انبار مجوز دهنده حسینی»',
    '📤 *خروج:* «خروج پلاک ۱۲ ب ۳۴۵ ایران ۶۶ ساعت خروج ۱۴ و ۲۰ ۵۰ کارتن نخ»',
    '',
    '❌ برای انصراف بنویسید: «لغو»'
].join('\n');

// ---------------------------------------------------------------------------
// Role / Authorization helper
// ---------------------------------------------------------------------------
export function canUserLogSecurityEntry(user) {
    if (!user) return false;
    const primaryRole = String(user.role || '').trim().toLowerCase();
    if (SECURITY_ALLOWED_ROLES.has(primaryRole)) return true;
    if (Array.isArray(user.roles)) {
        for (const r of user.roles) {
            if (SECURITY_ALLOWED_ROLES.has(String(r || '').trim().toLowerCase())) {
                return true;
            }
        }
    }
    if (user.canAccessSecurity === true) return true;
    return false;
}

// ---------------------------------------------------------------------------
// Persian text, digits, spoken numbers, time, plate & phone normalization
// ---------------------------------------------------------------------------
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toEnglishDigits(input) {
    if (input === null || input === undefined) return '';
    return String(input)
        .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function normalizePersianText(text) {
    if (!text) return '';
    return toEnglishDigits(String(text))
        .replace(/\u200c/g, ' ')
        .replace(/\u200f|\u200e|\u00a0/g, ' ')
        .replace(/ي/g, 'ی')
        .replace(/ك/g, 'ک')
        .replace(/ة/g, 'ه')
        .replace(/ۀ/g, 'ه')
        .replace(/ؤ/g, 'و')
        .replace(/[إأآ]/g, 'ا')
        // Normalize common TinyASR spoken keyword variations
        .replace(/شماره\s*پلاگ/g, 'شماره پلاک')
        .replace(/پلاگ/g, 'پلاک')
        .replace(/تحویل\s*گیرنده/g, 'تحویل گیرنده')
        .replace(/مجوز\s*دهنده/g, 'مجوز دهنده')
        .replace(/مبداء/g, 'مبدا')
        .replace(/(?<!ا)یران(?=\s*(?:\d|ده|یازده|دوازده|سیزده|چهارده|پانزده|شانزده|هفده|هجده|نوزده|بیست|سی|چهل|چل|پنجاه|شصت|شست|هفتاد|هشتاد|نود|یک|دو|سه|چهار|چار|پنج|شش|شیش|هفت|هشت|نه))/g, 'ایران')
        .replace(/\s+/g, ' ')
        .trim();
}

const NUMBER_WORDS = {
    'صفر': 0,
    'یک': 1, 'یه': 1, 'یکی': 1, 'دونه': 1,
    'دو': 2, 'دوتا': 2,
    'سه': 3, 'سه‌تا': 3, 'ستا': 3,
    'چهار': 4, 'چار': 4, 'چهارتا': 4, 'چارتا': 4,
    'پنج': 5, 'پنجتا': 5,
    'شش': 6, 'شیش': 6, 'ششتا': 6, 'شیشتا': 6,
    'هفت': 7, 'هفتتا': 7,
    'هشت': 8, 'هشتتا': 8,
    'نه': 9, 'نهتا': 9,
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
    'ملیون': 1_000_000
};

const PLATE_LETTER_ALIASES = [
    { aliases: ['الف', 'الفی', 'آلف'], char: 'الف' },
    { aliases: ['عین', 'ع', 'عینه'], char: 'ع' },
    { aliases: ['غین', 'غ'], char: 'غ' },
    { aliases: ['صاد', 'ص'], char: 'ص' },
    { aliases: ['ضاد', 'ض'], char: 'ض' },
    { aliases: ['جیم', 'ج'], char: 'ج' },
    { aliases: ['چیم', 'چه', 'چ'], char: 'چ' },
    { aliases: ['دال', 'د'], char: 'د' },
    { aliases: ['ذال', 'ذ'], char: 'ذ' },
    { aliases: ['سین', 'س'], char: 'س' },
    { aliases: ['شین', 'ش'], char: 'ش' },
    { aliases: ['طا', 'طاء', 'ط'], char: 'ط' },
    { aliases: ['ظا', 'ظاء', 'ظ'], char: 'ظ' },
    { aliases: ['قاف', 'ق'], char: 'ق' },
    { aliases: ['کاف', 'ک'], char: 'ک' },
    { aliases: ['گاف', 'گ'], char: 'گ' },
    { aliases: ['لام', 'ل'], char: 'ل' },
    { aliases: ['میم', 'م'], char: 'م' },
    { aliases: ['نون', 'ن'], char: 'ن' },
    { aliases: ['واو', 'و'], char: 'و' },
    { aliases: ['په', 'پ'], char: 'پ' },
    { aliases: ['ته', 'ت'], char: 'ت' },
    { aliases: ['ثه', 'ث'], char: 'ث' },
    { aliases: ['حا', 'ح'], char: 'ح' },
    { aliases: ['خا', 'خه', 'خ'], char: 'خ' },
    { aliases: ['ره', 'ر'], char: 'ر' },
    { aliases: ['زه', 'ز'], char: 'ز' },
    { aliases: ['ژه', 'ژ'], char: 'ژ' },
    { aliases: ['فه', 'ف'], char: 'ف' },
    { aliases: ['ها', 'هه', 'ه'], char: 'ه' },
    { aliases: ['یه', 'یا', 'ی'], char: 'ی' },
    { aliases: ['به', 'با', 'بی', 'ب'], char: 'ب' },
    { aliases: ['دی', 'd'], char: 'D' },
    { aliases: ['اس', 's'], char: 'S' }
];

const PLATE_ALIAS_MAP = {};
for (const entry of PLATE_LETTER_ALIASES) {
    for (const a of entry.aliases) {
        PLATE_ALIAS_MAP[a.toLowerCase()] = entry.char;
    }
}

const GOODS_UNITS = [
    'کیلوگرم', 'کیلو', 'مثقال', 'گرم', 'تن',
    'کیسه', 'کارتن', 'بسته', 'پالت', 'رول', 'طاقه', 'متر',
    'لیتر', 'بشکه', 'گالن', 'دبه', 'شاخه', 'کلاف', 'جفت',
    'بوبین', 'دوک', 'عدله', 'لنگه', 'پاکت', 'عدد', 'تا', 'قالب', 'ورق', 'قوطی'
];
const GOODS_UNIT_SET = new Set(GOODS_UNITS);

const STOP_KEYWORDS_PATTERN =
    'ساعت\\s+ورود|ساعت\\s+خروج|ساعت\\s+شروع|ساعت\\s+پایان|ساعت|ورود|خروج|مبدا|مقصد|از\\s+مبدا|به\\s+مقصد|راننده|نام\\s+راننده|پلاک|شماره\\s+پلاک|تلفن|شماره\\s+تماس|شماره\\s+تلفن|موبایل|همراه|مجوز\\s*دهنده|با\\s+مجوز|مجوز\\s+از|تحویل\\s*گیرنده|تحویل\\s+به|تحویل|کالا|محموله|بار|تعداد|توضیحات|شرح|بابت|دارای\\s+پرداخت|کرایه|واریزی|شیفت|ثبت\\s*کن';

function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function cleanTextSegment(seg, keepSentence = false) {
    let out = String(seg || '')
        .replace(/^[،,:;\-\s]+|[،,:;\-\s.]+$/g, '')
        .replace(/\s*(?:ثبت\s*کن|ثبت\s*بشه|ثبت\s*شود|ذخیره\s*کن|لطفا|لطفاً)\s*$/g, '');
    if (!keepSentence) {
        out = out.replace(/\s+(?:می\s*باشد|باشد|هست|است)\s*$/g, '');
    }
    return out.replace(/\s+/g, ' ').trim();
}

function stripHonorific(seg) {
    return cleanTextSegment(seg)
        .replace(/^(?:جناب\s+آقای|سرکار\s+خانم|آقای|خانم|اقای)\s+/g, '')
        .trim();
}

export function getTehranNowParts(dateInput = new Date()) {
    const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
    const isoDate = utils.getTehranDateString(dt);
    let timeHHMM = '00:00';
    try {
        const formatted = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Tehran',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(dt);
        const m = toEnglishDigits(formatted).match(/(\d{1,2}):(\d{1,2})/);
        if (m) {
            const h = parseInt(m[1], 10) % 24;
            const min = parseInt(m[2], 10);
            timeHHMM = `${pad2(h)}:${pad2(min)}`;
        }
    } catch {
        timeHHMM = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
    }
    let shamsiDate = isoDate;
    try {
        const s = new Intl.DateTimeFormat('fa-IR', {
            timeZone: 'Asia/Tehran',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(dt);
        shamsiDate = toEnglishDigits(s);
    } catch { /* fallback */ }
    return { isoDate, timeHHMM, shamsiDate };
}

function parseNumberWordSequence(tokens) {
    let total = 0;
    let current = 0;
    let consumed = 0;
    let sawNumber = false;
    let lastWasAnd = false;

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
                    /^\d+(?:\.\d+)?$/.test(nextTok))
            ) {
                lastWasAnd = true;
                consumed++;
                continue;
            }
            break;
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
            current += 0.5;
            lastWasAnd = false;
            consumed++;
            continue;
        }

        if (NUMBER_WORDS[rawTok] !== undefined) {
            const val = NUMBER_WORDS[rawTok];
            // Only implicitly combine strictly descending place values within a single 3-digit chunk
            // (so spoken phone numbers like "صد و بیست و سه چهل و پنج" stay separate: 123, 45)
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
            sawNumber = true;
            lastWasAnd = false;
            consumed++;
            continue;
        }

        break;
    }

    if (!sawNumber) return null;
    while (consumed > 0 && tokens[consumed - 1] === 'و') consumed--;
    const finalVal = total + current;
    return {
        value: Number.isInteger(finalVal) ? finalVal : Math.round(finalVal * 100) / 100,
        consumed
    };
}

function parseDigitStream(raw) {
    const tokens = normalizePersianText(raw)
        .replace(/[،,:;\-_/]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
    let out = '';
    let i = 0;
    while (i < tokens.length) {
        const t = tokens[i];
        if (/^\d+$/.test(t)) {
            out += t;
            i++;
            continue;
        }
        const seq = parseNumberWordSequence(tokens.slice(i, i + 8));
        if (seq && seq.consumed > 0) {
            out += String(Math.round(seq.value));
            i += seq.consumed;
            continue;
        }
        break;
    }
    return out;
}

export function normalizeTimeHHMM(phrase) {
    const clean = normalizePersianText(phrase).trim();
    if (!clean) return '';

    const colonMatch = clean.match(/^(\d{1,2})\s*[:.]\s*(\d{1,2})$/);
    if (colonMatch) {
        const h = parseInt(colonMatch[1], 10);
        const m = parseInt(colonMatch[2], 10);
        if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return `${pad2(h)}:${pad2(m)}`;
    }

    const tokens = clean
        .replace(/[،,;()]/g, ' ')
        .replace(/دقیقه|صبح|عصر|شب|ظهر|بامداد|بعد\s*از\s*ظهر|بعدازظهر/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
    if (tokens.length === 0) return '';

    const inlineColon = tokens[0].match(/^(\d{1,2})[:.](\d{1,2})$/);
    if (inlineColon) {
        const h = parseInt(inlineColon[1], 10);
        const m = parseInt(inlineColon[2], 10);
        if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return `${pad2(h)}:${pad2(m)}`;
    }

    const wIdx = tokens.indexOf('و');
    const hourTokens = wIdx > 0 ? tokens.slice(0, wIdx) : tokens.slice(0, 3);
    const hSeq = parseNumberWordSequence(hourTokens);
    if (!hSeq) return '';
    let hour = Math.floor(hSeq.value);
    let minute = 0;

    if (wIdx > 0) {
        const minTokens = tokens.slice(wIdx + 1);
        const minTok = minTokens[0];
        if (minTok === 'نیم') {
            minute = 30;
        } else if (minTok === 'ربع') {
            minute = 15;
        } else if (minTok === 'سه' && minTokens[1] === 'ربع') {
            minute = 45;
        } else if (minTokens.length > 0) {
            const mSeq = parseNumberWordSequence(minTokens.slice(0, 4));
            if (mSeq && mSeq.value >= 0 && mSeq.value <= 59) {
                minute = Math.floor(mSeq.value);
            }
        }
    } else {
        const next = tokens[hSeq.consumed];
        if (next === 'ربع') minute = 15;
        else if (next === 'نیم') minute = 30;
    }

    const isAfternoon = /(?:عصر|بعد\s*از\s*ظهر|بعدازظهر|شب)/.test(clean);
    if (isAfternoon && hour >= 1 && hour <= 11) {
        hour += 12;
    }

    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return `${pad2(hour)}:${pad2(minute)}`;
    }
    return '';
}

function extractTimeByLabels(normalized, labels) {
    for (const label of labels) {
        const re = new RegExp(
            `(?:${label})\\s*[:\\-]?\\s*([\\d.:]+(?:\\s+و\\s+(?:نیم|ربع|سه\\s+ربع|[\\u0600-\\u06FF\\d]+(?:\\s+و\\s+[\\u0600-\\u06FF\\d]+)?))?|[\\u0600-\\u06FF]+(?:\\s+و\\s+(?:نیم|ربع|سه\\s+ربع|[\\u0600-\\u06FF\\d]+(?:\\s+و\\s+[\\u0600-\\u06FF\\d]+)?))?)(?:\\s+(?:دقیقه|صبح|عصر|شب|ظهر|بعد\\s*از\\s*ظهر))?`
        );
        const m = normalized.match(re);
        if (m && m[1]) {
            const fullSlice = m[0].replace(new RegExp(`^(?:${label})\\s*[:\\-]?\\s*`), '');
            const t = normalizeTimeHHMM(fullSlice);
            if (t) return t;
        }
    }
    return '';
}

/**
 * Formats an Iranian plate into the exact canonical string expected by
 * `components/IranianPlate.tsx` (`formatPlateParts`):
 *   "12 ب 345 ایران 66"
 */
export function normalizeIranianPlate(rawPlate) {
    const normalized = normalizePersianText(rawPlate);
    if (!normalized) return '';

    // 1) Compact/spaced explicit numeric + letter + numeric (+ optional ایران + 2 digits)
    const compactRe = /(?<!\d)(\d{2})\s*[-/_]?\s*(الف|ب|پ|ت|ث|ج|چ|ح|خ|د|ذ|ر|ز|ژ|س|ش|ص|ض|ط|ظ|ع|غ|ف|ق|ک|گ|ل|م|ن|و|ه|ی|D|S)\s*[-/_]?\s*(\d{3})\s*(?:ایران|[-/_])?\s*(\d{2})?(?!\d)/i;
    const cm = normalized.match(compactRe);
    if (cm) {
        const letter = PLATE_ALIAS_MAP[cm[2].toLowerCase()] || cm[2];
        if (cm[4]) return `${cm[1]} ${letter} ${cm[3]} ایران ${cm[4]}`;
        return `${cm[1]} ${letter} ${cm[3]}`;
    }

    // 2) Reversed plate: "345 ق 15 ایران 57" or "345 ب 12 66"
    const revRe = /(?<!\d)(\d{3})\s*[-/_]?\s*(الف|ب|پ|ت|ث|ج|چ|ح|خ|د|ذ|ر|ز|ژ|س|ش|ص|ض|ط|ظ|ع|غ|ف|ق|ک|گ|ل|م|ن|و|ه|ی|D|S)\s*[-/_]?\s*(\d{2})\s*(?:ایران|[-/_])?\s*(\d{2})?(?!\d)/i;
    const rm = normalized.match(revRe);
    if (rm) {
        const letter = PLATE_ALIAS_MAP[rm[2].toLowerCase()] || rm[2];
        if (rm[4]) return `${rm[3]} ${letter} ${rm[1]} ایران ${rm[4]}`;
        return `${rm[3]} ${letter} ${rm[1]}`;
    }

    // 3) Spoken words (TinyASR output): "دوازده به سیصد و چهل و پنج ایران شصت و شش"
    const tokens = normalized
        .replace(/^(?:شماره\s+)?پلاک\s*[:\-]?\s*/, '')
        .replace(/[-/_]/g, ' ')
        .replace(/\s+/g, ' ')
        .split(' ')
        .filter(Boolean);

    for (let i = 1; i < tokens.length; i++) {
        const rawTok = tokens[i].toLowerCase();
        if (rawTok === 'و') {
            const prev = tokens[i - 1] || '';
            const next = tokens[i + 1] || '';
            const prevIsNum = /^\d+$/.test(prev) || NUMBER_WORDS[prev] !== undefined;
            const nextIsNum = /^\d+$/.test(next) || NUMBER_WORDS[next] !== undefined;
            if (prevIsNum && nextIsNum) continue;
        }
        const mappedChar = PLATE_ALIAS_MAP[rawTok];
        if (!mappedChar) continue;

        const joinSingleDigits = (arr) => {
            if (arr.length > 0 && arr.every((t) => /^\d$/.test(t))) {
                return arr.join('');
            }
            return '';
        };

        const beforeTokens = tokens.slice(0, i);
        const beforeJoined = joinSingleDigits(beforeTokens);
        const p1Seq = beforeJoined
            ? { value: parseInt(beforeJoined, 10), consumed: beforeTokens.length }
            : parseNumberWordSequence(beforeTokens);
        const p1Val = p1Seq ? Math.round(p1Seq.value) : NaN;
        if (isNaN(p1Val) || p1Val < 1 || p1Val > 99) continue;

        const afterTokens = tokens.slice(i + 1);
        const iranIdx = afterTokens.findIndex((t) => t === 'ایران' || t === 'ایرانـ');

        if (iranIdx > 0) {
            const midTokens = afterTokens.slice(0, iranIdx);
            const cityTokens = afterTokens.slice(iranIdx + 1);
            const midJoined = joinSingleDigits(midTokens);
            const cityJoined = joinSingleDigits(cityTokens);
            const p2Val = midJoined
                ? { value: parseInt(midJoined, 10) }
                : parseNumberWordSequence(midTokens);
            const cityVal = cityJoined
                ? { value: parseInt(cityJoined, 10) }
                : parseNumberWordSequence(cityTokens);
            if (p2Val && p2Val.value >= 1 && p2Val.value <= 999) {
                const p1Str = pad2(p1Val);
                const p2Str = String(Math.round(p2Val.value)).padStart(3, '0');
                if (cityVal && cityVal.value >= 1 && cityVal.value <= 99) {
                    return `${p1Str} ${mappedChar} ${p2Str} ایران ${pad2(cityVal.value)}`;
                }
                return `${p1Str} ${mappedChar} ${p2Str}`;
            }
        } else {
            const firstAfter = afterTokens[0] || '';
            if (/^\d{5}$/.test(firstAfter)) {
                return `${pad2(p1Val)} ${mappedChar} ${firstAfter.slice(0, 3)} ایران ${firstAfter.slice(3, 5)}`;
            }
            // Handle TinyASR spaced single digits after letter: e.g. "3 4 5 ایران 6 6"
            const digitBuf = afterTokens.slice(0, 5).every((t) => /^\d$/.test(t))
                ? afterTokens.slice(0, 5).join('')
                : '';
            if (/^\d{5}$/.test(digitBuf)) {
                return `${pad2(p1Val)} ${mappedChar} ${digitBuf.slice(0, 3)} ایران ${digitBuf.slice(3, 5)}`;
            }
            const p2Seq = parseNumberWordSequence(afterTokens.slice(0, 6));
            if (p2Seq && p2Seq.value >= 100 && p2Seq.value <= 999) {
                const restAfter = afterTokens.slice(p2Seq.consumed);
                const citySeq = parseNumberWordSequence(restAfter.slice(0, 4));
                const p1Str = pad2(p1Val);
                const p2Str = String(Math.round(p2Seq.value)).padStart(3, '0');
                if (citySeq && citySeq.value >= 10 && citySeq.value <= 99) {
                    return `${p1Str} ${mappedChar} ${p2Str} ایران ${pad2(citySeq.value)}`;
                }
                return `${p1Str} ${mappedChar} ${p2Str}`;
            }
        }
    }

    return '';
}

function extractPlateNumber(normalized) {
    const plateBlockMatch = normalized.match(
        /(?:شماره\s+)?پلاک\s*[:\-]?\s*([^\n،,;]+?)(?=\s+(?:راننده|نام|مبدا|مقصد|ساعت|ورود|خروج|مجوز|تحویل|کالا|تلفن|شماره\s+تماس|توضیحات|شرح|شیفت|ثبت)|$)/
    );
    if (plateBlockMatch && plateBlockMatch[1]) {
        const fromBlock = normalizeIranianPlate(plateBlockMatch[1]);
        if (fromBlock) return fromBlock;
    }
    const compactRe = /(?<!\d)(\d{2})\s*[-/_]?\s*(الف|ب|پ|ت|ث|ج|چ|ح|خ|د|ذ|ر|ز|ژ|س|ش|ص|ض|ط|ظ|ع|غ|ف|ق|ک|گ|ل|م|ن|و|ه|ی|D|S)\s*[-/_]?\s*(\d{3})\s*(?:ایران|[-/_])\s*(\d{2})(?!\d)/i;
    const cm = normalized.match(compactRe);
    if (cm) {
        const letter = PLATE_ALIAS_MAP[cm[2].toLowerCase()] || cm[2];
        return `${cm[1]} ${letter} ${cm[3]} ایران ${cm[4]}`;
    }
    return '';
}

function extractPhone(normalized) {
    const direct = normalized.match(/(?<!\d)(09\d[\d\s\-]{7,12}\d)(?!\d)/);
    if (direct) {
        const digits = direct[1].replace(/\D/g, '');
        if (/^09\d{9}$/.test(digits)) return digits;
    }
    const labelMatch = normalized.match(
        /(?:تلفن|شماره\s+تماس|شماره\s+تلفن|موبایل|همراه)\s*[:\-]?\s*([^\n،,;]+?)(?=\s+(?:پلاک|مبدا|مقصد|ساعت|ورود|خروج|مجوز|تحویل|کالا|توضیحات|شرح|شیفت)|$)/
    );
    if (labelMatch && labelMatch[1]) {
        const digits = parseDigitStream(labelMatch[1]);
        if (/^09\d{9}$/.test(digits)) return digits;
        if (digits.length >= 10 && digits.length <= 12) return digits;
    }
    return '';
}

function extractFieldByPatterns(normalized, patterns, maxLen = 100, keepSentence = false) {
    for (const re of patterns) {
        const m = normalized.match(re);
        if (m && m[1]) {
            const cleaned = cleanTextSegment(m[1], keepSentence);
            if (cleaned.length >= 2 && cleaned.length <= maxLen) return cleaned;
        }
    }
    return '';
}

function extractGoodsItems(normalized) {
    const items = [];
    const seen = new Set();

    const pushItem = (nameRaw, qty, unit) => {
        const cleanName = cleanTextSegment(
            String(nameRaw || '')
                .replace(/^(?:و|با|شامل|کالای|کالا|محموله|بار)\s+/g, '')
                .replace(/\s+(?:و|به|از|با|تحویل|مجوز|مقصد|مبدا|ساعت|پلاک|توضیحات|شرح|شیفت).*$/g, '')
        );
        if (!cleanName || cleanName.length < 2) return;
        if (cleanName === unit || NUMBER_WORDS[cleanName] !== undefined) return;
        const qtyStr = String(qty || '').trim();
        const key = `${cleanName}|${qtyStr}|${unit}`;
        if (seen.has(key)) return;
        seen.add(key);
        items.push({ name: cleanName, quantity: qtyStr, unit: unit || 'عدد' });
    };

    const cleaned = normalized
        .replace(/[،,;]/g, ' | ')
        .replace(/\s+/g, ' ')
        .trim();
    const tokens = cleaned.split(' ').filter(Boolean);

    for (let i = 0; i < tokens.length; i++) {
        const seq = parseNumberWordSequence(tokens.slice(i, i + 7));
        if (!seq || seq.consumed === 0 || seq.value <= 0) continue;

        const prev = i > 0 ? tokens[i - 1] : '';
        const prev2 = i > 1 ? `${tokens[i - 2]} ${prev}` : '';
        if (/^(?:ساعت|پلاک|ایران|شماره|تاخیر|تکرار|گزارش|تلفن|موبایل)$/.test(prev)) continue;
        if (/^(?:شماره پلاک|شماره گزارش|شماره تماس|تعداد تکرار|مدت تاخیر)$/.test(prev2)) continue;

        const unitTok = tokens[i + seq.consumed];
        if (!unitTok || !GOODS_UNIT_SET.has(unitTok)) continue;

        const nameTokens = [];
        for (let j = i + seq.consumed + 1; j < tokens.length && nameTokens.length < 5; j++) {
            const tk = tokens[j];
            if (tk === '|' || tk === 'و') break;
            if (/^(?:ساعت|ورود|خروج|پلاک|راننده|تحویل|مجوز|مبدا|مقصد|تلفن|موبایل|توضیحات|شرح|ثبت|برای|به|از|با|دارای|شیفت)$/.test(tk)) break;
            const maybeNext = parseNumberWordSequence(tokens.slice(j, j + 3));
            if (maybeNext) {
                const afterNext = tokens[j + maybeNext.consumed];
                if (afterNext && GOODS_UNIT_SET.has(afterNext)) break;
            }
            nameTokens.push(tk);
        }

        if (nameTokens.length > 0) {
            pushItem(nameTokens.join(' '), seq.value, unitTok === 'تا' ? 'عدد' : unitTok);
            i += seq.consumed + nameTokens.length;
            continue;
        }

        // Reverse form: "<goods name> <number> <unit>"
        const backTokens = [];
        for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
            const tk = tokens[j];
            if (tk === '|' || tk === 'و') break;
            if (/^(?:ساعت|ورود|خروج|پلاک|راننده|تحویل|مجوز|مبدا|مقصد|کالا|محموله|بار|شامل|دارای|با|به|از|شیفت)$/.test(tk)) break;
            if (GOODS_UNIT_SET.has(tk)) break;
            backTokens.unshift(tk);
        }
        if (backTokens.length > 0) {
            pushItem(backTokens.join(' '), seq.value, unitTok === 'تا' ? 'عدد' : unitTok);
        }
    }

    if (items.length === 0) {
        const simpleGoods = extractFieldByPatterns(normalized, [
            new RegExp(`(?:کالا|محموله|نام\\s+کالا)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:${STOP_KEYWORDS_PATTERN})|$)`)
        ]);
        if (simpleGoods) {
            const countMatch = extractFieldByPatterns(normalized, [
                /(?:تعداد|مقدار)\s*[:\-]?\s*([\d]+|[\u0600-\u06FF]+(?:\s+و\s+[\u0600-\u06FF]+)?)/
            ]);
            const qtySeq = countMatch ? parseNumberWordSequence(countMatch.split(/\s+/)) : null;
            items.push({
                name: simpleGoods,
                quantity: qtySeq ? String(qtySeq.value) : '',
                unit: 'عدد'
            });
        }
    }

    return items;
}

export function summarizeGoodsItems(goodsItems) {
    const clean = (Array.isArray(goodsItems) ? goodsItems : [])
        .map((it) => ({
            name: String(it?.name || '').trim(),
            quantity: toEnglishDigits(String(it?.quantity || '')).trim(),
            unit: String(it?.unit || 'عدد').trim()
        }))
        .filter((it) => it.name || it.quantity);

    const goodsName = clean.map((i) => i.name).filter(Boolean).join('، ');
    const quantity = clean
        .map((i) => `${i.quantity || ''} ${i.quantity ? i.unit || '' : ''}`.trim())
        .filter(Boolean)
        .join(' + ');

    return { goodsItems: clean, goodsName, quantity };
}

/**
 * Pure deterministic Persian code parser for Security Entry/Exit (`SecurityLog`).
 * 100% offline, zero AI, zero network calls.
 */
export function parseSecurityLogText(rawText, { modeHint = '', nowParts = null } = {}) {
    const normalized = normalizePersianText(rawText);
    const stopAhead = `(?=\\s+(?:${STOP_KEYWORDS_PATTERN})|$)`;

    if (!normalized) {
        return {
            rawText: '',
            movementType: modeHint === 'exit' ? 'exit' : 'unknown',
            origin: '',
            destination: '',
            entryTime: '',
            exitTime: '',
            driverName: '',
            driverPhone: '',
            plateNumber: '',
            goodsItems: [],
            goodsName: '',
            quantity: '',
            receiver: '',
            permitProvider: '',
            workDescription: '',
            shift: '',
            hasDriverPayment: false
        };
    }

    const plateNumber = extractPlateNumber(normalized);
    const driverPhone = extractPhone(normalized);
    let entryTime = extractTimeByLabels(normalized, ['ساعت\\s+ورود', 'ورود\\s+ساعت', 'ورود\\s+در\\s+ساعت', 'ورود']);
    let exitTime = extractTimeByLabels(normalized, ['ساعت\\s+خروج', 'خروج\\s+ساعت', 'خروج\\s+در\\s+ساعت', 'خروج']);

    const hasEntryWord = /(?:^|\s)(?:ورود|وارد\s*شد|داخل\s*شد|ورودی)(?=\s|$|[،,])/.test(normalized);
    const hasExitWord = /(?:^|\s)(?:خروج|خارج\s*شد|خروجی)(?=\s|$|[،,])/.test(normalized);

    let movementType = 'unknown';
    if (exitTime && entryTime) movementType = 'both';
    else if (exitTime || (hasExitWord && !hasEntryWord)) movementType = 'exit';
    else if (entryTime || hasEntryWord) movementType = 'entry';

    if (modeHint === 'exit') {
        movementType = 'exit';
        if (!exitTime && entryTime) {
            exitTime = entryTime;
            entryTime = '';
        }
    }

    // Handle generic "ساعت ۸ و نیم" when movement direction is clear
    if (!entryTime && !exitTime) {
        const genericTime = extractTimeByLabels(normalized, ['ساعت']);
        if (genericTime) {
            if (movementType === 'exit') exitTime = genericTime;
            else if (movementType === 'entry') entryTime = genericTime;
        }
    }

    // Smart default: if direction is known (or plate/driver present) and time wasn't spoken, fill Tehran HH:MM
    if (nowParts?.timeHHMM) {
        if (movementType === 'exit' && !exitTime) exitTime = nowParts.timeHHMM;
        else if (movementType === 'entry' && !entryTime) entryTime = nowParts.timeHHMM;
    }

    const origin = extractFieldByPatterns(normalized, [
        new RegExp(`(?:از\\s+)?مبدا(?:\\s+بارگیری)?\\s*[:\\-]?\\s*(.+?)${stopAhead}`),
        new RegExp(`(?:از\\s+سمت|بارگیری\\s+از)\\s+(.+?)${stopAhead}`)
    ]);
    const destination = extractFieldByPatterns(normalized, [
        new RegExp(`(?:به\\s+)?مقصد\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    const driverName = stripHonorific(extractFieldByPatterns(normalized, [
        new RegExp(`(?:نام\\s+)?راننده\\s*[:\\-]?\\s*(?:آقای\\s+|اقای\\s+)?(.+?)${stopAhead}`)
    ]));
    const permitProvider = stripHonorific(extractFieldByPatterns(normalized, [
        new RegExp(`(?:مجوز\\s*دهنده|با\\s+مجوز|مجوز\\s+از)\\s*[:\\-]?\\s*(?:آقای\\s+|خانم\\s+|اقای\\s+)?(.+?)${stopAhead}`)
    ]));
    const receiver = stripHonorific(extractFieldByPatterns(normalized, [
        new RegExp(`(?:تحویل\\s*گیرنده|تحویل\\s+به|تحویل)\\s*[:\\-]?\\s*(?:آقای\\s+|خانم\\s+|اقای\\s+)?(.+?)${stopAhead}`)
    ]));
    const workDescription = extractFieldByPatterns(normalized, [
        new RegExp(`(?:توضیحات|شرح|بابت)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:شیفت|ثبت\\s*کن|دارای\\s+پرداخت|پرداخت\\s+راننده|کرایه\\s+راننده)|$)`)
    ], 300, true);

    const shiftMatch = normalized.match(/شیفت\s*(صبح|عصر|شب)/);
    const shift = shiftMatch ? shiftMatch[1] : '';

    const hasDriverPayment = /(?:دارای\s+پرداخت|پرداخت\s+راننده|کرایه\s+راننده|واریزی\s+راننده|پرداخت\s+دارد)/.test(normalized);
    const { goodsItems, goodsName, quantity } = summarizeGoodsItems(extractGoodsItems(normalized));

    if (nowParts?.timeHHMM && movementType === 'unknown' && !entryTime && !exitTime && (plateNumber || driverName)) {
        movementType = 'entry';
        entryTime = nowParts.timeHHMM;
    }

    return {
        rawText: String(rawText || '').trim(),
        movementType,
        origin,
        destination,
        entryTime,
        exitTime,
        driverName,
        driverPhone,
        plateNumber,
        goodsItems,
        goodsName,
        quantity,
        receiver,
        permitProvider,
        workDescription,
        shift,
        hasDriverPayment
    };
}

/**
 * Decides whether a free-form voice transcript looks like a Security Entry/Exit log.
 */
export function isLikelySecurityLogText(text) {
    const norm = normalizePersianText(text);
    if (!norm || norm.length < 6) return false;
    const hasPlate = Boolean(extractPlateNumber(norm)) || /پلاک/.test(norm);
    const hasDirection = /(?:^|\s)(?:ورود|وارد\s*شد|خروج|خارج\s*شد|ساعت\s+ورود|ساعت\s+خروج)(?=\s|$|[،,])/.test(norm);
    const hasDriver = /راننده/.test(norm);
    const isQuery = /(?:گزارش|آمار|چندتا|چند\s+تا|لیست|موجودی|بدهکار|چک|فاکتور|تراز|بفرست|بده)/.test(norm);
    if (isQuery && !hasPlate) return false;
    return (hasPlate && (hasDirection || hasDriver)) || (hasDirection && hasDriver);
}

/**
 * STRICTLY OFFLINE extraction pipeline:
 *   Audio -> local TinyASR (`offline-stt-service.js`) -> pure deterministic `parseSecurityLogText`
 * Zero Gemini / zero cloud AI / zero external network calls.
 */
export async function extractSecurityLogFromVoice({
    audioBuffer = null,
    mimeType = 'audio/ogg',
    textOverride = '',
    modeHint = '',
    nowDate = new Date(),
    offlineTranscribeFn = null
} = {}) {
    const nowParts = getTehranNowParts(nowDate);
    let transcript = String(textOverride || '').trim();
    let usedEngine = transcript ? 'offline-parser' : 'tinyasr';
    let sttError = '';
    let needsEngine = false;
    let needsModel = false;

    // Transcribe audio strictly offline via Telegram TinyASR (`offline-stt-service.js`)
    if (!transcript && audioBuffer && Buffer.isBuffer(audioBuffer) && audioBuffer.length > 0) {
        try {
            let sttRes;
            if (typeof offlineTranscribeFn === 'function') {
                sttRes = await offlineTranscribeFn(audioBuffer, mimeType, { domain: 'security' });
            } else {
                const sttMod = await import('./offline-stt-service.js');
                const ext = sttMod.extFromMimeType ? sttMod.extFromMimeType(mimeType) : '.ogg';
                sttRes = await sttMod.transcribeAudioBuffer(audioBuffer, ext, { domain: 'security' });
            }

            // NOTE: `offline-stt-service.js` returns `{ success, text, engine, model, needsEngine, needsModel }`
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

    // Pure deterministic code parser (NO AI)
    const extracted = parseSecurityLogText(transcript, { modeHint, nowParts });

    const missingFields = [];
    if (!extracted.plateNumber) missingFields.push('شماره پلاک');
    if (!extracted.driverName && extracted.movementType !== 'exit') missingFields.push('نام راننده');
    if (!extracted.origin && extracted.movementType !== 'exit') missingFields.push('مبدا');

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
// Exact `SecurityLog` persistence (matches `SecurityModule.tsx:1212-1290`)
// ---------------------------------------------------------------------------
export function buildSecurityLogRecord(extracted, { senderUser, db, nowParts = getTehranNowParts() }) {
    const isoDate = nowParts.isoDate;
    const logs = Array.isArray(db?.securityLogs) ? db.securityLogs : [];
    const todayCount = logs.filter((l) => String(l?.date || '').startsWith(isoDate)).length;

    const goodsItems = Array.isArray(extracted.goodsItems) ? extracted.goodsItems : [];
    const summary = summarizeGoodsItems(goodsItems);
    const goodsName = extracted.goodsName || summary.goodsName || '';
    const quantity = extracted.quantity || summary.quantity || '';

    return {
        id: crypto.randomUUID(),
        rowNumber: todayCount + 1,
        date: isoDate,
        shift: extracted.shift || '',
        origin: extracted.origin || '',
        entryTime: extracted.entryTime || '',
        exitTime: extracted.exitTime || '',
        driverName: extracted.driverName || '',
        driverPhone: extracted.driverPhone || '',
        plateNumber: extracted.plateNumber || '',
        goodsName,
        quantity,
        goodsItems: summary.goodsItems,
        destination: extracted.destination || '',
        receiver: extracted.receiver || '',
        workDescription: extracted.workDescription || '',
        permitProvider: extracted.permitProvider || '',
        registrant: senderUser?.fullName || senderUser?.username || 'واحد انتظامات (بات)',
        status: SECURITY_STATUS_PENDING_SUPERVISOR,
        createdAt: Date.now(),
        attachment: '',
        ...(extracted.hasDriverPayment ? { hasDriverPayment: true } : {})
    };
}

function platesMatch(a, b) {
    if (!a || !b) return false;
    const norm = (s) => normalizePersianText(s).replace(/\s+/g, '').replace(/ایران/g, '').toLowerCase();
    return norm(a) === norm(b);
}

/**
 * Persists extracted entry/exit to `db.securityLogs`.
 * If registering an Exit and an open Entry exists today for the same plate
 * (or driver when no plate is given), updates that open row in-place!
 */
export function saveSecurityLogEntry(db, saveDbFn, extracted, {
    senderUser,
    targetLogId = '',
    nowDate = new Date()
} = {}) {
    if (!db.securityLogs) db.securityLogs = [];
    const nowParts = getTehranNowParts(nowDate);
    const isoDate = nowParts.isoDate;

    let existingOpenLog = null;
    if (targetLogId) {
        existingOpenLog = db.securityLogs.find((l) => l && l.id === targetLogId) || null;
    } else if (extracted.exitTime) {
        existingOpenLog = db.securityLogs.find((l) =>
            l &&
            String(l.date || '').startsWith(isoDate) &&
            (
                (extracted.plateNumber && platesMatch(l.plateNumber, extracted.plateNumber)) ||
                (!extracted.plateNumber && extracted.driverName && normalizePersianText(l.driverName) === normalizePersianText(extracted.driverName))
            ) &&
            Boolean(l.entryTime) &&
            !l.exitTime
        ) || null;
    }

    if (existingOpenLog) {
        const previousSnapshot = JSON.parse(JSON.stringify(existingOpenLog));
        let mergedGoods = Array.isArray(existingOpenLog.goodsItems) ? [...existingOpenLog.goodsItems] : [];
        if (Array.isArray(extracted.goodsItems) && extracted.goodsItems.length > 0) {
            mergedGoods = [...mergedGoods, ...extracted.goodsItems];
        }
        const goodsSummary = summarizeGoodsItems(mergedGoods);

        existingOpenLog.exitTime = extracted.exitTime || existingOpenLog.exitTime || nowParts.timeHHMM;
        existingOpenLog.origin = existingOpenLog.origin || extracted.origin || '';
        existingOpenLog.destination = extracted.destination || existingOpenLog.destination || '';
        existingOpenLog.driverName = existingOpenLog.driverName || extracted.driverName || '';
        existingOpenLog.driverPhone = extracted.driverPhone || existingOpenLog.driverPhone || '';
        existingOpenLog.plateNumber = existingOpenLog.plateNumber || extracted.plateNumber || '';
        existingOpenLog.receiver = extracted.receiver || existingOpenLog.receiver || '';
        existingOpenLog.permitProvider = extracted.permitProvider || existingOpenLog.permitProvider || '';
        existingOpenLog.shift = existingOpenLog.shift || extracted.shift || '';
        existingOpenLog.workDescription = extracted.workDescription
            ? (existingOpenLog.workDescription ? `${existingOpenLog.workDescription} | خروج: ${extracted.workDescription}` : extracted.workDescription)
            : (existingOpenLog.workDescription || '');
        if (goodsSummary.goodsItems.length > 0) {
            existingOpenLog.goodsItems = goodsSummary.goodsItems;
            existingOpenLog.goodsName = goodsSummary.goodsName;
            existingOpenLog.quantity = goodsSummary.quantity;
        }
        if (extracted.hasDriverPayment) existingOpenLog.hasDriverPayment = true;

        saveDbFn(db);
        return {
            action: 'updated_exit',
            record: existingOpenLog,
            previousSnapshot,
            nowParts
        };
    }

    const record = buildSecurityLogRecord(extracted, { senderUser, db, nowParts });
    db.securityLogs.push(record);
    saveDbFn(db);
    return {
        action: 'created',
        record,
        previousSnapshot: null,
        nowParts
    };
}

export function undoSecurityLogEntry(db, saveDbFn, logId, previousSnapshot = null) {
    if (!db.securityLogs) return { undone: false };
    const idx = db.securityLogs.findIndex((l) => l && l.id === logId);
    if (idx === -1) return { undone: false };
    if (previousSnapshot) {
        db.securityLogs[idx] = previousSnapshot;
        saveDbFn(db);
        return { undone: true, mode: 'restored_entry', record: db.securityLogs[idx] };
    }
    const [removed] = db.securityLogs.splice(idx, 1);
    saveDbFn(db);
    return { undone: true, mode: 'deleted', record: removed };
}

export function getTodayOpenEntries(db, nowDate = new Date()) {
    const { isoDate } = getTehranNowParts(nowDate);
    return (Array.isArray(db?.securityLogs) ? db.securityLogs : [])
        .filter((l) => l && String(l.date || '').startsWith(isoDate) && Boolean(l.entryTime) && !l.exitTime);
}

export function getTodayAllEntries(db, nowDate = new Date()) {
    const { isoDate } = getTehranNowParts(nowDate);
    return (Array.isArray(db?.securityLogs) ? db.securityLogs : [])
        .filter((l) => l && String(l.date || '').startsWith(isoDate));
}

// ---------------------------------------------------------------------------
// Confirmation Card & Shared Handler for Bale + Telegram
// ---------------------------------------------------------------------------
export function formatSecurityLogConfirmation(record, action, { rawTranscript = '', missingFields = [], usedEngine = '', shamsiDate = '' } = {}) {
    const title = action === 'updated_exit'
        ? '✅ *ساعت خروج روی سند ورود امروز ثبت شد*'
        : (record.exitTime && !record.entryTime
            ? '✅ *سند خروج در فرم انتظامات ثبت شد*'
            : '✅ *سند ورود در فرم انتظامات ثبت شد*');

    const goodsList = Array.isArray(record.goodsItems) && record.goodsItems.length > 0
        ? record.goodsItems.map((g) => `   • ${g.name || 'کالا'}${g.quantity ? ` — ${g.quantity} ${g.unit || ''}`.trimEnd() : ''}`).join('\n')
        : (record.goodsName ? `   • ${record.goodsName}${record.quantity ? ` (${record.quantity})` : ''}` : '—');

    const lines = [
        title,
        '━━━━━━━━━━━━━━',
        `🔢 *ردیف امروز:* ${record.rowNumber}  |  📅 *تاریخ:* ${shamsiDate || record.date}`,
        `🚦 *وضعیت:* ${record.status}`,
        `🚗 *پلاک خودرو:* ${record.plateNumber || '—'}`,
        `👤 *نام راننده:* ${record.driverName || '—'}`,
        `📞 *شماره تماس:* ${record.driverPhone || '—'}`,
        `🟢 *ساعت ورود:* ${record.entryTime || '—'}  |  🔴 *ساعت خروج:* ${record.exitTime || '—'}`,
        `📍 *مبدا بارگیری:* ${record.origin || '—'}`,
        `🎯 *مقصد:* ${record.destination || '—'}`,
        `📦 *لیست کالاها:*\n${goodsList}`,
        record.quantity ? `🧮 *جمع تعداد:* ${record.quantity}` : null,
        `🤝 *تحویل گیرنده:* ${record.receiver || '—'}`,
        `✍️ *مجوز دهنده:* ${record.permitProvider || '—'}`,
        record.shift ? `🕒 *شیفت:* ${record.shift}` : null,
        record.workDescription ? `📝 *توضیحات:* ${record.workDescription}` : null,
        record.hasDriverPayment ? `💳 *پرداخت راننده:* دارد (تیک خورده)` : null,
        `👮 *ثبت‌کننده:* ${record.registrant || '—'}`,
        '━━━━━━━━━━━━━━'
    ].filter(Boolean);

    if (rawTranscript) {
        lines.push(`🎙️ *متن تبدیل‌شده (آفلاین):* «${rawTranscript}»`);
    }
    if (missingFields.length > 0) {
        lines.push(`⚠️ *فیلدهای نگفته‌شده (در صورت نیاز در نرم‌افزار تکمیل شود):* ${missingFields.join('، ')}`);
    }
    const engLabel = usedEngine.startsWith('tinyasr')
        ? 'آفلاین (TinyASR + کد)'
        : usedEngine === 'offline-parser'
            ? 'آفلاین (پارسر کدی)'
            : usedEngine === 'ثبت یک‌لمسی'
                ? 'ثبت یک‌لمسی'
                : `آفلاین (${usedEngine || 'TinyASR'})`;
    lines.push(`⚙️ _پردازش: ${engLabel}_`);

    return lines.join('\n');
}

export function buildSecurityConfirmationKeyboard(record) {
    const rows = [];
    if (record.entryTime && !record.exitTime) {
        rows.push([
            { text: '🚪 ثبت خروج الان', callback_data: `SECLOG_EXIT_NOW_${record.id}` },
            { text: '🎙️ ثبت خروج با ویس', callback_data: `SECLOG_EXIT_${record.id}` }
        ]);
    }
    rows.push([
        { text: '🗑️ لغو / بازگردانی', callback_data: `SECLOG_UNDO_${record.id}` },
        { text: '🎙️ ثبت تردد جدید', callback_data: 'SECLOG_VOICE_START' }
    ]);
    rows.push([
        { text: '🚗 خودروهای داخل امروز', callback_data: 'SECLOG_INSIDE_LIST' },
        { text: '📋 الگوی ویس', callback_data: 'SECLOG_VOICE_GUIDE' }
    ]);
    return { inline_keyboard: rows };
}

/**
 * Unified STRICTLY OFFLINE handler invoked by Bale, Telegram, and bot-core.
 * Never calls Gemini or any cloud AI.
 */
export async function handleSecurityVoiceSubmission({
    platform,
    chatId,
    user,
    session,
    audioBuffer = null,
    mimeType = 'audio/ogg',
    textOverride = '',
    sendFn,
    dbOverride = null,
    saveDbOverride = null,
    offlineTranscribeFn = null
}) {
    const inSecurityState =
        session?.state === 'SECLOG_WAIT_VOICE' ||
        session?.state === 'SECLOG_WAIT_EXIT_VOICE';
    const targetLogId = session?.state === 'SECLOG_WAIT_EXIT_VOICE' ? (session?.data?.targetLogId || '') : '';
    const modeHint = session?.state === 'SECLOG_WAIT_EXIT_VOICE' ? 'exit' : '';

    // Fast path: if NOT explicitly in security mode and text-only doesn't look like security log, skip
    if (!inSecurityState && !audioBuffer && !isLikelySecurityLogText(textOverride)) {
        return { handled: false };
    }

    if (inSecurityState && !canUserLogSecurityEntry(user)) {
        if (session) session.state = 'IDLE';
        await sendFn(chatId, '⛔ شما دسترسی ثبت سند ورود و خروج انتظامات را ندارید.');
        return { handled: true, saved: false };
    }

    if (!inSecurityState && !canUserLogSecurityEntry(user)) {
        return { handled: false };
    }

    const { extracted, rawTranscript, usedEngine, sttError, needsEngine, needsModel, nowParts, missingFields } = await extractSecurityLogFromVoice({
        audioBuffer,
        mimeType,
        textOverride,
        modeHint,
        offlineTranscribeFn
    });

    // When NOT in security mode, only intercept genuinely security-related audio
    if (!inSecurityState) {
        const looksSecurity =
            isLikelySecurityLogText(rawTranscript) ||
            (Boolean(extracted.plateNumber) && (Boolean(extracted.entryTime) || Boolean(extracted.exitTime) || Boolean(extracted.driverName)));
        if (!looksSecurity) {
            return { handled: false, rawTranscript, usedEngine, sttError };
        }
    }

    // If TinyASR failed or couldn't hear speech, report clearly without writing junk rows
    if (!rawTranscript && !extracted.plateNumber && !extracted.driverName) {
        const safeReason = String(sttError || '').replace(/([_*`\[])/g, '\\$1');
        const isServerSetupIssue = Boolean(needsEngine || needsModel);
        const textGuideLines = [
            '📥 *ورود:* «ورود پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی ساعت ورود ۸ و نیم ۲۰۰ کیسه سیمان مبدا تهران تحویل گیرنده انبار مجوز دهنده حسینی»',
            '📤 *خروج:* «خروج پلاک ۱۲ ب ۳۴۵ ایران ۶۶ ساعت خروج ۱۴ و ۲۰ ۵۰ کارتن نخ»',
            '',
            '❌ برای انصراف بنویسید: «لغو»'
        ].join('\n');

        const errorBody = isServerSetupIssue
            ? [
                '⚠️ *تبدیل خودکار پیام صوتی روی سرور موقتاً در دسترس نیست.*',
                safeReason ? `_(دلیل: ${safeReason})_` : '',
                '',
                'این خطا مربوط به میکروفون یا کیفیت ویس شما نیست. تا زمان نصب/راه‌اندازی ابزار سرور توسط مدیر، لطفاً متن ورود یا خروج را تایپ کنید:',
                '',
                textGuideLines
            ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n')
            : [
                '⚠️ *تبدیل گفتار با موتور آفلاین TinyASR انجام نشد.*',
                safeReason ? `_(دلیل: ${safeReason})_` : '',
                '',
                'لطفاً ویس را واضح‌تر و نزدیک به میکروفون بفرستید یا متن را طبق الگو تایپ کنید:',
                '',
                textGuideLines
            ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');

        await sendFn(
            chatId,
            errorBody,
            {
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: '📋 الگوی راهنمای کامل', callback_data: 'SECLOG_VOICE_GUIDE' }],
                        [{ text: '🔙 منوی اصلی', callback_data: 'MENU_MAIN' }]
                    ]
                }
            }
        );
        return { handled: true, saved: false, usedEngine, sttError, needsEngine, needsModel };
    }

    // Require at least plate OR driverName (unless updating a specific existing open log)
    if (!targetLogId && !extracted.plateNumber && !extracted.driverName) {
        await sendFn(
            chatId,
            `⚠️ در متن استخراج‌شده *پلاک خودرو* یا *نام راننده* تشخیص داده نشد، بنابراین سندی ثبت نشد.\n\n🎙️ متن TinyASR: «${rawTranscript || 'نامشخص'}»\n\nلطفاً دوباره طبق الگو بفرستید:\n«ورود پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی ساعت ورود ۸ و نیم ۲۰۰ کیسه سیمان مبدا تهران»`,
            {
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: '📋 الگوی راهنمای کامل', callback_data: 'SECLOG_VOICE_GUIDE' }],
                        [{ text: '🔙 انصراف', callback_data: 'MENU_MAIN' }]
                    ]
                }
            }
        );
        return { handled: true, saved: false, rawTranscript, usedEngine };
    }

    // Save exact SecurityLog record immediately to production DB
    const db = dbOverride || getDb();
    const saveDbFn = saveDbOverride || saveDb;
    const savedRes = saveSecurityLogEntry(db, saveDbFn, extracted, {
        senderUser: user,
        targetLogId
    });

    if (session) {
        session.state = 'IDLE';
        session.data = session.data || {};
        session.data.lastSecurityUndo = {
            logId: savedRes.record.id,
            previousSnapshot: savedRes.previousSnapshot
        };
        delete session.data.targetLogId;
    }

    const msg = formatSecurityLogConfirmation(savedRes.record, savedRes.action, {
        rawTranscript,
        missingFields,
        usedEngine,
        shamsiDate: nowParts.shamsiDate
    });

    await sendFn(chatId, msg, {
        parse_mode: 'Markdown',
        reply_markup: buildSecurityConfirmationKeyboard(savedRes.record)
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
