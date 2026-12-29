import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, Loader2, ChevronDown, ChevronUp, CheckCircle2, AlertCircle, Sparkles, ArrowLeftRight, RefreshCw, PlusCircle } from 'lucide-react';
import { apiCall } from '../services/apiService';
import { parsePersianPaymentCommand, ParsedPaymentCommand } from '../utils/persianPaymentVoiceParser';
import { formatCurrency } from '../constants';
import { requestAndAcquireMicrophoneStream, stopMediaStreamTracks } from '../utils/microphonePermission';
import { PERSIAN_VOICE_TEMPLATES } from '../utils/voiceTemplates';

export interface VoiceApplyResult {
    action: 'updated' | 'added' | 'draft';
    lineNumber?: number;
}

interface OfflinePaymentVoicePanelProps {
    availableBanks: string[];
    availableCompanies: string[];
    paymentLinesCount?: number;
    activeLineNumber?: number | null;
    activeLineSummary?: string;
    voiceFocusTrigger?: number;
    onApplyParsed: (parsed: ParsedPaymentCommand, mode: 'replace' | 'append') => VoiceApplyResult | void;
}

const EXAMPLE_COMMANDS = [
    'از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان با چک شماره ۱۲۳۴۵۶ بابت خرید مواد اولیه',
    'از ملی به علی رضایی ۱۲ میلیون ریال پایا بابت تسویه فاکتور'
];

