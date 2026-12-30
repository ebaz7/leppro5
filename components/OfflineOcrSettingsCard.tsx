import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
    ScanLine, Upload, Download, Save, RefreshCw, Plus, Trash2,
    Loader2, CheckCircle2, AlertTriangle, ChevronDown, ChevronUp, Inbox
} from 'lucide-react';
import { apiCall, getEffectiveApiUrl, getAuthToken, getActorHeaders } from '../services/apiService';
import { DepositReceiptQueuePanel } from './DepositReceiptQueuePanel';

interface AccountAliasItem {
    alias: string;
    targetName: string;
    targetType: 'bank' | 'person' | 'ledger';
    accountCode: string;
}

interface OcrEngineInfo {
    id: string;
    label: string;
    role: string;
    source: string;
    selectableSingle: boolean;
    recommendedDefault: boolean;
    installed: boolean;
    customModelsReady?: boolean;
}

interface OcrSettings {
    chequeMode: 'draft_review' | 'auto_finalize';
    chequeAutoThreshold: number;
    chequeQrFallbackEnabled: boolean;
    depositMode: 'draft_review' | 'auto_finalize';
    depositAutoThreshold: number;
    captureFeedbackOnApprove: boolean;
    engineMode?: 'single' | 'ensemble';
    selectedSingleEngine?: string;
    enabledEngines?: string[];
    maxThreads?: number;
    baleGroupEnabled: boolean;
    baleGroupQuery: string;
    baleGroupUid: string;
    balePollIntervalSec: number;
    localVlmEnabled?: boolean;
    localVlmUrl?: string;
    localVlmModel?: string;
    accountAliases: AccountAliasItem[];
}

interface OcrStatus {
    offlineOnly: boolean;
    lowRamMode?: boolean;
    maxThreads?: number;
    activeEngines?: string[];
    availableEngines?: OcrEngineInfo[];
    helpers?: {
        onnxruntime?: boolean;
        opencv?: boolean;
        ketabOcr?: boolean;
        binaDirPresent?: boolean;
        binaPrinted?: boolean;
        binaNumeric?: boolean;
        binaBody?: boolean;
        binaDegraded?: boolean;
        binaReady?: boolean;
        layoutAnchorsPresent?: boolean;
        layoutModelPresent?: boolean;
        layoutDetectorReady?: boolean;
    };
    bundle: {
        installed: boolean;
        installPath: string;
        version: string | null;
        trainedAt?: string | null;
        sampleCount?: number;
        totalSizeMB: number;
        models: Array<{ name: string; sizeMB: number }>;
        hasHandwrittenModel?: boolean;
        hasDigitsModel?: boolean;
        hasDetectorModel?: boolean;
        hasTrocrModel?: boolean;
        styleProfile?: {
            analyzedImages?: number;
            avgStrokeThicknessPx?: number;
            medianSlantAngleDeg?: number;
            dominantInkColorHex?: string;
        } | null;
    };
    pendingBundle?: {
        path: string;
        sizeMB: number;
        mtimeIso: string;
        sha256: string;
        isNewer: boolean;
    } | null;
    bundleDropPath?: string;
    feedbackCount: number;
    readyForRetrain: boolean;
    queueStats: {
        total: number;
        pending: number;
        posted: number;
        duplicate: number;
    };
    lastBaleSyncAt: string | null;
    settings: OcrSettings;
}

