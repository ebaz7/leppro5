/**
 * Strictly offline, server-side Speech-to-Text service.
 * Uses downloaded model files placed inside ./models/stt/ (never calls cloud APIs).
 * Primary Persian engine: Vosk (vosk-model-small-fa-0.42, ~47 MB) with packages in ./models/stt/pydeps.
 * Optional fallbacks if installed on server: faster-whisper, openai-whisper, or whisper-cli.
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import {
    downloadModel,
    downloadLargeModel,
    ensurePythonVoskInstalled,
    ensureFfmpegInstalled,
    findExistingFfmpeg,
    detectPythonRuntime,
    buildPythonEnv,
    canImportVosk,
    DEFAULT_MODEL_NAME,
    DEFAULT_LARGE_MODEL_NAME,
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
const DEFAULT_PERSIAN_INITIAL_PROMPT = 'دستور پرداخت، فاکتور، حواله، چک صیادی، شبا، بانک ملت، ملی، تجارت، صادرات، سپه، شرکت، کارخانه، انبار، ارسال، تایید، هماهنگی، میلیون تومان، ریال، بابت، لطفاً';
export { DEFAULT_MODEL_NAME, DEFAULT_LARGE_MODEL_NAME, MODELS_ROOT, PYDEPS_DIR };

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

export function pickBestEngineAndModel(runtime, models) {
    const fwModel = models.find(m => m.engine === 'faster-whisper');
    if (fwModel && runtime.pythonRuntime && runtime.hasFasterWhisper) {
        return { engine: 'faster-whisper', tier: 'whisper', model: fwModel, modelPath: path.join(MODELS_ROOT, fwModel.name) };
    }
    const ptModel = models.find(m => m.engine === 'whisper');
    if (ptModel && runtime.pythonRuntime && runtime.hasWhisperPy) {
        return { engine: 'whisper', tier: 'whisper', model: ptModel, modelPath: path.join(MODELS_ROOT, ptModel.name) };
    }
    const ggmlModel = models.find(m => m.engine === 'whisper-cli');
    if (ggmlModel && runtime.hasWhisperCli) {
        return { engine: 'whisper-cli', tier: 'whisper', model: ggmlModel, modelPath: path.join(MODELS_ROOT, ggmlModel.name) };
    }
    if (runtime.pythonRuntime && runtime.hasVosk) {
        const voskModels = models.filter(m => m.engine === 'vosk');
        const largeFaVosk = voskModels.find(m => /fa/i.test(m.name) && !/small/i.test(m.name));
        if (largeFaVosk) {
            return { engine: 'vosk', tier: 'large', model: largeFaVosk, modelPath: path.join(MODELS_ROOT, largeFaVosk.name) };
        }
        const smallFa05Vosk = voskModels.find(m => /small.*fa.*0\.5/i.test(m.name));
        if (smallFa05Vosk) {
            return { engine: 'vosk', tier: 'small', model: smallFa05Vosk, modelPath: path.join(MODELS_ROOT, smallFa05Vosk.name) };
        }
        const anyFaVosk = voskModels.find(m => /fa/i.test(m.name)) || voskModels[0];
        if (anyFaVosk) {
            const tier = !/small/i.test(anyFaVosk.name) && Number(anyFaVosk.sizeMB || 0) >= 300 ? 'large' : 'small';
            return { engine: 'vosk', tier, model: anyFaVosk, modelPath: path.join(MODELS_ROOT, anyFaVosk.name) };
        }
    }
    return null;
}

export async function getOfflineSttStatus(forceRefresh = false) {
    const runtime = await detectRuntimeCapabilities(forceRefresh);
    const models = listInstalledModels();
    const selected = pickBestEngineAndModel(runtime, models);

    const hasAnyModel = models.length > 0;
    const hasAnyEngine = Boolean(runtime.hasVosk || runtime.hasFasterWhisper || runtime.hasWhisperPy || runtime.hasWhisperCli);
    const hasLargeModel = models.some(m => m.engine === 'vosk' && /fa/i.test(m.name) && !/small/i.test(m.name));
    const ready = Boolean(runtime.hasFfmpeg && selected);

    let hint = '';
    if (!runtime.hasFfmpeg) {
        hint = 'ابزار ffmpeg روی سرور نصب نیست. روی دکمه «نصب مدل، موتور Vosk و ffmpeg» کلیک کنید تا به‌صورت خودکار در پوشه پروژه نصب شود.';
    } else if (!hasAnyModel && !hasAnyEngine) {
        hint = 'فایل مدل آفلاین فارسی و موتور Vosk هنوز روی سرور نصب نشده‌اند. روی دکمه «نصب مدل و موتور آفلاین (Vosk)» کلیک کنید تا هر دو به‌صورت خودکار نصب شوند.';
    } else if (!hasAnyModel) {
        hint = 'فایل مدل آفلاین فارسی روی سرور دانلود نشده است. از دکمه نصب خودکار یا مسیر models/stt استفاده کنید.';
    } else if (!hasAnyEngine) {
        hint = 'مدل فارسی روی سرور موجود است، اما موتور پایتون Vosk هنوز نصب نشده است. روی دکمه «نصب مدل و موتور آفلاین (Vosk)» کلیک کنید تا به‌صورت خودکار در پوشه پروژه نصب شود.';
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
        hasLargeModel,
        modelTier: selected?.tier || null,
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
    // Speech-band filtering + dynamic loudness normalization improves Persian consonant recognition
    // on noisy mobile/desktop recordings; falls back cleanly to plain conversion if a filter is unavailable.
    try {
        await execFileAsync(ffmpegCmd, [
            '-y',
            '-i', inputPath,
            '-af', 'highpass=f=80,lowpass=f=7600,dynaudnorm=f=150:g=15:p=0.90:m=6.0,aresample=16000',
            '-ac', '1',
            '-ar', '16000',
            '-f', 'wav',
            '-acodec', 'pcm_s16le',
            outputWavPath
        ], { timeout: 60_000, windowsHide: true });
        return;
    } catch {
        // fallback to plain conversion below
    }

    await execFileAsync(ffmpegCmd, [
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

    let runtime = await detectRuntimeCapabilities(false);
    if (!runtime.hasFfmpeg) {
        // Re-check once without cache in case background installer just finished
        runtime = await detectRuntimeCapabilities(true);
    }
    const models = listInstalledModels();
    const selected = pickBestEngineAndModel(runtime, models);

    if (!runtime.hasFfmpeg) {
        return {
            success: false,
            needsEngine: true,
            error: 'ابزار ffmpeg روی سرور در دسترس نیست. مدیر سیستم از بخش تنظیمات می‌تواند دکمه «نصب مدل، موتور Vosk و ffmpeg» را بزند یا آپدیت را اجرا کند.'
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
                ? 'مدل آفلاین روی سرور موجود است اما موتور پایتون Vosk هنوز نصب نشده است. مدیر سیستم می‌تواند از بخش تنظیمات دکمه نصب خودکار Vosk را بزند.'
                : 'مدل آفلاین فارسی روی سرور دانلود نشده است. مدیر سیستم از بخش تنظیمات می‌تواند مدل و موتور را دانلود کند.'
        };
    }

    const tempWav = makeTempPath('.wav');
    try {
        await convertToMono16kWav(inputPath, tempWav, runtime.ffmpegCmd || 'ffmpeg');

        if (selected.engine === 'whisper-cli') {
            const { stdout } = await execFileAsync('whisper-cli', [
                '-m', selected.modelPath,
                '-f', tempWav,
                '-l', opts.language || 'fa',
                '-nt'
            ], { timeout: 180_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
            const text = String(stdout || '').trim();
            return { success: true, text, engine: 'whisper-cli', model: selected.model.name };
        }

        const pyRuntime = runtime.pythonRuntime;
        const runnerArgs = [
            ...pyRuntime.prefixArgs,
            RUNNER_SCRIPT,
            '--audio', tempWav,
            '--model-dir', selected.modelPath,
            '--engine', selected.engine,
            '--language', opts.language || 'fa'
        ];
        if (selected.engine === 'faster-whisper' || selected.engine === 'whisper') {
            runnerArgs.push('--initial-prompt', opts.initialPrompt || DEFAULT_PERSIAN_INITIAL_PROMPT);
        }
        const { stdout } = await execFileAsync(pyRuntime.cmd, runnerArgs, {
            timeout: 180_000,
            windowsHide: true,
            maxBuffer: 4 * 1024 * 1024,
            env: buildPythonEnv(process.env)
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

export async function downloadPersianVoskModel({ autoMode = false, modelTier = 'small' } = {}) {
    if (activeDownloadPromise) {
        return await activeDownloadPromise;
    }
    const isLarge = modelTier === 'large';
    activeDownloadPromise = (async () => {
        try {
            const modelResult = isLarge
                ? await downloadLargeModel({
                    targetRoot: MODELS_ROOT,
                    autoMode,
                    onProgress: (msg) => console.log(`[Offline STT] ${msg}`)
                })
                : await downloadModel({ targetRoot: MODELS_ROOT, autoMode });

            let engineInstalled = false;
            let engineAlreadyExists = false;
            let engineError = null;
            let detectedRuntime = null;
            try {
                const pipRes = await ensurePythonVoskInstalled({
                    autoMode,
                    onProgress: (msg) => console.log(`[Offline STT] ${msg}`)
                });
                engineInstalled = Boolean(pipRes?.installed);
                engineAlreadyExists = Boolean(pipRes?.alreadyExists);
                detectedRuntime = pipRes?.runtime || null;
                if (!engineInstalled && pipRes?.error) {
                    engineError = pipRes.error;
                }
            } catch (pipErr) {
                engineError = pipErr?.message || 'نصب خودکار کتابخانه پایتون vosk ناموفق بود.';
                console.warn(`[Offline STT] Vosk engine setup warning: ${engineError}`);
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
