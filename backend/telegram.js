
import TelegramBot from 'node-telegram-bot-api';
import * as BotCore from './bot-core.js';
import { getDb } from './db-manager.js';

let bot = null;
let currentToken = null;
let telegramOfflineUntil = 0;
let telegramLastReachableAt = 0;
let consecutivePollingNetErrors = 0;
let pollingResumeTimer = null;
let pollingPausedForBackoff = false;

export const isTelegramCircuitOpen = () => Date.now() < telegramOfflineUntil;

const clearPollingResumeTimer = () => {
    if (pollingResumeTimer) {
        clearTimeout(pollingResumeTimer);
        pollingResumeTimer = null;
    }
};

const isNetworkConnectivityError = (err) => {
    const msg = String(err?.message || err?.code || err || '').toUpperCase();
    return (
        msg.includes('ETIMEDOUT') ||
        msg.includes('ESOCKETTIMEDOUT') ||
        msg.includes('ECONNREFUSED') ||
        msg.includes('ECONNRESET') ||
        msg.includes('ENOTFOUND') ||
        msg.includes('EHOSTUNREACH') ||
        msg.includes('ENETUNREACH') ||
        msg.includes('EFATAL') ||
        msg.includes('SOCKET HANG UP') ||
        msg.includes('TUNNELING SOCKET') ||
        msg.includes('PROXY') ||
        msg.includes('TELEGRAM_TIMEOUT')
    );
};

const extractTelegramRetryAfterSec = (err) => {
    const bodyRetry = Number(err?.response?.body?.parameters?.retry_after || 0);
    if (bodyRetry > 0 && Number.isFinite(bodyRetry)) return bodyRetry;
    const msg = String(err?.message || '');
    const m = msg.match(/retry\s+after\s+(\d+)/i);
    return m ? Number(m[1]) : 0;
};

const isPermanentTelegramChatError = (err) => {
    const msg = String(err?.message || err?.response?.body?.description || '').toLowerCase();
    return (
        msg.includes('bot was blocked') ||
        msg.includes('chat not found') ||
        msg.includes('user is deactivated') ||
        msg.includes('bot can\'t initiate conversation') ||
        msg.includes('have no rights to send') ||
        msg.includes('group chat was upgraded')
    );
};

const withTelegramTimeout = async (operationPromise, timeoutMs = 6000, { skipCircuitBreaker = false } = {}) => {
    if (!skipCircuitBreaker && Date.now() < telegramOfflineUntil) {
        throw new Error('سرور تلگرام در دسترس نیست (قطع اینترنت بین‌الملل - مدار محافظ فعال)');
    }
    let timer = null;
    try {
        const result = await Promise.race([
            operationPromise,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    const err = new Error('TELEGRAM_TIMEOUT: عدم پاسخگویی سرور تلگرام در زمان مجاز (احتمال قطع اینترنت بین‌الملل یا کندی آپلود)');
                    err.code = 'ETIMEDOUT';
                    reject(err);
                }, timeoutMs);
            })
        ]);
        telegramOfflineUntil = 0;
        telegramLastReachableAt = Date.now();
        return result;
    } catch (err) {
        const retryAfterSec = extractTelegramRetryAfterSec(err);
        if (retryAfterSec > 0) {
            err.retryAfterSec = retryAfterSec;
            err.statusCode = 429;
        }
        if (!skipCircuitBreaker && isNetworkConnectivityError(err)) {
            telegramOfflineUntil = Math.max(telegramOfflineUntil, Date.now() + 90000);
        }
        throw err;
    } finally {
        if (timer) clearTimeout(timer);
    }
};