export const OfflineOcrSettingsCard: React.FC = () => {
    const zipInputRef = useRef<HTMLInputElement | null>(null);
    const [status, setStatus] = useState<OcrStatus | null>(null);
    const [draft, setDraft] = useState<OcrSettings | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [uploadingZip, setUploadingZip] = useState(false);
    const [autoInstalling, setAutoInstalling] = useState(false);
    const [installingHelpers, setInstallingHelpers] = useState(false);
    const [exportingZip, setExportingZip] = useState(false);
    const [showQueue, setShowQueue] = useState(false);
    const [probingVlm, setProbingVlm] = useState(false);
    const [vlmProbeInfo, setVlmProbeInfo] = useState<{
        ok: boolean;
        message: string;
        models?: string[];
    } | null>(null);
    const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    const [newAlias, setNewAlias] = useState<AccountAliasItem>({
        alias: '',
        targetName: '',
        targetType: 'bank',
        accountCode: ''
    });

    const fetchStatus = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await apiCall('/api/ocr/status', 'GET', undefined, 0);
            if (res?.success) {
                setStatus(res);
                setDraft(res.settings);
            }
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در دریافت وضعیت OCR آفلاین.' });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchStatus();
    }, [fetchStatus]);

    const handleSave = async () => {
        if (!draft) return;
        setSaving(true);
        setNotice(null);
        try {
            const res: any = await apiCall('/api/ocr/settings', 'POST', draft, 0);
            if (!res?.success) throw new Error(res?.error || 'ذخیره تنظیمات انجام نشد.');
            setStatus(res.status);
            setDraft(res.settings);
            setNotice({ type: 'success', text: 'تنظیمات OCR آفلاین، حالت تایید/ثبت نهایی و نگاشت حساب‌ها ذخیره شد.' });
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در ذخیره تنظیمات OCR آفلاین.' });
        } finally {
            setSaving(false);
        }
    };

    const handleAddAlias = () => {
        if (!draft) return;
        const cleanAlias = newAlias.alias.trim();
        if (!cleanAlias) return;
        setDraft({
            ...draft,
            accountAliases: [
                ...draft.accountAliases,
                {
                    alias: cleanAlias,
                    targetName: newAlias.targetName.trim() || cleanAlias,
                    targetType: newAlias.targetType,
                    accountCode: newAlias.accountCode.trim()
                }
            ]
        });
        setNewAlias({ alias: '', targetName: '', targetType: 'bank', accountCode: '' });
    };

    const handleUploadBundleZip = async (file: File | undefined | null) => {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.zip')) {
            setNotice({ type: 'error', text: 'لطفاً فقط فایل ZIP خروجی Google Colab (delkam-tinyocr-fa.zip) را انتخاب کنید.' });
            return;
        }
        if (file.size > 600 * 1024 * 1024) {
            setNotice({ type: 'error', text: 'حجم فایل بسته مدل بیش از سقف مجاز (۶۰۰ مگابایت) است. برای بسته‌های بزرگ فایل را مستقیم در models/ocr/ قرار دهید.' });
            return;
        }
        setUploadingZip(true);
        setNotice({ type: 'info', text: 'در حال بررسی امنیتی و نصب بسته مدل آفلاین TinyOCR...' });
        try {
            const base64 = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(new Error('خطا در خواندن فایل ZIP.'));
                reader.readAsDataURL(file);
            });
            const res: any = await apiCall('/api/ocr/install-bundle', 'POST', { zipBase64: base64 }, 0);
            if (!res?.success) throw new Error(res?.error || 'نصب بسته مدل انجام نشد.');
            setStatus(res.status);
            setNotice({
                type: 'success',
                text: `بسته مدل TinyOCR نسخه ${res.bundle?.version || ''} با حجم ${res.bundle?.totalSizeMB || 0} مگابایت با موفقیت نصب شد.`
            });
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در نصب بسته مدل TinyOCR.' });
        } finally {
            setUploadingZip(false);
            if (zipInputRef.current) zipInputRef.current.value = '';
        }
    };

    const handleAutoInstallFromServer = async () => {
        setAutoInstalling(true);
        setNotice({ type: 'info', text: 'در حال بررسی و نصب خودکار بسته delkam-tinyocr-fa.zip از روی سرور...' });
        try {
            const res: any = await apiCall('/api/ocr/auto-install', 'POST', { force: false }, 0);
            if (!res?.success) {
                setNotice({ type: 'error', text: res?.error || 'فایل بسته مدل روی سرور یافت نشد.' });
                if (res?.status) setStatus(res.status);
                return;
            }
            setStatus(res.status);
            if (res.alreadyInstalled) {
                setNotice({
                    type: 'info',
                    text: `آخرین نسخه (v${res.bundle?.version || ''}) از مسیر ${res.zipPath} از قبل نصب و فعال است.`
                });
            } else {
                const styleCount = res.bundle?.styleProfile?.analyzedImages || 0;
                setNotice({
                    type: 'success',
                    text: `بسته مدل TinyOCR نسخه ${res.bundle?.version || ''} از ${res.zipPath} نصب و فعال شد${styleCount > 0 ? ` (الگوی دستخط از ${styleCount} عکس)` : ''}.`
                });
            }
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در نصب خودکار بسته مدل روی سرور.' });
        } finally {
            setAutoInstalling(false);
        }
    };

    const [helperInstallLog, setHelperInstallLog] = useState<string>('');

    const handleInstallHelpers = async () => {
        setInstallingHelpers(true);
        setHelperInstallLog('');
        setNotice({ type: 'info', text: 'در حال نصب و کش‌کردن آفلاین موتورهای فارسی Bina-0.4-Rizeh (INT4 ONNX) و ketab-ocr (با پشتیبانی خودکار آینه hf-mirror)... ممکن است ۱ تا ۳ دقیقه طول بکشد.' });
        try {
            const res: any = await apiCall('/api/ocr/install-helpers', 'POST', { force: false }, 0);
            if (!res?.success) {
                throw new Error(res?.error || 'نصب موتورهای کمکی فارسی انجام نشد.');
            }
            if (res.status) setStatus(res.status);
            if (res.log) setHelperInstallLog(String(res.log));
            const ready = [
                res.helpers?.binaReady ? 'Bina-0.4-Rizeh فارسی' : null,
                res.helpers?.ketabOcr ? 'KetabOCR فارسی' : null
            ].filter(Boolean);
            setNotice({
                type: ready.length > 0 ? 'success' : 'info',
                text: ready.length > 0
                    ? `موتورهای فارسی آفلاین آماده شدند: ${ready.join(' + ')}.`
                    : (res.reason || 'دستور نصب اجرا شد اما پکیج‌ها هنوز آماده نیستند (اتصال اینترنت یا نصب Python 3.10+ روی سرور را بررسی کنید).')
            });
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در نصب موتورهای کمکی فارسی.' });
        } finally {
            setInstallingHelpers(false);
        }
    };

    const toggleEnsembleEngine = (engineId: string) => {
        if (!draft) return;
        const current = Array.isArray(draft.enabledEngines) && draft.enabledEngines.length > 0
            ? draft.enabledEngines
            : ['bina-printed', 'bina-numeric', 'bina-body', 'ketab-ocr', 'crnn', 'craft', 'digits-hoda'];
        const exists = current.includes(engineId);
        if (exists && current.length <= 1) {
            setNotice({ type: 'info', text: 'در حالت ترکیبی حداقل یک موتور باید فعال بماند.' });
            return;
        }
        const next = exists ? current.filter(id => id !== engineId) : [...current, engineId];
        setDraft({ ...draft, enabledEngines: next });
    };

    const handleDownloadFeedbackZip = async () => {
        setExportingZip(true);
        setNotice(null);
        try {
            const url = getEffectiveApiUrl('/api/ocr/export-feedback');
            const token = getAuthToken();
            const headers: Record<string, string> = { ...getActorHeaders() };
            if (token) headers['Authorization'] = `Bearer ${token}`;
            const res = await fetch(url, { method: 'GET', headers });
            if (!res.ok) {
                throw new Error('دانلود بسته بازخورد آموزشی ناموفق بود (دسترسی مدیر لازم است).');
            }
            const blob = await res.blob();
            const objUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = objUrl;
            a.download = 'delkam-ocr-feedback.zip';
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(objUrl);
            setNotice({ type: 'success', text: 'بسته آموزش مجدد برای Google Colab دانلود شد.' });
        } catch (err: any) {
            setNotice({ type: 'error', text: err?.message || 'خطا در دانلود بسته آموزشی.' });
        } finally {
            setExportingZip(false);
        }
    };

    const handleProbeLocalVlm = async () => {
        if (!draft) return;
        setProbingVlm(true);
        setVlmProbeInfo(null);
        try {
            const res: any = await apiCall('/api/ocr/probe-vlm', 'POST', {
                url: draft.localVlmUrl || 'http://127.0.0.1:11434',
                model: draft.localVlmModel || 'qwen2.5vl:7b'
            }, 0);
            const names: string[] = Array.isArray(res?.models) ? res.models.map((m: any) => m.name).filter(Boolean) : [];
            if (res?.ok && res?.hasTargetModel) {
                setVlmProbeInfo({
                    ok: true,
                    message: `اتصال برقرار است و مدل «${draft.localVlmModel || 'qwen2.5vl:7b'}» آماده استفاده آفلاین است.`,
                    models: names
                });
            } else if (res?.ok) {
                setVlmProbeInfo({
                    ok: false,
                    message: `Ollama روشن است ولی مدل «${draft.localVlmModel || 'qwen2.5vl:7b'}» هنوز نصب نشده. دستور نصب را روی سرور اجرا کنید.`,
                    models: names
                });
            } else {
                setVlmProbeInfo({
                    ok: false,
                    message: res?.error || 'سرویس آفلاین Ollama در دسترس نیست.'
                });
            }
        } catch (err: any) {
            setVlmProbeInfo({ ok: false, message: err?.message || 'خطا در بررسی اتصال Ollama.' });
        } finally {
            setProbingVlm(false);
        }
    };

    const activeEngineLabel = (() => {
        if (!status?.bundle?.installed) return '';
        const parts: string[] = [];
        if (status.bundle.hasDigitsModel) parts.push('ارقام چک');
        if (status.bundle.hasDetectorModel) parts.push('CRAFT تشخیص خط');
        if (status.bundle.hasHandwrittenModel) parts.push('CRNN-v2 متن فارسی');
        if (status.bundle.hasTrocrModel) parts.push('TrOCR-v2 دستخط قوی');
        return parts.length > 0 ? parts.join(' + ') : 'فقط ارقام';
    })();

    return (
        <div
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-5"
            dir="rtl"
        >
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
                <div className="flex items-start gap-2.5">
                    <ScanLine className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                    <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            هوش مصنوعی آفلاین اسکن چک، رسید و دست‌خط (TinyOCR)
                        </h4>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            پردازش ۱۰۰٪ محلی روی سرور · یادگیری مستمر از اصلاحات حسابدار · خروجی مستقیم برای Google Colab
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={fetchStatus}
                        disabled={loading}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                    >
                        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                        بروزرسانی
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving || !draft}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        ذخیره تنظیمات
                    </button>
                </div>
            </div>

            {notice && (
                <div className={`px-3 py-2 rounded-lg border text-xs space-y-2 ${
                    notice.type === 'success'
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                        : notice.type === 'error'
                        ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                        : 'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300'
                }`}>
                    <div className="flex items-center gap-2">
                        {notice.type === 'error' ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
                        <span>{notice.text}</span>
                    </div>
                    {helperInstallLog && (
                        <details className="text-[11px] opacity-90">
                            <summary className="cursor-pointer font-bold">مشاهده گزارش دقیق نصب سرور</summary>
                            <pre
                                dir="ltr"
                                className="mt-1.5 p-2 rounded bg-slate-900 text-slate-100 overflow-x-auto max-h-40 whitespace-pre-wrap font-mono text-[10px]"
                            >
                                {helperInstallLog}
                            </pre>
                        </details>
                    )}
                </div>
            )}

            {/* Status Metrics Line (zero-pill flat metadata) */}
            {status && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
                        <div className="text-slate-500 dark:text-slate-400">وضعیت بسته مدل</div>
                        <div className={`font-bold mt-1 ${status.bundle.installed ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'}`}>
                            {status.bundle.installed ? `نصب‌شده (v${status.bundle.version})` : 'نیاز به آپلود ZIP'}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                            {status.bundle.installed
                                ? `${status.bundle.totalSizeMB} مگابایت · ${activeEngineLabel}${status.bundle.styleProfile?.analyzedImages ? ` · الگو: ${status.bundle.styleProfile.analyzedImages} عکس` : ''}`
                                : `مسیر: ${status.bundleDropPath || 'models/ocr/delkam-tinyocr-fa.zip'}`}
                        </div>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
                        <div className="text-slate-500 dark:text-slate-400">نمونه‌های اصلاح‌شده (فیدبک)</div>
                        <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                            {status.feedbackCount.toLocaleString('fa-IR')} نمونه
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                            {status.readyForRetrain ? 'آماده آموزش مجدد در Colab' : 'با ۵۰+ نمونه آماده بهینه‌سازی'}
                        </div>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
                        <div className="text-slate-500 dark:text-slate-400">صف رسیدهای واریزی بله</div>
                        <div className="font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1">
                            {status.queueStats.pending.toLocaleString('fa-IR')} در انتظار تایید
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                            {status.queueStats.posted.toLocaleString('fa-IR')} ثبت‌شده · {status.queueStats.duplicate.toLocaleString('fa-IR')} تکراری
                        </div>
                    </div>
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
                        <div className="text-slate-500 dark:text-slate-400">حالت پردازش</div>
                        <div className="font-bold text-emerald-700 dark:text-emerald-400 mt-1">کاملاً آفلاین</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">بدون ارسال تصویر به ابر</div>
                    </div>
                </div>
            )}

            {/* Bundle Upload & Feedback Export Row */}
            <div className="flex flex-wrap items-center gap-2.5">
                <input
                    ref={zipInputRef}
                    type="file"
                    accept=".zip"
                    className="hidden"
                    onChange={(e) => handleUploadBundleZip(e.target.files?.[0])}
                />
                <button
                    type="button"
                    disabled={uploadingZip}
                    onClick={() => zipInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1.5"
                >
                    {uploadingZip ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    آپلود بسته مدل (delkam-tinyocr-fa.zip)
                </button>
                <button
                    type="button"
                    disabled={autoInstalling}
                    onClick={handleAutoInstallFromServer}
                    className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 ${
                        status?.pendingBundle?.isNewer
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            : 'border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                    }`}
                >
                    {autoInstalling ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    {status?.pendingBundle?.isNewer
                        ? `نصب نسخه جدید موجود (${status.pendingBundle.sizeMB} مگابایت)`
                        : 'بررسی و نصب خودکار از سرور'}
                </button>
                <button
                    type="button"
                    disabled={exportingZip}
                    onClick={handleDownloadFeedbackZip}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1.5"
                >
                    {exportingZip ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                    دانلود بسته آموزش مجدد Colab
                </button>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    نوت‌بوک آموزش در مسیر <code dir="ltr" className="text-slate-700 dark:text-slate-300">colab/Delkam_TinyOCR_Persian_Training.ipynb</code> قرار دارد.
                </span>
            </div>

            {draft && (
                <div className="space-y-4">
                    {/* Offline Engine Selector: Single vs Ensemble + Low-RAM CPU Cap */}
                    <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/30 space-y-3 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                                <div className="font-bold text-slate-900 dark:text-slate-100">
                                    انتخاب و تست موتورهای OCR آفلاین (تکی یا ترکیبی هم‌زمان)
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    مدل‌های غیرفعال اصلاً در رم بارگذاری نمی‌شوند. نصب/بروزرسانی موتورهای کمکی در هر آپدیت سرور به‌صورت خودکار انجام می‌شود.
                                </p>
                            </div>
                            <button
                                type="button"
                                disabled={installingHelpers}
                                onClick={handleInstallHelpers}
                                className="px-3 py-1.5 rounded-lg border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 font-semibold flex items-center gap-1.5 shrink-0"
                            >
                                {installingHelpers ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                                نصب / بروزرسانی موتورهای کمکی
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setDraft({ ...draft, engineMode: 'ensemble' })}
                                    className={`px-3 py-1.5 font-semibold transition-colors ${
                                        (draft.engineMode || 'ensemble') === 'ensemble'
                                            ? 'bg-emerald-600 text-white'
                                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                                    }`}
                                >
                                    ترکیبی (انتخاب چند مدل هم‌زمان)
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setDraft({ ...draft, engineMode: 'single' })}
                                    className={`px-3 py-1.5 font-semibold border-r border-slate-300 dark:border-slate-600 transition-colors ${
                                        draft.engineMode === 'single'
                                            ? 'bg-emerald-600 text-white'
                                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                                    }`}
                                >
                                    تکی (تست یک موتور)
                                </button>
                            </div>

                            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                                <span>سقف هسته CPU:</span>
                                <select
                                    value={draft.maxThreads ?? status?.maxThreads ?? 2}
                                    onChange={(e) => setDraft({ ...draft, maxThreads: Number(e.target.value) })}
                                    className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                >
                                    <option value={1}>۱ هسته (کم‌مصرف‌ترین)</option>
                                    <option value={2}>۲ هسته (پیشنهادی)</option>
                                    <option value={3}>۳ هسته</option>
                                    <option value={4}>۴ هسته</option>
                                </select>
                            </label>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                            {(status?.availableEngines || []).map((eng) => {
                                const isSingle = draft.engineMode === 'single';
                                const enabledList = Array.isArray(draft.enabledEngines) && draft.enabledEngines.length > 0
                                    ? draft.enabledEngines
                                    : ['bina-printed', 'bina-numeric', 'bina-body', 'ketab-ocr', 'crnn', 'craft', 'digits-hoda'];
                                const checked = isSingle
                                    ? (draft.selectedSingleEngine || 'bina-printed') === eng.id
                                    : enabledList.includes(eng.id);
                                const disabledSingle = isSingle && !eng.selectableSingle;
                                return (
                                    <label
                                        key={eng.id}
                                        className={`p-2.5 rounded-lg border flex items-start gap-2.5 transition-colors ${
                                            disabledSingle
                                                ? 'border-slate-200 dark:border-slate-700 bg-slate-100/60 dark:bg-slate-800/20 opacity-55 cursor-not-allowed'
                                                : checked
                                                ? 'border-emerald-500/70 bg-white dark:bg-slate-900 cursor-pointer'
                                                : 'border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer'
                                        }`}
                                    >
                                        <input
                                            type={isSingle ? 'radio' : 'checkbox'}
                                            name={isSingle ? 'ocr-single-engine' : undefined}
                                            checked={checked}
                                            disabled={disabledSingle}
                                            onChange={() => {
                                                if (disabledSingle) return;
                                                if (isSingle) {
                                                    setDraft({ ...draft, selectedSingleEngine: eng.id });
                                                } else {
                                                    toggleEnsembleEngine(eng.id);
                                                }
                                            }}
                                            className="mt-0.5 accent-emerald-600 shrink-0"
                                        />
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                            <div className="flex flex-wrap items-center justify-between gap-1">
                                                <span className="font-bold text-slate-900 dark:text-slate-100">{eng.label}</span>
                                                <span className={`text-[11px] font-medium ${
                                                    eng.installed
                                                        ? 'text-emerald-700 dark:text-emerald-400'
                                                        : 'text-amber-700 dark:text-amber-400'
                                                }`}>
                                                    {eng.installed ? 'نصب‌شده' : 'هنوز نصب نشده'}
                                                </span>
                                            </div>
                                            <div className="text-[11px] text-slate-600 dark:text-slate-400">{eng.role}</div>
                                            <div className="text-[10px] text-slate-400 dark:text-slate-500 truncate" dir="ltr">{eng.source}</div>
                                        </div>
                                    </label>
                                );
                            })}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            پس از تغییر حالت تکی/ترکیبی یا انتخاب مدل‌ها، دکمه «ذخیره تنظیمات» بالای کارت را بزنید تا بلافاصله روی اسکن بعدی اعمال شود.
                        </div>
                    </div>

                    {/* Optional Local Ollama VLM (collapsed — main path is Colab-trained self-contained offline ZIP) */}
                    <details className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30 text-xs">
                        <summary className="px-3.5 py-2.5 cursor-pointer font-semibold text-slate-700 dark:text-slate-200 select-none">
                            گزینه پیشرفته و اختیاری: اتصال به سرور محلی Ollama (بدون نیاز برای حالت عادی)
                        </summary>
                        <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-slate-200/70 dark:border-slate-700/70">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                فقط در صورتی که خودتان بخواهید Ollama را روی سرور نصب کنید (فقط `localhost` یا شبکه داخلی).
                            </div>
                            <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-800 dark:text-slate-200">
                                <input
                                    type="checkbox"
                                    checked={Boolean(draft.localVlmEnabled)}
                                    onChange={(e) => setDraft({ ...draft, localVlmEnabled: e.target.checked })}
                                    className="rounded border-slate-300 text-indigo-600"
                                />
                                فعال‌سازی
                            </label>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                            <input
                                type="text"
                                dir="ltr"
                                value={draft.localVlmUrl || 'http://127.0.0.1:11434'}
                                onChange={(e) => setDraft({ ...draft, localVlmUrl: e.target.value })}
                                placeholder="http://127.0.0.1:11434"
                                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
                            />
                            <select
                                value={draft.localVlmModel || 'qwen2.5vl:7b'}
                                onChange={(e) => setDraft({ ...draft, localVlmModel: e.target.value })}
                                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-xs"
                            >
                                <option value="qwen2.5vl:7b">qwen2.5vl:7b (۶ گیگ)</option>
                                <option value="qwen2.5vl:3b">qwen2.5vl:3b (۳.۲ گیگ)</option>
                                <option value="gemma3:12b">gemma3:12b</option>
                                <option value="gemma3:4b">gemma3:4b</option>
                            </select>
                            <button
                                type="button"
                                onClick={handleProbeLocalVlm}
                                disabled={probingVlm}
                                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold flex items-center justify-center gap-1.5"
                            >
                                {probingVlm ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                تست اتصال و مدل‌های نصب‌شده
                            </button>
                        </div>

                        {vlmProbeInfo && (
                            <div className={`px-3 py-2 rounded-lg border text-[11px] ${
                                vlmProbeInfo.ok
                                    ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                                    : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                            }`}>
                                <div>{vlmProbeInfo.message}</div>
                                {vlmProbeInfo.models && vlmProbeInfo.models.length > 0 && (
                                    <div className="mt-1 opacity-90" dir="ltr">
                                        Installed: {vlmProbeInfo.models.join(', ')}
                                    </div>
                                )}
                            </div>
                        )}
                        </div>
                    </details>

                    {/* Independent Approval Toggles */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                        {/* Cheques Policy */}
                        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2.5">
                            <div className="font-bold text-slate-800 dark:text-slate-100">سیاست ثبت چک صیادی (سایان)</div>
                            <select
                                value={draft.chequeMode}
                                onChange={(e) => setDraft({ ...draft, chequeMode: e.target.value as any })}
                                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            >
                                <option value="draft_review">پیش‌نویس و تایید حسابدار (توصیه‌شده)</option>
                                <option value="auto_finalize">ثبت نهایی خودکار (فقط بالای حد اطمینان)</option>
                            </select>
                            <label className="block space-y-1">
                                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    <span>حد آستانه اطمینان ثبت خودکار چک</span>
                                    <span>{Math.round(draft.chequeAutoThreshold * 100)}٪</span>
                                </div>
                                <input
                                    type="range"
                                    min={0.75}
                                    max={0.99}
                                    step={0.01}
                                    value={draft.chequeAutoThreshold}
                                    onChange={(e) => setDraft({ ...draft, chequeAutoThreshold: Number(e.target.value) })}
                                    className="w-full accent-emerald-600"
                                />
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={draft.chequeQrFallbackEnabled}
                                    onChange={(e) => setDraft({ ...draft, chequeQrFallbackEnabled: e.target.checked })}
                                    className="rounded border-slate-300 text-emerald-600"
                                />
                                استفاده از QR صرفاً به‌عنوان آخرین اولویت (در صورت ناخوانا بودن شناسه)
                            </label>
                        </div>

                        {/* Bale Deposit Receipts Policy */}
                        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2.5">
                            <div className="font-bold text-slate-800 dark:text-slate-100">سیاست ثبت رسیدهای واریزی گروه بله</div>
                            <select
                                value={draft.depositMode}
                                onChange={(e) => setDraft({ ...draft, depositMode: e.target.value as any })}
                                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            >
                                <option value="draft_review">ثبت پیش‌نویس و تایید حسابدار (توصیه‌شده)</option>
                                <option value="auto_finalize">ثبت نهایی خودکار (فقط بالای حد اطمینان و بدون تکرار)</option>
                            </select>
                            <label className="block space-y-1">
                                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    <span>حد آستانه اطمینان ثبت خودکار رسید</span>
                                    <span>{Math.round(draft.depositAutoThreshold * 100)}٪</span>
                                </div>
                                <input
                                    type="range"
                                    min={0.75}
                                    max={0.99}
                                    step={0.01}
                                    value={draft.depositAutoThreshold}
                                    onChange={(e) => setDraft({ ...draft, depositAutoThreshold: Number(e.target.value) })}
                                    className="w-full accent-emerald-600"
                                />
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={draft.captureFeedbackOnApprove}
                                    onChange={(e) => setDraft({ ...draft, captureFeedbackOnApprove: e.target.checked })}
                                    className="rounded border-slate-300 text-emerald-600"
                                />
                                ذخیره اصلاحات تاییدشده حسابدار برای تقویت مدل (Continuous Tuning)
                            </label>
                        </div>
                    </div>

                    {/* Bale Group Listener Config */}
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-bold text-slate-800 dark:text-slate-100">اتصال به گروه «رسید واریزی» بله</span>
                            <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={draft.baleGroupEnabled}
                                    onChange={(e) => setDraft({ ...draft, baleGroupEnabled: e.target.checked })}
                                    className="rounded border-slate-300 text-emerald-600"
                                />
                                بررسی خودکار پس‌زمینه فعال باشد
                            </label>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300">نام جستجوی گروه در بله وب</span>
                                <input
                                    type="text"
                                    value={draft.baleGroupQuery}
                                    onChange={(e) => setDraft({ ...draft, baleGroupQuery: e.target.value })}
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                            </label>
                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300">شناسه گروه (UID)</span>
                                <input
                                    type="text"
                                    value={draft.baleGroupUid}
                                    onChange={(e) => setDraft({ ...draft, baleGroupUid: e.target.value })}
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                />
                            </label>
                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300">فاصله بررسی خودکار (ثانیه)</span>
                                <input
                                    type="number"
                                    min={15}
                                    max={600}
                                    value={draft.balePollIntervalSec}
                                    onChange={(e) => setDraft({ ...draft, balePollIntervalSec: Number(e.target.value) || 45 })}
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                />
                            </label>
                        </div>
                    </div>

                    {/* Account Alias Mapping */}
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
                        <div className="font-bold text-slate-800 dark:text-slate-100">
                            نگاشت نام‌های مستعار در ریپلای‌ها (مثلاً «به ملت شرکتی»، «به صنعت»)
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <input
                                type="text"
                                value={newAlias.alias}
                                onChange={(e) => setNewAlias({ ...newAlias, alias: e.target.value })}
                                placeholder="عبارت کوتاه (مثلاً: ملت شرکتی)"
                                className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            />
                            <input
                                type="text"
                                value={newAlias.targetName}
                                onChange={(e) => setNewAlias({ ...newAlias, targetName: e.target.value })}
                                placeholder="نام کامل حساب / طرف حساب"
                                className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            />
                            <select
                                value={newAlias.targetType}
                                onChange={(e) => setNewAlias({ ...newAlias, targetType: e.target.value as any })}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            >
                                <option value="bank">حساب بانکی</option>
                                <option value="person">طرف حساب</option>
                                <option value="ledger">معین / صندوق</option>
                            </select>
                            <button
                                type="button"
                                onClick={handleAddAlias}
                                className="px-3 py-1.5 rounded-lg bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 text-white font-medium flex items-center gap-1"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                افزودن
                            </button>
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
                            {draft.accountAliases.length === 0 ? (
                                <div className="p-3 text-center text-slate-500">هیچ نام مستعاری تعریف نشده است.</div>
                            ) : (
                                draft.accountAliases.map((item, idx) => (
                                    <div key={`${item.alias}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-x-2 text-slate-700 dark:text-slate-200">
                                            <span className="font-semibold">«{item.alias}»</span>
                                            <span className="text-slate-400">←</span>
                                            <span>{item.targetName}</span>
                                            <span className="text-[11px] text-slate-500">
                                                ({item.targetType === 'bank' ? 'بانک' : item.targetType === 'ledger' ? 'معین' : 'طرف حساب'})
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setDraft({
                                                ...draft,
                                                accountAliases: draft.accountAliases.filter((_, i) => i !== idx)
                                            })}
                                            className="p-1 text-slate-400 hover:text-red-600"
                                            aria-label="حذف نگاشت"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Collapsible Deposit Receipt Queue Panel */}
            <div className="border-t border-slate-200 dark:border-slate-700 pt-3">
                <button
                    type="button"
                    onClick={() => setShowQueue((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                    <span className="flex items-center gap-2">
                        <Inbox className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        صف بررسی رسیدهای واریزی گروه بله
                        {status && (
                            <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                                ({status.queueStats.pending} در انتظار بررسی · {status.queueStats.total} کل)
                            </span>
                        )}
                    </span>
                    {showQueue ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>
                {showQueue && (
                    <div className="mt-3">
                        <DepositReceiptQueuePanel onQueueUpdated={fetchStatus} />
                    </div>
                )}
            </div>
        </div>
    );
};
