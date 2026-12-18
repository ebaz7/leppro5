import { PaymentMethod } from '../types';

export interface ParsedPaymentCommand {
  rawText: string;
  normalizedText: string;
  payingCompany?: string;
  sourceBank?: string;
  sourceBankHint?: string;
  payee?: string;
  amountRials?: number;
  amountRawInput?: number;
  tomanDetected: boolean;
  method?: PaymentMethod;
  description?: string;
  chequeNumber?: string;
  sheba?: string; // 24 digits without IR prefix
  wantsSubmit: boolean;
  confidence: number; // 0..100
  warnings: string[];
}

const PERSIAN_DIGITS: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
};

const WORD_UNITS: Record<string, number> = {
  'صفر': 0, 'یک': 1, 'یه': 1, 'دو': 2, 'سه': 3, 'چهار': 4, 'چار': 4,
  'پنج': 5, 'شش': 6, 'شیش': 6, 'هفت': 7, 'هشت': 8, 'نه': 9,
  'ده': 10, 'یازده': 11, 'دوازده': 12, 'سیزده': 13, 'چهارده': 14,
  'پانزده': 15, 'پونزده': 15, 'شانزده': 16, 'شونزده': 16, 'هفده': 17,
  'هجده': 18, 'هیجده': 18, 'نوزده': 19,
  'بیست': 20, 'سی': 30, 'چهل': 40, 'پنجاه': 50, 'شصت': 60,
  'هفتاد': 70, 'هشتاد': 80, 'نود': 90,
  'صد': 100, 'یکصد': 100, 'دویست': 200, 'سیصد': 300, 'چهارصد': 400,
  'پانصد': 500, 'پونصد': 500, 'ششصد': 600, 'شیشصد': 600, 'هفتصد': 700,
  'هشتصد': 800, 'نهصد': 900
};

const WORD_SCALES: Record<string, number> = {
  'هزار': 1_000,
  'میلیون': 1_000_000,
  'ملیون': 1_000_000,
  'تومن': 0,
  'تومان': 0,
  'میلیارد': 1_000_000_000,
  'ملیارد': 1_000_000_000
};

const KNOWN_BANKS = [
  'ملت', 'ملی', 'صادرات', 'تجارت', 'سپه', 'سامان', 'پاسارگاد', 'پارسیان',
  'رفاه', 'مسکن', 'کشاورزی', 'شهر', 'سینا', 'آینده', 'رسالت', 'مهر ایران',
  'مهر', 'دی', 'اقتصاد نوین', 'کارآفرین', 'سرمایه', 'گردشگری', 'خاورمیانه',
  'ایران زمین', 'پست بانک', 'توسعه تعاون', 'صنعت و معدن', 'توسعه صادرات',
  'حکمت', 'انصار', 'قوامین', 'بلو', 'بلوبانک', 'نوین'
];

export function normalizePersianText(input: string): string {
  if (!input) return '';
  return input
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/[\u200c\u200f\u200e\u00a0]+/g, ' ')
    .replace(/[۰-۹٠-٩]/g, ch => PERSIAN_DIGITS[ch] ?? ch)
    .replace(/٫/g, '.')
    .replace(/٬/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeForMatch(input: string): string {
  return normalizePersianText(input)
    .replace(/بانک/g, '')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseSpokenNumberTokens(tokens: string[]): number | null {
  let total = 0;
  let current = 0;
  let consumedAny = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!t || t === 'و') continue;

    if (t === 'نیم') {
      current = current > 0 ? current + 0.5 : 0.5;
      consumedAny = true;
      continue;
    }

    const numericToken = t.replace(/,/g, '');
    if (/^\d+(\.\d+)?$/.test(numericToken)) {
      current += parseFloat(numericToken);
      consumedAny = true;
      continue;
    }

    if (WORD_UNITS[t] !== undefined) {
      current += WORD_UNITS[t];
      consumedAny = true;
      continue;
    }

    if (t === 'هزار' || t === 'میلیون' || t === 'ملیون' || t === 'میلیارد' || t === 'ملیارد') {
      const scale = WORD_SCALES[t];
      const multiplier = current > 0 ? current : 1;
      total += multiplier * scale;
      current = 0;
      consumedAny = true;
      continue;
    }

    break;
  }

  if (!consumedAny) return null;
  const result = Math.round(total + current);
  return result > 0 ? result : null;
}

