import React, { useState } from 'react';
import {
    Bot,
    Globe,
    Phone,
    Smartphone,
    MessageSquare,
    RefreshCw,
    ExternalLink,
    CheckCircle2,
    WifiOff,
    AlertTriangle,
    Loader2,
    ShieldCheck,
    PauseCircle,
    Sparkles,
    Copy,
    Check,
    ArrowLeftRight
} from 'lucide-react';
import { PurchaseAiAutoInquiry, PurchaseGeminiAgentSync, PurchaseRequest } from '../../types';
import { sendPurchaseRequestToGeminiAgent, triggerPurchaseAutoInquiry } from '../../services/purchaseAiService';

interface PurchaseAiInquiryCardProps {
    request: PurchaseRequest;
    onRequestUpdated?: (updated: PurchaseRequest) => void;
    compact?: boolean;
}

const isSafeHttpUrl = (url?: string): boolean => {
    if (!url) return false;
    try {
        const parsed = new URL(url.trim());
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
};

const getGeminiSyncBadge = (sync?: PurchaseGeminiAgentSync) => {
    switch (sync?.status) {
        case 'completed':
            return { label: 'تکمیل‌شده توسط ایجنت جمینای', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' };
        case 'quotes_collected':
            return { label: 'پیش‌فاکتور از جمینای ثبت شد', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border-teal-200 dark:border-teal-800' };
        case 'rfq_sent':
            return { label: 'استعلام واتساپ از جمینای ارسال شد', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-200 dark:border-sky-800' };
        case 'in_progress':
            return { label: 'در حال بررسی در ایجنت جمینای', cls: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-200 dark:border-violet-800' };
        case 'needs_attention':
            return { label: 'نیازمند بررسی کارشناس خرید', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800' };
        case 'pending_agent':
            return { label: 'آماده در صندوق ایجنت جمینای', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800' };
        default:
            return null;
    }
};

const copyToClipboardSafe = async (text: string): Promise<boolean> => {
    try {
        if (navigator?.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {}
    try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
    } catch {
        return false;
    }
};

const getWhatsAppBadge = (status?: string) => {
    switch (status) {
        case 'queued':
            return { label: 'ارسال در صف واتساپ', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800' };
        case 'dry_run':
            return { label: 'ثبت تستی (Dry-Run)', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800' };
        case 'wa_not_connected':
            return { label: 'واتساپ قطع است', cls: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300 border-orange-200 dark:border-orange-800' };
        case 'paused':
            return { label: 'صف متوقف', cls: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300 border-gray-200 dark:border-gray-700' };
        case 'blocked':
            return { label: 'محدود شده (ضد بن)', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200 dark:border-rose-800' };
        case 'skipped_limit':
            return { label: 'سقف نوبت پر شد', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700' };
        case 'found_only':
            return { label: 'آماده ارسال دستی', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200 dark:border-blue-800' };
        default:
            return { label: 'فقط سایت / تلفن ثابت', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400 border-gray-200 dark:border-gray-700' };
    }
};

export const PurchaseAiInquiryBadge: React.FC<{ inquiry?: PurchaseAiAutoInquiry }> = ({ inquiry }) => {
    if (!inquiry) return null;

    if (inquiry.status === 'running' || inquiry.status === 'pending') {
        return (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                <Loader2 size={11} className="animate-spin shrink-0" />
                <span>در حال استعلام AI...</span>
            </span>
        );
    }

    if (inquiry.status === 'offline_national_net') {
        return (
            <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                title={inquiry.message}
            >
                <WifiOff size={11} className="shrink-0" />
                <span>نت ملی / آفلاین</span>
            </span>
        );
    }

    const sent = (inquiry.whatsappQueuedCount || 0) + (inquiry.whatsappDryRunCount || 0);
    const found = inquiry.suppliersFoundCount || inquiry.suppliers?.length || 0;

    if (sent > 0) {
        return (
            <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                title={inquiry.message}
            >
                <Bot size={11} className="shrink-0" />
                <span>AI: {sent} واتساپ ارسال شد</span>
            </span>
        );
    }

    if (found > 0) {
        return (
            <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800"
                title={inquiry.message}
            >
                <Bot size={11} className="shrink-0" />
                <span>AI: {found} فروشنده ({inquiry.mobileExtractedCount || 0} موبایل)</span>
            </span>
        );
    }

    return null;
};

export const PurchaseAiInquiryCard: React.FC<PurchaseAiInquiryCardProps> = ({
    request,
    onRequestUpdated
}) => {
    const [retrying, setRetrying] = useState(false);
    const [sendingGemini, setSendingGemini] = useState(false);
    const [localInquiry, setLocalInquiry] = useState<PurchaseAiAutoInquiry | undefined>(request.aiAutoInquiry);
    const [localGeminiSync, setLocalGeminiSync] = useState<PurchaseGeminiAgentSync | undefined>(request.geminiAgentSync);
    const [geminiHandoff, setGeminiHandoff] = useState<{ prompt: string; url: string; lineLabel?: string } | null>(null);
    const [showManualPrompt, setShowManualPrompt] = useState(false);
    const [copiedPrompt, setCopiedPrompt] = useState(false);
    const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

    const inquiry = localInquiry || request.aiAutoInquiry;
    const geminiSync = localGeminiSync || request.geminiAgentSync;
    const geminiBadge = getGeminiSyncBadge(geminiSync);

    const handleTriggerRetry = async () => {
        if (retrying) return;
        setRetrying(true);
        setFeedbackMsg(null);
        try {
            const res = await triggerPurchaseAutoInquiry(request.id);
            if (res?.inquiry) {
                setLocalInquiry(res.inquiry);
            }
            if (res?.request && onRequestUpdated) {
                onRequestUpdated(res.request);
            } else if (res?.inquiry && onRequestUpdated) {
                onRequestUpdated({ ...request, aiAutoInquiry: res.inquiry });
            }
            if (res?.error && !res?.inquiry) {
                setFeedbackMsg(res.error);
            }
        } catch (err: any) {
            setFeedbackMsg(err?.message || 'اجرای استعلام هوشمند در این لحظه میسر نشد؛ سیستم بدون خطا فعال است.');
        } finally {
            setRetrying(false);
        }
    };

    const handleSendToGeminiAgent = async () => {
        if (sendingGemini) return;
        setSendingGemini(true);
        setFeedbackMsg(null);
        try {
            const res = await sendPurchaseRequestToGeminiAgent(request.id, { autoExecute: true });
            if (res?.request?.geminiAgentSync) {
                setLocalGeminiSync(res.request.geminiAgentSync);
            }
            if (res?.request && onRequestUpdated) {
                onRequestUpdated(res.request);
            }
            if (res?.geminiPrompt) {
                setGeminiHandoff({
                    prompt: res.geminiPrompt,
                    url: res.geminiUrl || 'https://gemini.google.com/app',
                    lineLabel: res.lineLabel
                });
            }
            if (res?.autoExecuted) {
                // Executed fully automatically on server — no need to open Gemini or paste!
                setShowManualPrompt(false);
            } else {
                if (res?.error) {
                    setFeedbackMsg(res.error);
                }
                // Only show manual fallback automatically if server execution could not run (e.g. missing API key)
                if (res?.missingApiKey && res?.geminiPrompt) {
                    setShowManualPrompt(true);
                }
            }
        } catch (err: any) {
            setFeedbackMsg(err?.message || 'خطا در اجرای خودکار ایجنت جمینای.');
        } finally {
            setSendingGemini(false);
        }
    };

    const handleCopyHandoffPrompt = async () => {
        if (!geminiHandoff?.prompt) return;
        const ok = await copyToClipboardSafe(geminiHandoff.prompt);
        if (ok) {
            setCopiedPrompt(true);
            setTimeout(() => setCopiedPrompt(false), 2500);
        }
    };

    const isRunning = retrying || inquiry?.status === 'running' || inquiry?.status === 'pending';
    const isNationalNet = inquiry?.status === 'offline_national_net' || Boolean(inquiry?.nationalInternetMode);
    const suppliers = Array.isArray(inquiry?.suppliers) ? inquiry.suppliers : [];

    return (
        <div className="rounded-2xl sm:rounded-3xl border border-indigo-200/80 dark:border-indigo-900/60 bg-gradient-to-br from-indigo-50/60 via-white to-emerald-50/40 dark:from-gray-900 dark:via-gray-900 dark:to-indigo-950/30 p-3.5 sm:p-5 shadow-sm mb-4">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
                <div className="flex items-start sm:items-center gap-2.5 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isNationalNet
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
                            : isRunning || sendingGemini
                                ? 'bg-indigo-600 text-white'
                                : 'bg-emerald-600 text-white'
                    }`}>
                        {isRunning || sendingGemini ? <Loader2 size={18} className="animate-spin" /> : isNationalNet ? <WifiOff size={18} /> : <Bot size={18} />}
                    </div>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="text-xs sm:text-sm font-black text-gray-800 dark:text-gray-100">
                                ایجنت خودکار استعلام سایت‌ها و واتساپ
                            </h4>
                            {inquiry && <PurchaseAiInquiryBadge inquiry={inquiry} />}
                        </div>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed">
                            {sendingGemini
                                ? 'ایجنت جمینای به‌صورت خودکار در حال بررسی جزئیات درخواست، یافتن فروشندگان واقعی، ارسال پیام واتساپ و ثبت گزارش در ERP است (بدون نیاز به باز کردن چت)...'
                                : isRunning
                                    ? 'در حال جستجوی سایت‌های تخصصی تامین‌کنندگان، خزش صفحه تماس با ما برای استخراج شماره موبایل و ارسال پیام واتساپ...'
                                    : (inquiry?.message || 'با یک کلیک، ایجنت جمینای به‌صورت خودکار درخواست را تحلیل کرده، فروشندگان واقعی را پیدا می‌کند و پیام استعلام واتساپ می‌فرستد.')}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={handleSendToGeminiAgent}
                        disabled={sendingGemini}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-gradient-to-l from-violet-600 to-fuchsia-600 hover:from-violet-700 hover:to-fuchsia-700 active:scale-95 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-60 cursor-pointer transition"
                    >
                        {sendingGemini ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                        <span>{sendingGemini ? 'در حال اجرای خودکار جمینای...' : 'اجرای خودکار ایجنت جمینای (دوطرفه)'}</span>
                    </button>

                    <button
                        type="button"
                        onClick={handleTriggerRetry}
                        disabled={isRunning}
                        className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-60 cursor-pointer transition"
                    >
                        <RefreshCw size={14} className={isRunning ? 'animate-spin' : ''} />
                        <span>{isRunning ? 'در حال استعلام...' : inquiry ? 'اجرای مجدد استعلام و واتساپ' : 'شروع استعلام هوشمند و واتساپ'}</span>
                    </button>
                </div>
            </div>

            {/* Two-Way Gemini Chat Agent Sync Strip */}
            {geminiBadge && (
                <div className="mb-3 px-3 py-2.5 rounded-xl bg-white/90 dark:bg-gray-800/75 border border-violet-200/80 dark:border-violet-800/70 space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black border ${geminiBadge.cls}`}>
                                <ArrowLeftRight size={11} />
                                <span>{geminiBadge.label}</span>
                            </span>
                            {geminiSync?.autoExecuted && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-black bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                    <CheckCircle2 size={10} />
                                    <span>اجرای خودکار سرور</span>
                                </span>
                            )}
                            {geminiSync?.summary && (
                                <span className="text-gray-600 dark:text-gray-300 font-bold truncate max-w-full">
                                    {geminiSync.summary}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-gray-500 dark:text-gray-400 font-bold shrink-0">
                            {typeof geminiSync?.rfqSentCount === 'number' && geminiSync.rfqSentCount > 0 && (
                                <span>واتساپ: {geminiSync.rfqSentCount.toLocaleString('fa-IR')}</span>
                            )}
                            {typeof geminiSync?.quotesRegisteredCount === 'number' && geminiSync.quotesRegisteredCount > 0 && (
                                <span>پیش‌فاکتور: {geminiSync.quotesRegisteredCount.toLocaleString('fa-IR')}</span>
                            )}
                            {geminiHandoff && (
                                <button
                                    type="button"
                                    onClick={() => setShowManualPrompt((v) => !v)}
                                    className="text-violet-700 dark:text-violet-300 hover:underline font-black cursor-pointer"
                                >
                                    {showManualPrompt ? 'بستن حالت دستی' : 'باز کردن دستی در چت جمینای'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Autonomous Execution Report */}
                    {geminiSync?.agentReport && (
                        <div className="p-2.5 rounded-lg bg-violet-50/70 dark:bg-violet-950/30 border border-violet-200/70 dark:border-violet-800/60 text-[11px] text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">
                            {geminiSync.agentReport}
                        </div>
                    )}

                    {/* Executed Tool Steps */}
                    {Array.isArray(geminiSync?.toolSteps) && geminiSync.toolSteps.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {geminiSync.toolSteps.map((st, idx) => (
                                <span
                                    key={`${st.tool}-${idx}`}
                                    title={st.tool}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                        st.ok
                                            ? 'bg-emerald-50/80 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-800'
                                            : 'bg-rose-50/80 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border-rose-200/70 dark:border-rose-800'
                                    }`}
                                >
                                    {st.ok ? <CheckCircle2 size={10} /> : <AlertTriangle size={10} />}
                                    <span>{st.summary}</span>
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Optional Manual Gemini Chat Fallback Drawer */}
            {geminiHandoff && showManualPrompt && (
                <div className="mb-3 p-3 rounded-xl bg-violet-50/90 dark:bg-violet-950/35 border border-violet-300 dark:border-violet-800 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-black text-violet-900 dark:text-violet-200 flex items-center gap-1.5">
                            <Sparkles size={14} />
                            <span>
                                ادامه دستی در چت جمینای (اختیاری)
                                {geminiHandoff.lineLabel ? ` — ${geminiHandoff.lineLabel}` : ''}
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            <button
                                type="button"
                                onClick={handleCopyHandoffPrompt}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-gray-900 border border-violet-300 dark:border-violet-700 text-violet-800 dark:text-violet-200 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                                {copiedPrompt ? <Check size={12} /> : <Copy size={12} />}
                                <span>{copiedPrompt ? 'کپی شد' : 'کپی دستور'}</span>
                            </button>
                            <a
                                href={geminiHandoff.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[34px] px-3 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-black inline-flex items-center gap-1.5"
                            >
                                <span>باز کردن چت جمینای</span>
                                <ExternalLink size={12} />
                            </a>
                        </div>
                    </div>
                    <pre className="p-2.5 rounded-lg bg-white/95 dark:bg-gray-900/90 border border-violet-200 dark:border-violet-800/80 text-[11px] text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto font-sans">
                        {geminiHandoff.prompt}
                    </pre>
                </div>
            )}

            {feedbackMsg && (
                <div className="mb-3 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-bold flex items-center gap-2">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span>{feedbackMsg}</span>
                </div>
            )}

            {/* National Internet Safe Notice */}
            {isNationalNet && !isRunning && (
                <div className="mb-3 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <WifiOff size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <div className="leading-relaxed">
                        <span className="font-black block">محافظت خودکار در وضعیت اینترنت ملی فعال است:</span>
                        <span>فقط بخش استعلام آنلاین متوقف شده و فرآیند ثبت، تایید و گردش کار درخواست خرید بدون هیچ اختلال یا خطایی به کار خود ادامه می‌دهد.</span>
                    </div>
                </div>
            )}

            {/* Summary KPIs */}
            {inquiry && !isRunning && (inquiry.crawledSitesCount !== undefined || suppliers.length > 0) && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                    <div className="bg-white/90 dark:bg-gray-800/70 rounded-xl p-2.5 border border-gray-100 dark:border-gray-700/70">
                        <div className="text-[10px] font-bold text-gray-400">سایت‌های بررسی‌شده</div>
                        <div className="text-sm font-black text-indigo-700 dark:text-indigo-300 mt-0.5">
                            {(inquiry.crawledSitesCount || 0).toLocaleString('fa-IR')} سایت
                        </div>
                    </div>
                    <div className="bg-white/90 dark:bg-gray-800/70 rounded-xl p-2.5 border border-gray-100 dark:border-gray-700/70">
                        <div className="text-[10px] font-bold text-gray-400">تامین‌کنندگان واقعی</div>
                        <div className="text-sm font-black text-gray-800 dark:text-gray-100 mt-0.5">
                            {(inquiry.suppliersFoundCount || suppliers.length).toLocaleString('fa-IR')} فروشنده
                        </div>
                    </div>
                    <div className="bg-white/90 dark:bg-gray-800/70 rounded-xl p-2.5 border border-gray-100 dark:border-gray-700/70">
                        <div className="text-[10px] font-bold text-gray-400">موبایل استخراج‌شده</div>
                        <div className="text-sm font-black text-sky-700 dark:text-sky-300 mt-0.5">
                            {(inquiry.mobileExtractedCount || 0).toLocaleString('fa-IR')} شماره
                        </div>
                    </div>
                    <div className="bg-white/90 dark:bg-gray-800/70 rounded-xl p-2.5 border border-gray-100 dark:border-gray-700/70">
                        <div className="text-[10px] font-bold text-gray-400">پیام واتساپ</div>
                        <div className="text-sm font-black text-emerald-700 dark:text-emerald-300 mt-0.5">
                            {((inquiry.whatsappQueuedCount || 0) + (inquiry.whatsappDryRunCount || 0)).toLocaleString('fa-IR')} ارسال
                        </div>
                    </div>
                </div>
            )}

            {/* Discovered Real Suppliers List */}
            {suppliers.length > 0 && (
                <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-0.5">
                    {suppliers.map((sup, idx) => {
                        const badge = getWhatsAppBadge(sup.whatsappStatus);
                        const safeSite = isSafeHttpUrl(sup.website) ? sup.website : '';
                        return (
                            <div
                                key={`${sup.name}-${sup.mobile || idx}`}
                                className="bg-white dark:bg-gray-800/80 rounded-xl p-3 border border-gray-100 dark:border-gray-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                            >
                                <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-xs font-black text-gray-800 dark:text-gray-100 truncate max-w-[220px] sm:max-w-xs">
                                            {sup.name}
                                        </span>
                                        {sup.verifiedFromWebsite && (
                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800">
                                                <ShieldCheck size={10} />
                                                <span>استخراج مستقیم از سایت</span>
                                            </span>
                                        )}
                                        {sup.city && (
                                            <span className="text-[10px] text-gray-400 font-bold">{sup.city}</span>
                                        )}
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                        {sup.mobile && (
                                            <a
                                                href={`tel:${sup.mobile.replace(/[^\d+]/g, '')}`}
                                                dir="ltr"
                                                className="inline-flex items-center gap-1 font-mono font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-1 rounded-lg border border-emerald-200/60 dark:border-emerald-800/60"
                                            >
                                                <Smartphone size={12} />
                                                <span>{sup.mobile}</span>
                                            </a>
                                        )}
                                        {sup.landline && (
                                            <a
                                                href={`tel:${sup.landline.replace(/[^\d+]/g, '')}`}
                                                dir="ltr"
                                                className="inline-flex items-center gap-1 font-mono font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700"
                                            >
                                                <Phone size={12} />
                                                <span>{sup.landline}</span>
                                            </a>
                                        )}
                                        {safeSite && (
                                            <a
                                                href={safeSite}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-bold"
                                            >
                                                <Globe size={12} />
                                                <span className="truncate max-w-[160px]" dir="ltr">
                                                    {safeSite.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0]}
                                                </span>
                                                <ExternalLink size={10} />
                                            </a>
                                        )}
                                    </div>
                                    {sup.whatsappReason && (
                                        <div className="text-[10px] text-gray-500 dark:text-gray-400">{sup.whatsappReason}</div>
                                    )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-center">
                                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black border ${badge.cls}`}>
                                        {sup.whatsappStatus === 'queued' ? (
                                            <CheckCircle2 size={11} />
                                        ) : sup.whatsappStatus === 'paused' ? (
                                            <PauseCircle size={11} />
                                        ) : (
                                            <MessageSquare size={11} />
                                        )}
                                        <span>{badge.label}</span>
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};
