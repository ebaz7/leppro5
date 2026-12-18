/**
 * Strictly offline, server-side Speech-to-Text service.
 * Uses downloaded model files placed inside ./models/stt/ (never calls cloud APIs).
 * Primary Persian engine: Vosk (vosk-model-small-fa-0.42, ~47 MB).
 * Optional fallbacks if installed on server: faster-whisper, openai-whisper, or whisper-cli.
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { downloadModel, DEFAULT_MODEL_NAME } from '../scripts/download-stt-model.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const MODELS_ROOT = path.join(ROOT_DIR, 'models', 'stt');
export const RUNNER_SCRIPT = path.join(ROOT_DIR, 'scripts', 'transcribe-offline.py');
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB decoded limit
export const ALLOWED_AUDIO_EXTENSIONS = new Set([
    '.ogg', '.opus', '.webm', '.mp3', '.m4a', '.wav', '.aac', '.amr', '.3gp', '.mp4', '.oga'
]);
export { DEFAULT_MODEL_NAME };

let cachedBinaryCheck = null;
let cachedBinaryCheckAt = 0;
let activeDownloadPromise = null;

function isValidVoskModelDir(dirPath) {
    try {
        if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) return false;
        return fs.existsSync(path.join(dirPath, 'am')) || fs.existsSync(path.join(dirPath, 'conf')) || fs.existsSync(path.join(dirPath, 'graph'));
    } catch {
        return false;
    }
}

function getDirSizeBytes(dirPath, depth = 0) {
    if (depth > 4) return 0;
    let total = 0;
    try {
        const items = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const item of items) {
            const full = path.join(dirPath, item.name);
            if (item.isDirectory()) {
                total += getDirSizeBytes(full, depth + 1);
            } else if (item.isFile()) {
                total += fs.statSync(full).size;
            }
        }
    } catch {
        return total;
    }
    return total;
}

async function checkCommandAvailable(cmd, args = ['-version']) {
    try {
        await execFileAsync(cmd, args, { timeout: 5000, windowsHide: true });
        return true;
    } catch {
        return false;
    }
}

async function checkPythonModule(pythonCmd, moduleName) {
    try {
        await execFileAsync(pythonCmd, ['-c', `import ${moduleName}`], { timeout: 6000, windowsHide: true });
        return true;
    } catch {
        return false;
    }
}

async function detectRuntimeCapabilities(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedBinaryCheck && now - cachedBinaryCheckAt < 30_000) {
        return cachedBinaryCheck;
    }

    const pythonCmd = (await checkCommandAvailable('python3', ['--version']))
        ? 'python3'
        : ((await checkCommandAvailable('python', ['--version'])) ? 'python' : null);

    const hasFfmpeg = await checkCommandAvailable('ffmpeg', ['-version']);
    const hasWhisperCli = await checkCommandAvailable('whisper-cli', ['--help']);

    let hasVosk = false;
    let hasFasterWhisper = false;
    let hasWhisperPy = false;
    if (pythonCmd) {
        [hasVosk, hasFasterWhisper, hasWhisperPy] = await Promise.all([
            checkPythonModule(pythonCmd, 'vosk'),
            checkPythonModule(pythonCmd, 'faster_whisper'),
            checkPythonModule(pythonCmd, 'whisper')
        ]);
    }

    cachedBinaryCheck = {
        pythonCmd,
        hasFfmpeg,
        hasWhisperCli,
        hasVosk,
        hasFasterWhisper,
        hasWhisperPy
    };
    cachedBinaryCheckAt = now;
    return cachedBinaryCheck;
}

function listInstalledModels() {
    const models = [];
    if (!fs.existsSync(MODELS_ROOT)) return models;
    try {
        const entries = fs.readdirSync(MODELS_ROOT, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(MODELS_ROOT, entry.name);
            if (entry.isDirectory()) {
                if (isValidVoskModelDir(fullPath)) {
                    models.push({
                        name: entry.name,
                        engine: 'vosk',
                        sizeMB: Math.round((getDirSizeBytes(fullPath) / (1024 * 1024)) * 10) / 10
                    });
                } else if (fs.existsSync(path.join(fullPath, 'model.bin')) || fs.existsSync(path.join(fullPath, 'config.json'))) {
                    models.push({
                        name: entry.name,
                        engine: 'faster-whisper',
                        sizeMB: Math.round((getDirSizeBytes(fullPath) / (1024 * 1024)) * 10) / 10
                    });
                }
            } else if (entry.isFile() && /\.(bin|pt)$/i.test(entry.name)) {
                const stat = fs.statSync(fullPath);
                models.push({
                    name: entry.name,
                    engine: entry.name.endsWith('.bin') ? 'whisper-cli' : 'whisper',
                    sizeMB: Math.round((stat.size / (1024 * 1024)) * 10) / 10
                });
            }
        }
    } catch {
        // ignore read errors
    }
    return models;
}

function pickBestEngineAndModel(runtime, models) {
    const voskModel = models.find(m => m.engine === 'vosk' && /fa/i.test(m.name)) || models.find(m => m.engine === 'vosk');
    if (voskModel && runtime.pythonCmd && runtime.hasVosk) {
        return { engine: 'vosk', model: voskModel, modelPath: path.join(MODELS_ROOT, voskModel.name) };
    }
    const fwModel = models.find(m => m.engine === 'faster-whisper');
    if (fwModel && runtime.pythonCmd && runtime.hasFasterWhisper) {
        return { engine: 'faster-whisper', model: fwModel, modelPath: path.join(MODELS_ROOT, fwModel.name) };
    }
    const ggmlModel = models.find(m => m.engine === 'whisper-cli');
    if (ggmlModel && runtime.hasWhisperCli) {
        return { engine: 'whisper-cli', model: ggmlModel, modelPath: path.join(MODELS_ROOT, ggmlModel.name) };
    }
    const ptModel = models.find(m => m.engine === 'whisper');
    if (ptModel && runtime.pythonCmd && runtime.hasWhisperPy) {
        return { engine: 'whisper', model: ptModel, modelPath: path.join(MODELS_ROOT, ptModel.name) };
    }
    return null;
}

export async function getOfflineSttStatus(forceRefresh = false) {
    const runtime = await detectRuntimeCapabilities(forceRefresh);
    const models = listInstalledModels();
    const selected = pickBestEngineAndModel(runtime, models);

    const hasAnyModel = models.length > 0;
    const hasAnyEngine = Boolean(runtime.hasVosk || runtime.hasFasterWhisper || runtime.hasWhisperPy || runtime.hasWhisperCli);
    const ready = Boolean(runtime.hasFfmpeg && selected);

    let hint = '';
    if (!runtime.hasFfmpeg) {
        hint = 'ابزار ffmpeg روی سرور نصب نیست و برای تبدیل ویس به فرمت استاندارد نیاز است.';
    } else if (!hasAnyModel && !hasAnyEngine) {
        hint = 'فایل مدل آفلاین فارسی روی سرور دانلود نشده و کتابخانه پایتون vosk نیز نصب نشده است. پس از اجرای pip install vosk و دانلود مدل، تبدیل گفتار به متن کاملاً آفلاین فعال می‌شود.';
    } else if (!hasAnyModel) {
        hint = 'فایل مدل آفلاین فارسی روی سرور دانلود نشده است. از دکمه دانلود مدل یا مسیر models/stt استفاده کنید.';
    } else if (!hasAnyEngine) {
        hint = 'مدل روی سرور موجود است، اما کتابخانه پایتون vosk (دستور: pip install vosk) هنوز روی سرور نصب نشده است.';
    }

    return {
        ready,
        offlineOnly: true,
        downloading: Boolean(activeDownloadPromise),
        installPath: 'models/stt',
        recommendedModel: DEFAULT_MODEL_NAME,
        recommendedModelSizeMB: 47,
        ffmpegAvailable: runtime.hasFfmpeg,
        pythonAvailable: Boolean(runtime.pythonCmd),
        engines: {
            vosk: runtime.hasVosk,
            fasterWhisper: runtime.hasFasterWhisper,
            whisper: runtime.hasWhisperPy,
            whisperCli: runtime.hasWhisperCli
        },
        models,
        activeEngine: selected?.engine || null,
        activeModel: selected?.model?.name || null,
        hint
    };
}

function makeTempPath(ext = '.wav') {
    const cleanExt = ALLOWED_AUDIO_EXTENSIONS.has(ext) ? ext : '.wav';
    return path.join(os.tmpdir(), `delkam-stt-${Date.now()}-${Math.random().toString(16).slice(2)}${cleanExt}`);
}

async function convertToMono16kWav(inputPath, outputWavPath) {
    await execFileAsync('ffmpeg', [
        '-y',
        '-i', inputPath,
        '-ac', '1',
        '-ar', '16000',
        '-f', 'wav',
        '-acodec', 'pcm_s16le',
        outputWavPath
    ], { timeout: 60_000, windowsHide: true });
}

export async function transcribeAudioFile(inputPath, opts = {}) {
    if (!inputPath || !fs.existsSync(inputPath)) {
        return { success: false, error: 'فایل صوتی یافت نشد.' };
    }
    const stat = fs.statSync(inputPath);
    if (!stat.isFile() || stat.size === 0) {
        return { success: false, error: 'فایل صوتی خالی یا نامعتبر است.' };
    }
    if (stat.size > MAX_AUDIO_BYTES) {
        return { success: false, error: 'حجم فایل صوتی بیش از حد مجاز (۲۵ مگابایت) است.' };
    }

    const runtime = await detectRuntimeCapabilities(false);
    const models = listInstalledModels();
    const selected = pickBestEngineAndModel(runtime, models);

    if (!runtime.hasFfmpeg) {
        return {
            success: false,
            needsEngine: true,
            error: 'ابزار ffmpeg روی سرور در دسترس نیست.'
        };
    }

    if (!selected) {
        const hasAnyModel = models.length > 0;
        return {
            success: false,
            needsModel: !hasAnyModel,
            needsEngine: hasAnyModel,
            installPath: 'models/stt',
            recommendedModel: DEFAULT_MODEL_NAME,
            error: hasAnyModel
                ? 'مدل آفلاین روی سرور هست اما کتابخانه پایتون vosk نصب نیست (دستور: pip install vosk).'
                : 'مدل آفلاین فارسی روی سرور دانلود نشده است. مدیر سیستم از بخش تنظیمات می‌تواند مدل را دانلود کند یا در پوشه models/stt قرار دهد.'
        };
    }

    const tempWav = makeTempPath('.wav');
    try {
        await convertToMono16kWav(inputPath, tempWav);

        if (selected.engine === 'whisper-cli') {
            const { stdout } = await execFileAsync('whisper-cli', [
                '-m', selected.modelPath,
                '-f', tempWav,
                '-l', opts.language || 'fa',
                '-nt'
            ], { timeout: 120_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
            const text = String(stdout || '').trim();
            return { success: true, text, engine: 'whisper-cli', model: selected.model.name };
        }

        const { stdout } = await execFileAsync(runtime.pythonCmd, [
            RUNNER_SCRIPT,
            '--audio', tempWav,
            '--model-dir', selected.modelPath,
            '--engine', selected.engine,
            '--language', opts.language || 'fa'
        ], {
            timeout: 120_000,
            windowsHide: true,
            maxBuffer: 4 * 1024 * 1024,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
        });

        const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
        const lastLine = lines[lines.length - 1] || '{}';
        const parsed = JSON.parse(lastLine);
        if (!parsed.success) {
            return {
                success: false,
                needsModel: Boolean(parsed.needsModel),
                needsEngine: Boolean(parsed.needsEngine),
                error: parsed.error || 'تبدیل ویس به متن ناموفق بود.'
            };
        }
        return {
            success: true,
            text: String(parsed.text || '').trim(),
            engine: parsed.engine || selected.engine,
            model: selected.model.name
        };
    } catch (err) {
        return {
            success: false,
            error: 'خطا در اجرای تبدیل آفلاین صدا به متن روی سرور.'
        };
    } finally {
        try {
            if (fs.existsSync(tempWav)) fs.unlinkSync(tempWav);
        } catch {
            // ignore cleanup failure
        }
    }
}

export async function transcribeAudioBuffer(buffer, extHint = '.webm', opts = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        return { success: false, error: 'داده صوتی دریافت نشد.' };
    }
    if (buffer.length > MAX_AUDIO_BYTES) {
        return { success: false, error: 'حجم فایل صوتی بیش از حد مجاز (۲۵ مگابایت) است.' };
    }

    const safeExt = ALLOWED_AUDIO_EXTENSIONS.has(String(extHint || '').toLowerCase())
        ? String(extHint).toLowerCase()
        : '.webm';
    const tempInput = makeTempPath(safeExt);
    try {
        fs.writeFileSync(tempInput, buffer);
        return await transcribeAudioFile(tempInput, opts);
    } finally {
        try {
            if (fs.existsSync(tempInput)) fs.unlinkSync(tempInput);
        } catch {
            // ignore cleanup failure
        }
    }
}

export function extFromMimeType(mimeType = '') {
    const m = String(mimeType || '').toLowerCase().split(';')[0].trim();
    const map = {
        'audio/ogg': '.ogg',
        'audio/opus': '.opus',
        'audio/webm': '.webm',
        'audio/mpeg': '.mp3',
        'audio/mp3': '.mp3',
        'audio/mp4': '.m4a',
        'audio/x-m4a': '.m4a',
        'audio/aac': '.aac',
        'audio/wav': '.wav',
        'audio/x-wav': '.wav',
        'audio/amr': '.amr',
        'audio/3gpp': '.3gp',
        'video/webm': '.webm'
    };
    return map[m] || '.webm';
}

export async function downloadPersianVoskModel() {
    if (activeDownloadPromise) {
        return await activeDownloadPromise;
    }
    activeDownloadPromise = (async () => {
        try {
            const result = await downloadModel({ targetRoot: MODELS_ROOT });
            cachedBinaryCheck = null;
            const status = await getOfflineSttStatus(true);
            return { ...result, status };
        } finally {
            activeDownloadPromise = null;
        }
    })();
    return await activeDownloadPromise;
}

export function ensureModelReadyInBackground() {
    if (String(process.env.STT_AUTO_DOWNLOAD || '').toLowerCase() === 'false') {
        return;
    }
    if (activeDownloadPromise) return;
    const targetDir = path.join(MODELS_ROOT, DEFAULT_MODEL_NAME);
    if (isValidVoskModelDir(targetDir)) return;

    console.log(`[Offline STT] Persian model not found locally — starting automatic background download (${DEFAULT_MODEL_NAME})...`);
    downloadPersianVoskModel()
        .then((res) => {
            if (res?.alreadyExists) return;
            const mb = res?.sizeBytes ? (res.sizeBytes / (1024 * 1024)).toFixed(1) : '?';
            console.log(`[Offline STT] Automatic download complete (${mb} MB). Ready for offline Persian transcription.`);
        })
        .catch((err) => {
            console.warn(`[Offline STT] Auto-download skipped (offline or unreachable): ${err?.message || err}`);
        });
}