function extractAmount(normalized: string): {
  amountRials?: number;
  amountRawInput?: number;
  tomanDetected: boolean;
} {
  const numericWithUnitRe = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(میلیارد|ملیارد|میلیون|ملیون|هزار)?\s*(و\s*نیم\s*(?:میلیارد|ملیارد|میلیون|ملیون|هزار)?)?\s*(تومان|تومن|ریال)?/g;
  let bestCandidate: { raw: number; rials: number; toman: boolean; score: number } | null = null;

  let m: RegExpExecArray | null;
  while ((m = numericWithUnitRe.exec(normalized)) !== null) {
    const numStr = m[1].replace(/,/g, '');
    const baseNum = parseFloat(numStr);
    if (!Number.isFinite(baseNum) || baseNum <= 0) continue;

    const before = normalized.slice(Math.max(0, m.index - 20), m.index);
    if (/(?:شماره\s*چک|چک\s*شماره|شبا|ir)\s*$/i.test(before)) continue;
    if (numStr.length >= 16 && !m[2] && !m[4]) continue;
    if (numStr.length === 4 && /^14\d{2}$/.test(numStr) && !m[2] && !m[4]) continue;

    const scaleWord = m[2] || '';
    const unitWord = m[4] || '';
    let value = baseNum;
    if (scaleWord === 'هزار') value *= 1_000;
    else if (scaleWord === 'میلیون' || scaleWord === 'ملیون') value *= 1_000_000;
    else if (scaleWord === 'میلیارد' || scaleWord === 'ملیارد') value *= 1_000_000_000;

    if (m[3] && m[3].includes('نیم')) {
      if (m[3].includes('میلیارد') || m[3].includes('ملیارد')) value += 0.5 * 1_000_000_000;
      else if (m[3].includes('میلیون') || m[3].includes('ملیون')) value += 0.5 * 1_000_000;
      else if (m[3].includes('هزار')) value += 0.5 * 1_000;
      else if (scaleWord === 'میلیارد' || scaleWord === 'ملیارد') value += 0.5 * 1_000_000_000;
      else if (scaleWord === 'میلیون' || scaleWord === 'ملیون') value += 0.5 * 1_000_000;
      else if (scaleWord === 'هزار') value += 0.5 * 1_000;
    }

    const toman = unitWord === 'تومان' || unitWord === 'تومن';
    const explicitUnit = Boolean(unitWord);
    const hasScale = Boolean(scaleWord);
    const score = (explicitUnit ? 50 : 0) + (hasScale ? 30 : 0) + (value >= 10_000 ? 15 : 0);

    if (!explicitUnit && !hasScale && value < 10_000) continue;

    const roundedRaw = Math.round(value);
    const rials = toman ? roundedRaw * 10 : roundedRaw;
    if (!bestCandidate || score > bestCandidate.score || (score === bestCandidate.score && rials > bestCandidate.rials)) {
      bestCandidate = { raw: roundedRaw, rials, toman, score };
    }
  }

  // Preserve comma-formatted numbers (250,000,000 -> 250000000) and decimals (1.5 -> 1.5)
  const tokens = normalized
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/(\d)\.(\d)/g, '$1__DEC__$2')
    .replace(/[،,.;:!?()]/g, ' ')
    .replace(/__DEC__/g, '.')
    .split(/\s+/)
    .filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const isStartWord = WORD_UNITS[t] !== undefined || t === 'هزار' || t === 'میلیون' || t === 'ملیون' || t === 'میلیارد' || t === 'ملیارد' || /^\d+(?:\.\d+)?$/.test(t);
    if (!isStartWord) continue;

    const prev = i > 0 ? tokens[i - 1] : '';
    const prev2 = i > 1 ? `${tokens[i - 2]} ${prev}` : '';
    if (prev === 'شبا' || prev2 === 'شماره چک' || prev2 === 'چک شماره') continue;

    const slice = tokens.slice(i, i + 16);
    let endIdx = 0;
    let sawScale = false;
    while (endIdx < slice.length) {
      const tok = slice[endIdx];
      if (tok === 'و') {
        const nxt = slice[endIdx + 1];
        if (nxt && (WORD_UNITS[nxt] !== undefined || WORD_SCALES[nxt] > 0 || nxt === 'نیم' || /^\d+(?:\.\d+)?$/.test(nxt))) {
          endIdx++;
          continue;
        }
        break;
      }
      if (WORD_UNITS[tok] !== undefined || tok === 'نیم' || /^\d+(?:\.\d+)?$/.test(tok)) {
        endIdx++;
        continue;
      }
      if (WORD_SCALES[tok] > 0) {
        sawScale = true;
        endIdx++;
        continue;
      }
      break;
    }

    if (endIdx === 0) continue;
    const nextToken = tokens[i + endIdx] || '';
    const toman = nextToken === 'تومان' || nextToken === 'تومن';
    const rial = nextToken === 'ریال';
    if (!toman && !rial && !sawScale) continue;

    const parsedVal = parseSpokenNumberTokens(slice.slice(0, endIdx));
    if (!parsedVal || parsedVal <= 0) continue;

    const score = (toman || rial ? 60 : 0) + (sawScale ? 35 : 0) + endIdx * 2;
    const rials = toman ? parsedVal * 10 : parsedVal;
    if (!bestCandidate || score > bestCandidate.score || (score === bestCandidate.score && rials > bestCandidate.rials)) {
      bestCandidate = { raw: parsedVal, rials, toman, score };
    }
  }

  if (!bestCandidate) {
    return { tomanDetected: false };
  }
  return {
    amountRials: bestCandidate.rials,
    amountRawInput: bestCandidate.raw,
    tomanDetected: bestCandidate.toman
  };
}

