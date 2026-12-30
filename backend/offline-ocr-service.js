/**
 * Strictly offline document OCR, Iranian financial validation,
 * Sayadi 6-zone ROI extraction, Bale deposit receipt text/reply parsing,
 * TinyOCR ONNX bundle manager, and accountant-feedback training flywheel.
 *
 * ZERO cloud API calls are ever made by this module.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import AdmZip from 'adm-zip';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const OCR_MODELS_ROOT = path.join(ROOT_DIR, 'models', 'ocr');
export const TINYOCR_DIR = path.join(OCR_MODELS_ROOT, 'tinyocr');
export const OCR_FEEDBACK_DIR = path.join(OCR_MODELS_ROOT, 'feedback');
export const OCR_FEEDBACK_IMAGES_DIR = path.join(OCR_FEEDBACK_DIR, 'images');
export const OCR_FEEDBACK_LABELS_FILE = path.join(OCR_FEEDBACK_DIR, 'labels.jsonl');
export const OCR_STORE_PATH = path.join(ROOT_DIR, 'data', 'offline-ocr-store.json');

export const MAX_OCR_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_BUNDLE_ZIP_BYTES = 600 * 1024 * 1024; // 600 MB (supports CRAFT + CRNN-v2 + INT8 TrOCR-v2)
export const MAX_BUNDLE_EXTRACTED_BYTES = 1200 * 1024 * 1024; // 1.2 GB
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);
const ALLOWED_BUNDLE_EXTS = new Set(['.onnx', '.json', '.txt', '.md', '.sha256', '.yml', '.yaml']);

// Normalized coordinates (x, y, w, h in [0..1]) aligned with the real purple Sayadi cheque layout
export const SAYADI_CHEQUE_ZONES = [
    { key: 'serial', label: 'شماره سریال و سری چک', priority: 1, box: { x: 0.16, y: 0.13, w: 0.24, h: 0.11 } },
    { key: 'sayadiId', label: 'شناسه صیادی ۱۶ رقمی', priority: 1, box: { x: 0.16, y: 0.23, w: 0.26, h: 0.11 } },
    { key: 'bankHeader', label: 'نام بانک', priority: 2, box: { x: 0.38, y: 0.05, w: 0.26, h: 0.19 } },
    { key: 'date', label: 'تاریخ چک (شمسی)', priority: 1, box: { x: 0.65, y: 0.13, w: 0.23, h: 0.13 } },
    { key: 'amount', label: 'مبلغ چک به ریال و عدد', priority: 1, box: { x: 0.03, y: 0.64, w: 0.44, h: 0.17 } },
    { key: 'iban', label: 'شماره حساب و شبای چک', priority: 2, box: { x: 0.10, y: 0.80, w: 0.80, h: 0.15 } },
    { key: 'signature', label: 'محل امضا صادرکننده', priority: 3, box: { x: 0.60, y: 0.50, w: 0.36, h: 0.36 } },
    { key: 'qr', label: 'کد QR (لنگر موقعیت / آخرین اولویت)', priority: 99, box: { x: 0.04, y: 0.13, w: 0.12, h: 0.23 } }
];

export const OCR_ENGINE_CATALOG = [
    {
        id: 'bina-printed',
        label: 'Bina-0.4-Rizeh فارسی چاپی (INT4 ONNX)',
        role: 'متن فارسی چاپی: نام بانک، سررسید، رسیدهای چاپی و فاکتورها',
        source: 'huggingface.co/Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (components/printed)',
        selectableSingle: true,
        recommendedDefault: true
    },
    {
        id: 'bina-numeric',
        label: 'Bina-0.4-Rizeh ارقام و اعداد (INT4 ONNX)',
        role: 'اعداد و مبالغ: شماره چک، شناسه صیادی ۱۶ رقمی، تاریخ، مبلغ و شبا',
        source: 'huggingface.co/Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (components/numeric_math)',
        selectableSingle: true,
        recommendedDefault: true
    },
    {
        id: 'bina-body',
        label: 'Bina-0.4-Rizeh دستخط و متن (INT4 ONNX)',
        role: 'متن اصلی و دستخط فارسی اسناد و برگه چک',
        source: 'huggingface.co/Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (components/body95k)',
        selectableSingle: true,
        recommendedDefault: true
    },
    {
        id: 'bina-degraded',
        label: 'Bina-0.4-Rizeh اسناد کم‌کیفیت (INT4 ONNX)',
        role: 'بهبود خواندن اسکن‌های نویزی، کمرنگ یا پس‌زمینه بنفش چک',
        source: 'huggingface.co/Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (components/degraded)',
        selectableSingle: true,
        recommendedDefault: false
    },
    {
        id: 'ketab-ocr',
        label: 'KetabOCR فارسی (iw4p/ketab-ocr)',
        role: 'متن فارسی چاپی و RTL (بسیار سبک، ۵.۶M پارامتر فقط ONNX)',
        source: 'github.com/iw4p/ketab-ocr',
        selectableSingle: true,
        recommendedDefault: true
    },
    {
        id: 'crnn',
        label: 'CRNN-v2 کولب (rec_handwritten.onnx)',
        role: 'دستخط و متن فارسی تیون‌شده روی چک‌های واقعی شما + دیتاست MR3z4',
        source: 'مدل اختصاصی Google Colab (hezarai/crnn-base-fa-v2)',
        selectableSingle: true,
        recommendedDefault: true
    },
    {
        id: 'digits-hoda',
        label: 'ارقام چک Hoda (rec_digits_hoda.onnx)',
        role: 'مکمل ارقام ۶ کادر چک صیادی (۰ تا ۹)',
        source: 'مدل اختصاصی Google Colab',
        selectableSingle: true,
        recommendedDefault: true
    },
    {
        id: 'craft',
        label: 'CRAFT تشخیص خط (det_craft.onnx)',
        role: 'تشخیص دقیق خطوط متن در اسناد و چک (موتور کمکی خط‌یابی)',
        source: 'مدل اختصاصی Google Colab (hezarai/CRAFT)',
        selectableSingle: false,
        recommendedDefault: true
    },
    {
        id: 'trocr',
        label: 'TrOCR-v2 دستخط قوی (trocr_*.onnx)',
        role: 'خواندن دستخط‌های سخت فارسی (مصرف رم بیشتر؛ در حالت ترکیبی فقط در صورت نیاز اجرا می‌شود)',
        source: 'مدل اختصاصی Google Colab (hezarai/trocr-base-fa-v2)',
        selectableSingle: true,
        recommendedDefault: false
    }
];

const ALLOWED_ENGINE_IDS = new Set(OCR_ENGINE_CATALOG.map(e => e.id));
const ALLOWED_SINGLE_ENGINE_IDS = new Set(OCR_ENGINE_CATALOG.filter(e => e.selectableSingle).map(e => e.id));

export const DEFAULT_OCR_SETTINGS = {
    chequeMode: 'draft_review', // 'draft_review' | 'auto_finalize'
    chequeAutoThreshold: 0.96,
    chequeQrFallbackEnabled: true, // Always strictly last resort!
    depositMode: 'draft_review', // 'draft_review' | 'auto_finalize'
    depositAutoThreshold: 0.94,
    captureFeedbackOnApprove: true,
    engineMode: 'ensemble', // 'single' | 'ensemble'
    selectedSingleEngine: 'bina-printed',
    enabledEngines: ['bina-printed', 'bina-numeric', 'bina-body', 'ketab-ocr', 'crnn', 'craft', 'digits-hoda'],
    maxThreads: 2,
    baleGroupEnabled: false,
    baleGroupQuery: 'رسید واریزی',
    baleGroupUid: '4838420119',
    balePollIntervalSec: 45,
    localVlmEnabled: false,
    localVlmUrl: 'http://127.0.0.1:11434',
    localVlmModel: 'qwen2.5vl:7b',
    accountAliases: [
        { alias: 'ملت شرکتی', targetName: 'بانک ملت شرکتی', targetType: 'bank', accountCode: '' },
        { alias: 'ملی شرکتی', targetName: 'بانک ملی شرکتی', targetType: 'bank', accountCode: '' },
        { alias: 'سپه شرکتی', targetName: 'بانک سپه شرکتی', targetType: 'bank', accountCode: '' },
        { alias: 'صادرات شرکتی', targetName: 'بانک صادرات شرکتی', targetType: 'bank', accountCode: '' },
        { alias: 'صنعت', targetName: 'صنعت (طرف حساب)', targetType: 'person', accountCode: '' }
    ]
};

const BANK_KEYWORDS = [
    { key: 'ملت', name: 'بانک ملت', ibanBankCode: '012' },
    { key: 'به پرداخت', name: 'بانک ملت', ibanBankCode: '012' },
    { key: 'ملی', name: 'بانک ملی ایران', ibanBankCode: '017' },
    { key: 'بام', name: 'بانک ملی ایران', ibanBankCode: '017' },
    { key: 'سپه', name: 'بانک سپه', ibanBankCode: '015' },
    { key: 'صادرات', name: 'بانک صادرات ایران', ibanBankCode: '019' },
    { key: 'سپینو', name: 'بانک صادرات ایران', ibanBankCode: '019' },
    { key: 'تجارت', name: 'بانک تجارت', ibanBankCode: '018' },
    { key: 'پاسارگاد', name: 'بانک پاسارگاد', ibanBankCode: '057' },
    { key: 'سامان', name: 'بانک سامان', ibanBankCode: '056' },
    { key: 'بلو', name: 'بلوبانک (سامان)', ibanBankCode: '056' },
    { key: 'کشاورزی', name: 'بانک کشاورزی', ibanBankCode: '016' },
    { key: 'مسکن', name: 'بانک مسکن', ibanBankCode: '014' },
    { key: 'رفاه', name: 'بانک رفاه کارگران', ibanBankCode: '013' },
    { key: 'پارسیان', name: 'بانک پارسیان', ibanBankCode: '054' },
    { key: 'اقتصاد نوین', name: 'بانک اقتصاد نوین', ibanBankCode: '055' },
    { key: 'شهر', name: 'بانک شهر', ibanBankCode: '061' },
    { key: 'آینده', name: 'بانک آینده', ibanBankCode: '062' },
    { key: 'رسالت', name: 'بانک قرض‌الحسنه رسالت', ibanBankCode: '070' },
    { key: 'مهر ایران', name: 'بانک قرض‌الحسنه مهر ایران', ibanBankCode: '060' },
    { key: 'سینا', name: 'بانک سینا', ibanBankCode: '059' },
    { key: 'توسعه تعاون', name: 'بانک توسعه تعاون', ibanBankCode: '022' },
    { key: 'دی', name: 'بانک دی', ibanBankCode: '066' }
];

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function isConfined(baseDir, targetPath) {
    const base = path.resolve(baseDir);
    const target = path.resolve(targetPath);
    return target === base || target.startsWith(base + path.sep);
}

export function normalizeDigits(str) {
    return String(str || '')
        .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function normalizePersianText(str) {
    return normalizeDigits(str)
        .replace(/\u064a/g, '\u06cc')
        .replace(/\u0649/g, '\u06cc')
        .replace(/\u0643/g, '\u06a9')
        .replace(/\u06c0/g, '\u0647\u200c\u06cc')
        .replace(/\u200c+/g, '\u200c')
        .replace(/[ \t]+/g, ' ')
        .trim();
}

function ensureDirs() {
    fs.mkdirSync(path.dirname(OCR_STORE_PATH), { recursive: true });
    fs.mkdirSync(OCR_MODELS_ROOT, { recursive: true });
    fs.mkdirSync(OCR_FEEDBACK_IMAGES_DIR, { recursive: true });
}

let cachedStore = null;

export function loadOcrStore() {
    if (cachedStore) return cachedStore;
    ensureDirs();
    try {
        if (fs.existsSync(OCR_STORE_PATH)) {
            const raw = JSON.parse(fs.readFileSync(OCR_STORE_PATH, 'utf8'));
            cachedStore = {
                settings: { ...DEFAULT_OCR_SETTINGS, ...(raw.settings || {}) },
                depositQueue: Array.isArray(raw.depositQueue) ? raw.depositQueue : [],
                chequeScans: Array.isArray(raw.chequeScans) ? raw.chequeScans : [],
                feedbackCount: Number(raw.feedbackCount || 0),
                processedBaleFingerprints: Array.isArray(raw.processedBaleFingerprints) ? raw.processedBaleFingerprints : [],
                lastBaleSyncAt: raw.lastBaleSyncAt || null
            };
            if (!Array.isArray(cachedStore.settings.accountAliases)) {
                cachedStore.settings.accountAliases = DEFAULT_OCR_SETTINGS.accountAliases;
            }
            return cachedStore;
        }
    } catch {
        // initialize clean default store
    }
    cachedStore = {
        settings: { ...DEFAULT_OCR_SETTINGS },
        depositQueue: [],
        chequeScans: [],
        feedbackCount: countFeedbackLines(),
        processedBaleFingerprints: [],
        lastBaleSyncAt: null
    };
    return cachedStore;
}

export function saveOcrStore() {
    const store = loadOcrStore();
    ensureDirs();
    if (store.depositQueue.length > 2000) store.depositQueue = store.depositQueue.slice(0, 2000);
    if (store.chequeScans.length > 1000) store.chequeScans = store.chequeScans.slice(0, 1000);
    if (store.processedBaleFingerprints.length > 5000) {
        store.processedBaleFingerprints = store.processedBaleFingerprints.slice(-5000);
    }
    const tmp = `${OCR_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, OCR_STORE_PATH);
}

export function getOcrSettings() {
    return loadOcrStore().settings;
}

export function updateOcrSettings(patch = {}) {
    const store = loadOcrStore();
    const cur = store.settings;
    const next = { ...cur };

    if (patch.chequeMode === 'draft_review' || patch.chequeMode === 'auto_finalize') {
        next.chequeMode = patch.chequeMode;
    }
    if (patch.depositMode === 'draft_review' || patch.depositMode === 'auto_finalize') {
        next.depositMode = patch.depositMode;
    }
    if (patch.chequeAutoThreshold !== undefined) {
        const v = Number(patch.chequeAutoThreshold);
        if (Number.isFinite(v)) next.chequeAutoThreshold = Math.min(0.99, Math.max(0.7, v));
    }
    if (patch.depositAutoThreshold !== undefined) {
        const v = Number(patch.depositAutoThreshold);
        if (Number.isFinite(v)) next.depositAutoThreshold = Math.min(0.99, Math.max(0.7, v));
    }
    if (typeof patch.chequeQrFallbackEnabled === 'boolean') {
        next.chequeQrFallbackEnabled = patch.chequeQrFallbackEnabled;
    }
    if (typeof patch.captureFeedbackOnApprove === 'boolean') {
        next.captureFeedbackOnApprove = patch.captureFeedbackOnApprove;
    }
    if (typeof patch.baleGroupEnabled === 'boolean') {
        next.baleGroupEnabled = patch.baleGroupEnabled;
    }
    if (typeof patch.baleGroupQuery === 'string') {
        next.baleGroupQuery = patch.baleGroupQuery.trim().slice(0, 120);
    }
    if (typeof patch.baleGroupUid === 'string') {
        next.baleGroupUid = normalizeDigits(patch.baleGroupUid).replace(/[^\d]/g, '').slice(0, 32);
    }
    if (patch.balePollIntervalSec !== undefined) {
        const sec = Number(patch.balePollIntervalSec);
        if (Number.isFinite(sec)) next.balePollIntervalSec = Math.min(600, Math.max(15, Math.round(sec)));
    }
    if (typeof patch.localVlmEnabled === 'boolean') {
        next.localVlmEnabled = patch.localVlmEnabled;
    }
    if (typeof patch.localVlmUrl === 'string') {
        const validated = normalizeLocalVlmUrl(patch.localVlmUrl);
        if (!validated) {
            throw new Error('آدرس سرور VLM آفلاین باید فقط روی همین سرور یا شبکه داخلی باشد (مثال: http://127.0.0.1:11434).');
        }
        next.localVlmUrl = validated;
    }
    if (typeof patch.localVlmModel === 'string') {
        const cleanModel = patch.localVlmModel.trim().replace(/[^a-zA-Z0-9._:/-]/g, '').slice(0, 80);
        if (cleanModel) next.localVlmModel = cleanModel;
    }
    if (patch.engineMode === 'single' || patch.engineMode === 'ensemble') {
        next.engineMode = patch.engineMode;
    }
    if (typeof patch.selectedSingleEngine === 'string' && ALLOWED_SINGLE_ENGINE_IDS.has(patch.selectedSingleEngine)) {
        next.selectedSingleEngine = patch.selectedSingleEngine;
    }
    if (Array.isArray(patch.enabledEngines)) {
        const cleaned = [...new Set(patch.enabledEngines.map(String).filter(id => ALLOWED_ENGINE_IDS.has(id)))];
        if (cleaned.length > 0) {
            next.enabledEngines = cleaned;
        }
    }
    if (patch.maxThreads !== undefined) {
        const mt = parseInt(String(patch.maxThreads), 10);
        if (Number.isFinite(mt)) {
            next.maxThreads = Math.max(1, Math.min(4, mt));
        }
    }
    if (Array.isArray(patch.accountAliases)) {
        next.accountAliases = patch.accountAliases
            .filter(a => a && typeof a.alias === 'string' && a.alias.trim())
            .slice(0, 150)
            .map(a => ({
                alias: normalizePersianText(a.alias).slice(0, 80),
                targetName: String(a.targetName || a.alias).trim().slice(0, 120),
                targetType: ['bank', 'person', 'ledger'].includes(a.targetType) ? a.targetType : 'person',
                accountCode: String(a.accountCode || '').trim().slice(0, 40)
            }));
    }

    store.settings = next;
    saveOcrStore();
    return next;
}

/**
 * Strictly permits ONLY loopback or RFC-1918 private LAN addresses so
 * cheque/receipt images can NEVER leave the organization's offline network.
 */
