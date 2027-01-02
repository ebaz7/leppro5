
import https from 'https';
import FormData from 'form-data';
import * as BotCore from './bot-core.js';
import { getDb } from './db-manager.js';

// Force IPv4-only direct connections to tapi.bale.ai (prevents IPv6 stalls & stale keep-alive resets on National Internet)
const baleApiAgent = new https.Agent({ keepAlive: true, maxSockets: 10, family: 4 });
const baleUploadAgent = new https.Agent({ keepAlive: false, maxSockets: 6, family: 4 });

let pollingActive = false;
let lastOffset = 0;
let botToken = null;
let consecutivePollErrors = 0;
let lastPollWarnAt = 0;

const sanitizeBaleFilename = (name, fallback = 'document.bin') => {
    const raw = String(name || '').trim().replace(/[\r\n"\\/:*?<>|]+/g, '_');
    return raw || fallback;
};

const ensureBaleActive = () => {
    try {
        const dbToken = String(getDb()?.settings?.baleBotToken || '').trim();
        if (dbToken && dbToken !== botToken) {
            initBaleBot(dbToken);
        }
    } catch (e) {
        console.error("Auto init Bale failed:", e.message);
    }
};

const isPermanentBaleChatError = (err) => {
    const status = Number(err?.statusCode || 0);
    const msg = String(err?.message || '').toLowerCase();
    return (
        status === 413 ||
        msg.includes('bot was blocked') ||
        msg.includes('chat not found') ||
        msg.includes('user is deactivated') ||
        msg.includes('peer_id_invalid') ||
        msg.includes('forbidden') ||
        msg.includes('entity too large') ||
        msg.includes('file is too big')
    );
};

const callApi = (method, data, isMultipart = false, timeoutMs = 25000) => {
    return new Promise((resolve, reject) => {
        if (!botToken) return reject(new Error("No Token"));
        let headers = { 'Content-Type': 'application/json' };
        if (isMultipart && data) {
            headers = data.getHeaders ? data.getHeaders() : {};
            try {
                if (typeof data.getLengthSync === 'function') {
                    const len = data.getLengthSync();
                    if (typeof len === 'number' && len > 0) {
                        headers['Content-Length'] = len;
                    }
                }
            } catch (e) {}
        }
        const effectiveTimeout = Math.max(10000, Number(timeoutMs) || 25000);
        const options = {
            hostname: 'tapi.bale.ai',
            path: `/bot${botToken}/${method}`,
            method: 'POST',
            headers,
            agent: isMultipart ? baleUploadAgent : baleApiAgent,
            family: 4,
            timeout: effectiveTimeout
        };

        let settled = false;
        let hardTimer = null;
        const doneResolve = (val) => {
            if (settled) return;
            settled = true;
            if (hardTimer) clearTimeout(hardTimer);
            resolve(val);
        };
        const doneReject = (err) => {
            if (settled) return;
            settled = true;
            if (hardTimer) clearTimeout(hardTimer);
            reject(err);
        };

        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', c => body += c);
            res.on('end', () => {
                const statusCode = Number(res.statusCode || 0);
                const retryHeader = Number(res.headers?.['retry-after'] || 0);
                try {
                    const parsed = JSON.parse(body);
                    if (statusCode >= 400 || (parsed && parsed.ok === false)) {
                        const err = new Error(parsed?.description || `خطای بله (HTTP ${statusCode || parsed?.error_code || 'نامشخص'})`);
                        err.statusCode = statusCode || Number(parsed?.error_code || 0);
                        const retryAfter = Number(parsed?.parameters?.retry_after || retryHeader || 0);
                        if (retryAfter > 0 && Number.isFinite(retryAfter)) {
                            err.retryAfterSec = retryAfter;
                        } else if (err.statusCode === 429) {
                            err.retryAfterSec = 15;
                        }
                        return doneReject(err);
                    }
                    doneResolve(parsed);
                } catch(e) {
                    // Never treat HTTP 4xx/5xx HTML error pages (429/502/503/504) as successful sends!
                    if (statusCode >= 400 || statusCode === 0) {
                        const err = new Error(`پاسخ نامعتبر سرور بله (HTTP ${statusCode || 'ERR'})`);
                        err.statusCode = statusCode;
                        if (retryHeader > 0) err.retryAfterSec = retryHeader;
                        else if (statusCode === 429) err.retryAfterSec = 15;
                        return doneReject(err);
                    }
                    doneResolve({ raw: body });
                }
            });
            res.on('error', (e) => doneReject(e));
        });

        // Hard total-request deadline so trickle/stalled TCP uploads under National Internet never hang indefinitely
        const hardDeadlineMs = isMultipart
            ? Math.max(effectiveTimeout + 30000, Math.min(420000, Math.round(effectiveTimeout * 1.5)))
            : effectiveTimeout + 10000;
        hardTimer = setTimeout(() => {
            try { req.destroy(); } catch (_) {}
            const err = new Error(`Bale hard deadline timeout (${Math.round(hardDeadlineMs / 1000)}s)`);
            err.code = 'ETIMEDOUT';
            doneReject(err);
        }, hardDeadlineMs);
        hardTimer.unref?.();

        req.on('error', (e) => doneReject(e));
        req.on('timeout', () => {
            req.destroy();
            const err = new Error(`Request timeout (${Math.round(effectiveTimeout / 1000)}s)`);
            err.code = 'ETIMEDOUT';
            doneReject(err);
        });

        if (isMultipart) {
            data.on('error', (e) => {
                req.destroy();
                doneReject(e);
            });
            data.pipe(req);
        } else {
            if (data) req.write(JSON.stringify(data));
            req.end();
        }
    });
};

