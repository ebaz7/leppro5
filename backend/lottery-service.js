import crypto from 'crypto';
import * as jalaali from 'jalaali-js';
import { getDb, saveDb } from './db-manager.js';
import {
    cleanPhone10,
    extractBotHandle,
    resolveCustomerIdentity,
    recordMarketingSurveySubmission
} from './customer-marketing-service.js';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const TEHRAN_UTC_OFFSET_MS = 3.5 * 60 * 60 * 1000;

export const toEnglishDigits = (raw) => {
    if (raw === undefined || raw === null) return '';
    return String(raw)
        .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
};

export const normalizeShamsiDateInput = (raw) => {
    const clean = toEnglishDigits(raw).trim().replace(/[-.]/g, '/');
    if (!clean) return '';
    const match = clean.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!match) return String(raw || '').trim();
    const jy = Number(match[1]);
    const jm = Number(match[2]);
    const jd = Number(match[3]);
    if (!jalaali.isValidJalaaliDate(jy, jm, jd)) return clean;
    return `${String(jy).padStart(4, '0')}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
};

export const normalizeTimeInput = (raw) => {
    const clean = toEnglishDigits(raw).trim();
    if (!clean) return '';
    const match = clean.match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/);
    if (!match) return '';
    const hh = Math.min(23, Math.max(0, Number(match[1])));
    const mm = Math.min(59, Math.max(0, Number(match[2])));
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
};

export const computeTehranDeadlineMs = (shamsiDateRaw, timeRaw = '') => {
    const cleanDate = toEnglishDigits(shamsiDateRaw).trim().replace(/[-.]/g, '/');
    if (!cleanDate) return null;
    const match = cleanDate.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!match) return null;
    const jy = Number(match[1]);
    const jm = Number(match[2]);
    const jd = Number(match[3]);
    if (!jalaali.isValidJalaaliDate(jy, jm, jd)) return null;

    const { gy, gm, gd } = jalaali.toGregorian(jy, jm, jd);
    const normTime = normalizeTimeInput(timeRaw);
    let hh = 23;
    let mm = 59;
    let ss = 59;
    let ms = 999;
    if (normTime) {
        const [hStr, mStr] = normTime.split(':');
        hh = Number(hStr);
        mm = Number(mStr);
        ss = 59;
        ms = 999;
    }
    return Date.UTC(gy, gm - 1, gd, hh, mm, ss, ms) - TEHRAN_UTC_OFFSET_MS;
};

export const formatCampaignScheduleLabel = (dateStr, timeStr = '') => {
    const d = String(dateStr || '').trim();
    const t = String(timeStr || '').trim();
    if (!d && !t) return '';
    if (d && t) return `${d} ساعت ${t}`;
    return d || t;
};

export const resolveCampaignDeadlineMs = (campaign = {}) => {
    if (campaign.registrationDeadlineAt && Number.isFinite(Number(campaign.registrationDeadlineAt))) {
        return Number(campaign.registrationDeadlineAt);
    }
    return computeTehranDeadlineMs(campaign.registrationDeadlineShamsi, campaign.registrationDeadlineTime);
};

export const normalizeLotteryCodeInput = (raw) => {
    if (!raw) return '';
    return String(raw)
        .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
        .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
};

export const maskPhoneLast4 = (phone) => {
    const clean10 = cleanPhone10(phone);
    if (clean10 && clean10.length === 10) {
        return `0${clean10.slice(0, 3)}***${clean10.slice(-4)}`;
    }
    const rawDigits = String(phone || '')
        .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
        .replace(/[^0-9]/g, '');
    if (rawDigits.length >= 4) {
        return `****${rawDigits.slice(-4)}`;
    }
    return 'ثبت‌شده';
};

export const buildLotteryBotLinks = (settings = {}, code = '') => {
    const bioBlocks = Array.isArray(settings?.bioConfig?.blocks) ? settings.bioConfig.blocks : [];
    const findBioBotValue = (iconName, id) => {
        const match = bioBlocks.find(b => b && (b.iconName === iconName || b.id === id) && b.value);
        return match ? match.value : '';
    };

    const tgHandle =
        extractBotHandle(settings.customerExitTelegramBotUrl, 't.me') ||
        extractBotHandle(settings.telegramBotUsername, 't.me') ||
        extractBotHandle(findBioBotValue('telegram_bot', 'block_telegram_bot'), 't.me');
    const baleHandle =
        extractBotHandle(settings.customerExitBaleBotUrl, 'ble.ir') ||
        extractBotHandle(settings.baleBotUsername, 'ble.ir') ||
        extractBotHandle(findBioBotValue('bale_bot', 'block_bale_bot'), 'ble.ir');

    const cleanCode = normalizeLotteryCodeInput(code).replace(/[^A-Z0-9_-]/g, '');
    const payload = cleanCode ? `lot_${cleanCode}` : 'loyalty';

    const telegramBaseUrl = tgHandle ? `https://t.me/${tgHandle}` : '';
    const baleBaseUrl = baleHandle ? `https://ble.ir/${baleHandle}` : '';
    const telegramUrl = telegramBaseUrl ? `${telegramBaseUrl}?start=${encodeURIComponent(payload)}` : '';
    const baleUrl = baleBaseUrl ? `${baleBaseUrl}?start=${encodeURIComponent(payload)}` : '';

    const baseAppUrl = String(settings.appBaseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
    const webChoiceUrl = cleanCode
        ? `${baseAppUrl}/#lottery?code=${encodeURIComponent(cleanCode)}`
        : `${baseAppUrl}/#lottery`;

    return {
        tgHandle,
        baleHandle,
        telegramAddress: tgHandle ? `@${tgHandle}` : '',
        baleAddress: baleHandle ? `@${baleHandle}` : '',
        telegramBaseUrl,
        baleBaseUrl,
        telegramUrl,
        baleUrl,
        webChoiceUrl,
        primaryQrUrl: telegramUrl || baleUrl || webChoiceUrl
    };
};

