import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, Loader2, ChevronDown, ChevronUp, Sparkles, RefreshCw, PlusCircle, AlertCircle, CheckCircle2 } from 'lucide-react';
import { apiCall } from '../services/apiService';
import { parsePersianSecurityCommand, ParsedSecurityCommand, SecurityVoiceMode } from '../utils/persianSecurityVoiceParser';
import { requestAndAcquireMicrophoneStream, stopMediaStreamTracks } from '../utils/microphonePermission';
import { PERSIAN_VOICE_TEMPLATES } from '../utils/voiceTemplates';

interface SecurityVoicePanelProps {
    mode: SecurityVoiceMode;
    existingGoodsCount?: number;
    onApply: (parsed: ParsedSecurityCommand, applyMode: 'replace' | 'append_goods') => void;
}

const MODE_EXAMPLES: Record<SecurityVoiceMode, string[]> = {
    logs: [
        'پلاک ۱۲ ب ۳۴۵ ایران ۶۶ راننده علی رضایی ساعت ورود ۸ و نیم ۲۰۰ کیسه سیمان از مبدا تهران تحویل گیرنده انبار',
        'پلاک ۱۵ ع ۸۳۱ ایران ۵۷ ساعت خروج ۱۴ و ۲۰ دقیقه ۵۰ کارتن نخ و ۲۰ عدد پالت'
    ],
    delays: [
        'آقای علی علوی واحد تولید ساعت ورود ۸ و ۲۰ دقیقه بیست دقیقه تاخیر تکرار ۲ بار',
        'خانم سارا محمدی بخش اداری ۱۵ دقیقه تاخیر اقدام تذکر شفاهی'
    ],
    overtimes: [
        'آقای رضا کریمی واحد تولید از ساعت ۱۷ تا ۲۰ و نیم علت تکمیل سفارش فوری',
        'آقای علی رضایی بخش انبار ساعت شروع ۱۸ ساعت پایان ۲۱ بابت بارگیری شب'
    ],
    incidents: [
        'موضوع قطعی برق سالن ۲ شیفت شب شهود محمدی و کریمی شرح در ساعت ۲۲ برق سالن تولید قطع شد',
        'گزارش بازرسی محوطه شیفت عصر تمام درب‌های انبار قفل و سالم بودند'
    ]
};

const MODE_LABELS: Record<SecurityVoiceMode, string> = {
    logs: 'ورود و خروج، پلاک و کالا',
    delays: 'تاخیر پرسنل',
    overtimes: 'اضافه کار پرسنل',
    incidents: 'وقایع و گزارشات'
};