function extractSourceBank(normalized: string, availableBanks: string[]): { sourceBank?: string; sourceBankHint?: string } {
  const fromBankMatch = normalized.match(/از\s+(?:حساب\s+)?(?:بانک\s+)?([\u0600-\u06FFa-zA-Z]+(?:\s+[\u0600-\u06FFa-zA-Z]+)?)/);
  const candidatePhrase = fromBankMatch ? fromBankMatch[1].trim() : '';

  let matchedKeyword = '';
  if (candidatePhrase) {
    for (const kb of KNOWN_BANKS) {
      if (candidatePhrase.includes(kb)) {
        matchedKeyword = kb;
        break;
      }
    }
  }
  if (!matchedKeyword) {
    const bankMention = normalized.match(/بانک\s+([\u0600-\u06FF]+(?:\s+ایران|\s+نوین|\s+تعاون|\s+معدن|\s+صادرات|\s+زمین)?)/);
    if (bankMention) {
      for (const kb of KNOWN_BANKS) {
        if (bankMention[1].includes(kb)) {
          matchedKeyword = kb;
          break;
        }
      }
    }
  }

  if (Array.isArray(availableBanks) && availableBanks.length > 0) {
    if (matchedKeyword) {
      const hit = availableBanks.find(b => normalizeForMatch(b).includes(normalizeForMatch(matchedKeyword)));
      if (hit) return { sourceBank: hit, sourceBankHint: matchedKeyword };
    }
    for (const b of availableBanks) {
      const core = normalizeForMatch(b).split(' ').filter(w => w.length >= 2 && !/^\d+$/.test(w));
      if (core.length > 0 && core.some(w => normalized.includes(w))) {
        return { sourceBank: b, sourceBankHint: core[0] };
      }
    }
  }

  if (matchedKeyword) {
    return { sourceBankHint: `بانک ${matchedKeyword}` };
  }
  return {};
}

