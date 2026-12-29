/**
 * Client-side 100% offline Sayadi purple cheque orientation, perspective-bounds
 * crop, and upright-angle detection utility.
 *
 * Works identically across Desktop Web, Mobile Web, and Android WebView using
 * pure HTML5 Canvas — zero cloud APIs or external dependencies.
 */

export interface AutoOrientResult {
    dataUrl: string;
    appliedRotationDeg: number; // 0 | 90 | 180 | 270
    croppedPurple: boolean;
    ocrText: string;
    score: number;
}

const toAsciiDigits = (s: string) =>
    String(s || '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('تصویر چک قابل خواندن نیست.'));
        img.src = dataUrl;
    });
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    return [h, s, max];
}

/**
 * Rotates an image data URL by a right angle (0, 90, 180, 270) and caps its
 * longest dimension to `maxDim` pixels for fast, crisp mobile/desktop OCR.
 */
export async function rotateImageDataUrl(
    dataUrl: string,
    degrees: number,
    maxDim = 1600,
    quality = 0.88
): Promise<string> {
    const normDeg = ((Math.round(degrees / 90) * 90) % 360 + 360) % 360;
    const img = await loadImage(dataUrl);
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const sw = Math.max(1, Math.round(img.width * scale));
    const sh = Math.max(1, Math.round(img.height * scale));

    const swap = normDeg === 90 || normDeg === 270;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? sh : sw;
    canvas.height = swap ? sw : sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((normDeg * Math.PI) / 180);
    ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
    return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Compresses an upright cheque photo for attaching directly to a receipt row
 * while keeping printed digits and handwriting legible.
 */
export async function compressImageForAttachment(
    dataUrl: string,
    maxDim = 1280,
    quality = 0.82
): Promise<{ dataUrl: string; approxBytes: number }> {
    const out = await rotateImageDataUrl(dataUrl, 0, maxDim, quality);
    const base64Part = out.includes(',') ? out.slice(out.indexOf(',') + 1) : out;
    const approxBytes = Math.round((base64Part.length * 3) / 4);
    return { dataUrl: out, approxBytes };
}

/**
 * Detects the purple/violet Sayadi cheque rectangle inside a camera photo
 * and trims excessive table/desk margins. Returns null if no clear cheque
 * area is isolated (so we never destructively crop a clean scan).
 */
export async function detectAndCropPurpleCheque(dataUrl: string): Promise<{
    dataUrl: string;
    cropped: boolean;
}> {
    try {
        const img = await loadImage(dataUrl);
        const probeMax = 360;
        const scale = Math.min(1, probeMax / Math.max(img.width, img.height, 1));
        const pw = Math.max(16, Math.round(img.width * scale));
        const ph = Math.max(16, Math.round(img.height * scale));

        const probeCanvas = document.createElement('canvas');
        probeCanvas.width = pw;
        probeCanvas.height = ph;
        const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
        if (!pCtx) return { dataUrl, cropped: false };
        pCtx.drawImage(img, 0, 0, pw, ph);
        const { data } = pCtx.getImageData(0, 0, pw, ph);

        let purpleCount = 0;
        const rowHits = new Int32Array(ph);
        const colHits = new Int32Array(pw);

        for (let y = 0; y < ph; y++) {
            for (let x = 0; x < pw; x++) {
                const idx = (y * pw + x) * 4;
                const [h, s, v] = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
                // Purple/lavender Sayadi security background
                if (h >= 245 && h <= 325 && s >= 0.08 && v >= 0.42) {
                    purpleCount++;
                    rowHits[y]++;
                    colHits[x]++;
                }
            }
        }

        const totalPx = pw * ph;
        const purpleRatio = purpleCount / totalPx;
        if (purpleRatio < 0.08) {
            return { dataUrl, cropped: false };
        }

        // Find tight bounding box ignoring sparse 1-2% noise pixels
        const minRowHits = Math.max(4, Math.round(pw * 0.06));
        const minColHits = Math.max(4, Math.round(ph * 0.06));
        let top = 0;
        let bottom = ph - 1;
        let left = 0;
        let right = pw - 1;
        while (top < ph - 1 && rowHits[top] < minRowHits) top++;
        while (bottom > top && rowHits[bottom] < minRowHits) bottom--;
        while (left < pw - 1 && colHits[left] < minColHits) left++;
        while (right > left && colHits[right] < minColHits) right--;

        const boxW = right - left + 1;
        const boxH = bottom - top + 1;
        const areaRatio = (boxW * boxH) / totalPx;

        // Only crop if the cheque is meaningfully smaller than the photo (background margins present)
        if (areaRatio < 0.18 || areaRatio > 0.90) {
            return { dataUrl, cropped: false };
        }

        const padX = Math.round(boxW * 0.03);
        const padY = Math.round(boxH * 0.04);
        const sx = Math.max(0, Math.round((left - padX) / scale));
        const sy = Math.max(0, Math.round((top - padY) / scale));
        const sw = Math.min(img.width - sx, Math.round((boxW + padX * 2) / scale));
        const sh = Math.min(img.height - sy, Math.round((boxH + padY * 2) / scale));

        const outCanvas = document.createElement('canvas');
        outCanvas.width = Math.max(1, sw);
        outCanvas.height = Math.max(1, sh);
        const oCtx = outCanvas.getContext('2d');
        if (!oCtx) return { dataUrl, cropped: false };
        oCtx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        return { dataUrl: outCanvas.toDataURL('image/jpeg', 0.90), cropped: true };
    } catch {
        return { dataUrl, cropped: false };
    }
}

/**
 * Estimates whether a landscape purple Sayadi cheque is upright (positive)
 * vs upside-down (negative) by checking dark-ink anchor density:
 *   - Upright: high dark contrast in top-left (QR + Sayadi box) and bottom-right (IBAN/signature)
 *   - Upside-down: those dense dark zones flip into bottom-right / top-left inversely.
 */
async function computeSayadiCornerAnchorScore(dataUrl: string): Promise<number> {
    try {
        const img = await loadImage(dataUrl);
        const w = 240;
        const h = Math.max(80, Math.round((img.height / Math.max(img.width, 1)) * w));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return 0;
        ctx.drawImage(img, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);

        const darkDensity = (x0: number, y0: number, x1: number, y1: number) => {
            let dark = 0;
            let count = 0;
            const lx0 = Math.max(0, Math.floor(x0 * w));
            const ly0 = Math.max(0, Math.floor(y0 * h));
            const lx1 = Math.min(w, Math.floor(x1 * w));
            const ly1 = Math.min(h, Math.floor(y1 * h));
            for (let y = ly0; y < ly1; y++) {
                for (let x = lx0; x < lx1; x++) {
                    const idx = (y * w + x) * 4;
                    const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
                    if (lum < 115) dark++;
                    count++;
                }
            }
            return count > 0 ? dark / count : 0;
        };

        // Top-left QR + serial + Sayadi ID block is characteristically denser than bottom-left corner
        const tl = darkDensity(0.02, 0.06, 0.18, 0.36);
        const bl = darkDensity(0.02, 0.64, 0.18, 0.94);
        // Header bank emblem band (top-center) tends to be darker/more structured than blank bottom-center
        const tc = darkDensity(0.32, 0.02, 0.68, 0.20);
        const bc = darkDensity(0.32, 0.80, 0.68, 0.98);
        return (tl - bl) * 6 + (tc - bc) * 2;
    } catch {
        return 0;
    }
}

/**
 * Scores OCR text extracted from a candidate rotation of a Sayadi cheque.
 * Strong structural matches (16-digit Sayadi ID, IBAN, Jalali date, serial)
 * dominate so upright orientation wins unambiguously.
 */
export function scoreChequeOcrText(rawText: string): number {
    const t = toAsciiDigits(rawText || '');
    if (!t.trim()) return 0;
    let score = 0;

    if (
        /\b\d{16}\b/.test(t) ||
        /\b\d{4}[-\s]\d{4}[-\s]\d{4}[-\s]\d{4}\b/.test(t) ||
        /\b\d{5,8}[-\s]\d{8,11}\b/.test(t)
    ) score += 60;
    if (/(?:IR|1R|lR)\s*\d{2}(?:[-\s]?\d{4}){5}[-\s]?\d{2}/i.test(t)) score += 45;
    if (/\b1[34]\d{2}\s*[\/\\.\-\s]\s*(?:0?[1-9]|1[0-2])\s*[\/\\.\-\s]\s*(?:0?[1-9]|[12]\d|3[01])\b/.test(t)) score += 35;
    if (/\b\d{3,7}\s*[\/\\|]\s*\d{4,8}\b/.test(t)) score += 25;
    if (/[#\*]\s*[\d,.\s\/]{6,20}\s*[#\*]?/.test(t) || /\b\d{1,3}(?:[,./]\d{3}){2,4}\b/.test(t)) score += 20;
    if (/\bIR\b/i.test(t)) score += 10;

    const kwMatches = t.match(/صیادی|صیاد|مبلغ|ریال|تاریخ|بانک|شبا|حساب|چک|بابت|دریافت/g);
    if (kwMatches) score += kwMatches.length * 10;

    const digits = (t.match(/\d/g) || []).length;
    score += Math.min(25, Math.floor(digits / 2));
    return score;
}

/**
 * Automatically crops purple cheque borders, turns portrait shots landscape,
 * evaluates upright vs upside-down (0° vs 180°, or 90° vs 270°) using both
 * Sayadi corner-anchor geometry and optional fast local OCR scoring, and
 * returns the best upright image + OCR text.
 */
export async function autoOrientChequeVisual(
    rawDataUrl: string,
    runFastOcr?: (candidateDataUrl: string) => Promise<string>,
    onProgress?: (label: string) => void
): Promise<AutoOrientResult> {
    onProgress?.('در حال تشخیص کادر بنفش و صاف‌سازی تصویر چک...');
    const croppedRes = await detectAndCropPurpleCheque(rawDataUrl);
    const img = await loadImage(croppedRes.dataUrl);

    // Sayadi cheques are landscape (~2:1). If shot vertically on a phone, test 90° and 270°.
    const candidateAngles = img.height > img.width * 1.05 ? [90, 270] : [0, 180];

    let best: AutoOrientResult = {
        dataUrl: await rotateImageDataUrl(croppedRes.dataUrl, candidateAngles[0]),
        appliedRotationDeg: candidateAngles[0],
        croppedPurple: croppedRes.cropped,
        ocrText: '',
        score: -999
    };

    for (let i = 0; i < candidateAngles.length; i++) {
        const angle = candidateAngles[i];
        const candidateUrl = await rotateImageDataUrl(croppedRes.dataUrl, angle);
        const anchorScore = await computeSayadiCornerAnchorScore(candidateUrl);
        let ocrText = '';
        let textScore = 0;
        if (runFastOcr) {
            onProgress?.(
                i === 0
                    ? `در حال بررسی جهت تصویر (${angle}°) و خواندن متن...`
                    : `در حال تطبیق زاویه برعکس (${angle}°) برای دقت بیشتر...`
            );
            ocrText = await runFastOcr(candidateUrl);
            textScore = scoreChequeOcrText(ocrText);
        }
        const totalScore = textScore + anchorScore;
        if (totalScore > best.score) {
            best = {
                dataUrl: candidateUrl,
                appliedRotationDeg: angle,
                croppedPurple: croppedRes.cropped,
                ocrText,
                score: totalScore
            };
        }
        // Short-circuit if the very first angle already read a crisp full cheque (Sayadi + date/IBAN)!
        if (i === 0 && textScore >= 95) {
            break;
        }
    }

    return best;
}
