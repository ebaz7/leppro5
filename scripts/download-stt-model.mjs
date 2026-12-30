#!/usr/bin/env node
/**
 * Downloads the official offline Persian Vosk STT model (vosk-model-small-fa-0.42, ~47 MB)
 * into ./models/stt/vosk-model-small-fa-0.42 and installs the Python `vosk` package
 * locally into ./models/stt/pydeps (accessible to both CLI and Windows Services).
 *
 * On Windows servers without a working 64-bit Python 3 (or when system Python lacks
 * compatible wheels), automatically bootstraps the official lightweight 64-bit
 * Windows Embeddable Python 3.11 inside ./models/stt/python-embed/.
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
import { Readable } from 'stream';
import zlib from 'zlib';
import AdmZip from 'adm-zip';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const MODELS_ROOT = path.join(ROOT_DIR, 'models', 'stt');
export const PYDEPS_DIR = path.join(MODELS_ROOT, 'pydeps');
export const VENV_DIR = path.join(MODELS_ROOT, 'venv');
export const EMBED_PYTHON_DIR = path.join(MODELS_ROOT, 'python-embed');
export const FFMPEG_BIN_DIR = path.join(MODELS_ROOT, 'bin');
export const LOCAL_FFMPEG_PATH = path.join(FFMPEG_BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
export const PIP_CACHE_DIR = path.join(ROOT_DIR, '.cache', 'pip');

export const TINYASR_MODEL_NAME = 'tinyasr-fa';
export const TINYASR_DIR = path.join(MODELS_ROOT, 'tinyasr');
export const TINYASR_WASM_URL = 'https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr.wasm';
export const TINYASR_FA_MODEL_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/fa.tzf.gz?download=true';
export const TINYASR_VAD_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz?download=true';
export const TINYASR_PARA_URL = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tinypar.tpar.gz?download=true';

export const DEFAULT_MODEL_NAME = 'vosk-model-small-fa-0.42';
export const DEFAULT_MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-small-fa-0.42.zip';
export const DEFAULT_LARGE_MODEL_NAME = 'vosk-model-fa-0.5';
export const DEFAULT_LARGE_MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-fa-0.5.zip';
export const WHISPER_PERSIAN_TURBO_MODEL_NAME = 'whisper-large-v3-turbo-persian-ct2';
export const WHISPER_PERSIAN_TURBO_REPO = 'Abol0pati/whisper-large-v3-turbo-persian-ct2';
export const WHISPER_SMALL_MODEL_NAME = 'faster-whisper-small';
export const WHISPER_SMALL_REPO = 'Systran/faster-whisper-small';
const EMBED_PYTHON_URL = 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip';
const GET_PIP_URL = 'https://bootstrap.pypa.io/get-pip.py';
const FFMPEG_WIN_ZIP_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';

const ALLOWED_MODEL_HOSTS = new Set(['alphacephei.com', 'www.alphacephei.com']);
const ALLOWED_TINYASR_WASM_HOSTS = new Set(['raw.githubusercontent.com']);
const ALLOWED_PYTHON_HOSTS = new Set(['www.python.org', 'python.org']);
const ALLOWED_PIP_HOSTS = new Set(['bootstrap.pypa.io']);
const ALLOWED_FFMPEG_HOSTS = new Set([
    'www.gyan.dev',
    'gyan.dev',
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com'
]);

const MAX_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB safety cap
const MAX_LARGE_ZIP_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB safety cap for server-grade Persian model
const MAX_EXTRACTED_BYTES = 600 * 1024 * 1024; // 600 MB zip-bomb safety cap
const MAX_LARGE_EXTRACTED_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB zip-bomb safety cap for large model
const MAX_TINYASR_DOWNLOAD_BYTES = 80 * 1024 * 1024; // 80 MB compressed download safety cap
const MAX_TINYASR_UNCOMPRESSED_BYTES = 180 * 1024 * 1024; // 180 MB gzip-bomb safety cap
const MAX_SCRIPT_BYTES = 10 * 1024 * 1024; // 10 MB cap for get-pip.py

let envLoaded = false;

export function loadDotEnvIfPresent() {
    if (envLoaded) return;
    envLoaded = true;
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

export function resolveProxyUrl(env = process.env) {
    const raw = env.PROXY_URL || env.HTTPS_PROXY || env.HTTP_PROXY || env.https_proxy || env.http_proxy || '';
    const trimmed = String(raw).trim();
    if (!trimmed) return '';
    try {
        const parsed = new URL(trimmed);
        if (['http:', 'https:', 'socks5:', 'socks5h:', 'socks4:'].includes(parsed.protocol)) {
            return trimmed;
        }
    } catch {
        // invalid URL
    }
    return '';
}

function maskCredentialsInText(text) {
    return String(text || '').replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:@\s/]+):([^@\s/]+)@/g, '$1***:***@');
}

async function configureProxyIfNeeded() {
    const proxyUrl = resolveProxyUrl(process.env);
    if (!proxyUrl) return;
    try {
        const { setGlobalDispatcher, ProxyAgent } = await import('undici');
        setGlobalDispatcher(new ProxyAgent(proxyUrl));
    } catch {
        // keep default dispatcher if undici proxy cannot be initialized
    }
}

export function buildPythonEnv(baseEnv = process.env) {
    const env = { ...baseEnv };
    const existingPyPath = env.PYTHONPATH ? String(env.PYTHONPATH) : '';
    const pyPathParts = existingPyPath ? existingPyPath.split(path.delimiter).filter(Boolean) : [];
    const resolvedPydeps = path.resolve(PYDEPS_DIR);
    if (!pyPathParts.some(p => path.resolve(p) === resolvedPydeps)) {
        pyPathParts.unshift(resolvedPydeps);
    }
    env.PYTHONPATH = pyPathParts.join(path.delimiter);
    env.PYTHONIOENCODING = 'utf-8';
    env.PYTHONUTF8 = '1';
    env.PIP_CACHE_DIR = PIP_CACHE_DIR;
    env.PIP_DISABLE_PIP_VERSION_CHECK = '1';

    const proxyUrl = resolveProxyUrl(env);
    if (proxyUrl) {
        if (!env.HTTP_PROXY) env.HTTP_PROXY = proxyUrl;
        if (!env.HTTPS_PROXY) env.HTTPS_PROXY = proxyUrl;
        if (!env.http_proxy) env.http_proxy = proxyUrl;
        if (!env.https_proxy) env.https_proxy = proxyUrl;
    }
    return env;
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

async function downloadToBuffer(urlStr, allowedHosts, maxBytes, timeoutMs) {
    const parsedUrl = new URL(urlStr);
    if (parsedUrl.protocol !== 'https:' || !allowedHosts.has(parsedUrl.hostname)) {
        throw new Error('آدرس دانلود در لیست مجاز نیست.');
    }

    await configureProxyIfNeeded();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(parsedUrl.toString(), {
            signal: controller.signal,
            redirect: 'follow',
            headers: { 'User-Agent': 'Delkam-Offline-STT-Installer/1.1' }
        });

        if (!response.ok) {
            throw new Error(`خطا در دانلود فایل (کد وضعیت: ${response.status})`);
        }
        const finalUrl = new URL(response.url || parsedUrl.toString());
        if (finalUrl.protocol !== 'https:' || !allowedHosts.has(finalUrl.hostname)) {
            throw new Error('تغییر مسیر دانلود به دامنه غیرمجاز مسدود شد.');
        }

        const contentLen = Number(response.headers.get('content-length') || 0);
        if (contentLen > maxBytes) {
            throw new Error('حجم فایل دانلودی بیش از حد مجاز است.');
        }

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        if (buffer.length === 0 || buffer.length > maxBytes) {
            throw new Error('فایل دانلود شده نامعتبر یا بیش از حد بزرگ است.');
        }
        return buffer;
    } finally {
        clearTimeout(timeout);
    }
}

function isHostAllowed(hostname, allowedHostsOrPredicate) {
    if (typeof allowedHostsOrPredicate === 'function') {
        return Boolean(allowedHostsOrPredicate(String(hostname || '').toLowerCase()));
    }
    return allowedHostsOrPredicate.has(hostname);
}

function isAllowedHuggingFaceHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    return (
        h === 'huggingface.co' ||
        h.endsWith('.huggingface.co') ||
        h === 'hf.co' ||
        h.endsWith('.hf.co') ||
        h.endsWith('.xethub.huggingface.co') ||
        h.endsWith('.amazonaws.com')
    );
}

async function downloadToFile(urlStr, allowedHosts, maxBytes, timeoutMs, destPath) {
    const parsedUrl = new URL(urlStr);
    if (parsedUrl.protocol !== 'https:' || !isHostAllowed(parsedUrl.hostname, allowedHosts)) {
        throw new Error('آدرس دانلود در لیست مجاز نیست.');
    }

    await configureProxyIfNeeded();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let writeStream = null;
    try {
        const response = await fetch(parsedUrl.toString(), {
            signal: controller.signal,
            redirect: 'follow',
            headers: { 'User-Agent': 'Delkam-Offline-STT-Installer/1.3' }
        });

        if (!response.ok) {
            throw new Error(`خطا در دانلود فایل (کد وضعیت: ${response.status})`);
        }
        const finalUrl = new URL(response.url || parsedUrl.toString());
        if (finalUrl.protocol !== 'https:' || !isHostAllowed(finalUrl.hostname, allowedHosts)) {
            throw new Error('تغییر مسیر دانلود به دامنه غیرمجاز مسدود شد.');
        }

        const contentLen = Number(response.headers.get('content-length') || 0);
        if (contentLen > maxBytes) {
            throw new Error('حجم فایل دانلودی بیش از حد مجاز است.');
        }
        if (!response.body) {
            throw new Error('جریان داده دانلود در دسترس نیست.');
        }

        writeStream = fs.createWriteStream(destPath);
        let receivedBytes = 0;
        const nodeStream = Readable.fromWeb(response.body);
        await new Promise((resolve, reject) => {
            const onErr = (err) => {
                try { nodeStream.destroy(); } catch {}
                try { writeStream.destroy(); } catch {}
                reject(err);
            };
            nodeStream.on('data', (chunk) => {
                receivedBytes += chunk.length;
                if (receivedBytes > maxBytes) {
                    onErr(new Error('حجم فایل دانلودی بیش از حد مجاز است.'));
                }
            });
            nodeStream.on('error', onErr);
            writeStream.on('error', onErr);
            writeStream.on('finish', resolve);
            nodeStream.pipe(writeStream);
        });

        if (receivedBytes === 0) {
            throw new Error('فایل دانلود شده خالی است.');
        }
        return receivedBytes;
    } finally {
        clearTimeout(timeout);
        if (writeStream && !writeStream.closed) {
            try { writeStream.destroy(); } catch {}
        }
    }
}

function validateArchiveEntryPath(rawEntry) {
    const entryName = String(rawEntry || '').trim().replace(/\\/g, '/');
    if (!entryName || entryName.startsWith('/') || /^[a-zA-Z]:/.test(entryName)) {
        throw new Error('Unsafe archive entry path detected');
    }
    const segments = entryName.split('/');
    if (segments.some(seg => seg === '..')) {
        throw new Error('Archive path traversal entry detected');
    }
}

async function safeExtractLargeZipWithTar(zipPath, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    let tarWorked = false;
    try {
        const { stdout } = await execFileAsync('tar', ['-tf', zipPath], {
            timeout: 120_000,
            windowsHide: true,
            maxBuffer: 32 * 1024 * 1024
        });
        const entries = String(stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        if (entries.length > 0) {
            for (const entry of entries) {
                validateArchiveEntryPath(entry);
            }
            await execFileAsync('tar', ['-xf', zipPath, '-C', destDir], {
                timeout: 600_000,
                windowsHide: true,
                maxBuffer: 16 * 1024 * 1024
            });
            tarWorked = true;
        }
    } catch (err) {
        if (/Unsafe archive|traversal/i.test(String(err?.message || ''))) {
            throw err;
        }
        tarWorked = false;
    }

    if (tarWorked) return;

    // Fallback (e.g. GNU tar on Linux cannot extract .zip directly): use Python zipfile with strict checks
    const pyRuntime = await detectPythonRuntime({ require64Bit: false });
    if (!pyRuntime) {
        throw new Error('ابزار tar یا Python برای استخراج فایل حجیم مدل روی سرور یافت نشد.');
    }
    const pyCode = [
        'import os, sys, zipfile',
        'zip_path = sys.argv[1]',
        'dest_dir = os.path.realpath(sys.argv[2])',
        'max_bytes = int(sys.argv[3])',
        'total = 0',
        'with zipfile.ZipFile(zip_path, "r") as zf:',
        '    for info in zf.infolist():',
        '        name = info.filename.replace("\\\\", "/")',
        '        if not name or name.startswith("/") or (len(name) >= 2 and name[1] == ":"):',
        '            raise ValueError("Unsafe archive entry path detected")',
        '        if any(seg == ".." for seg in name.split("/")):',
        '            raise ValueError("Archive path traversal entry detected")',
        '        target = os.path.realpath(os.path.join(dest_dir, name))',
        '        if target != dest_dir and not target.startswith(dest_dir + os.sep):',
        '            raise ValueError("Archive entry escaped target directory")',
        '        total += max(0, int(info.file_size or 0))',
        '        if total > max_bytes:',
        '            raise ValueError("Archive exceeds maximum extracted size limit")',
        '    zf.extractall(dest_dir)'
    ].join('\n');

    await execFileAsync(pyRuntime.cmd, [...pyRuntime.prefixArgs, '-c', pyCode, zipPath, destDir, String(MAX_LARGE_EXTRACTED_BYTES)], {
        timeout: 600_000,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024
    });
}

export function isModelInstalled(targetRoot = MODELS_ROOT) {
    const targetDir = path.join(targetRoot, DEFAULT_MODEL_NAME);
    return fs.existsSync(path.join(targetDir, 'am')) || fs.existsSync(path.join(targetDir, 'conf'));
}

export function isLargeModelInstalled(targetRoot = MODELS_ROOT) {
    const targetDir = path.join(targetRoot, DEFAULT_LARGE_MODEL_NAME);
    return fs.existsSync(path.join(targetDir, 'am')) || fs.existsSync(path.join(targetDir, 'conf')) || fs.existsSync(path.join(targetDir, 'graph'));
}

export async function downloadModel({ modelUrl = DEFAULT_MODEL_URL, targetRoot = MODELS_ROOT, onProgress, autoMode = false } = {}) {
    loadDotEnvIfPresent();
    fs.mkdirSync(targetRoot, { recursive: true });
    const targetDir = path.join(targetRoot, DEFAULT_MODEL_NAME);
    if (isModelInstalled(targetRoot)) {
        return { success: true, alreadyExists: true, modelDir: targetDir, modelName: DEFAULT_MODEL_NAME };
    }

    const tmpZip = path.join(os.tmpdir(), `delkam-stt-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
    try {
        if (typeof onProgress === 'function') onProgress('در حال اتصال به مخزن رسمی مدل فارسی...');
        const timeoutMs = autoMode ? 35000 : 180000;
        const buffer = await downloadToBuffer(modelUrl, ALLOWED_MODEL_HOSTS, MAX_ZIP_BYTES, timeoutMs);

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

export async function downloadLargeModel({ modelUrl = DEFAULT_LARGE_MODEL_URL, targetRoot = MODELS_ROOT, onProgress, autoMode = false } = {}) {
    loadDotEnvIfPresent();
    fs.mkdirSync(targetRoot, { recursive: true });
    const targetDir = path.join(targetRoot, DEFAULT_LARGE_MODEL_NAME);
    if (isLargeModelInstalled(targetRoot)) {
        return { success: true, alreadyExists: true, modelDir: targetDir, modelName: DEFAULT_LARGE_MODEL_NAME };
    }

    const tmpZip = path.join(os.tmpdir(), `delkam-stt-large-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
    try {
        if (typeof onProgress === 'function') onProgress('در حال دانلود جریانی مدل دقت‌بالای فارسی (حدود ۱ گیگابایت)...');
        const timeoutMs = autoMode ? 120_000 : 1_800_000; // up to 30 min on slow links
        const sizeBytes = await downloadToFile(modelUrl, ALLOWED_MODEL_HOSTS, MAX_LARGE_ZIP_BYTES, timeoutMs, tmpZip);

        if (typeof onProgress === 'function') onProgress('در حال استخراج ایمن فایل‌های مدل دقت‌بالا...');
        await safeExtractLargeZipWithTar(tmpZip, targetRoot);

        if (!isLargeModelInstalled(targetRoot)) {
            throw new Error('ساختار پوشه مدل دقت‌بالای فارسی پس از استخراج یافت نشد.');
        }

        return {
            success: true,
            alreadyExists: false,
            modelDir: targetDir,
            modelName: DEFAULT_LARGE_MODEL_NAME,
            sizeBytes
        };
    } finally {
        try {
            if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
        } catch {
            // ignore cleanup errors
        }
    }
}

export function isWhisperModelInstalled(targetRoot = MODELS_ROOT, modelDirName = WHISPER_PERSIAN_TURBO_MODEL_NAME) {
    const targetDir = path.join(targetRoot, modelDirName);
    const binPath = path.join(targetDir, 'model.bin');
    const cfgPath = path.join(targetDir, 'config.json');
    try {
        if (!fs.existsSync(binPath) || !fs.existsSync(cfgPath)) return false;
        return fs.statSync(binPath).size > 10 * 1024 * 1024;
    } catch {
        return false;
    }
}

const STANDARD_CT2_FILES = [
    'config.json',
    'model.bin',
    'tokenizer.json',
    'vocabulary.json',
    'vocabulary.txt',
    'preprocessor_config.json',
    'generation_config.json',
    'tokenizer_config.json',
    'special_tokens_map.json',
    'added_tokens.json',
    'normalizer.json',
    'vocab.json',
    'merges.txt'
];

async function listHuggingFaceRootFiles(repoId) {
    await configureProxyIfNeeded();
    const apiUrl = `https://huggingface.co/api/models/${repoId}/tree/main`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
        const res = await fetch(apiUrl, {
            signal: controller.signal,
            headers: { 'User-Agent': 'Delkam-Offline-STT-Installer/1.3' }
        });
        if (!res.ok) return null;
        const items = await res.json();
        if (!Array.isArray(items)) return null;
        return items
            .filter(item => item && item.type === 'file' && typeof item.path === 'string')
            .map(item => item.path.trim())
            .filter(name => (
                /^[a-zA-Z0-9._-]+$/.test(name) &&
                !name.includes('..') &&
                !name.startsWith('.') &&
                !/\.(md|png|jpg|jpeg|svg|gif)$/i.test(name)
            ));
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export async function downloadHuggingFaceCt2Model({
    repoId = WHISPER_PERSIAN_TURBO_REPO,
    modelDirName = WHISPER_PERSIAN_TURBO_MODEL_NAME,
    targetRoot = MODELS_ROOT,
    onProgress,
    autoMode = false
} = {}) {
    loadDotEnvIfPresent();
    if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repoId)) {
        throw new Error('شناسه مخزن مدل نامعتبر است.');
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(modelDirName)) {
        throw new Error('نام پوشه مدل نامعتبر است.');
    }

    const targetDir = path.join(targetRoot, modelDirName);
    if (!isConfined(targetRoot, targetDir)) {
        throw new Error('مسیر ذخیره‌سازی مدل غیرمجاز است.');
    }
    fs.mkdirSync(targetDir, { recursive: true });

    if (isWhisperModelInstalled(targetRoot, modelDirName)) {
        return { success: true, alreadyExists: true, modelDir: targetDir, modelName: modelDirName };
    }

    if (typeof onProgress === 'function') {
        onProgress(`در حال دریافت لیست فایل‌های مدل ${modelDirName} از Hugging Face...`);
    }

    const discovered = await listHuggingFaceRootFiles(repoId);
    const filesToFetch = discovered && discovered.includes('model.bin')
        ? discovered
        : STANDARD_CT2_FILES;

    let totalBytes = 0;
    const timeoutMs = autoMode ? 180_000 : 1_800_000;

    for (const fileName of filesToFetch) {
        if (!/^[a-zA-Z0-9._-]+$/.test(fileName) || fileName.includes('..')) continue;
        const destPath = path.join(targetDir, fileName);
        if (!isConfined(targetDir, destPath)) {
            throw new Error('مسیر فایل مدل خارج از پوشه مجاز است.');
        }

        // Skip already-downloaded valid files for clean resume
        if (fs.existsSync(destPath)) {
            const st = fs.statSync(destPath);
            if (fileName === 'model.bin' ? st.size > 10 * 1024 * 1024 : st.size > 0) {
                totalBytes += st.size;
                continue;
            }
        }

        const tmpPart = `${destPath}.part`;
        const fileUrl = `https://huggingface.co/${repoId}/resolve/main/${encodeURIComponent(fileName)}?download=true`;
        const isRequired = fileName === 'model.bin' || fileName === 'config.json';

        if (typeof onProgress === 'function') {
            onProgress(`در حال دانلود ${fileName} از مدل ${modelDirName}...`);
        }

        try {
            const size = await downloadToFile(
                fileUrl,
                isAllowedHuggingFaceHost,
                MAX_LARGE_ZIP_BYTES,
                timeoutMs,
                tmpPart
            );
            fs.renameSync(tmpPart, destPath);
            totalBytes += size;
        } catch (err) {
            try { if (fs.existsSync(tmpPart)) fs.unlinkSync(tmpPart); } catch {}
            if (isRequired) {
                throw err;
            }
        }
    }

    if (!isWhisperModelInstalled(targetRoot, modelDirName)) {
        throw new Error(`فایل‌های ضروری مدل ${modelDirName} (model.bin / config.json) به‌طور کامل دریافت نشدند.`);
    }

    return {
        success: true,
        alreadyExists: false,
        modelDir: targetDir,
        modelName: modelDirName,
        sizeBytes: totalBytes
    };
}

export function isTinyAsrInstalled(targetRoot = MODELS_ROOT) {
    const dir = path.join(targetRoot, 'tinyasr');
    try {
        const wasmPath = path.join(dir, 'tinyasr.wasm');
        const asrPath = path.join(dir, 'fa.tzf');
        const vadPath = path.join(dir, 'silero_vad.onnx');
        if (!fs.existsSync(wasmPath) || !fs.existsSync(asrPath) || !fs.existsSync(vadPath)) {
            return false;
        }
        return (
            fs.statSync(wasmPath).size > 100 * 1024 &&
            fs.statSync(asrPath).size > 10 * 1024 * 1024 &&
            fs.statSync(vadPath).size > 100 * 1024
        );
    } catch {
        return false;
    }
}

async function gunzipFileSafely(srcGzPath, destPath, maxUncompressedBytes = MAX_TINYASR_UNCOMPRESSED_BYTES) {
    return await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(srcGzPath);
        const gunzip = zlib.createGunzip();
        const ws = fs.createWriteStream(destPath);
        let written = 0;
        let settled = false;

        const fail = (err) => {
            if (settled) return;
            settled = true;
            try { rs.destroy(); } catch {}
            try { gunzip.destroy(); } catch {}
            try { ws.destroy(); } catch {}
            reject(err);
        };

        gunzip.on('data', (chunk) => {
            written += chunk.length;
            if (written > maxUncompressedBytes) {
                fail(new Error('حجم فایل فشرده‌زدایی‌شده بیش از حد مجاز است.'));
            }
        });
        rs.on('error', fail);
        gunzip.on('error', fail);
        ws.on('error', fail);
        ws.on('finish', () => {
            if (settled) return;
            settled = true;
            if (written === 0) {
                reject(new Error('فایل فشرده‌زدایی‌شده خالی است.'));
            } else {
                resolve(written);
            }
        });

        rs.pipe(gunzip).pipe(ws);
    });
}

export async function downloadTinyAsrModel({
    targetRoot = MODELS_ROOT,
    onProgress,
    autoMode = false
} = {}) {
    loadDotEnvIfPresent();
    const targetDir = path.join(targetRoot, 'tinyasr');
    if (!isConfined(targetRoot, targetDir)) {
        throw new Error('مسیر ذخیره‌سازی مدل TinyASR غیرمجاز است.');
    }
    fs.mkdirSync(targetDir, { recursive: true });

    if (isTinyAsrInstalled(targetRoot)) {
        return {
            success: true,
            alreadyExists: true,
            modelDir: targetDir,
            modelName: TINYASR_MODEL_NAME
        };
    }

    const timeoutMs = autoMode ? 180_000 : 600_000;
    const assets = [
        {
            fileName: 'tinyasr.wasm',
            url: TINYASR_WASM_URL,
            allowedHosts: ALLOWED_TINYASR_WASM_HOSTS,
            gzipped: false,
            required: true,
            minBytes: 100 * 1024,
            label: 'موتور WebAssembly تلگرام (tinyasr.wasm ~0.9MB)'
        },
        {
            fileName: 'silero_vad.onnx',
            url: TINYASR_VAD_URL,
            allowedHosts: isAllowedHuggingFaceHost,
            gzipped: true,
            required: true,
            minBytes: 100 * 1024,
            label: 'تشخیص گفتار Silero VAD (~1.9MB)'
        },
        {
            fileName: 'fa.tzf',
            url: TINYASR_FA_MODEL_URL,
            allowedHosts: isAllowedHuggingFaceHost,
            gzipped: true,
            required: true,
            minBytes: 10 * 1024 * 1024,
            label: 'مدل فارسی TinyASR تلگرام (~34MB)'
        },
        {
            fileName: 'tinypar.tpar',
            url: TINYASR_PARA_URL,
            allowedHosts: isAllowedHuggingFaceHost,
            gzipped: true,
            required: false,
            minBytes: 10 * 1024,
            label: 'بخش‌بندی پاراگراف TinyPar (~0.7MB)'
        }
    ];

    let totalBytes = 0;
    for (const asset of assets) {
        const destPath = path.join(targetDir, asset.fileName);
        if (!isConfined(targetDir, destPath)) {
            throw new Error('مسیر فایل TinyASR خارج از پوشه مجاز است.');
        }

        if (fs.existsSync(destPath)) {
            const st = fs.statSync(destPath);
            if (st.isFile() && st.size >= asset.minBytes) {
                totalBytes += st.size;
                continue;
            }
        }

        if (typeof onProgress === 'function') {
            onProgress(`در حال دانلود ${asset.label}...`);
        }

        const tmpDlPath = `${destPath}${asset.gzipped ? '.gz' : ''}.part`;
        const tmpOutPath = `${destPath}.out.part`;
        try {
            const dlBytes = await downloadToFile(
                asset.url,
                asset.allowedHosts,
                MAX_TINYASR_DOWNLOAD_BYTES,
                timeoutMs,
                tmpDlPath
            );
            if (asset.gzipped) {
                const uncompBytes = await gunzipFileSafely(tmpDlPath, tmpOutPath, MAX_TINYASR_UNCOMPRESSED_BYTES);
                if (uncompBytes < asset.minBytes) {
                    throw new Error(`حجم فایل ${asset.fileName} کمتر از مقدار معتبر است.`);
                }
                fs.renameSync(tmpOutPath, destPath);
                totalBytes += uncompBytes;
            } else {
                if (dlBytes < asset.minBytes) {
                    throw new Error(`حجم فایل ${asset.fileName} کمتر از مقدار معتبر است.`);
                }
                fs.renameSync(tmpDlPath, destPath);
                totalBytes += dlBytes;
            }
        } catch (err) {
            if (asset.required) {
                throw err;
            }
            if (typeof onProgress === 'function') {
                onProgress(`[NOTE] فایل اختیاری ${asset.fileName} دریافت نشد: ${err?.message || err}`);
            }
        } finally {
            try { if (fs.existsSync(tmpDlPath)) fs.unlinkSync(tmpDlPath); } catch {}
            try { if (fs.existsSync(tmpOutPath)) fs.unlinkSync(tmpOutPath); } catch {}
        }
    }

    if (!isTinyAsrInstalled(targetRoot)) {
        throw new Error('فایل‌های ضروری Telegram TinyASR به‌طور کامل دریافت نشدند.');
    }

    return {
        success: true,
        alreadyExists: false,
        modelDir: targetDir,
        modelName: TINYASR_MODEL_NAME,
        sizeBytes: totalBytes
    };
}

async function probePythonCandidate(cmd, prefixArgs = []) {
    try {
        const probeCode = 'import sys; print(sys.executable); print(sys.version_info[0]); print(sys.version_info[1]); print(64 if sys.maxsize > 2**32 else 32)';
        const { stdout } = await execFileAsync(cmd, [...prefixArgs, '-c', probeCode], {
            timeout: 6000,
            windowsHide: true
        });
        const lines = String(stdout || '').trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        if (lines.length < 4) return null;
        const executable = lines[0];
        const major = Number(lines[1]);
        const minor = Number(lines[2]);
        const bits = Number(lines[3]);
        if (major !== 3 || !executable) return null;
        // Reject Microsoft Store stub launchers on Windows
        if (process.platform === 'win32' && /\\Microsoft\\WindowsApps\\/i.test(executable)) {
            return null;
        }
        const resolvedExec = path.resolve(executable);
        const resolvedEmbed = path.resolve(EMBED_PYTHON_DIR);
        return {
            cmd,
            prefixArgs,
            executable: resolvedExec,
            version: `${major}.${minor}`,
            major,
            minor,
            is64Bit: bits === 64,
            isEmbedded: resolvedExec.toLowerCase().startsWith((resolvedEmbed + path.sep).toLowerCase())
        };
    } catch {
        return null;
    }
}

function listCommonWindowsPythonPaths() {
    if (process.platform !== 'win32') return [];
    const found = [];
    const baseDirs = [
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Python') : '',
        process.env.ProgramFiles || 'C:\\Program Files',
        'C:\\'
    ].filter(Boolean);

    for (const base of baseDirs) {
        try {
            if (!fs.existsSync(base)) continue;
            const entries = fs.readdirSync(base, { withFileTypes: true });
            const pyDirs = entries
                .filter(e => e.isDirectory() && /^Python3\d+$/i.test(e.name))
                .map(e => e.name)
                .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
            for (const dirName of pyDirs) {
                const candidate = path.join(base, dirName, 'python.exe');
                if (fs.existsSync(candidate)) {
                    found.push(candidate);
                }
            }
        } catch {
            // ignore inaccessible directories
        }
    }
    return found;
}

function getVenvPythonPath() {
    return process.platform === 'win32'
        ? path.join(VENV_DIR, 'Scripts', 'python.exe')
        : path.join(VENV_DIR, 'bin', 'python');
}

function isExternallyManagedError(err) {
    const text = `${err?.stderr || ''}\n${err?.stdout || ''}\n${err?.message || ''}`;
    return /externally-managed-environment|PEP\s*668|README\.venv|--break-system-packages/i.test(text);
}

export async function detectPythonRuntime({ require64Bit = false } = {}) {
    const candidates = [];

    const venvPython = getVenvPythonPath();
    if (fs.existsSync(venvPython)) {
        candidates.push({ cmd: venvPython, prefixArgs: [] });
    }

    if (process.platform === 'win32') {
        const embedExe = path.join(EMBED_PYTHON_DIR, 'python.exe');
        if (fs.existsSync(embedExe)) {
            candidates.push({ cmd: embedExe, prefixArgs: [] });
        }
        candidates.push({ cmd: 'python', prefixArgs: [] });
        candidates.push({ cmd: 'py', prefixArgs: ['-3-64'] });
        candidates.push({ cmd: 'py', prefixArgs: ['-3'] });
        candidates.push({ cmd: 'python3', prefixArgs: [] });
        for (const fullPath of listCommonWindowsPythonPaths()) {
            candidates.push({ cmd: fullPath, prefixArgs: [] });
        }
    } else {
        candidates.push({ cmd: 'python3', prefixArgs: [] });
        candidates.push({ cmd: 'python', prefixArgs: [] });
    }

    const seenExecs = new Set();
    let fallback32Bit = null;

    for (const cand of candidates) {
        const info = await probePythonCandidate(cand.cmd, cand.prefixArgs);
        if (!info) continue;
        const key = info.executable.toLowerCase();
        if (seenExecs.has(key)) continue;
        seenExecs.add(key);

        if (info.is64Bit) {
            return info;
        }
        if (!fallback32Bit) {
            fallback32Bit = info;
        }
    }

    return require64Bit ? null : fallback32Bit;
}

export async function verifyVoskImport(runtime) {
    if (!runtime) return { ok: false, error: 'No Python runtime detected' };
    const pyEnv = buildPythonEnv(process.env);
    const checkCode = [
        'import os, sys',
        `p = ${JSON.stringify(path.resolve(PYDEPS_DIR))}`,
        'if os.path.isdir(p) and p not in sys.path:',
        '    sys.path.insert(0, p)',
        '_dll_handles = []',
        'vd = os.path.join(p, "vosk")',
        'if os.name == "nt" and os.path.isdir(vd):',
        '    os.environ["PATH"] = vd + os.pathsep + os.environ.get("PATH", "")',
        '    if hasattr(os, "add_dll_directory"):',
        '        _dll_handles.append(os.add_dll_directory(vd))',
        'import vosk'
    ].join('\n');
    try {
        await execFileAsync(runtime.cmd, [...runtime.prefixArgs, '-c', checkCode], {
            timeout: 12000,
            windowsHide: true,
            env: pyEnv
        });
        return { ok: true, error: null };
    } catch (err) {
        return { ok: false, error: summarizeExecError(err) };
    }
}

export async function canImportVosk(runtime) {
    const res = await verifyVoskImport(runtime);
    return res.ok;
}

function enableSiteAndPydepsInEmbeddedPython() {
    try {
        const files = fs.readdirSync(EMBED_PYTHON_DIR);
        const pthFile = files.find(f => /^python\d+\._pth$/i.test(f));
        if (!pthFile) return;
        const pthPath = path.join(EMBED_PYTHON_DIR, pthFile);
        const raw = fs.readFileSync(pthPath, 'utf8');
        const lines = raw.split(/\r?\n/).map(line => {
            if (/^\s*#\s*import\s+site\s*$/i.test(line)) return 'import site';
            return line;
        });
        if (!lines.some(l => l.trim() === 'import site')) {
            lines.push('import site');
        }
        if (!lines.some(l => l.trim() === '../pydeps' || l.trim() === '..\\pydeps')) {
            lines.push('../pydeps');
        }
        fs.writeFileSync(pthPath, lines.join('\r\n') + '\r\n', 'utf8');
    } catch {
        // ignore pth errors
    }
}

async function hasPip(runtime, pyEnv) {
    try {
        await execFileAsync(runtime.cmd, [...runtime.prefixArgs, '-m', 'pip', '--version'], {
            timeout: 8000,
            windowsHide: true,
            env: pyEnv
        });
        return true;
    } catch {
        return false;
    }
}

async function bootstrapPipWithGetPip(runtime, pyEnv, onProgress, autoMode) {
    const tmpScript = path.join(os.tmpdir(), `delkam-get-pip-${Date.now()}-${Math.random().toString(16).slice(2)}.py`);
    try {
        if (typeof onProgress === 'function') {
            onProgress('[STT Installer] Downloading official get-pip.py...');
        }
        const buf = await downloadToBuffer(GET_PIP_URL, ALLOWED_PIP_HOSTS, MAX_SCRIPT_BYTES, autoMode ? 45000 : 120000);
        fs.writeFileSync(tmpScript, buf);

        const proxyUrl = resolveProxyUrl(pyEnv);
        const args = [
            ...runtime.prefixArgs,
            tmpScript,
            '--no-warn-script-location',
            '--disable-pip-version-check',
            ...(proxyUrl ? ['--proxy', proxyUrl] : [])
        ];
        await execFileAsync(runtime.cmd, args, {
            timeout: 180_000,
            windowsHide: true,
            maxBuffer: 4 * 1024 * 1024,
            env: pyEnv
        });
    } finally {
        try {
            if (fs.existsSync(tmpScript)) fs.unlinkSync(tmpScript);
        } catch {
            // ignore cleanup errors
        }
    }
}

async function ensureIsolatedVenvRuntime(baseRuntime, pyEnv, onProgress, autoMode) {
    const venvPy = getVenvPythonPath();
    if (!fs.existsSync(venvPy)) {
        fs.mkdirSync(MODELS_ROOT, { recursive: true });
        if (typeof onProgress === 'function') {
            onProgress(`[STT Installer] Creating isolated Python venv at models/stt/venv (PEP 668 safe)...`);
        }
        try {
            await execFileAsync(baseRuntime.cmd, [...baseRuntime.prefixArgs, '-m', 'venv', VENV_DIR], {
                timeout: 120_000,
                windowsHide: true,
                maxBuffer: 4 * 1024 * 1024,
                env: pyEnv
            });
        } catch (venvErr) {
            // Minimal Debian/Ubuntu images sometimes omit python3-venv ensurepip wheel; create --without-pip and bootstrap inside the venv.
            try { fs.rmSync(VENV_DIR, { recursive: true, force: true }); } catch {}
            try {
                await execFileAsync(baseRuntime.cmd, [...baseRuntime.prefixArgs, '-m', 'venv', '--without-pip', VENV_DIR], {
                    timeout: 60_000,
                    windowsHide: true,
                    maxBuffer: 4 * 1024 * 1024,
                    env: pyEnv
                });
            } catch {
                throw venvErr;
            }
        }
    }

    const venvRuntime = await probePythonCandidate(venvPy, []);
    if (!venvRuntime) {
        throw new Error('Failed to probe isolated Python venv at models/stt/venv.');
    }
    venvRuntime.isVenv = true;

    if (!(await hasPip(venvRuntime, pyEnv))) {
        try {
            await execFileAsync(venvRuntime.cmd, [...venvRuntime.prefixArgs, '-m', 'ensurepip', '--upgrade'], {
                timeout: 60_000,
                windowsHide: true,
                env: pyEnv
            });
        } catch {}
    }
    if (!(await hasPip(venvRuntime, pyEnv))) {
        await bootstrapPipWithGetPip(venvRuntime, pyEnv, onProgress, autoMode);
    }
    return venvRuntime;
}

async function ensurePipReady(runtime, pyEnv, onProgress, autoMode) {
    if (await hasPip(runtime, pyEnv)) {
        return runtime;
    }

    try {
        if (typeof onProgress === 'function') {
            onProgress(`[STT Installer] Bootstrapping pip via ensurepip (${runtime.executable})...`);
        }
        await execFileAsync(runtime.cmd, [...runtime.prefixArgs, '-m', 'ensurepip', '--upgrade'], {
            timeout: 60_000,
            windowsHide: true,
            env: pyEnv
        });
    } catch {
        // continue to venv / get-pip fallback
    }
    if (await hasPip(runtime, pyEnv)) {
        return runtime;
    }

    // On Linux/macOS (PEP 668 externally managed Python), prefer an isolated venv before touching system Python
    if (process.platform !== 'win32' && !runtime.isEmbedded && !runtime.isVenv) {
        try {
            return await ensureIsolatedVenvRuntime(runtime, pyEnv, onProgress, autoMode);
        } catch (venvErr) {
            if (typeof onProgress === 'function') {
                onProgress(`[STT Installer] Isolated venv setup note: ${summarizeExecError(venvErr)}`);
            }
        }
    }

    await bootstrapPipWithGetPip(runtime, pyEnv, onProgress, autoMode);
    return runtime;
}

async function installWindowsEmbeddedPython({ onProgress, autoMode = false } = {}) {
    if (process.platform !== 'win32') return null;
    fs.mkdirSync(EMBED_PYTHON_DIR, { recursive: true });
    const embedExe = path.join(EMBED_PYTHON_DIR, 'python.exe');

    if (!fs.existsSync(embedExe)) {
        const tmpZip = path.join(os.tmpdir(), `delkam-pyembed-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
        try {
            if (typeof onProgress === 'function') {
                onProgress('[STT Installer] Downloading portable 64-bit Python 3.11 (~10 MB) into models/stt/python-embed...');
            }
            const buf = await downloadToBuffer(EMBED_PYTHON_URL, ALLOWED_PYTHON_HOSTS, 50 * 1024 * 1024, autoMode ? 45000 : 120000);
            fs.writeFileSync(tmpZip, buf);
            safeExtractZip(tmpZip, EMBED_PYTHON_DIR);
        } finally {
            try {
                if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
            } catch {
                // ignore cleanup errors
            }
        }
    }

    enableSiteAndPydepsInEmbeddedPython();
    const runtime = await probePythonCandidate(embedExe, []);
    if (!runtime) {
        throw new Error('Failed to initialize portable Windows Python 3.11 runtime.');
    }

    const pyEnv = buildPythonEnv(process.env);
    if (!(await hasPip(runtime, pyEnv))) {
        await bootstrapPipWithGetPip(runtime, pyEnv, onProgress, autoMode);
    }
    return runtime;
}

function summarizeExecError(err) {
    const raw = String(err?.stderr || err?.stdout || err?.message || err || '').trim();
    const masked = maskCredentialsInText(raw);
    const lines = masked.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    return lines.slice(-3).join(' | ').slice(0, 320);
}

async function runPipInstallTargetWithPep668Fallback(runtime, pyEnv, pkgName, commonFlags, timeoutMs, maxBuffer, onProgress, autoMode) {
    const resolvedRuntime = await ensurePipReady(runtime, pyEnv, onProgress, autoMode);
    const venvPrefix = path.resolve(VENV_DIR) + path.sep;
    const isInVenv = Boolean(resolvedRuntime.isVenv) || resolvedRuntime.executable.startsWith(venvPrefix);

    const runInstall = async (rt, extraArgs = [], useTarget = true) => {
        const cmdArgs = [
            ...rt.prefixArgs,
            '-m', 'pip', 'install',
            ...(useTarget ? ['--target', PYDEPS_DIR] : []),
            ...extraArgs,
            ...commonFlags,
            pkgName
        ];
        await execFileAsync(rt.cmd, cmdArgs, {
            timeout: timeoutMs,
            windowsHide: true,
            maxBuffer,
            env: pyEnv
        });
    };

    try {
        // Inside our isolated venv, install directly without touching OS packages or requiring --break-system-packages
        await runInstall(resolvedRuntime, [], !isInVenv);
        return resolvedRuntime;
    } catch (firstErr) {
        if (resolvedRuntime.isEmbedded) throw firstErr;

        // Handle PEP 668 externally-managed-environment safely:
        // 1) Try isolated venv first (never mutates OS Python).
        // 2) If venv creation is unavailable, retry strictly with --target PYDEPS_DIR --break-system-packages.
        if (isExternallyManagedError(firstErr) && process.platform !== 'win32') {
            if (!isInVenv) {
                try {
                    const venvRuntime = await ensureIsolatedVenvRuntime(resolvedRuntime, pyEnv, onProgress, autoMode);
                    await runInstall(venvRuntime, [], false);
                    return venvRuntime;
                } catch {
                    // Fall through to isolated --target install
                }
            }
            try {
                await runInstall(resolvedRuntime, ['--break-system-packages'], true);
                return resolvedRuntime;
            } catch (targetBreakErr) {
                throw targetBreakErr;
            }
        }

        // Non-PEP-668 fallback: try direct install inside venv, or with --target + --break-system-packages only on non-Windows
        if (isInVenv) {
            throw firstErr;
        }
        try {
            await runInstall(resolvedRuntime, process.platform !== 'win32' ? ['--break-system-packages'] : [], true);
            return resolvedRuntime;
        } catch {
            throw firstErr;
        }
    }
}

async function runPipInstallVosk(runtime, pyEnv, onProgress, autoMode = false) {
    fs.mkdirSync(PYDEPS_DIR, { recursive: true });
    fs.mkdirSync(PIP_CACHE_DIR, { recursive: true });

    const proxyUrl = resolveProxyUrl(pyEnv);
    if (typeof onProgress === 'function') {
        const proxyHint = proxyUrl ? ` via proxy ${maskCredentialsInText(proxyUrl)}` : '';
        onProgress(`[STT Installer] Installing "vosk" using Python ${runtime.version}${proxyHint}...`);
    }

    const commonFlags = [
        '--upgrade',
        '--prefer-binary',
        '--no-input',
        '--disable-pip-version-check',
        '--retries', '2',
        '--timeout', '30',
        ...(proxyUrl ? ['--proxy', proxyUrl] : [])
    ];

    return await runPipInstallTargetWithPep668Fallback(
        runtime,
        pyEnv,
        'vosk',
        commonFlags,
        180_000,
        8 * 1024 * 1024,
        onProgress,
        autoMode
    );
}

export async function ensurePythonVoskInstalled({ onProgress, autoMode = false } = {}) {
    loadDotEnvIfPresent();
    const pyEnv = buildPythonEnv(process.env);
    try { fs.mkdirSync(PYDEPS_DIR, { recursive: true }); } catch {}
    try { fs.mkdirSync(PIP_CACHE_DIR, { recursive: true }); } catch {}

    let runtime = await detectPythonRuntime({ require64Bit: true });

    if (runtime && (await canImportVosk(runtime))) {
        if (typeof onProgress === 'function') {
            onProgress(`[OK] Python package "vosk" is already installed (Python ${runtime.version} at ${runtime.executable}).`);
        }
        return { installed: true, alreadyExists: true, runtime };
    }

    if (!runtime && process.platform === 'win32') {
        if (typeof onProgress === 'function') {
            onProgress('[STT Installer] No 64-bit Python 3 detected on Windows. Setting up local portable Python 3.11...');
        }
        runtime = await installWindowsEmbeddedPython({ onProgress, autoMode });
    }

    if (!runtime) {
        runtime = await detectPythonRuntime({ require64Bit: false });
    }

    if (!runtime) {
        const msg = 'No 64-bit Python 3 runtime found on server.';
        if (typeof onProgress === 'function') onProgress(`[NOTE] ${msg}`);
        return { installed: false, reason: 'no-python', error: msg };
    }

    try {
        runtime = await runPipInstallVosk(runtime, pyEnv, onProgress, autoMode);
    } catch (firstErr) {
        // On Windows, if system Python (e.g. 32-bit, Python 3.13/3.14 without wheel, or broken SSL/pip) failed,
        // automatically fall back to our isolated 64-bit Python 3.11 embeddable runtime!
        if (process.platform === 'win32' && !runtime.isEmbedded) {
            if (typeof onProgress === 'function') {
                onProgress(`[STT Installer] System Python (${runtime.version}) could not install vosk (${summarizeExecError(firstErr)}). Retrying with isolated portable Python 3.11...`);
            }
            const embedRuntime = await installWindowsEmbeddedPython({ onProgress, autoMode });
            runtime = await runPipInstallVosk(embedRuntime, pyEnv, onProgress, autoMode);
        } else {
            throw new Error(`pip install vosk failed: ${summarizeExecError(firstErr)}`);
        }
    }

    const check = await verifyVoskImport(runtime);
    if (!check.ok) {
        throw new Error(`vosk installed but import check failed: ${check.error || 'unknown import error'}`);
    }

    if (typeof onProgress === 'function') {
        onProgress(`[OK] Python package "vosk" installed and verified in models/stt/pydeps (Python ${runtime.version}).`);
    }
    return { installed: true, alreadyExists: false, runtime };
}

export async function canImportFasterWhisper(runtime) {
    if (!runtime) return false;
    const pyEnv = buildPythonEnv(process.env);
    const code = [
        'import os, sys',
        `p = ${JSON.stringify(path.resolve(PYDEPS_DIR))}`,
        'if os.path.isdir(p) and p not in sys.path:',
        '    sys.path.insert(0, p)',
        'import faster_whisper'
    ].join('\n');
    try {
        await execFileAsync(runtime.cmd, [...runtime.prefixArgs, '-c', code], {
            timeout: 15_000,
            windowsHide: true,
            env: pyEnv
        });
        return true;
    } catch {
        return false;
    }
}

export async function ensurePythonFasterWhisperInstalled({ onProgress, autoMode = false } = {}) {
    loadDotEnvIfPresent();
    const pyEnv = buildPythonEnv(process.env);
    try { fs.mkdirSync(PYDEPS_DIR, { recursive: true }); } catch {}
    try { fs.mkdirSync(PIP_CACHE_DIR, { recursive: true }); } catch {}

    let runtime = await detectPythonRuntime({ require64Bit: true });
    if (runtime && (await canImportFasterWhisper(runtime))) {
        if (typeof onProgress === 'function') {
            onProgress(`[OK] Python package "faster-whisper" is already installed (Python ${runtime.version}).`);
        }
        return { installed: true, alreadyExists: true, runtime };
    }

    if (!runtime && process.platform === 'win32') {
        runtime = await installWindowsEmbeddedPython({ onProgress, autoMode });
    }
    if (!runtime) {
        runtime = await detectPythonRuntime({ require64Bit: false });
    }
    if (!runtime) {
        return { installed: false, reason: 'no-python', error: 'No 64-bit Python 3 runtime found on server.' };
    }

    const proxyUrl = resolveProxyUrl(pyEnv);
    if (typeof onProgress === 'function') {
        onProgress(`[STT Installer] Installing "faster-whisper" using Python ${runtime.version}...`);
    }

    const commonFlags = [
        '--upgrade',
        '--prefer-binary',
        '--no-input',
        '--disable-pip-version-check',
        '--retries', '2',
        '--timeout', '60',
        ...(proxyUrl ? ['--proxy', proxyUrl] : [])
    ];

    try {
        runtime = await runPipInstallTargetWithPep668Fallback(
            runtime,
            pyEnv,
            'faster-whisper',
            commonFlags,
            420_000,
            12 * 1024 * 1024,
            onProgress,
            autoMode
        );
    } catch (targetErr) {
        throw new Error(`pip install faster-whisper failed: ${summarizeExecError(targetErr)}`);
    }

    if (!(await canImportFasterWhisper(runtime))) {
        throw new Error('faster-whisper installed but import verification failed.');
    }

    if (typeof onProgress === 'function') {
        onProgress(`[OK] Python package "faster-whisper" installed and verified.`);
    }
    return { installed: true, alreadyExists: false, runtime };
}

async function canRunFfmpeg(cmd) {
    if (!cmd) return false;
    try {
        await execFileAsync(cmd, ['-version'], { timeout: 15000, windowsHide: true });
        return true;
    } catch {
        return false;
    }
}

function findImageioFfmpegBinaryInDir(binariesDir) {
    if (!binariesDir || !fs.existsSync(binariesDir)) return null;
    try {
        const files = fs.readdirSync(binariesDir);
        const target = files.find(f =>
            process.platform === 'win32'
                ? /^ffmpeg.*\.exe$/i.test(f)
                : /^ffmpeg/i.test(f) && !/\.(py|pyc|txt|md)$/i.test(f)
        );
        return target ? path.join(binariesDir, target) : null;
    } catch {
        return null;
    }
}

function findBundledImageioFfmpegInPydeps() {
    const direct = findImageioFfmpegBinaryInDir(path.join(PYDEPS_DIR, 'imageio_ffmpeg', 'binaries'));
    if (direct) return direct;

    // Also check isolated PEP-668 venv site-packages where pip installs imageio-ffmpeg on Linux/Windows
    const venvSiteCandidates = [
        path.join(VENV_DIR, 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries'),
        path.join(VENV_DIR, 'lib', 'site-packages', 'imageio_ffmpeg', 'binaries')
    ];
    const venvLibDir = path.join(VENV_DIR, 'lib');
    if (fs.existsSync(venvLibDir)) {
        try {
            for (const entry of fs.readdirSync(venvLibDir, { withFileTypes: true })) {
                if (entry.isDirectory() && entry.name.startsWith('python')) {
                    venvSiteCandidates.push(path.join(venvLibDir, entry.name, 'site-packages', 'imageio_ffmpeg', 'binaries'));
                }
            }
        } catch {
            // ignore venv scan errors
        }
    }
    for (const dir of venvSiteCandidates) {
        const found = findImageioFfmpegBinaryInDir(dir);
        if (found) return found;
    }
    return null;
}

function getCommonSystemFfmpegCandidates() {
    const candidates = [];
    if (process.env.FFMPEG_PATH && process.env.FFMPEG_PATH.trim()) {
        candidates.push(process.env.FFMPEG_PATH.trim());
    }
    if (process.platform === 'win32') {
        const localAppData = process.env.LOCALAPPDATA || '';
        const programData = process.env.ProgramData || 'C:\\ProgramData';
        const userProfile = process.env.USERPROFILE || '';
        candidates.push(
            'C:\\ffmpeg\\bin\\ffmpeg.exe',
            'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
            'C:\\Program Files (x86)\\ffmpeg\\bin\\ffmpeg.exe',
            path.join(programData, 'chocolatey', 'bin', 'ffmpeg.exe')
        );
        if (localAppData) {
            candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'));
        }
        if (userProfile) {
            candidates.push(path.join(userProfile, 'scoop', 'shims', 'ffmpeg.exe'));
        }
    } else {
        candidates.push(
            '/usr/bin/ffmpeg',
            '/usr/local/bin/ffmpeg',
            '/opt/homebrew/bin/ffmpeg',
            '/snap/bin/ffmpeg'
        );
    }
    return candidates;
}

async function copyFfmpegBinaryToLocalBin(sourcePath) {
    if (!sourcePath || !fs.existsSync(sourcePath)) return null;
    fs.mkdirSync(FFMPEG_BIN_DIR, { recursive: true });
    fs.copyFileSync(sourcePath, LOCAL_FFMPEG_PATH);
    if (process.platform !== 'win32') {
        try { fs.chmodSync(LOCAL_FFMPEG_PATH, 0o755); } catch {}
    }
    return (await canRunFfmpeg(LOCAL_FFMPEG_PATH)) ? LOCAL_FFMPEG_PATH : null;
}

export async function findExistingFfmpeg() {
    if (fs.existsSync(LOCAL_FFMPEG_PATH) && (await canRunFfmpeg(LOCAL_FFMPEG_PATH))) {
        return LOCAL_FFMPEG_PATH;
    }
    if (await canRunFfmpeg('ffmpeg')) {
        return 'ffmpeg';
    }
    const bundled = findBundledImageioFfmpegInPydeps();
    if (bundled && (await canRunFfmpeg(bundled))) {
        const copied = await copyFfmpegBinaryToLocalBin(bundled);
        return copied || bundled;
    }
    for (const candidate of getCommonSystemFfmpegCandidates()) {
        try {
            if (candidate && fs.existsSync(candidate) && (await canRunFfmpeg(candidate))) {
                return candidate;
            }
        } catch {
            // ignore inaccessible path
        }
    }
    return null;
}

function extractFfmpegExeFromZip(zipPath, targetFile) {
    const zip = new AdmZip(zipPath);
    const entries = zip.getEntries();
    for (const entry of entries) {
        if (entry.isDirectory) continue;
        const entryName = String(entry.entryName || '').replace(/\\/g, '/');
        if (!entryName || entryName.startsWith('/') || /^[a-zA-Z]:/.test(entryName)) {
            throw new Error('Unsafe archive entry path detected');
        }
        if (entryName.split('/').some(seg => seg === '..')) {
            throw new Error('Archive path traversal entry detected');
        }
        if (!/(?:^|\/)bin\/ffmpeg\.exe$/i.test(entryName)) continue;

        const uncompressed = Number(entry.header?.size || 0);
        if (uncompressed > MAX_EXTRACTED_BYTES) {
            throw new Error('ffmpeg binary exceeds maximum extracted size limit');
        }
        const data = entry.getData();
        if (data.length === 0 || data.length > MAX_EXTRACTED_BYTES) {
            throw new Error('Extracted ffmpeg binary is invalid');
        }
        fs.mkdirSync(path.dirname(targetFile), { recursive: true });
        if (!isConfined(FFMPEG_BIN_DIR, targetFile)) {
            throw new Error('Target ffmpeg path escaped allowed directory');
        }
        fs.writeFileSync(targetFile, data);
        return true;
    }
    return false;
}

async function resolveImageioFfmpegPathViaPython(runtime, pyEnv) {
    const code = [
        'import os, sys',
        `p = ${JSON.stringify(path.resolve(PYDEPS_DIR))}`,
        'if os.path.isdir(p) and p not in sys.path:',
        '    sys.path.insert(0, p)',
        'import imageio_ffmpeg',
        'print(imageio_ffmpeg.get_ffmpeg_exe())'
    ].join('\n');
    const { stdout } = await execFileAsync(runtime.cmd, [...runtime.prefixArgs, '-c', code], {
        timeout: 15000,
        windowsHide: true,
        env: pyEnv
    });
    const exePath = String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
    return exePath && fs.existsSync(exePath) ? exePath : null;
}

export async function ensureFfmpegInstalled({ onProgress, autoMode = false, runtime = null } = {}) {
    loadDotEnvIfPresent();
    const existing = await findExistingFfmpeg();
    if (existing) {
        if (typeof onProgress === 'function') {
            onProgress(`[OK] ffmpeg is already available (${existing}).`);
        }
        return { installed: true, alreadyExists: true, path: existing };
    }

    const pyEnv = buildPythonEnv(process.env);
    let pyRuntime = runtime || (await detectPythonRuntime({ require64Bit: true }));
    if (!pyRuntime && process.platform === 'win32') {
        try {
            pyRuntime = await installWindowsEmbeddedPython({ onProgress, autoMode });
        } catch {
            pyRuntime = null;
        }
    }

    let pipErr = null;
    if (pyRuntime) {
        try {
            fs.mkdirSync(PYDEPS_DIR, { recursive: true });
            fs.mkdirSync(PIP_CACHE_DIR, { recursive: true });

            const proxyUrl = resolveProxyUrl(pyEnv);
            if (typeof onProgress === 'function') {
                const proxyHint = proxyUrl ? ` via proxy ${maskCredentialsInText(proxyUrl)}` : '';
                onProgress(`[STT Installer] Installing static ffmpeg via imageio-ffmpeg${proxyHint}...`);
            }

            const commonFlags = [
                '--upgrade',
                '--prefer-binary',
                '--no-input',
                '--disable-pip-version-check',
                '--retries', '2',
                '--timeout', '30',
                ...(proxyUrl ? ['--proxy', proxyUrl] : [])
            ];

            pyRuntime = await runPipInstallTargetWithPep668Fallback(
                pyRuntime,
                pyEnv,
                'imageio-ffmpeg',
                commonFlags,
                180_000,
                8 * 1024 * 1024,
                onProgress,
                autoMode
            );

            const exePath = (await resolveImageioFfmpegPathViaPython(pyRuntime, pyEnv)) || findBundledImageioFfmpegInPydeps();
            if (exePath) {
                const copied = (await copyFfmpegBinaryToLocalBin(exePath)) || ((await canRunFfmpeg(exePath)) ? exePath : null);
                if (copied) {
                    if (typeof onProgress === 'function') {
                        onProgress(`[OK] ffmpeg installed and verified at ${copied}`);
                    }
                    return { installed: true, alreadyExists: false, path: copied, source: 'imageio-ffmpeg' };
                }
            }
            pipErr = new Error('imageio-ffmpeg installed but ffmpeg executable could not be run');
        } catch (err) {
            pipErr = err;
            if (typeof onProgress === 'function') {
                onProgress(`[STT Installer] imageio-ffmpeg install note: ${summarizeExecError(err)}`);
            }
        }
    }

    // Fallback on Windows: download official gyan.dev essentials zip and extract ONLY bin/ffmpeg.exe
    if (process.platform === 'win32') {
        const tmpZip = path.join(os.tmpdir(), `delkam-ffmpeg-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
        try {
            if (typeof onProgress === 'function') {
                onProgress('[STT Installer] Downloading official Windows ffmpeg essentials archive...');
            }
            await downloadToFile(
                FFMPEG_WIN_ZIP_URL,
                ALLOWED_FFMPEG_HOSTS,
                MAX_ZIP_BYTES,
                autoMode ? 120_000 : 240_000,
                tmpZip
            );
            const extracted = extractFfmpegExeFromZip(tmpZip, LOCAL_FFMPEG_PATH);
            if (!extracted) {
                throw new Error('bin/ffmpeg.exe not found inside downloaded archive.');
            }
            if (!(await canRunFfmpeg(LOCAL_FFMPEG_PATH))) {
                throw new Error('Extracted ffmpeg.exe failed verification.');
            }
            if (typeof onProgress === 'function') {
                onProgress(`[OK] ffmpeg.exe installed and verified at ${LOCAL_FFMPEG_PATH}`);
            }
            return { installed: true, alreadyExists: false, path: LOCAL_FFMPEG_PATH, source: 'gyan.dev' };
        } catch (zipErr) {
            const details = [
                pipErr ? `pip: ${summarizeExecError(pipErr)}` : '',
                `download: ${summarizeExecError(zipErr)}`
            ].filter(Boolean).join(' | ');
            throw new Error(`ffmpeg installation failed: ${details}`);
        } finally {
            try {
                if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
            } catch {}
        }
    }

    if (pipErr) {
        throw new Error(`ffmpeg installation failed: ${summarizeExecError(pipErr)}`);
    }
    return {
        installed: false,
        reason: 'no-ffmpeg',
        error: 'ffmpeg is not installed on this server.'
    };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    loadDotEnvIfPresent();
    const args = new Set(process.argv.slice(2));
    const isAuto = args.has('--auto');
    const isTinyAsr = args.has('--tinyasr');
    const isVoskSmall = args.has('--vosk') || args.has('--small');
    const isLarge = args.has('--large');
    const isPro = args.has('--pro') || args.has('--whisper');
    const isAll = args.has('--all');
    const isWhisperSmall = args.has('--whisper-small');
    const withPip = args.has('--with-pip');
    const isDefaultTinyAsr = isTinyAsr || (!isVoskSmall && !isLarge && !isPro && !isAll && !isWhisperSmall && !withPip);
    const withFfmpeg = args.has('--with-ffmpeg') || withPip || isPro || isAll || isWhisperSmall || isDefaultTinyAsr;

    if (isAuto && String(process.env.STT_AUTO_DOWNLOAD || '').toLowerCase() === 'false') {
        console.log('[STT Installer] Auto-download disabled via STT_AUTO_DOWNLOAD=false.');
        process.exit(0);
    }

    (async () => {
        if (isDefaultTinyAsr || isAll) {
            if (isTinyAsrInstalled(MODELS_ROOT)) {
                console.log(`[STT Installer] Telegram TinyASR Persian model already installed at ${TINYASR_DIR}`);
            } else {
                console.log(`[STT Installer] Downloading Telegram TinyASR Persian (~39 MB) into ${TINYASR_DIR} ...`);
                try {
                    const tRes = await downloadTinyAsrModel({
                        targetRoot: MODELS_ROOT,
                        autoMode: isAuto,
                        onProgress: (msg) => console.log(`[STT Installer] ${msg}`)
                    });
                    if (!tRes.alreadyExists && tRes.sizeBytes) {
                        const mb = (tRes.sizeBytes / (1024 * 1024)).toFixed(1);
                        console.log(`[STT Installer] TinyASR done (${mb} MB uncompressed). Installed at ${tRes.modelDir}`);
                    }
                } catch (err) {
                    if (isAuto) {
                        console.warn(`[STT Installer] [NOTE] Could not auto-download TinyASR (offline or blocked): ${err?.message || err}`);
                        console.warn('[STT Installer] Continuing update safely. Retry later via Settings or: node scripts/download-stt-model.mjs --tinyasr');
                    } else {
                        throw err;
                    }
                }
            }
        }
        if (isPro || isAll) {
            console.log(`[STT Installer] Downloading high-accuracy Persian Whisper Turbo (${WHISPER_PERSIAN_TURBO_MODEL_NAME}) into ${MODELS_ROOT} ...`);
            const wRes = await downloadHuggingFaceCt2Model({
                repoId: WHISPER_PERSIAN_TURBO_REPO,
                modelDirName: WHISPER_PERSIAN_TURBO_MODEL_NAME,
                autoMode: isAuto,
                onProgress: (msg) => console.log(`[STT Installer] ${msg}`)
            });
            if (!wRes.alreadyExists && wRes.sizeBytes) {
                console.log(`[STT Installer] Done (${(wRes.sizeBytes / (1024 * 1024)).toFixed(1)} MB). Installed at ${wRes.modelDir}`);
            }
        }
        if (isWhisperSmall) {
            console.log(`[STT Installer] Downloading ${WHISPER_SMALL_MODEL_NAME} into ${MODELS_ROOT} ...`);
            const wsRes = await downloadHuggingFaceCt2Model({
                repoId: WHISPER_SMALL_REPO,
                modelDirName: WHISPER_SMALL_MODEL_NAME,
                autoMode: isAuto,
                onProgress: (msg) => console.log(`[STT Installer] ${msg}`)
            });
            if (!wsRes.alreadyExists && wsRes.sizeBytes) {
                console.log(`[STT Installer] Done (${(wsRes.sizeBytes / (1024 * 1024)).toFixed(1)} MB). Installed at ${wsRes.modelDir}`);
            }
        }
        if (isLarge || isAll) {
            if (isLargeModelInstalled(MODELS_ROOT)) {
                console.log(`[STT Installer] Large Persian offline model already installed at ${path.join(MODELS_ROOT, DEFAULT_LARGE_MODEL_NAME)}`);
            } else {
                console.log(`[STT Installer] Downloading ${DEFAULT_LARGE_MODEL_NAME} (~1 GB) into ${MODELS_ROOT} ...`);
                const res = await downloadLargeModel({
                    autoMode: isAuto,
                    onProgress: (msg) => console.log(`[STT Installer] ${msg}`)
                });
                if (!res.alreadyExists && res.sizeBytes) {
                    const mb = (res.sizeBytes / (1024 * 1024)).toFixed(1);
                    console.log(`[STT Installer] Done (${mb} MB). Installed at ${res.modelDir}`);
                }
            }
        } else if (isVoskSmall || withPip) {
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
        }

        let detectedRuntime = null;
        if (isPro || isAll || isWhisperSmall) {
            const fwRes = await ensurePythonFasterWhisperInstalled({
                autoMode: isAuto,
                onProgress: (msg) => console.log(msg)
            });
            if (fwRes?.runtime) detectedRuntime = fwRes.runtime;
        }
        if (withPip || isAll) {
            try {
                const pipRes = await ensurePythonVoskInstalled({
                    autoMode: isAuto,
                    onProgress: (msg) => console.log(msg)
                });
                if (pipRes?.runtime) detectedRuntime = pipRes.runtime;
                if (!pipRes.installed) {
                    console.warn(`[STT Installer] [NOTE] ${pipRes.error || 'Could not install vosk.'}`);
                }
            } catch (pipErr) {
                if (isAuto) {
                    console.warn(`[STT Installer] [NOTE] Could not auto-install python "vosk" package: ${maskCredentialsInText(pipErr?.message || pipErr)}`);
                    console.warn('[STT Installer] Continuing update safely. Retry via Settings or: node scripts/download-stt-model.mjs --with-pip');
                } else {
                    throw pipErr;
                }
            }
        }

        if (withFfmpeg) {
            try {
                const ffRes = await ensureFfmpegInstalled({
                    autoMode: isAuto,
                    runtime: detectedRuntime,
                    onProgress: (msg) => console.log(msg)
                });
                if (!ffRes.installed) {
                    console.warn(`[STT Installer] [NOTE] ${ffRes.error || 'Could not install ffmpeg.'}`);
                }
            } catch (ffErr) {
                if (isAuto) {
                    console.warn(`[STT Installer] [NOTE] Could not auto-install ffmpeg: ${maskCredentialsInText(ffErr?.message || ffErr)}`);
                    console.warn('[STT Installer] Continuing update safely. Retry via Settings or: node scripts/download-stt-model.mjs --with-ffmpeg');
                } else {
                    throw ffErr;
                }
            }
        }
    })().catch((err) => {
        console.error('[STT Installer] Failed:', maskCredentialsInText(err?.message || err));
        process.exit(1);
    });
}
