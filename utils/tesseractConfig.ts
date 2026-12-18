import { Capacitor } from '@capacitor/core';
import { getServerHost } from '../services/apiService';

/**
 * Returns Tesseract OCR asset paths.
 * - On Web / Desktop Server / Intranet: uses local bundled `/tesseract` (100% offline).
 * - On Native Android (Capacitor): loads from the organization's own server host
 *   (e.g. https://dlkam.ir/tesseract) to avoid bloating the APK/AAB by ~47 MB.
 */
export function getTesseractConfig() {
  let base = '';
  try {
    if (typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform()) {
      const host = String(getServerHost() || '').trim().replace(/\/+$/, '');
      if (host && /^https?:\/\//i.test(host)) {
        base = host;
      } else {
        base = 'https://dlkam.ir';
      }
    }
  } catch {
    base = '';
  }

  return {
    workerPath: `${base}/tesseract/worker.min.js`,
    corePath: `${base}/tesseract`,
    langPath: `${base}/tesseract/lang-data`,
    gzip: true
  };
}
