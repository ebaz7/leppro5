/**
 * Bale «رسید واریزی» group listener, reply correlator, multi-receipt queue manager,
 * and configurable Draft/Review vs Auto-Finalize accounting dispatcher.
 */
import crypto from 'crypto';
import {
    loadOcrStore,
    saveOcrStore,
    getOcrSettings,
    parseDepositReceiptText,
    parseReplyRoutingHint,
    normalizePersianText,
    computeReceiptFingerprint,
    recordTrainingFeedback
} from './offline-ocr-service.js';
import * as baleWeb from './bale-web-service.js';

let syncTimer = null;

function makeQueueId() {
    return `dep_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

export function listDepositQueue({ status = 'all', search = '', limit = 100 } = {}) {
    const store = loadOcrStore();
    let items = store.depositQueue;

    if (status && status !== 'all') {
        items = items.filter(i => i.status === status);
    }
    const q = normalizePersianText(search);
    if (q) {
        items = items.filter(i =>
            normalizePersianText(i.payerName).includes(q) ||
            normalizePersianText(i.recipientName).includes(q) ||
            normalizePersianText(i.trackingCode).includes(q) ||
            normalizePersianText(i.replyText).includes(q) ||
            normalizePersianText(i.rawText).includes(q) ||
            normalizePersianText(i.bankName).includes(q) ||
            String(i.amountRial || '').includes(q)
        );
    }
    return items.slice(0, Math.min(300, Math.max(1, Number(limit) || 100)));
}

/**
 * Ingests a deposit receipt (text, digital screenshot, thermal POS photo, or multi-receipt batch)
 * with optional caption or user reply message for routing to Sayan accounts.
 */
export function ingestDepositReceipt({
    source = 'manual',
    sourceMessageId = '',
    rawText = '',
    replyText = '',
    senderName = '',
    imagePreviewUrl = '',
    subReceipts = null,
    docType = 'digital_receipt'
} = {}) {
    const store = loadOcrStore();
    const settings = store.settings;

    // Support multi-receipt split photos (e.g. 3 thermal POS slips side-by-side in one photo)
    const itemsToProcess = Array.isArray(subReceipts) && subReceipts.length > 0
        ? subReceipts.map((sub, idx) => ({
            rawText: sub.rawText || rawText,
            replyText: sub.replyText || replyText,
            docType: sub.docType || docType || 'pos_thermal',
            splitIndex: idx + 1,
            splitTotal: subReceipts.length,
            imagePreviewUrl: sub.imagePreviewUrl || imagePreviewUrl,
            cropBox: sub.cropBox || null
        }))
        : [{
            rawText,
            replyText,
            docType,
            splitIndex: 1,
            splitTotal: 1,
            imagePreviewUrl,
            cropBox: null
        }];

    const created = [];
    for (const part of itemsToProcess) {
        const parsed = parseDepositReceiptText(part.rawText, part.replyText, settings.accountAliases);
        const fingerprint = parsed.fingerprint || computeReceiptFingerprint({
            trackingCode: parsed.trackingCode,
            amountRial: parsed.amountRial,
            dateJalali: parsed.dateJalali
        });

        const isDuplicate = Boolean(
            fingerprint &&
            store.depositQueue.some(existing =>
                existing.fingerprint === fingerprint &&
                existing.status !== 'rejected'
            )
        );

        let status = 'needs_review';
        if (isDuplicate) {
            status = 'duplicate';
        } else if (
            settings.depositMode === 'auto_finalize' &&
            parsed.amountRial > 0 &&
            parsed.confidence >= settings.depositAutoThreshold &&
            (parsed.matchedAlias || parsed.payerName)
        ) {
            status = 'auto_posted';
        } else if (parsed.amountRial > 0) {
            status = 'draft';
        }

        const record = {
            id: makeQueueId(),
            createdAt: new Date().toISOString(),
            source,
            sourceMessageId: String(sourceMessageId || ''),
            senderName: String(senderName || '').slice(0, 80),
            docType: part.docType,
            splitIndex: part.splitIndex,
            splitTotal: part.splitTotal,
            imagePreviewUrl: part.imagePreviewUrl || '',
            cropBox: part.cropBox || null,
            rawText: String(part.rawText || '').slice(0, 2000),
            replyText: String(part.replyText || '').slice(0, 400),
            amountRial: parsed.amountRial,
            dateJalali: parsed.dateJalali,
            dateValid: parsed.dateValid,
            time: parsed.time,
            trackingCode: parsed.trackingCode,
            bankName: parsed.bankName,
            transferMethod: parsed.transferMethod,
            originIban: parsed.originIban,
            destinationIban: parsed.destinationIban,
            destinationIbanValid: parsed.destinationIbanValid,
            destinationIbanMasked: parsed.destinationIbanMasked,
            payerName: parsed.payerName,
            recipientName: parsed.recipientName,
            matchedAlias: parsed.matchedAlias,
            purpose: parsed.purpose,
            confidence: parsed.confidence,
            fingerprint,
            status,
            voucherRef: status === 'auto_posted' ? `AUTO-RCV-${Date.now().toString().slice(-6)}` : '',
            reviewedBy: status === 'auto_posted' ? 'auto_policy' : '',
            reviewedAt: status === 'auto_posted' ? new Date().toISOString() : ''
        };

        store.depositQueue.unshift(record);
        created.push(record);
    }

    saveOcrStore();
    return created;
}

/**
 * Pulls latest messages from the configured Bale Web «رسید واریزی» group,
 * links short follow-up replies (e.g. "از مختار به کاظمی") to the preceding receipt message,
 * and inserts new unique deposit records into the accounting queue.
 */
export async function syncBaleDepositGroup() {
    const store = loadOcrStore();
    const settings = store.settings;
    const targetQuery = settings.baleGroupQuery || 'رسید واریزی';

    let messagesRes = null;
    try {
        messagesRes = await baleWeb.readBaleChatMessages({ chatQuery: targetQuery, limit: 40 });
    } catch (err) {
        return {
            success: false,
            error: err?.message || 'امکان خواندن پیام‌های گروه بله در حال حاضر نیست (اطمینان حاصل کنید بله وب متصل است).'
        };
    }

    const rawMessages = Array.isArray(messagesRes?.messages) ? messagesRes.messages : [];
    if (rawMessages.length === 0) {
        store.lastBaleSyncAt = new Date().toISOString();
        saveOcrStore();
        return { success: true, fetched: 0, added: 0, repliesAttached: 0, items: [] };
    }

    const processedSet = new Set(store.processedBaleFingerprints);
    const added = [];
    let repliesAttached = 0;

    // Walk oldest -> newest so follow-up reply messages attach accurately to the preceding receipt
    const ordered = [...rawMessages].reverse();
    let lastReceiptItem = null;

    for (const msg of ordered) {
        const text = String(msg?.text || msg?.body || msg?.caption || '').trim();
        const sender = String(msg?.sender || msg?.author || msg?.fromName || '').trim();
        const msgKey = String(msg?.id || crypto.createHash('sha256').update(`${sender}|${msg?.timestamp || ''}|${text.slice(0, 120)}`).digest('hex').slice(0, 18));
        if (processedSet.has(msgKey)) continue;

        const isReceiptBody = /مبلغ|ریال|تومان|پایا|ساتنا|شماره\s*پیگیری|کد\s*پیگیری|IR\d{2}/i.test(text);
        const isShortReply = text.length > 0 && text.length <= 120 && !isReceiptBody && (/به\s+|از\s+|بابت\s+/.test(text));

        if (isShortReply && lastReceiptItem && lastReceiptItem.status !== 'approved' && lastReceiptItem.status !== 'rejected') {
            const routing = parseReplyRoutingHint(text, settings.accountAliases);
            lastReceiptItem.replyText = lastReceiptItem.replyText ? `${lastReceiptItem.replyText} | ${text}` : text;
            if (routing.payerHint) lastReceiptItem.payerName = routing.payerHint;
            if (routing.matchedAlias) {
                lastReceiptItem.matchedAlias = routing.matchedAlias;
                lastReceiptItem.recipientName = routing.matchedAlias.targetName;
            } else if (routing.destinationHint) {
                lastReceiptItem.recipientName = routing.destinationHint;
            }
            if (routing.purposeHint) lastReceiptItem.purpose = routing.purposeHint;
            repliesAttached++;
            processedSet.add(msgKey);
            continue;
        }

        if (isReceiptBody) {
            const created = ingestDepositReceipt({
                source: 'bale_group',
                sourceMessageId: msgKey,
                rawText: text,
                replyText: msg?.replyText || msg?.caption || '',
                senderName: sender,
                imagePreviewUrl: msg?.mediaUrl || '',
                docType: /پوز|به\s*پرداخت|رسید\s*مشتری/.test(text) ? 'pos_thermal' : 'digital_receipt'
            });
            if (created.length > 0) {
                lastReceiptItem = created[0];
                added.push(...created);
            }
            processedSet.add(msgKey);
        }
    }

    store.processedBaleFingerprints = Array.from(processedSet).slice(-5000);
    store.lastBaleSyncAt = new Date().toISOString();
    saveOcrStore();

    return {
        success: true,
        fetched: rawMessages.length,
        added: added.length,
        repliesAttached,
        items: added
    };
}

/**
 * Updates/approves/posts/rejects a queued deposit receipt.
 * Automatically feeds verified corrections into models/ocr/feedback/ for Colab re-training!
 */
export function applyDepositQueueAction(id, { action, patch = {}, actor = '' } = {}) {
    const store = loadOcrStore();
    const item = store.depositQueue.find(r => r.id === id);
    if (!item) {
        return { success: false, error: 'آیتم مورد نظر در صف واریزی یافت نشد.' };
    }

    const prevAmount = item.amountRial;
    const prevTracking = item.trackingCode;
    const prevPayer = item.payerName;

    if (patch.amountRial !== undefined) item.amountRial = Math.max(0, Math.round(Number(patch.amountRial) || 0));
    if (typeof patch.dateJalali === 'string') item.dateJalali = normalizePersianText(patch.dateJalali).slice(0, 12);
    if (typeof patch.trackingCode === 'string') item.trackingCode = patch.trackingCode.trim().slice(0, 40);
    if (typeof patch.bankName === 'string') item.bankName = patch.bankName.trim().slice(0, 60);
    if (typeof patch.payerName === 'string') item.payerName = patch.payerName.trim().slice(0, 100);
    if (typeof patch.recipientName === 'string') item.recipientName = patch.recipientName.trim().slice(0, 100);
    if (typeof patch.purpose === 'string') item.purpose = patch.purpose.trim().slice(0, 200);
    if (typeof patch.replyText === 'string') item.replyText = patch.replyText.trim().slice(0, 400);

    if (action === 'approve' || action === 'post') {
        if (!item.amountRial || item.amountRial <= 0) {
            return { success: false, error: 'مبلغ معتبر (بزرگ‌تر از صفر) قبل از تایید الزامی است.' };
        }
        item.status = 'approved';
        item.reviewedBy = String(actor || '');
        item.reviewedAt = new Date().toISOString();
        if (!item.voucherRef) {
            item.voucherRef = `RCV-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${item.id.slice(-4).toUpperCase()}`;
        }

        // Feed human-verified ground truth back into the training buffer
        if (store.settings.captureFeedbackOnApprove) {
            recordTrainingFeedback({
                docType: item.docType,
                fieldKey: 'receipt_json',
                predictedText: JSON.stringify({ amountRial: prevAmount, trackingCode: prevTracking, payerName: prevPayer }),
                correctedText: JSON.stringify({
                    amountRial: item.amountRial,
                    dateJalali: item.dateJalali,
                    trackingCode: item.trackingCode,
                    bankName: item.bankName,
                    payerName: item.payerName,
                    recipientName: item.recipientName,
                    purpose: item.purpose
                }),
                actor
            });
        }
    } else if (action === 'reject') {
        item.status = 'rejected';
        item.reviewedBy = String(actor || '');
        item.reviewedAt = new Date().toISOString();
    } else if (action === 'edit') {
        if (item.status === 'needs_review' && item.amountRial > 0) {
            item.status = 'draft';
        }
    } else if (action === 'reopen') {
        item.status = 'draft';
    } else {
        return { success: false, error: 'عملیات نامعتبر است.' };
    }

    saveOcrStore();
    return { success: true, item };
}

export function startBaleDepositPollingIfEnabled() {
    if (syncTimer) {
        clearInterval(syncTimer);
        syncTimer = null;
    }
    const settings = getOcrSettings();
    if (!settings.baleGroupEnabled) return;
    const ms = Math.max(20_000, (settings.balePollIntervalSec || 45) * 1000);
    syncTimer = setInterval(() => {
        if (!getOcrSettings().baleGroupEnabled) return;
        syncBaleDepositGroup().catch(() => {
            // silent retry on next tick while Bale Web reconnects
        });
    }, ms);
    syncTimer.unref?.();
}