export const SecurityVoicePanel: React.FC<SecurityVoicePanelProps> = ({
    mode,
    existingGoodsCount = 0,
    onApply
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [commandText, setCommandText] = useState('');
    const [parsed, setParsed] = useState<ParsedSecurityCommand | null>(null);
    const [isRecording, setIsRecording] = useState(false);
    const [isTranscribing, setIsTranscribing] = useState(false);
    const [recordSeconds, setRecordSeconds] = useState(0);
    const [notice, setNotice] = useState<{ type: 'info' | 'warning' | 'error' | 'success'; text: string } | null>(null);

    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const timerRef = useRef<number | null>(null);
    const isRequestingMicRef = useRef(false);
    const [showTemplates, setShowTemplates] = useState(false);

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

    // Re-parse if user switches tab while text is present
    useEffect(() => {
        if (parsed && parsed.mode !== mode) {
            setParsed(commandText.trim() ? parsePersianSecurityCommand(commandText, mode) : null);
        }
    }, [mode]);

    const runParse = (text: string) => {
        const res = parsePersianSecurityCommand(text, mode);
        setParsed(res);
        return res;
    };

    const blobToBase64 = (blob: Blob): Promise<string> =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('خطا در خواندن فایل صوتی ضبط‌شده'));
            reader.readAsDataURL(blob);
        });

    const createSafeRecorder = (stream: MediaStream): { recorder: MediaRecorder; mimeType: string } => {
        const candidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/ogg;codecs=opus',
            'audio/mp4',
            'audio/aac'
        ];
        if (typeof MediaRecorder.isTypeSupported === 'function') {
            for (const c of candidates) {
                if (MediaRecorder.isTypeSupported(c)) {
                    try {
                        const recorder = new MediaRecorder(stream, { mimeType: c });
                        return { recorder, mimeType: recorder.mimeType || c };
                    } catch {
                        // try next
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
                        domain: 'security'
                    }, 0);

                    if (res?.success) {
                        const txt = String(res.transcript || '').trim();
                        if (txt) {
                            setCommandText(txt);
                            runParse(txt);
                            const engineLabel = res.model ? ` (${res.model})` : '';
                            setNotice({
                                type: 'success',
                                text: `گفتار با موتور آفلاین انتظامات تبدیل و تحلیل شد${engineLabel}. پیش از ثبت مقادیر را بررسی کنید.`
                            });
                        } else {
                            setNotice({ type: 'warning', text: 'گفتار واضحی تشخیص داده نشد. می‌توانید متن را اصلاح یا دستی وارد کنید.' });
                        }
                    } else {
                        setNotice({
                            type: 'warning',
                            text: res?.error || 'مدل آفلاین فارسی روی سرور هنوز دانلود نشده است. می‌توانید متن را دستی تایپ و تحلیل کنید.'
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
            timerRef.current = window.setInterval(() => setRecordSeconds(s => s + 1), 1000);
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

    const handleApply = (applyMode: 'replace' | 'append_goods') => {
        const result = parsed || runParse(commandText);
        if (!result || result.confidence === 0) {
            setNotice({ type: 'warning', text: 'فیلد معتبری برای پرکردن فرم استخراج نشد.' });
            return;
        }
        onApply(result, applyMode);
        setParsed(null);
        setNotice({
            type: 'success',
            text: applyMode === 'append_goods'
                ? 'کالای جدید به لیست کالاهای این ورود و خروج اضافه شد.'
                : 'فیلدهای تشخیص‌داده‌شده در فرم اعمال/اصلاح شد (بقیه فیلدهای قبلی دست‌نخورده باقی ماندند).'
        });
    };

    const examples = MODE_EXAMPLES[mode] || [];
    const hasGoods = Boolean(mode === 'logs' && parsed?.goodsItems && parsed.goodsItems.length > 0);

    return (
        <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/70 dark:bg-indigo-950/25 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
                <button
                    type="button"
                    onClick={() => setIsOpen(prev => !prev)}
                    className="flex items-center gap-2 text-right flex-1 min-w-0 cursor-pointer"
                >
                    <div className="p-1.5 sm:p-2 rounded-xl bg-indigo-600 text-white shrink-0">
                        <Mic size={15} />
                    </div>
                    <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-indigo-950 dark:text-indigo-200 truncate">
                            ثبت / اصلاح صوتی انتظامات (آفلاین)
                        </div>
                        <p className="text-[10px] sm:text-[11px] text-indigo-700/80 dark:text-indigo-300/75 truncate">
                            فرم فعال: {MODE_LABELS[mode]}
                        </p>
                    </div>
                    <span className="text-indigo-700 dark:text-indigo-300 mr-auto shrink-0">
                        {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </span>
                </button>

                <button
                    type="button"
                    onClick={isRecording ? stopRecording : startRecording}
                    disabled={isTranscribing}
                    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition-all active:scale-95 cursor-pointer ${
                        isRecording
                            ? 'bg-red-600 hover:bg-red-700 text-white animate-pulse'
                            : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                    } disabled:opacity-60`}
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
                            <span>ضبط</span>
                        </>
                    )}
                </button>
            </div>

            {isOpen && (
                <div className="px-3 pb-3 pt-1 sm:px-4 space-y-2.5 border-t border-indigo-200/70 dark:border-indigo-800/40">
                    <textarea
                        rows={2}
                        className="w-full rounded-xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 px-3 py-2 text-xs sm:text-sm resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        placeholder="متن را اینجا بنویسید یا دکمه «ضبط» را بزنید..."
                        value={commandText}
                        onChange={(e) => {
                            setCommandText(e.target.value);
                            if (parsed) setParsed(null);
                        }}
                    />

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                setNotice(null);
                                if (!commandText.trim()) {
                                    setNotice({ type: 'warning', text: 'لطفاً ابتدا متن یا صدا وارد کنید.' });
                                    return;
                                }
                                runParse(commandText);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                            <Sparkles size={13} />
                            تحلیل آفلاین
                        </button>

                        {parsed && parsed.confidence > 0 && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => handleApply('replace')}
                                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                                    title="فقط فیلدهای تشخیص‌داده‌شده به‌روزرسانی می‌شوند و بقیه فرم حفظ می‌شود"
                                >
                                    {existingGoodsCount > 0 || mode !== 'logs' ? <RefreshCw size={13} /> : <CheckCircle2 size={13} />}
                                    اعمال / اصلاح فرم
                                </button>
                                {hasGoods && existingGoodsCount > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => handleApply('append_goods')}
                                        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                                    >
                                        <PlusCircle size={13} />
                                        افزودن کالا به لیست
                                    </button>
                                )}
                            </>
                        )}

                        <div className="flex flex-wrap gap-1.5 mr-auto">
                            {examples.map((ex, i) => (
                                <button
                                    key={i}
                                    type="button"
                                    onClick={() => {
                                        setCommandText(ex);
                                        runParse(ex);
                                        setNotice(null);
                                    }}
                                    className="text-[10px] px-2 py-1 rounded-lg bg-white/80 dark:bg-slate-800/80 border border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-300 hover:bg-white cursor-pointer"
                                >
                                    نمونه {i + 1}
                                </button>
                            ))}
                        </div>
                    </div>

                    {notice && (
                        <div className={`text-[11px] sm:text-xs rounded-xl px-3 py-2 flex items-start gap-2 border ${
                            notice.type === 'success'
                                ? 'bg-green-50 dark:bg-green-950/40 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200'
                                : notice.type === 'error'
                                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                        }`}>
                            <AlertCircle size={14} className="shrink-0 mt-0.5" />
                            <span>{notice.text}</span>
                        </div>
                    )}

                    {parsed && (
                        <div className="rounded-xl bg-white dark:bg-slate-900/80 border border-indigo-200 dark:border-indigo-800/50 p-2.5 space-y-2">
                            <div className="flex flex-wrap gap-1.5 text-[11px]">
                                {parsed.plateNumber && (
                                    <span className="px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800 font-bold">
                                        پلاک: {parsed.plateNumber}
                                    </span>
                                )}
                                {parsed.driverName && (
                                    <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                                        راننده: <b>{parsed.driverName}</b>
                                    </span>
                                )}
                                {parsed.driverPhone && (
                                    <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-mono" dir="ltr">
                                        {parsed.driverPhone}
                                    </span>
                                )}
                                {parsed.origin && (
                                    <span className="px-2 py-1 rounded-lg bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-200 border border-cyan-200 dark:border-cyan-800">
                                        مبدا: <b>{parsed.origin}</b>
                                    </span>
                                )}
                                {parsed.destination && (
                                    <span className="px-2 py-1 rounded-lg bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-200 border border-cyan-200 dark:border-cyan-800">
                                        مقصد: <b>{parsed.destination}</b>
                                    </span>
                                )}
                                {parsed.entryTime && (
                                    <span className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 font-mono">
                                        ورود: <b>{parsed.entryTime}</b>
                                    </span>
                                )}
                                {parsed.exitTime && (
                                    <span className="px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 font-mono">
                                        خروج: <b>{parsed.exitTime}</b>
                                    </span>
                                )}
                                {parsed.permitProvider && (
                                    <span className="px-2 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-200 border border-purple-200 dark:border-purple-800">
                                        مجوز: <b>{parsed.permitProvider}</b>
                                    </span>
                                )}
                                {parsed.receiver && (
                                    <span className="px-2 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-200 border border-purple-200 dark:border-purple-800">
                                        تحویل‌گیرنده: <b>{parsed.receiver}</b>
                                    </span>
                                )}
                                {parsed.goodsItems?.map((item, idx) => (
                                    <span key={idx} className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800">
                                        کالا: <b>{item.name}</b> ({item.quantity} {item.unit})
                                    </span>
                                ))}
                                {parsed.hasDriverPayment && (
                                    <span className="px-2 py-1 rounded-lg bg-purple-100 dark:bg-purple-900/50 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-700 font-bold">
                                        دارای پرداخت راننده
                                    </span>
                                )}
                                {parsed.personnelName && (
                                    <span className="px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800">
                                        پرسنل: <b>{parsed.personnelName}</b>
                                    </span>
                                )}
                                {parsed.unit && (
                                    <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                                        واحد: <b>{parsed.unit}</b>
                                    </span>
                                )}
                                {parsed.arrivalTime && (
                                    <span className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 font-mono">
                                        ورود: <b>{parsed.arrivalTime}</b>
                                    </span>
                                )}
                                {parsed.delayAmount && (
                                    <span className="px-2 py-1 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800">
                                        تاخیر: <b>{parsed.delayAmount} دقیقه</b>
                                    </span>
                                )}
                                {parsed.repeatCount && (
                                    <span className="px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                                        تکرار: <b>{parsed.repeatCount}</b>
                                    </span>
                                )}
                                {parsed.startTime && (
                                    <span className="px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 font-mono">
                                        شروع: <b>{parsed.startTime}</b>
                                    </span>
                                )}
                                {parsed.endTime && (
                                    <span className="px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800 font-mono">
                                        پایان: <b>{parsed.endTime}</b>
                                    </span>
                                )}
                                {parsed.reason && (
                                    <span className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 border border-gray-200 dark:border-slate-700">
                                        علت: <b>{parsed.reason}</b>
                                    </span>
                                )}
                                {parsed.subject && (
                                    <span className="px-2 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800">
                                        موضوع: <b>{parsed.subject}</b>
                                    </span>
                                )}
                                {parsed.reportNumber && (
                                    <span className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-mono">
                                        شماره: <b>{parsed.reportNumber}</b>
                                    </span>
                                )}
                                {parsed.shift && (
                                    <span className="px-2 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-200 border border-purple-200 dark:border-purple-800">
                                        شیفت: <b>{parsed.shift}</b>
                                    </span>
                                )}
                                {parsed.witnesses && (
                                    <span className="px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800">
                                        شهود: <b>{parsed.witnesses}</b>
                                    </span>
                                )}
                                {parsed.instruction && (
                                    <span className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 border border-gray-200 dark:border-slate-700">
                                        اقدام: <b>{parsed.instruction}</b>
                                    </span>
                                )}
                                {parsed.managementInstruction && (
                                    <span className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 border border-gray-200 dark:border-slate-700">
                                        دستور مدیریت: <b>{parsed.managementInstruction}</b>
                                    </span>
                                )}
                                {(parsed.workDescription || parsed.description) && (
                                    <span className="px-2 py-1 rounded-lg bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 border border-gray-200 dark:border-slate-700">
                                        شرح: <b>{parsed.workDescription || parsed.description}</b>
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

                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700">
                        <button
                            type="button"
                            onClick={() => setShowTemplates((v) => !v)}
                            className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 flex items-center gap-1 hover:underline"
                        >
                            {showTemplates ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            الگوهای ساده گفتاری برای دقت بالاتر TinyASR
                        </button>
                        {showTemplates && (
                            <div className="mt-2 space-y-2 text-[11px] text-slate-700 dark:text-slate-300">
                                {PERSIAN_VOICE_TEMPLATES.filter((t) => t.category === `security_${mode}`).map((tpl) => (
                                    <div key={tpl.id} className="p-2 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 space-y-0.5">
                                        <div className="font-bold text-slate-800 dark:text-slate-100">{tpl.title}</div>
                                        <div className="text-slate-600 dark:text-slate-300">{tpl.pattern}</div>
                                        <button
                                            type="button"
                                            onClick={() => { setCommandText(tpl.example); runParse(tpl.example); }}
                                            className="text-[10px] text-blue-700 dark:text-blue-400 hover:underline text-right"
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
