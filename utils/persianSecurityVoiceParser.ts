import { normalizePersianText } from './persianPaymentVoiceParser';

export type SecurityVoiceMode = 'logs' | 'delays' | 'overtimes' | 'incidents';

export interface ParsedSecurityGoodsItem {
  name: string;
  quantity: string;
  unit: string;
}

export interface ParsedSecurityCommand {
  rawText: string;
  normalizedText: string;
  mode: SecurityVoiceMode;

  // Logs (ورود و خروج خودرو و کالا)
  origin?: string;
  destination?: string;
  entryTime?: string;
  exitTime?: string;
  driverName?: string;
  driverPhone?: string;
  plateNumber?: string;
  permitProvider?: string;
  goodsItems?: ParsedSecurityGoodsItem[];
  receiver?: string;
  workDescription?: string;
  hasDriverPayment?: boolean;

  // Delays (تاخیر پرسنل)
  personnelName?: string;
  unit?: string;
  arrivalTime?: string;
  delayAmount?: string;
  repeatCount?: string;
  instruction?: string;
  managementInstruction?: string;

  // Overtimes (اضافه کار)
  startTime?: string;
  endTime?: string;
  reason?: string;
  registrant?: string;

  // Incidents (وقایع)
  subject?: string;
  reportNumber?: string;
  description?: string;
  witnesses?: string;
  shift?: 'صبح' | 'عصر' | 'شب';

  confidence: number; // 0..100
  detectedFieldsCount: number;
  warnings: string[];
}