export const OfflinePaymentVoicePanel: React.FC<OfflinePaymentVoicePanelProps> = ({
    availableBanks,
    availableCompanies,
    paymentLinesCount = 0,
    activeLineNumber = null,
    activeLineSummary = '',
    voiceFocusTrigger = 0,
    onApplyParsed
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [commandText, setCommandText] = useState('');
    const [parsed, setParsed] = useState<ParsedPaymentCommand | null>(null);
    const [isRecording, setIsRecording] = useState(false);
    const [isTranscribing, setIsTranscribing] = useState(false);
    const [recordSeconds, setRecordSeconds] = useState(0);
    const [notice, setNotice] = useState<{ type: 'info' | 'warning' | 'error' | 'success'; text: string } | null>(null);

    const panelRef = useRef<HTMLDivElement | null>(null);
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const timerRef = useRef<number | null>(null);
    const isRequestingMicRef = useRef<boolean>(false);
    const [showTemplates, setShowTemplates] = useState(false);

    const targetLineNum = activeLineNumber || (paymentLinesCount > 0 ? paymentLinesCount : 1);

    const stopActiveStream = () => {
        if (streamRef.current) {
            stopMediaStreamTracks(streamRef.current);
            streamRef.current = null;
        }
    };

    useEffect(() => {
        return () => {
            if (timerRef.current) window.clearInterval(timerRef.current);
            stopActiveStream();
        };
    }, []);

    useEffect(() => {
        if (voiceFocusTrigger > 0) {
            setIsOpen(true);
            setNotice({
                type: 'info',
                text: `حالت اصلاح ردیف ${targetLineNum} فعال است. اکنون فقط بخش‌هایی را که می‌خواهید اصلاح شوند (مثل بانک یا مبلغ) بگویید و روی «اصلاح ردیف ${targetLineNum}» بزنید.`
            });
            panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [voiceFocusTrigger, targetLineNum]);

    const runParse = (text: string) => {
        const result = parsePersianPaymentCommand(text, availableBanks, availableCompanies);
        setParsed(result);
        return result;
    };

    const blobToBase64 = (blob: Blob): Promise<string> =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('خطا در خواندن فایل صوتی ضبط‌شده'));
            reader.readAsDataURL(blob);
        });

    const createSafeRecorder = (stream: MediaStream): { recorder: MediaRecorder; mimeType: string } => {
        const mimeCandidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus',
            'audio/mp4',
            'audio/aac'
        ];
        if (typeof MediaRecorder.isTypeSupported === 'function') {
            for (const candidate of mimeCandidates) {
                if (MediaRecorder.isTypeSupported(candidate)) {
                    try {
                        const recorder = new MediaRecorder(stream, { mimeType: candidate });
                        return { recorder, mimeType: recorder.mimeType || candidate };
                    } catch {
                        // try next candidate
                    }
                }
            }
        }
        const fallback = new MediaRecorder(stream);
        return { recorder: fallback, mimeType: fallback.mimeType || 'audio/webm' };
    };

    const stopRecording = () => {
        if (timerRef.current) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
        }
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            try {
                mediaRecorderRef.current.stop();
            } catch {
                stopActiveStream();
            }
        } else {
            stopActiveStream();
        }
        setIsRecording(false);
    };

    const startRecording = async () => {
        if (isRecording || isTranscribing || isRequestingMicRef.current) return;
        isRequestingMicRef.current = true;
        setNotice(null);
        setIsOpen(true);
        let stream: MediaStream | null = null;
        try {
            const acquired = await requestAndAcquireMicrophoneStream();
            stream = acquired?.stream || null;
            if (!stream) {
                setNotice({ type: 'error', text: 'دسترسی به میکروفون برقرار نشد.' });
                return;
            }
            if (typeof MediaRecorder === 'undefined') {
                stopMediaStreamTracks(stream);
                stream = null;
                setNotice({ type: 'error', text: 'مرورگر این دستگاه از ضبط صدا پشتیبانی نمی‌کند.' });
                return;
            }

            streamRef.current = stream;
            chunksRef.current = [];

            const { recorder, mimeType: usedMime } = createSafeRecorder(stream);

            recorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
            };

            recorder.onerror = () => {
                if (timerRef.current) {
                    window.clearInterval(timerRef.current);
                    timerRef.current = null;
                }
                stopActiveStream();
                mediaRecorderRef.current = null;
                setIsRecording(false);
                setNotice({ type: 'error', text: 'خطا در ضبط صدا رخ داد. لطفاً دوباره تلاش کنید.' });
            };

            recorder.onstop = async () => {
                const finalMime = recorder.mimeType || usedMime || 'audio/webm';
                stopActiveStream();
                mediaRecorderRef.current = null;

                const blob = new Blob(chunksRef.current, { type: finalMime });
                chunksRef.current = [];
                if (blob.size < 200) {
                    setNotice({ type: 'warning', text: 'صدایی ضبط نشد. لطفاً دوباره امتحان کنید.' });
                    return;
                }

                setIsTranscribing(true);
                try {
                    const audioBase64 = await blobToBase64(blob);
                    const res: any = await apiCall('/api/stt/transcribe-audio', 'POST', {
                        audioBase64,
                        mimeType: finalMime,
                        domain: 'payment'
                    }, 0);

                    if (res?.success) {
                        const txt = String(res.transcript || '').trim();
                        if (txt) {
                            setCommandText(txt);
                            runParse(txt);
                            setNotice({
                                type: 'success',
                                text: 'گفتار با موتور آفلاین سرور به متن تبدیل و تحلیل شد. پیش از ثبت نهایی مقادیر را بررسی کنید.'
                            });
                        } else {
                            setNotice({ type: 'warning', text: 'گفتار واضحی تشخیص داده نشد. می‌توانید متن را دستی وارد کنید.' });
                        }
                    } else {
                        setNotice({
                            type: 'warning',
                            text: res?.error || 'مدل آفلاین فارسی روی سرور هنوز دانلود نشده است. می‌توانید متن دستور را همین‌جا تایپ کنید.'
                        });
                    }
                } catch (err: any) {
                    setNotice({ type: 'error', text: err?.message || 'خطا در ارسال صدا به سرویس آفلاین سرور.' });
                } finally {
                    setIsTranscribing(false);
                }
            };

            mediaRecorderRef.current = recorder;
            recorder.start();
            setRecordSeconds(0);
            setIsRecording(true);
            timerRef.current = window.setInterval(() => {
                setRecordSeconds(s => s + 1);
            }, 1000);
        } catch (err: any) {
            if (stream) stopMediaStreamTracks(stream);
            stopActiveStream();
            mediaRecorderRef.current = null;
            setIsRecording(false);
            setNotice({
                type: 'error',
                text: err?.details?.message || err?.userMessage || err?.message || 'دسترسی به میکروفون برقرار نشد.'
            });
        } finally {
            isRequestingMicRef.current = false;
        }
    };

    const handleAnalyzeClick = () => {
        setNotice(null);
        if (!commandText.trim()) {
            setNotice({ type: 'warning', text: 'لطفاً ابتدا متن دستور پرداخت را بنویسید یا صدا ضبط کنید.' });
            return;
        }
        runParse(commandText);
    };

    const handleApplyClick = (mode: 'replace' | 'append') => {
        const result = parsed || runParse(commandText);
        if (!result || result.confidence === 0) {
            setNotice({ type: 'warning', text: 'فیلد معتبری برای پرکردن فرم استخراج نشد.' });
            return;
        }
        const applyRes = onApplyParsed(result, mode);
        // Clear preview after apply so repeated clicks never create duplicate rows accidentally
        setParsed(null);

        if (applyRes?.action === 'updated') {
            setNotice({
                type: 'success',
                text: `ردیف ${applyRes.lineNumber || targetLineNum} با موفقیت اصلاح شد (بدون ثبت تکراری).${result.wantsSubmit ? ' جهت امنیت مالی، پس از بررسی روی «ثبت نهایی» بزنید.' : ''}`
            });
        } else if (applyRes?.action === 'added') {
            setNotice({
                type: 'success',
                text: `ردیف پرداخت ${applyRes.lineNumber || paymentLinesCount + 1} به همین دستور پرداخت اضافه شد.${result.wantsSubmit ? ' جهت امنیت مالی، پس از بررسی روی «ثبت نهایی» بزنید.' : ''}`
            });
        } else if (applyRes?.action === 'draft') {
            setNotice({
                type: 'info',
                text: 'اطلاعات ناقص بود (مبلغ یا شبای ۲۴ رقمی)؛ مقادیر در ردیف پیش‌نویس پایین قرار گرفت تا تکمیل کنید.'
            });
        } else {
            setNotice({
                type: 'success',
                text: result.wantsSubmit
                    ? 'مقادیر در فرم قرار گرفت. جهت امنیت مالی، پس از بررسی روی «ثبت نهایی دستور پرداخت» بزنید.'
                    : 'مقادیر استخراج‌شده با موفقیت در فرم پرداخت قرار گرفت.'
            });
        }
    };

    return (
        <div ref={panelRef} className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/25 overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
                <button
                    type="button"
                    onClick={() => setIsOpen(prev => !prev)}
                    className="flex items-center gap-2.5 text-right flex-1 min-w-0"
                >
                    <div className="p-2 rounded-xl bg-emerald-600 text-white shrink-0">
                        <Mic size={16} />
                    </div>
                    <div className="min-w-0">
                        <div className="text-sm font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                            <span>ثبت سریع پرداخت با صدا یا متن (آفلاین)</span>
                        </div>
                        <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/70 truncate">
                            مثال: «از بانک ملت به شرکت پارس مبلغ ۵۰ میلیون تومان چک بابت خرید کالا»
                        </p>
                    </div>
                    <span className="text-emerald-700 dark:text-emerald-300 mr-auto shrink-0">
                        {isOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                    </span>
                </button>

                <button
                    type="button"
                    onClick={isRecording ? stopRecording : startRecording}
                    disabled={isTranscribing}
                    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all active:scale-95 ${
                        isRecording
                            ? 'bg-red-600 hover:bg-red-700 text-white animate-pulse'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    } disabled:opacity-60`}
                    title={isRecording ? 'پایان ضبط' : 'شروع ضبط ویس'}
                >
                    {isTranscribing ? (
                        <>
                            <Loader2 size={14} className="animate-spin" />
                            <span>تبدیل...</span>
                        </>
                    ) : isRecording ? (
                        <>
                            <Square size={12} fill="currentColor" />
                            <span className="font-mono">{recordSeconds}s</span>
                        </>
                    ) : (
                        <>
                            <Mic size={14} />
                            <span>ضبط ویس</span>
                        </>
                    )}
                </button>
            </div>

            {isOpen && (
                <div className="px-4 pb-4 pt-1 space-y-3 border-t border-emerald-200/70 dark:border-emerald-800/40">
                    <textarea
                        rows={2}
                        className="w-full rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        placeholder="متن دستور پرداخت را اینجا بنویسید یا دکمه «ضبط ویس» را بزنید..."
                        value={commandText}
                        onChange={(e) => {
                            setCommandText(e.target.value);
                            if (parsed) setParsed(null);
                        }}
                    />

                    {paymentLinesCount > 0 && (
                        <div className="text-[11px] rounded-xl px-3 py-1.5 bg-white/80 dark:bg-slate-900/60 border border-emerald-200/80 dark:border-emerald-800/50 text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2 flex-wrap">
                            <span>
                                ردیف فعال برای اصلاح: <b className="text-amber-700 dark:text-amber-300">ردیف {targetLineNum}</b>
                                {activeLineSummary ? ` (${activeLineSummary})` : ''}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                                پس از ضبط می‌توانید «اصلاح» یا «افزودن ردیف {paymentLinesCount + 1}» را بزنید.
                            </span>
                        </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleAnalyzeClick}
                            className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5"
                        >
                            <Sparkles size={14} />
                            تحلیل آفلاین متن
                        </button>

                        {parsed && parsed.confidence > 0 && (
                            paymentLinesCount > 0 ? (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => handleApplyClick('replace')}
                                        className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                                        title={`به‌روزرسانی ردیف ${targetLineNum} بدون ایجاد ردیف تکراری`}
                                    >
                                        <RefreshCw size={14} />
                                        اصلاح ردیف {targetLineNum} (بدون تکرار)
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleApplyClick('append')}
                                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                                        title={`ثبت به‌عنوان ردیف پرداخت شماره ${paymentLinesCount + 1} در همین دستور پرداخت`}
                                    >
                                        <PlusCircle size={14} />
                                        افزودن ردیف {paymentLinesCount + 1}
                                    </button>
                                </>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => handleApplyClick('append')}
                                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm"
                                >
                                    <CheckCircle2 size={14} />
                                    اعمال در فرم پرداخت
                                </button>
                            )
                        )}

                        <div className="flex flex-wrap gap-1.5 mr-auto">
                            {EXAMPLE_COMMANDS.map((ex, idx) => (
                                <button
                                    key={idx}
                                    type="button"
                                    onClick={() => {
                                        setCommandText(ex);
                                        runParse(ex);
                                        setNotice(null);
                                    }}
                                    className="text-[10px] px-2 py-1 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-white transition-colors"
                                >
                                    نمونه {idx + 1}
                                </button>
                            ))}
                        </div>
                    </div>

                    {notice && (
                        <div className={`text-xs rounded-xl px-3 py-2 flex items-start gap-2 border ${
                            notice.type === 'success'
                                ? 'bg-green-50 dark:bg-green-950/40 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200'
                                : notice.type === 'error'
                                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                        }`}>
                            <AlertCircle size={15} className="shrink-0 mt-0.5" />
                            <span>{notice.text}</span>
                        </div>
                    )}

                    {parsed && (
                        <div className="rounded-xl bg-white dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-800/50 p-3 space-y-2">
                            <div className="flex flex-wrap gap-2 text-xs">
                                {parsed.payingCompany && (
                                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                                        شرکت: <b>{parsed.payingCompany}</b>
                                    </span>
                                )}
                                {(parsed.sourceBank || parsed.sourceBankHint) && (
                                    <span className={`px-2.5 py-1 rounded-lg border ${
                                        parsed.sourceBank
                                            ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 border-blue-200 dark:border-blue-800'
                                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
                                    }`}>
                                        بانک مبدا: <b>{parsed.sourceBank || parsed.sourceBankHint}</b>
                                    </span>
                                )}
                                {parsed.payee && (
                                    <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800">
                                        ذینفع: <b>{parsed.payee}</b>
                                    </span>
                                )}
                                {parsed.amountRials && (
                                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 font-mono font-bold flex items-center gap-1">
                                        {parsed.tomanDetected && <ArrowLeftRight size={12} />}
                                        {formatCurrency(parsed.amountRials)}
                                    </span>
                                )}
                                {parsed.method && (
                                    <span className="px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-200 border border-purple-200 dark:border-purple-800">
                                        روش: <b>{parsed.method}</b>
                                    </span>
                                )}
                                {parsed.chequeNumber && (
                                    <span className="px-2.5 py-1 rounded-lg bg-yellow-50 dark:bg-yellow-950/40 text-yellow-900 dark:text-yellow-200 border border-yellow-200 dark:border-yellow-800 font-mono">
                                        شماره چک: <b>{parsed.chequeNumber}</b>
                                    </span>
                                )}
                                {parsed.sheba && (
                                    <span className="px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border border-purple-200 dark:border-purple-800 font-mono" dir="ltr">
                                        IR-{parsed.sheba}
                                    </span>
                                )}
                                {parsed.description && (
                                    <span className="px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 border border-gray-200 dark:border-slate-700">
                                        بابت: <b>{parsed.description}</b>
                                    </span>
                                )}
                            </div>
                            {parsed.warnings.length > 0 && (
                                <ul className="text-[11px] text-amber-700 dark:text-amber-300 space-y-0.5 list-disc list-inside pt-1 border-t border-gray-100 dark:border-slate-800">
                                    {parsed.warnings.map((w, i) => <li key={i}>{w}</li>)}
                                </ul>
                            )}
                        </div>
                    )}

                    <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50">
                        <button
                            type="button"
                            onClick={() => setShowTemplates((v) => !v)}
                            className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1 hover:underline"
                        >
                            {showTemplates ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            الگوهای ساده گفتاری برای دقت بالاتر TinyASR
                        </button>
                        {showTemplates && (
                            <div className="mt-2 space-y-2 text-[11px] text-slate-700 dark:text-slate-300">
                                {PERSIAN_VOICE_TEMPLATES.filter((t) => t.category === 'payment').map((tpl) => (
                                    <div key={tpl.id} className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-0.5">
                                        <div className="font-bold text-slate-800 dark:text-slate-100">{tpl.title}</div>
                                        <div className="text-slate-600 dark:text-slate-300">{tpl.pattern}</div>
                                        <button
                                            type="button"
                                            onClick={() => { setCommandText(tpl.example); runParse(tpl.example); }}
                                            className="text-[10px] text-emerald-700 dark:text-emerald-400 hover:underline text-right"
                                        >
                                            تست مثال: «{tpl.example}»
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};