export const ensureLotteryCollections = (db) => {
    if (!db) return;
    if (!Array.isArray(db.lotteryCampaigns)) db.lotteryCampaigns = [];
    if (!Array.isArray(db.lotteryCodes)) db.lotteryCodes = [];
    if (!Array.isArray(db.lotteryDraws)) db.lotteryDraws = [];
};

const DEFAULT_PRIZE_UNIT_COSTS = [35000000, 12000000, 3000000, 1500000];
const ALLOWED_GOAL_CATEGORIES = new Set(['growth', 'data', 'cx', 'retention', 'efficiency', 'custom']);
const ALLOWED_GOAL_PRIORITIES = new Set(['high', 'medium', 'low']);

export const buildDefaultCampaignProposal = (campaign = {}, db = null, actorName = 'واحد بازاریابی و CRM') => {
    const title = String(campaign.title || 'جشنواره قرعه‌کشی و باشگاه مشتریان').trim();
    const prizes = Array.isArray(campaign.prizes) && campaign.prizes.length > 0
        ? campaign.prizes
        : [{ id: 'prz_default_1', rank: 1, title: 'جایزه ویژه قرعه‌کشی', winnerCount: 1 }];

    const existingCodesCount = db && Array.isArray(db.lotteryCodes)
        ? db.lotteryCodes.filter(cd => cd.campaignId === campaign.id).length
        : 0;
    const plannedCartons = Math.max(existingCodesCount || 0, 500);

    const prizeBudgets = prizes.map((p, idx) => ({
        prizeId: p.id || `prz_${idx + 1}`,
        rank: Number(p.rank) || idx + 1,
        title: String(p.title || `جایزه رتبه ${idx + 1}`).trim(),
        winnerCount: Math.max(1, Math.min(100, Number(p.winnerCount) || 1)),
        unitCostToman: DEFAULT_PRIZE_UNIT_COSTS[idx] || 2000000
    }));

    const scheduleParts = [];
    if (campaign.registrationDeadlineShamsi) {
        scheduleParts.push(`مهلت ثبت کد تا ${formatCampaignScheduleLabel(campaign.registrationDeadlineShamsi, campaign.registrationDeadlineTime)}`);
    }
    if (campaign.drawDateShamsi) {
        scheduleParts.push(`زمان قرعه‌کشی ${formatCampaignScheduleLabel(campaign.drawDateShamsi, campaign.drawTime)}`);
    }
    const schedulePhrase = scheduleParts.length > 0 ? ` (${scheduleParts.join(' | ')})` : '';

    return {
        proposerName: actorName && actorName !== 'مدیر سیستم' ? actorName : 'واحد بازاریابی، توسعه بازار و CRM',
        executiveSummary: `طرح اجرایی «${title}»${schedulePhrase} با هدف تبدیل هر کارتن/محموله ارسالی به یک نقطه تماس دیجیتال قابل رصد طراحی شده است. مشتری با اسکن QR کد یکتای داخل بسته در ربات بله یا تلگرام، ضمن تکمیل نظرسنجی علمی ۵۰ ثانیه‌ای کیفیت و تحویل، در قرعه‌کشی شرکت کرده و به عضویت مستقیم باشگاه مشتریان درمی‌آید.`,
        problemStatement: 'در فروش صنعتی و توزیع چندلایه، بخشی از مشتریان نهایی از طریق واسطه‌ها خرید می‌کنند و داده‌های دقیق رضایت، کیفیت بسته‌بندی، تناژ مصرفی و نیاز به سایر سبد محصولات در سیستم ثبت نمی‌شود. نبود انگیزه فوری برای پاسخ به نظرسنجی باعث کاهش نرخ مشارکت و از دست رفتن فرصت‌های فروش مجدد و دلجویی به‌موقع می‌شود.',
        targetAudience: 'خریداران صنعتی، کارخانجات مصرف‌کننده، واحدهای بازرگانی، انبارداران و تصمیم‌گیرندگان خرید در شبکه مشتریان فعلی و مشتریان خریدار از واسطه‌ها',
        plannedCartons,
        expectedScanRatePct: 35,
        printCostPerCardToman: 3500,
        avgOrderMarginToman: 25000000,
        repeatPurchaseLiftPct: 14,
        prizeBudgets,
        strategicGoals: [
            {
                id: 'goal_verified_buyers',
                category: 'data',
                title: 'کشف و احراز هویت خریداران نهایی (End-Buyer Attribution)',
                description: 'تبدیل محموله‌های بی‌نام یا فروخته‌شده از طریق واسطه‌ها به پروفایل احرازشده با شماره موبایل و سابقه حواله در CRM.',
                kpiMetric: 'نرخ اسکن و احراز هویت کد یکتا (Verified Scan Rate)',
                targetValue: 'حداقل ۳۵٪ از کل کدهای توزیع‌شده',
                measurementMethod: 'گزارش لحظه‌ای ثبت کد یکتا در ربات بله/تلگرام متصل به شماره حواله',
                ownerUnit: 'واحد بازاریابی و CRM',
                priority: 'high'
            },
            {
                id: 'goal_survey_validity',
                category: 'cx',
                title: 'جمع‌آوری داده معتبر نظرسنجی با دقت آماری (VoC / NPS / CSAT)',
                description: 'الزام نرم‌افزاری به تکمیل نظرسنجی ۵ شاخصی پیش از صدور کد شانس تا نرخ پاسخ‌دهی از زیر ۴٪ به بالای ۳۰٪ ارتقا یابد.',
                kpiMetric: 'نرخ تکمیل نظرسنجی معتبر و میانگین NPS',
                targetValue: 'تکمیل ۱۰۰٪ نظرسنجی در ثبت‌های معتبر • NPS بالای ۵۰',
                measurementMethod: 'داشبورد تحلیل علمی نظرسنجی و مدل عارضه‌یابی ریشه‌ای CX',
                ownerUnit: 'واحد کنترل کیفیت و CRM',
                priority: 'high'
            },
            {
                id: 'goal_detractor_recovery',
                category: 'cx',
                title: 'بازیابی سریع مشتریان ناراضی و جلوگیری از ریزش (Detractor Recovery SLA)',
                description: 'ایجاد خودکار تیکت دلجویی و پیگیری فوری برای تمام امتیازهای پایین (NPS ≤ 6 یا CSAT ≤ 3) جهت حفظ مشتری پیش از مراجعه به رقیب.',
                kpiMetric: 'زمان میانگین تماس و بستن تیکت دلجویی',
                targetValue: 'تماس اولیه زیر ۲۴ ساعت • نرخ بازیابی بالای ۷۵٪',
                measurementMethod: 'گزارش تیکت‌های خودکار نارضایتی و تغییر وضعیت رضایت پس از پیگیری',
                ownerUnit: 'واحد فروش و خدمات پس از فروش',
                priority: 'high'
            },
            {
                id: 'goal_direct_channel',
                category: 'retention',
                title: 'توسعه کانال ارتباطی مستقیم بدون هزینه پیامک (Owned Bot Audience)',
                description: 'عضویت‌گیری هدفمند در ربات رسمی بله و تلگرام برای ارسال لیست قیمت، موجودی محصولات جدید و کمپین‌های فصلی با هزینه تقریباً صفر.',
                kpiMetric: 'تعداد اعضای جدید احرازشده در ربات مشتریان',
                targetValue: 'جذب حداقل ۲۰۰ مشتری فعال و قابل پیام‌رسانی مستقیم',
                measurementMethod: 'تعداد پروفایل‌های دارای شناسه فعال بله/تلگرام در سامانه',
                ownerUnit: 'واحد بازاریابی دیجیتال',
                priority: 'medium'
            },
            {
                id: 'goal_repeat_cross_sell',
                category: 'growth',
                title: 'افزایش نرخ خرید مجدد و فروش متقابل (Repeat Order & Cross-Sell)',
                description: 'ثبت خودکار علایق محصولی مشتریان در پرسشنامه نظرسنجی و ارسال پیشنهاد هدفمند به مشتریان پرپتانسیل.',
                kpiMetric: 'رشد سفارش مجدد و تعداد سرنخ فروش متقابل (SQL)',
                targetValue: 'رشد ۱۴٪ سفارش مجدد در فصل آینده • شناسایی ۵۰+ سرنخ محصولی',
                measurementMethod: 'مقایسه سابقه حواله‌های پیش و پس از کمپین و جدول تقاضای محصولات جدید',
                ownerUnit: 'واحد فروش و بازرگانی',
                priority: 'high'
            },
            {
                id: 'goal_cac_efficiency',
                category: 'efficiency',
                title: 'کنترل هزینه جذب سرنخ (CPL) و شفافیت صددرصدی قرعه‌کشی',
                description: 'حذف کدهای تکراری با قفل یک‌بارمصرف، محدودسازی تقلب و اجرای قرعه‌کشی کاملاً شفاف با خروجی قابل انتشار در لایو و استوری.',
                kpiMetric: 'هزینه تمام‌شده هر مشتری احرازشده (CPL) و نرخ بازگشت سرمایه (ROI)',
                targetValue: 'ROI مثبت بیش از ۳ برابر هزینه کمپین • ۰٪ خطای کد تکراری',
                measurementMethod: 'ماژول محاسبه ROI پروپوزال و گزارش ثبت‌نام‌های یکتای سامانه',
                ownerUnit: 'مدیریت ارشد و واحد مالی',
                priority: 'medium'
            }
        ],
        freeformGoalNotes: '• تمرکز ویژه روی دریافت بازخورد واقعی کیفیت بسته‌بندی، زمان تحویل و نحوه برخورد واحد فروش\n• اولویت با جذب مشتریان جدیدی که از طریق واسطه‌ها خرید می‌کنند برای ارتباط مستقیم با کارخانه\n• گزارش هفتگی پیشرفت ثبت کدها و فهرست مشتریان ناراضی هر پنج‌شنبه به مدیریت ارائه شود.',
        operationalSteps: [
            {
                phase: 'فاز ۱',
                title: 'تصویب پروپوزال، بودجه جوایز و تقویم اجرایی',
                owner: 'مدیریت عامل / بازاریابی',
                timing: 'روز ۱ تا ۲',
                deliverable: 'ابلاغ رسمی بودجه، جوایز و مهلت ثبت کد'
            },
            {
                phase: 'فاز ۲',
                title: 'تولید کدهای یک‌بارمصرف و چاپ کارت/لیبل QR داخل کارتن',
                owner: 'واحد CRM و بسته‌بندی',
                timing: 'روز ۳ تا ۵',
                deliverable: 'برچسب‌های QR یکتا درج‌شده در محموله‌های خروجی'
            },
            {
                phase: 'فاز ۳',
                title: 'اجرای کمپین، پایش لحظه‌ای نظرسنجی و دلجویی زیر ۲۴ ساعت',
                owner: 'واحد فروش و پشتیبانی',
                timing: 'در طول دوره جشنواره',
                deliverable: 'پایش هفتگی NPS/CSAT و بستن تیکت‌های نارضایتی'
            },
            {
                phase: 'فاز ۴',
                title: 'برگزاری قرعه‌کشی زنده، اطلاع‌رسانی خودکار و گزارش ROI نهایی',
                owner: 'کمیته قرعه‌کشی و بازاریابی',
                timing: 'پایان دوره',
                deliverable: 'لیست برندگان، ارسال پیام خودکار و گزارش اثربخشی به مدیریت'
            }
        ],
        riskMitigations: [
            {
                risk: 'تلاش برای ثبت مجدد یک کد یا تقلب در مشارکت',
                mitigation: 'قفل سخت‌گیرانه یک‌بارمصرف روی کد (پس از اولین ثبت باطل می‌شود) و ثبت کامل شناسه تلگرام/بله و زمان ثبت.'
            },
            {
                risk: 'مشارکت صوری بدون ثبت بازخورد واقعی از کیفیت محصول',
                mitigation: 'تکمیل الزامی نظرسنجی کوتاه ۵۰ ثانیه‌ای پیش از صدور شماره شانس + تحلیل علمی تناقض امتیازها.'
            },
            {
                risk: 'برملا شدن نارضایتی شدید مشتری بدون اقدام اصلاحی',
                mitigation: 'ایجاد خودکار تیکت پیگیری فوری در سیستم و گزارش تخصصی نارضایتی برای واحد فروش و مدیریت.'
            },
            {
                risk: 'محدودیت دسترسی برخی مشتریان به تلگرام یا اینترنت بین‌الملل',
                mitigation: 'پشتیبانی دوگانه هم‌زمان از پیام‌رسان داخلی بله و تلگرام روی QR کد با صفحه انتخاب خودکار.'
            }
        ],
        managementRecommendations: [
            'ارائه گزارش مقایسه‌ای وضعیت رضایت (NPS/CSAT) و لیست مشتریان ناراضی به‌صورت هفتگی جهت اقدام سریع واحد تولید و فروش.',
            'برگزاری قرعه‌کشی در لایو اینستاگرام یا کانال رسمی کارخانه با نمایش کدهای شانس جهت افزایش اعتماد مشتریان.',
            'استفاده از داده‌های علاقه‌مندی محصولی جمع‌آوری‌شده برای ارسال کاتالوگ و پیشنهاد فروش هدفمند در پایان کمپین.'
        ],
        roiNarrative: '',
        updatedAt: Date.now(),
        updatedBy: actorName || 'سیستم'
    };
};

