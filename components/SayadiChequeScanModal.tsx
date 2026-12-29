import React, { useState, useRef, useEffect } from 'react';
import {
    X, Upload, Camera, ScanLine, Loader2, CheckCircle2, AlertTriangle,
    ShieldAlert, RotateCcw, RotateCw, Eye, EyeOff
} from 'lucide-react';
import { apiCall } from '../services/apiService';
import {
    autoOrientChequeVisual,
    rotateImageDataUrl,
    compressImageForAttachment
} from '../utils/chequeOrientation';

export interface SayadiScanApplyPayload {
    serial: string;
    sayadiId: string;
    dueDateJalali: string;
    amountRial: number;
    iban: string;
    accountNo: string;
    bankName: string;
    qrFallbackUsed: boolean;
    imageDataUrl?: string;
    fileName?: string;
    appliedRotationDeg?: number;
}

interface ZoneDef {
    key: string;
    label: string;
    priority: number;
    box: { x: number; y: number; w: number; h: number };
}

interface ScanValidations {
    sayadiValid: boolean;
    sayadiReason: string;
    ibanValid: boolean;
    ibanReason: string;
    dateValid: boolean;
    isDuplicate: boolean;
}

interface Props {
    isOpen: boolean;
    onClose: () => void;
    onApply: (data: SayadiScanApplyPayload) => void;
    rowLabel?: string;
    initialOpenMode?: 'camera' | 'upload' | null;
}

const DEFAULT_ZONES: ZoneDef[] = [
    { key: 'serial', label: 'شماره سریال و سری', priority: 1, box: { x: 0.13, y: 0.05, w: 0.21, h: 0.16 } },
    { key: 'sayadiId', label: 'شناسه صیادی ۱۶ رقمی', priority: 1, box: { x: 0.13, y: 0.20, w: 0.21, h: 0.11 } },
    { key: 'date', label: 'تاریخ چک', priority: 1, box: { x: 0.62, y: 0.09, w: 0.22, h: 0.15 } },
    { key: 'amount', label: 'مبلغ به ریال', priority: 1, box: { x: 0.03, y: 0.61, w: 0.41, h: 0.19 } },
    { key: 'iban', label: 'شماره حساب / شبا', priority: 1, box: { x: 0.56, y: 0.80, w: 0.34, h: 0.15 } },
    { key: 'signature', label: 'محل امضا صادرکننده', priority: 2, box: { x: 0.60, y: 0.48, w: 0.32, h: 0.31 } },
    { key: 'qr', label: 'کد QR (اولویت آخر)', priority: 99, box: { x: 0.03, y: 0.10, w: 0.10, h: 0.20 } }
];

