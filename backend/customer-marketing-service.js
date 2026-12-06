import crypto from 'crypto';
import { getDb, saveDb } from './db-manager.js';

export const LOYALTY_TIERS = [
    { name: 'برنزی', minPoints: 0, perks: 'دسترسی سریع به فاکتورها و مانده حساب در بات' },
    { name: 'نقره‌ای', minPoints: 150, perks: 'اولویت پاسخگویی در پشتیبانی و تیکت‌ها' },
    { name: 'طلایی', minPoints: 400, perks: 'اولویت بارگیری + اطلاع‌رسانی زودتر از موجودی جدید' },
    { name: 'الماس', minPoints: 900, perks: 'مشتری ویژه VIP + شرایط اعتباری و پشتیبانی اختصاصی' }
];

export const LOYALTY_POINTS = {
    BOT_JOIN: 30,
    SURVEY_COMPLETE: 50,
    TICKET_MICRO_CSAT: 15,
    REFERRAL_BONUS: 100
};

export const SURVEY_TAXONOMY = {
    discoveryChannels: [
        'معرفی همکار / مشتری فعلی',
        'تماس تیم فروش کارخانه',
        'اینستاگرام / شبکه‌های اجتماعی',
        'جستجوی گوگل / وب‌سایت',
        'نمایشگاه تخصصی نساجی',
        'سابقه همکاری قدیمی'
    ],
    buyingDrivers: [
        'کیفیت و یکنواختی نخ',
        'قیمت رقابتی و صرفه اقتصادی',
        'تحویل به‌موقع و موجودی دائم',
        'شرایط پرداخت و اعتباری',
        'پاسخگویی و پیگیری تیم فروش'
    ],
    priceSensitivities: [
        'کیفیت‌محور (اولویت ثبات کیفیت)',
        'متعادل (تناسب قیمت و کیفیت)',
        'بسیار حساس به قیمت (مقایسه با رقبا)'
    ],
    repurchaseIntents: [
        'قطعاً خرید می‌کنم (۹۰٪+)',
        'به احتمال زیاد خرید دارم',
        'در حال مقایسه و بررسی بازار',
        'فعلاً خرید مجدد ندارم'
    ],
    monthlyVolumeBrackets: [
        { label: 'زیر ۱ تن در ماه', midpointTons: 0.6 },
        { label: '۱ تا ۵ تن در ماه', midpointTons: 3 },
        { label: '۵ تا ۲۰ تن در ماه', midpointTons: 12 },
        { label: 'بالای ۲۰ تن در ماه', midpointTons: 28 }
    ],
    interestedProducts: [
        'نخ پلی‌استر DTY / POY',
        'نخ ملانژ و رنگی تخصصی',
        'نخ پنبه / ویسکوز',
        'نخ استرچ و تکسچره',
        'بسته‌بندی و رنگرزی سفارشی'
    ]
};

export const cleanPhone10 = (phone) => {
    if (!phone) return '';
    const digits = String(phone)
        .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
        .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .replace(/[^0-9]/g, '');
    return digits.length >= 10 ? digits.slice(-10) : '';
};