export const sanitizeCampaignProposal = (rawProposal = {}, campaign = {}, db = null, actorName = 'مدیر سیستم') => {
    const base = buildDefaultCampaignProposal(campaign, db, actorName);
    if (!rawProposal || typeof rawProposal !== 'object') return base;

    const clampNum = (v, fallback, min = 0, max = 1e12) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fallback;
        return Math.min(max, Math.max(min, n));
    };

    const strategicGoals = Array.isArray(rawProposal.strategicGoals)
        ? rawProposal.strategicGoals
            .map((g, idx) => {
                const title = String(g?.title || '').trim();
                const description = String(g?.description || '').trim();
                if (!title && !description) return null;
                const cat = String(g?.category || 'custom').trim();
                const prio = String(g?.priority || 'medium').trim();
                return {
                    id: String(g?.id || `goal_${Date.now()}_${idx}`),
                    category: ALLOWED_GOAL_CATEGORIES.has(cat) ? cat : 'custom',
                    title: title || `هدف تخصصی ${idx + 1}`,
                    description,
                    kpiMetric: String(g?.kpiMetric || '').trim() || 'شاخص ارزیابی عملکرد',
                    targetValue: String(g?.targetValue || '').trim() || 'طبق هدف‌گذاری مدیریت',
                    measurementMethod: String(g?.measurementMethod || '').trim() || 'گزارش دوره‌ای سیستم CRM',
                    ownerUnit: String(g?.ownerUnit || '').trim() || 'واحد بازاریابی و CRM',
                    priority: ALLOWED_GOAL_PRIORITIES.has(prio) ? prio : 'medium'
                };
            })
            .filter(Boolean)
        : base.strategicGoals;

    const prizeBudgets = Array.isArray(rawProposal.prizeBudgets) && rawProposal.prizeBudgets.length > 0
        ? rawProposal.prizeBudgets
            .map((p, idx) => ({
                prizeId: p?.prizeId ? String(p.prizeId) : `prz_${idx + 1}`,
                rank: clampNum(p?.rank, idx + 1, 1, 50),
                title: String(p?.title || '').trim() || `جایزه رتبه ${idx + 1}`,
                winnerCount: clampNum(p?.winnerCount, 1, 1, 100),
                unitCostToman: clampNum(p?.unitCostToman, 0, 0, 1e12)
            }))
        : base.prizeBudgets;

    const operationalSteps = Array.isArray(rawProposal.operationalSteps) && rawProposal.operationalSteps.length > 0
        ? rawProposal.operationalSteps
            .map((s, idx) => ({
                phase: String(s?.phase || `فاز ${idx + 1}`).trim(),
                title: String(s?.title || '').trim(),
                owner: String(s?.owner || '').trim() || 'واحد اجرا',
                timing: String(s?.timing || '').trim() || '-',
                deliverable: String(s?.deliverable || '').trim() || '-'
            }))
            .filter(s => s.title)
        : base.operationalSteps;

    const riskMitigations = Array.isArray(rawProposal.riskMitigations) && rawProposal.riskMitigations.length > 0
        ? rawProposal.riskMitigations
            .map(r => ({
                risk: String(r?.risk || '').trim(),
                mitigation: String(r?.mitigation || '').trim()
            }))
            .filter(r => r.risk || r.mitigation)
        : base.riskMitigations;

    const managementRecommendations = Array.isArray(rawProposal.managementRecommendations)
        ? rawProposal.managementRecommendations.map(x => String(x || '').trim()).filter(Boolean)
        : base.managementRecommendations;

    const aiMeta = rawProposal.aiMeta && typeof rawProposal.aiMeta === 'object'
        ? {
            generatedAt: Number(rawProposal.aiMeta.generatedAt) || Date.now(),
            model: rawProposal.aiMeta.model ? String(rawProposal.aiMeta.model) : undefined,
            questionnaireSummary: rawProposal.aiMeta.questionnaireSummary ? String(rawProposal.aiMeta.questionnaireSummary) : undefined,
            descriptivePrompt: rawProposal.aiMeta.descriptivePrompt ? String(rawProposal.aiMeta.descriptivePrompt) : undefined
        }
        : undefined;

    return {
        proposerName: String(rawProposal.proposerName || base.proposerName).trim() || base.proposerName,
        executiveSummary: String(rawProposal.executiveSummary ?? base.executiveSummary).trim(),
        problemStatement: String(rawProposal.problemStatement ?? base.problemStatement).trim(),
        targetAudience: String(rawProposal.targetAudience ?? base.targetAudience).trim(),
        plannedCartons: clampNum(rawProposal.plannedCartons, base.plannedCartons, 1, 10000000),
        expectedScanRatePct: clampNum(rawProposal.expectedScanRatePct, base.expectedScanRatePct, 1, 100),
        printCostPerCardToman: clampNum(rawProposal.printCostPerCardToman, base.printCostPerCardToman, 0, 1e9),
        avgOrderMarginToman: clampNum(rawProposal.avgOrderMarginToman, base.avgOrderMarginToman, 0, 1e12),
        repeatPurchaseLiftPct: clampNum(rawProposal.repeatPurchaseLiftPct, base.repeatPurchaseLiftPct, 0, 200),
        prizeBudgets,
        strategicGoals: strategicGoals.length > 0 ? strategicGoals : base.strategicGoals,
        freeformGoalNotes: typeof rawProposal.freeformGoalNotes === 'string'
            ? rawProposal.freeformGoalNotes
            : base.freeformGoalNotes,
        operationalSteps: operationalSteps.length > 0 ? operationalSteps : base.operationalSteps,
        riskMitigations: riskMitigations.length > 0 ? riskMitigations : base.riskMitigations,
        managementRecommendations,
        roiNarrative: typeof rawProposal.roiNarrative === 'string' ? rawProposal.roiNarrative.trim() : (base.roiNarrative || ''),
        ...(aiMeta ? { aiMeta } : {}),
        updatedAt: Date.now(),
        updatedBy: actorName || 'مدیر سیستم'
    };
};