const NUMBER_WORDS: Record<string, number> = {
  'صفر': 0,
  'یک': 1, 'یه': 1, 'یکی': 1, 'دونه': 1,
  'دو': 2, 'دوتا': 2,
  'سه': 3, 'سه‌تا': 3, 'ستا': 3,
  'چهار': 4, 'چار': 4, 'چهارتا': 4, 'چارتا': 4,
  'پنج': 5, 'پنجتا': 5, 'پنج‌تا': 5,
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

const SCALE_WORDS: Record<string, number> = {
  'هزار': 1_000,
  'میلیون': 1_000_000,
  'ملیون': 1_000_000
};

const PLATE_LETTER_ALIASES: Array<{ aliases: string[]; char: string }> = [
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
  { aliases: ['به', 'با', 'ب'], char: 'ب' },
  { aliases: ['دی', 'd'], char: 'D' },
  { aliases: ['اس', 's'], char: 'S' }
];

const PLATE_ALIAS_MAP: Record<string, string> = {};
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
  'ساعت\\s+ورود|ساعت\\s+خروج|ساعت\\s+شروع|ساعت\\s+پایان|ساعت|ورود|خروج|مبدا|مبدأ|از\\s+مبدا|مقصد|به\\s+مقصد|راننده|نام\\s+راننده|پلاک|شماره\\s+پلاک|تلفن|شماره\\s+تماس|شماره\\s+تلفن|موبایل|مجوز\\s+دهنده|مجوزدهنده|با\\s+مجوز|تحویل\\s+گیرنده|تحویل\\s+به|کالا|محموله|تعداد|توضیحات|شرح|بابت|دارای\\s+پرداخت|کرایه|واحد|بخش|تاخیر|تکرار|اقدام|دستور\\s+مدیریت|علت|از\\s+ساعت|تا\\s+ساعت|موضوع|شماره\\s+گزارش|شهود|شاهد|شیفت|ثبت\\s*کن';

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function cleanTextSegment(seg: string): string {
  return seg
    .replace(/^[،,:;\-\s]+|[،,:;\-\s.]+$/g, '')
    .replace(/\s*(?:ثبت\s*کن|ثبت\s*بشه|ثبت\s*شود|ذخیره\s*کن|لطفا|لطفاً)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNumberWordSequence(tokens: string[]): { value: number; consumed: number } | null {
  let total = 0;
  let current = 0;
  let consumed = 0;
  let sawNumber = false;
  let lastWasAnd = false;

  for (let i = 0; i < tokens.length; i++) {
    const rawTok = tokens[i].replace(/[،,:;()]/g, '').trim();
    if (!rawTok) break;

    if (rawTok === 'و') {
      if (!sawNumber) break;
      const nextTok = tokens[i + 1]?.replace(/[،,:;()]/g, '').trim() || '';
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
      if (sawNumber && !lastWasAnd) {
        // Two consecutive bare numbers (e.g. "12" followed by "345") should not be summed
        break;
      }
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
      // Prevent merging unrelated adjacent numbers without "و" unless descending (e.g. "بیست پنج" or "سیصد چهل")
      if (sawNumber && !lastWasAnd) {
        const canImplicitCombine =
          (current >= 100 && val < 100) ||
          (current >= 20 && current % 10 === 0 && val >= 1 && val <= 9) ||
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
  // Trim trailing dangling "و" if somehow counted
  while (consumed > 0 && tokens[consumed - 1] === 'و') consumed--;
  const finalVal = total + current;
  return { value: Number.isInteger(finalVal) ? finalVal : Math.round(finalVal * 100) / 100, consumed };
}

/**
 * Converts spoken Persian numbers inside a short phrase into ASCII digits.
 * Useful for phone numbers, report numbers, and license plates.
 */
function parseDigitStream(raw: string): string {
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

function parseTimeFromPhrase(phrase: string): string | undefined {
  const clean = normalizePersianText(phrase).trim();
  if (!clean) return undefined;

  // 1) Explicit HH:MM
  const colonMatch = clean.match(/^(\d{1,2})\s*[:.]\s*(\d{1,2})$/);
  if (colonMatch) {
    const h = parseInt(colonMatch[1], 10);
    const m = parseInt(colonMatch[2], 10);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${pad2(h)}:${pad2(m)}`;
    }
  }

  // 2) Spoken/mixed: e.g. "هشت و نیم", "14 و 20 دقیقه", "هفت و ربع", "هشت", "نه و چهل و پنج"
  const tokens = clean.replace(/[،,;()]/g, ' ').replace(/دقیقه|صبح|عصر|شب|ظهر|بامداد/g, ' ').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return undefined;

  // Direct HH:MM inside first token
  const inlineColon = tokens[0].match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (inlineColon) {
    const h = parseInt(inlineColon[1], 10);
    const m = parseInt(inlineColon[2], 10);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return `${pad2(h)}:${pad2(m)}`;
  }

  // Parse hour token(s) BEFORE the "و" separator so "14 و 20" is 14:20 (not 14+20=34)
  const wIdx = tokens.indexOf('و');
  const hourTokens = wIdx > 0 ? tokens.slice(0, wIdx) : tokens.slice(0, 3);
  const hSeq = parseNumberWordSequence(hourTokens);
  if (!hSeq) return undefined;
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
    if (next === 'ربع') {
      minute = 15;
    } else if (next === 'نیم') {
      minute = 30;
    }
  }

  // Handle "عصر / شب" for 1..11 (e.g. "ساعت دو عصر" -> 14:00)
  const isAfternoon = /(?:عصر|بعد\s*از\s*ظهر|بعدازظهر|شب)/.test(clean);
  if (isAfternoon && hour >= 1 && hour <= 11) {
    hour += 12;
  }

  if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
    return `${pad2(hour)}:${pad2(minute)}`;
  }
  return undefined;
}

function extractTimeByLabels(normalized: string, labels: string[]): string | undefined {
  for (const label of labels) {
    const re = new RegExp(`(?:${label})\\s*[:\\-]?\\s*([\\d۰-۹.:]+(?:\\s+و\\s+(?:نیم|ربع|سه\\s+ربع|[\\u0600-\\u06FF\\d]+(?:\\s+و\\s+[\\u0600-\\u06FF\\d]+)?))?|[\\u0600-\\u06FF]+(?:\\s+و\\s+(?:نیم|ربع|سه\\s+ربع|[\\u0600-\\u06FF\\d]+(?:\\s+و\\s+[\\u0600-\\u06FF\\d]+)?))?)(?:\\s+(?:دقیقه|صبح|عصر|شب|ظهر|بعد\\s*از\\s*ظهر))?`);
    const m = normalized.match(re);
    if (m && m[1]) {
      const fullSlice = m[0].replace(new RegExp(`^(?:${label})\\s*[:\\-]?\\s*`), '');
      const t = parseTimeFromPhrase(fullSlice);
      if (t) return t;
    }
  }
  return undefined;
}

function extractPlateNumber(normalized: string): string | undefined {
  // 1) Compact numeric plate like "15ب83157" or "15-ب-831-57" or "15 ب 831 ایران 57"
  const compactRe = /(?<!\d)(\d{2})\s*[-/]?\s*(الف|ب|پ|ت|ث|ج|چ|ح|خ|د|ذ|ر|ز|ژ|س|ش|ص|ض|ط|ظ|ع|غ|ف|ق|ک|گ|ل|م|ن|و|ه|ی|D|S)\s*[-/]?\s*(\d{3})\s*(?:ایران|[-/])?\s*(\d{2})(?!\d)/i;
  const cm = normalized.match(compactRe);
  if (cm) {
    const letter = PLATE_ALIAS_MAP[cm[2].toLowerCase()] || cm[2];
    return `${cm[1]} ${letter} ${cm[3]} ایران ${cm[4]}`;
  }

  // 2) Spoken/mixed plate after keyword "پلاک" (or "شماره پلاک")
  const plateBlockMatch = normalized.match(/(?:شماره\s+)?پلاک\s*[:\-]?\s*([^\n،,;]+?)(?=\s+(?:راننده|نام|مبدا|مبدأ|مقصد|ساعت|ورود|خروج|مجوز|تحویل|کالا|تلفن|شماره\s+تماس|توضیحات|شرح|ثبت)|$)/);
  const candidate = plateBlockMatch ? plateBlockMatch[1].trim() : '';
  if (!candidate) return undefined;

  const tokens = candidate
    .replace(/[-/_]/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean);

  // Locate the Persian plate letter token inside candidate
  for (let i = 1; i < tokens.length; i++) {
    const rawTok = tokens[i].toLowerCase();
    // Skip "و" when part of a spoken number like "سیصد و چهل"
    if (rawTok === 'و') {
      const prev = tokens[i - 1] || '';
      const next = tokens[i + 1] || '';
      const prevIsNum = /^\d+$/.test(prev) || NUMBER_WORDS[prev] !== undefined;
      const nextIsNum = /^\d+$/.test(next) || NUMBER_WORDS[next] !== undefined;
      if (prevIsNum && nextIsNum) continue;
    }
    const mappedChar = PLATE_ALIAS_MAP[rawTok];
    if (!mappedChar) continue;

    // First 2 digits before letter
    const beforeTokens = tokens.slice(0, i);
    const p1Seq = parseNumberWordSequence(beforeTokens);
    const p1Val = p1Seq ? Math.round(p1Seq.value) : NaN;
    if (isNaN(p1Val) || p1Val < 1 || p1Val > 99) continue;

    // After letter: 3 digits + optional "ایران" + 2 digits city code
    const afterTokens = tokens.slice(i + 1);
    const iranIdx = afterTokens.findIndex(t => t === 'ایران' || t === 'ایرانـ');

    if (iranIdx > 0) {
      const midTokens = afterTokens.slice(0, iranIdx);
      const cityTokens = afterTokens.slice(iranIdx + 1);
      const p2Val = parseNumberWordSequence(midTokens);
      const cityVal = parseNumberWordSequence(cityTokens);
      if (p2Val && p2Val.value >= 1 && p2Val.value <= 999) {
        const p1Str = pad2(p1Val);
        const p2Str = String(Math.round(p2Val.value)).padStart(3, '0');
        if (cityVal && cityVal.value >= 1 && cityVal.value <= 99) {
          return `${p1Str} ${mappedChar} ${p2Str} ایران ${pad2(cityVal.value)}`;
        }
        return `${p1Str} ${mappedChar} ${p2Str}`;
      }
    } else {
      // No "ایران" spoken: try reading 3-digit block, then 2-digit city code
      const firstAfter = afterTokens[0] || '';
      if (/^\d{5}$/.test(firstAfter)) {
        return `${pad2(p1Val)} ${mappedChar} ${firstAfter.slice(0, 3)} ایران ${firstAfter.slice(3, 5)}`;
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

  return undefined;
}

function extractPhone(normalized: string): string | undefined {
  // 1) Direct mobile number with optional spaces/dashes
  const direct = normalized.match(/(?<!\d)(09\d[\d\s\-]{7,12}\d)(?!\d)/);
  if (direct) {
    const digits = direct[1].replace(/\D/g, '');
    if (/^09\d{9}$/.test(digits)) return digits;
  }

  // 2) Spoken phone number after keyword
  const labelMatch = normalized.match(/(?:تلفن|شماره\s+تماس|شماره\s+تلفن|موبایل|همراه)\s*[:\-]?\s*([^\n،,;]+?)(?=\s+(?:پلاک|مبدا|مبدأ|مقصد|ساعت|مجوز|تحویل|کالا|توضیحات|شرح)|$)/);
  if (labelMatch && labelMatch[1]) {
    const digits = parseDigitStream(labelMatch[1]);
    if (/^09\d{9}$/.test(digits)) return digits;
    if (digits.length >= 10 && digits.length <= 12) return digits;
  }
  return undefined;
}

function extractFieldByPatterns(normalized: string, patterns: RegExp[], maxLen = 80): string | undefined {
  for (const re of patterns) {
    const m = normalized.match(re);
    if (m && m[1]) {
      const cleaned = cleanTextSegment(m[1]);
      if (cleaned.length >= 2 && cleaned.length <= maxLen) {
        return cleaned;
      }
    }
  }
  return undefined;
}

function extractGoodsItems(normalized: string): ParsedSecurityGoodsItem[] {
  const items: ParsedSecurityGoodsItem[] = [];
  const seen = new Set<string>();

  const pushItem = (nameRaw: string, qty: number | string, unit: string) => {
    const cleanName = cleanTextSegment(
      nameRaw
        .replace(/^(?:و|با|شامل|کالای|کالا|محموله|بار)\s+/g, '')
        .replace(/\s+(?:و|به|از|با|تحویل|مجوز|مقصد|مبدا|مبدأ|ساعت|پلاک|توضیحات|شرح).*$/g, '')
    );
    if (!cleanName || cleanName.length < 2) return;
    if (cleanName === unit || NUMBER_WORDS[cleanName] !== undefined) return;
    const qtyStr = String(qty).trim();
    const key = `${cleanName}|${qtyStr}|${unit}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ name: cleanName, quantity: qtyStr, unit });
  };

  // Token scan for "<number/words> <unit> <goods name>"
  const cleaned = normalized
    .replace(/[،,;]/g, ' | ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = cleaned.split(' ').filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const seq = parseNumberWordSequence(tokens.slice(i, i + 7));
    if (!seq || seq.consumed === 0 || seq.value <= 0) continue;

    // Skip if preceded by time/plate/delay/repeat keywords (NOT 'دقیقه', since goods can follow "ساعت خروج ۱۴ و ۲۰ دقیقه ۵۰ کارتن نخ")
    const prev = i > 0 ? tokens[i - 1] : '';
    const prev2 = i > 1 ? `${tokens[i - 2]} ${prev}` : '';
    if (/^(?:ساعت|پلاک|ایران|شماره|تاخیر|تکرار|گزارش|تلفن|موبایل)$/.test(prev)) continue;
    if (/^(?:شماره پلاک|شماره گزارش|شماره تماس|تعداد تکرار|مدت تاخیر)$/.test(prev2)) continue;

    const unitTok = tokens[i + seq.consumed];
    if (!unitTok || !GOODS_UNIT_SET.has(unitTok)) continue;

    // Grab goods name tokens after unit up to a stop keyword / separator / next number+unit
    const nameTokens: string[] = [];
    for (let j = i + seq.consumed + 1; j < tokens.length && nameTokens.length < 5; j++) {
      const tk = tokens[j];
      if (tk === '|' || tk === 'و') break;
      if (/^(?:ساعت|ورود|خروج|پلاک|راننده|تحویل|مجوز|مبدا|مبدأ|مقصد|تلفن|موبایل|توضیحات|شرح|ثبت|برای|به|از|با|دارای)$/.test(tk)) break;
      if (parseNumberWordSequence(tokens.slice(j, j + 3))) {
        const maybeNext = parseNumberWordSequence(tokens.slice(j, j + 3));
        const afterNext = maybeNext ? tokens[j + maybeNext.consumed] : '';
        if (afterNext && GOODS_UNIT_SET.has(afterNext)) break;
      }
      nameTokens.push(tk);
    }

    if (nameTokens.length > 0) {
      pushItem(nameTokens.join(' '), seq.value, unitTok === 'تا' ? 'عدد' : unitTok);
      i += seq.consumed + nameTokens.length;
      continue;
    }

    // Reverse form: "<goods name> <number> <unit>" (e.g. "سیمان ۲۰۰ کیسه")
    const backTokens: string[] = [];
    for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
      const tk = tokens[j];
      if (tk === '|' || tk === 'و') break;
      if (/^(?:ساعت|ورود|خروج|پلاک|راننده|تحویل|مجوز|مبدا|مبدأ|مقصد|کالا|محموله|بار|شامل|دارای|با|به|از)$/.test(tk)) break;
      if (GOODS_UNIT_SET.has(tk)) break;
      backTokens.unshift(tk);
    }
    if (backTokens.length > 0) {
      pushItem(backTokens.join(' '), seq.value, unitTok === 'تا' ? 'عدد' : unitTok);
    }
  }

  // Fallback if user explicitly said "کالا <name>" with no unit/qty
  if (items.length === 0) {
    const simpleGoods = extractFieldByPatterns(normalized, [
      new RegExp(`(?:کالا|محموله|نام\\s+کالا)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:${STOP_KEYWORDS_PATTERN})|$)`)
    ]);
    if (simpleGoods) {
      const countMatch = extractFieldByPatterns(normalized, [/(?:تعداد|مقدار)\s*[:\-]?\s*([\d۰-۹]+|[\u0600-\u06FF]+(?:\s+و\s+[\u0600-\u06FF]+)?)/]);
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

function extractNumericDuration(normalized: string, labels: RegExp[]): string | undefined {
  for (const re of labels) {
    const m = normalized.match(re);
    if (m && m[1]) {
      const seq = parseNumberWordSequence(m[1].trim().split(/\s+/));
      if (seq && seq.value >= 0) return String(Math.round(seq.value));
    }
  }
  return undefined;
}

export function parsePersianSecurityCommand(
  rawText: string,
  mode: SecurityVoiceMode
): ParsedSecurityCommand {
  const normalizedText = normalizePersianText(rawText);
  const warnings: string[] = [];

  if (!normalizedText) {
    return {
      rawText,
      normalizedText: '',
      mode,
      confidence: 0,
      detectedFieldsCount: 0,
      warnings: ['متن یا صوتی برای تحلیل وارد نشده است.']
    };
  }

  const stopAhead = `(?=\\s+(?:${STOP_KEYWORDS_PATTERN})|$)`;
  const result: ParsedSecurityCommand = {
    rawText,
    normalizedText,
    mode,
    confidence: 0,
    detectedFieldsCount: 0,
    warnings
  };

  if (mode === 'logs') {
    result.plateNumber = extractPlateNumber(normalizedText);
    result.driverPhone = extractPhone(normalizedText);
    result.entryTime = extractTimeByLabels(normalizedText, ['ساعت\\s+ورود', 'ورود\\s+ساعت', 'ورود']);
    result.exitTime = extractTimeByLabels(normalizedText, ['ساعت\\s+خروج', 'خروج\\s+ساعت', 'خروج']);

    result.origin = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:از\\s+)?مبد[اأآ](?:\\s+بارگیری)?\\s*[:\\-]?\\s*(.+?)${stopAhead}`),
      new RegExp(`(?:از\\s+سمت|بارگیری\\s+از)\\s+(.+?)${stopAhead}`)
    ]);
    result.destination = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:به\\s+)?مقصد\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    result.driverName = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:نام\\s+)?راننده\\s*[:\\-]?\\s*(?:آقای\\s+)?(.+?)${stopAhead}`)
    ]);
    result.permitProvider = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:مجوز\\s*دهنده|با\\s+مجوز|مجوز\\s+از)\\s*[:\\-]?\\s*(?:آقای\\s+|خانم\\s+)?(.+?)${stopAhead}`)
    ]);
    result.receiver = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:تحویل\\s*گیرنده|تحویل\\s+به|تحویل)\\s*[:\\-]?\\s*(?:آقای\\s+|خانم\\s+)?(.+?)${stopAhead}`)
    ]);
    result.workDescription = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:توضیحات|شرح|بابت)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:ثبت\\s*کن|دارای\\s+پرداخت)|$)`)
    ], 240);

    const goods = extractGoodsItems(normalizedText);
    if (goods.length > 0) result.goodsItems = goods;

    if (/(?:دارای\s+پرداخت|پرداخت\s+راننده|کرایه\s+راننده|واریزی\s+راننده|پرداخت\s+دارد)/.test(normalizedText)) {
      result.hasDriverPayment = true;
    }

    const fields = [
      result.plateNumber, result.driverName, result.driverPhone,
      result.entryTime, result.exitTime, result.origin, result.destination,
      result.permitProvider, result.receiver, result.workDescription,
      result.goodsItems?.length ? 'goods' : undefined,
      result.hasDriverPayment ? 'pay' : undefined
    ].filter(Boolean).length;
    result.detectedFieldsCount = fields;
    result.confidence = Math.min(100, fields * 20);

    if (fields === 0) {
      warnings.push('فیلدی از گزارش ورود و خروج تشخیص داده نشد. مثال: «پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی ساعت ورود ۸ و نیم ۲۰۰ کیسه سیمان».');
    } else if (!result.plateNumber && !result.driverName) {
      warnings.push('پلاک یا نام راننده تشخیص داده نشد؛ در صورت نیاز دستی یا با اصلاح صوتی اضافه کنید.');
    }
  } else if (mode === 'delays') {
    result.personnelName = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:نام\\s+و\\s+نام\\s+خانوادگی|نام\\s+پرسنل|پرسنل|آقای|خانم|نام)\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    result.unit = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:واحد|بخش|قسمت)\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    result.arrivalTime = extractTimeByLabels(normalizedText, ['ساعت\\s+ورود', 'ورود\\s+ساعت', 'ساعت\\s+حضور', 'ساعت']);
    result.delayAmount = extractNumericDuration(normalizedText, [
      /(?:مدت\s+)?تاخیر\s*[:\-]?\s*([\d۰-۹]+|[\u0600-\u06FF]+(?:\s+و\s+[\u0600-\u06FF]+)?)\s*دقیقه/,
      /([\d۰-۹]+|[\u0600-\u06FF]+(?:\s+و\s+[\u0600-\u06FF]+)?)\s*دقیقه\s+تاخیر/,
      /(?:مدت\s+)?تاخیر\s*[:\-]?\s*([\d۰-۹]+|[\u0600-\u06FF]+(?:\s+و\s+[\u0600-\u06FF]+)?)/
    ]);
    result.repeatCount = extractNumericDuration(normalizedText, [
      /(?:تعداد\s+)?تکرار\s*[:\-]?\s*([\d۰-۹]+|[\u0600-\u06FF]+)/,
      /بار\s+([\d۰-۹]+|[\u0600-\u06FF]+)/,
      /([\d۰-۹]+|[\u0600-\u06FF]+)\s*(?:بار|مرتبه|دفعه)/
    ]);
    result.instruction = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:اقدام(?:\\s+انجام\\s+شده)?|توضیحات|شرح)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:دستور\\s+مدیریت|ثبت\\s*کن)|$)`)
    ], 240);
    result.managementInstruction = extractFieldByPatterns(normalizedText, [
      new RegExp(`دستور\\s+مدیریت\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:ثبت\\s*کن)|$)`)
    ], 240);

    const fields = [
      result.personnelName, result.unit, result.arrivalTime,
      result.delayAmount, result.repeatCount, result.instruction,
      result.managementInstruction
    ].filter(Boolean).length;
    result.detectedFieldsCount = fields;
    result.confidence = Math.min(100, fields * 22);

    if (fields === 0) {
      warnings.push('فیلدی از فرم تاخیر تشخیص داده نشد. مثال: «آقای علی علوی واحد تولید ساعت ورود ۸ و ۲۰ بیست دقیقه تاخیر تکرار ۲ بار».');
    }
  } else if (mode === 'overtimes') {
    result.personnelName = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:نام\\s+و\\s+نام\\s+خانوادگی|نام\\s+پرسنل|پرسنل|آقای|خانم|نام)\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    result.unit = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:واحد|بخش|قسمت)\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    // Support "از ساعت ۱۷ تا ۲۰"
    const rangeMatch = normalizedText.match(/از\s+ساعت\s+(.+?)\s+تا\s+(?:ساعت\s+)?(.+?)(?=\s+(?:علت|بابت|واحد|بخش|دستور|ثبت)|$)/);
    if (rangeMatch) {
      result.startTime = parseTimeFromPhrase(rangeMatch[1]);
      result.endTime = parseTimeFromPhrase(rangeMatch[2]);
    }
    if (!result.startTime) {
      result.startTime = extractTimeByLabels(normalizedText, ['ساعت\\s+شروع(?:\\s+اضافه\\s*کار)?', 'شروع\\s+ساعت', 'شروع']);
    }
    if (!result.endTime) {
      result.endTime = extractTimeByLabels(normalizedText, ['ساعت\\s+پایان(?:\\s+اضافه\\s*کار)?', 'پایان\\s+ساعت', 'پایان', 'تا\\s+ساعت']);
    }
    result.reason = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:علت(?:\\s+اضافه\\s*کار)?|بابت|به\\s+دلیل|توضیحات|شرح)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:دستور\\s+مدیریت|ثبت\\s*کن)|$)`)
    ], 240);
    result.managementInstruction = extractFieldByPatterns(normalizedText, [
      new RegExp(`دستور\\s+مدیریت\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:ثبت\\s*کن)|$)`)
    ], 240);

    const fields = [
      result.personnelName, result.unit, result.startTime,
      result.endTime, result.reason, result.managementInstruction
    ].filter(Boolean).length;
    result.detectedFieldsCount = fields;
    result.confidence = Math.min(100, fields * 24);

    if (fields === 0) {
      warnings.push('فیلدی از فرم اضافه‌کار تشخیص داده نشد. مثال: «آقای علی رضایی واحد تولید از ساعت ۱۷ تا ۲۰ علت تکمیل سفارش فوری».');
    }
  } else if (mode === 'incidents') {
    const shiftMatch = normalizedText.match(/شیفت\s*(صبح|عصر|شب)/);
    if (shiftMatch) {
      result.shift = shiftMatch[1] as 'صبح' | 'عصر' | 'شب';
    }
    const reportNumRaw = normalizedText.match(/شماره\s+گزارش\s*[:\-]?\s*([\d۰-۹]+|[\u0600-\u06FF]+)/);
    if (reportNumRaw && reportNumRaw[1]) {
      const digits = parseDigitStream(reportNumRaw[1]);
      if (digits) result.reportNumber = digits;
    }
    result.subject = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:موضوع(?:\\s+گزارش)?|عنوان)\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    result.witnesses = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:شهود|شاهد|شاهدان)\\s*[:\\-]?\\s*(.+?)${stopAhead}`)
    ]);
    result.description = extractFieldByPatterns(normalizedText, [
      new RegExp(`(?:شرح(?:\\s+دقیق(?:\\s+موضوع)?)?|توضیحات|متن\\s+گزارش)\\s*[:\\-]?\\s*(.+?)(?=\\s+(?:شهود|شاهد|شیفت|ثبت\\s*کن)|$)`)
    ], 1000);

    // Fallback: in incident reporting, guards often just dictate the incident text naturally
    if (!result.description && !result.subject && normalizedText.length >= 4) {
      result.description = cleanTextSegment(normalizedText);
    }

    const fields = [
      result.subject, result.reportNumber, result.description,
      result.witnesses, result.shift
    ].filter(Boolean).length;
    result.detectedFieldsCount = fields;
    result.confidence = Math.min(100, fields * 28);
  }

  return result;
}
