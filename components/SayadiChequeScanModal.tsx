import React, { useState, useRef, useEffect } from 'react';
import {
    X, Upload, Camera, ScanLine, Loader2, CheckCircle2, AlertTriangle,
    ShieldAlert, RotateCcw, RotateCw, Eye, EyeOff, SwitchCamera, Zap, ZapOff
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
    { key: 'serial', label: 'شماره سریال و سری', priority: 1, box: { x: 0.16, y: 0.13, w: 0.24, h: 0.11 } },
    { key: 'sayadiId', label: 'شناسه صیادی ۱۶ رقمی', priority: 1, box: { x: 0.16, y: 0.23, w: 0.26, h: 0.11 } },
    { key: 'bankHeader', label: 'نام بانک', priority: 2, box: { x: 0.38, y: 0.05, w: 0.26, h: 0.19 } },
    { key: 'date', label: 'تاریخ چک (شمسی)', priority: 1, box: { x: 0.65, y: 0.13, w: 0.23, h: 0.13 } },
    { key: 'amount', label: 'مبلغ چک (ریال)', priority: 1, box: { x: 0.03, y: 0.64, w: 0.44, h: 0.17 } },
    { key: 'iban', label: 'شماره حساب / شبا', priority: 2, box: { x: 0.10, y: 0.80, w: 0.80, h: 0.15 } },
    { key: 'signature', label: 'محل امضا', priority: 3, box: { x: 0.60, y: 0.50, w: 0.36, h: 0.36 } },
    { key: 'qr', label: 'QR (لنگر موقعیت)', priority: 99, box: { x: 0.04, y: 0.13, w: 0.12, h: 0.23 } }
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
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const videoWrapRef = useRef<HTMLDivElement | null>(null);
    const guideFrameRef = useRef<HTMLDivElement | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const didTriggerInitialRef = useRef(false);

    const [imageDataUrl, setImageDataUrl] = useState('');
    const [imageName, setImageName] = useState('');
    const [appliedRotationDeg, setAppliedRotationDeg] = useState(0);
    const [wasAutoCropped, setWasAutoCropped] = useState(false);
    const [showZones, setShowZones] = useState(false);
    const [liveCameraOpen, setLiveCameraOpen] = useState(false);
    const [liveCameraError, setLiveCameraError] = useState('');
    const [liveCameraReady, setLiveCameraReady] = useState(false);
    const [liveGuidesVisible, setLiveGuidesVisible] = useState(true);
    const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
    const [torchSupported, setTorchSupported] = useState(false);
    const [torchOn, setTorchOn] = useState(false);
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
    const [rawOcrText, setRawOcrText] = useState('');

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

    const stopLiveCamera = () => {
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((track) => {
                try { track.stop(); } catch {}
            });
            mediaStreamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
        setLiveCameraReady(false);
        setTorchSupported(false);
        setTorchOn(false);
        setLiveCameraOpen(false);
    };

    const startLiveCamera = async (desiredFacing: 'environment' | 'user' = facingMode) => {
        stopLiveCamera();
        setLiveCameraError('');
        setError('');
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            setLiveCameraOpen(true);
            setLiveCameraError('دوربین زنده درون‌برنامه‌ای در این مرورگر پشتیبانی نمی‌شود (ممکن است روی HTTPS نباشید). می‌توانید از دکمه دوربین سیستم یا انتخاب فایل استفاده کنید.');
            return;
        }
        setLiveCameraOpen(true);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: desiredFacing },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 }
                },
                audio: false
            });
            mediaStreamRef.current = stream;
            setFacingMode(desiredFacing);
            const track = stream.getVideoTracks()[0];
            if (track && typeof track.getCapabilities === 'function') {
                const caps: any = track.getCapabilities();
                setTorchSupported(Boolean(caps?.torch));
            }
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play().catch(() => {});
                setLiveCameraReady(true);
            }
        } catch (err: any) {
            const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
            setLiveCameraError(
                denied
                    ? 'دسترسی به دوربین داده نشد. لطفاً مجوز دوربین را فعال کنید یا از دوربین سیستم / آپلود عکس استفاده نمایید.'
                    : 'باز کردن دوربین زنده انجام نشد. می‌توانید از دوربین سیستم یا انتخاب فایل عکس استفاده کنید.'
            );
        }
    };

    const toggleTorch = async () => {
        const track: any = mediaStreamRef.current?.getVideoTracks()?.[0];
        if (!track || !torchSupported) return;
        const next = !torchOn;
        try {
            await track.applyConstraints({ advanced: [{ torch: next }] });
            setTorchOn(next);
        } catch {
            // device ignored torch constraint
        }
    };

    useEffect(() => {
        if (!isOpen) {
            didTriggerInitialRef.current = false;
            stopLiveCamera();
            return;
        }
        if (initialOpenMode && !didTriggerInitialRef.current) {
            didTriggerInitialRef.current = true;
            const t = setTimeout(() => {
                if (initialOpenMode === 'camera') {
                    void startLiveCamera('environment');
                } else {
                    fileInputRef.current?.click();
                }
            }, 80);
            return () => clearTimeout(t);
        }
    }, [isOpen, initialOpenMode]);

    // Ensure video element receives stream immediately after mounting
    useEffect(() => {
        if (liveCameraOpen && videoRef.current && mediaStreamRef.current && !videoRef.current.srcObject) {
            videoRef.current.srcObject = mediaStreamRef.current;
            void videoRef.current.play().catch(() => {});
            setLiveCameraReady(true);
        }
    }, [liveCameraOpen]);

    // Always clean up camera stream on unmount
    useEffect(() => {
        return () => {
            if (mediaStreamRef.current) {
                mediaStreamRef.current.getTracks().forEach((track) => {
                    try { track.stop(); } catch {}
                });
                mediaStreamRef.current = null;
            }
        };
    }, []);

    if (!isOpen) return null;

    const resetState = () => {
        stopLiveCamera();
        setLiveCameraError('');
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
        setRawOcrText('');
    };

    const captureFromLiveCamera = () => {
        const video = videoRef.current;
        const wrap = videoWrapRef.current;
        const frame = guideFrameRef.current;
        if (!video || !video.videoWidth || !video.videoHeight) {
            setLiveCameraError('تصویر دوربین هنوز آماده نشده است؛ لحظه‌ای صبر کنید.');
            return;
        }

        const vw = video.videoWidth;
        const vh = video.videoHeight;
        let sx = 0;
        let sy = 0;
        let sw = vw;
        let sh = vh;

        // Crop strictly to the visible aligned Sayadi cheque guide frame (exact object-cover math)
        if (wrap && frame) {
            const wr = wrap.getBoundingClientRect();
            const fr = frame.getBoundingClientRect();
            if (wr.width > 0 && wr.height > 0 && fr.width > 0 && fr.height > 0) {
                const videoAspect = vw / vh;
                const wrapAspect = wr.width / wr.height;
                let renderW = wr.width;
                let renderH = wr.height;
                let offsetX = 0;
                let offsetY = 0;
                if (videoAspect > wrapAspect) {
                    renderW = wr.height * videoAspect;
                    offsetX = (wr.width - renderW) / 2;
                } else {
                    renderH = wr.width / videoAspect;
                    offsetY = (wr.height - renderH) / 2;
                }
                const relLeft = (fr.left - wr.left - offsetX) / renderW;
                const relTop = (fr.top - wr.top - offsetY) / renderH;
                const relW = fr.width / renderW;
                const relH = fr.height / renderH;
                sx = Math.max(0, Math.round(relLeft * vw));
                sy = Math.max(0, Math.round(relTop * vh));
                sw = Math.min(vw - sx, Math.max(100, Math.round(relW * vw)));
                sh = Math.min(vh - sy, Math.max(60, Math.round(relH * vh)));
            }
        }

        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(sw, sh, 1));
        const outW = Math.max(1, Math.round(sw * scale));
        const outH = Math.max(1, Math.round(sh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
        const capturedUrl = canvas.toDataURL('image/jpeg', 0.92);

        stopLiveCamera();
        setImageName(`cheque-camera-${Date.now()}.jpg`);
        setImageDataUrl(capturedUrl);
        setAppliedRotationDeg(0);
        setWasAutoCropped(true);
        setHasScanned(false);
        void executeScan(capturedUrl, { skipAutoOrient: true });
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

    /**
     * Pure HTML5 Canvas preprocessing tailored for purple Iranian Sayadi cheques:
     * Uses Red-weighted luminance (0.62*R + 0.30*G + 0.08*B) so lavender/purple
     * security backgrounds fade to white while blue pen handwriting and black
     * printed digits stay crisp and high-contrast across the ENTIRE image.
     */
    const preprocessChequeForOcr = async (
        dataUrl: string,
        mode: 'contrast' | 'ink'
    ): Promise<string> => {
        try {
            const img = new Image();
            await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error('load failed'));
                img.src = dataUrl;
            });
            const maxDim = 1600;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return dataUrl;
            ctx.drawImage(img, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            const d = imgData.data;
            const n = w * h;
            const lum = new Uint8Array(n);
            const hist = new Uint32Array(256);

            for (let i = 0; i < n; i++) {
                const p = i * 4;
                // Red-weighted grayscale suppresses purple paper & darkens blue ink + black print
                const v = Math.min(255, Math.max(0, Math.round(d[p] * 0.62 + d[p + 1] * 0.30 + d[p + 2] * 0.08)));
                lum[i] = v;
                hist[v]++;
            }

            // 2%..96% percentile contrast stretch
            const lowTarget = Math.floor(n * 0.02);
            const highTarget = Math.floor(n * 0.96);
            let acc = 0;
            let pLow = 0;
            let pHigh = 255;
            for (let b = 0; b < 256; b++) {
                acc += hist[b];
                if (acc >= lowTarget) { pLow = b; break; }
            }
            acc = 0;
            for (let b = 255; b >= 0; b--) {
                acc += hist[b];
                if (acc >= n - highTarget) { pHigh = b; break; }
            }
            const span = Math.max(24, pHigh - pLow);

            for (let i = 0; i < n; i++) {
                let v = ((lum[i] - pLow) * 255) / span;
                if (mode === 'ink') {
                    // Push paper cleanly to white and keep dark/medium ink crisp for sparse OCR
                    if (v > 182) v = 255;
                    else if (v < 95) v = 0;
                    else v = ((v - 95) / (182 - 95)) * 255;
                }
                const out = Math.min(255, Math.max(0, Math.round(v)));
                const p = i * 4;
                d[p] = out;
                d[p + 1] = out;
                d[p + 2] = out;
                d[p + 3] = 255;
            }
            ctx.putImageData(imgData, 0, 0);
            return canvas.toDataURL('image/png');
        } catch {
            return dataUrl;
        }
    };

    const runSingleTesseractPass = async (
        inputUrl: string,
        langs: string | string[],
        psm = '11'
    ): Promise<string> => {
        const tesseractMod: any = await import('tesseract.js');
        const createWorker = tesseractMod.createWorker || tesseractMod.default?.createWorker;
        if (!createWorker) return '';
        let worker: any = null;
        try {
            worker = await createWorker(langs);
            if (typeof worker.setParameters === 'function') {
                await worker.setParameters({
                    tessedit_pageseg_mode: psm,
                    preserve_interword_spaces: '1'
                }).catch(() => {});
            }
            const res = await worker.recognize(inputUrl);
            return String(res?.data?.text || '');
        } finally {
            if (worker) await worker.terminate().catch(() => {});
        }
    };

    const runClientTesseractVisualOcr = async (
        dataUrl: string,
        opts: { multiPass?: boolean } = {}
    ): Promise<string> => {
        const chunks: string[] = [];
        try {
            const contrastUrl = await preprocessChequeForOcr(dataUrl, 'contrast');
            // Pass 1: Persian + English sparse full-image OCR (falls back gracefully to 'eng' if 'fas' unavailable)
            let pass1 = '';
            try {
                pass1 = await runSingleTesseractPass(contrastUrl, ['fas', 'eng'], '11');
            } catch {
                pass1 = await runSingleTesseractPass(contrastUrl, 'eng', '11');
            }
            if (pass1.trim()) chunks.push(pass1.trim());

            // Pass 2 (full scan on upright image): high-contrast ink image + Latin/digits pass for IBAN, serial, Sayadi & amount
            if (opts.multiPass) {
                const inkUrl = await preprocessChequeForOcr(dataUrl, 'ink');
                const pass2 = await runSingleTesseractPass(inkUrl, 'eng', '11').catch(() => '');
                if (pass2.trim()) chunks.push(pass2.trim());
                // Also run automatic-layout pass on contrast image so grouped lines stay intact
                const pass3 = await runSingleTesseractPass(contrastUrl, 'eng', '6').catch(() => '');
                if (pass3.trim()) chunks.push(pass3.trim());
            }
        } catch {
            // fallback empty string; server TinyOCR / validation still proceeds
        }
        // Deduplicate identical lines while preserving order
        const seen = new Set<string>();
        const merged: string[] = [];
        for (const line of chunks.join('\n').split(/\r?\n/)) {
            const clean = line.trim();
            if (!clean || seen.has(clean)) continue;
            seen.add(clean);
            merged.push(clean);
        }
        return merged.join('\n');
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
                    useLocalTesseract
                        ? (candUrl) => runClientTesseractVisualOcr(candUrl, { multiPass: false })
                        : undefined,
                    (label) => setScanStep(label)
                );
                workingUrl = oriented.dataUrl;
                clientOcrText = oriented.ocrText;
                setImageDataUrl(workingUrl);
                setAppliedRotationDeg(oriented.appliedRotationDeg);
                setWasAutoCropped(oriented.croppedPurple);
            }

            if (useLocalTesseract) {
                setScanStep('در حال اسکن کامل کل عکس (فارسی + انگلیسی + اعداد)...');
                const deepText = await runClientTesseractVisualOcr(workingUrl, { multiPass: true });
                if (deepText.trim()) {
                    clientOcrText = clientOcrText
                        ? `${deepText}\n${clientOcrText}`
                        : deepText;
                }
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
            setRawOcrText(String(finalRes.rawText || clientOcrText || ''));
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
                                اسکن کامل کل عکس (بدون وابستگی به کادر ثابت) + تشخیص خودکار زاویه + ضمیمه خودکار به ردیف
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
                                    onClick={() => void startLiveCamera('environment')}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white flex items-center gap-1.5"
                                >
                                    <Camera className="w-3.5 h-3.5" />
                                    دوربین درون‌برنامه‌ای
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
                                            title="نمایش یا پنهان‌سازی کادرهای راهنمای تقریبی (اسکن همیشه از کل عکس انجام می‌شود)"
                                        >
                                            {showZones ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                            {showZones ? 'مخفی راهنما' : 'راهنمای تقریبی'}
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
                                        onClick={() => void startLiveCamera('environment')}
                                        className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <Camera className="w-4 h-4" />
                                        باز کردن دوربین با کادر راهنما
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

                        {/* Fullscreen In-App Live Camera Viewfinder with Calibrated Sayadi Cheque Guide Boxes */}
                        {liveCameraOpen && (
                            <div
                                className="fixed inset-0 z-[10090] bg-black flex flex-col justify-between"
                                dir="rtl"
                                role="dialog"
                                aria-modal="true"
                                aria-label="دوربین زنده اسکن چک صیادی"
                            >
                                {/* Top Controls Bar */}
                                <div className="relative z-20 px-4 py-3 bg-gradient-to-b from-black/80 to-transparent flex items-center justify-between gap-2 text-white">
                                    <div className="min-w-0">
                                        <div className="text-sm font-bold truncate">اسکن زنده چک صیادی</div>
                                        <div className="text-[11px] text-white/80">
                                            شماره چک، شناسه صیادی، تاریخ و مبلغ را داخل کادرهای پررنگ تنظیم کنید
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => setLiveGuidesVisible((v) => !v)}
                                            className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white"
                                            title="نمایش یا پنهان‌سازی کادرهای راهنما"
                                        >
                                            {liveGuidesVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                                        </button>
                                        {torchSupported && (
                                            <button
                                                type="button"
                                                onClick={() => void toggleTorch()}
                                                className={`p-2 rounded-full text-white ${torchOn ? 'bg-amber-500' : 'bg-white/15 hover:bg-white/25'}`}
                                                title="چراغ قوه"
                                            >
                                                {torchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => void startLiveCamera(facingMode === 'environment' ? 'user' : 'environment')}
                                            className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white"
                                            title="تعویض دوربین"
                                        >
                                            <SwitchCamera className="w-4 h-4" />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => { stopLiveCamera(); setLiveCameraError(''); }}
                                            className="p-2 rounded-full bg-white/15 hover:bg-white/25 text-white"
                                            aria-label="بستن دوربین"
                                        >
                                            <X className="w-5 h-5" />
                                        </button>
                                    </div>
                                </div>

                                {/* Live Video + Alignment Overlay */}
                                <div ref={videoWrapRef} className="relative flex-1 overflow-hidden flex items-center justify-center bg-black">
                                    <video
                                        ref={videoRef}
                                        autoPlay
                                        playsInline
                                        muted
                                        className="absolute inset-0 w-full h-full object-cover"
                                    />

                                    {liveCameraError ? (
                                        <div className="relative z-20 m-4 max-w-sm rounded-xl bg-slate-900/95 border border-white/15 p-5 text-center text-white space-y-3">
                                            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
                                            <p className="text-xs leading-relaxed text-white/90">{liveCameraError}</p>
                                            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        stopLiveCamera();
                                                        cameraInputRef.current?.click();
                                                    }}
                                                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white"
                                                >
                                                    دوربین سیستم گوشی
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        stopLiveCamera();
                                                        fileInputRef.current?.click();
                                                    }}
                                                    className="px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium text-white"
                                                >
                                                    انتخاب فایل عکس
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="relative z-10 w-[94vw] max-w-3xl aspect-[2/1] pointer-events-none">
                                            {/* Outer translucent cheque border with darkened surround */}
                                            <div
                                                ref={guideFrameRef}
                                                className="absolute inset-0 rounded-xl border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.52)]"
                                            >
                                                {/* Corner L-brackets for crisp alignment */}
                                                <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-emerald-300 rounded-tr-xl" />
                                                <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-emerald-300 rounded-tl-xl" />
                                                <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-emerald-300 rounded-br-xl" />
                                                <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-emerald-300 rounded-bl-xl" />

                                                {liveGuidesVisible && zones.map((zone) => {
                                                    const isPriority = zone.priority === 1;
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
                                                            className={`absolute rounded ${
                                                                isPriority
                                                                    ? 'border-2 border-amber-300/95 bg-amber-300/10'
                                                                    : isQr
                                                                    ? 'border border-dashed border-white/55 bg-black/15'
                                                                    : 'border border-dashed border-emerald-300/60 bg-emerald-300/5'
                                                            }`}
                                                        >
                                                            <span
                                                                className={`absolute -top-4 right-0 px-1 py-[1px] text-[9px] sm:text-[10px] font-bold rounded whitespace-nowrap shadow ${
                                                                    isPriority
                                                                        ? 'bg-amber-400 text-slate-950'
                                                                        : isQr
                                                                        ? 'bg-slate-800/85 text-white'
                                                                        : 'bg-emerald-800/85 text-emerald-50'
                                                                }`}
                                                            >
                                                                {zone.label}
                                                            </span>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Bottom Shutter Bar */}
                                <div className="relative z-20 px-6 py-4 bg-gradient-to-t from-black/85 to-transparent flex items-center justify-between gap-4 text-white">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            stopLiveCamera();
                                            fileInputRef.current?.click();
                                        }}
                                        className="px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium flex items-center gap-1.5"
                                    >
                                        <Upload className="w-4 h-4" />
                                        گالری
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!liveCameraReady || Boolean(liveCameraError)}
                                        onClick={captureFromLiveCamera}
                                        className="w-16 h-16 rounded-full border-4 border-white bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 flex items-center justify-center shadow-lg active:scale-95 transition"
                                        aria-label="ثبت عکس چک و اسکن درجا"
                                        title="ثبت عکس و اسکن درجا"
                                    >
                                        <Camera className="w-7 h-7 text-white" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            stopLiveCamera();
                                            cameraInputRef.current?.click();
                                        }}
                                        className="px-3 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-medium"
                                    >
                                        دوربین سیستم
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
                                    OCR محلی تمام‌صفحه (فارسی + انگلیسی + اعداد)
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

                        {hasScanned && (
                            <details className="pt-2 border-t border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
                                <summary className="cursor-pointer font-medium hover:text-slate-900 dark:hover:text-slate-100 select-none">
                                    مشاهده متن خام خوانده‌شده از کل عکس
                                </summary>
                                <pre
                                    dir="auto"
                                    className="mt-2 p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 max-h-36 overflow-y-auto whitespace-pre-wrap break-words font-sans text-[11px] leading-relaxed"
                                >
                                    {rawOcrText.trim() || 'متنی توسط موتور محلی استخراج نشد (لطفاً کیفیت نور عکس را بررسی کنید یا بسته TinyOCR را نصب نمایید).'}
                                </pre>
                            </details>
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