export const normalizeExactName = (str) => {
    if (!str) return '';
    return String(str)
        .replace(/ي/g, 'ی')
        .replace(/ك/g, 'ک')
        .replace(/[آأإ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/[\u200B-\u200D\uFEFF\u200C]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
};

export const computeTierInfo = (totalPoints) => {
    const pts = Math.max(0, Number(totalPoints) || 0);
    let current = LOYALTY_TIERS[0];
    let next = null;
    for (let i = 0; i < LOYALTY_TIERS.length; i++) {
        if (pts >= LOYALTY_TIERS[i].minPoints) {
            current = LOYALTY_TIERS[i];
            next = LOYALTY_TIERS[i + 1] || null;
        }
    }
    return {
        tier: current.name,
        perks: current.perks,
        nextTier: next ? next.name : null,
        pointsToNext: next ? Math.max(0, next.minPoints - pts) : 0
    };
};

export const extractBotHandle = (rawUrlOrHandle, defaultDomain) => {
    const raw = String(rawUrlOrHandle || '').trim();
    if (!raw) return '';
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
        try {
            const u = new URL(raw);
            const parts = u.pathname.split('/').filter(Boolean);
            return parts[0] ? parts[0].replace(/^@/, '') : '';
        } catch {
            return '';
        }
    }
    if (raw.includes(defaultDomain + '/')) {
        const tail = raw.split(defaultDomain + '/')[1] || '';
        return tail.split(/[/?#]/)[0].replace(/^@/, '').trim();
    }
    return raw.replace(/^@/, '').split(/[/?#]/)[0].trim();
};

export const buildBotSurveyDeepLinks = (settings = {}, permitNumber = '', inviteToken = '') => {
    const tgHandle =
        extractBotHandle(settings.customerExitTelegramBotUrl, 't.me') ||
        extractBotHandle(settings.telegramBotUsername, 't.me');
    const baleHandle =
        extractBotHandle(settings.customerExitBaleBotUrl, 'ble.ir') ||
        extractBotHandle(settings.baleBotUsername, 'ble.ir');

    const cleanPermit = String(permitNumber || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const surveyPayload = cleanPermit ? `survey_${cleanPermit}` : 'loyalty';

    const telegramBaseUrl = tgHandle ? `https://t.me/${tgHandle}` : '';
    const baleBaseUrl = baleHandle ? `https://ble.ir/${baleHandle}` : '';

    const telegramUrl = telegramBaseUrl ? `${telegramBaseUrl}?start=${encodeURIComponent(surveyPayload)}` : '';
    const baleUrl = baleBaseUrl ? `${baleBaseUrl}?start=${encodeURIComponent(surveyPayload)}` : '';
    const telegramLoyaltyUrl = telegramBaseUrl ? `${telegramBaseUrl}?start=loyalty` : '';
    const baleLoyaltyUrl = baleBaseUrl ? `${baleBaseUrl}?start=loyalty` : '';

    const baseAppUrl = String(settings.appBaseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
    const customSurvey = String(settings.customerSurveyUrl || '').trim();
    const webUrl = customSurvey
        ? customSurvey
        : `${baseAppUrl}/#customer-survey?id=${encodeURIComponent(String(permitNumber || ''))}${inviteToken ? `&t=${encodeURIComponent(inviteToken)}` : ''}`;

    return {
        telegramBaseUrl,
        baleBaseUrl,
        telegramUrl,
        baleUrl,
        telegramLoyaltyUrl,
        baleLoyaltyUrl,
        webUrl
    };
};

export const resolveCustomerIdentity = (db, { accountCode, phone, chatId, platform, name } = {}) => {
    const settings = db?.settings || {};
    const contacts = Array.isArray(settings.salesContacts) ? settings.salesContacts : [];
    const saved = Array.isArray(settings.savedContacts) ? settings.savedContacts : [];
    const allContacts = [...contacts, ...saved];
    const subscribers = Array.isArray(db?.botSubscribers) ? db.botSubscribers : [];
    const chatCodes = Array.isArray(db?.customerChatCodes) ? db.customerChatCodes : [];

    const clean10 = cleanPhone10(phone);
    const normName = normalizeExactName(name);
    let resolvedAccount = String(accountCode || '').trim();
    let resolvedPhone = clean10;
    let resolvedName = String(name || '').trim();
    let matchedContact = null;
    let matchedSub = null;

    if (chatId) {
        const cc = chatCodes.find(c => String(c.chatId) === String(chatId) && (!platform || c.platform === platform));
        if (cc?.accountCode && !resolvedAccount) resolvedAccount = String(cc.accountCode).trim();

        matchedSub = subscribers.find(s =>
            String(s.chatId) === String(chatId) ||
            String(s.telegramChatId) === String(chatId) ||
            String(s.baleChatId) === String(chatId)
        );
        if (matchedSub) {
            if (!resolvedPhone && matchedSub.mobile) resolvedPhone = cleanPhone10(matchedSub.mobile);
            if (!resolvedName && (matchedSub.fullName || matchedSub.messengerName)) {
                resolvedName = matchedSub.fullName || matchedSub.messengerName;
            }
        }
    }

    if (resolvedAccount) {
        matchedContact = allContacts.find(c =>
            String(c.accountCode || '').trim() === resolvedAccount ||
            String(c.sayanTafsiliCode || '').trim() === resolvedAccount ||
            String(c.sayanPersonCode || '').trim() === resolvedAccount
        );
    }

    if (!matchedContact && resolvedPhone) {
        matchedContact = allContacts.find(c => cleanPhone10(c.mobile) === resolvedPhone);
    }

    if (!matchedContact && chatId) {
        matchedContact = allContacts.find(c =>
            (c.telegramId && String(c.telegramId).replace('@', '').toLowerCase() === String(chatId).toLowerCase()) ||
            (c.baleId && String(c.baleId).replace('@', '').toLowerCase() === String(chatId).toLowerCase())
        );
    }

    if (!matchedContact && normName) {
        matchedContact = allContacts.find(c =>
            normalizeExactName(c.name) === normName ||
            normalizeExactName(c.sayanPersonName) === normName
        );
    }

    if (matchedContact) {
        if (!resolvedAccount) {
            resolvedAccount = String(matchedContact.accountCode || matchedContact.sayanTafsiliCode || matchedContact.sayanPersonCode || '').trim();
        }
        if (!resolvedPhone && matchedContact.mobile) resolvedPhone = cleanPhone10(matchedContact.mobile);
        if (!resolvedName && matchedContact.name) resolvedName = matchedContact.name;
    }

    if (!matchedSub && resolvedPhone) {
        matchedSub = subscribers.find(s => cleanPhone10(s.mobile) === resolvedPhone);
    }

    const customerKey = resolvedAccount
        ? `acc:${resolvedAccount}`
        : resolvedPhone
            ? `mob:${resolvedPhone}`
            : chatId
                ? `chat:${platform || 'bot'}:${String(chatId)}`
                : normName
                    ? `name:${normName}`
                    : `anon:${crypto.randomBytes(4).toString('hex')}`;

    return {
        customerKey,
        accountCode: resolvedAccount,
        phone10: resolvedPhone,
        phoneDisplay: matchedContact?.mobile || matchedSub?.mobile || phone || (resolvedPhone ? `0${resolvedPhone}` : ''),
        name: resolvedName || 'مشتری محترم',
        matchedContact,
        matchedSub,
        telegramId: matchedContact?.telegramId || matchedSub?.telegramChatId || (platform === 'telegram' && chatId ? String(chatId) : ''),
        baleId: matchedContact?.baleId || matchedSub?.baleChatId || (platform === 'bale' && chatId ? String(chatId) : '')
    };
};

export const createOrGetSurveyInvite = (db, { permit, destName, targetPhone, targetTgId, targetBaleId, accountCode, invoiceAmount = 0 }) => {
    if (!db) return null;
    if (!Array.isArray(db.surveyInvites)) db.surveyInvites = [];

    const permitNumber = String(permit?.permitNumber || permit?.id || '').trim();
    if (!permitNumber) return null;

    const identity = resolveCustomerIdentity(db, {
        accountCode,
        phone: targetPhone,
        chatId: targetTgId || targetBaleId,
        platform: targetTgId ? 'telegram' : (targetBaleId ? 'bale' : undefined),
        name: destName
    });

    const existing = db.surveyInvites.find(inv =>
        String(inv.permitNumber) === permitNumber &&
        (inv.customerKey === identity.customerKey || normalizeExactName(inv.customerName) === normalizeExactName(destName))
    );

    if (existing) {
        if (targetPhone && !existing.customerPhone) existing.customerPhone = targetPhone;
        if (targetTgId && !existing.telegramChatId) existing.telegramChatId = String(targetTgId);
        if (targetBaleId && !existing.baleChatId) existing.baleChatId = String(targetBaleId);
        if (accountCode && !existing.accountCode) existing.accountCode = String(accountCode);
        if (invoiceAmount > 0 && !existing.invoiceAmount) existing.invoiceAmount = Number(invoiceAmount) || 0;
        return existing;
    }

    const token = crypto.randomBytes(6).toString('hex');
    const invite = {
        id: `inv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        token,
        permitNumber,
        customerKey: identity.customerKey,
        customerName: destName || identity.name,
        customerPhone: targetPhone || identity.phoneDisplay || '',
        accountCode: accountCode || identity.accountCode || '',
        telegramChatId: targetTgId ? String(targetTgId) : (identity.telegramId || ''),
        baleChatId: targetBaleId ? String(targetBaleId) : (identity.baleId || ''),
        invoiceAmount: Number(invoiceAmount) || 0,
        status: 'pending', // 'pending' | 'opened' | 'completed'
        sentAt: Date.now(),
        openedAt: null,
        completedAt: null,
        reminderSentAt: null,
        surveyId: null
    };

    db.surveyInvites.unshift(invite);
    if (db.surveyInvites.length > 5000) {
        db.surveyInvites = db.surveyInvites.slice(0, 5000);
    }
    return invite;
};

export const markSurveyInviteOpened = (db, { permitNumber, inviteToken, chatId, platform }) => {
    if (!db || !Array.isArray(db.surveyInvites)) return null;
    const cleanPermit = String(permitNumber || '').trim();
    const cleanTok = String(inviteToken || '').trim();
    const inv = db.surveyInvites.find(i =>
        (cleanTok && i.token === cleanTok) ||
        (cleanPermit && String(i.permitNumber) === cleanPermit)
    );
    if (!inv) return null;
    if (inv.status === 'pending') {
        inv.status = 'opened';
        inv.openedAt = Date.now();
    }
    if (chatId && platform === 'telegram' && !inv.telegramChatId) inv.telegramChatId = String(chatId);
    if (chatId && platform === 'bale' && !inv.baleChatId) inv.baleChatId = String(chatId);
    return inv;
};

export const awardLoyaltyPoints = (db, {
    customerKey,
    customerName,
    customerPhone,
    accountCode,
    chatId,
    platform,
    eventType,
    points,
    referenceId,
    note
}) => {
    if (!db) return { awarded: 0, totalPoints: 0, ...computeTierInfo(0) };
    if (!Array.isArray(db.loyaltyLedger)) db.loyaltyLedger = [];

    const resolved = customerKey
        ? { customerKey, name: customerName, phoneDisplay: customerPhone, accountCode }
        : resolveCustomerIdentity(db, { accountCode, phone: customerPhone, chatId, platform, name: customerName });

    const finalKey = resolved.customerKey;
    const refStr = String(referenceId || '').trim();
    const numPoints = Number(points) || 0;

    // Idempotency guard for automated events
    if (refStr && !['MANUAL_ADJUST', 'REWARD_REDEEM'].includes(eventType)) {
        const dup = db.loyaltyLedger.find(e =>
            e.customerKey === finalKey &&
            e.eventType === eventType &&
            String(e.referenceId) === refStr
        );
        if (dup) {
            const totalExisting = db.loyaltyLedger
                .filter(e => e.customerKey === finalKey)
                .reduce((s, e) => s + (Number(e.points) || 0), 0);
            return {
                awarded: 0,
                duplicate: true,
                totalPoints: Math.max(0, totalExisting),
                ...computeTierInfo(totalExisting)
            };
        }
    }

    if (numPoints !== 0) {
        db.loyaltyLedger.unshift({
            id: `loy_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            customerKey: finalKey,
            customerName: resolved.name || customerName || 'مشتری',
            customerPhone: resolved.phoneDisplay || customerPhone || '',
            accountCode: resolved.accountCode || accountCode || '',
            eventType,
            points: numPoints,
            referenceId: refStr || `ref_${Date.now()}`,
            note: String(note || ''),
            createdAt: Date.now()
        });
        if (db.loyaltyLedger.length > 20000) {
            db.loyaltyLedger = db.loyaltyLedger.slice(0, 20000);
        }
    }

    const totalPoints = Math.max(
        0,
        db.loyaltyLedger
            .filter(e => e.customerKey === finalKey)
            .reduce((s, e) => s + (Number(e.points) || 0), 0)
    );
    const tierInfo = computeTierInfo(totalPoints);

    // Sync summary onto contact/subscriber if present
    if (resolved.matchedContact) {
        resolved.matchedContact.loyaltyPoints = totalPoints;
        resolved.matchedContact.loyaltyTier = tierInfo.tier;
    }
    if (resolved.matchedSub) {
        resolved.matchedSub.loyaltyPoints = totalPoints;
        resolved.matchedSub.loyaltyTier = tierInfo.tier;
    }

    return {
        awarded: numPoints,
        duplicate: false,
        customerKey: finalKey,
        totalPoints,
        ...tierInfo
    };
};

export const getCustomerLoyaltySummary = (db, lookup = {}) => {
    const identity = resolveCustomerIdentity(db, lookup);
    const ledger = Array.isArray(db?.loyaltyLedger) ? db.loyaltyLedger : [];
    const entries = ledger.filter(e =>
        e.customerKey === identity.customerKey ||
        (identity.accountCode && e.accountCode && String(e.accountCode) === identity.accountCode) ||
        (identity.phone10 && e.customerPhone && cleanPhone10(e.customerPhone) === identity.phone10)
    );
    const totalPoints = Math.max(0, entries.reduce((s, e) => s + (Number(e.points) || 0), 0));
    const tierInfo = computeTierInfo(totalPoints);
    return {
        identity,
        totalPoints,
        ...tierInfo,
        recentHistory: entries.slice(0, 12)
    };
};

export const hasRecentMarketingProfile = (db, lookup = {}) => {
    const identity = resolveCustomerIdentity(db, lookup);
    const feedbacks = Array.isArray(db?.customerFeedbacks) ? db.customerFeedbacks : [];
    const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
    const recent = feedbacks.find(fb => {
        const ts = Date.parse(fb.submittedAt || '') || 0;
        if (ts < ninetyDaysAgo) return false;
        const matchKey = fb.customerKey && fb.customerKey === identity.customerKey;
        const matchPhone = identity.phone10 && fb.customerPhone && cleanPhone10(fb.customerPhone) === identity.phone10;
        const matchChat = lookup.chatId && fb.chatId && String(fb.chatId) === String(lookup.chatId);
        return (matchKey || matchPhone || matchChat) && fb.discoveryChannel && fb.topBuyingDriver;
    });
    return recent || null;
};

const clampScore = (val, min, max, fallback) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
};

export const recordMarketingSurveySubmission = async (db, input = {}, callbacks = {}) => {
    if (!db) throw new Error('Database unavailable');
    if (!Array.isArray(db.customerFeedbacks)) db.customerFeedbacks = [];
    if (!Array.isArray(db.tickets)) db.tickets = [];
    if (!Array.isArray(db.surveyInvites)) db.surveyInvites = [];

    const permitNumber = String(input.permitNumber || 'نامشخص').trim();
    const permit = (db.exitPermits || []).find(p =>
        String(p.permitNumber || '') === permitNumber ||
        String(p.id || '') === permitNumber
    );

    const identity = resolveCustomerIdentity(db, {
        accountCode: input.accountCode || permit?.sayanTafsiliCode || permit?.sayanPersonCode,
        phone: input.customerPhone,
        chatId: input.chatId,
        platform: input.platform,
        name: input.customerName || permit?.recipientName
    });

    const qualityRating = clampScore(input.qualityRating, 1, 5, 5);
    const deliveryRating = clampScore(input.deliveryRating, 1, 5, 5);
    const courtesyRating = clampScore(input.courtesyRating, 1, 5, deliveryRating);
    const supportRating = clampScore(input.supportRating, 1, 5, qualityRating);
    const overallRating = clampScore(input.overallRating, 1, 5, Math.round((qualityRating + deliveryRating) / 2));

    const csatValues = [qualityRating, deliveryRating, courtesyRating, supportRating, overallRating];
    const csatAvg = Number((csatValues.reduce((a, b) => a + b, 0) / csatValues.length).toFixed(2));

    let npsScore;
    if (input.npsScore !== undefined && input.npsScore !== null && input.npsScore !== '') {
        npsScore = clampScore(input.npsScore, 0, 10, 9);
    } else {
        // Legacy fallback derivation from overallRating
        npsScore = overallRating >= 5 ? 9 : overallRating === 4 ? 8 : overallRating === 3 ? 6 : overallRating === 2 ? 3 : 1;
    }
    const npsCategory = npsScore >= 9 ? 'promoter' : npsScore >= 7 ? 'passive' : 'detractor';
    const cesScore = clampScore(input.cesScore, 1, 5, overallRating);

    // Derive permit invoice amount for Revenue-Weighted NPS
    let invoiceAmount = Number(input.invoiceAmount || 0);
    if (!invoiceAmount && permit) {
        const items = Array.isArray(permit.items) && permit.items.length > 0 ? permit.items : [permit];
        invoiceAmount = items.reduce((s, it) => {
            const qty = Number(it.deliveredCartonCount ?? it.cartonCount ?? 0) || 0;
            const weight = Number(it.deliveredWeight ?? it.weight ?? 0) || 0;
            const price = Number(it.price || 0) || 0;
            return s + (qty > 0 ? qty * price : weight * price);
        }, 0);
    }

    const interestedProducts = Array.isArray(input.interestedProducts)
        ? input.interestedProducts.map(x => String(x).trim()).filter(Boolean)
        : (input.interestedProduct ? [String(input.interestedProduct).trim()].filter(Boolean) : []);

    const source = input.source || (input.platform === 'telegram' ? 'telegram_bot' : input.platform === 'bale' ? 'bale_bot' : 'web_portal');

    const feedback = {
        id: `fb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        permitNumber,
        inviteToken: String(input.inviteToken || ''),
        source,
        customerKey: identity.customerKey,
        customerName: String(input.customerName || identity.name || 'مشتری محترم').trim(),
        customerPhone: String(input.customerPhone || identity.phoneDisplay || '').trim(),
        accountCode: identity.accountCode || '',
        chatId: input.chatId ? String(input.chatId) : (identity.telegramId || identity.baleId || ''),
        platform: input.platform || (identity.telegramId ? 'telegram' : identity.baleId ? 'bale' : 'web'),
        qualityRating,
        deliveryRating,
        courtesyRating,
        supportRating,
        overallRating,
        csatAvg,
        npsScore,
        npsCategory,
        cesScore,
        discoveryChannel: String(input.discoveryChannel || '').trim(),
        topBuyingDriver: String(input.topBuyingDriver || input.whyBuyFromUs || '').trim(),
        competitorBenchmark: String(input.competitorBenchmark || '').trim(),
        priceSensitivity: String(input.priceSensitivity || '').trim(),
        repurchaseIntent: String(input.repurchaseIntent || input.wouldRecommend || '').trim(),
        monthlyVolumeBracket: String(input.monthlyVolumeBracket || '').trim(),
        interestedProducts,
        comment: String(input.comment || '').trim(),
        invoiceAmount: Number(invoiceAmount) || 0,
        loyaltyPointsAwarded: 0,
        autoTicketId: '',
        submittedAt: new Date().toISOString()
    };

    // Update invite status if matching
    const matchedInvite = db.surveyInvites.find(inv =>
        (feedback.inviteToken && inv.token === feedback.inviteToken) ||
        (permitNumber && permitNumber !== 'نامشخص' && String(inv.permitNumber) === permitNumber &&
            (inv.customerKey === identity.customerKey || !inv.customerKey || normalizeExactName(inv.customerName) === normalizeExactName(feedback.customerName)))
    );
    if (matchedInvite) {
        matchedInvite.status = 'completed';
        matchedInvite.completedAt = Date.now();
        matchedInvite.surveyId = feedback.id;
    }

    // Award Loyalty Points (welcome join bonus if bot + survey completion bonus)
    if (source === 'telegram_bot' || source === 'bale_bot') {
        awardLoyaltyPoints(db, {
            customerKey: identity.customerKey,
            customerName: feedback.customerName,
            customerPhone: feedback.customerPhone,
            accountCode: feedback.accountCode,
            eventType: 'BOT_JOIN',
            points: LOYALTY_POINTS.BOT_JOIN,
            referenceId: `join_${identity.customerKey}`,
            note: 'امتیاز خوش‌آمدگویی و ورود به باشگاه مشتریان در بات'
        });
    }

    const surveyRef = permitNumber && permitNumber !== 'نامشخص'
        ? `permit_${permitNumber}_${identity.customerKey}`
        : `fb_${feedback.id}`;

    const loyaltyResult = awardLoyaltyPoints(db, {
        customerKey: identity.customerKey,
        customerName: feedback.customerName,
        customerPhone: feedback.customerPhone,
        accountCode: feedback.accountCode,
        eventType: 'SURVEY_COMPLETE',
        points: LOYALTY_POINTS.SURVEY_COMPLETE,
        referenceId: surveyRef,
        note: `تکمیل نظرسنجی استاندارد حواله #${permitNumber}`
    });
    feedback.loyaltyPointsAwarded = loyaltyResult.awarded;

    // Enrich contact & subscriber profile
    const enrichTarget = (target) => {
        if (!target) return;
        target.lastNpsScore = npsScore;
        target.lastNpsCategory = npsCategory;
        if (feedback.discoveryChannel) target.discoveryChannel = feedback.discoveryChannel;
        if (feedback.monthlyVolumeBracket) target.monthlyVolumeBracket = feedback.monthlyVolumeBracket;
        if (interestedProducts.length > 0) {
            const existingP = Array.isArray(target.interestedProducts) ? target.interestedProducts : [];
            target.interestedProducts = [...new Set([...existingP, ...interestedProducts])].slice(0, 8);
        }
    };
    enrichTarget(identity.matchedContact);
    enrichTarget(identity.matchedSub);

    // Closed-loop Automation: Auto-Recovery Ticket for Detractors or low CSAT
    const isLowScore =
        npsScore <= 6 ||
        qualityRating <= 2 ||
        deliveryRating <= 2 ||
        courtesyRating <= 2 ||
        overallRating <= 2;

    let createdTicket = null;
    if (isLowScore) {
        const existingAutoTicket = db.tickets.find(t =>
            t.source === 'survey_auto_recovery' &&
            t.permitNumber === permitNumber &&
            t.status === 'OPEN'
        );
        if (!existingAutoTicket) {
            const ticketId = Math.floor(10000 + Math.random() * 90000).toString();
            const now = Date.now();
            const targetChatId = feedback.chatId || identity.telegramId || identity.baleId || '';
            const targetPlatform = targetChatId
                ? (feedback.platform === 'bale' || (!feedback.platform && identity.baleId && !identity.telegramId) ? 'bale' : 'telegram')
                : 'web';

            const summaryLines = [
                `🚨 تیکت خودکار بازیابی رضایت مشتری (حواله #${permitNumber})`,
                `👤 مشتری: ${feedback.customerName}${feedback.customerPhone ? ` | تماس: ${feedback.customerPhone}` : ''}`,
                `📊 شاخص NPS: ${npsScore}/10 (${npsCategory === 'detractor' ? 'ناراضی / ریسک ریزش' : 'نیازمند پیگیری'})`,
                `⭐ ریزنمرات CSAT: کیفیت ${qualityRating}/5 | تحویل ${deliveryRating}/5 | رفتار راننده ${courtesyRating}/5 | سهولت خرید ${cesScore}/5`,
                feedback.topBuyingDriver ? `🎯 معیار خرید: ${feedback.topBuyingDriver}` : '',
                feedback.monthlyVolumeBracket ? `📦 مصرف ماهانه برآوردی: ${feedback.monthlyVolumeBracket}` : '',
                feedback.comment ? `💬 متن دیدگاه مشتری:\n«${feedback.comment}»` : '💬 توضیح متنی ثبت نشده است.'
            ].filter(Boolean).join('\n');

            createdTicket = {
                id: ticketId,
                chatId: targetChatId,
                platform: targetPlatform,
                customerName: feedback.customerName,
                customerMobile: feedback.customerPhone || '',
                subject: `بازیابی رضایت مشتری — حواله #${permitNumber}`,
                priority: 'URGENT',
                source: 'survey_auto_recovery',
                linkedSurveyId: feedback.id,
                permitNumber,
                npsScore,
                csatAvg,
                messages: [{
                    id: `msg_${crypto.randomBytes(4).toString('hex')}`,
                    sender: 'customer',
                    text: summaryLines,
                    timestamp: new Date(now).toISOString()
                }],
                status: 'OPEN',
                createdAt: now,
                updatedAt: now
            };

            db.tickets.unshift(createdTicket);
            feedback.autoTicketId = ticketId;
        }
    }

    db.customerFeedbacks.unshift(feedback);
    if (db.customerFeedbacks.length > 10000) {
        db.customerFeedbacks = db.customerFeedbacks.slice(0, 10000);
    }

    saveDb(db);

    if (createdTicket && typeof callbacks.onAutoTicketCreated === 'function') {
        try {
            await callbacks.onAutoTicketCreated(createdTicket, feedback);
        } catch (err) {
            console.warn('[CustomerMarketing] Auto-ticket callback warning:', err?.message);
        }
    }

    return {
        feedback,
        loyalty: loyaltyResult,
        autoTicket: createdTicket,
        identity
    };
};

// --- SCIENTIFIC DIAGNOSTIC & KEY-DRIVER ANALYTICS ENGINE ---

const normalize1to5 = (val) => {
    const n = Math.min(5, Math.max(1, Number(val) || 5));
    return Number((((n - 1) / 4) * 100).toFixed(1));
};

const normalize0to10 = (val) => {
    const n = Math.min(10, Math.max(0, Number(val) || 0));
    return Number((n * 10).toFixed(1));
};

const extractNumericStats = (values = []) => {
    const nums = values.filter(v => Number.isFinite(v));
    const n = nums.length;
    if (n === 0) return { n: 0, mean: null, stdDev: null };
    const mean = nums.reduce((a, b) => a + b, 0) / n;
    if (n < 2) return { n, mean, stdDev: 0 };
    const variance = nums.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / (n - 1);
    return { n, mean, stdDev: Math.sqrt(variance) };
};

const computePercentileRank = (value, allValues = []) => {
    const nums = allValues.filter(v => Number.isFinite(v));
    if (nums.length < 3 || !Number.isFinite(value)) return null;
    let below = 0;
    let equal = 0;
    for (const v of nums) {
        if (v < value) below++;
        else if (Math.abs(v - value) < 0.0001) equal++;
    }
    return Number((((below + 0.5 * equal) / nums.length) * 100).toFixed(1));
};

const resolveSourceLabel = (source) => {
    if (source === 'telegram_bot') return 'بات تلگرام';
    if (source === 'bale_bot') return 'بات بله';
    return 'فرم وب پورتال';
};

const getOrthogonalWeightsForFeedback = (fb) => {
    const isBot = fb?.source === 'telegram_bot' || fb?.source === 'bale_bot';
    if (isBot) {
        return {
            isBot: true,
            weights: {
                quality: 0.35,
                delivery: 0.30,
                courtesy: 0,
                support: 0,
                overall: 0,
                ces: 0.15,
                nps: 0.20
            }
        };
    }
    return {
        isBot: false,
        weights: {
            quality: 0.25,
            delivery: 0.20,
            courtesy: 0.10,
            support: 0.15,
            overall: 0,
            ces: 0.15,
            nps: 0.15
        }
    };
};

const extractFeedbackDimensionValue = (fb, key) => {
    const q = clampScore(fb?.qualityRating, 1, 5, 5);
    const d = clampScore(fb?.deliveryRating, 1, 5, 5);
    const c = clampScore(fb?.courtesyRating, 1, 5, d);
    const s = clampScore(fb?.supportRating, 1, 5, q);
    const o = clampScore(fb?.overallRating, 1, 5, Math.round((q + d) / 2));
    const ces = clampScore(fb?.cesScore, 1, 5, o);
    const nps = Number.isFinite(Number(fb?.npsScore))
        ? Math.min(10, Math.max(0, Math.round(Number(fb.npsScore))))
        : (o >= 5 ? 9 : o === 4 ? 8 : o === 3 ? 6 : o === 2 ? 3 : 1);

    switch (key) {
        case 'quality': return { raw: q, maxScale: 5, norm: normalize1to5(q) };
        case 'delivery': return { raw: d, maxScale: 5, norm: normalize1to5(d) };
        case 'courtesy': return { raw: c, maxScale: 5, norm: normalize1to5(c) };
        case 'support': return { raw: s, maxScale: 5, norm: normalize1to5(s) };
        case 'overall': return { raw: o, maxScale: 5, norm: normalize1to5(o) };
        case 'ces': return { raw: ces, maxScale: 5, norm: normalize1to5(ces) };
        case 'nps': return { raw: nps, maxScale: 10, norm: normalize0to10(nps) };
        default: return { raw: o, maxScale: 5, norm: normalize1to5(o) };
    }
};

const computeCompositeCxIndex = (fb) => {
    const { weights } = getOrthogonalWeightsForFeedback(fb);
    let score = 0;
    for (const [k, w] of Object.entries(weights)) {
        if (w <= 0) continue;
        score += extractFeedbackDimensionValue(fb, k).norm * w;
    }
    return Number(Math.min(100, Math.max(0, score)).toFixed(1));
};

const THEME_CLUSTERS = [
    {
        themeId: 'yarn_quality_pos',
        label: 'کیفیت و یکنواختی مطلوب نخ',
        polarity: 'positive',
        keywords: ['عالی', 'باکیفیت', 'یکدست', 'یکنواخت', 'تمیز', 'مرغوب', 'بدون گره', 'نخ خوب', 'راضی']
    },
    {
        themeId: 'yarn_quality_neg',
        label: 'ایراد کیفیت، پرز یا یکنواختی نخ',
        polarity: 'negative',
        keywords: ['پرز', 'گره', 'پارگی', 'بی کیفیت', 'ناجور', 'یکنواخت نیست', 'نخ بد', 'ضایعات', 'دوک خراب', 'اشکال فنی', 'تفاوت شید', 'دورنگ']
    },
    {
        themeId: 'delivery_pos',
        label: 'ارسال به‌موقع و سرعت تحویل',
        polarity: 'positive',
        keywords: ['سریع', 'به موقع', 'سر وقت', 'بموقع', 'خوش قول', 'تحویل عالی', 'ارسال سریع']
    },
    {
        themeId: 'delivery_neg',
        label: 'تاخیر ارسال یا ناهماهنگی بارگیری',
        polarity: 'negative',
        keywords: ['تاخیر', 'دیر', 'معطلی', 'بدقولی', 'بارگیری', 'دیر رسید', 'عقب افتاد', 'ناقص']
    },
    {
        themeId: 'packaging_neg',
        label: 'آسیب بسته‌بندی یا کارتن',
        polarity: 'negative',
        keywords: ['کارتن', 'بسته بندی', 'پاره', 'له شد', 'خیس', 'رطوبت', 'شکسته', 'لیبل']
    },
    {
        themeId: 'driver_courtesy_neg',
        label: 'نارضایتی از راننده یا حمل‌ونقل',
        polarity: 'negative',
        keywords: ['راننده', 'کرایه', 'تخلیه', 'بدبرخورد', 'بی ادب', 'تند']
    },
    {
        themeId: 'price_credit_neg',
        label: 'فشار قیمتی یا شرایط تسویه/چک',
        polarity: 'negative',
        keywords: ['گران', 'قیمت بالا', 'رقبا ارزان', 'ارزان تر', 'تخفیف', 'چک', 'نقدی', 'مدت دار', 'تسویه', 'گرون']
    },
    {
        themeId: 'support_sales_pos',
        label: 'همراهی و پیگیری حرفه‌ای فروش',
        polarity: 'positive',
        keywords: ['پیگیری', 'محترم', 'پاسخگو', 'خوش برخورد', 'همکاری خوب', 'پشتیبانی']
    },
    {
        themeId: 'support_sales_neg',
        label: 'ضعف پاسخگویی یا پیگیری فروش',
        polarity: 'negative',
        keywords: ['پاسخگو نیست', 'جواب نمیدن', 'پیگیری نکردن', 'بی توجه', 'فراموش']
    }
];

const extractDomainThemes = (comment = '', competitorBenchmark = '') => {
    const norm = normalizeExactName(`${comment} ${competitorBenchmark}`);
    if (!norm) return [];
    const results = [];
    for (const cluster of THEME_CLUSTERS) {
        const matched = cluster.keywords.filter(kw => norm.includes(normalizeExactName(kw)));
        if (matched.length > 0) {
            results.push({
                themeId: cluster.themeId,
                label: cluster.label,
                polarity: cluster.polarity,
                matchedKeywords: matched.slice(0, 4)
            });
        }
    }
    return results;
};

export const analyzeFeedbackScientifically = (feedback, allFeedbacks = [], db = null) => {
    if (!feedback) return null;

    const cohortList = Array.isArray(allFeedbacks) && allFeedbacks.length > 0 ? allFeedbacks : [feedback];
    const sampleN = cohortList.length;
    const { isBot, weights } = getOrthogonalWeightsForFeedback(feedback);

    const compositeCxIndex = computeCompositeCxIndex(feedback);
    const cohortCxValues = cohortList.map(computeCompositeCxIndex);
    const cohortCxStats = extractNumericStats(cohortCxValues);

    const cohortMeanCxIndex = cohortCxStats.mean !== null ? Number(cohortCxStats.mean.toFixed(1)) : null;
    const cohortStdDevCxIndex = cohortCxStats.stdDev !== null ? Number(cohortCxStats.stdDev.toFixed(1)) : null;
    const cohortDeltaCx = cohortMeanCxIndex !== null ? Number((compositeCxIndex - cohortMeanCxIndex).toFixed(1)) : null;
    const cohortZScoreCx =
        sampleN >= 3 && cohortCxStats.stdDev && cohortCxStats.stdDev > 0.001
            ? Number(((compositeCxIndex - cohortCxStats.mean) / cohortCxStats.stdDev).toFixed(2))
            : null;
    const cohortPercentileCx = computePercentileRank(compositeCxIndex, cohortCxValues);

    const statisticalReliabilityNote =
        sampleN >= 30
            ? `مقایسه با ${sampleN} نظرسنجی ثبت‌شده (معتبر آماری برای تحلیل انحراف معیار و صدک)`
            : sampleN >= 3
                ? `مقایسه با ${sampleN} نظرسنجی ثبت‌شده (نمونه در حال تکمیل — تفسیر Z-Score با احتیاط)`
                : 'تعداد کل نظرسنجی‌ها کمتر از ۳ مورد است؛ شاخص‌ها بر پایه امتیاز مطلق فردی محاسبه شده‌اند.';

    const dimConfigs = [
        {
            key: 'quality',
            label: 'کیفیت و یکنواختی محصول',
            mode: 'direct'
        },
        {
            key: 'delivery',
            label: isBot ? 'زمان‌بندی ارسال و برخورد راننده (تجمیعی بات)' : 'زمان‌بندی ارسال و تحویل',
            mode: isBot ? 'combined_in_bot' : 'direct'
        },
        {
            key: 'courtesy',
            label: 'رفتار راننده و تحویل فیزیکی',
            mode: isBot ? 'combined_in_bot' : 'direct'
        },
        {
            key: 'support',
            label: 'پاسخگویی فروش و پشتیبانی',
            mode: isBot ? 'derived_average_in_bot' : 'direct'
        },
        {
            key: 'overall',
            label: 'رضایت کلی از خرید',
            mode: isBot ? 'derived_average_in_bot' : 'direct'
        },
        {
            key: 'ces',
            label: 'سهولت فرآیند خرید (CES)',
            mode: 'direct'
        },
        {
            key: 'nps',
            label: 'شاخص وفاداری و معرفی (NPS)',
            mode: 'direct'
        }
    ];

    const rawDims = dimConfigs.map(cfg => {
        const current = extractFeedbackDimensionValue(feedback, cfg.key);
        const weight = weights[cfg.key] || 0;
        const cohortRaws = cohortList.map(f => extractFeedbackDimensionValue(f, cfg.key).raw);
        const cohortNorms = cohortList.map(f => extractFeedbackDimensionValue(f, cfg.key).norm);
        const statsRaw = extractNumericStats(cohortRaws);
        const statsNorm = extractNumericStats(cohortNorms);

        const cohortMeanRaw = statsRaw.mean !== null ? Number(statsRaw.mean.toFixed(2)) : null;
        const cohortStdDevRaw = statsRaw.stdDev !== null ? Number(statsRaw.stdDev.toFixed(2)) : null;
        const cohortMeanNorm = statsNorm.mean !== null ? Number(statsNorm.mean.toFixed(1)) : null;
        const deltaRaw = cohortMeanRaw !== null ? Number((current.raw - cohortMeanRaw).toFixed(2)) : null;
        const deltaNorm = cohortMeanNorm !== null ? Number((current.norm - cohortMeanNorm).toFixed(1)) : null;
        const zScore =
            sampleN >= 3 && statsRaw.stdDev && statsRaw.stdDev > 0.001
                ? Number(((current.raw - statsRaw.mean) / statsRaw.stdDev).toFixed(2))
                : null;
        const percentileRank = computePercentileRank(current.raw, cohortRaws);

        let status = 'acceptable';
        if (current.norm >= 80) status = 'strength';
        else if (current.norm >= 60) status = 'acceptable';
        else if (current.norm >= 40) status = 'weakness';
        else status = 'critical';

        const deficitWeightedPoints = weight > 0 ? Number(((100 - current.norm) * weight).toFixed(2)) : 0;

        return {
            key: cfg.key,
            label: cfg.label,
            rawValue: current.raw,
            maxScale: current.maxScale,
            normalizedScore: current.norm,
            weightPct: Math.round(weight * 100),
            measurementMode: cfg.mode,
            cohortMeanRaw,
            cohortStdDevRaw,
            cohortMeanNorm,
            deltaRaw,
            deltaNorm,
            zScore,
            percentileRank,
            status,
            deficitWeightedPoints,
            shareOfLossPct: 0
        };
    });

    const totalDeficit = rawDims.reduce((s, d) => s + d.deficitWeightedPoints, 0);
    const dimensions = rawDims.map(d => ({
        ...d,
        shareOfLossPct: totalDeficit > 0 && d.deficitWeightedPoints > 0
            ? Number(((d.deficitWeightedPoints / totalDeficit) * 100).toFixed(1))
            : 0
    }));

    const npsScore = extractFeedbackDimensionValue(feedback, 'nps').raw;
    const npsCategory = feedback.npsCategory || (npsScore >= 9 ? 'promoter' : npsScore >= 7 ? 'passive' : 'detractor');
    const csatAvg = Number(feedback.csatAvg || extractFeedbackDimensionValue(feedback, 'overall').raw);
    const cesScore = extractFeedbackDimensionValue(feedback, 'ces').raw;

    let verdictTier = 'good';
    let verdictLabel = 'مطلوب با نقاط قابل بهبود';
    if (compositeCxIndex >= 85 && npsScore >= 9) {
        verdictTier = 'excellent';
        verdictLabel = 'عالی / پیشرو (تجربه بسیار موفق)';
    } else if (compositeCxIndex < 55 || npsScore <= 6 || dimensions.some(d => d.weightPct > 0 && d.normalizedScore <= 25)) {
        verdictTier = 'critical';
        verdictLabel = 'بحرانی / نیازمند مداخله فوری';
    } else if (compositeCxIndex < 75 || npsScore <= 7) {
        verdictTier = 'borderline';
        verdictLabel = 'مرزی / مستعد بهبود';
    }

    // Positive & Negative root-cause breakdown over independent weighted dimensions
    const weightedDims = dimensions.filter(d => d.weightPct > 0);
    const positiveDrivers = weightedDims
        .filter(d => d.normalizedScore >= 75)
        .sort((a, b) => (b.normalizedScore * b.weightPct) - (a.normalizedScore * a.weightPct))
        .map(d => ({
            label: d.label,
            scoreText: `${d.rawValue}/${d.maxScale} (${d.normalizedScore}٪)`,
            impactNote: d.deltaNorm !== null
                ? (d.deltaNorm >= 0 ? `${d.deltaNorm}+ واحد بالاتر از میانگین کارخانه (وزن ${d.weightPct}٪)` : `عملکرد قابل قبول با وزن ${d.weightPct}٪`)
                : `نقطه قوت کلیدی با وزن ${d.weightPct}٪`
        }));

    const negativeDrivers = weightedDims
        .filter(d => d.shareOfLossPct > 0)
        .sort((a, b) => b.shareOfLossPct - a.shareOfLossPct)
        .map(d => ({
            label: d.label,
            scoreText: `${d.rawValue}/${d.maxScale} (${d.normalizedScore}٪)`,
            shareOfLossPct: d.shareOfLossPct,
            gapNote: d.deltaNorm !== null && d.deltaNorm < 0
                ? `${Math.abs(d.deltaNorm)} واحد پایین‌تر از میانگین مشتریان (${d.shareOfLossPct}٪ سهم از افت کل تجربه)`
                : `عامل ${d.shareOfLossPct}٪ از فاصله با امتیاز کامل ۱۰۰`
        }));

    // Strategic Priority Mismatch Check (Buying Driver vs Actual Score)
    const priorityMismatchAlerts = [];
    const driverText = String(feedback.topBuyingDriver || '').trim();
    if (driverText) {
        const qualityDim = dimensions.find(d => d.key === 'quality');
        const deliveryDim = dimensions.find(d => d.key === 'delivery');
        const supportDim = dimensions.find(d => d.key === 'support');
        const cesDim = dimensions.find(d => d.key === 'ces');

        if (driverText.includes('کیفیت') && qualityDim && qualityDim.rawValue <= 3) {
            priorityMismatchAlerts.push({
                buyingDriver: driverText,
                relatedDimensionLabel: qualityDim.label,
                actualScoreText: `${qualityDim.rawValue}/5`,
                explanation: 'اولویت اول این مشتری «کیفیت نخ» بوده اما نمره کیفیت در این ارسال پایین است؛ ریسک از دست رفتن مشتری بسیار بالاست.'
            });
        }
        if ((driverText.includes('تحویل') || driverText.includes('موجودی')) && deliveryDim && deliveryDim.rawValue <= 3) {
            priorityMismatchAlerts.push({
                buyingDriver: driverText,
                relatedDimensionLabel: deliveryDim.label,
                actualScoreText: `${deliveryDim.rawValue}/5`,
                explanation: 'مشتری روی تحویل به‌موقع حساس است اما زمان‌بندی ارسال در این سفارش رضایت‌بخش نبوده است.'
            });
        }
        if (driverText.includes('فروش') && supportDim && supportDim.rawValue <= 3) {
            priorityMismatchAlerts.push({
                buyingDriver: driverText,
                relatedDimensionLabel: supportDim.label,
                actualScoreText: `${supportDim.rawValue}/5`,
                explanation: 'معیار انتخاب مشتری پاسخگویی تیم فروش است اما امتیاز پشتیبانی/فروش پایین ثبت شده است.'
            });
        }
        if (driverText.includes('پرداخت') && cesDim && cesDim.rawValue <= 3) {
            priorityMismatchAlerts.push({
                buyingDriver: driverText,
                relatedDimensionLabel: cesDim.label,
                actualScoreText: `${cesDim.rawValue}/5`,
                explanation: 'مشتری به‌دنبال تسهیل شرایط خرید و پرداخت است اما اصطکاک یا سختی در فرآیند (CES) تجربه کرده است.'
            });
        }
    }

    // CSAT vs NPS Paradox Test
    const minWeightedCsatRaw = Math.min(
        ...['quality', 'delivery', 'ces'].map(k => extractFeedbackDimensionValue(feedback, k).raw)
    );
    let consistencyCheck;
    if (csatAvg >= 4.0 && npsScore <= 6) {
        consistencyCheck = {
            status: 'hidden_dissatisfaction_paradox',
            title: 'پارادوکس رضایت عملیاتی در کنار عدم تمایل به معرفی',
            explanation:
                'مشتری به کیفیت و ارسال نمره خوبی داده (CSAT ≥ 4) اما شاخص معرفی (NPS ≤ 6) پایین است. معمولاً ریشه این وضعیت عوامل غیردرونی مانند قیمت رقبا، شرایط تسویه/چک، یا ابهام در پیگیری فروش است.'
        };
    } else if (npsScore >= 8 && minWeightedCsatRaw <= 2) {
        consistencyCheck = {
            status: 'resilient_relationship_paradox',
            title: 'وفاداری رابطه‌ای بالا با وجود نقص عملیاتی در این محموله',
            explanation:
                'با وجود نمره ضعیف در یکی از بخش‌های عملیاتی (≤ 2/5)، مشتری همچنان حاضر به معرفی کارخانه است (NPS ≥ 8). این سرمایه اعتماد نباید با تکرار خطا از بین برود.'
        };
    } else if (npsScore >= 9) {
        consistencyCheck = {
            status: 'consistent_positive',
            title: 'هم‌سویی کامل شاخص‌های عملیاتی و وفاداری',
            explanation: 'امتیازات کیفیت، تحویل، سهولت خرید و شاخص معرفی (NPS) همگی در محدوده مروج و هم‌راستا قرار دارند.'
        };
    } else if (npsScore <= 6) {
        consistencyCheck = {
            status: 'consistent_negative',
            title: 'تطابق نارضایتی عملیاتی با کاهش وفاداری',
            explanation: 'افت امتیاز در شاخص‌های عملیاتی مستقیماً منجر به افت شاخص معرفی (NPS) شده است و نیاز به رفع گلوگاه اصلی دارد.'
        };
    } else {
        consistencyCheck = {
            status: 'consistent_neutral',
            title: 'وضعیت خنثی و نیازمند ارتقا به مروج',
            explanation: 'مشتری رضایت نسبی دارد اما تجربه به حد متمایز برای معرفی فعال نرسیده است.'
        };
    }

    // Determine primary diagnostic headline ("چرا خوب بوده یا بد بوده است؟")
    let primaryCauseTitle = '';
    let primaryCauseType = 'strength_driver';
    if (priorityMismatchAlerts.length > 0) {
        primaryCauseType = 'priority_mismatch';
        primaryCauseTitle = `عدم تطابق با معیار اصلی مشتری (${priorityMismatchAlerts[0].buyingDriver} ← ${priorityMismatchAlerts[0].actualScoreText})`;
    } else if (consistencyCheck.status === 'hidden_dissatisfaction_paradox') {
        primaryCauseType = 'paradox_warning';
        primaryCauseTitle = 'پارادوکس پنهان: کیفیت و تحویل خوب ولی عدم تمایل به معرفی (احتمالاً قیمت/شرایط/رقبا)';
    } else if (negativeDrivers.length > 0 && (verdictTier === 'critical' || verdictTier === 'borderline')) {
        primaryCauseType = 'operational_deficit';
        const topNeg = negativeDrivers[0];
        const secondNeg = negativeDrivers[1];
        primaryCauseTitle = secondNeg && secondNeg.shareOfLossPct >= 20
            ? `اصلی‌ترین علت افت تجربه: «${topNeg.label}» (${topNeg.shareOfLossPct}٪ از افت) و سپس «${secondNeg.label}» (${secondNeg.shareOfLossPct}٪)`
            : `اصلی‌ترین علت افت تجربه: «${topNeg.label}» با سهم ${topNeg.shareOfLossPct}٪ از کاهش امتیاز`;
    } else if (positiveDrivers.length > 0) {
        primaryCauseType = 'strength_driver';
        const topTwo = positiveDrivers.slice(0, 2).map(p => p.label).join(' و ');
        primaryCauseTitle = `پیشران اصلی رضایت بالا: عملکرد ممتاز در «${topTwo}»`;
    } else {
        primaryCauseTitle = 'تجربه متعادل در کلیه شاخص‌های ارزیابی';
    }

    const verdictSummary =
        verdictTier === 'excellent'
            ? `شاخص کل تجربه (CX) برابر ${compositeCxIndex} از ۱۰۰ و مشتری در سطح مروج (NPS ${npsScore}) است. نقاط قوت اصلی در «${positiveDrivers.slice(0, 2).map(p => p.label).join('، ') || 'همه ابعاد'}» ثبت شده است.`
            : verdictTier === 'critical'
                ? `شاخص کل تجربه (CX) به ${compositeCxIndex} از ۱۰۰ افت کرده است. ${negativeDrivers[0] ? `بیشترین سهم افت مربوط به «${negativeDrivers[0].label}» (${negativeDrivers[0].shareOfLossPct}٪)` : 'شاخص وفاداری در محدوده ناراضی است'}.`
                : `شاخص کل تجربه (CX) برابر ${compositeCxIndex} از ۱۰۰ است. ${negativeDrivers[0] ? `گلوگاه اصلی بهبود، «${negativeDrivers[0].label}» (${negativeDrivers[0].shareOfLossPct}٪ سهم از فاصله با امتیاز ۱۰۰) است.` : 'عملکرد در سطح متوسط ارزیابی می‌شود.'}`;

    // Qualitative Theme Extraction
    const extractedThemes = extractDomainThemes(feedback.comment || '', feedback.competitorBenchmark || '');

    // Historical Trend for the same customer
    const currentTs = Date.parse(feedback.submittedAt || '') || 0;
    const priorFeedbacks = cohortList
        .filter(f =>
            f.id !== feedback.id &&
            f.customerKey &&
            feedback.customerKey &&
            f.customerKey === feedback.customerKey &&
            ((Date.parse(f.submittedAt || '') || 0) <= currentTs || currentTs === 0)
        )
        .sort((a, b) => (Date.parse(b.submittedAt || '') || 0) - (Date.parse(a.submittedAt || '') || 0));

    let historicalTrend = {
        previousCount: priorFeedbacks.length,
        previousCxIndex: null,
        cxDeltaVsPrevious: null,
        previousNps: null,
        npsDeltaVsPrevious: null,
        direction: 'first_submission',
        summary: 'اولین نظرسنجی ثبت‌شده برای این مشتری در سامانه است.'
    };
    if (priorFeedbacks.length > 0) {
        const prev = priorFeedbacks[0];
        const prevCx = computeCompositeCxIndex(prev);
        const prevNps = extractFeedbackDimensionValue(prev, 'nps').raw;
        const cxDelta = Number((compositeCxIndex - prevCx).toFixed(1));
        const npsDelta = npsScore - prevNps;
        const direction = cxDelta >= 5 ? 'improving' : cxDelta <= -5 ? 'declining' : 'stable';
        historicalTrend = {
            previousCount: priorFeedbacks.length,
            previousCxIndex: prevCx,
            cxDeltaVsPrevious: cxDelta,
            previousNps: prevNps,
            npsDeltaVsPrevious: npsDelta,
            direction,
            summary:
                direction === 'improving'
                    ? `روند صعودی: شاخص CX نسبت به حواله قبلی (#${prev.permitNumber}) به میزان +${cxDelta} واحد بهبود یافته است.`
                    : direction === 'declining'
                        ? `هشدار افت روند: شاخص CX نسبت به حواله قبلی (#${prev.permitNumber}) به میزان ${cxDelta} واحد کاهش یافته است.`
                        : `ثبات نسبی تجربه نسبت به ${priorFeedbacks.length} نظرسنجی قبلی این مشتری (اختلاف ${cxDelta >= 0 ? `+${cxDelta}` : cxDelta} واحد).`
        };
    }

    // Linked Exit Permit & Auto-Recovery Ticket Context
    let permitSummary = null;
    let autoTicket = null;
    if (db) {
        const permitNo = String(feedback.permitNumber || '').trim();
        if (permitNo && permitNo !== 'نامشخص' && permitNo !== 'عمومی') {
            const pm = (db.exitPermits || []).find(
                p => String(p.permitNumber || '') === permitNo || String(p.id || '') === permitNo
            );
            if (pm) {
                const items = Array.isArray(pm.items) && pm.items.length > 0 ? pm.items : [pm];
                const totalCartons = items.reduce((s, it) => s + (Number(it.deliveredCartonCount ?? it.cartonCount ?? 0) || 0), 0);
                const totalWeight = items.reduce((s, it) => s + (Number(it.deliveredWeight ?? it.weight ?? 0) || 0), 0);
                const goodsNames = [...new Set(items.map(it => it.goodsName || it.description).filter(Boolean))];
                permitSummary = {
                    permitNumber: String(pm.permitNumber || permitNo),
                    recipientName: pm.recipientName || (Array.isArray(pm.destinations) ? pm.destinations[0]?.recipientName : ''),
                    driverName: pm.driverName || '',
                    exitDate: pm.exitDate || pm.date || '',
                    totalCartons: Number(totalCartons.toFixed(1)),
                    totalWeight: Number(totalWeight.toFixed(1)),
                    goodsSummary: goodsNames.slice(0, 4).join('، '),
                    invoiceAmount: Number(feedback.invoiceAmount || 0)
                };
            }
        }
        if (feedback.autoTicketId) {
            const tk = (db.tickets || []).find(t => String(t.id) === String(feedback.autoTicketId));
            if (tk) {
                autoTicket = {
                    id: String(tk.id),
                    status: tk.status,
                    priority: tk.priority,
                    subject: tk.subject,
                    createdAt: tk.createdAt
                };
            }
        }
    }

    // Prescriptive Unit-Level Action Plan
    const recommendedActions = [];
    const qDim = dimensions.find(d => d.key === 'quality');
    const dDim = dimensions.find(d => d.key === 'delivery');
    const sDim = dimensions.find(d => d.key === 'support');
    const cesDim = dimensions.find(d => d.key === 'ces');

    if (qDim && qDim.rawValue <= 3) {
        recommendedActions.push({
            unit: 'کنترل کیفیت و تولید',
            urgency: qDim.rawValue <= 2 ? 'immediate' : 'short_term',
            action: `بررسی لات/بچ محصول حواله #${feedback.permitNumber || 'نامشخص'} و تماس فنی برای تشخیص ایراد یکنواختی یا بسته‌بندی.`
        });
    }
    if (dDim && dDim.rawValue <= 3) {
        recommendedActions.push({
            unit: 'لجستیک و انتظامات بارگیری',
            urgency: dDim.rawValue <= 2 ? 'immediate' : 'short_term',
            action: 'بررسی زمان خروج، هماهنگی راننده و بازنگری SLA تحویل جهت جلوگیری از تکرار تاخیر.'
        });
    }
    if ((sDim && sDim.rawValue <= 3) || (cesDim && cesDim.rawValue <= 3)) {
        recommendedActions.push({
            unit: 'سرپرست فروش و پشتیبانی',
            urgency: 'short_term',
            action: 'رفع گلوگاه ثبت سفارش/استعلام موجودی و اختصاص پیگیری مستقیم کارشناس فروش برای سفارش بعدی.'
        });
    }
    if (consistencyCheck.status === 'hidden_dissatisfaction_paradox' || String(feedback.priceSensitivity || '').includes('حساس به قیمت')) {
        recommendedActions.push({
            unit: 'مدیریت فروش و مالی',
            urgency: 'retention',
            action: 'ارائه پیشنهاد پلکانی تخفیف حجمی یا تسهیل شرایط تسویه/چک متناسب با حجم خرید ماهانه مشتری.'
        });
    }
    if (feedback.autoTicketId && (!autoTicket || autoTicket.status === 'OPEN')) {
        recommendedActions.push({
            unit: 'پشتیبانی بحران (Closed-Loop)',
            urgency: 'immediate',
            action: `پیگیری و بستن تیکت خودکار #${feedback.autoTicketId} حداکثر ظرف ۲۴ ساعت پس از تماس دلجویی با مشتری.`
        });
    }
    if (Array.isArray(feedback.interestedProducts) && feedback.interestedProducts.length > 0 && npsScore >= 7) {
        recommendedActions.push({
            unit: 'توسعه بازار و فروش مکمل',
            urgency: 'retention',
            action: `ارسال کاتالوگ/نمونه و قیمت روز محصولات درخواستی مشتری (${feedback.interestedProducts.join('، ')}) از طریق ربات.`
        });
    }
    if (verdictTier === 'excellent' && recommendedActions.length === 0) {
        recommendedActions.push({
            unit: 'باشگاه مشتریان و بازاریابی',
            urgency: 'retention',
            action: 'حفظ مشتری در سطح مروج وفادار، دعوت به معرفی همکاران صنفی و اولویت‌دهی در بارگیری آتی.'
        });
    }

    return {
        feedbackId: String(feedback.id),
        permitNumber: String(feedback.permitNumber || 'نامشخص'),
        customerKey: String(feedback.customerKey || ''),
        customerName: String(feedback.customerName || 'مشتری محترم'),
        customerPhone: feedback.customerPhone || '',
        source: feedback.source || 'web_portal',
        sourceLabel: resolveSourceLabel(feedback.source),
        submittedAt: feedback.submittedAt || '',
        isBotCompositeFlow: isBot,
        compositeCxIndex,
        cohortMeanCxIndex,
        cohortStdDevCxIndex,
        cohortDeltaCx,
        cohortZScoreCx,
        cohortPercentileCx,
        cohortSampleSize: sampleN,
        statisticalReliabilityNote,
        verdictTier,
        verdictLabel,
        verdictSummary,
        npsScore,
        npsCategory,
        csatAvg,
        cesScore,
        dimensions,
        rootCauseAnalysis: {
            primaryCauseTitle,
            primaryCauseType,
            positiveDrivers,
            negativeDrivers,
            priorityMismatchAlerts,
            consistencyCheck
        },
        qualitativeAnalysis: {
            comment: String(feedback.comment || '').trim(),
            competitorBenchmark: String(feedback.competitorBenchmark || '').trim(),
            extractedThemes,
            marketingProfile: {
                discoveryChannel: feedback.discoveryChannel || '',
                topBuyingDriver: feedback.topBuyingDriver || '',
                priceSensitivity: feedback.priceSensitivity || '',
                repurchaseIntent: feedback.repurchaseIntent || '',
                monthlyVolumeBracket: feedback.monthlyVolumeBracket || '',
                interestedProducts: Array.isArray(feedback.interestedProducts) ? feedback.interestedProducts : [],
                invoiceAmount: Number(feedback.invoiceAmount || 0)
            }
        },
        historicalTrend,
        linkedContext: {
            permitSummary,
            autoTicket
        },
        recommendedActions
    };
};

export const buildFeedbackDiagnosticSummary = (feedback, allFeedbacks = []) => {
    const report = analyzeFeedbackScientifically(feedback, allFeedbacks, null);
    if (!report) return undefined;
    return {
        compositeCxIndex: report.compositeCxIndex,
        verdictTier: report.verdictTier,
        verdictLabel: report.verdictLabel,
        primaryReason: report.rootCauseAnalysis.primaryCauseTitle,
        hasParadox:
            report.rootCauseAnalysis.consistencyCheck.status === 'hidden_dissatisfaction_paradox' ||
            report.rootCauseAnalysis.consistencyCheck.status === 'resilient_relationship_paradox',
        hasPriorityMismatch: report.rootCauseAnalysis.priorityMismatchAlerts.length > 0
    };
};

export const computeKeyDriversAnalysis = (feedbacks = []) => {
    const factors = [
        { key: 'qualityRating', dimKey: 'quality', label: 'کیفیت و یکنواختی محصول' },
        { key: 'deliveryRating', dimKey: 'delivery', label: 'زمان‌بندی ارسال و تحویل' },
        { key: 'courtesyRating', dimKey: 'courtesy', label: 'رفتار راننده و تحویل فیزیکی' },
        { key: 'supportRating', dimKey: 'support', label: 'پاسخگویی فروش و پشتیبانی' },
        { key: 'cesScore', dimKey: 'ces', label: 'سهولت فرآیند خرید (CES)' }
    ];

    const n = Array.isArray(feedbacks) ? feedbacks.length : 0;
    const npsValues = (feedbacks || []).map(fb => extractFeedbackDimensionValue(fb, 'nps').raw);

    return factors.map(f => {
        const xs = (feedbacks || []).map(fb => extractFeedbackDimensionValue(fb, f.dimKey).raw);
        const statsX = extractNumericStats(xs);
        const statsY = extractNumericStats(npsValues);
        const meanScore = statsX.mean !== null ? Number(statsX.mean.toFixed(2)) : 0;
        const stdDevScore = statsX.stdDev !== null ? Number(statsX.stdDev.toFixed(2)) : 0;

        if (n < 5) {
            return {
                key: f.key,
                label: f.label,
                sampleSize: n,
                meanScore,
                stdDevScore,
                pearsonRWithNps: null,
                rSquaredPct: null,
                impactTier: 'insufficient_variance',
                quadrant: 'insufficient_data',
                quadrantLabel: 'نیازمند حداقل ۵ نظرسنجی'
            };
        }

        let num = 0;
        let denX = 0;
        let denY = 0;
        for (let i = 0; i < n; i++) {
            const dx = xs[i] - statsX.mean;
            const dy = npsValues[i] - statsY.mean;
            num += dx * dy;
            denX += dx * dx;
            denY += dy * dy;
        }

        if (denX <= 0.0001 || denY <= 0.0001) {
            return {
                key: f.key,
                label: f.label,
                sampleSize: n,
                meanScore,
                stdDevScore,
                pearsonRWithNps: null,
                rSquaredPct: null,
                impactTier: 'insufficient_variance',
                quadrant: meanScore >= 4.0 ? 'maintain_standard' : 'secondary_monitor',
                quadrantLabel: meanScore >= 4.0 ? 'امتیاز یکنواخت بالا (بدون واریانس)' : 'بدون واریانس آماری کافی'
            };
        }

        const r = Number(Math.min(1, Math.max(-1, num / Math.sqrt(denX * denY))).toFixed(3));
        const r2 = Number((r * r * 100).toFixed(1));
        const absR = Math.abs(r);
        const impactTier = absR >= 0.45 ? 'high' : absR >= 0.25 ? 'moderate' : 'low';
        const isHighImpact = r >= 0.35;
        const isHighScore = meanScore >= 4.0;

        let quadrant;
        let quadrantLabel;
        if (isHighImpact && isHighScore) {
            quadrant = 'competitive_advantage';
            quadrantLabel = 'مزیت رقابتی پایدار';
        } else if (isHighImpact && !isHighScore) {
            quadrant = 'critical_bottleneck';
            quadrantLabel = 'گلوگاه بحرانی بهبود';
        } else if (!isHighImpact && isHighScore) {
            quadrant = 'maintain_standard';
            quadrantLabel = 'حفظ استاندارد فعلی';
        } else {
            quadrant = 'secondary_monitor';
            quadrantLabel = 'پایش ثانویه';
        }

        return {
            key: f.key,
            label: f.label,
            sampleSize: n,
            meanScore,
            stdDevScore,
            pearsonRWithNps: r,
            rSquaredPct: r2,
            impactTier,
            quadrant,
            quadrantLabel
        };
    });
};

export const computeDigitalMarketingAnalytics = (db, filters = {}) => {
    const rawFeedbacks = Array.isArray(db?.customerFeedbacks) ? db.customerFeedbacks : [];
    const invites = Array.isArray(db?.surveyInvites) ? db.surveyInvites : [];
    const ledger = Array.isArray(db?.loyaltyLedger) ? db.loyaltyLedger : [];
    const tickets = Array.isArray(db?.tickets) ? db.tickets : [];
    const permits = Array.isArray(db?.exitPermits) ? db.exitPermits : [];
    const subscribers = Array.isArray(db?.botSubscribers) ? db.botSubscribers : [];
    const campaigns = Array.isArray(db?.marketingCampaigns) ? db.marketingCampaigns : [];
    const settings = db?.settings || {};
    const salesContacts = Array.isArray(settings.salesContacts) ? settings.salesContacts : [];

    const fromMs = filters.fromDate ? Date.parse(filters.fromDate) : 0;
    const toMs = filters.toDate ? Date.parse(filters.toDate) + 86400000 : Number.MAX_SAFE_INTEGER;
    const channelFilter = String(filters.channel || '').trim();
    const productFilter = String(filters.product || '').trim();
    const sourceFilter = String(filters.source || '').trim();

    const feedbacks = rawFeedbacks.filter(fb => {
        const ts = Date.parse(fb.submittedAt || '') || 0;
        if (fromMs && ts < fromMs) return false;
        if (toMs < Number.MAX_SAFE_INTEGER && ts > toMs) return false;
        if (channelFilter && fb.discoveryChannel !== channelFilter) return false;
        if (sourceFilter && fb.source !== sourceFilter) return false;
        if (productFilter && !(Array.isArray(fb.interestedProducts) && fb.interestedProducts.includes(productFilter))) return false;
        return true;
    });

    const n = feedbacks.length;
    const completedInvites = invites.filter(i => i.status === 'completed').length;
    const openedInvites = invites.filter(i => i.status === 'opened' || i.status === 'completed').length;
    const totalInvitesSent = invites.length;
    const responseRatePct = totalInvitesSent > 0 ? Number(((completedInvites / totalInvitesSent) * 100).toFixed(1)) : (n > 0 ? 100 : 0);
    const botConversionRatePct = totalInvitesSent > 0 ? Number(((openedInvites / totalInvitesSent) * 100).toFixed(1)) : 0;

    // 95% confidence margin of error for proportion
    const marginOfError95Pct = n >= 5 ? Number((1.96 * Math.sqrt(0.25 / n) * 100).toFixed(1)) : null;
    const validityLabel = n >= 30 ? 'جامعه آماری معتبر (قابل تعمیم)' : n >= 10 ? 'نمونه در حال تکمیل' : 'نمونه اولیه (نیازمند داده بیشتر)';

    let promoters = 0;
    let passives = 0;
    let detractors = 0;
    let weightedPromoters = 0;
    let weightedDetractors = 0;
    let totalRevenueWeight = 0;

    let sumQ = 0, sumD = 0, sumC = 0, sumS = 0, sumO = 0, sumCes = 0, countCes = 0;

    const discoveryMap = new Map();
    const driverMap = new Map();
    const priceSensitivityMap = new Map();
    const repurchaseMap = new Map();
    const volumeMap = new Map();
    const productOppMap = new Map();
    const sourceMap = new Map();

    const volumeMidpoints = new Map(SURVEY_TAXONOMY.monthlyVolumeBrackets.map(b => [b.label, b.midpointTons]));
    let estimatedMonthlyTons = 0;

    for (const fb of feedbacks) {
        const nps = Number.isFinite(Number(fb.npsScore)) ? Number(fb.npsScore) : (Number(fb.overallRating || 5) >= 5 ? 9 : 7);
        const cat = fb.npsCategory || (nps >= 9 ? 'promoter' : nps >= 7 ? 'passive' : 'detractor');
        const weight = Math.max(1, Number(fb.invoiceAmount || 0) || 1);

        if (cat === 'promoter') { promoters++; weightedPromoters += weight; }
        else if (cat === 'passive') { passives++; }
        else { detractors++; weightedDetractors += weight; }
        totalRevenueWeight += weight;

        sumQ += Number(fb.qualityRating || 5);
        sumD += Number(fb.deliveryRating || 5);
        sumC += Number(fb.courtesyRating || fb.deliveryRating || 5);
        sumS += Number(fb.supportRating || fb.qualityRating || 5);
        sumO += Number(fb.overallRating || 5);
        if (fb.cesScore) {
            sumCes += Number(fb.cesScore);
            countCes++;
        }

        const bump = (map, key, extraNps = nps) => {
            const k = String(key || '').trim();
            if (!k) return;
            const cur = map.get(k) || { label: k, count: 0, npsSum: 0, promoters: 0, detractors: 0 };
            cur.count++;
            cur.npsSum += extraNps;
            if (cat === 'promoter') cur.promoters++;
            if (cat === 'detractor') cur.detractors++;
            map.set(k, cur);
        };

        bump(discoveryMap, fb.discoveryChannel);
        bump(driverMap, fb.topBuyingDriver);
        bump(priceSensitivityMap, fb.priceSensitivity);
        bump(repurchaseMap, fb.repurchaseIntent);
        bump(volumeMap, fb.monthlyVolumeBracket);
        bump(sourceMap, fb.source === 'telegram_bot' ? 'بات تلگرام' : fb.source === 'bale_bot' ? 'بات بله' : 'فرم وب');

        if (fb.monthlyVolumeBracket && volumeMidpoints.has(fb.monthlyVolumeBracket)) {
            estimatedMonthlyTons += volumeMidpoints.get(fb.monthlyVolumeBracket);
        }

        if (Array.isArray(fb.interestedProducts)) {
            fb.interestedProducts.forEach(p => bump(productOppMap, p));
        }
    }

    const unweightedNps = n > 0 ? Math.round(((promoters - detractors) / n) * 100) : 0;
    const revenueWeightedNps = totalRevenueWeight > 0
        ? Math.round(((weightedPromoters - weightedDetractors) / totalRevenueWeight) * 100)
        : unweightedNps;

    const toSortedList = (map) => Array.from(map.values())
        .map(item => ({
            ...item,
            sharePct: n > 0 ? Number(((item.count / n) * 100).toFixed(1)) : 0,
            avgNps: item.count > 0 ? Number((item.npsSum / item.count).toFixed(1)) : 0
        }))
        .sort((a, b) => b.count - a.count);

    // Build unified Customer 360 Profiles
    const profileMap = new Map();
    const ensureProfile = (key, seed = {}) => {
        let p = profileMap.get(key);
        if (!p) {
            p = {
                customerKey: key,
                name: seed.name || 'مشتری',
                mobile: seed.mobile || '',
                accountCode: seed.accountCode || '',
                sayanPersonCode: seed.sayanPersonCode || '',
                sayanTafsiliCode: seed.sayanTafsiliCode || '',
                telegramConnected: false,
                baleConnected: false,
                telegramId: '',
                baleId: '',
                loyaltyPoints: 0,
                loyaltyTier: 'برنزی',
                nextTier: 'نقره‌ای',
                pointsToNext: 150,
                permitsCount: 0,
                totalOrderAmount: 0,
                surveysCount: 0,
                latestNps: null,
                latestNpsCategory: null,
                avgCsat: null,
                avgCes: null,
                discoveryChannel: '',
                topBuyingDriver: '',
                priceSensitivity: '',
                repurchaseIntent: '',
                monthlyVolumeBracket: '',
                interestedProducts: [],
                openTicketsCount: 0,
                totalTicketsCount: 0,
                segment: 'نیازمند جذب به ربات',
                lastInteractionAt: 0,
                _csatSum: 0,
                _cesSum: 0,
                _cesCount: 0
            };
            profileMap.set(key, p);
        }
        return p;
    };

    for (const c of salesContacts) {
        const id = resolveCustomerIdentity(db, {
            accountCode: c.accountCode || c.sayanTafsiliCode || c.sayanPersonCode,
            phone: c.mobile,
            name: c.name
        });
        const p = ensureProfile(id.customerKey, {
            name: c.name,
            mobile: c.mobile,
            accountCode: c.accountCode || c.sayanTafsiliCode || c.sayanPersonCode,
            sayanPersonCode: c.sayanPersonCode,
            sayanTafsiliCode: c.sayanTafsiliCode
        });
        if (c.telegramId) { p.telegramConnected = true; p.telegramId = String(c.telegramId); }
        if (c.baleId) { p.baleConnected = true; p.baleId = String(c.baleId); }
        if (c.discoveryChannel && !p.discoveryChannel) p.discoveryChannel = c.discoveryChannel;
        if (c.monthlyVolumeBracket && !p.monthlyVolumeBracket) p.monthlyVolumeBracket = c.monthlyVolumeBracket;
        if (Array.isArray(c.interestedProducts)) {
            p.interestedProducts = [...new Set([...p.interestedProducts, ...c.interestedProducts])];
        }
    }

    for (const sub of subscribers) {
        const id = resolveCustomerIdentity(db, {
            phone: sub.mobile,
            chatId: sub.chatId || sub.telegramChatId || sub.baleChatId,
            platform: sub.platform,
            name: sub.fullName || sub.messengerName
        });
        const p = ensureProfile(id.customerKey, {
            name: sub.fullName || sub.messengerName || id.name,
            mobile: sub.mobile || id.phoneDisplay,
            accountCode: id.accountCode
        });
        if (sub.platform === 'telegram' || sub.telegramChatId) {
            p.telegramConnected = true;
            p.telegramId = String(sub.telegramChatId || sub.chatId || p.telegramId);
        }
        if (sub.platform === 'bale' || sub.baleChatId) {
            p.baleConnected = true;
            p.baleId = String(sub.baleChatId || sub.chatId || p.baleId);
        }
        const subTs = Date.parse(sub.lastSeenAt || sub.updatedAt || sub.joinedAt || '') || 0;
        if (subTs > p.lastInteractionAt) p.lastInteractionAt = subTs;
    }

    for (const pm of permits) {
        const buyers = Array.isArray(pm.destinations) && pm.destinations.length > 0
            ? pm.destinations
            : [{ recipientName: pm.recipientName || pm.customerName, phone: '' }];
        const items = Array.isArray(pm.items) && pm.items.length > 0 ? pm.items : [pm];
        const amt = items.reduce((s, it) => s + ((Number(it.deliveredCartonCount ?? it.cartonCount ?? 0) || 0) * (Number(it.price || 0) || 0)), 0);

        for (const d of buyers) {
            if (!d?.recipientName) continue;
            const id = resolveCustomerIdentity(db, {
                accountCode: d.sayanTafsiliCode || d.sayanPersonCode || pm.sayanTafsiliCode || pm.sayanPersonCode,
                phone: d.phone,
                name: d.recipientName
            });
            const p = ensureProfile(id.customerKey, {
                name: d.recipientName,
                mobile: id.phoneDisplay,
                accountCode: id.accountCode
            });
            p.permitsCount++;
            p.totalOrderAmount += amt;
        }
    }

    for (const entry of ledger) {
        const p = ensureProfile(entry.customerKey, {
            name: entry.customerName || 'مشتری',
            mobile: entry.customerPhone || '',
            accountCode: entry.accountCode || ''
        });
        p.loyaltyPoints += Number(entry.points) || 0;
        if (entry.createdAt > p.lastInteractionAt) p.lastInteractionAt = entry.createdAt;
    }

    // Raw feedbacks sorted oldest -> newest so latest overwrites cleanly
    const sortedFbAsc = [...rawFeedbacks].sort((a, b) => (Date.parse(a.submittedAt) || 0) - (Date.parse(b.submittedAt) || 0));
    for (const fb of sortedFbAsc) {
        const key = fb.customerKey || resolveCustomerIdentity(db, {
            accountCode: fb.accountCode,
            phone: fb.customerPhone,
            chatId: fb.chatId,
            platform: fb.platform,
            name: fb.customerName
        }).customerKey;
        const p = ensureProfile(key, {
            name: fb.customerName,
            mobile: fb.customerPhone,
            accountCode: fb.accountCode
        });
        p.surveysCount++;
        p.latestNps = fb.npsScore;
        p.latestNpsCategory = fb.npsCategory;
        p._csatSum += Number(fb.csatAvg || fb.overallRating || 5);
        if (fb.cesScore) {
            p._cesSum += Number(fb.cesScore);
            p._cesCount++;
        }
        if (fb.discoveryChannel) p.discoveryChannel = fb.discoveryChannel;
        if (fb.topBuyingDriver) p.topBuyingDriver = fb.topBuyingDriver;
        if (fb.priceSensitivity) p.priceSensitivity = fb.priceSensitivity;
        if (fb.repurchaseIntent) p.repurchaseIntent = fb.repurchaseIntent;
        if (fb.monthlyVolumeBracket) p.monthlyVolumeBracket = fb.monthlyVolumeBracket;
        if (Array.isArray(fb.interestedProducts)) {
            p.interestedProducts = [...new Set([...p.interestedProducts, ...fb.interestedProducts])];
        }
        const ts = Date.parse(fb.submittedAt || '') || 0;
        if (ts > p.lastInteractionAt) p.lastInteractionAt = ts;
    }

    for (const tk of tickets) {
        const id = resolveCustomerIdentity(db, {
            phone: tk.customerMobile,
            chatId: tk.chatId,
            platform: tk.platform,
            name: tk.customerName
        });
        const p = ensureProfile(id.customerKey, {
            name: tk.customerName || 'مشتری',
            mobile: tk.customerMobile || id.phoneDisplay
        });
        p.totalTicketsCount++;
        if (tk.status === 'OPEN') p.openTicketsCount++;
        if ((tk.updatedAt || tk.createdAt || 0) > p.lastInteractionAt) {
            p.lastInteractionAt = tk.updatedAt || tk.createdAt || 0;
        }
    }

    const customer360 = Array.from(profileMap.values()).map(p => {
        p.loyaltyPoints = Math.max(0, p.loyaltyPoints);
        const tierInfo = computeTierInfo(p.loyaltyPoints);
        p.loyaltyTier = tierInfo.tier;
        p.nextTier = tierInfo.nextTier;
        p.pointsToNext = tierInfo.pointsToNext;
        p.avgCsat = p.surveysCount > 0 ? Number((p._csatSum / p.surveysCount).toFixed(2)) : null;
        p.avgCes = p._cesCount > 0 ? Number((p._cesSum / p._cesCount).toFixed(2)) : null;

        if (p.latestNpsCategory === 'detractor' || p.openTicketsCount > 0) {
            p.segment = 'در معرض ریزش / ناراضی';
        } else if (p.latestNpsCategory === 'promoter' || p.loyaltyPoints >= 150) {
            p.segment = 'مروج وفادار';
        } else if (p.telegramConnected || p.baleConnected) {
            p.segment = 'مشتری کلیدی پایدار';
        } else {
            p.segment = 'نیازمند جذب به ربات';
        }

        delete p._csatSum;
        delete p._cesSum;
        delete p._cesCount;
        return p;
    }).sort((a, b) => (b.loyaltyPoints - a.loyaltyPoints) || (b.permitsCount - a.permitsCount));

    const autoTickets = tickets.filter(t => t.source === 'survey_auto_recovery');
    const resolvedAutoTickets = autoTickets.filter(t => t.status === 'CLOSED').length;

    return {
        taxonomy: SURVEY_TAXONOMY,
        sampleValidity: {
            totalFeedbacks: n,
            totalInvitesSent,
            openedInvites,
            completedInvites,
            responseRatePct,
            botConversionRatePct,
            marginOfError95Pct,
            validityLabel
        },
        nps: {
            unweightedNps,
            revenueWeightedNps,
            promoters,
            passives,
            detractors,
            promoterPct: n > 0 ? Number(((promoters / n) * 100).toFixed(1)) : 0,
            passivePct: n > 0 ? Number(((passives / n) * 100).toFixed(1)) : 0,
            detractorPct: n > 0 ? Number(((detractors / n) * 100).toFixed(1)) : 0
        },
        csat: {
            overall: n > 0 ? Number((sumO / n).toFixed(2)) : 0,
            quality: n > 0 ? Number((sumQ / n).toFixed(2)) : 0,
            delivery: n > 0 ? Number((sumD / n).toFixed(2)) : 0,
            courtesy: n > 0 ? Number((sumC / n).toFixed(2)) : 0,
            support: n > 0 ? Number((sumS / n).toFixed(2)) : 0,
            cesAvg: countCes > 0 ? Number((sumCes / countCes).toFixed(2)) : 0
        },
        funnel: {
            invitesSent: totalInvitesSent,
            botOpened: openedInvites,
            surveysCompleted: completedInvites || n,
            autoTicketsCreated: autoTickets.length,
            autoTicketsResolved: resolvedAutoTickets
        },
        discoveryBreakdown: toSortedList(discoveryMap),
        buyingDriversBreakdown: toSortedList(driverMap),
        priceSensitivityBreakdown: toSortedList(priceSensitivityMap),
        repurchaseBreakdown: toSortedList(repurchaseMap),
        volumeForecastBreakdown: toSortedList(volumeMap),
        productOpportunityBreakdown: toSortedList(productOppMap),
        sourceBreakdown: toSortedList(sourceMap),
        estimatedMonthlyTons: Number(estimatedMonthlyTons.toFixed(1)),
        keyDriversAnalysis: computeKeyDriversAnalysis(feedbacks),
        recentFeedbacks: feedbacks.slice(0, 100).map(fb => ({
            ...fb,
            _diagnosticSummary: buildFeedbackDiagnosticSummary(fb, rawFeedbacks)
        })),
        customer360,
        campaigns: campaigns.slice(0, 50),
        loyaltySummary: {
            totalMembers: customer360.filter(c => c.loyaltyPoints > 0).length,
            totalPointsIssued: ledger.filter(e => e.points > 0).reduce((s, e) => s + e.points, 0),
            botConnectedCount: customer360.filter(c => c.telegramConnected || c.baleConnected).length
        }
    };
};

export const runSurveyReminderSweep = async () => {
    const db = getDb();
    const settings = db?.settings || {};
    if (settings.surveyReminderEnabled === false) return { sent: 0 };

    const invites = Array.isArray(db?.surveyInvites) ? db.surveyInvites : [];
    const delayHours = Math.max(1, Math.min(168, Number(settings.surveyReminderDelayHours) || 24));
    const delayMs = delayHours * 3600 * 1000;
    const maxAgeMs = 72 * 3600 * 1000;
    const now = Date.now();

    const due = invites.filter(inv =>
        inv &&
        inv.status === 'pending' &&
        !inv.reminderSentAt &&
        inv.sentAt &&
        (now - inv.sentAt) >= delayMs &&
        (now - inv.sentAt) <= maxAgeMs
    ).slice(0, 15);

    if (due.length === 0) return { sent: 0 };

    let sentCount = 0;
    for (const inv of due) {
        const links = buildBotSurveyDeepLinks(settings, inv.permitNumber, inv.token);
        const msg =
            `🌟 *یادآوری امتیاز باشگاه مشتریان و فاکتور حواله #${inv.permitNumber}*\n\n` +
            `مشتری گرامی *${inv.customerName || 'محترم'}*، امیدواریم محموله ارسالی به‌سلامت و با کیفیت مطلوب تحویل شده باشد.\n\n` +
            `🎁 با تکمیل نظرسنجی ۶۰ ثانیه‌ای این ارسال در بات، *+${LOYALTY_POINTS.SURVEY_COMPLETE} امتیاز باشگاه مشتریان* دریافت کرده و به فایل PDF فاکتورها و مانده حساب خود دسترسی فوری خواهید داشت:\n` +
            (links.telegramUrl ? `\n🔹 *ورود به بات تلگرام:* ${links.telegramUrl}` : '') +
            (links.baleUrl ? `\n🔹 *ورود به بات بله:* ${links.baleUrl}` : '') +
            `\n🌐 *تکمیل سریع در مرورگر:* ${links.webUrl}`;

        let delivered = false;
        const inlineKeyboard = [
            [{ text: '⭐ تکمیل نظرسنجی و دریافت ۵۰ امتیاز', callback_data: `GSRV_GO_${inv.permitNumber}` }],
            [{ text: '🧾 فاکتورها و مانده حساب من', callback_data: 'GUEST_MY_INVOICES' }]
        ];

        if (inv.telegramChatId && settings.telegramBotToken) {
            try {
                const tg = await import('./telegram.js');
                if (tg?.sendBotMessage) {
                    await tg.sendBotMessage(inv.telegramChatId, msg, { reply_markup: { inline_keyboard: inlineKeyboard } });
                    delivered = true;
                }
            } catch {}
        }

        if (!delivered && inv.baleChatId && settings.baleBotToken) {
            try {
                const bale = await import('./bale.js');
                if (bale?.sendBotMessage) {
                    await bale.sendBotMessage(inv.baleChatId, msg, { reply_markup: { inline_keyboard: inlineKeyboard } });
                    delivered = true;
                }
            } catch {}
        }

        if (!delivered && inv.customerPhone && settings.whatsappEnabled !== false) {
            try {
                const wa = await import('./whatsapp.js');
                if (wa?.sendMessage) {
                    await wa.sendMessage(inv.customerPhone, msg);
                    delivered = true;
                }
            } catch {}
        }

        inv.reminderSentAt = Date.now();
        if (delivered) sentCount++;
    }

    saveDb(db);
    return { sent: sentCount };
};