// Fast 5-second probe before heavy multipart uploads so dead international internet / dead PROXY_URL fails in 5s instead of blocking backups for 5-25 minutes
const ensureTelegramReachableForUpload = async (forceWhenOffline = false) => {
    if (forceWhenOffline) return;
    const now = Date.now();
    if (now < telegramOfflineUntil) {
        throw new Error('سرور تلگرام در دسترس نیست (حالت نت ملی - مدار محافظ فعال؛ ارسال به بله بدون تاخیر ادامه می‌یابد)');
    }
    if (now - telegramLastReachableAt < 60000) return;
    if (!bot) return;
    try {
        await withTelegramTimeout(bot.getMe(), 5000, { skipCircuitBreaker: false });
    } catch (probeErr) {
        if (isNetworkConnectivityError(probeErr)) {
            telegramOfflineUntil = Math.max(telegramOfflineUntil, Date.now() + 120000);
            throw new Error('سرور تلگرام در دسترس نیست (قطع اینترنت بین‌الملل یا پروکسی - مدار محافظ فعال؛ ارسال به بله ادامه می‌یابد)');
        }
        throw probeErr;
    }
};

const ensureBotActive = async () => {
    try {
        const token = String(getDb()?.settings?.telegramBotToken || '').trim();
        if (token && (!bot || currentToken !== token)) {
            await initTelegram(token);
        }
    } catch (e) {
        console.error("Auto init Telegram failed:", e.message);
    }
};

