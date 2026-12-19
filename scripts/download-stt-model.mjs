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
import AdmZip from 'adm-zip';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const MODELS_ROOT = path.join(ROOT_DIR, 'models', 'stt');
export const PYDEPS_DIR = path.join(MODELS_ROOT, 'pydeps');
export const EMBED_PYTHON_DIR = path.join(MODELS_ROOT, 'python-embed');
export const PIP_CACHE_DIR = path.join(ROOT_DIR, '.cache', 'pip');

export const DEFAULT_MODEL_NAME = 'vosk-model-small-fa-0.42';
export const DEFAULT_MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-small-fa-0.42.zip';
const EMBED_PYTHON_URL = 'https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip';
const GET_PIP_URL = 'https://bootstrap.pypa.io/get-pip.py';

const ALLOWED_MODEL_HOSTS = new Set(['alphacephei.com', 'www.alphacephei.com']);
const ALLOWED_PYTHON_HOSTS = new Set(['www.python.org', 'python.org']);
const ALLOWED_PIP_HOSTS = new Set(['bootstrap.pypa.io']);

const MAX_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB safety cap
const MAX_EXTRACTED_BYTES = 600 * 1024 * 1024; // 600 MB zip-bomb safety cap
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
    let response;
    try {
        response = await fetch(parsedUrl.toString(), {
            signal: controller.signal,
            redirect: 'follow',
            headers: { 'User-Agent': 'Delkam-Offline-STT-Installer/1.1' }
        });
    } finally {
        clearTimeout(timeout);
    }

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
}

export function isModelInstalled(targetRoot = MODELS_ROOT) {
    const targetDir = path.join(targetRoot, DEFAULT_MODEL_NAME);
    return fs.existsSync(path.join(targetDir, 'am')) || fs.existsSync(path.join(targetDir, 'conf'));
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

export async function detectPythonRuntime({ require64Bit = false } = {}) {
    const candidates = [];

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

async function runPipInstallVosk(runtime, pyEnv, onProgress) {
    fs.mkdirSync(PYDEPS_DIR, { recursive: true });
    fs.mkdirSync(PIP_CACHE_DIR, { recursive: true });

    if (!(await hasPip(runtime, pyEnv))) {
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
            // will try get-pip below if still missing
        }
    }

    if (!(await hasPip(runtime, pyEnv))) {
        await bootstrapPipWithGetPip(runtime, pyEnv, onProgress, false);
    }

    const proxyUrl = resolveProxyUrl(pyEnv);
    if (typeof onProgress === 'function') {
        const proxyHint = proxyUrl ? ` via proxy ${maskCredentialsInText(proxyUrl)}` : '';
        onProgress(`[STT Installer] Installing "vosk" into models/stt/pydeps using Python ${runtime.version}${proxyHint}...`);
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

    try {
        await execFileAsync(runtime.cmd, [
            ...runtime.prefixArgs,
            '-m', 'pip', 'install',
            '--target', PYDEPS_DIR,
            ...commonFlags,
            'vosk'
        ], {
            timeout: 180_000,
            windowsHide: true,
            maxBuffer: 8 * 1024 * 1024,
            env: pyEnv
        });
    } catch (targetErr) {
        // Fallback: try direct install (handles rare pip versions with --target issues on non-embedded Linux)
        if (runtime.isEmbedded) throw targetErr;
        try {
            await execFileAsync(runtime.cmd, [
                ...runtime.prefixArgs,
                '-m', 'pip', 'install',
                ...commonFlags,
                ...(process.platform !== 'win32' ? ['--break-system-packages'] : []),
                'vosk'
            ], {
                timeout: 180_000,
                windowsHide: true,
                maxBuffer: 8 * 1024 * 1024,
                env: pyEnv
            });
        } catch {
            throw targetErr;
        }
    }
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
        await runPipInstallVosk(runtime, pyEnv, onProgress);
    } catch (firstErr) {
        // On Windows, if system Python (e.g. 32-bit, Python 3.13/3.14 without wheel, or broken SSL/pip) failed,
        // automatically fall back to our isolated 64-bit Python 3.11 embeddable runtime!
        if (process.platform === 'win32' && !runtime.isEmbedded) {
            if (typeof onProgress === 'function') {
                onProgress(`[STT Installer] System Python (${runtime.version}) could not install vosk (${summarizeExecError(firstErr)}). Retrying with isolated portable Python 3.11...`);
            }
            const embedRuntime = await installWindowsEmbeddedPython({ onProgress, autoMode });
            await runPipInstallVosk(embedRuntime, pyEnv, onProgress);
            runtime = embedRuntime;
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
                const pipRes = await ensurePythonVoskInstalled({
                    autoMode: isAuto,
                    onProgress: (msg) => console.log(msg)
                });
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
    })().catch((err) => {
        console.error('[STT Installer] Failed:', maskCredentialsInText(err?.message || err));
        process.exit(1);
    });
}