export const ensureCampaignProposal = (campaign, db = null) => {
    if (!campaign || typeof campaign !== 'object') return false;
    if (
        campaign.proposal &&
        typeof campaign.proposal === 'object' &&
        Array.isArray(campaign.proposal.strategicGoals) &&
        campaign.proposal.strategicGoals.length > 0
    ) {
        return false;
    }
    campaign.proposal = buildDefaultCampaignProposal(campaign, db, campaign.createdBy || 'واحد بازاریابی و CRM');
    return true;
};

export const createLotteryCampaign = (db, input = {}, actorName = 'مدیر سیستم') => {
    ensureLotteryCollections(db);

    const title = String(input.title || '').trim();
    if (!title) throw new Error('عنوان کمپین قرعه‌کشی الزامی است.');

    const rawPrefix = normalizeLotteryCodeInput(input.prefix || 'LPN').replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'LPN';
    const rawPrizes = Array.isArray(input.prizes) ? input.prizes : [];
    const prizes = rawPrizes
        .map((p, idx) => ({
            id: String(p?.id || `prz_${Date.now()}_${idx}`),
            rank: Number(p?.rank) || idx + 1,
            title: String(p?.title || '').trim(),
            winnerCount: Math.max(1, Math.min(100, Number(p?.winnerCount) || 1))
        }))
        .filter(p => p.title);

    if (prizes.length === 0) {
        prizes.push({ id: `prz_${Date.now()}_0`, rank: 1, title: 'جایزه ویژه قرعه‌کشی', winnerCount: 1 });
    }

    const now = Date.now();
    const drawDateShamsi = normalizeShamsiDateInput(input.drawDateShamsi || '');
    const drawTime = normalizeTimeInput(input.drawTime || '');
    const registrationDeadlineShamsi = normalizeShamsiDateInput(input.registrationDeadlineShamsi || '');
    const registrationDeadlineTime = registrationDeadlineShamsi
        ? (normalizeTimeInput(input.registrationDeadlineTime || '') || '23:59')
        : normalizeTimeInput(input.registrationDeadlineTime || '');
    const registrationDeadlineAt = computeTehranDeadlineMs(registrationDeadlineShamsi, registrationDeadlineTime);

    const campaign = {
        id: `lotcmp_${now}_${crypto.randomBytes(3).toString('hex')}`,
        title,
        description: String(input.description || '').trim(),
        prefix: rawPrefix,
        drawDateShamsi,
        drawTime,
        registrationDeadlineShamsi,
        registrationDeadlineTime,
        registrationDeadlineAt,
        targetPlatform: ['telegram', 'bale', 'both'].includes(input.targetPlatform) ? input.targetPlatform : 'both',
        status: 'active',
        prizes,
        createdBy: actorName,
        createdAt: now,
        updatedAt: now
    };

    campaign.proposal = input.proposal && typeof input.proposal === 'object'
        ? sanitizeCampaignProposal(input.proposal, campaign, db, actorName)
        : buildDefaultCampaignProposal(campaign, db, actorName);

    db.lotteryCampaigns.unshift(campaign);
    return campaign;
};