export function normalizeLocalVlmUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!trimmed) return null;
    try {
        const u = new URL(trimmed);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
        if (u.username || u.password) return null;
        const host = u.hostname.toLowerCase();
        const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
        const isPrivateIpv4 =
            /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
            /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
            /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);
        if (!isLoopback && !isPrivateIpv4) return null;
        return u.origin;
    } catch {
        return null;
    }
}

export async function probeLocalVlm({ url, model } = {}) {
    const settings = getOcrSettings();
    const baseUrl = normalizeLocalVlmUrl(url || settings.localVlmUrl);
    if (!baseUrl) {
        return {
            ok: false,
            reachable: false,
            error: 'آدرس سرور Ollama باید فقط روی همین سرور یا شبکه داخلی باشد (مثال: http://127.0.0.1:11434).'
        };
    }
    const targetModel = String(model || settings.localVlmModel || 'qwen2.5vl:7b').trim();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
        const res = await fetch(`${baseUrl}/api/tags`, { method: 'GET', signal: ctrl.signal });
        if (!res.ok) {
            return { ok: false, reachable: true, url: baseUrl, models: [], error: `پاسخ غیرمنتظره Ollama: HTTP ${res.status}` };
        }
        const data = await res.json();
        const models = Array.isArray(data?.models)
            ? data.models.map(m => ({
                name: String(m?.name || ''),
                sizeGB: m?.size ? Math.round((Number(m.size) / (1024 ** 3)) * 100) / 100 : null
            })).filter(m => m.name)
            : [];
        const hasTargetModel = models.some(m => m.name === targetModel || m.name.startsWith(`${targetModel}:`));
        return {
            ok: true,
            reachable: true,
            url: baseUrl,
            targetModel,
            hasTargetModel,
            models
        };
    } catch (err) {
        return {
            ok: false,
            reachable: false,
            url: baseUrl,
            models: [],
            error: err?.name === 'AbortError'
                ? 'مهلت اتصال به Ollama تمام شد (آیا سرویس Ollama روشن است؟).'
                : 'سرویس آفلاین Ollama روی این آدرس در دسترس نیست.'
        };
    } finally {
        clearTimeout(timer);
    }
}

function extractFirstJsonObject(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return null;
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : s;
    try {
        return JSON.parse(candidate);
    } catch {
        const firstBrace = candidate.indexOf('{');
        const lastBrace = candidate.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
            try {
                return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
            } catch {
                return null;
            }
        }
        return null;
    }
}

