/**
 * Automatically detects and installs delkam-tinyocr-fa.zip into models/ocr/tinyocr/
 * during Windows Blue-Green updates or manual CLI runs.
 * Safe no-op (exit 0) if no bundle ZIP is present yet.
 */
import * as offlineOcr from '../backend/offline-ocr-service.js';

const force = process.argv.includes('--force');

try {
    const res = offlineOcr.autoInstallTinyOcrBundleIfPresent({ force });
    if (!res.found) {
        console.log('[TinyOCR Auto-Install] No delkam-tinyocr-fa.zip found yet (drop it in models/ocr/delkam-tinyocr-fa.zip or upload in Settings).');
    } else if (res.alreadyInstalled) {
        console.log(`[TinyOCR Auto-Install] Already up to date (v${res.bundle?.version || '?'}, ${res.bundle?.totalSizeMB || 0} MB) from ${res.zipPath}.`);
    } else if (res.installed) {
        const styleCount = res.bundle?.styleProfile?.analyzedImages ?? 0;
        console.log(`[TinyOCR Auto-Install] Installed v${res.bundle?.version || '?'} (${res.bundle?.totalSizeMB || 0} MB, style images: ${styleCount}) from ${res.zipPath}.`);
    }
    process.exit(0);
} catch (err) {
    console.warn(`[TinyOCR Auto-Install] Warning: ${err?.message || err}`);
    process.exit(0);
}
