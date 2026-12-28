import React, { useState, useEffect } from 'react';
import { Mic, Download, RefreshCw, CheckCircle2, AlertTriangle, Loader2, FolderOpen, Terminal } from 'lucide-react';
import { apiCall } from '../services/apiService';

type ModelTierChoice = 'tinyasr' | 'small' | 'large' | 'whisper-small' | 'pro' | 'all';

interface SttStatus {
    ready: boolean;
    offlineOnly: boolean;
    downloading: boolean;
    installPath: string;
    recommendedTinyAsrModel?: string;
    recommendedTinyAsrSizeMB?: number;
    recommendedModel: string;
    recommendedModelSizeMB: number;
    recommendedLargeModel?: string;
    recommendedLargeModelSizeMB?: number;
    recommendedProModel?: string;
    recommendedProModelSizeMB?: number;
    recommendedWhisperSmallModel?: string;
    recommendedWhisperSmallSizeMB?: number;
    hasTinyAsr?: boolean;
    hasLargeModel?: boolean;
    hasPersianWhisper?: boolean;
    hasWhisperModel?: boolean;
    modelTier?: 'tinyasr' | 'whisper-persian' | 'whisper' | 'large' | 'small' | null;
    availableFallbacks?: number;
    ffmpegAvailable: boolean;
    pythonAvailable: boolean;
    engines: {
        tinyasr?: boolean;
        vosk: boolean;
        fasterWhisper: boolean;
        whisper: boolean;
        whisperCli: boolean;
    };
    models: Array<{ name: string; engine: string; sizeMB: number }>;
    activeEngine: string | null;
    activeModel: string | null;
    hint?: string;
}