const toAsciiDigits = (s: string) =>
    String(s || '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export const SayadiChequeScanModal: React.FC<Props> = ({
    isOpen,
    onClose,
    onApply,
    rowLabel,
    initialOpenMode = null
}) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const cameraInputRef = useRef<HTMLInputElement | null>(null);
    const didTriggerInitialRef = useRef(false);

    const [imageDataUrl, setImageDataUrl] = useState('');
    const [imageName, setImageName] = useState('');
    const [appliedRotationDeg, setAppliedRotationDeg] = useState(0);
    const [wasAutoCropped, setWasAutoCropped] = useState(false);
    const [showZones, setShowZones] = useState(true);
    const [scanning, setScanning] = useState(false);
    const [scanStep, setScanStep] = useState('');
    const [allowQrFallback, setAllowQrFallback] = useState(false);
    const [useLocalTesseract, setUseLocalTesseract] = useState(true);
    const [error, setError] = useState('');

    const [zones, setZones] = useState<ZoneDef[]>(DEFAULT_ZONES);
    const [engine, setEngine] = useState<string>('');
    const [bundleInstalled, setBundleInstalled] = useState<boolean | null>(null);
    const [qrFallbackUsed, setQrFallbackUsed] = useState(false);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [overallConfidence, setOverallConfidence] = useState<number>(0);
    const [validations, setValidations] = useState<ScanValidations | null>(null);
    const [hasScanned, setHasScanned] = useState(false);

    // Editable fields (human-in-the-loop verification)
    const [serial, setSerial] = useState('');
    const [sayadiId, setSayadiId] = useState('');
    const [dueDateJalali, setDueDateJalali] = useState('');
    const [amountRial, setAmountRial] = useState('');
    const [bankName, setBankName] = useState('');
    const [iban, setIban] = useState('');
    const [accountNo, setAccountNo] = useState('');
    const [rawPredictedSnapshot, setRawPredictedSnapshot] = useState('');
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!isOpen) {
            didTriggerInitialRef.current = false;
            return;
        }
        if (initialOpenMode && !didTriggerInitialRef.current) {
            didTriggerInitialRef.current = true;
            const t = setTimeout(() => {
                if (initialOpenMode === 'camera') {
                    cameraInputRef.current?.click();
                } else {
                    fileInputRef.current?.click();
                }
            }, 120);
            return () => clearTimeout(t);
        }
    }, [isOpen, initialOpenMode]);

    if (!isOpen) return null;

    const resetState = () => {
        setImageDataUrl('');
        setImageName('');
        setAppliedRotationDeg(0);
        setWasAutoCropped(false);
        setError('');
        setScanStep('');
        setHasScanned(false);
        setWarnings([]);
        setValidations(null);
        setEngine('');
        setQrFallbackUsed(false);
        setOverallConfidence(0);
        setSerial('');
        setSayadiId('');
        setDueDateJalali('');
        setAmountRial('');
        setBankName('');
        setIban('');
        setAccountNo('');
        setRawPredictedSnapshot('');
    };

    const decodeQrLastResort = async (dataUrl: string): Promise<string> => {
        try {
            const jsqrMod: any = await import('jsqr');
            const jsQR = jsqrMod.default || jsqrMod;
            const img = new Image();
            await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error('load failed'));
                img.src = dataUrl;
            });
            const canvas = document.createElement('canvas');
            const scale = Math.min(1, 1200 / Math.max(img.width, img.height, 1));
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) return '';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imageData.data, imageData.width, imageData.height);
            return code?.data ? String(code.data) : '';
        } catch {
            return '';
        }
    };

    const runClientTesseractVisualOcr = async (dataUrl: string): Promise<string> => {
        try {
            const tesseractMod: any = await import('tesseract.js');
            const createWorker = tesseractMod.createWorker || tesseractMod.default?.createWorker;
            if (!createWorker) return '';
            const worker = await createWorker('eng');
            try {
                const res = await worker.recognize(dataUrl);
                return String(res?.data?.text || '');
            } finally {
                await worker.terminate();
            }
        } catch {
            return '';
        }
    };

    const executeScan = async (
        sourceDataUrl: string,
        opts: { skipAutoOrient?: boolean } = {}
    ) => {
        if (!sourceDataUrl) {
            setError('ابتدا تصویر چک صیادی را انتخاب کنید یا با دوربین عکس بگیرید.');
            return;
        }
        setScanning(true);
        setError('');
        try {
            let workingUrl = sourceDataUrl;
            let clientOcrText = '';

            if (!opts.skipAutoOrient) {
                const oriented = await autoOrientChequeVisual(
                    sourceDataUrl,
                    useLocalTesseract ? runClientTesseractVisualOcr : undefined,
                    (label) => setScanStep(label)
                );
                workingUrl = oriented.dataUrl;
                clientOcrText = oriented.ocrText;
                setImageDataUrl(workingUrl);
                setAppliedRotationDeg(oriented.appliedRotationDeg);
                setWasAutoCropped(oriented.croppedPurple);
            } else if (useLocalTesseract) {
                setScanStep('در حال خواندن ۶ ناحیه بصری چک (آفلاین)...');
                clientOcrText = await runClientTesseractVisualOcr(workingUrl);
            }

            setScanStep('در حال اعتبارسنجی ساختار و الگوریتم‌های بانکی...');
            const firstRes: any = await apiCall('/api/ocr/scan-cheque', 'POST', {
                imageBase64: workingUrl,
                clientOcrText,
                qrFallbackText: '',
                useQrFallback: false
            }, 0);

            if (!firstRes?.success) {
                throw new Error(firstRes?.error || 'اسکن آفلاین چک انجام نشد.');
            }

            let finalRes = firstRes;

            // QR strictly LAST-RESORT fallback if visual 16-digit Sayadi ID is invalid/missing AND user opted in
            if (!firstRes.validations?.sayadiValid && allowQrFallback) {
                setScanStep('شناسه بصری خوانده نشد؛ در حال بررسی QR به‌عنوان آخرین اولویت...');
                const qrText = await decodeQrLastResort(workingUrl);
                if (qrText) {
                    const fallbackRes: any = await apiCall('/api/ocr/scan-cheque', 'POST', {
                        imageBase64: workingUrl,
                        clientOcrText,
                        qrFallbackText: qrText,
                        useQrFallback: true
                    }, 0);
                    if (fallbackRes?.success) {
                        finalRes = fallbackRes;
                    }
                }
            }

            if (Array.isArray(finalRes.zones) && finalRes.zones.length > 0) {
                setZones(finalRes.zones);
            }
            const f = finalRes.fields || {};
            setEngine(String(finalRes.engine || ''));
            setBundleInstalled(Boolean(finalRes.bundleInstalled));
            setQrFallbackUsed(Boolean(finalRes.qrFallbackUsed));
            setOverallConfidence(Number(finalRes.overallConfidence || 0));
            setValidations(finalRes.validations || null);
            setWarnings(Array.isArray(finalRes.warnings) ? finalRes.warnings : []);
            setSerial(String(f.serial || ''));
            setSayadiId(String(f.sayadiId || ''));
            setDueDateJalali(String(f.dueDate || ''));
            setAmountRial(f.amountRial ? String(f.amountRial) : '');
            setBankName(String(f.bankName || ''));
            setIban(String(f.iban || ''));
            setAccountNo(String(f.accountNo || ''));
            setRawPredictedSnapshot(JSON.stringify(f));
            setHasScanned(true);
        } catch (err: any) {
            setError(err?.message || 'خطا در اسکن چک صیادی.');
        } finally {
            setScanning(false);
            setScanStep('');
        }
    };

    const handleFileSelect = (file: File | undefined | null) => {
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            setError('لطفاً فقط فایل تصویری (JPG, PNG, WebP) انتخاب کنید.');
            return;
        }
        if (file.size > 15 * 1024 * 1024) {
            setError('حجم تصویر بیش از ۱۵ مگابایت است.');
            return;
        }
        setError('');
        setImageName(file.name || `cheque_${Date.now()}.jpg`);
        setHasScanned(false);
        setAppliedRotationDeg(0);
        setWasAutoCropped(false);
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                const rawUrl = reader.result;
                setImageDataUrl(rawUrl);
                // Immediately auto-orient & scan — no extra tap needed!
                void executeScan(rawUrl, { skipAutoOrient: false });
            }
        };
        reader.readAsDataURL(file);
    };

    const handleManualRotate = async (deltaDeg: number) => {
        if (!imageDataUrl || scanning) return;
        const rotated = await rotateImageDataUrl(imageDataUrl, deltaDeg);
        setImageDataUrl(rotated);
        setAppliedRotationDeg((prev) => ((prev + deltaDeg) % 360 + 360) % 360);
        await executeScan(rotated, { skipAutoOrient: true });
    };

    const handleApply = async () => {
        const cleanAmount = Math.max(0, Number(toAsciiDigits(amountRial).replace(/[^\d]/g, '')) || 0);
        const cleanSayadi = toAsciiDigits(sayadiId).replace(/\D/g, '');
        const cleanSerial = toAsciiDigits(serial).trim();
        const cleanDate = toAsciiDigits(dueDateJalali).trim();
        const cleanIban = toAsciiDigits(iban).replace(/[\s-]/g, '').toUpperCase();

        setSubmitting(true);
        try {
            let attachUrl = '';
            if (imageDataUrl) {
                try {
                    const comp = await compressImageForAttachment(imageDataUrl, 1280, 0.82);
                    attachUrl = comp.dataUrl;
                } catch {
                    attachUrl = imageDataUrl;
                }
                // Save human-verified ground truth locally for Google Colab incremental re-tuning
                await apiCall('/api/ocr/feedback', 'POST', {
                    imageBase64: attachUrl,
                    docType: 'sayadi_cheque',
                    fieldKey: 'cheque_fields',
                    predictedText: rawPredictedSnapshot,
                    correctedText: JSON.stringify({
                        serial: cleanSerial,
                        sayadiId: cleanSayadi,
                        dueDate: cleanDate,
                        amountRial: cleanAmount,
                        bankName: bankName.trim(),
                        iban: cleanIban,
                        accountNo: accountNo.trim()
                    })
                }, 0).catch(() => {
                    // Non-blocking feedback write
                });
            }

            onApply({
                serial: cleanSerial,
                sayadiId: cleanSayadi,
                dueDateJalali: cleanDate,
                amountRial: cleanAmount,
                iban: cleanIban,
                accountNo: accountNo.trim(),
                bankName: bankName.trim(),
                qrFallbackUsed,
                imageDataUrl: attachUrl || undefined,
                fileName: imageName || (cleanSerial ? `cheque-${cleanSerial.replace(/\//g, '-')}.jpg` : `cheque-${Date.now()}.jpg`),
                appliedRotationDeg
            });
            resetState();
            onClose();
        } finally {
            setSubmitting(false);
        }
    };

    const engineLabel =
        engine.startsWith('tinyocr')
            ? 'مدل آفلاین TinyOCR (ONNX)'
            : engine.startsWith('local-vlm')
            ? 'موتور VLM محلی'
            : engine === 'local-ocr-text'
            ? 'OCR محلی (پیش از نصب بسته Colab)'
            : engine === 'needs-model'
            ? 'آماده نصب بسته مدل TinyOCR'
            : 'آفلاین سرور';

    return (
        <div
            className="fixed inset-0 z-[10050] bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
            dir="rtl"
            role="dialog"
            aria-modal="true"
            aria-label="اسکن هوشمند آفلاین چک صیادی"
        >
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <ScanLine className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <div className="min-w-0">
                            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                                اسکن هوشمند آفلاین چک صیادی{rowLabel ? ` — ${rowLabel}` : ''}
                            </h3>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                تشخیص خودکار زاویه (۰° تا ۲۷۰°) + برش کادر بنفش + اسکن درجا + ضمیمه خودکار عکس به ردیف
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => { resetState(); onClose(); }}
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100"
                        aria-label="بستن"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
                    {/* Right column: Camera / Upload + Upright Cheque Preview + 6 ROI Zones */}
                    <div className="lg:col-span-7 space-y-3">
                        <input
                            ref={cameraInputRef}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            className="hidden"
                            onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                handleFileSelect(f);
                            }}
                        />
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                handleFileSelect(f);
                            }}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => cameraInputRef.current?.click()}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white flex items-center gap-1.5"
                                >
                                    <Camera className="w-3.5 h-3.5" />
                                    دوربین گوشی
                                </button>
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5"
                                >
                                    <Upload className="w-3.5 h-3.5" />
                                    {imageDataUrl ? 'آپلود عکس دیگر' : 'آپلود فایل عکس'}
                                </button>
                                {imageDataUrl && (
                                    <>
                                        <button
                                            type="button"
                                            disabled={scanning}
                                            onClick={() => void handleManualRotate(-90)}
                                            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                                            title="چرخش ۹۰ درجه به چپ و اسکن مجدد"
                                        >
                                            <RotateCcw className="w-3.5 h-3.5" />
                                            ۹۰°
                                        </button>
                                        <button
                                            type="button"
                                            disabled={scanning}
                                            onClick={() => void handleManualRotate(90)}
                                            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                                            title="چرخش ۹۰ درجه به راست و اسکن مجدد"
                                        >
                                            <RotateCw className="w-3.5 h-3.5" />
                                            ۹۰°
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setShowZones((v) => !v)}
                                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                                        >
                                            {showZones ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                            {showZones ? 'مخفی' : 'کادرها'}
                                        </button>
                                    </>
                                )}
                            </div>
                            {(appliedRotationDeg !== 0 || wasAutoCropped) && (
                                <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                    {wasAutoCropped ? 'کادر برش خورد' : ''}
                                    {wasAutoCropped && appliedRotationDeg !== 0 ? ' · ' : ''}
                                    {appliedRotationDeg !== 0 ? `چرخش خودکار ${appliedRotationDeg}°` : ''}
                                </span>
                            )}
                        </div>

                        {imageDataUrl ? (
                            <div className="relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950">
                                <img
                                    src={imageDataUrl}
                                    alt="پیش‌نمایش صاف‌شده چک صیادی"
                                    className="w-full h-auto block select-none"
                                />
                                {showZones && zones.map((zone) => {
                                    const isQr = zone.key === 'qr';
                                    return (
                                        <div
                                            key={zone.key}
                                            style={{
                                                left: `${zone.box.x * 100}%`,
                                                top: `${zone.box.y * 100}%`,
                                                width: `${zone.box.w * 100}%`,
                                                height: `${zone.box.h * 100}%`
                                            }}
                                            className={`absolute pointer-events-none rounded ${
                                                isQr
                                                    ? 'border border-dashed border-slate-400/80 bg-slate-500/5'
                                                    : 'border-2 border-emerald-500/80 bg-emerald-500/5'
                                            }`}
                                        >
                                            <span
                                                className={`absolute -top-5 right-0 px-1 py-0.5 text-[9px] font-medium rounded whitespace-nowrap ${
                                                    isQr
                                                        ? 'bg-slate-700/85 text-slate-100'
                                                        : 'bg-emerald-700/90 text-white'
                                                }`}
                                            >
                                                {zone.label}
                                            </span>
                                        </div>
                                    );
                                })}
                                {scanning && (
                                    <div className="absolute inset-0 bg-slate-900/45 flex flex-col items-center justify-center gap-2 text-white text-xs font-semibold px-4 text-center">
                                        <Loader2 className="w-7 h-7 animate-spin" />
                                        <span>{scanStep || 'در حال اسکن و تشخیص زاویه...'}</span>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="w-full min-h-[250px] rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 flex flex-col items-center justify-center gap-3 p-6 text-center">
                                <ScanLine className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
                                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                                    با دوربین گوشی عکس بگیرید یا فایل چک را انتخاب کنید
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 max-w-md">
                                    بلافاصله پس از گرفتن عکس، زاویه (افقی/عمودی/برعکس) خودکار اصلاح شده، ارقام استخراج می‌شود و عکس به همین ردیف چک ضمیمه می‌گردد.
                                </div>
                                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                                    <button
                                        type="button"
                                        onClick={() => cameraInputRef.current?.click()}
                                        className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <Camera className="w-4 h-4" />
                                        باز کردن دوربین گوشی
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => fileInputRef.current?.click()}
                                        className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <Upload className="w-4 h-4" />
                                        انتخاب فایل عکس
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Scan Options */}
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
                                <label className="flex items-center gap-1.5 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={useLocalTesseract}
                                        onChange={(e) => setUseLocalTesseract(e.target.checked)}
                                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                                    />
                                    OCR محلی کمکی برای تشخیص زاویه و ارقام
                                </label>
                                <label className="flex items-center gap-1.5 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={allowQrFallback}
                                        onChange={(e) => setAllowQrFallback(e.target.checked)}
                                        className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                                    />
                                    QR فقط در صورت ناخوانا بودن شناسه (اولویت آخر)
                                </label>
                            </div>
                            <button
                                type="button"
                                disabled={!imageDataUrl || scanning}
                                onClick={() => void executeScan(imageDataUrl, { skipAutoOrient: true })}
                                className="px-3.5 py-2 rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5"
                            >
                                {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />}
                                {scanning ? 'در حال اسکن...' : 'اسکن مجدد'}
                            </button>
                        </div>

                        {scanStep && !scanning && (
                            <p className="text-xs text-slate-600 dark:text-slate-300">{scanStep}</p>
                        )}
                        {error && (
                            <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                                <AlertTriangle className="w-4 h-4 shrink-0" />
                                <span>{error}</span>
                            </div>
                        )}
                    </div>

                    {/* Left column: Extracted & Validated Editable Fields */}
                    <div className="lg:col-span-5 space-y-3">
                        <div className="pb-2 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                                بازبینی و تایید ارقام چک
                            </span>
                            {hasScanned && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    {engineLabel} · اطمینان {Math.round(overallConfidence * 100)}٪
                                </span>
                            )}
                        </div>

                        {validations && (
                            <div className="text-[11px] flex flex-wrap gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300">
                                <span className={`inline-flex items-center gap-1 ${validations.sayadiValid ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                                    {validations.sayadiValid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                                    صیادی: {validations.sayadiValid ? 'معتبر (۱۶ رقم)' : 'نیاز به بررسی'}
                                </span>
                                <span className={`inline-flex items-center gap-1 ${validations.dateValid ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>
                                    تاریخ: {validations.dateValid ? 'معتبر' : 'ثبت نشده'}
                                </span>
                                {iban && (
                                    <span className={`inline-flex items-center gap-1 ${validations.ibanValid ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                                        شبا: {validations.ibanValid ? 'Mod-97 معتبر' : 'چک‌سام نامعتبر'}
                                    </span>
                                )}
                                {validations.isDuplicate && (
                                    <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-semibold">
                                        <ShieldAlert className="w-3.5 h-3.5" />
                                        تکراری
                                    </span>
                                )}
                            </div>
                        )}

                        {bundleInstalled === false && (
                            <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/20 text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                                بسته مدل یادگرفته‌شده TinyOCR هنوز نصب نشده است. با هر تایید شما، تصویر و ارقام صحیح برای آموزش مجدد مدل در Google Colab ذخیره می‌شود.
                            </div>
                        )}

                        {qrFallbackUsed && (
                            <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/20 text-[11px] text-amber-800 dark:text-amber-300">
                                توجه: شناسه صیادی فقط از روی QR (اولویت آخر) خوانده شد. حتماً با ارقام چاپی بالای چک مطابقت دهید.
                            </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">شماره سریال / سری چک</span>
                                <input
                                    type="text"
                                    value={serial}
                                    onChange={(e) => setSerial(e.target.value)}
                                    placeholder="مثال: 3386/123456"
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                />
                            </label>

                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">تاریخ سررسید (شمسی)</span>
                                <input
                                    type="text"
                                    value={dueDateJalali}
                                    onChange={(e) => setDueDateJalali(e.target.value)}
                                    placeholder="1405/10/15"
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                />
                            </label>

                            <label className="space-y-1 sm:col-span-2">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">شناسه صیادی (۱۶ رقم)</span>
                                <input
                                    type="text"
                                    value={sayadiId}
                                    onChange={(e) => setSayadiId(toAsciiDigits(e.target.value).replace(/\D/g, '').slice(0, 16))}
                                    placeholder="1234561234560034"
                                    dir="ltr"
                                    maxLength={16}
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums tracking-wider"
                                />
                            </label>

                            <label className="space-y-1 sm:col-span-2">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">مبلغ چک (ریال)</span>
                                <input
                                    type="text"
                                    value={amountRial}
                                    onChange={(e) => setAmountRial(toAsciiDigits(e.target.value).replace(/[^\d]/g, ''))}
                                    placeholder="1250000000"
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums font-semibold"
                                />
                                {Number(amountRial) > 0 && (
                                    <span className="block text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                        معادل {Number(amountRial).toLocaleString('fa-IR')} ریال ({Math.round(Number(amountRial) / 10).toLocaleString('fa-IR')} تومان)
                                    </span>
                                )}
                            </label>

                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">نام بانک</span>
                                <input
                                    type="text"
                                    value={bankName}
                                    onChange={(e) => setBankName(e.target.value)}
                                    placeholder="مثال: بانک ملت"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                                />
                            </label>

                            <label className="space-y-1">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">شماره حساب</span>
                                <input
                                    type="text"
                                    value={accountNo}
                                    onChange={(e) => setAccountNo(e.target.value)}
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                />
                            </label>

                            <label className="space-y-1 sm:col-span-2">
                                <span className="text-slate-600 dark:text-slate-300 font-medium">شماره شبای چک (IBAN)</span>
                                <input
                                    type="text"
                                    value={iban}
                                    onChange={(e) => setIban(e.target.value)}
                                    placeholder="IR000000000000000000000000"
                                    dir="ltr"
                                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 tabular-nums"
                                />
                            </label>
                        </div>

                        {warnings.length > 0 && (
                            <ul className="space-y-1 pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px] text-amber-700 dark:text-amber-300 list-disc list-inside">
                                {warnings.map((w, i) => <li key={i}>{w}</li>)}
                            </ul>
                        )}
                    </div>
                </div>

                {/* Footer */}
                <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2">
                    <button
                        type="button"
                        onClick={resetState}
                        className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700 flex items-center gap-1"
                    >
                        <RotateCcw className="w-3.5 h-3.5" />
                        پاک‌سازی
                    </button>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => { resetState(); onClose(); }}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                            انصراف
                        </button>
                        <button
                            type="button"
                            disabled={submitting || (!serial && !sayadiId && !amountRial && !imageDataUrl)}
                            onClick={handleApply}
                            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                        >
                            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                            اعمال در ردیف و ضمیمه عکس چک
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