export const generateSingleUseCodes = (db, { campaignId, count = 20, permitNumber = '', batchNote = '' } = {}) => {
    ensureLotteryCollections(db);
    const campaign = db.lotteryCampaigns.find(c => c.id === campaignId);
    if (!campaign) throw new Error('کمپین قرعه‌کشی یافت نشد.');

    const qty = Math.max(1, Math.min(500, Math.round(Number(count) || 10)));
    const existingSet = new Set(db.lotteryCodes.map(c => normalizeLotteryCodeInput(c.code)));
    const created = [];
    const now = Date.now();

    const makeSuffix = (len = 6) => {
        const bytes = crypto.randomBytes(len);
        let out = '';
        for (let i = 0; i < len; i++) {
            out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
        }
        return out;
    };

    for (let i = 0; i < qty; i++) {
        let code = '';
        let guard = 0;
        do {
            code = `${campaign.prefix}-${makeSuffix(6)}`;
            guard++;
        } while (existingSet.has(code) && guard < 30);

        if (existingSet.has(code)) {
            code = `${campaign.prefix}-${makeSuffix(8)}`;
        }
        existingSet.add(code);

        const rec = {
            id: `lcod_${now}_${i}_${crypto.randomBytes(2).toString('hex')}`,
            code,
            campaignId: campaign.id,
            status: 'unused',
            permitNumber: String(permitNumber || '').trim(),
            batchNote: String(batchNote || '').trim(),
            redeemedByKey: '',
            customerName: '',
            customerMobile: '',
            maskedPhone: '',
            chatId: '',
            platform: '',
            feedbackId: '',
            ticketSerial: '',
            redeemedAt: null,
            createdAt: now
        };
        created.push(rec);
    }

    db.lotteryCodes = [...created, ...db.lotteryCodes];
    campaign.updatedAt = now;
    return { campaign, created };
};