export const initTelegram = async (token) => {
    clearPollingResumeTimer();
    consecutivePollingNetErrors = 0;
    pollingPausedForBackoff = false;

    const cleanToken = String(token || '').trim();
    if (!cleanToken) {
        if(bot) {
            try { await bot.stopPolling(); bot = null; currentToken = null; } catch(e){}
        }
        return;
    }
    
    // Do not restart if token is unchanged
    if (bot && currentToken === cleanToken) {
        return;
    }

    if (bot) {
        try { await bot.stopPolling(); } catch(e){ console.error("Error stopping old bot", e); }
        bot = null;
    }

    currentToken = cleanToken;
    token = cleanToken;

    // Use generous socket timeout (180s) for large multipart uploads while keeping polling lightweight
    // (interval 1500ms, long-poll timeout 20s) and backing off automatically under National Internet.
    const requestOptions = { agentOptions: { keepAlive: true, family: 4 }, timeout: 180000 };
    if (process.env.PROXY_URL) requestOptions.proxy = process.env.PROXY_URL;

    try {
        bot = new TelegramBot(token, {
            polling: { interval: 1500, autoStart: true, params: { timeout: 20 } },
            request: requestOptions
        });
        console.log(">>> Telegram Bot Started ✅");

        // Set Persistent Menu Commands
        bot.setMyCommands([
            { command: 'start', description: 'شروع و منوی اصلی' },
            { command: 'menu', description: 'نمایش منو' }
        ]).catch(e => console.error("TG SetCommands Err:", e.message));

        const sendFn = (id, txt, opts) => bot.sendMessage(id, txt, opts).catch(e => console.error("TG Send Err:", e.message));
        const sendPhotoFn = (platform, id, buf, cap, opts) => {
            const safeBuf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
            return bot.sendPhoto(id, safeBuf, { caption: cap, ...opts }).catch(e => console.error("TG Photo Err:", e.message));
        };
        
        // FIXED: Ensure options { filename } is passed as fileOptions with 3-attempt retry system
        const sendDocFn = async (id, buf, name, cap, attempt = 1) => {
            try {
                const safeBuf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
                return await bot.sendDocument(id, safeBuf, { caption: cap }, { filename: name });
            } catch (e) {
                console.error(`TG Doc Err (Attempt ${attempt}/3):`, e.message);
                if (attempt < 3) {
                    await new Promise(r => setTimeout(r, 2000 * attempt));
                    return sendDocFn(id, buf, name, cap, attempt + 1);
                }
                throw e; // Propagate error for Core to handle
            }
        };

        const checkMembershipFn = async (userId, channelId) => {
            try {
                const res = await bot.getChatMember(channelId, userId);
                return ['creator', 'administrator', 'member'].includes(res.status);
            } catch(e) {
                console.error("Membership check error", e.message);
                return false;
            }
        };

        bot.on('message', async (msg) => {
            consecutivePollingNetErrors = 0;
            telegramOfflineUntil = 0;
            try {
                // Support Voice / Audio Messages with Strict Privacy Enforcement
                if (msg.voice || msg.audio) {
                    // CRITICAL PRIVACY PROTECTION: Only process voice notes in Private 1-on-1 chats.
                    // Voice notes in groups/supergroups/channels MUST NEVER be transcribed or replied to publicly.
                    const isPrivate = msg.chat?.type === 'private';
                    if (!isPrivate) {
                        return; // Silently ignore group audio/voice to preserve privacy
                    }

                    const fileId = msg.voice?.file_id || msg.audio?.file_id;
                    const mimeType = msg.voice?.mime_type || msg.audio?.mime_type || 'audio/ogg';
                    
                    try {
                        await bot.sendChatAction(msg.chat.id, 'record_voice').catch(() => {});
                        const fileLink = await bot.getFileLink(fileId);
                        const response = await fetch(fileLink);
                        const arrayBuffer = await response.arrayBuffer();
                        const audioBuffer = Buffer.from(arrayBuffer);

                        const curSessionState = BotCore.sessions[msg.chat.id]?.state || 'IDLE';
                        let cachedTranscript = '';

                        // Priority 0: Explicit Payment Order Voice mode (uses TinyASR domain='payment' once)
                        if (curSessionState === 'PAYVOICE_WAIT_VOICE') {
                            const payVoiceRes = await BotCore.handleIncomingPaymentVoice(
                                'telegram',
                                msg.chat.id,
                                msg.from?.id || msg.chat.id,
                                audioBuffer,
                                mimeType,
                                sendFn
                            );
                            if (payVoiceRes && payVoiceRes.handled) {
                                return;
                            }
                            cachedTranscript = String(payVoiceRes?.rawTranscript || '').trim();
                        } else {
                            // Priority 1: Security Entry/Exit Voice-to-Document (auto-fills & saves exact SecurityLog)
                            const secVoiceRes = await BotCore.handleIncomingSecurityVoice(
                                'telegram',
                                msg.chat.id,
                                msg.from?.id || msg.chat.id,
                                audioBuffer,
                                mimeType,
                                sendFn
                            );
                            if (secVoiceRes && secVoiceRes.handled) {
                                return;
                            }
                            cachedTranscript = String(secVoiceRes?.rawTranscript || '').trim();

                            // Priority 2: Free-form Payment Order Voice-to-Document (reuse transcript if already decoded)
                            const payVoiceRes = await BotCore.handleIncomingPaymentVoice(
                                'telegram',
                                msg.chat.id,
                                msg.from?.id || msg.chat.id,
                                cachedTranscript ? null : audioBuffer,
                                mimeType,
                                sendFn,
                                cachedTranscript
                            );
                            if (payVoiceRes && payVoiceRes.handled) {
                                return;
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
                                await sendFn(msg.chat.id, `⚠️ تبدیل پیام صوتی با موتور آفلاین TinyASR انجام نشد.\n_(دلیل: ${String(sttRes?.error || 'گفتار واضحی تشخیص داده نشد.').replace(/([_*`\[])/g, '\\$1')})_`, { parse_mode: 'Markdown' });
                                return;
                            }
                            transcription = String(sttRes.text || '').trim();
                        }

                        if (!transcription) {
                            await sendFn(msg.chat.id, '⚠️ گفتار واضحی توسط موتور آفلاین TinyASR تشخیص داده نشد. لطفاً دوباره امتحان کنید.');
                            return;
                        }

                        await sendFn(msg.chat.id, `🎙️ *متن پیام صوتی شما (آفلاین — TinyASR):*\n«_${transcription.replace(/([_*`\[])/g, '\\$1')}_»`, { parse_mode: 'Markdown' });

                        const triggered = await BotCore.detectAndTriggerReport('telegram', msg.chat.id, msg.from?.id || msg.chat.id, transcription, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn);

                        // If user has a pending text session (excluding broad-scope broadcast sessions), pipe transcription
                        const userSession = BotCore.sessions[msg.chat.id];
                        if (!triggered && userSession && userSession.state !== 'IDLE' && userSession.state !== 'SALES_WAIT_BROADCAST_MSG') {
                            await BotCore.handleMessage('telegram', msg.chat.id, transcription, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn, msg.from.id, msg);
                        }
                        return;
                    } catch (voiceErr) {
                        console.error("[Telegram Voice Processing Error]:", voiceErr.message);
                        return sendFn(msg.chat.id, `🎙️ پیام صوتی دریافت شد، اما در تبدیل با TinyASR خطایی رخ داد: ${voiceErr.message}`);
                    }
                }

                // Support Photos and Documents (for PDF Merger and Secretariat Letters)
                if (msg.photo || msg.document) {
                    const isPrivate = msg.chat?.type === 'private';
                    const hasActiveSession = BotCore.sessions[msg.chat.id] && BotCore.sessions[msg.chat.id].state !== 'IDLE';

                    if (isPrivate || hasActiveSession) {
                        let fileId = null;
                        let fileName = null;
                        let fileType = 'image';

                        if (msg.photo && msg.photo.length > 0) {
                            const photo = msg.photo[msg.photo.length - 1];
                            fileId = photo.file_id;
                            fileName = `photo_${Date.now()}.jpg`;
                            fileType = 'image';
                        } else if (msg.document) {
                            fileId = msg.document.file_id;
                            fileName = msg.document.file_name || `document_${Date.now()}`;
                            const isPdf = (msg.document.mime_type === 'application/pdf') || (fileName && fileName.toLowerCase().endsWith('.pdf'));
                            fileType = isPdf ? 'pdf' : 'image';
                        }

                        if (fileId) {
                            try {
                                await bot.sendChatAction(msg.chat.id, 'upload_document').catch(() => {});
                                const fileLink = await bot.getFileLink(fileId);
                                const response = await fetch(fileLink);
                                const arrayBuffer = await response.arrayBuffer();
                                const fileBuffer = Buffer.from(arrayBuffer);

                                await BotCore.handleIncomingFile('telegram', msg.chat.id, msg.from?.id || msg.chat.id, {
                                    fileId,
                                    fileName,
                                    type: fileType,
                                    buffer: fileBuffer
                                }, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn, msg);
                                return;
                            } catch (fErr) {
                                console.error("[Telegram File Receive Error]:", fErr);
                                return sendFn(msg.chat.id, `⚠️ خطا در دریافت و پردازش فایل ارسالی: ${fErr.message}`);
                            }
                        }
                    }
                }

                if (!msg.text) return;
                
                // Allow /id command in groups
                if (msg.text.startsWith('/id') || msg.text === 'آیدی') {
                    return bot.sendMessage(msg.chat.id, `🆔 شناسه این چت: \`${msg.chat.id}\``, { parse_mode: 'Markdown' });
                }

                // Allow registration only in private chat
                const isPrivate = msg.chat.type === 'private';
                const isCommand = msg.text.startsWith('/');
                const isDaily = msg.text.toLowerCase().includes('daily') || msg.text.includes('گزارش روزانه');
                const hasActiveSession = BotCore.sessions[msg.chat.id] && BotCore.sessions[msg.chat.id].state !== 'IDLE';

                if (isPrivate || isCommand || isDaily || hasActiveSession || msg.reply_to_message) {
                    await BotCore.handleMessage('telegram', msg.chat.id, msg.text, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn, msg.from.id, msg);
                }
            } catch (e) {
                console.error("TG Msg Handle Error:", e);
                bot.sendMessage(msg.chat.id, "⚠️ خطا در پردازش درخواست.").catch(()=>{});
            }
        });

        bot.on('callback_query', async (query) => {
            try {
                await BotCore.handleCallback('telegram', query.message.chat.id, query.from.id, query.data, sendFn, sendPhotoFn, sendDocFn, checkMembershipFn);
                await bot.answerCallbackQuery(query.id);
            } catch (e) {
                console.error("TG Callback Handle Error:", e);
                bot.answerCallbackQuery(query.id).catch(()=>{});
            }
        });
        
        bot.on('polling_error', (error) => {
            if (isNetworkConnectivityError(error)) {
                consecutivePollingNetErrors += 1;
                telegramOfflineUntil = Date.now() + 90000;
                if (consecutivePollingNetErrors <= 2) {
                    console.warn(`[Telegram Polling] Network unreachable (#${consecutivePollingNetErrors}): ${error.code || error.message}`);
                }
                // After 3 consecutive connectivity failures (e.g. National Internet), pause polling with exponential backoff
                // instead of spamming sockets/logs every second. Automatically resumes when international internet returns.
                if (consecutivePollingNetErrors >= 3 && !pollingPausedForBackoff && bot) {
                    pollingPausedForBackoff = true;
                    const backoffStepsMs = [60000, 120000, 240000, 300000];
                    const stepIdx = Math.min(backoffStepsMs.length - 1, Math.max(0, Math.floor((consecutivePollingNetErrors - 3) / 2)));
                    const waitMs = backoffStepsMs[stepIdx];
                    telegramOfflineUntil = Date.now() + waitMs;
                    console.warn(`[Telegram Polling] International internet / Telegram unreachable — pausing polling for ${Math.round(waitMs / 1000)}s (National Internet protection).`);
                    const botRef = bot;
                    botRef.stopPolling().catch(() => {});
                    clearPollingResumeTimer();
                    pollingResumeTimer = setTimeout(() => {
                        pollingResumeTimer = null;
                        pollingPausedForBackoff = false;
                        if (bot && bot === botRef && currentToken) {
                            bot.startPolling().catch((startErr) => {
                                console.warn('[Telegram Polling] Resume probe warning:', startErr?.message || startErr);
                            });
                        }
                    }, waitMs);
                    pollingResumeTimer.unref?.();
                }
                return;
            }
            console.error(`[Telegram Polling Error] ${error.code}: ${error.message}`);
        });

    } catch (e) { console.error("Telegram Init Error", e); }
};

export const sendBotMessage = async (chatId, text, opts) => {
    await ensureBotActive();
    if (!bot) {
        const token = getDb()?.settings?.telegramBotToken;
        if (token) await initTelegram(token);
    }
    if (!bot) return Promise.reject(new Error("ربات تلگرام غیرفعال است. لطفاً توکن ربات تلگرام را در «تنظیمات سیستم ⚙️ -> تب ربات‌ها» وارد نمایید."));
    return withTelegramTimeout(bot.sendMessage(chatId, text, opts), 6000);
};

export const sendBotPhoto = async (chatId, buffer, caption, opts) => {
    await ensureBotActive();
    if (!bot) {
        const token = getDb()?.settings?.telegramBotToken;
        if (token) await initTelegram(token);
    }
    if (!bot) return Promise.reject(new Error("ربات تلگرام غیرفعال است. لطفاً توکن ربات تلگرام را در «تنظیمات سیستم ⚙️ -> تب ربات‌ها» وارد نمایید."));
    const safeBuf = Buffer.isBuffer(buffer) ? bufOrCopy(buffer) : Buffer.from(buffer);
    const safeCaption = caption && caption.length > 1000 ? caption.slice(0, 995) + '...' : caption;
    const fileOptions = { filename: opts?.filename || 'image.png', contentType: opts?.contentType || 'image/png' };
    return withTelegramTimeout(bot.sendPhoto(chatId, safeBuf, { caption: safeCaption, ...opts }, fileOptions), 8000);
};

const bufOrCopy = (b) => b;

const detectTelegramContentType = (name) => {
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
    await ensureBotActive();
    if (!bot) {
        const token = getDb()?.settings?.telegramBotToken;
        if (token) await initTelegram(token);
    }
    if (!bot) return Promise.reject(new Error("ربات تلگرام غیرفعال است. لطفاً توکن ربات تلگرام را در «تنظیمات سیستم ⚙️ -> تب ربات‌ها» وارد نمایید."));
    const safeBuf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const safeCaption = caption && caption.length > 1000 ? caption.slice(0, 995) + '...' : caption;
    const contentType = detectTelegramContentType(name);
    const sizeMb = safeBuf.length / (1024 * 1024);
    const isLargeUpload = sizeMb >= 2;
    const uploadTimeoutMs = Number(opts?.timeoutMs) || (
        isLargeUpload
            ? Math.max(120000, Math.min(300000, Math.ceil(sizeMb * 6500)))
            : 25000
    );
    const maxAttempts = Math.max(1, Math.min(8, Number(opts?.maxAttempts) || (isLargeUpload ? 5 : 3)));

    // Fast-fail immediately if Telegram is unreachable (National Internet or dead PROXY_URL) so Bale/backups never stall
    await ensureTelegramReachableForUpload(Boolean(opts?.forceWhenOffline));

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const res = await withTelegramTimeout(
                bot.sendDocument(chatId, safeBuf, { caption: safeCaption }, { filename: name || 'document.bin', contentType }),
                uploadTimeoutMs,
                { skipCircuitBreaker: Boolean(opts?.forceWhenOffline) }
            );
            return res;
        } catch (err) {
            lastErr = err;
            if (isPermanentTelegramChatError(err) || attempt >= maxAttempts) {
                throw err;
            }
            // If international internet / proxy is cut, trip circuit breaker & fail fast without multi-minute retry loops
            if (isNetworkConnectivityError(err)) {
                telegramOfflineUntil = Math.max(telegramOfflineUntil, Date.now() + 120000);
                throw err;
            }
            const retryAfterSec = Number(err?.retryAfterSec || extractTelegramRetryAfterSec(err) || 0);
            const waitMs = retryAfterSec > 0
                ? (retryAfterSec + 2) * 1000
                : Math.min(45000, 3000 * attempt + Math.floor(Math.random() * 1500));
            console.warn(`[Telegram sendBotDocument] Retry ${attempt}/${maxAttempts} for ${name} -> chat ${chatId} in ${Math.round(waitMs / 1000)}s (${err?.message || err})`);
            await new Promise(r => setTimeout(r, waitMs));
        }
    }
    throw lastErr || new Error('ارسال فایل به تلگرام ناموفق بود.');
};

