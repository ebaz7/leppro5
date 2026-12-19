/**
 * Strictly offline, server-side Speech-to-Text service.
 * Uses downloaded model files placed inside ./models/stt/ (never calls cloud APIs).
 * Primary Persian engine: Vosk (vosk-model-small-fa-0.42, ~47 MB) with packages in ./models/stt/pydeps.
 * Optional fallbacks if installed on server: faster-whisper, openai-whisper, or whisper-cli.
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import {
    downloadModel,
    downloadLargeModel,
    downloadHuggingFaceCt2Model,
    ensurePythonVoskInstalled,
    ensurePythonFasterWhisperInstalled,
    ensureFfmpegInstalled,
    findExistingFfmpeg,
    detectPythonRuntime,
    buildPythonEnv,
    canImportVosk,
    DEFAULT_MODEL_NAME,
    DEFAULT_LARGE_MODEL_NAME,
    WHISPER_PERSIAN_TURBO_MODEL_NAME,
    WHISPER_PERSIAN_TURBO_REPO,
    WHISPER_SMALL_MODEL_NAME,
    WHISPER_SMALL_REPO,
    MODELS_ROOT,
    PYDEPS_DIR
} from '../scripts/download-stt-model.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const RUNNER_SCRIPT = path.join(ROOT_DIR, 'scripts', 'transcribe-offline.py');
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB decoded limit
export const ALLOWED_AUDIO_EXTENSIONS = new Set([
    '.ogg', '.opus', '.webm', '.mp3', '.m4a', '.wav', '.aac', '.amr', '.3gp', '.mp4', '.oga'
]);
const ALLOWED_PYTHON_MODULES = new Set(['vosk', 'faster_whisper', 'whisper']);
const DOMAIN_PERSIAN_PROMPTS = {
    payment: 'دستور پرداخت، فاکتور، حواله، چک صیادی، شماره چک، شبا، بانک ملت، ملی، تجارت، صادرات، سپه، پاسارگاد، سامان، شرکت، میلیون تومان، میلیارد ریال، هزار تومان، بابت، در وجه، لطفا',
    security: 'انتظامات، نگهبانی، ورود و خروج، پلاک خودرو، ایران، الف، ب، پ، ت، ج، د، س، ص، ط، ق، ل، م، ن، و، ه، ی، نیسان، خاور، ایسوزو، تریلی، کامیون، وانت، پراید، پژو، سمند، راننده، شماره تماس، ساعت ورود، ساعت خروج، بار، کیسه، کارتن، کیلوگرم، تن، سیمان، نخ، پارچه، مبدا، مقصد، تحویل گیرنده، مجوز دهنده، تاخیر، دقیقه، اضافه کار، وقایع، شیفت صبح، عصر، شب، شهود',
    chat: 'سلام، ممنون، لطفاً، هماهنگ شد، تایید شد، ارسال، فاکتور، انبار، کارخانه، شرکت، پرداخت، چک، حواله، فردا، امروز، ساعت، شماره',
    general: 'سلام، دستور پرداخت، انتظامات، ورود و خروج، پلاک، فاکتور، چک، شبا، میلیون تومان، ریال، ساعت، دقیقه، تایید، هماهنگی'
};
export {
    DEFAULT_MODEL_NAME,
    DEFAULT_LARGE_MODEL_NAME,
    WHISPER_PERSIAN_TURBO_MODEL_NAME,
    WHISPER_SMALL_MODEL_NAME,
    MODELS_ROOT,
    PYDEPS_DIR
};

// Persistent local Python worker state (keeps heavy models warm in RAM for fast repeat inference)
let sttDaemon = null;
let sttDaemonReady = false;
let sttDaemonBuf = '';
let sttDaemonReqSeq = 0;
let sttDaemonQueue = new Map();
let sttDaemonCmdKey = '';
let sttDaemonLock = Promise.resolve();

function stopSttDaemon() {
    if (sttDaemon) {
        try { sttDaemon.kill(); } catch {}
    }
    sttDaemon = null;
    sttDaemonReady = false;
    sttDaemonBuf = '';
    for (const [, pending] of sttDaemonQueue.entries()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('STT daemon stopped'));
    }
    sttDaemonQueue.clear();
}

process.once('exit', stopSttDaemon);

async function ensureSttDaemon(pyRuntime) {
    const key = `${pyRuntime.cmd}|${(pyRuntime.prefixArgs || []).join(' ')}`;
    if (sttDaemon && sttDaemonReady && sttDaemonCmdKey === key && !sttDaemon.killed) {
        return sttDaemon;
    }
    stopSttDaemon();

    return await new Promise((resolve, reject) => {
        const proc = spawn(pyRuntime.cmd, [...pyRuntime.prefixArgs, RUNNER_SCRIPT, '--daemon'], {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            env: buildPythonEnv(process.env)
        });
        sttDaemon = proc;
        sttDaemonCmdKey = key;
        sttDaemonReady = false;
        sttDaemonBuf = '';

        let settled = false;
        const startupTimer = setTimeout(() => {
            if (!settled) {
                settled = true;
                stopSttDaemon();
                reject(new Error('STT daemon startup timed out'));
            }
        }, 12_000);

        proc.stdout.setEncoding('utf8');
        proc.stdout.on('data', (chunk) => {
            sttDaemonBuf += chunk;
            let nlIdx;
            while ((nlIdx = sttDaemonBuf.indexOf('\n')) !== -1) {
                const line = sttDaemonBuf.slice(0, nlIdx).trim();
                sttDaemonBuf = sttDaemonBuf.slice(nlIdx + 1);
                if (!line) continue;
                let parsed;
                try {
                    parsed = JSON.parse(line);
                } catch {
                    continue;
                }
                if (parsed.ready && !settled) {
                    settled = true;
                    sttDaemonReady = true;
                    clearTimeout(startupTimer);
                    resolve(proc);
                    continue;
                }
                if (parsed.id !== undefined && sttDaemonQueue.has(parsed.id)) {
                    const entry = sttDaemonQueue.get(parsed.id);
                    sttDaemonQueue.delete(parsed.id);
                    clearTimeout(entry.timer);
                    entry.resolve(parsed);
                }
            }
        });

        proc.on('error', (err) => {
            if (!settled) {
                settled = true;
                clearTimeout(startupTimer);
                reject(err);
            }
            stopSttDaemon();
        });

        proc.on('exit', () => {
            if (!settled) {
                settled = true;
                clearTimeout(startupTimer);
                reject(new Error('STT daemon exited before ready'));
            }
            if (sttDaemon === proc) {
                stopSttDaemon();
            }
        });
    });
}

async function runViaSttDaemon(pyRuntime, payload, timeoutMs = 180_000) {
    // Serialize jobs through the daemon so CPU/RAM stays predictable and cache stays hot
    const run = async () => {
        const proc = await ensureSttDaemon(pyRuntime);
        const id = ++sttDaemonReqSeq;
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                sttDaemonQueue.delete(id);
                stopSttDaemon();
                reject(new Error('STT daemon transcription timed out'));
            }, timeoutMs);
            sttDaemonQueue.set(id, { resolve, reject, timer });
            try {
                proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n', 'utf8');
            } catch (err) {
                clearTimeout(timer);
                sttDaemonQueue.delete(id);
                stopSttDaemon();
                reject(err);
            }
        });
    };
    const nextPromise = sttDaemonLock.then(run, run);
    sttDaemonLock = nextPromise.then(() => undefined, () => undefined);
    return await nextPromise;
}

let cachedBinaryCheck = null;
let cachedBinaryCheckAt = 0;
let activeDownloadPromise = null;
let backgroundSetupAttempted = false;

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

async function detectFfmpegCommand() {
    return await findExistingFfmpeg();
}

async function checkPythonModule(pythonRuntime, moduleName) {
    if (!pythonRuntime || !ALLOWED_PYTHON_MODULES.has(moduleName)) return false;
    if (moduleName === 'vosk') {
        return await canImportVosk(pythonRuntime);
    }
    try {
        await execFileAsync(pythonRuntime.cmd, [...pythonRuntime.prefixArgs, '-c', `import ${moduleName}`], {
            timeout: 6000,
            windowsHide: true,
            env: buildPythonEnv(process.env)
        });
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

    const [pythonRuntime, ffmpegCmd, hasWhisperCli] = await Promise.all([
        detectPythonRuntime({ require64Bit: false }),
        detectFfmpegCommand(),
        checkCommandAvailable('whisper-cli', ['--help'])
    ]);

    let hasVosk = false;
    let hasFasterWhisper = false;
    let hasWhisperPy = false;
    if (pythonRuntime) {
        [hasVosk, hasFasterWhisper, hasWhisperPy] = await Promise.all([
            checkPythonModule(pythonRuntime, 'vosk'),
            checkPythonModule(pythonRuntime, 'faster_whisper'),
            checkPythonModule(pythonRuntime, 'whisper')
        ]);
    }

    cachedBinaryCheck = {
        pythonRuntime,
        pythonCmd: pythonRuntime?.cmd || null,
        ffmpegCmd,
        hasFfmpeg: Boolean(ffmpegCmd),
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
            // Skip internal runtime folders inside models/stt/
            if (entry.name === 'pydeps' || entry.name === 'python-embed' || entry.name === 'bin') {
                continue;
            }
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

export function rankAvailableEnginesAndModels(runtime, models) {
    const candidates = [];

    if (runtime.pythonRuntime && runtime.hasFasterWhisper) {
        const fwModels = models.filter(m => m.engine === 'faster-whisper');
        const isPersianFwModel = (name) => /(?:persian|farsi|(?:^|[-_])fa(?:[-_]|$))/i.test(String(name || ''));
        const persianTurbo = fwModels.filter(m => isPersianFwModel(m.name));
        const largeOrMed = fwModels.filter(m => !isPersianFwModel(m.name) && /(large|turbo|medium)/i.test(m.name));
        const otherFw = fwModels.filter(m => !isPersianFwModel(m.name) && !/(large|turbo|medium)/i.test(m.name));
        for (const m of persianTurbo) {
            candidates.push({ engine: 'faster-whisper', tier: 'whisper-persian', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
        for (const m of largeOrMed) {
            candidates.push({ engine: 'faster-whisper', tier: 'whisper', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
        for (const m of otherFw) {
            candidates.push({ engine: 'faster-whisper', tier: 'whisper', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
    }
    if (runtime.pythonRuntime && runtime.hasWhisperPy) {
        for (const m of models.filter(m => m.engine === 'whisper')) {
            candidates.push({ engine: 'whisper', tier: 'whisper', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
    }
    if (runtime.hasWhisperCli) {
        for (const m of models.filter(m => m.engine === 'whisper-cli')) {
            candidates.push({ engine: 'whisper-cli', tier: 'whisper', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
    }
    if (runtime.pythonRuntime && runtime.hasVosk) {
        const voskModels = models.filter(m => m.engine === 'vosk');
        const largeFa = voskModels.filter(m => /fa/i.test(m.name) && !/small/i.test(m.name));
        const smallFa05 = voskModels.filter(m => /small.*fa.*0\.5/i.test(m.name));
        const otherVosk = voskModels.filter(m => !largeFa.includes(m) && !smallFa05.includes(m));
        for (const m of largeFa) {
            candidates.push({ engine: 'vosk', tier: 'large', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
        for (const m of smallFa05) {
            candidates.push({ engine: 'vosk', tier: 'small', model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
        for (const m of otherVosk) {
            const tier = !/small/i.test(m.name) && Number(m.sizeMB || 0) >= 300 ? 'large' : 'small';
            candidates.push({ engine: 'vosk', tier, model: m, modelPath: path.join(MODELS_ROOT, m.name) });
        }
    }

    return candidates;
}

export function pickBestEngineAndModel(runtime, models) {
    return rankAvailableEnginesAndModels(runtime, models)[0] || null;
}

export async function getOfflineSttStatus(forceRefresh = false) {
    const runtime = await detectRuntimeCapabilities(forceRefresh);
    const models = listInstalledModels();
    const candidates = rankAvailableEnginesAndModels(runtime, models);
    const selected = candidates[0] || null;

    const hasAnyModel = models.length > 0;
    const hasAnyEngine = Boolean(runtime.hasVosk || runtime.hasFasterWhisper || runtime.hasWhisperPy || runtime.hasWhisperCli);
    const hasLargeModel = models.some(m => m.engine === 'vosk' && /fa/i.test(m.name) && !/small/i.test(m.name));
    const hasPersianWhisper = models.some(m => m.engine === 'faster-whisper' && /(?:persian|farsi|(?:^|[-_])fa(?:[-_]|$))/i.test(String(m.name || '')));
    const hasWhisperModel = models.some(m => m.engine === 'faster-whisper' || m.engine === 'whisper' || m.engine === 'whisper-cli');
    const ready = Boolean(runtime.hasFfmpeg && selected);

    let hint = '';
    if (!runtime.hasFfmpeg) {
        hint = 'ابزار ffmpeg روی سرور نصب نیست. روی دکمه «نصب مدل، موتور Vosk و ffmpeg» کلیک کنید تا به‌صورت خودکار در پوشه پروژه نصب شود.';
    } else if (!hasAnyModel && !hasAnyEngine) {
        hint = 'فایل مدل آفلاین فارسی و موتور Vosk هنوز روی سرور نصب نشده‌اند. روی دکمه «نصب بسته حرفه‌ای (Persian Whisper Turbo)» یا «نصب سبک (Vosk)» کلیک کنید.';
    } else if (!hasAnyModel) {
        hint = 'فایل مدل آفلاین فارسی روی سرور دانلود نشده است. از دکمه نصب خودکار یا مسیر models/stt استفاده کنید.';
    } else if (!hasAnyEngine) {
        hint = 'مدل فارسی روی سرور موجود است، اما موتور پایتون آن هنوز نصب نشده است. از دکمه‌های نصب بالا استفاده کنید.';
    }

    return {
        ready,
        offlineOnly: true,
        downloading: Boolean(activeDownloadPromise),
        installPath: 'models/stt',
        recommendedModel: DEFAULT_MODEL_NAME,
        recommendedModelSizeMB: 47,
        recommendedLargeModel: DEFAULT_LARGE_MODEL_NAME,
        recommendedLargeModelSizeMB: 1000,
        recommendedProModel: WHISPER_PERSIAN_TURBO_MODEL_NAME,
        recommendedProModelSizeMB: 850,
        recommendedWhisperSmallModel: WHISPER_SMALL_MODEL_NAME,
        recommendedWhisperSmallSizeMB: 480,
        hasLargeModel,
        hasPersianWhisper,
        hasWhisperModel,
        modelTier: selected?.tier || null,
        availableFallbacks: Math.max(0, candidates.length - 1),
        ffmpegAvailable: runtime.hasFfmpeg,
        pythonAvailable: Boolean(runtime.pythonRuntime),
        pythonVersion: runtime.pythonRuntime?.version || null,
        pythonEmbedded: Boolean(runtime.pythonRuntime?.isEmbedded),
        localPydepsInstalled: fs.existsSync(path.join(PYDEPS_DIR, 'vosk')),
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

async function convertToMono16kWav(inputPath, outputWavPath, ffmpegCmd = 'ffmpeg') {
    // 3-tier audio enhancement pipeline for noisy factory gates, phones, and different accents:
    // 1) Mild FFT denoising + speech-band pass + dynamic loudness normalization
    // 2) Speech-band pass + dynamic loudness normalization
    // 3) Plain mono 16kHz PCM conversion
    const filterChains = [
        'highpass=f=70,lowpass=f=7800,afftdn=nf=-25,dynaudnorm=f=150:g=15:p=0.90:m=6.0,aresample=16000',
        'highpass=f=80,lowpass=f=7600,dynaudnorm=f=150:g=15:p=0.90:m=6.0,aresample=16000',
        null
    ];

    let lastErr = null;
    for (const af of filterChains) {
        try {
            const args = ['-y', '-i', inputPath];
            if (af) args.push('-af', af);
            args.push('-ac', '1', '-ar', '16000', '-f', 'wav', '-acodec', 'pcm_s16le', outputWavPath);
            await execFileAsync(ffmpegCmd, args, { timeout: 60_000, windowsHide: true });
            return;
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr || new Error('Audio conversion failed');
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

    let runtime = await detectRuntimeCapabilities(false);
    if (!runtime.hasFfmpeg) {
        // Re-check once without cache in case background installer just finished
        runtime = await detectRuntimeCapabilities(true);
    }
    const models = listInstalledModels();
    const candidates = rankAvailableEnginesAndModels(runtime, models);

    if (!runtime.hasFfmpeg) {
        return {
            success: false,
            needsEngine: true,
            error: 'ابزار ffmpeg روی سرور در دسترس نیست. مدیر سیستم از بخش تنظیمات می‌تواند دکمه «نصب مدل، موتور Vosk و ffmpeg» را بزند یا آپدیت را اجرا کند.'
        };
    }

    if (candidates.length === 0) {
        const hasAnyModel = models.length > 0;
        return {
            success: false,
            needsModel: !hasAnyModel,
            needsEngine: hasAnyModel,
            installPath: 'models/stt',
            recommendedModel: DEFAULT_MODEL_NAME,
            error: hasAnyModel
                ? 'مدل آفلاین روی سرور موجود است اما موتور پایتون آن هنوز نصب نشده است. مدیر سیستم می‌تواند از بخش تنظیمات دکمه نصب خودکار را بزند.'
                : 'مدل آفلاین فارسی روی سرور دانلود نشده است. مدیر سیستم از بخش تنظیمات می‌تواند مدل و موتور را دانلود کند.'
        };
    }

    const domainKey = DOMAIN_PERSIAN_PROMPTS[opts.domain] ? opts.domain : 'general';
    const initialPrompt = opts.initialPrompt || DOMAIN_PERSIAN_PROMPTS[domainKey];
    const language = opts.language || 'fa';
    const tempWav = makeTempPath('.wav');

    try {
        await convertToMono16kWav(inputPath, tempWav, runtime.ffmpegCmd || 'ffmpeg');

        let lastError = null;
        for (const selected of candidates) {
            try {
                if (selected.engine === 'whisper-cli') {
                    const { stdout } = await execFileAsync('whisper-cli', [
                        '-m', selected.modelPath,
                        '-f', tempWav,
                        '-l', language,
                        '-nt'
                    ], { timeout: 180_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
                    const text = String(stdout || '').trim();
                    return { success: true, text, engine: 'whisper-cli', model: selected.model.name, tier: selected.tier };
                }

                const pyRuntime = runtime.pythonRuntime;
                let parsed = null;
                try {
                    parsed = await runViaSttDaemon(pyRuntime, {
                        engine: selected.engine,
                        audio: tempWav,
                        modelDir: selected.modelPath,
                        language,
                        initialPrompt: (selected.engine === 'faster-whisper' || selected.engine === 'whisper') ? initialPrompt : ''
                    }, 180_000);
                } catch {
                    // Fallback to single-shot CLI runner if daemon is unavailable
                    const runnerArgs = [
                        ...pyRuntime.prefixArgs,
                        RUNNER_SCRIPT,
                        '--audio', tempWav,
                        '--model-dir', selected.modelPath,
                        '--engine', selected.engine,
                        '--language', language
                    ];
                    if (selected.engine === 'faster-whisper' || selected.engine === 'whisper') {
                        runnerArgs.push('--initial-prompt', initialPrompt);
                    }
                    const { stdout } = await execFileAsync(pyRuntime.cmd, runnerArgs, {
                        timeout: 180_000,
                        windowsHide: true,
                        maxBuffer: 4 * 1024 * 1024,
                        env: buildPythonEnv(process.env)
                    });
                    const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
                    parsed = JSON.parse(lines[lines.length - 1] || '{}');
                }

                if (parsed?.success) {
                    return {
                        success: true,
                        text: String(parsed.text || '').trim(),
                        engine: parsed.engine || selected.engine,
                        model: selected.model.name,
                        tier: selected.tier
                    };
                }
                lastError = parsed?.error || 'تبدیل ویس به متن ناموفق بود.';
            } catch (candErr) {
                lastError = candErr?.message || 'خطا در اجرای موتور تبدیل آفلاین صدا.';
                console.warn(`[Offline STT] Candidate ${selected.engine}/${selected.model.name} failed, trying fallback:`, lastError);
            }
        }

        return {
            success: false,
            error: lastError || 'خطا در اجرای تبدیل آفلاین صدا به متن روی سرور.'
        };
    } catch {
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

export async function downloadPersianVoskModel({ autoMode = false, modelTier = 'small' } = {}) {
    if (activeDownloadPromise) {
        return await activeDownloadPromise;
    }
    const tier = ['small', 'large', 'whisper-small', 'pro', 'all'].includes(modelTier) ? modelTier : 'small';
    activeDownloadPromise = (async () => {
        try {
            const onLog = (msg) => console.log(`[Offline STT] ${msg}`);
            let modelResult = { success: true, alreadyExists: true, modelName: DEFAULT_MODEL_NAME };
            let engineInstalled = false;
            let engineAlreadyExists = false;
            let engineError = null;
            let detectedRuntime = null;
            const extraInstalled = [];

            if (tier === 'pro' || tier === 'all') {
                modelResult = await downloadHuggingFaceCt2Model({
                    repoId: WHISPER_PERSIAN_TURBO_REPO,
                    modelDirName: WHISPER_PERSIAN_TURBO_MODEL_NAME,
                    targetRoot: MODELS_ROOT,
                    autoMode,
                    onProgress: onLog
                });
                extraInstalled.push(WHISPER_PERSIAN_TURBO_MODEL_NAME);

                try {
                    const fwRes = await ensurePythonFasterWhisperInstalled({ autoMode, onProgress: onLog });
                    engineInstalled = Boolean(fwRes?.installed);
                    engineAlreadyExists = Boolean(fwRes?.alreadyExists);
                    detectedRuntime = fwRes?.runtime || null;
                    if (!engineInstalled && fwRes?.error) engineError = fwRes.error;
                } catch (fwErr) {
                    engineError = fwErr?.message || 'نصب خودکار کتابخانه پایتون faster-whisper ناموفق بود.';
                    console.warn(`[Offline STT] faster-whisper setup warning: ${engineError}`);
                }

                if (tier === 'all') {
                    await downloadLargeModel({ targetRoot: MODELS_ROOT, autoMode, onProgress: onLog });
                    extraInstalled.push(DEFAULT_LARGE_MODEL_NAME);
                    try {
                        await ensurePythonVoskInstalled({ autoMode, onProgress: onLog });
                    } catch (vErr) {
                        console.warn(`[Offline STT] Vosk fallback warning: ${vErr?.message || vErr}`);
                    }
                }
            } else if (tier === 'whisper-small') {
                modelResult = await downloadHuggingFaceCt2Model({
                    repoId: WHISPER_SMALL_REPO,
                    modelDirName: WHISPER_SMALL_MODEL_NAME,
                    targetRoot: MODELS_ROOT,
                    autoMode,
                    onProgress: onLog
                });
                try {
                    const fwRes = await ensurePythonFasterWhisperInstalled({ autoMode, onProgress: onLog });
                    engineInstalled = Boolean(fwRes?.installed);
                    engineAlreadyExists = Boolean(fwRes?.alreadyExists);
                    detectedRuntime = fwRes?.runtime || null;
                    if (!engineInstalled && fwRes?.error) engineError = fwRes.error;
                } catch (fwErr) {
                    engineError = fwErr?.message || 'نصب خودکار کتابخانه پایتون faster-whisper ناموفق بود.';
                }
            } else {
                modelResult = tier === 'large'
                    ? await downloadLargeModel({ targetRoot: MODELS_ROOT, autoMode, onProgress: onLog })
                    : await downloadModel({ targetRoot: MODELS_ROOT, autoMode });

                try {
                    const pipRes = await ensurePythonVoskInstalled({ autoMode, onProgress: onLog });
                    engineInstalled = Boolean(pipRes?.installed);
                    engineAlreadyExists = Boolean(pipRes?.alreadyExists);
                    detectedRuntime = pipRes?.runtime || null;
                    if (!engineInstalled && pipRes?.error) engineError = pipRes.error;
                } catch (pipErr) {
                    engineError = pipErr?.message || 'نصب خودکار کتابخانه پایتون vosk ناموفق بود.';
                    console.warn(`[Offline STT] Vosk engine setup warning: ${engineError}`);
                }
            }

            let ffmpegInstalled = false;
            let ffmpegAlreadyExists = false;
            let ffmpegError = null;
            try {
                const ffRes = await ensureFfmpegInstalled({
                    autoMode,
                    runtime: detectedRuntime,
                    onProgress: (msg) => console.log(`[Offline STT] ${msg}`)
                });
                ffmpegInstalled = Boolean(ffRes?.installed);
                ffmpegAlreadyExists = Boolean(ffRes?.alreadyExists);
                if (!ffmpegInstalled && ffRes?.error) {
                    ffmpegError = ffRes.error;
                }
            } catch (ffErr) {
                ffmpegError = ffErr?.message || 'نصب خودکار ابزار ffmpeg ناموفق بود.';
                console.warn(`[Offline STT] ffmpeg setup warning: ${ffmpegError}`);
            }

            cachedBinaryCheck = null;
            const status = await getOfflineSttStatus(true);
            return {
                ...modelResult,
                engineInstalled,
                engineAlreadyExists,
                engineError,
                ffmpegInstalled,
                ffmpegAlreadyExists,
                ffmpegError,
                status
            };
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
    if (backgroundSetupAttempted || activeDownloadPromise) return;
    backgroundSetupAttempted = true;

    (async () => {
        const targetDir = path.join(MODELS_ROOT, DEFAULT_MODEL_NAME);
        const hasModel = isValidVoskModelDir(targetDir);
        const runtime = await detectRuntimeCapabilities(true);
        if (hasModel && runtime.hasVosk && runtime.hasFfmpeg) {
            return;
        }

        const missing = [
            !hasModel ? DEFAULT_MODEL_NAME : '',
            !runtime.hasVosk ? 'Vosk' : '',
            !runtime.hasFfmpeg ? 'ffmpeg' : ''
        ].filter(Boolean).join(' + ');

        console.log(`[Offline STT] Missing offline STT component(s) (${missing}) — starting automatic background setup...`);
        const res = await downloadPersianVoskModel({ autoMode: true });
        if (res?.status?.ready) {
            console.log('[Offline STT] Offline Persian STT is fully ready (model + Vosk + ffmpeg).');
        } else {
            if (res?.engineError) {
                console.warn(`[Offline STT] Background Vosk setup note: ${res.engineError}`);
            }
            if (res?.ffmpegError) {
                console.warn(`[Offline STT] Background ffmpeg setup note: ${res.ffmpegError}`);
            }
        }
    })().catch((err) => {
        console.warn(`[Offline STT] Auto-setup skipped (offline or unreachable): ${err?.message || err}`);
    });
}