async function runLocalVlmVisionPrompt({ imageBase64, prompt, timeoutMs = 120_000 }) {
    const settings = getOcrSettings();
    if (!settings.localVlmEnabled) return null;
    const baseUrl = normalizeLocalVlmUrl(settings.localVlmUrl);
    if (!baseUrl) return null;
    const decoded = decodeBase64Image(imageBase64);
    if (!decoded) return null;

    const cleanB64 = decoded.buffer.toString('base64');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(`${baseUrl}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
                model: settings.localVlmModel || 'qwen2.5vl:7b',
                prompt,
                images: [cleanB64],
                stream: false,
                format: 'json',
                options: { temperature: 0 }
            })
        });
        if (!res.ok) return null;
        const data = await res.json();
        const text = String(data?.response || '').trim();
        return {
            rawText: text,
            json: extractFirstJsonObject(text),
            model: settings.localVlmModel || 'qwen2.5vl:7b'
        };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export async function extractDocumentWithLocalVlm({ imageBase64, docType = 'invoice' }) {
    const prompts = {
        sayadi_cheque: [
            'تو یک متخصص دقیق حسابداری ایران هستی. تصویر یک چک صیادی بنفش ایرانی را می‌بینی.',
            'بسیار مهم: به هیچ وجه به کد QR تکیه نکن و فقط ارقام چاپی و دستخط روی چک را بخوان.',
            'فقط یک شیء JSON معتبر با این کلیدها برگردان:',
            '{"serial":"سری/سریال مثلا 3386/123456","sayadiId":"شناسه صیادی 16 رقمی","dueDate":"تاریخ شمسی YYYY/MM/DD","amountRial":0,"iban":"IR...","accountNo":"","bankName":"","payeeName":"","rawText":"متن کامل خوانده شده فارسی"}'
        ].join('\n'),
        receipt: [
            'تو یک متخصص دقیق حسابداری ایران هستی. تصویر یک رسید واریزی بانکی یا فیش دست‌نویس را می‌بینی.',
            'تمام اعداد و متن فارسی را دقیق بخوان و فقط JSON معتبر برگردان:',
            '{"amountRial":0,"dateJalali":"YYYY/MM/DD","time":"HH:MM","trackingCode":"","bankName":"","originIban":"","destinationIban":"","payerName":"","recipientName":"","purpose":"","rawText":""}'
        ].join('\n'),
        invoice: [
            'تو یک متخصص دقیق حسابداری ایران هستی. تصویر یک فاکتور یا سند فارسی را می‌بینی.',
            'تمام اقلام و مبالغ را دقیق استخراج کن و فقط JSON معتبر برگردان:',
            '{"invoiceNo":"","dateJalali":"YYYY/MM/DD","seller":"","buyer":"","totalAmountRial":0,"items":[{"name":"","qty":0,"unitPrice":0,"total":0}],"rawText":""}'
        ].join('\n')
    };
    const prompt = prompts[docType] || prompts.invoice;
    return runLocalVlmVisionPrompt({ imageBase64, prompt });
}

/**
 * ISO 13616 Mod-97 validation for Iranian IBAN (IR + 24 digits = 26 chars).
 */
export function validateIranIban(raw) {
    const cleaned = normalizeDigits(raw).toUpperCase().replace(/[^A-Z0-9*]/g, '');
    if (!cleaned) return { valid: false, normalized: '', bankName: '', reason: 'empty' };
    if (cleaned.includes('*')) {
        // Masked IBAN commonly seen on digital receipts (e.g. IR03-0190-****-****-****-0330-00)
        const bankCode = cleaned.slice(4, 7);
        const bankMatch = BANK_KEYWORDS.find(b => b.ibanBankCode === bankCode);
        return {
            valid: false,
            masked: true,
            normalized: cleaned,
            bankName: bankMatch?.name || '',
            reason: 'masked'
        };
    }
    const candidate = cleaned.startsWith('IR') ? cleaned : (/^\d{24}$/.test(cleaned) ? `IR${cleaned}` : cleaned);
    if (!/^IR\d{24}$/.test(candidate)) {
        return { valid: false, normalized: candidate, bankName: '', reason: 'length_or_format' };
    }
    // Move first 4 chars to end and replace letters (I=18, R=27)
    const rearranged = candidate.slice(4) + candidate.slice(0, 4);
    const numeric = rearranged.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
    let rem = 0;
    for (let i = 0; i < numeric.length; i++) {
        rem = (rem * 10 + Number(numeric[i])) % 97;
    }
    const bankCode = candidate.slice(4, 7);
    const bankMatch = BANK_KEYWORDS.find(b => b.ibanBankCode === bankCode);
    return {
        valid: rem === 1,
        masked: false,
        normalized: candidate,
        bankName: bankMatch?.name || '',
        reason: rem === 1 ? 'ok' : 'checksum_mismatch'
    };
}

export function validateSayadiId(raw) {
    const digits = normalizeDigits(raw).replace(/\D/g, '');
    if (!digits) return { valid: false, normalized: '', reason: 'empty' };
    if (digits.length !== 16) {
        return { valid: false, normalized: digits, reason: `length_${digits.length}` };
    }
    if (/^(\d)\1{15}$/.test(digits)) {
        return { valid: false, normalized: digits, reason: 'repeated_digits' };
    }
    return { valid: true, normalized: digits, reason: 'ok' };
}

export function parseAndValidateJalaliDate(raw) {
    const norm = normalizeDigits(raw).replace(/[-.]/g, '/').trim();
    const match = norm.match(/\b(1[34]\d{2})\/(\d{1,2})\/(\d{1,2})\b/);
    if (match) {
        const y = Number(match[1]);
        const m = Number(match[2]);
        const d = Number(match[3]);
        const maxDay = m <= 6 ? 31 : (m <= 11 ? 30 : 30);
        const valid = y >= 1390 && y <= 1450 && m >= 1 && m <= 12 && d >= 1 && d <= maxDay;
        return {
            valid,
            normalized: `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`,
            reason: valid ? 'ok' : 'out_of_range'
        };
    }
    // 8 consecutive box digits (YYYYMMDD) from Sayadi cheque date grid
    const compact = norm.replace(/\D/g, '');
    if (/^(1[34]\d{2})(\d{2})(\d{2})$/.test(compact)) {
        const y = Number(compact.slice(0, 4));
        const m = Number(compact.slice(4, 6));
        const d = Number(compact.slice(6, 8));
        const maxDay = m <= 6 ? 31 : 30;
        const valid = m >= 1 && m <= 12 && d >= 1 && d <= maxDay;
        return {
            valid,
            normalized: `${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`,
            reason: valid ? 'ok' : 'out_of_range'
        };
    }
    return { valid: false, normalized: '', reason: 'not_found' };
}

export function parseAmountRial(raw) {
    const text = normalizePersianText(raw);
    if (!text) return 0;
    const isToman = /تومان|تومن/.test(text) && !/ریال/.test(text);
    const digitsOnly = text.replace(/[^\d.,]/g, '').replace(/,/g, '');
    const num = Number(digitsOnly);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(isToman ? num * 10 : num);
}

export function detectBankName(text, ibanNormalized = '') {
    const norm = normalizePersianText(text);
    for (const b of BANK_KEYWORDS) {
        if (norm.includes(b.key)) return b.name;
    }
    if (ibanNormalized && ibanNormalized.startsWith('IR') && ibanNormalized.length >= 7) {
        const code = ibanNormalized.slice(4, 7);
        const match = BANK_KEYWORDS.find(b => b.ibanBankCode === code);
        if (match) return match.name;
    }
    return '';
}

export function computeReceiptFingerprint({ trackingCode = '', amountRial = 0, dateJalali = '', sayadiId = '', serial = '' } = {}) {
    const trk = normalizeDigits(trackingCode).replace(/\D/g, '');
    const amt = Math.round(Number(amountRial) || 0);
    const dt = normalizeDigits(dateJalali).replace(/[^\d]/g, '');
    const say = normalizeDigits(sayadiId).replace(/\D/g, '');
    const ser = normalizeDigits(serial).replace(/[^\d/]/g, '');
    if (say && amt) return crypto.createHash('sha256').update(`cheque:${say}:${amt}`).digest('hex').slice(0, 20);
    if (trk && amt) return crypto.createHash('sha256').update(`trk:${trk}:${amt}:${dt}`).digest('hex').slice(0, 20);
    if (ser && amt && dt) return crypto.createHash('sha256').update(`ser:${ser}:${amt}:${dt}`).digest('hex').slice(0, 20);
    return '';
}

/**
 * Matches free-text Persian destination/payer hint from caption or reply message
 * (e.g. "از مختار به کاظمی", "سجاد عیسی زاده به صنعت", "اوجاقلو به ملت شرکتی",
 *  "بابت وصول چک برگشتی سجاد زارع به ملی شرکتی").
 */
export function parseReplyRoutingHint(rawText, aliases = null) {
    const text = normalizePersianText(rawText);
    if (!text) {
        return { payerHint: '', destinationHint: '', purposeHint: '', matchedAlias: null };
    }
    const aliasList = Array.isArray(aliases) ? aliases : getOcrSettings().accountAliases;

    let payerHint = '';
    let destinationHint = '';
    let purposeHint = '';

    const babatMatch = text.match(/بابت\s+(.+?)(?:\s+به\s+(.+))?$/);
    if (babatMatch) {
        purposeHint = babatMatch[1].trim();
        if (babatMatch[2]) destinationHint = babatMatch[2].trim();
        const personInPurpose = purposeHint.match(/(?:چک\s*(?:برگشتی)?|واریز(?:ی)?|حساب|تسویه|فاکتور)\s+([^\d]{2,40})$/);
        if (personInPurpose) payerHint = personInPurpose[1].trim();
    } else {
        const fromToMatch = text.match(/^(?:از\s+)?(.+?)\s+به\s+(.+)$/);
        if (fromToMatch) {
            payerHint = fromToMatch[1].replace(/^(?:از|آقای|خانم|شرکت)\s+/, '').trim();
            destinationHint = fromToMatch[2].trim();
        } else {
            payerHint = text.replace(/^(?:از)\s+/, '').trim();
        }
    }

    // Fuzzy/substring match against configured bank/tafsil aliases
    let matchedAlias = null;
    const searchTarget = `${destinationHint} ${text}`;
    let bestScore = 0;
    for (const item of aliasList) {
        const aliasNorm = normalizePersianText(item.alias);
        if (!aliasNorm) continue;
        if (destinationHint && destinationHint.includes(aliasNorm)) {
            const score = aliasNorm.length + 10;
            if (score > bestScore) {
                bestScore = score;
                matchedAlias = item;
            }
        } else if (searchTarget.includes(aliasNorm)) {
            const score = aliasNorm.length;
            if (score > bestScore) {
                bestScore = score;
                matchedAlias = item;
            }
        }
    }

    return {
        payerHint: payerHint.slice(0, 80),
        destinationHint: destinationHint.slice(0, 80),
        purposeHint: purposeHint.slice(0, 140),
        matchedAlias
    };
}

/**
 * Extracts structured financial JSON from digital banking receipt text
 * (e.g. Sepino, Melli, Mellat, Sepah, Saderat, Blu, Paya/Satna copy-paste or OCR output).
 */
export function parseDepositReceiptText(rawText, replyOrCaption = '', aliases = null) {
    const text = normalizePersianText(rawText);
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    // Amount extraction (prioritize explicit مبلغ line, otherwise largest ریال/تومان value)
    let amountRial = 0;
    const amtLineMatch = text.match(/مبلغ\s*[:：]?\s*([\d,]+)\s*(ریال|تومان|تومن)?/);
    if (amtLineMatch) {
        amountRial = parseAmountRial(`${amtLineMatch[1]} ${amtLineMatch[2] || 'ریال'}`);
    } else {
        const fallbackAmt = text.match(/([\d,]{5,18})\s*(ریال|تومان|تومن)/);
        if (fallbackAmt) {
            amountRial = parseAmountRial(`${fallbackAmt[1]} ${fallbackAmt[2]}`);
        }
    }

    // Tracking number (شماره پیگیری / کد پیگیری / کد مرجع / شماره ارجاع)
    let trackingCode = '';
    const trkMatch = text.match(/(?:شماره\s*پیگیری|کد\s*پیگیری|کد\s*مرجع|شماره\s*ارجاع|ارجاع|رهگیری)\s*[:：]?\s*([\dA-Za-z-]{4,32})/);
    if (trkMatch) trackingCode = trkMatch[1].trim();

    // Date & Time
    const dateRes = parseAndValidateJalaliDate(text);
    const timeMatch = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/);
    const timeStr = timeMatch ? `${timeMatch[1].padStart(2, '0')}:${timeMatch[2]}${timeMatch[3] ? ':' + timeMatch[3] : ''}` : '';

    // IBANs (origin / destination) — supports masked Sepino formats too!
    const ibanMatches = text.match(/IR[\d*]{2}(?:[-\s]?[\d*]{4}){5}[-\s]?[\d*]{2}/gi) || [];
    const destinationIbanRaw = ibanMatches.length >= 2 ? ibanMatches[1] : (ibanMatches[0] || '');
    const originIbanRaw = ibanMatches.length >= 2 ? ibanMatches[0] : '';
    const destIbanInfo = validateIranIban(destinationIbanRaw);

    // Payer & Recipient names inside receipt body
    let payerName = '';
    let recipientName = '';
    const payerMatch = text.match(/(?:نام\s*واریز\s*کننده|واریز\s*کننده|از\s*حساب|مبدا)\s*[:：]?\s*([^\n]{2,60})/);
    if (payerMatch && !/^IR[\d*]/i.test(payerMatch[1].trim())) payerName = payerMatch[1].trim();
    const recMatch = text.match(/(?:نام\s*گیرنده|گیرنده|ذینفع|به\s*نام|مقصد)\s*[:：]?\s*([^\n]{2,60})/);
    if (recMatch && !/^IR[\d*]/i.test(recMatch[1].trim())) {
        // Skip header-only line "مقصد:" where actual name sits on next line
        const val = recMatch[1].trim();
        if (val.length >= 2) recipientName = val;
    }
    if (!recipientName) {
        const destIdx = lines.findIndex(l => /^مقصد\s*[:：]?$/.test(l));
        if (destIdx >= 0 && lines[destIdx + 1] && !/^IR[\d*]/i.test(lines[destIdx + 1])) {
            recipientName = lines[destIdx + 1];
        }
    }

    // Purpose inside receipt body
    let bodyPurpose = '';
    const pMatch = text.match(/(?:بابت|شرح)\s*[:：]?\s*([^\n]{2,120})/);
    if (pMatch) bodyPurpose = pMatch[1].trim();

    // Transfer type
    let transferMethod = 'نامشخص';
    if (/پایا/.test(text)) transferMethod = 'پایا';
    else if (/ساتنا/.test(text)) transferMethod = 'ساتنا';
    else if (/پل/.test(text)) transferMethod = 'پل';
    else if (/کارت\s*به\s*کارت/.test(text)) transferMethod = 'کارت به کارت';
    else if (/داخلی|انتقال/.test(text)) transferMethod = 'انتقال بانکی';
    else if (/خرید|پوز|رسید\s*مشتری/.test(text)) transferMethod = 'پوز بانکی';

    const routing = parseReplyRoutingHint(replyOrCaption, aliases);
    const bankName = detectBankName(`${text} ${routing.destinationHint}`, destIbanInfo.normalized);
    const fingerprint = computeReceiptFingerprint({
        trackingCode,
        amountRial,
        dateJalali: dateRes.normalized
    });

    // Confidence heuristic based on parsed structured signals (never inflated artificially)
    let score = 0;
    if (amountRial > 0) score += 0.40;
    if (trackingCode) score += 0.25;
    if (dateRes.valid) score += 0.15;
    if (destIbanInfo.normalized) score += 0.10;
    if (routing.matchedAlias || routing.payerHint) score += 0.10;
    const confidence = Math.round(Math.min(0.99, score) * 100) / 100;

    return {
        docType: 'digital_receipt',
        amountRial,
        dateJalali: dateRes.normalized,
        dateValid: dateRes.valid,
        time: timeStr,
        trackingCode,
        bankName,
        transferMethod,
        originIban: originIbanRaw.replace(/\s+/g, ''),
        destinationIban: destIbanInfo.normalized || destinationIbanRaw.replace(/\s+/g, ''),
        destinationIbanValid: Boolean(destIbanInfo.valid),
        destinationIbanMasked: Boolean(destIbanInfo.masked),
        payerName: routing.payerHint || payerName,
        recipientName: routing.matchedAlias?.targetName || routing.destinationHint || recipientName,
        matchedAlias: routing.matchedAlias,
        purpose: routing.purposeHint || bodyPurpose,
        fingerprint,
        confidence
    };
}

export function getInstalledTinyOcrBundle() {
    const manifestPath = path.join(TINYOCR_DIR, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
        return {
            installed: false,
            installPath: 'models/ocr/tinyocr',
            version: null,
            models: [],
            totalSizeMB: 0
        };
    }
    try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const onnxFiles = fs.readdirSync(TINYOCR_DIR)
            .filter(f => f.endsWith('.onnx'))
            .map(f => {
                const full = path.join(TINYOCR_DIR, f);
                const st = fs.statSync(full);
                return {
                    name: f,
                    sizeMB: Math.round((st.size / (1024 * 1024)) * 10) / 10
                };
            });
        const totalSizeMB = Math.round(onnxFiles.reduce((s, x) => s + x.sizeMB, 0) * 10) / 10;
        let styleProfile = null;
        const stylePath = path.join(TINYOCR_DIR, 'handwriting_style_profile.json');
        if (fs.existsSync(stylePath)) {
            try {
                styleProfile = JSON.parse(fs.readFileSync(stylePath, 'utf8'));
            } catch {
                styleProfile = null;
            }
        }
        const hasHandwrittenModel = onnxFiles.some(f => f.name === 'rec_handwritten.onnx');
        const hasDigitsModel = onnxFiles.some(f => f.name === 'rec_digits_hoda.onnx');
        const hasDetectorModel = onnxFiles.some(f => f.name === 'det_craft.onnx');
        const hasTrocrModel =
            onnxFiles.some(f => f.name === 'trocr_encoder.onnx') &&
            onnxFiles.some(f => f.name === 'trocr_decoder.onnx');
        return {
            installed: onnxFiles.length > 0,
            installPath: 'models/ocr/tinyocr',
            version: String(manifest.version || '1.0.0'),
            trainedAt: manifest.trainedAt || null,
            sampleCount: Number(manifest.sampleCount || 0),
            supportedDomains: Array.isArray(manifest.supportedDomains) ? manifest.supportedDomains : ['sayadi_cheque'],
            hasHandwrittenModel,
            hasDigitsModel,
            hasDetectorModel,
            hasTrocrModel,
            styleProfile,
            sourceZipSha256: manifest.sourceZipSha256 || null,
            installedFrom: manifest.installedFrom || null,
            models: onnxFiles,
            totalSizeMB
        };
    } catch {
        return {
            installed: false,
            installPath: 'models/ocr/tinyocr',
            version: null,
            models: [],
            totalSizeMB: 0
        };
    }
}

export function getBundleSearchCandidates() {
    return [
        path.join(OCR_MODELS_ROOT, 'delkam-tinyocr-fa.zip'),
        path.join(OCR_MODELS_ROOT, 'inbox', 'delkam-tinyocr-fa.zip'),
        path.join(ROOT_DIR, 'delkam-tinyocr-fa.zip'),
        path.join(ROOT_DIR, 'colab', 'delkam-tinyocr-fa.zip'),
        path.join(ROOT_DIR, 'downloads', 'delkam-tinyocr-fa.zip')
    ];
}

export function findPendingBundleZip() {
    const candidates = getBundleSearchCandidates();
    let newest = null;
    for (const fullPath of candidates) {
        try {
            if (!fs.existsSync(fullPath)) continue;
            const st = fs.statSync(fullPath);
            if (!st.isFile() || st.size === 0 || st.size > MAX_BUNDLE_ZIP_BYTES) continue;
            if (!newest || st.mtimeMs > newest.mtimeMs) {
                newest = { fullPath, sizeBytes: st.size, mtimeMs: st.mtimeMs };
            }
        } catch {
            // ignore inaccessible path
        }
    }
    if (!newest) return null;
    const buf = fs.readFileSync(newest.fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const relPath = path.relative(ROOT_DIR, newest.fullPath).replace(/\\/g, '/');
    const installed = getInstalledTinyOcrBundle();
    return {
        fullPath: newest.fullPath,
        relPath,
        sizeMB: Math.round((newest.sizeBytes / (1024 * 1024)) * 100) / 100,
        mtimeIso: new Date(newest.mtimeMs).toISOString(),
        sha256,
        isNewer: !installed.installed || installed.sourceZipSha256 !== sha256
    };
}

export function countFeedbackLines() {
    try {
        if (!fs.existsSync(OCR_FEEDBACK_LABELS_FILE)) return 0;
        const content = fs.readFileSync(OCR_FEEDBACK_LABELS_FILE, 'utf8');
        return content.split(/\r?\n/).filter(l => l.trim().length > 0).length;
    } catch {
        return 0;
    }
}

let _cachedHelpersProbe = { at: 0, value: null };

function getConfiguredMaxThreads(settingsOverride = null) {
    const settings = settingsOverride || loadOcrStore().settings;
    const fromSettings = parseInt(String(settings?.maxThreads ?? ''), 10);
    const fromEnv = parseInt(String(process.env.TINYOCR_MAX_THREADS || ''), 10);
    const raw = Number.isFinite(fromEnv) ? fromEnv : (Number.isFinite(fromSettings) ? fromSettings : 2);
    return Math.max(1, Math.min(4, raw));
}

export function resolveEffectiveEngines(settingsOverride = null) {
    const settings = settingsOverride || loadOcrStore().settings;
    if (settings?.engineMode === 'single') {
        const one = String(settings.selectedSingleEngine || 'bina-printed');
        return ALLOWED_SINGLE_ENGINE_IDS.has(one) ? [one] : ['bina-printed'];
    }
    const list = Array.isArray(settings?.enabledEngines)
        ? [...new Set(settings.enabledEngines.map(String).filter(id => ALLOWED_ENGINE_IDS.has(id)))]
        : [];
    return list.length > 0 ? list : [...DEFAULT_OCR_SETTINGS.enabledEngines];
}

export function buildAvailableEnginesList(bundle, helpers) {
    const hasOrt = Boolean(helpers?.onnxruntime);
    const installedMap = {
        'bina-printed': Boolean(hasOrt && helpers?.binaPrinted),
        'bina-numeric': Boolean(hasOrt && helpers?.binaNumeric),
        'bina-body': Boolean(hasOrt && helpers?.binaBody),
        'bina-degraded': Boolean(hasOrt && helpers?.binaDegraded),
        'ketab-ocr': Boolean(hasOrt && helpers?.ketabOcr),
        crnn: Boolean(bundle?.hasHandwrittenModel),
        'digits-hoda': Boolean(bundle?.hasDigitsModel),
        craft: Boolean(bundle?.hasDetectorModel),
        trocr: Boolean(bundle?.hasTrocrModel)
    };
    return OCR_ENGINE_CATALOG.map(item => ({
        ...item,
        installed: installedMap[item.id] || false
    }));
}

export async function installOfflineOcrHelpers({ force = false } = {}) {
    const scriptPath = path.join(ROOT_DIR, 'scripts', 'install-ocr-helpers.mjs');
    if (!fs.existsSync(scriptPath)) {
        throw new Error('اسکریپت نصب موتورهای کمکی یافت نشد.');
    }
    const args = [scriptPath, '--auto'];
    if (force) args.push('--force');
    const { stdout, stderr } = await execFileAsync(process.execPath, args, {
        timeout: 300_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        cwd: ROOT_DIR
    });
    const combinedLog = `${stdout || ''}\n${stderr || ''}`.trim();
    const helpers = await probeOfflineOcrHelpersAsync({ forceRefresh: true });
    let reason = '';
    if (!helpers.binaReady && !helpers.ketabOcr) {
        if (!helpers.pythonFound || /Python 3\.10\+ not found/i.test(combinedLog)) {
            reason = 'پایتون ۳.۱۰ یا بالاتر روی سرور (در مسیر سرویس) پیدا نشد. لطفاً Python 3.10+ را با گزینه Add to PATH برای All Users نصب کنید.';
        } else if (/pip install warning/i.test(combinedLog) && !helpers.onnxruntime) {
            reason = 'پایتون روی سرور پیدا شد اما دانلود پکیج‌ها از PyPI (pip) ناموفق بود. دسترسی اینترنت/پروکسی سرور را بررسی کنید.';
        } else if (/download failed|warmup failed/i.test(combinedLog)) {
            reason = 'پایتون و کتابخانه‌ها نصب شدند اما دانلود مدل‌ها از HuggingFace (حتی از آینه hf-mirror.com) توسط شبکه/فایروال سرور مسدود یا قطع شد.';
        }
    }
    return {
        ok: true,
        log: combinedLog.slice(-3500),
        reason,
        helpers
    };
}

function getPythonCandidates() {
    if (process.platform !== 'win32') {
        return [
            { cmd: 'python3', prefixArgs: [] },
            { cmd: 'python', prefixArgs: [] }
        ];
    }
    const candidates = [
        { cmd: 'python', prefixArgs: [] },
        { cmd: 'py', prefixArgs: ['-3'] }
    ];
    const seen = new Set();
    const addExe = (exePath) => {
        if (!exePath) return;
        const norm = path.normalize(exePath);
        const key = norm.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        try {
            if (fs.existsSync(norm)) {
                candidates.push({ cmd: norm, prefixArgs: [] });
            }
        } catch {
            // ignore inaccessible path
        }
    };
    const scanDirs = [
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python'),
        path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'Programs', 'Python'),
        'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python',
        process.env.ProgramFiles || 'C:\\Program Files',
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        'C:\\'
    ].filter(Boolean);
    for (const base of scanDirs) {
        try {
            if (!fs.existsSync(base)) continue;
            for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
                if (!entry.isDirectory() || !/^python/i.test(entry.name)) continue;
                addExe(path.join(base, entry.name, 'python.exe'));
            }
        } catch {
            // ignore permission errors
        }
    }
    return candidates;
}

export function probeOfflineOcrHelpers({ forceRefresh = false } = {}) {
    const now = Date.now();
    if (!forceRefresh && _cachedHelpersProbe.value && (now - _cachedHelpersProbe.at) < 60_000) {
        return _cachedHelpersProbe.value;
    }
    const fallback = {
        pythonFound: false,
        pythonCmd: null,
        onnxruntime: false,
        opencv: false,
        ketabOcr: false,
        ketabCachePresent: false,
        binaDirPresent: false,
        binaPrinted: false,
        binaNumeric: false,
        binaBody: false,
        binaDegraded: false,
        binaReady: false,
        layoutAnchorsPresent: false,
        layoutModelPresent: false,
        layoutDetectorReady: false,
        lowRamMode: true,
        maxThreads: getConfiguredMaxThreads()
    };
    const runnerPath = path.join(ROOT_DIR, 'scripts', 'tinyocr-runner.py');
    if (!fs.existsSync(runnerPath)) {
        _cachedHelpersProbe = { at: now, value: fallback };
        return fallback;
    }
    // Kick async refresh in background without blocking sync status endpoint
    const pyCandidates = getPythonCandidates();
    (async () => {
        for (const py of pyCandidates) {
            try {
                const { stdout } = await execFileAsync(py.cmd, [
                    ...py.prefixArgs,
                    runnerPath,
                    '--probe-helpers',
                    '--model-dir', TINYOCR_DIR
                ], { timeout: 6_000, windowsHide: true, maxBuffer: 256 * 1024 });
                const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
                const parsed = JSON.parse(lines[lines.length - 1] || '{}');
                if (parsed?.success) {
                    _cachedHelpersProbe = {
                        at: Date.now(),
                        value: {
                            ...fallback,
                            ...parsed,
                            pythonFound: true,
                            pythonCmd: py.prefixArgs.length ? `${py.cmd} ${py.prefixArgs.join(' ')}` : py.cmd,
                            maxThreads: getConfiguredMaxThreads()
                        }
                    };
                    return;
                }
            } catch {
                // try next python binary
            }
        }
        _cachedHelpersProbe = { at: Date.now(), value: fallback };
    })().catch(() => {});
    return _cachedHelpersProbe.value || fallback;
}

export async function probeOfflineOcrHelpersAsync({ forceRefresh = false } = {}) {
    const now = Date.now();
    if (!forceRefresh && _cachedHelpersProbe.value && (now - _cachedHelpersProbe.at) < 60_000) {
        return _cachedHelpersProbe.value;
    }
    const fallback = {
        pythonFound: false,
        pythonCmd: null,
        onnxruntime: false,
        opencv: false,
        ketabOcr: false,
        ketabCachePresent: false,
        binaDirPresent: false,
        binaPrinted: false,
        binaNumeric: false,
        binaBody: false,
        binaDegraded: false,
        binaReady: false,
        layoutAnchorsPresent: false,
        layoutModelPresent: false,
        layoutDetectorReady: false,
        lowRamMode: true,
        maxThreads: getConfiguredMaxThreads()
    };
    const runnerPath = path.join(ROOT_DIR, 'scripts', 'tinyocr-runner.py');
    if (!fs.existsSync(runnerPath)) {
        _cachedHelpersProbe = { at: now, value: fallback };
        return fallback;
    }
    const pyCandidates = getPythonCandidates();
    for (const py of pyCandidates) {
        try {
            const { stdout } = await execFileAsync(py.cmd, [
                ...py.prefixArgs,
                runnerPath,
                '--probe-helpers',
                '--model-dir', TINYOCR_DIR
            ], { timeout: 6_000, windowsHide: true, maxBuffer: 256 * 1024 });
            const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
            const parsed = JSON.parse(lines[lines.length - 1] || '{}');
            if (parsed?.success) {
                const value = {
                    ...fallback,
                    ...parsed,
                    pythonFound: true,
                    pythonCmd: py.prefixArgs.length ? `${py.cmd} ${py.prefixArgs.join(' ')}` : py.cmd,
                    maxThreads: getConfiguredMaxThreads()
                };
                _cachedHelpersProbe = { at: Date.now(), value };
                return value;
            }
        } catch {
            // try next python binary
        }
    }
    _cachedHelpersProbe = { at: Date.now(), value: fallback };
    return fallback;
}

export function getOfflineOcrStatus() {
    const store = loadOcrStore();
    const bundle = getInstalledTinyOcrBundle();
    const helpers = probeOfflineOcrHelpers();
    const pendingRaw = findPendingBundleZip();
    const pendingBundle = pendingRaw
        ? {
            path: pendingRaw.relPath,
            sizeMB: pendingRaw.sizeMB,
            mtimeIso: pendingRaw.mtimeIso,
            sha256: pendingRaw.sha256.slice(0, 12),
            isNewer: pendingRaw.isNewer
        }
        : null;
    const feedbackCount = countFeedbackLines();
    store.feedbackCount = feedbackCount;

    const pendingCount = store.depositQueue.filter(i => i.status === 'draft' || i.status === 'needs_review').length;
    const duplicateCount = store.depositQueue.filter(i => i.status === 'duplicate').length;
    const postedCount = store.depositQueue.filter(i => i.status === 'approved' || i.status === 'auto_posted').length;

    return {
        offlineOnly: true,
        lowRamMode: true,
        maxThreads: getConfiguredMaxThreads(store.settings),
        activeEngines: resolveEffectiveEngines(store.settings),
        availableEngines: buildAvailableEnginesList(bundle, helpers),
        helpers,
        bundle,
        pendingBundle,
        bundleDropPath: 'models/ocr/delkam-tinyocr-fa.zip',
        feedbackCount,
        readyForRetrain: feedbackCount >= 50,
        settings: store.settings,
        queueStats: {
            total: store.depositQueue.length,
            pending: pendingCount,
            posted: postedCount,
            duplicate: duplicateCount
        },
        lastBaleSyncAt: store.lastBaleSyncAt,
        sayadiZones: SAYADI_CHEQUE_ZONES
    };
}

function decodeBase64Image(rawBase64) {
    const str = String(rawBase64 || '').trim();
    if (!str) return null;
    const m = str.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
    const mimeType = m ? m[1].toLowerCase() : 'image/jpeg';
    const payload = m ? m[2] : str;
    if (payload.length > Math.ceil(MAX_OCR_IMAGE_BYTES * 1.4)) {
        throw new Error('حجم تصویر بیش از حد مجاز (۱۵ مگابایت) است.');
    }
    const buffer = Buffer.from(payload, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_OCR_IMAGE_BYTES) {
        throw new Error('تصویر نامعتبر یا بیش از حد بزرگ است.');
    }
    const extMap = {
        'image/jpeg': '.jpg',
        'image/jpg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'image/bmp': '.bmp'
    };
    const ext = extMap[mimeType] || '.jpg';
    return { buffer, mimeType, ext };
}

/**
 * Persists an accountant-verified image (or cropped field) + ground truth label
 * locally inside models/ocr/feedback/ for Google Colab incremental fine-tuning.
 */
export function recordTrainingFeedback({
    imageBase64 = '',
    docType = 'sayadi_cheque',
    fieldKey = 'full',
    predictedText = '',
    correctedText = '',
    actor = '',
    modelVersion = ''
} = {}) {
    ensureDirs();
    const safeDocType = ['sayadi_cheque', 'digital_receipt', 'pos_thermal', 'handwritten_slip'].includes(docType)
        ? docType
        : 'sayadi_cheque';
    const safeFieldKey = String(fieldKey || 'full').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'full';
    const cleanCorrected = String(correctedText || '').trim().slice(0, 500);
    if (!cleanCorrected) {
        return { saved: false, reason: 'empty_corrected_text' };
    }

    let imageFile = '';
    if (imageBase64) {
        const decoded = decodeBase64Image(imageBase64);
        if (decoded && ALLOWED_IMAGE_EXTS.has(decoded.ext)) {
            const hash = crypto.createHash('sha256').update(decoded.buffer).digest('hex').slice(0, 12);
            imageFile = `${safeDocType}_${safeFieldKey}_${Date.now()}_${hash}${decoded.ext}`;
            const fullPath = path.join(OCR_FEEDBACK_IMAGES_DIR, imageFile);
            if (isConfined(OCR_FEEDBACK_IMAGES_DIR, fullPath)) {
                fs.writeFileSync(fullPath, decoded.buffer);
            }
        }
    }

    const entry = {
        id: `fb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        createdAt: new Date().toISOString(),
        docType: safeDocType,
        fieldKey: safeFieldKey,
        imageFile: imageFile ? `images/${imageFile}` : '',
        predictedText: String(predictedText || '').trim().slice(0, 500),
        correctedText: cleanCorrected,
        modelVersion: String(modelVersion || getInstalledTinyOcrBundle().version || 'untrained'),
        actor: String(actor || '').slice(0, 80)
    };

    fs.appendFileSync(OCR_FEEDBACK_LABELS_FILE, JSON.stringify(entry) + '\n', 'utf8');
    const store = loadOcrStore();
    store.feedbackCount = countFeedbackLines();
    saveOcrStore();
    return { saved: true, id: entry.id, feedbackCount: store.feedbackCount };
}

/**
 * Packages models/ocr/feedback/ into a ready-to-upload ZIP for Google Colab re-tuning.
 */
export function buildFeedbackExportZipBuffer() {
    ensureDirs();
    const zip = new AdmZip();
    const readme = [
        'Delkam Offline TinyOCR Feedback Dataset',
        '=======================================',
        'Upload this ZIP to Google Drive and run colab/Delkam_TinyOCR_Persian_Training.ipynb',
        'to incrementally fine-tune the INT8 ONNX models on verified accountant corrections.',
        '',
        'Files:',
        '- labels.jsonl : UTF-8 JSON lines containing correctedText, docType, fieldKey, imageFile',
        '- images/      : Verified image crops captured during accountant review'
    ].join('\n');
    zip.addFile('README.txt', Buffer.from(readme, 'utf8'));

    if (fs.existsSync(OCR_FEEDBACK_LABELS_FILE)) {
        zip.addFile('labels.jsonl', fs.readFileSync(OCR_FEEDBACK_LABELS_FILE));
    } else {
        zip.addFile('labels.jsonl', Buffer.from('', 'utf8'));
    }

    if (fs.existsSync(OCR_FEEDBACK_IMAGES_DIR)) {
        const files = fs.readdirSync(OCR_FEEDBACK_IMAGES_DIR);
        for (const name of files.slice(0, 5000)) {
            if (name.includes('..') || name.includes('/') || name.includes('\\')) continue;
            const full = path.join(OCR_FEEDBACK_IMAGES_DIR, name);
            if (!isConfined(OCR_FEEDBACK_IMAGES_DIR, full)) continue;
            try {
                if (fs.statSync(full).isFile()) {
                    zip.addFile(`images/${name}`, fs.readFileSync(full));
                }
            } catch {
                // skip unreadable file
            }
        }
    }

    return zip.toBuffer();
}

/**
 * Safely installs a Colab-produced delkam-tinyocr-fa.zip bundle into models/ocr/tinyocr/
 * with strict zip-slip, extension allowlist, and zip-bomb checks.
 */
export function installTinyOcrBundleZip(zipBuffer, { sourceZipSha256 = '', sourceZipPath = '' } = {}) {
    if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length === 0) {
        throw new Error('فایل ZIP مدل نامعتبر یا خالی است.');
    }
    if (zipBuffer.length > MAX_BUNDLE_ZIP_BYTES) {
        throw new Error('حجم فایل بسته مدل بیش از حد مجاز (۶۰۰ مگابایت) است.');
    }
    ensureDirs();

    const zip = new AdmZip(zipBuffer);
    const entries = zip.getEntries();
    let totalBytes = 0;
    let hasOnnx = false;
    let hasManifest = false;

    const stagingDir = path.join(OCR_MODELS_ROOT, `tinyocr-staging-${Date.now()}`);
    fs.mkdirSync(stagingDir, { recursive: true });
    try {
        for (const entry of entries) {
            if (entry.isDirectory) continue;
            const rawName = String(entry.entryName || '').replace(/\\/g, '/').replace(/^\/+/, '');
            if (!rawName || rawName.includes('..') || /^[a-zA-Z]:/.test(rawName)) {
                throw new Error('مسیر ناامن داخل فایل ZIP مدل شناسایی شد.');
            }
            const baseName = path.posix.basename(rawName);
            const ext = path.posix.extname(baseName).toLowerCase();
            if (!ALLOWED_BUNDLE_EXTS.has(ext)) continue;

            const data = entry.getData();
            totalBytes += data.length;
            if (totalBytes > MAX_BUNDLE_EXTRACTED_BYTES) {
                throw new Error('حجم استخراج‌شده بسته مدل بیش از حد مجاز است.');
            }
            const targetPath = path.join(stagingDir, baseName);
            if (!isConfined(stagingDir, targetPath)) {
                throw new Error('خروج مسیر فایل از پوشه مجاز مدل.');
            }
            fs.writeFileSync(targetPath, data);
            if (ext === '.onnx') hasOnnx = true;
            if (baseName.toLowerCase() === 'manifest.json') hasManifest = true;
        }

        if (!hasOnnx) {
            throw new Error('هیچ فایل مدل ONNX داخل ZIP یافت نشد.');
        }

        const effectiveSha = sourceZipSha256 || crypto.createHash('sha256').update(zipBuffer).digest('hex');
        const manifestFile = path.join(stagingDir, 'manifest.json');
        let manifestObj = {
            version: `custom-${new Date().toISOString().slice(0, 10)}`,
            trainedAt: new Date().toISOString(),
            sampleCount: 0
        };
        if (hasManifest && fs.existsSync(manifestFile)) {
            try {
                manifestObj = { ...manifestObj, ...JSON.parse(fs.readFileSync(manifestFile, 'utf8')) };
            } catch {
                // fall back to default manifestObj
            }
        }
        manifestObj.sourceZipSha256 = effectiveSha;
        manifestObj.installedFrom = sourceZipPath || 'browser_upload';
        manifestObj.installedAt = new Date().toISOString();
        fs.writeFileSync(manifestFile, JSON.stringify(manifestObj, null, 2), 'utf8');

        // Atomic swap into models/ocr/tinyocr
        const backupDir = path.join(OCR_MODELS_ROOT, `tinyocr-old-${Date.now()}`);
        if (fs.existsSync(TINYOCR_DIR)) {
            fs.renameSync(TINYOCR_DIR, backupDir);
        }
        fs.renameSync(stagingDir, TINYOCR_DIR);
        if (fs.existsSync(backupDir)) {
            try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
        }

        return getInstalledTinyOcrBundle();
    } catch (err) {
        try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
        throw err;
    }
}