export const OfflineSttSettingsCard: React.FC = () => {
    const [status, setStatus] = useState<SttStatus | null>(null);
    const [loading, setLoading] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [downloadingTier, setDownloadingTier] = useState<ModelTierChoice | null>(null);
    const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    const fetchStatus = async (refresh = false) => {
        setLoading(true);
        try {
            const res: any = await apiCall(`/api/stt/status${refresh ? '?refresh=1' : ''}`, 'GET', undefined, 0);
            if (res?.success) {
                setStatus(res);
            }
        } catch (err: any) {
            setMessage({ type: 'error', text: err?.message || 'خطا در بررسی وضعیت سرویس آفلاین صدا.' });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchStatus(false);
    }, []);

    const handleDownloadModel = async (modelTier: ModelTierChoice = 'tinyasr') => {
        setDownloading(true);
        setDownloadingTier(modelTier);
        const startMessages: Record<ModelTierChoice, string> = {
            tinyasr: 'در حال دانلود و نصب مدل فارسی Telegram TinyASR (~۳۹ مگابایت، بدون نیاز به پایتون) و بررسی ffmpeg...',
            small: 'در حال بررسی و نصب خودکار مدل سبک فارسی، موتور Vosk و ابزار ffmpeg...',
            large: 'در حال دانلود و نصب مدل دقت‌بالای Vosk فارسی (حدود ۱ گیگابایت)...',
            'whisper-small': 'در حال نصب faster-whisper و مدل multilingual Whisper Small (حدود ۴۸۰ مگابایت)...',
            pro: 'در حال نصب موتور faster-whisper و مدل تخصصی فارسی Whisper Large-v3-Turbo (~۸۵۰ مگابایت). بسته به سرعت اینترنت ممکن است چند دقیقه طول بکشد...',
            all: 'در حال نصب بسته کامل چندمدله (Telegram TinyASR + Persian Whisper Turbo + Vosk 1GB + ffmpeg)...'
        };
        setMessage({ type: 'info', text: startMessages[modelTier] });
        try {
            const res: any = await apiCall('/api/stt/download-model', 'POST', { modelTier }, 0);
            if (res?.success) {
                if (res.status) setStatus(res.status);
                else await fetchStatus(true);

                const errors: string[] = [];
                if (res.engineError && !res.engineInstalled) errors.push(`Engine: ${res.engineError}`);
                if (res.ffmpegError && !res.ffmpegInstalled) errors.push(`ffmpeg: ${res.ffmpegError}`);

                if (errors.length > 0) {
                    setMessage({
                        type: 'error',
                        text: `نصب کامل نشد: ${errors.join(' | ')}`
                    });
                } else if (modelTier === 'tinyasr') {
                    setMessage({
                        type: 'success',
                        text: res.alreadyExists && res.ffmpegAlreadyExists
                            ? 'مدل فارسی Telegram TinyASR (~۳۹ مگابایت) و ابزار ffmpeg از قبل نصب و به‌عنوان موتور اصلی فعال هستند.'
                            : 'مدل فارسی Telegram TinyASR (~۳۹ مگابایت) با موفقیت نصب و به‌عنوان موتور اصلی چت، دستور پرداخت و انتظامات فعال شد.'
                    });
                } else if (modelTier === 'pro' || modelTier === 'all') {
                    setMessage({
                        type: 'success',
                        text: modelTier === 'all'
                            ? 'بسته کامل چندمدله (Telegram TinyASR + Persian Whisper Turbo + Vosk 1GB) نصب و فعال شد.'
                            : 'موتور faster-whisper و مدل تخصصی فارسی Whisper Large-v3-Turbo با موفقیت نصب شد.'
                    });
                } else if (modelTier === 'whisper-small') {
                    setMessage({
                        type: 'success',
                        text: 'موتور faster-whisper و مدل Whisper Small با موفقیت نصب و فعال شد.'
                    });
                } else if (modelTier === 'large') {
                    setMessage({
                        type: 'success',
                        text: res.alreadyExists
                            ? 'مدل دقت‌بالای فارسی (۱ گیگابایتی) از قبل روی سرور نصب است.'
                            : 'مدل دقت‌بالای فارسی (vosk-model-fa-0.5) با موفقیت دانلود و نصب شد.'
                    });
                } else if (res.alreadyExists && res.engineAlreadyExists && res.ffmpegAlreadyExists) {
                    setMessage({
                        type: 'success',
                        text: 'مدل آفلاین فارسی، موتور Vosk و ابزار ffmpeg هر سه از قبل روی سرور نصب و آماده هستند.'
                    });
                } else {
                    setMessage({
                        type: 'success',
                        text: 'مدل آفلاین فارسی، موتور پایتون Vosk و ابزار ffmpeg با موفقیت روی سرور نصب و فعال شدند.'
                    });
                }
            } else {
                setMessage({ type: 'error', text: res?.error || 'نصب مدل و موتور ناموفق بود.' });
            }
        } catch (err: any) {
            setMessage({ type: 'error', text: err?.message || 'خطا در نصب مدل و موتور آفلاین روی سرور.' });
        } finally {
            setDownloading(false);
            setDownloadingTier(null);
        }
    };

    const tierLabel = status?.modelTier === 'tinyasr'
        ? 'Telegram TinyASR (~۳۹ مگابایت — دقیق و سریع)'
        : status?.modelTier === 'whisper-persian'
        ? 'Persian Whisper Turbo (دقت بالا)'
        : status?.modelTier === 'whisper'
        ? 'Whisper (دقت بالا)'
        : status?.modelTier === 'large'
        ? 'Vosk دقت بالا (۱ گیگابایت)'
        : status?.modelTier === 'small'
        ? 'Vosk سبک (۴۷ مگابایت)'
        : '—';

    return (
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-sm">
            <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                        <Mic size={20} />
                    </div>
                    <div>
                        <h3 className="font-bold text-gray-900 dark:text-white text-sm md:text-base">
                            مدل آفلاین تبدیل گفتار به متن فارسی (چت، پرداخت‌ها و انتظامات)
                        </h3>
                        <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                            پردازش کاملاً آفلاین روی سرور با موتور رسمی Telegram TinyASR (~۳۹ مگابایت، بدون نیاز به پایتون) و پشتیبانی از مدل‌های پشتیبان.
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        type="button"
                        onClick={() => fetchStatus(true)}
                        disabled={loading}
                        className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-slate-700 text-xs font-bold text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
                    >
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                        بررسی مجدد
                    </button>
                    <button
                        type="button"
                        onClick={() => handleDownloadModel('tinyasr')}
                        disabled={downloading || Boolean(status?.hasTinyAsr && status?.ffmpegAvailable)}
                        title="مدل رسمی و کم‌حجم فارسی تلگرام (~۳۹ مگابایت) با دقت بسیار بالا (WER 5.5%) و اجرای مستقیم بدون پایتون"
                        className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60 shadow-sm"
                    >
                        {downloading && downloadingTier === 'tinyasr' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                        {status?.hasTinyAsr && status?.ffmpegAvailable
                            ? 'TinyASR تلگرام فعال است'
                            : downloading && downloadingTier === 'tinyasr'
                            ? 'در حال نصب TinyASR...'
                            : 'نصب TinyASR تلگرام (~۳۹MB — پیشنهادی)'}
                    </button>
                    <button
                        type="button"
                        onClick={() => handleDownloadModel('pro')}
                        disabled={downloading || Boolean(status?.hasPersianWhisper && status?.engines?.fasterWhisper)}
                        title="مدل جایگزین Persian Whisper Large-v3-Turbo (~۸۵۰ مگابایت، نیازمند پایتون)"
                        className="px-3 py-1.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                    >
                        {downloading && downloadingTier === 'pro' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                        {status?.hasPersianWhisper && status?.engines?.fasterWhisper
                            ? 'Persian Whisper نصب است'
                            : 'پشتیبان Whisper فارسی'}
                    </button>
                    <button
                        type="button"
                        onClick={() => handleDownloadModel('small')}
                        disabled={downloading}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                    >
                        {downloading && downloadingTier === 'small' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                        {downloading && downloadingTier === 'small' ? 'در حال نصب...' : 'پشتیبان Vosk سبک'}
                    </button>
                    <button
                        type="button"
                        onClick={() => handleDownloadModel('all')}
                        disabled={downloading || Boolean(status?.hasTinyAsr && status?.hasPersianWhisper && status?.hasLargeModel && status?.engines?.fasterWhisper && status?.engines?.vosk)}
                        title="نصب همزمان Telegram TinyASR + Persian Whisper Turbo + Vosk 1GB"
                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-60"
                    >
                        {downloading && downloadingTier === 'all' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                        بسته کامل چندمدله
                    </button>
                </div>
            </div>

            {status && (
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs">
                    <div className={`rounded-xl p-2.5 border ${status.ready ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200' : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'}`}>
                        <div className="text-[10px] opacity-80">وضعیت کلی</div>
                        <div className="font-bold mt-0.5 flex items-center gap-1">
                            {status.ready ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
                            {status.ready ? 'آماده و فعال' : 'نیازمند مدل/پکیج'}
                        </div>
                    </div>
                    <div className="rounded-xl p-2.5 border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/60">
                        <div className="text-[10px] text-gray-500 dark:text-slate-400">ابزار ffmpeg</div>
                        <div className={`font-bold mt-0.5 ${status.ffmpegAvailable ? 'text-green-700 dark:text-green-300' : 'text-red-600 dark:text-red-400'}`}>
                            {status.ffmpegAvailable ? 'نصب است' : 'یافت نشد'}
                        </div>
                    </div>
                    <div className="rounded-xl p-2.5 border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/60">
                        <div className="text-[10px] text-gray-500 dark:text-slate-400">موتور فعال</div>
                        <div className={`font-bold mt-0.5 ${status.engines.tinyasr || status.engines.fasterWhisper || status.engines.vosk || status.engines.whisper || status.engines.whisperCli ? 'text-green-700 dark:text-green-300' : 'text-amber-700 dark:text-amber-300'}`}>
                            {status.activeEngine || 'نصب نشده'}
                        </div>
                    </div>
                    <div className="rounded-xl p-2.5 border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/60">
                        <div className="text-[10px] text-gray-500 dark:text-slate-400">سطح دقت مدل فعال</div>
                        <div className={`font-bold mt-0.5 ${status.modelTier === 'tinyasr' ? 'text-sky-700 dark:text-sky-300' : status.modelTier === 'whisper-persian' ? 'text-purple-700 dark:text-purple-300' : status.modelTier === 'large' || status.modelTier === 'whisper' ? 'text-indigo-700 dark:text-indigo-300' : 'text-gray-800 dark:text-slate-100'}`}>
                            {tierLabel}
                        </div>
                    </div>
                    <div className="rounded-xl p-2.5 border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/60">
                        <div className="text-[10px] text-gray-500 dark:text-slate-400">مدل‌ها / پشتیبان</div>
                        <div className="font-bold mt-0.5 text-gray-800 dark:text-slate-100">
                            {status.models.length > 0 ? `${status.models.length} مدل (${status.availableFallbacks || 0} جایگزین)` : 'ندارد'}
                        </div>
                    </div>
                </div>
            )}

            {status?.models && status.models.length > 0 && (
                <div className="flex flex-wrap gap-2 text-xs">
                    {status.models.map(m => (
                        <span key={m.name} className={`px-2.5 py-1 rounded-lg border font-mono ${m.name === status.activeModel ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-300 dark:border-sky-700 text-sky-900 dark:text-sky-200 font-bold' : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'}`} dir="ltr">
                            {m.name} ({m.engine} • {m.sizeMB} MB){m.name === status.activeModel ? ' ★' : ''}
                        </span>
                    ))}
                </div>
            )}

            {status?.hint && !status.ready && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                    {status.hint}
                </div>
            )}

            {message && (
                <div className={`rounded-xl px-3 py-2 text-xs border ${
                    message.type === 'success'
                        ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200'
                        : message.type === 'error'
                        ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                        : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200'
                }`}>
                    {message.text}
                </div>
            )}

            <div className="rounded-xl bg-gray-50 dark:bg-slate-800/50 border border-gray-200 dark:border-slate-700 p-3 text-[11px] text-gray-600 dark:text-slate-300 space-y-1.5">
                <div className="font-bold flex items-center gap-1.5 text-gray-800 dark:text-slate-100">
                    <FolderOpen size={13} />
                    نصب دستی روی سرور (در صورت نیاز):
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <Terminal size={12} className="shrink-0 text-sky-500" />
                    <span>node scripts/download-stt-model.mjs --tinyasr</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <Terminal size={12} className="shrink-0 text-purple-500" />
                    <span>node scripts/download-stt-model.mjs --pro</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <Terminal size={12} className="shrink-0 text-gray-400" />
                    <span>node scripts/download-stt-model.mjs --all</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px]" dir="ltr">
                    <Terminal size={12} className="shrink-0 text-gray-400" />
                    <span>node scripts/download-stt-model.mjs --vosk --with-pip</span>
                </div>
                <div>
                    مسیر مدل و فایل‌های محلی: <code className="font-mono bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded border border-gray-200 dark:border-slate-700" dir="ltr">models/stt/tinyasr/</code>
                </div>
            </div>
        </div>
    );
};