const downloadBaleFile = async (filePath) => {
    if (!filePath) throw new Error("آدرس فایل در سرور بله یافت نشد.");
    const cleanPath = filePath.startsWith('/') ? filePath.slice(1) : filePath;
    const urlsToTry = [
        `https://tapi.bale.ai/file/bot${botToken}/${cleanPath}`,
        `https://tapi.bale.ai/file/bot${botToken}/${filePath}`,
        `https://tapi.bale.ai/bot${botToken}/getFile/${cleanPath}`
    ];

    let lastError = null;

    for (const urlStr of urlsToTry) {
        try {
            const buf = await new Promise((resolve, reject) => {
                const urlObj = new URL(urlStr);
                const req = https.request({
                    hostname: urlObj.hostname,
                    port: urlObj.port || 443,
                    path: urlObj.pathname + urlObj.search,
                    method: 'GET',
                    agent: baleApiAgent,
                    family: 4,
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                        'Accept': '*/*'
                    },
                    timeout: 30000
                }, (res) => {
                    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                        const redirectUrl = res.headers.location.startsWith('http') 
                            ? res.headers.location 
                            : `https://${urlObj.hostname}${res.headers.location}`;
                        const redObj = new URL(redirectUrl);
                        const redReq = https.request({
                            hostname: redObj.hostname,
                            port: redObj.port || 443,
                            path: redObj.pathname + redObj.search,
                            method: 'GET',
                            agent: baleApiAgent,
                            family: 4,
                            headers: { 'User-Agent': 'Mozilla/5.0' },
                            timeout: 30000
                        }, (redRes) => {
                            if (redRes.statusCode !== 200) {
                                return reject(new Error(`HTTP ${redRes.statusCode}`));
                            }
                            const chunks = [];
                            redRes.on('data', c => chunks.push(c));
                            redRes.on('end', () => resolve(Buffer.concat(chunks)));
                        });
                        redReq.on('error', reject);
                        redReq.on('timeout', () => { redReq.destroy(); reject(new Error("Timeout")); });
                        redReq.end();
                        return;
                    }

                    if (res.statusCode !== 200) {
                        return reject(new Error(`HTTP ${res.statusCode}`));
                    }
                    const chunks = [];
                    res.on('data', c => chunks.push(c));
                    res.on('end', () => resolve(Buffer.concat(chunks)));
                });

                req.on('error', reject);
                req.on('timeout', () => {
                    req.destroy();
                    reject(new Error("مهلت زمان دانلود فایل به پایان رسید (Timeout)"));
                });
                req.end();
            });

            if (buf && buf.length > 0) {
                return buf;
            }
        } catch (err) {
            lastError = err;
        }
    }

    // Secondary fallback with axios directly (bypassing any dead international HTTP(S)_PROXY on National Internet)
    try {
        const axios = (await import('axios')).default;
        const res = await axios.get(urlsToTry[0], {
            responseType: 'arraybuffer',
            timeout: 30000,
            proxy: false,
            httpsAgent: new https.Agent({ rejectUnauthorized: false, family: 4 })
        });
        if (res.data) {
            return Buffer.from(res.data);
        }
    } catch (axiosErr) {
        lastError = axiosErr;
    }

    throw lastError || new Error("دانلود فایل از سرور بله ناموفق بود.");
};