function extractPayingCompany(normalized: string, availableCompanies: string[]): string | undefined {
  if (!Array.isArray(availableCompanies) || availableCompanies.length === 0) return undefined;
  const normLower = normalized.toLowerCase();
  for (const company of availableCompanies) {
    const clean = normalizePersianText(company).toLowerCase();
    if (clean.length >= 2 && normLower.includes(clean)) {
      return company;
    }
  }
  return undefined;
}

function extractMethod(normalized: string): PaymentMethod | undefined {
  if (/ساتنا/.test(normalized)) return PaymentMethod.SATNA;
  if (/پایا/.test(normalized)) return PaymentMethod.PAYA;
  if (/شبا|ir\s*\d{20,24}/i.test(normalized)) return PaymentMethod.SHEBA;
  if (/چک/.test(normalized)) return PaymentMethod.CHEQUE;
  if (/حواله\s*داخلی|بین\s*حسابی|داخلی/.test(normalized)) return PaymentMethod.INTERNAL_TRANSFER;
  if (/کارت\s*خوان|پوز|pos/i.test(normalized)) return PaymentMethod.POS;
  if (/نقد|نقدی|تنخواه|صندوق/.test(normalized)) return PaymentMethod.CASH;
  if (/حواله|کارت\s*به\s*کارت|انتقال|واریز/.test(normalized)) return PaymentMethod.TRANSFER;
  return undefined;
}

function extractSheba(normalized: string): string | undefined {
  const irMatch = normalized.replace(/\s+/g, '').match(/IR(\d{24})/i);
  if (irMatch) return irMatch[1];
  const bareMatch = normalized.match(/شبا\s*[:\-]?\s*(\d[\d\s]{22,30}\d)/);
  if (bareMatch) {
    const digits = bareMatch[1].replace(/\D/g, '');
    if (digits.length === 24) return digits;
  }
  return undefined;
}

function extractChequeNumber(normalized: string): string | undefined {
  const m = normalized.match(/(?:شماره\s*چک|چک\s*(?:به\s*)?شماره|صیادی)\s*[:\-]?\s*(\d{4,16})/);
  return m ? m[1] : undefined;
}