export const sendBotDocumentByFileId = async (chatId, fileId, caption, opts = {}) => {
    await ensureBotActive();
    if (!bot) {
        const token = getDb()?.settings?.telegramBotToken;
        if (token) await initTelegram(token);
    }
    if (!bot) return Promise.reject(new Error("ربات تلگرام غیرفعال است."));
    if (!fileId) return Promise.reject(new Error("شناسه فایل تلگرام نامعتبر است."));
    await ensureTelegramReachableForUpload(Boolean(opts?.forceWhenOffline));
    const safeCaption = caption && caption.length > 1000 ? caption.slice(0, 995) + '...' : caption;
    const maxAttempts = Math.max(1, Math.min(6, Number(opts?.maxAttempts) || 4));

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return await withTelegramTimeout(
                bot.sendDocument(chatId, String(fileId), { caption: safeCaption }),
                15000,
                { skipCircuitBreaker: Boolean(opts?.forceWhenOffline) }
            );
        } catch (err) {
            lastErr = err;
            if (isPermanentTelegramChatError(err) || attempt >= maxAttempts) {
                throw err;
            }
            if (isNetworkConnectivityError(err)) {
                telegramOfflineUntil = Math.max(telegramOfflineUntil, Date.now() + 120000);
                throw err;
            }
            const retryAfterSec = Number(err?.retryAfterSec || extractTelegramRetryAfterSec(err) || 0);
            const waitMs = retryAfterSec > 0
                ? (retryAfterSec + 2) * 1000
                : Math.min(30000, 2500 * attempt);
            await new Promise(r => setTimeout(r, waitMs));
        }
    }
    throw lastErr || new Error('ارسال مجدد فایل با file_id در تلگرام ناموفق بود.');
};

export const deleteBotMessage = async (chatId, messageId) => {
    await ensureBotActive();
    if (!bot) return Promise.reject("Bot Telegram not initialized");
    return withTelegramTimeout(bot.deleteMessage(chatId, messageId), 5000).catch(e => console.error("TG delete error:", e.message));
};