export const validateLotteryCodeForEntry = (db, rawCode) => {
    ensureLotteryCollections(db);
    const code = normalizeLotteryCodeInput(rawCode);
    if (!code) {
        return { valid: false, reason: 'کد قرعه‌کشی وارد نشده است.' };
    }

    const codeRecord = db.lotteryCodes.find(c => normalizeLotteryCodeInput(c.code) === code);
    if (!codeRecord) {
        return { valid: false, reason: `کد قرعه‌کشی «${code}» در سیستم ثبت نشده است. لطفاً حروف و اعداد را دقیق بررسی کنید.` };
    }

    if (codeRecord.status === 'void') {
        return { valid: false, reason: `کد قرعه‌کشی «${code}» ابطال شده و قابل استفاده نیست.` };
    }

    if (codeRecord.status === 'redeemed' || codeRecord.status === 'redeeming') {
        return {
            valid: false,
            alreadyRedeemed: true,
            codeRecord,
            reason: `کد قرعه‌کشی «${code}» قبلاً با شماره شانس ${codeRecord.ticketSerial || '-'} ثبت و استفاده شده است. هر کد فقط یک‌بار قابل ثبت است.`
        };
    }

    const campaign = db.lotteryCampaigns.find(c => c.id === codeRecord.campaignId);
    if (!campaign) {
        return { valid: false, reason: 'کمپین مرتبط با این کد یافت نشد.' };
    }
    if (campaign.status !== 'active') {
        return { valid: false, reason: `مهلت ثبت کد برای جشنواره «${campaign.title}» به پایان رسیده است.` };
    }

    const deadlineMs = resolveCampaignDeadlineMs(campaign);
    if (deadlineMs && Date.now() > deadlineMs) {
        const deadlineLabel = formatCampaignScheduleLabel(
            campaign.registrationDeadlineShamsi,
            campaign.registrationDeadlineTime
        );
        return {
            valid: false,
            expired: true,
            codeRecord,
            campaign,
            reason: `مهلت ثبت کد برای جشنواره «${campaign.title}»${deadlineLabel ? ` (${deadlineLabel})` : ''} به پایان رسیده است.`
        };
    }

    return { valid: true, codeRecord, campaign };
};

