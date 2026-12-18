#!/usr/bin/env node
/**
 * Downloads the official offline Persian Vosk STT model (vosk-model-small-fa-0.42, ~47 MB)
 * into ./models/stt/vosk-model-small-fa-0.42 with strict zip path-traversal confinement.
 *
 * Usage:
 *   npm run stt:download
 *   node scripts/download-stt-model.mjs --auto --with-pip
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import AdmZip from 'adm-zip';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MODELS_ROOT = path.join(ROOT_DIR, 'models', 'stt');

export const DEFAULT_MODEL_NAME = 'vosk-model-small-fa-0.42';
export const DEFAULT_MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-small-fa-0.42.zip';
const ALLOWED_MODEL_HOSTS = new Set(['alphacephei.com', 'www.alphacephei.com']);
const MAX_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB safety cap
const MAX_EXTRACTED_BYTES = 600 * 1024 * 1024; // 600 MB zip-bomb safety cap

function loadDotEnvIfPresent() {
    try {
        const envPath = path.join(ROOT_DIR, '.env');
        if (!fs.existsSync(envPath)) return;
        const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const eq = line.indexOf('=');
            if (eq <= 0) continue;
            const key = line.slice(0, eq).trim();
            const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
            if (key && process.env[key] === undefined) {
                process.env[key] = val;
            }
        }
    } catch {
        // ignore .env read errors
    }
}

async function configureProxyIfNeeded() {
    const proxyUrl = process.env.PROXY_URL || process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
    if (!proxyUrl) return;
    try {
        const { setGlobalDispatcher, ProxyAgent } = await import('undici');
        setGlobalDispatcher(new ProxyAgent(proxyUrl));
    } catch {
        // keep default dispatcher if undici proxy cannot be initialized
    }
}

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

export function isModelInstalled(targetRoot = MODELS_ROOT) {
    const targetDir = path.join(targetRoot, DEFAULT_MODEL_NAME);
    return fs.existsSync(path.join(targetDir, 'am')) || fs.existsSync(path.join(targetDir, 'conf'));
}

export async function downloadModel({ modelUrl = DEFAULT_MODEL_URL, targetRoot = MODELS_ROOT, onProgress, autoMode = false } = {}) {
    const parsedUrl = new URL(modelUrl);
    if (parsedUrl.protocol !== 'https:' || !ALLOWED_MODEL_HOSTS.has(parsedUrl.hostname)) {
        throw new Error('آدرس دانلود مدل در لیست مجاز نیست.');
    }

    fs.mkdirSync(targetRoot, { recursive: true });
    const targetDir = path.join(targetRoot, DEFAULT_MODEL_NAME);
    if (isModelInstalled(targetRoot)) {
        return { success: true, alreadyExists: true, modelDir: targetDir, modelName: DEFAULT_MODEL_NAME };
    }

    await configureProxyIfNeeded();

    const tmpZip = path.join(os.tmpdir(), `delkam-stt-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
    try {
        if (typeof onProgress === 'function') onProgress('در حال اتصال به مخزن رسمی مدل فارسی...');
        const controller = new AbortController();
        const timeoutMs = autoMode ? 25000 : 180000;
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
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

async function detectPythonCmd() {
    for (const cmd of ['python3', 'python']) {
        try {
            await execFileAsync(cmd, ['--version'], { timeout: 5000, windowsHide: true });
            return cmd;
        } catch {
            // try next
        }
    }
    return null;
}

async function ensurePythonVoskInstalled(onProgress) {
    const pythonCmd = await detectPythonCmd();
    if (!pythonCmd) {
        if (typeof onProgress === 'function') {
            onProgress('[NOTE] Python not found on PATH. Install Python 3 and run: pip install vosk');
        }
        return { installed: false, reason: 'no-python' };
    }

    try {
        await execFileAsync(pythonCmd, ['-c', 'import vosk'], { timeout: 6000, windowsHide: true });
        if (typeof onProgress === 'function') {
            onProgress(`[OK] Python package "vosk" is already installed (${pythonCmd}).`);
        }
        return { installed: true, alreadyExists: true };
    } catch {
        // continue to pip install
    }

    const pipCacheDir = path.join(ROOT_DIR, '.cache', 'pip');
    try { fs.mkdirSync(pipCacheDir, { recursive: true }); } catch {}

    if (typeof onProgress === 'function') {
        onProgress(`[STT Installer] Installing Python package "vosk" via ${pythonCmd}...`);
    }
    await execFileAsync(pythonCmd, [
        '-m', 'pip', 'install',
        '--no-input',
        '--disable-pip-version-check',
        '--retries', '1',
        '--timeout', '15',
        '--quiet',
        'vosk'
    ], {
        timeout: 60_000,
        windowsHide: true,
        env: { ...process.env, PIP_CACHE_DIR: pipCacheDir }
    });

    if (typeof onProgress === 'function') {
        onProgress('[OK] Python package "vosk" installed successfully.');
    }
    return { installed: true, alreadyExists: false };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    loadDotEnvIfPresent();
    const args = new Set(process.argv.slice(2));
    const isAuto = args.has('--auto');
    const withPip = args.has('--with-pip');

    if (isAuto && String(process.env.STT_AUTO_DOWNLOAD || '').toLowerCase() === 'false') {
        console.log('[STT Installer] Auto-download disabled via STT_AUTO_DOWNLOAD=false.');
        process.exit(0);
    }

    (async () => {
        if (isModelInstalled(MODELS_ROOT)) {
            console.log(`[STT Installer] Persian offline model already installed at ${path.join(MODELS_ROOT, DEFAULT_MODEL_NAME)}`);
        } else {
            console.log(`[STT Installer] Downloading ${DEFAULT_MODEL_NAME} (~47 MB) into ${MODELS_ROOT} ...`);
            try {
                const res = await downloadModel({
                    autoMode: isAuto,
                    onProgress: (msg) => console.log(`[STT Installer] ${msg}`)
                });
                if (!res.alreadyExists && res.sizeBytes) {
                    const mb = (res.sizeBytes / (1024 * 1024)).toFixed(1);
                    console.log(`[STT Installer] Done (${mb} MB). Installed at ${res.modelDir}`);
                }
            } catch (err) {
                if (isAuto) {
                    console.warn(`[STT Installer] [NOTE] Could not auto-download model (offline or blocked): ${err?.message || err}`);
                    console.warn('[STT Installer] Continuing update safely. Retry later via Settings or: npm run stt:download');
                } else {
                    throw err;
                }
            }
        }

        if (withPip) {
            try {
                await ensurePythonVoskInstalled((msg) => console.log(msg));
            } catch (pipErr) {
                if (isAuto) {
                    console.warn(`[STT Installer] [NOTE] Could not auto-install python "vosk" package: ${pipErr?.message || pipErr}`);
                    console.warn('[STT Installer] Continuing update safely. You can install it later with: pip install vosk');
                } else {
                    throw pipErr;
                }
            }
        }
    })().catch((err) => {
        console.error('[STT Installer] Failed:', err?.message || err);
        process.exit(1);
    });
}