/**
 * Automatically finds and atomically installs delkam-tinyocr-fa.zip if a newer
 * copy is placed in models/ocr/, models/ocr/inbox/, project root, colab/, or downloads/.
 */
export function autoInstallTinyOcrBundleIfPresent({ force = false } = {}) {
    ensureDirs();
    const pending = findPendingBundleZip();
    if (!pending) {
        return {
            found: false,
            installed: false,
            alreadyInstalled: false,
            bundle: getInstalledTinyOcrBundle()
        };
    }
    if (!force && !pending.isNewer) {
        return {
            found: true,
            installed: false,
            alreadyInstalled: true,
            zipPath: pending.relPath,
            bundle: getInstalledTinyOcrBundle()
        };
    }
    const zipBuffer = fs.readFileSync(pending.fullPath);
    const bundle = installTinyOcrBundleZip(zipBuffer, {
        sourceZipSha256: pending.sha256,
        sourceZipPath: pending.relPath
    });
    return {
        found: true,
        installed: true,
        alreadyInstalled: false,
        zipPath: pending.relPath,
        bundle
    };
}

async function tryRunLocalTinyOcrPython(imagePath, mode = 'receipt') {
    const bundle = getInstalledTinyOcrBundle();
    const helpers = await probeOfflineOcrHelpersAsync();
    const helpersReady = Boolean(helpers.onnxruntime && (helpers.ketabOcr || helpers.binaReady));
    if (!bundle.installed && !helpersReady) return null;
    const runnerPath = path.join(ROOT_DIR, 'scripts', 'tinyocr-runner.py');
    if (!fs.existsSync(runnerPath)) return null;

    const settings = getOcrSettings();
    const effectiveEngines = resolveEffectiveEngines(settings);
    const maxThreads = String(getConfiguredMaxThreads(settings));
    const timeoutMs = effectiveEngines.includes('trocr') && bundle.hasTrocrModel ? 90_000 : 45_000;
    const pyCandidates = getPythonCandidates();
    for (const py of pyCandidates) {
        try {
            const { stdout } = await execFileAsync(py.cmd, [
                ...py.prefixArgs,
                runnerPath,
                '--image', imagePath,
                '--model-dir', TINYOCR_DIR,
                '--mode', mode,
                '--engines', effectiveEngines.join(','),
                '--max-threads', maxThreads
            ], {
                timeout: timeoutMs,
                windowsHide: true,
                maxBuffer: 4 * 1024 * 1024,
                env: {
                    ...process.env,
                    HF_HUB_OFFLINE: '1',
                    TRANSFORMERS_OFFLINE: '1',
                    TINYOCR_MAX_THREADS: maxThreads,
                    OMP_NUM_THREADS: maxThreads,
                    OPENBLAS_NUM_THREADS: maxThreads,
                    MKL_NUM_THREADS: maxThreads
                }
            });
            const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
            const parsed = JSON.parse(lines[lines.length - 1] || '{}');
            if (parsed?.success) return parsed;
        } catch {
            // try next python binary
        }
    }
    return null;
}