function cleanSegment(seg: string): string {
  return seg
    .replace(/^[،,:;\-\s]+|[،,:;\-\s.]+$/g, '')
    .replace(/\s*(?:ثبت\s*کن|ثبت\s*بشه|ثبت\s*شود|صادر\s*کن|بزن|لطفا|لطفاً)\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDescription(normalized: string): string | undefined {
  const m = normalized.match(/(?:بابت|به\s*دلیل|برای\s*خرید|توضیحات|شرح)\s*[:\-]?\s*(.+?)(?=\s+(?:از\s+(?:حساب|بانک)|با\s+(?:چک|پایا|ساتنا|شبا|حواله|نقد)|به\s+مبلغ|مبلغ|ثبت\s*کن|ثبت\s*بشه|صادر\s*کن)|$)/);
  if (m && m[1]) {
    const cleaned = cleanSegment(m[1]);
    if (cleaned.length >= 2) return cleaned;
  }
  return undefined;
}

function extractPayee(normalized: string): string | undefined {
  const stopLookahead = '(?=\\s+(?:مبلغ|به\\s+مبلغ|بابت|با\\s+چک|با\\s+پایا|با\\s+ساتنا|با\\s+شبا|با\\s+حواله|به\\s+صورت|به\\s+شکل|شماره\\s+چک|از\\s+طریق|از\\s+حساب|از\\s+بانک|ثبت\\s*کن|ثبت\\s*بشه|صادر\\s*کن|توسط|پایا|ساتنا|شبا|نقدی?|چک|\\d|یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|بیست|سی|چهل|پنجاه|شصت|هفتاد|هشتاد|نود|صد|یکصد|دویست|سیصد|چهارصد|پانصد|ششصد|هفتصد|هشتصد|نهصد|هزار|میلیون|ملیون|میلیارد|ملیارد)|$)';
  const patterns = [
    new RegExp(`در\\s*وجه\\s+(.+?)${stopLookahead}`),
    new RegExp(`به\\s+(?:حساب\\s+|نام\\s+|آقای\\s+|خانم\\s+)?(.+?)${stopLookahead}`),
    new RegExp(`برای\\s+(?:آقای\\s+|خانم\\s+)?(.+?)${stopLookahead}`)
  ];

  for (const re of patterns) {
    const m = normalized.match(re);
    if (m && m[1]) {
      const candidate = cleanSegment(m[1]);
      if (
        candidate.length >= 2 &&
        candidate.length <= 80 &&
        !/^(?:صورت|شکل|مبلغ|حواله|چک|پایا|ساتنا|شبا|نقد|نقدی|تومان|تومن|ریال|ثبت|این|آن|فوق)$/.test(candidate)
      ) {
        return candidate;
      }
    }
  }
  return undefined;
}

export function parsePersianPaymentCommand(
  rawText: string,
  availableBanks: string[] = [],
  availableCompanies: string[] = []
): ParsedPaymentCommand {
  const normalizedText = normalizePersianText(rawText);
  const warnings: string[] = [];

  if (!normalizedText) {
    return {
      rawText,
      normalizedText: '',
      tomanDetected: false,
      wantsSubmit: false,
      confidence: 0,
      warnings: ['متن یا صوتی برای تحلیل وارد نشده است.']
    };
  }

  const payingCompany = extractPayingCompany(normalizedText, availableCompanies);
  const { sourceBank, sourceBankHint } = extractSourceBank(normalizedText, availableBanks);
  const { amountRials, amountRawInput, tomanDetected } = extractAmount(normalizedText);
  const method = extractMethod(normalizedText);
  const sheba = extractSheba(normalizedText);
  const chequeNumber = extractChequeNumber(normalizedText);
  const description = extractDescription(normalizedText);
  const payee = extractPayee(normalizedText);
  const wantsSubmit = /(?:ثبت\s*کن|ثبت\s*بشه|ثبت\s*شود|صادر\s*کن|ثبت\s*نهایی)/.test(normalizedText);

  let confidence = 0;
  if (amountRials) confidence += 35;
  if (payee) confidence += 25;
  if (sourceBank) confidence += 20;
  else if (sourceBankHint) confidence += 10;
  if (method) confidence += 10;
  if (description) confidence += 10;

  if (!amountRials) warnings.push('مبلغ پرداخت تشخیص داده نشد.');
  if (!payee) warnings.push('گیرنده وجه (ذینفع) تشخیص داده نشد.');
  if (sourceBankHint && !sourceBank) {
    warnings.push(`بانک «${sourceBankHint}» در لیست حساب‌های شرکت انتخاب‌شده پیدا نشد.`);
  }
  if ((method === PaymentMethod.SHEBA || method === PaymentMethod.SATNA || method === PaymentMethod.PAYA) && !sheba) {
    warnings.push('برای ثبت شبا/پایا/ساتنا لازم است شماره شبای ۲۴ رقمی را تکمیل کنید.');
  }
  if (tomanDetected && amountRawInput && amountRials) {
    warnings.push(`مبلغ به تومان گفته شده و به ریال تبدیل شد (${amountRawInput.toLocaleString('fa-IR')} تومان ← ${amountRials.toLocaleString('fa-IR')} ریال).`);
  }

  return {
    rawText,
    normalizedText,
    payingCompany,
    sourceBank,
    sourceBankHint,
    payee,
    amountRials,
    amountRawInput,
    tomanDetected,
    method: method || (chequeNumber ? PaymentMethod.CHEQUE : sheba ? PaymentMethod.SHEBA : undefined),
    description,
    chequeNumber,
    sheba,
    wantsSubmit,
    confidence: Math.min(100, confidence),
    warnings
  };
}