export const redeemLotteryCodeWithSurvey = async (db, { code, surveyInput = {}, callbacks = {} } = {}) => {
    ensureLotteryCollections(db);
    const validation = validateLotteryCodeForEntry(db, code);
    if (!validation.valid) {
        return {
            redeemed: false,
            alreadyRedeemed: Boolean(validation.alreadyRedeemed),
            reason: validation.reason
        };
    }

    const { codeRecord, campaign } = validation;

    // Atomically lock code before async callback to prevent dual-bot race conditions
    codeRecord.status = 'redeeming';

    try {
        const permitLabel = codeRecord.permitNumber
            ? `${codeRecord.permitNumber} (قرعه ${codeRecord.code})`
            : `قرعه-${codeRecord.code}`;

        const surveyRes = await recordMarketingSurveySubmission(
            db,
            {
                ...surveyInput,
                permitNumber: permitLabel
            },
            callbacks
        );

        const existingRedeemedCount = db.lotteryCodes.filter(
            c => c.campaignId === campaign.id && c.status === 'redeemed'
        ).length;
        const ticketSerial = `CH-${1001 + existingRedeemedCount}`;

        const identity = resolveCustomerIdentity(db, {
            accountCode: surveyInput.accountCode,
            phone: surveyInput.customerPhone,
            chatId: surveyInput.chatId,
            platform: surveyInput.platform,
            name: surveyInput.customerName
        });

        const rawMobile = surveyInput.customerPhone || identity.phoneDisplay || '';
        const finalName = String(surveyInput.customerName || identity.name || 'مشتری محترم').trim();

        codeRecord.status = 'redeemed';
        codeRecord.redeemedByKey = identity.customerKey;
        codeRecord.customerName = finalName;
        codeRecord.customerMobile = rawMobile;
        codeRecord.maskedPhone = maskPhoneLast4(rawMobile);
        codeRecord.chatId = surveyInput.chatId ? String(surveyInput.chatId) : '';
        codeRecord.platform = surveyInput.platform || 'telegram';
        codeRecord.feedbackId = surveyRes.feedback?.id || '';
        codeRecord.ticketSerial = ticketSerial;
        codeRecord.redeemedAt = Date.now();

        saveDb(db);

        return {
            redeemed: true,
            codeRecord,
            campaign,
            ticketSerial,
            maskedPhone: codeRecord.maskedPhone,
            surveyResult: surveyRes
        };
    } catch (err) {
        // Restore unused state only if error happened before final commit
        if (codeRecord.status === 'redeeming') {
            codeRecord.status = 'unused';
        }
        throw err;
    }
};

export const buildStageSnapshot = (db, campaignId) => {
    ensureLotteryCollections(db);
    const campaign = db.lotteryCampaigns.find(c => c.id === campaignId);
    if (!campaign) return null;

    const campaignCodes = db.lotteryCodes.filter(c => c.campaignId === campaign.id);
    const redeemedCodes = campaignCodes.filter(c => c.status === 'redeemed');
    const campaignDraws = db.lotteryDraws
        .filter(d => d.campaignId === campaign.id)
        .sort((a, b) => Number(a.drawnAt || 0) - Number(b.drawnAt || 0));

    const wonCodeIds = new Set(campaignDraws.map(d => d.codeId));

    const maskedParticipants = redeemedCodes.map(c => ({
        id: c.id,
        code: c.code,
        ticketSerial: c.ticketSerial || c.code,
        customerName: c.customerName || 'مشتری محترم',
        maskedPhone: c.maskedPhone || maskPhoneLast4(c.customerMobile),
        platform: c.platform || 'telegram',
        redeemedAt: c.redeemedAt,
        hasWon: wonCodeIds.has(c.id)
    }));

    const maskedWinners = campaignDraws.map(d => ({
        id: d.id,
        campaignId: d.campaignId,
        campaignTitle: d.campaignTitle,
        prizeId: d.prizeId,
        prizeTitle: d.prizeTitle,
        prizeRank: d.prizeRank || 1,
        codeId: d.codeId,
        code: d.code,
        ticketSerial: d.ticketSerial,
        customerName: d.customerName,
        maskedPhone: d.maskedPhone,
        platform: d.platform || '',
        hasBotChat: Boolean(d.chatId),
        notifiedAt: d.notifiedAt || null,
        drawnAt: d.drawnAt
    }));

    const prizesWithCounts = (campaign.prizes || []).map(p => {
        const drawnCount = campaignDraws.filter(d => d.prizeId === p.id).length;
        return {
            ...p,
            drawnCount,
            remainingCount: Math.max(0, (Number(p.winnerCount) || 1) - drawnCount)
        };
    });

    return {
        campaign: {
            ...campaign,
            prizes: prizesWithCounts
        },
        stats: {
            totalCodes: campaignCodes.length,
            unusedCount: campaignCodes.filter(c => c.status === 'unused').length,
            redeemedCount: redeemedCodes.length,
            voidCount: campaignCodes.filter(c => c.status === 'void').length,
            winnersCount: maskedWinners.length
        },
        maskedParticipants,
        maskedWinners
    };
};