/**
 * Offline Sayadi purple cheque scanner.
 * Priority: 6 visual printed/handwritten zones FIRST; QR is strictly last-resort fallback.
 */
export async function scanSayadiChequeOffline({
    imageBase64 = '',
    clientOcrText = '',
    qrFallbackText = '',
    useQrFallback = false
} = {}) {
    const settings = getOcrSettings();
    const store = loadOcrStore();

    let engine = 'needs-model';
    let rawText = normalizePersianText(clientOcrText || '');
    let fields = {
        serial: '',
        sayadiId: '',
        dueDate: '',
        amountRial: 0,
        iban: '',
        accountNo: '',
        bankName: '',
        signaturePresent: null
    };
    let fieldConfidences = {
        serial: 0,
        sayadiId: 0,
        dueDate: 0,
        amountRial: 0,
        iban: 0,
        signature: 0
    };
    let qrFallbackUsed = false;

    const bundle = getInstalledTinyOcrBundle();
    // 1) Optional ultra-strong local VLM (Qwen2.5-VL / Gemma 3 via offline Ollama)
    if (imageBase64 && settings.localVlmEnabled) {
        const vlmRes = await extractDocumentWithLocalVlm({ imageBase64, docType: 'sayadi_cheque' });
        if (vlmRes?.json && typeof vlmRes.json === 'object') {
            engine = `local-vlm:${vlmRes.model}`;
            const j = vlmRes.json;
            if (j.rawText) rawText = normalizePersianText(`${rawText}\n${j.rawText}`);
            if (j.serial) {
                fields.serial = normalizeDigits(String(j.serial)).replace(/\s+/g, '');
                fieldConfidences.serial = 0.89;
            }
            if (j.sayadiId) {
                fields.sayadiId = normalizeDigits(String(j.sayadiId)).replace(/\D/g, '').slice(0, 16);
                fieldConfidences.sayadiId = 0.88;
            }
            if (j.dueDate) {
                const dt = parseAndValidateJalaliDate(String(j.dueDate));
                if (dt.valid) {
                    fields.dueDate = dt.normalized;
                    fieldConfidences.dueDate = 0.88;
                } else {
                    fields.dueDate = normalizeDigits(String(j.dueDate));
                    fieldConfidences.dueDate = 0.60;
                }
            }
            if (j.amountRial !== undefined && j.amountRial !== null) {
                const amt = Number(normalizeDigits(String(j.amountRial)).replace(/[^\d]/g, ''));
                if (Number.isFinite(amt) && amt > 0) {
                    fields.amountRial = amt;
                    fieldConfidences.amountRial = 0.88;
                }
            }
            if (j.iban) {
                fields.iban = normalizeDigits(String(j.iban)).replace(/[\s-]/g, '').toUpperCase();
                fieldConfidences.iban = 0.86;
            }
            if (j.accountNo) fields.accountNo = normalizeDigits(String(j.accountNo)).trim();
            if (j.bankName) fields.bankName = normalizePersianText(String(j.bankName));
        }
    }

    // 2) Fast offline Native Persian ensemble (Bina-0.4-Rizeh INT4 + ketab-ocr + Colab CRNN/TrOCR/Hoda digits)
    let tempImgPath = '';
    let ensembleMeta = {
        ensembleEngines: [],
        usedHelpers: null,
        lowRamMode: true,
        maxThreads: getConfiguredMaxThreads(),
        agreementCount: 0,
        detectedLayout: null
    };
    const helpersStatus = await probeOfflineOcrHelpersAsync();
    const helpersReady = Boolean(helpersStatus.onnxruntime && (helpersStatus.ketabOcr || helpersStatus.binaReady));
    try {
        if (imageBase64 && (bundle.installed || helpersReady) && (engine === 'needs-model' || !fields.sayadiId || !fields.amountRial)) {
            const decoded = decodeBase64Image(imageBase64);
            if (decoded) {
                tempImgPath = path.join(ROOT_DIR, 'data', `tmp-ocr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${decoded.ext}`);
                fs.writeFileSync(tempImgPath, decoded.buffer);
                const pyRes = await tryRunLocalTinyOcrPython(tempImgPath, 'sayadi_cheque');
                if (pyRes?.success) {
                    if (engine === 'needs-model') engine = pyRes.engine || 'tinyocr-onnx';
                    ensembleMeta = {
                        ensembleEngines: Array.isArray(pyRes.ensembleEngines) ? pyRes.ensembleEngines : [],
                        usedHelpers: pyRes.usedHelpers || null,
                        lowRamMode: pyRes.lowRamMode !== false,
                        maxThreads: Number(pyRes.maxThreads || getConfiguredMaxThreads()),
                        agreementCount: Number(pyRes.agreementCount || 0),
                        detectedLayout: pyRes.detectedLayout || null
                    };
                    if (pyRes.rawText) rawText = normalizePersianText(`${rawText}\n${pyRes.rawText}`);
                    if (pyRes.fields) {
                        for (const [k, v] of Object.entries(pyRes.fields)) {
                            const empty = fields[k] === '' || fields[k] === 0 || fields[k] === null || fields[k] === undefined;
                            if (empty && v !== '' && v !== 0 && v !== null && v !== undefined) {
                                fields[k] = v;
                            }
                        }
                    }
                    if (pyRes.confidences) {
                        for (const [k, v] of Object.entries(pyRes.confidences)) {
                            if (Number(v) > Number(fieldConfidences[k] || 0)) {
                                fieldConfidences[k] = Number(v);
                            }
                        }
                    }
                }
            }
        }
    } finally {
        if (tempImgPath && fs.existsSync(tempImgPath)) {
            try { fs.unlinkSync(tempImgPath); } catch {}
        }
    }

    // Ensure obviously invalid TinyOCR zone guesses don't block full-image text extraction
    if (fields.sayadiId && !validateSayadiId(fields.sayadiId).valid) {
        fields.sayadiId = '';
        fieldConfidences.sayadiId = 0;
    }
    if (fields.dueDate && !parseAndValidateJalaliDate(fields.dueDate).valid) {
        fields.dueDate = '';
        fieldConfidences.dueDate = 0;
    }
    if (fields.iban && !validateIranIban(fields.iban).valid) {
        fields.iban = '';
        fieldConfidences.iban = 0;
    }
    if (fields.amountRial > 0 && fields.amountRial < 10000) {
        fields.amountRial = 0;
        fieldConfidences.amountRial = 0;
    }

    // Parse FULL-IMAGE visual OCR text (from TinyOCR full-image lines or local multi-pass browser OCR)
    if (rawText) {
        if (engine === 'needs-model') engine = 'local-ocr-text';

        // Normalize Persian/Arabic punctuation so all numeric formats parse reliably
        const textForParse = normalizeDigits(rawText)
            .replace(/[،٬]/g, ',')
            .replace(/[–—−]/g, '-')
            .replace(/[|]/g, '/')
            .replace(/[：]/g, ':');

        // 1) IBAN FIRST (handles OCR confusion 1R/lR -> IR and optional spaces/hyphens)
        if (!fields.iban) {
            const ibanRegex = /(?:IR|1R|lR)(?:[-\s]*\d){24}/gi;
            let match;
            let fallbackIban = '';
            while ((match = ibanRegex.exec(textForParse)) !== null) {
                const candidate = match[0].replace(/[\s-]/g, '').toUpperCase().replace(/^[1L]R/, 'IR');
                if (!fallbackIban) fallbackIban = candidate;
                if (validateIranIban(candidate).valid) {
                    fields.iban = candidate;
                    fieldConfidences.iban = Math.max(fieldConfidences.iban, 0.86);
                    break;
                }
            }
            if (!fields.iban && fallbackIban) {
                fields.iban = fallbackIban;
                fieldConfidences.iban = Math.max(fieldConfidences.iban, 0.70);
            }
        }
        const ibanDigitsOnly = fields.iban ? fields.iban.replace(/\D/g, '') : '';

        // 2) Sayadi 16-digit ID (full-image first! Supports 16 contiguous, 4-4-4-4, AND real Iranian 6-10 e.g. 766903-1412110566)
        if (!fields.sayadiId) {
            const sayadiCandidates = [];
            const pushSayadi = (rawCand, conf) => {
                const digits = rawCand.replace(/\D/g, '');
                if (digits.length !== 16) return;
                if (/^(\d)\1{15}$/.test(digits)) return;
                if (ibanDigitsOnly && ibanDigitsOnly.includes(digits)) return;
                sayadiCandidates.push({ digits, conf });
            };

            // Explicit hyphenated Iranian cheque format (e.g. 766903-1412110566)
            for (const m of textForParse.matchAll(/(?<!\d)(\d{5,8})[-\s]+(\d{8,11})(?!\d)/g)) {
                pushSayadi(m[1] + m[2], 0.86);
            }
            // Grouped 4-4-4-4 format
            for (const m of textForParse.matchAll(/(?<!\d)(\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4})(?!\d)/g)) {
                pushSayadi(m[1], 0.84);
            }
            // Contiguous 16 digits (not part of a 24-digit IBAN)
            for (const m of textForParse.matchAll(/(?<!\d)(\d{16})(?!\d)/g)) {
                pushSayadi(m[1], 0.80);
            }
            // Label-anchored fallback ("صیادی" / "شناسه")
            for (const m of textForParse.matchAll(/(?:شناسه\s*صیادی|صیادی|شناسه)[^\d\n]{0,18}((?:\d[-\s]?){16})/g)) {
                pushSayadi(m[1], 0.82);
            }

            if (sayadiCandidates.length > 0) {
                sayadiCandidates.sort((a, b) => b.conf - a.conf);
                fields.sayadiId = sayadiCandidates[0].digits;
                fieldConfidences.sayadiId = Math.max(fieldConfidences.sayadiId, sayadiCandidates[0].conf);
            }
        }

        // 3) Jalali date (supports /, -, ., \, spaces)
        if (!fields.dueDate) {
            const dateMatches = textForParse.matchAll(/(?<!\d)(1[34]\d{2})\s*[\/\\.\-\s]\s*(0?[1-9]|1[0-2])\s*[\/\\.\-\s]\s*(0?[1-9]|[12]\d|3[01])(?!\d)/g);
            for (const m of dateMatches) {
                const candidate = `${m[1]}/${String(m[2]).padStart(2, '0')}/${String(m[3]).padStart(2, '0')}`;
                const dt = parseAndValidateJalaliDate(candidate);
                if (dt.valid) {
                    fields.dueDate = dt.normalized;
                    fieldConfidences.dueDate = Math.max(fieldConfidences.dueDate, 0.78);
                    break;
                }
            }
        }

        // 4) Serial/series (e.g. 40030/243970 or 3386/123456 — exclude Jalali dates and slash-separated amounts)
        if (!fields.serial) {
            const serRegex = /(?<![\d\/])(\d{3,7})\s*[\/\\]\s*(\d{4,8})(?![\d\/])/g;
            let m;
            while ((m = serRegex.exec(textForParse)) !== null) {
                const left = m[1];
                const right = m[2];
                // Skip anything that looks like a 4-digit year + date fragment
                if (left.length === 4 && /^1[34]\d{2}$/.test(left) && right.length <= 4) continue;
                // Skip if part of Sayadi 16-digit ID
                if (fields.sayadiId && (left + right) === fields.sayadiId) continue;
                // Skip common slash-separated amount suffix like 622/080 or 080/000
                if (left.length === 3 && right.length === 3) continue;
                fields.serial = `${left}/${right}`;
                fieldConfidences.serial = Math.max(fieldConfidences.serial, 0.76);
                break;
            }
            if (!fields.serial) {
                const lblSer = textForParse.match(/(?:سریال|سری)[^\d\n]{0,14}(\d{3,7})\s*[\/\\-\s]\s*(\d{4,8})/);
                if (lblSer) {
                    fields.serial = `${lblSer[1]}/${lblSer[2]}`;
                    fieldConfidences.serial = Math.max(fieldConfidences.serial, 0.74);
                }
            }
        }

        // 5) Amount in Rial (handles explicit مبلغ/ریال, #...# delimiters, and standalone comma/dot/slash formatted amounts)
        if (!fields.amountRial) {
            const parseFormattedAmount = (rawNum, isToman = false) => {
                const cleaned = String(rawNum || '').replace(/[^\d]/g, '');
                if (cleaned.length < 5 || cleaned.length > 15) return 0;
                if (fields.sayadiId && cleaned === fields.sayadiId) return 0;
                if (ibanDigitsOnly && ibanDigitsOnly.includes(cleaned) && cleaned.length >= 8) return 0;
                const val = Number(cleaned);
                if (!Number.isFinite(val) || val < 10000) return 0;
                return Math.round(isToman ? val * 10 : val);
            };

            const amtCandidates = [];
            // Explicit keyword matches
            for (const m of textForParse.matchAll(/مبلغ[^\d\n#\*]{0,20}([\d,.\s\/]{5,22})/g)) {
                const n = parseFormattedAmount(m[1], false);
                if (n >= 100000) amtCandidates.push({ val: n, conf: 0.84, score: 3 });
            }
            for (const m of textForParse.matchAll(/([\d,.\s\/]{5,22})\s*(ریال|تومان|تومن)/g)) {
                const n = parseFormattedAmount(m[1], /تومان|تومن/.test(m[2]));
                if (n >= 100000) amtCandidates.push({ val: n, conf: 0.84, score: 3 });
            }
            // Cheque #...# or *...* handwritten amount box delimiters (very common in Iran!)
            for (const m of textForParse.matchAll(/[#\*]\s*([\d,.\/ ]{6,22})\s*[#\*]?/g)) {
                const n = parseFormattedAmount(m[1], false);
                if (n >= 100000) amtCandidates.push({ val: n, conf: 0.80, score: 2.5 });
            }
            // Standalone thousands-grouped amounts (e.g. 3,622,080,000 | 3.622.080.000 | 3/622/080/000)
            for (const m of textForParse.matchAll(/(?<!\d)(\d{1,3}(?:[,./]\d{3}){2,4})(?!\d)/g)) {
                const n = parseFormattedAmount(m[1], false);
                if (n >= 100000) amtCandidates.push({ val: n, conf: 0.74, score: 2 });
            }
            // Also accept 2-group comma amounts >= 1,000,000 (e.g. 1,500,000)
            for (const m of textForParse.matchAll(/(?<!\d)(\d{1,3}(?:,\d{3}){1,4})(?!\d)/g)) {
                const n = parseFormattedAmount(m[1], false);
                if (n >= 1000000) amtCandidates.push({ val: n, conf: 0.68, score: 1.5 });
            }

            if (amtCandidates.length > 0) {
                amtCandidates.sort((a, b) => (b.score - a.score) || (b.val - a.val));
                fields.amountRial = amtCandidates[0].val;
                fieldConfidences.amountRial = Math.max(fieldConfidences.amountRial, amtCandidates[0].conf);
            }
        }

        // 6) Account Number (explicit label from full-image OCR first)
        if (!fields.accountNo) {
            const accMatch = textForParse.match(/(?:شماره\s*حساب|حساب\s*(?:جاری)?)\s*[:：#\-]?\s*(\d[\d\-]{5,18})/);
            if (accMatch) {
                const accDigits = accMatch[1].replace(/\D/g, '');
                if (accDigits.length >= 6 && accDigits.length <= 18 && accDigits !== fields.sayadiId) {
                    fields.accountNo = accDigits;
                }
            }
        }

        if (!fields.bankName) {
            fields.bankName = detectBankName(rawText, fields.iban);
        }
    }

    // 7) QR STRICTLY LAST-RESORT FALLBACK — ONLY if visual Sayadi ID failed/invalid AND fallback enabled!
    const visualSayadiCheck = validateSayadiId(fields.sayadiId);
    if (
        !visualSayadiCheck.valid &&
        useQrFallback &&
        settings.chequeQrFallbackEnabled &&
        qrFallbackText
    ) {
        const qrNorm = normalizeDigits(qrFallbackText);
        const qrSay = qrNorm.match(/(\d{16})/);
        if (qrSay) {
            fields.sayadiId = qrSay[1];
            fieldConfidences.sayadiId = 0.55; // marked lower so accountant double-checks
            qrFallbackUsed = true;
        }
    }

    const sayadiCheck = validateSayadiId(fields.sayadiId);
    const ibanCheck = validateIranIban(fields.iban);
    const dateCheck = parseAndValidateJalaliDate(fields.dueDate);
    if (!fields.bankName && ibanCheck.bankName) fields.bankName = ibanCheck.bankName;
    if (ibanCheck.valid) {
        fields.iban = ibanCheck.normalized;
        // Derive account number from valid Iranian IBAN BBAN when explicit OCR text didn't capture it
        if (!fields.accountNo && /^IR\d{24}$/.test(fields.iban)) {
            const bbanAccountPart = fields.iban.slice(8); // after IR + check(2) + bank(3) + type(1)
            const refahOrTypePrefixed = bbanAccountPart.match(/^[01]0{4,}([1-9]\d{4,13})$/);
            const derived = refahOrTypePrefixed
                ? refahOrTypePrefixed[1]
                : bbanAccountPart.replace(/^0+/, '');
            if (derived.length >= 5 && derived.length <= 16) {
                fields.accountNo = derived;
            }
        }
    }

    const fingerprint = computeReceiptFingerprint({
        sayadiId: sayadiCheck.normalized,
        serial: fields.serial,
        amountRial: fields.amountRial,
        dateJalali: dateCheck.normalized
    });
    const isDuplicate = Boolean(fingerprint && store.chequeScans.some(s => s.fingerprint === fingerprint));

    const activeScores = [
        fields.serial ? fieldConfidences.serial : 0,
        sayadiCheck.valid ? fieldConfidences.sayadiId : 0,
        dateCheck.valid ? fieldConfidences.dueDate : 0,
        fields.amountRial > 0 ? fieldConfidences.amountRial : 0
    ];
    const overallConfidence = Math.round((activeScores.reduce((a, b) => a + b, 0) / 4) * 100) / 100;
    const autoFinalizeEligible = Boolean(
        settings.chequeMode === 'auto_finalize' &&
        !isDuplicate &&
        !qrFallbackUsed &&
        sayadiCheck.valid &&
        dateCheck.valid &&
        fields.amountRial > 0 &&
        overallConfidence >= settings.chequeAutoThreshold
    );

    const warnings = [];
    if (!bundle.installed && !helpersReady) {
        warnings.push('بسته مدل آفلاین TinyOCR و موتورهای فارسی کمکی (Bina-0.4-Rizeh / ketab-ocr) هنوز نصب نشده‌اند.');
    } else if (!bundle.installed && helpersReady) {
        warnings.push('موتورهای کمکی آفلاین فعال هستند؛ برای دقت حداکثری در دستخط، فایل delkam-tinyocr-fa.zip را نیز نصب کنید.');
    }
    if (!sayadiCheck.valid) warnings.push('شناسه صیادی ۱۶ رقمی با اطمینان خوانده نشد؛ لطفاً دستی کنترل کنید.');
    if (qrFallbackUsed) warnings.push('کد QR فقط به‌عنوان آخرین اولویت استفاده شد؛ حتماً ارقام چاپی بالای چک را بررسی کنید.');
    if (!dateCheck.valid && fields.dueDate) warnings.push('فرمت تاریخ چک نیاز به اصلاح دارد.');
    if (fields.iban && !ibanCheck.valid) warnings.push('چک‌سام شماره شبا (Mod-97) مطابقت نداشت.');
    if (isDuplicate) warnings.push('این چک قبلاً با همین شناسه/سریال و مبلغ اسکن شده است.');

    const effectiveZones = ensembleMeta.detectedLayout?.zones
        ? SAYADI_CHEQUE_ZONES.map((z) => {
            const hit = ensembleMeta.detectedLayout.zones[z.key];
            if (!hit || typeof hit.x !== 'number') return z;
            return { ...z, box: { x: hit.x, y: hit.y, w: hit.w, h: hit.h } };
        })
        : SAYADI_CHEQUE_ZONES;

    return {
        success: true,
        engine,
        modelVersion: bundle.version || null,
        bundleInstalled: bundle.installed,
        scanStrategy: ensembleMeta.ensembleEngines.length > 1 ? 'zone-first-plus-full-ensemble' : 'zone-first-plus-full',
        ensembleEngines: ensembleMeta.ensembleEngines,
        usedHelpers: ensembleMeta.usedHelpers,
        lowRamMode: ensembleMeta.lowRamMode,
        maxThreads: ensembleMeta.maxThreads,
        agreementCount: ensembleMeta.agreementCount,
        detectedLayout: ensembleMeta.detectedLayout,
        rawText: String(rawText || '').slice(0, 2000),
        zones: effectiveZones,
        fields,
        confidences: fieldConfidences,
        overallConfidence,
        validations: {
            sayadiValid: sayadiCheck.valid,
            sayadiReason: sayadiCheck.reason,
            ibanValid: ibanCheck.valid,
            ibanReason: ibanCheck.reason,
            dateValid: dateCheck.valid,
            isDuplicate
        },
        qrFallbackUsed,
        mode: settings.chequeMode,
        autoFinalizeEligible,
        fingerprint,
        warnings
    };
}
