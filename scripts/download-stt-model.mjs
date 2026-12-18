#!/usr/bin/env node
/**
 * Downloads the official offline Persian Vosk STT model (vosk-model-small-fa-0.42, ~47 MB)
 * into ./models/stt/vosk-model-small-fa-0.42 with strict zip path-traversal confinement.
 *
 * Usage:
 *   npm run stt:download
 *   node scripts/download-stt-model.mjs
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';
import AdmZip from 'adm-zip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MODELS_ROOT = path.join(ROOT_DIR, 'models', 'stt');

export const DEFAULT_MODEL_NAME = 'vosk-model-small-fa-0.42';
export const DEFAULT_MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-small-fa-0.42.zip';
const ALLOWED_MODEL_HOSTS = new Set(['alphacephei.com', 'www.alphacephei.com']);
const MAX_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB safety cap
const MAX_EXTRACTED_BYTES = 600 * 1024 * 1024; // 600 MB zip-bomb safety cap

function isConfined(baseDir, targetPath) {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(targetPath);
    return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function safeExtractZip(zipPath, destDir) {
    const zip = new AdmZip(zipPath);
    const entries = zip.getEntries();
    let totalBytes = 0;

    for (const entry of entries) {
        const entryName = String(entry.entryName || '').replace(/\\/g, '/');
        if (!entryName || entryName.startsWith('/') || /^[a-zA-Z]:/.test(entryName)) {
            throw new Error('Unsafe archive entry path detected');
        }
        const segments = entryName.split('/');
        if (segments.some(seg => seg === '..')) {
            throw new Error('Archive path traversal entry detected');
        }
        const targetPath = path.resolve(destDir, entryName);
        if (!isConfined(destDir, targetPath)) {
            throw new Error('Archive entry escaped target directory');
        }
        if (entry.isDirectory) {
            fs.mkdirSync(targetPath, { recursive: true });
            continue;
        }
        const uncompressed = Number(entry.header?.size || 0);
        totalBytes += uncompressed;
        if (totalBytes > MAX_EXTRACTED_BYTES) {
            throw new Error('Archive exceeds maximum extracted size limit');
        }
        const data = entry.getData();
        if (data.length > MAX_EXTRACTED_BYTES) {
            throw new Error('Archive entry exceeds size limit');
        }
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, data);
    }
}

export async function downloadModel({ modelUrl = DEFAULT_MODEL_URL, targetRoot = MODELS_ROOT, onProgress } = {}) {
    const parsedUrl = new URL(modelUrl);
    if (parsedUrl.protocol !== 'https:' || !ALLOWED_MODEL_HOSTS.has(parsedUrl.hostname)) {
        throw new Error('آدرس دانلود مدل در لیست مجاز نیست.');
    }

    fs.mkdirSync(targetRoot, { recursive: true });
    const targetDir = path.join(targetRoot, DEFAULT_MODEL_NAME);
    if (fs.existsSync(path.join(targetDir, 'am')) || fs.existsSync(path.join(targetDir, 'conf'))) {
        return { success: true, alreadyExists: true, modelDir: targetDir, modelName: DEFAULT_MODEL_NAME };
    }

    const tmpZip = path.join(os.tmpdir(), `delkam-stt-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
    try {
        if (typeof onProgress === 'function') onProgress('در حال اتصال به مخزن رسمی مدل فارسی...');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 180000);
        let response;
        try {
            response = await fetch(parsedUrl.toString(), {
                signal: controller.signal,
                redirect: 'follow',
                headers: { 'User-Agent': 'Delkam-Offline-STT-Installer/1.0' }
            });
        } finally {
            clearTimeout(timeout);
        }

        if (!response.ok) {
            throw new Error(`خطا در دانلود مدل (کد وضعیت: ${response.status})`);
        }
        const finalUrl = new URL(response.url || parsedUrl.toString());
        if (finalUrl.protocol !== 'https:' || !ALLOWED_MODEL_HOSTS.has(finalUrl.hostname)) {
            throw new Error('تغییر مسیر دانلود به دامنه غیرمجاز مسدود شد.');
        }

        const contentLen = Number(response.headers.get('content-length') || 0);
        if (contentLen > MAX_ZIP_BYTES) {
            throw new Error('حجم فایل مدل بیش از حد مجاز است.');
        }

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        if (buffer.length === 0 || buffer.length > MAX_ZIP_BYTES) {
            throw new Error('فایل دانلود شده نامعتبر یا بیش از حد بزرگ است.');
        }

        fs.writeFileSync(tmpZip, buffer);
        if (typeof onProgress === 'function') onProgress('در حال استخراج ایمن فایل‌های مدل...');
        safeExtractZip(tmpZip, targetRoot);

        if (!fs.existsSync(targetDir)) {
            throw new Error('ساختار پوشه مدل پس از استخراج یافت نشد.');
        }

        return {
            success: true,
            alreadyExists: false,
            modelDir: targetDir,
            modelName: DEFAULT_MODEL_NAME,
            sizeBytes: buffer.length
        };
    } finally {
        try {
            if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
        } catch {
            // ignore cleanup errors
        }
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    console.log(`[STT Installer] Downloading ${DEFAULT_MODEL_NAME} into ${MODELS_ROOT} ...`);
    downloadModel({
        onProgress: (msg) => console.log(`[STT Installer] ${msg}`)
    })
        .then((res) => {
            if (res.alreadyExists) {
                console.log(`[STT Installer] Model already installed at ${res.modelDir}`);
            } else {
                const mb = (res.sizeBytes / (1024 * 1024)).toFixed(1);
                console.log(`[STT Installer] Done (${mb} MB). Installed at ${res.modelDir}`);
                console.log(`[STT Installer] Next step (once): pip install vosk`);
            }
        })
        .catch((err) => {
            console.error('[STT Installer] Failed:', err?.message || err);
            process.exit(1);
        });
}