export const executeCryptographicDraw = (db, { campaignId, prizeId, actorName = 'مدیر سیستم' } = {}) => {
    ensureLotteryCollections(db);
    const campaign = db.lotteryCampaigns.find(c => c.id === campaignId);
    if (!campaign) throw new Error('کمپین قرعه‌کشی یافت نشد.');

    const prize = (campaign.prizes || []).find(p => p.id === prizeId) || campaign.prizes?.[0];
    if (!prize) throw new Error('جایزه انتخاب‌شده در کمپین تعریف نشده است.');

    const existingDraws = db.lotteryDraws.filter(d => d.campaignId === campaign.id);
    const drawsForPrize = existingDraws.filter(d => d.prizeId === prize.id);
    if (drawsForPrize.length >= (Number(prize.winnerCount) || 1)) {
        throw new Error(`تمام برندگان جایزه «${prize.title}» قبلاً انتخاب شده‌اند.`);
    }

    const wonCodeIds = new Set(existingDraws.map(d => d.codeId));
    const wonCustomerKeys = new Set(existingDraws.map(d => d.customerKey).filter(Boolean));
    const wonPhones = new Set(existingDraws.map(d => d.maskedPhone).filter(p => p && p !== 'ثبت‌شده'));

    const allRedeemed = db.lotteryCodes.filter(c =>
        c.campaignId === campaign.id &&
        c.status === 'redeemed' &&
        !wonCodeIds.has(c.id)
    );

    if (allRedeemed.length === 0) {
        throw new Error('هیچ کد ثبت‌شده واجد شرایطی برای قرعه‌کشی وجود ندارد.');
    }

    // Prefer unique winners per campaign; fallback to unique codes if fewer unique participants remain
    let eligiblePool = allRedeemed.filter(c =>
        (!c.redeemedByKey || !wonCustomerKeys.has(c.redeemedByKey)) &&
        (!c.maskedPhone || !wonPhones.has(c.maskedPhone))
    );
    if (eligiblePool.length === 0) {
        eligiblePool = allRedeemed;
    }

    const winnerIdx = crypto.randomInt(0, eligiblePool.length);
    const chosen = eligiblePool[winnerIdx];
    const now = Date.now();

    const drawRecord = {
        id: `drw_${now}_${crypto.randomBytes(3).toString('hex')}`,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        prizeId: prize.id,
        prizeTitle: prize.title,
        prizeRank: prize.rank || 1,
        codeId: chosen.id,
        code: chosen.code,
        ticketSerial: chosen.ticketSerial || chosen.code,
        customerKey: chosen.redeemedByKey || '',
        customerName: chosen.customerName || 'مشتری محترم',
        maskedPhone: chosen.maskedPhone || maskPhoneLast4(chosen.customerMobile),
        chatId: chosen.chatId || '',
        platform: chosen.platform || '',
        notifiedAt: null,
        drawnBy: actorName,
        drawnAt: now
    };

    db.lotteryDraws.unshift(drawRecord);

    // Check if all prize slots across campaign are completed
    const updatedDraws = db.lotteryDraws.filter(d => d.campaignId === campaign.id);
    const totalSlots = (campaign.prizes || []).reduce((s, p) => s + (Number(p.winnerCount) || 1), 0);
    if (updatedDraws.length >= totalSlots && totalSlots > 0) {
        campaign.status = 'drawn';
    }
    campaign.updatedAt = now;
    saveDb(db);

    return {
        winner: {
            ...drawRecord,
            hasBotChat: Boolean(drawRecord.chatId)
        },
        snapshot: buildStageSnapshot(db, campaign.id)
    };
};

export const sendWinnerCongratulationMessage = async (db, drawId, customMessage = '') => {
    ensureLotteryCollections(db);
    const draw = db.lotteryDraws.find(d => d.id === drawId);
    if (!draw) throw new Error('رکورد برنده یافت نشد.');

    if (!draw.chatId || !['telegram', 'bale'].includes(draw.platform)) {
        throw new Error('این برنده از طریق ربات تلگرام یا بله ثبت نشده است.');
    }

    const settings = db.settings || {};
    const msg =
        String(customMessage || '').trim() ||
        `🎉 *تبریک صمیمانه به شما برنده خوش‌شانس!*\n\n` +
        `👤 *برنده گرامی:* ${draw.customerName}\n` +
        `🏆 *جشنواره:* ${draw.campaignTitle}\n` +
        `🎁 *جایزه برنده شده:* *${draw.prizeTitle}*\n` +
        `🎟️ *کد برنده / شماره شانس:* \`${draw.code}\` (${draw.ticketSerial})\n\n` +
        `همکاران واحد فروش و پشتیبانی برای هماهنگی تحویل جایزه با شما تماس می‌گیرند یا می‌توانید از طریق دکمه زیر با پشتیبانی گفتگو کنید:`;

    const replyMarkup = {
        inline_keyboard: [
            [{ text: '🏆 باشگاه مشتریان من', callback_data: 'GUEST_LOYALTY' }],
            [{ text: '🎫 ارتباط با پشتیبانی برای تحویل جایزه', callback_data: 'GUEST_CONTACT_FLOW' }]
        ]
    };

    let delivered = false;
    if (draw.platform === 'telegram' && settings.telegramBotToken) {
        const tg = await import('./telegram.js');
        if (tg?.sendBotMessage) {
            await tg.sendBotMessage(draw.chatId, msg, { reply_markup: replyMarkup });
            delivered = true;
        }
    } else if (draw.platform === 'bale' && settings.baleBotToken) {
        const bale = await import('./bale.js');
        if (bale?.sendBotMessage) {
            await bale.sendBotMessage(draw.chatId, msg, { reply_markup: replyMarkup });
            delivered = true;
        }
    }

    if (!delivered) {
        throw new Error(`توکن ربات ${draw.platform === 'telegram' ? 'تلگرام' : 'بله'} فعال نیست یا ارسال با خطا مواجه شد.`);
    }

    draw.notifiedAt = Date.now();
    saveDb(db);
    return draw;
};