export const initBaleBot = (token) => {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) {
        pollingActive = false;
        botToken = null;
        return;
    }
    if (botToken === cleanToken && pollingActive) return;

    botToken = cleanToken;
    consecutivePollErrors = 0;
    
    if (!pollingActive) {
        pollingActive = true;
        poll();
        console.log(">>> Bale Bot Started ✅");
    }

    // Try to set commands for Bale (similar to Telegram)
    callApi('setMyCommands', {
        commands: [
            { command: 'start', description: 'شروع و منوی اصلی' },
            { command: 'menu', description: 'نمایش منو' }
        ]
    }).catch(() => {});
};

const poll = async () => {
    if (!pollingActive) return;
    let nextDelayMs = 2000;
    try {
        const res = await callApi('getUpdates', { offset: lastOffset + 1, timeout: 10 }, false, 20000);
        consecutivePollErrors = 0;
        if (res.ok && res.result && res.result.length > 0) {
            for (const u of res.result) {
                lastOffset = u.update_id;
                
                const sendFn = (id, txt, opts) => callApi('sendMessage', { chat_id: id, text: txt, ...opts }).catch(e => console.error("Bale Send Err", e.message));
                
                const sendPhotoFn = (platform, id, buffer, caption, opts) => {
                    const safeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
                    const form = new FormData();
                    form.append('chat_id', String(id));
                    form.append('photo', safeBuf, { filename: 'image.png' });
                    form.append('caption', caption || '');
                    if (opts && opts.reply_markup) form.append('reply_markup', JSON.stringify(opts.reply_markup));
                    return callApi('sendPhoto', form, true, 60000).catch(e => console.error("Bale Photo Err", e.message));
                };

                // Delegate all interactive bot document sends to resilient sendBotDocument (adaptive large-file timeouts + MIME + retries)
                const sendDocFn = async (id, buffer, name, caption) => {
                    return sendBotDocument(id, buffer, name || 'document.pdf', caption || '', { maxAttempts: 3 });
                };

                const checkMembershipFn = async (userId, channelId) => {
                    try {
                        let cleanId = channelId;
                        if (typeof cleanId === 'string' && cleanId.startsWith('@')) {
                            cleanId = cleanId.substring(1);
                        }
                        
                        // First try with original
                        let res = await callApi('getChatMember', { chat_id: channelId, user_id: userId });
                        
                        // If not successful, try without @ prefix which is common in Bale
                        if ((!res || !res.ok) && channelId.toString().startsWith('@')) {
                            res = await callApi('getChatMember', { chat_id: cleanId, user_id: userId });
                        }

                        console.log(`[Bale Membership] User: ${userId}, Channel: ${channelId}, Res Status: ${res && res.result ? res.result.status : 'ERR'}, Full:`, JSON.stringify(res));

                        if (res && res.result && res.result.status) {
                            const status = res.result.status;
                            return ['creator', 'administrator', 'member', 'restricted'].includes(status);
                        }
                        return false;
                    } catch(e) {
                        console.error("[Bale Membership Error]", e.message);
                        return false;
                    }
                };

                try {
                    if (u.message && (u.message.voice || u.message.audio)) {
                        const isPrivate = !u.message.chat?.type || u.message.chat.type === 'private' || (!String(u.message.chat.id).startsWith('-') && !u.message.chat.title);
                        if (!isPrivate) {
                            // CRITICAL PRIVACY PROTECTION: Group audio/voice notes must NEVER be transcribed or replied to publicly
                            continue;
                        }

                        const chatId = u.message.chat.id;
                        const fileId = u.message.voice?.file_id || u.message.audio?.file_id;
                        const mimeType = u.message.voice?.mime_type || u.message.audio?.mime_type || 'audio/ogg';

                        try {
                            const fileInfo = await callApi('getFile', { file_id: fileId });
                            if (fileInfo && fileInfo.ok && fileInfo.result && fileInfo.result.file_path) {
                                const audioBuffer = await downloadBaleFile(fileInfo.result.file_path);

                                const curSessionState = BotCore.sessions[chatId]?.state || 'IDLE';
                                let cachedTranscript = '';

                                // Priority 0: Explicit Payment Order Voice mode (uses TinyASR domain='payment' once)
                                if (curSessionState === 'PAYVOICE_WAIT_VOICE') {
                                    const payVoiceRes = await BotCore.handleIncomingPaymentVoice(
                                        'bale',
                                        chatId,
                                        u.message.from?.id || chatId,
                                        audioBuffer,
                                        mimeType,
                                        sendFn
                                    );
                                    if (payVoiceRes && payVoiceRes.handled) {
                                        continue;
                                    }
                                    cachedTranscript = String(payVoiceRes?.rawTranscript || '').trim();
                                } else {
                                    // Priority 1: Security Entry/Exit Voice-to-Document (auto-fills & saves exact SecurityLog)
                                    const secVoiceRes = await BotCore.handleIncomingSecurityVoice(
                                        'bale',
                                        chatId,
                                        u.message.from?.id || chatId,
                                        audioBuffer,
                                        mimeType,
                                        sendFn
                                    );
                                    if (secVoiceRes && secVoiceRes.handled) {
                                        continue;
                                    }
                                    cachedTranscript = String(secVoiceRes?.rawTranscript || '').trim();

                                    // Priority 2: Free-form Payment Order Voice-to-Document (reuse transcript if already decoded)
                                    const payVoiceRes = await BotCore.handleIncomingPaymentVoice(
                                        'bale',
                                        chatId,
                                        u.message.from?.id || chatId,
                                        cachedTranscript ? null : audioBuffer,
                                        mimeType,
                                        sendFn,
                                        cachedTranscript
                                    );
                                    if (payVoiceRes && payVoiceRes.handled) {
                                        continue;
                                    }
                                    if (!cachedTranscript && payVoiceRes?.rawTranscript) {
                                        cachedTranscript = String(payVoiceRes.rawTranscript).trim();
                                    }
                                }

                                let transcription = cachedTranscript;
                                if (!transcription) {
                                    const offlineStt = await import('./offline-stt-service.js');
                                    const ext = offlineStt.extFromMimeType ? offlineStt.extFromMimeType(mimeType) : '.ogg';
                                    const sttRes = await offlineStt.transcribeAudioBuffer(audioBuffer, ext, { language: 'fa', domain: 'chat' });

                                    if (!sttRes?.success) {
                                        await sendFn(chatId, `⚠️ تبدیل پیام صوتی با موتور آفلاین TinyASR انجام نشد.\n_(دلیل: ${String(sttRes?.error || 'گفتار واضحی تشخیص داده نشد.').replace(/([_*`\[])/g, '\\$1')})_`, { parse_mode: 'Markdown' });
                                        continue;
                                    }
                                    transcription = String(sttRes.text || '').trim();
                                }

                                if (!transcription) {
                                    await sendFn(chatId, '⚠️ گفتار واضحی توسط موتور آفلاین TinyASR تشخیص داده نشد. لطفاً دوباره امتحان کنید.');
                                    continue;
                                }

                                await sendFn(chatId, `🎙️ *متن پیام صوتی شما (آفلاین — TinyASR):*\n«_${transcription.replace(/([_*`\[])/g, '\\$1')}_»`, { parse_mode: 'Markdown' });

                                const triggered = await BotCore.detectAndTriggerReport('bale', chatId, u.message.from?.id || chatId, transcription, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn);

                                const userSession = BotCore.sessions[chatId];
                                if (!triggered && userSession && userSession.state !== 'IDLE' && userSession.state !== 'SALES_WAIT_BROADCAST_MSG') {
                                    await BotCore.handleMessage('bale', chatId, transcription, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn, u.message.from?.id || chatId, u.message);
                                }
                            }
                        } catch (voiceErr) {
                            console.error("[Bale Voice Processing Error]:", voiceErr.message);
                            sendFn(chatId, `🎙️ پیام صوتی دریافت شد، اما در تبدیل با TinyASR خطایی رخ داد: ${voiceErr.message}`);
                        }
                        continue;
                    }

                    // Support Photos and Documents (for PDF Merger and Secretariat Letters) in Bale
                    if (u.message && (u.message.photo || u.message.document)) {
                        const isPrivate = !u.message.chat?.type || u.message.chat.type === 'private' || (!String(u.message.chat.id).startsWith('-') && !u.message.chat.title);
                        const chatId = u.message.chat.id;
                        const hasActiveSession = BotCore.sessions[chatId] && BotCore.sessions[chatId].state !== 'IDLE';

                        if (isPrivate || hasActiveSession) {
                            let fileId = null;
                            let fileName = null;
                            let fileType = 'image';

                            if (u.message.photo) {
                                const photo = Array.isArray(u.message.photo) ? u.message.photo[u.message.photo.length - 1] : u.message.photo;
                                fileId = photo.file_id;
                                fileName = `photo_${Date.now()}.jpg`;
                                fileType = 'image';
                            } else if (u.message.document) {
                                fileId = u.message.document.file_id;
                                fileName = u.message.document.file_name || `document_${Date.now()}`;
                                const isPdf = (u.message.document.mime_type === 'application/pdf') || (fileName && fileName.toLowerCase().endsWith('.pdf'));
                                fileType = isPdf ? 'pdf' : 'image';
                            }

                            if (fileId) {
                                try {
                                    const fileInfo = await callApi('getFile', { file_id: fileId });
                                    if (fileInfo && fileInfo.ok && fileInfo.result && fileInfo.result.file_path) {
                                        const fileBuffer = await downloadBaleFile(fileInfo.result.file_path);

                                        await BotCore.handleIncomingFile('bale', chatId, u.message.from?.id || chatId, {
                                            fileId,
                                            fileName,
                                            type: fileType,
                                            buffer: fileBuffer
                                        }, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn, u.message);
                                    } else {
                                        sendFn(chatId, '⚠️ امکان دریافت مسیر فایل از سرور بله فراهم نشد.');
                                    }
                                } catch (baleFileErr) {
                                    console.error("[Bale File Processing Error]:", baleFileErr);
                                    sendFn(chatId, `⚠️ خطا در دریافت فایل: ${baleFileErr.message}`);
                                }
                            }
                            continue;
                        }
                    }

                    if (u.message && u.message.text) {
                        const text = u.message.text;
                        const chatId = u.message.chat.id;

                        // Allow /id in groups
                        if (text.startsWith('/id') || text === 'آیدی') {
                            sendFn(chatId, `🆔 شناسه این چت: ${chatId}`);
                            continue;
                        }

                        const isDaily = text.toLowerCase().includes('daily') || text.includes('گزارش روزانه');
                        const hasActiveSession = BotCore.sessions[chatId] && BotCore.sessions[chatId].state !== 'IDLE';

                        const senderId = u.message.from ? u.message.from.id : chatId;
                        const isReply = !!u.message.reply_to_message;

                        // Ignore group messages unless it's a command, part of active session, report request, or a reply
                        if (u.message.chat.type && u.message.chat.type !== 'private' && !text.startsWith('/') && !hasActiveSession && !isDaily && !isReply) continue;

                        // Run handling in background to not block the poll loop
                        BotCore.handleMessage('bale', chatId, text, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn, senderId, u.message).catch(e => console.error("Bale Core Handle Err", e));
                    } else if (u.callback_query) {
                        const userId = u.callback_query.from ? u.callback_query.from.id : u.callback_query.message.chat.id;
                        BotCore.handleCallback('bale', u.callback_query.message.chat.id, userId, u.callback_query.data, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn).catch(e => console.error("Bale Callback Err", e));
                    }
                } catch (err) {
                    console.error("Bale Message Handler Error:", err);
                }
            }
        }
    } catch (e) {
        consecutivePollErrors += 1;
        nextDelayMs = Math.min(15000, 2500 * consecutivePollErrors);
        const now = Date.now();
        if (now - lastPollWarnAt > 60000) {
            lastPollWarnAt = now;
            console.warn(`[Bale Polling] Temporary error (#${consecutivePollErrors}): ${e?.message || e}`);
        }
    }
    setTimeout(poll, nextDelayMs);
};

export const sendBotMessage = (chatId, text, opts) => {
    ensureBaleActive();
    if (!botToken) {
        const token = getDb()?.settings?.baleBotToken;
        if (token) initBaleBot(token);
    }
    if (!botToken) return Promise.reject(new Error("ربات بله غیرفعال است. لطفاً توکن ربات بله را در «تنظیمات سیستم ⚙️ -> تب ربات‌ها» وارد نمایید."));
    return callApi('sendMessage', { chat_id: chatId, text: text, ...opts });
};

export const sendBotPhoto = (chatId, buffer, caption, opts) => {
    ensureBaleActive();
    if (!botToken) {
        const token = getDb()?.settings?.baleBotToken;
        if (token) initBaleBot(token);
    }
    if (!botToken) return Promise.reject(new Error("ربات بله غیرفعال است. لطفاً توکن ربات بله را در «تنظیمات سیستم ⚙️ -> تب ربات‌ها» وارد نمایید."));
    const safeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const safeCaption = caption && caption.length > 1000 ? caption.slice(0, 995) + '...' : caption;
    const form = new FormData();
    form.append('chat_id', String(chatId));
    const filename = (opts && opts.filename) ? opts.filename : 'image.png';
    form.append('photo', safeBuf, { filename });
    form.append('caption', safeCaption || '');
    if (opts && opts.reply_markup) form.append('reply_markup', JSON.stringify(opts.reply_markup));
    return callApi('sendPhoto', form, true);
};

const detectBaleContentType = (name) => {
    const lowerName = String(name || '').toLowerCase();
    if (lowerName.endsWith('.zip')) return 'application/zip';
    if (lowerName.endsWith('.gz')) return 'application/gzip';
    if (lowerName.endsWith('.7z')) return 'application/x-7z-compressed';
    if (lowerName.endsWith('.json')) return 'application/json';
    if (lowerName.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (lowerName.endsWith('.csv')) return 'text/csv';
    if (lowerName.endsWith('.pdf')) return 'application/pdf';
    if (/\.\d{3,}$/.test(lowerName) || lowerName.endsWith('.dlk') || lowerName.endsWith('.bak')) {
        return 'application/octet-stream';
    }
    return 'application/octet-stream';
};

export const sendBotDocument = async (chatId, buffer, name, caption, opts = {}) => {
    ensureBaleActive();
    if (!botToken) {
        const token = getDb()?.settings?.baleBotToken;
        if (token) initBaleBot(token);
    }
    if (!botToken) return Promise.reject(new Error("ربات بله غیرفعال است. لطفاً توکن ربات بله را در «تنظیمات سیستم ⚙️ -> تب ربات‌ها» وارد نمایید."));
    const safeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const safeName = sanitizeBaleFilename(name, 'document.bin');
    const safeCaption = caption && caption.length > 1000 ? caption.slice(0, 995) + '...' : caption;
    const contentType = detectBaleContentType(safeName);
    const sizeMb = safeBuf.length / (1024 * 1024);
    const isLargeUpload = sizeMb >= 2;
    const uploadTimeoutMs = Number(opts?.timeoutMs) || (
        isLargeUpload
            ? Math.max(120000, Math.min(360000, Math.ceil(sizeMb * 9000)))
            : 45000
    );
    const maxAttempts = Math.max(1, Math.min(8, Number(opts?.maxAttempts) || (isLargeUpload ? 5 : 3)));

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const form = new FormData();
            form.append('chat_id', String(chatId));
            form.append('document', safeBuf, { filename: safeName, contentType });
            form.append('caption', safeCaption || '');
            const res = await callApi('sendDocument', form, true, uploadTimeoutMs);
            if (!res || res.ok !== true) {
                throw new Error(res?.description || 'پاسخ نامعتبر از سرور بله هنگام ارسال فایل');
            }
            return res;
        } catch (err) {
            lastErr = err;
            if (isPermanentBaleChatError(err) || attempt >= maxAttempts) {
                throw err;
            }
            const retryAfterSec = Number(err?.retryAfterSec || 0);
            const waitMs = retryAfterSec > 0
                ? (retryAfterSec + 2) * 1000
                : Math.min(45000, 3000 * attempt + Math.floor(Math.random() * 1500));
            console.warn(`[Bale sendBotDocument] Retry ${attempt}/${maxAttempts} for ${name} -> chat ${chatId} in ${Math.round(waitMs / 1000)}s (${err?.message || err})`);
            await new Promise(r => setTimeout(r, waitMs));
        }
    }
    throw lastErr || new Error('ارسال فایل به بله ناموفق بود.');
};

export const sendBotDocumentByFileId = async (chatId, fileId, caption, opts = {}) => {
    ensureBaleActive();
    if (!botToken) {
        const token = getDb()?.settings?.baleBotToken;
        if (token) initBaleBot(token);
    }
    if (!botToken) return Promise.reject(new Error("ربات بله غیرفعال است."));
    if (!fileId) return Promise.reject(new Error("شناسه فایل بله نامعتبر است."));
    const safeCaption = caption && caption.length > 1000 ? caption.slice(0, 995) + '...' : caption;
    const maxAttempts = Math.max(1, Math.min(6, Number(opts?.maxAttempts) || 4));

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const res = await callApi('sendDocument', {
                chat_id: String(chatId),
                document: String(fileId),
                caption: safeCaption || ''
            }, false, 35000);
            if (!res || res.ok !== true) {
                throw new Error(res?.description || 'ارسال مجدد فایل با file_id در بله ناموفق بود');
            }
            return res;
        } catch (err) {
            lastErr = err;
            if (isPermanentBaleChatError(err) || attempt >= maxAttempts) {
                throw err;
            }
            const retryAfterSec = Number(err?.retryAfterSec || 0);
            const waitMs = retryAfterSec > 0
                ? (retryAfterSec + 2) * 1000
                : Math.min(30000, 2500 * attempt);
            await new Promise(r => setTimeout(r, waitMs));
        }
    }
    throw lastErr || new Error('ارسال مجدد فایل با file_id در بله ناموفق بود.');
};

export const deleteBotMessage = (chatId, messageId) => {
    return callApi('deleteMessage', { chat_id: chatId, message_id: messageId }).catch(e => console.error("Bale delete error:", e.message));
};
