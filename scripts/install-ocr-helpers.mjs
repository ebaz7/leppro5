/**
 * Automatic & manual installer for Delkam's NATIVE PERSIAN (Farsi), strictly-offline,
 * low-RAM/low-CPU ONNX OCR helper engines (NO Arabic-only models, NO PyTorch, NO PaddlePaddle):
 *
 *   1. Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 — Native Persian quantized INT4 ONNX reader components:
 *        • printed       (Persian printed cheques, bank names, receipts, invoices)
 *        • numeric_math  (Serials, Sayadi 16-digit ID, IBAN, dates, amounts)
 *        • body / body95k (Persian body text & handwriting)
 *        • degraded      (Noisy / faded / purple cheque scans)
 *   2. iw4p/ketab-ocr — Native Persian pure ONNX 5.6M-param printed text & RTL specialist
 *
 * Usage:
 *   node scripts/install-ocr-helpers.mjs --auto        (called automatically by scripts/blue-green.ps1; safe exit 0 if offline)
 *   node scripts/install-ocr-helpers.mjs --force       (re-install packages & re-download models)
 *   node scripts/install-ocr-helpers.mjs --dry-run
 *   node scripts/install-ocr-helpers.mjs --skip-warmup
 *
 * Production OCR runs 100% offline with bounded CPU/RAM.
 */
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OCR_ROOT = path.join(ROOT_DIR, 'models', 'ocr');
const TINYOCR_DIR = path.join(OCR_ROOT, 'tinyocr');
const KETAB_CACHE_DIR = path.join(OCR_ROOT, 'ketab_ocr_cache');
const BINA_DIR = path.join(OCR_ROOT, 'bina_rizeh_int4');
const LAYOUT_ANCHORS_FILE = path.join(TINYOCR_DIR, 'sayadi_layout_anchors.json');
const RUNNER_PATH = path.join(__dirname, 'tinyocr-runner.py');

const DEFAULT_SAYADI_LAYOUT_ANCHORS = {
    version: '1.0',
    source: 'calibrated-refah-sayadi-sheet',
    canonicalSize: { width: 1600, height: 760 },
    notes: 'Normalized [x, y, w, h] anchors inside upright purple Sayadi cheque sheet. QR is used ONLY for geometric alignment, never decoded as primary data.',
    zones: {
        qr: [0.04, 0.13, 0.12, 0.23],
        serial: [0.16, 0.13, 0.24, 0.11],
        sayadiId: [0.16, 0.23, 0.26, 0.11],
        bankHeader: [0.38, 0.05, 0.26, 0.19],
        date: [0.65, 0.13, 0.23, 0.13],
        bodyWords: [0.05, 0.33, 0.90, 0.30],
        amount: [0.03, 0.64, 0.44, 0.17],
        signature: [0.60, 0.50, 0.36, 0.36],
        iban: [0.10, 0.80, 0.80, 0.15]
    }
};

const autoMode = process.argv.includes('--auto');
const force = process.argv.includes('--force');
const dryRun = process.argv.includes('--dry-run');
const skipWarmup = process.argv.includes('--skip-warmup');

const BINA_REPO_ID = 'Reza2kn/Bina-0.4-Rizeh-ONNX-INT4';

const PACKAGES = [
    'opencv-python-headless',
    'numpy',
    'pillow',
    'onnxruntime',
    'huggingface_hub',
    'ketab-ocr'
];

function getPythonCandidates() {
    if (process.platform !== 'win32') {
        return [
            { cmd: 'python3', prefixArgs: [] },
            { cmd: 'python', prefixArgs: [] }
        ];
    }
    const candidates = [
        { cmd: 'python', prefixArgs: [] },
        { cmd: 'py', prefixArgs: ['-3'] }
    ];
    const seen = new Set();
    const addExe = (exePath) => {
        if (!exePath) return;
        const norm = path.normalize(exePath);
        const key = norm.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        try {
            if (fs.existsSync(norm)) {
                candidates.push({ cmd: norm, prefixArgs: [] });
            }
        } catch {
            // ignore inaccessible path
        }
    };
    const scanDirs = [
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python'),
        path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'Programs', 'Python'),
        'C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python',
        process.env.ProgramFiles || 'C:\\Program Files',
        process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        'C:\\'
    ].filter(Boolean);
    for (const base of scanDirs) {
        try {
            if (!fs.existsSync(base)) continue;
            for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
                if (!entry.isDirectory()) continue;
                if (!/^python/i.test(entry.name)) continue;
                addExe(path.join(base, entry.name, 'python.exe'));
            }
        } catch {
            // ignore permission errors on system folders
        }
    }
    return candidates;
}

function findPython() {
    for (const cand of getPythonCandidates()) {
        try {
            execFileSync(cand.cmd, [...cand.prefixArgs, '--version'], { stdio: 'ignore', windowsHide: true });
            return cand;
        } catch {
            // try next binary
        }
    }
    return null;
}

function checkPythonDeps(py) {
    const code = [
        'import importlib.util, json',
        'mods = {"cv2": "cv2", "numpy": "numpy", "PIL": "PIL", "onnxruntime": "onnxruntime", "huggingface_hub": "huggingface_hub", "ketab_ocr": "ketab_ocr"}',
        'print(json.dumps({k: importlib.util.find_spec(v) is not None for k, v in mods.items()}))'
    ].join('; ');
    try {
        const out = execFileSync(py.cmd, [...py.prefixArgs, '-c', code], { encoding: 'utf8', windowsHide: true });
        return JSON.parse(out.trim().split(/\r?\n/).pop() || '{}');
    } catch {
        return {};
    }
}

function ensureDefaultLayoutAnchors() {
    if (dryRun) return false;
    fs.mkdirSync(TINYOCR_DIR, { recursive: true });
    if (fs.existsSync(LAYOUT_ANCHORS_FILE) && !force) {
        console.log(`[Persian OCR Helpers] Existing Sayadi layout anchors preserved: ${LAYOUT_ANCHORS_FILE}`);
        return false;
    }
    fs.writeFileSync(LAYOUT_ANCHORS_FILE, JSON.stringify(DEFAULT_SAYADI_LAYOUT_ANCHORS, null, 2), 'utf8');
    console.log(`[Persian OCR Helpers] Sayadi layout anchors written: ${LAYOUT_ANCHORS_FILE}`);
    return true;
}

function hasBinaComponentsOnDisk() {
    try {
        const compDir = path.join(BINA_DIR, 'components');
        if (!fs.existsSync(compDir)) return false;
        const walkHasOnnx = (dir, depth = 0) => {
            if (depth > 4) return false;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isFile() && entry.name.endsWith('.onnx')) return true;
                if (entry.isDirectory() && walkHasOnnx(full, depth + 1)) return true;
            }
            return false;
        };
        return walkHasOnnx(compDir);
    } catch {
        return false;
    }
}

async function main() {
    if (!dryRun) {
        fs.mkdirSync(TINYOCR_DIR, { recursive: true });
        fs.mkdirSync(KETAB_CACHE_DIR, { recursive: true });
        fs.mkdirSync(BINA_DIR, { recursive: true });
        ensureDefaultLayoutAnchors();
    }

    const py = findPython();
    if (!py) {
        const msg = '[Persian OCR Helpers] Python 3.10+ not found (checked PATH, py -3, Program Files, LocalAppData, C:\\Python*). Install Python 3.10+ to enable offline Persian OCR engines.';
        if (autoMode) {
            console.warn(msg);
            process.exit(0);
        }
        console.error(msg);
        process.exit(1);
    }

    const pyLabel = py.prefixArgs.length ? `${py.cmd} ${py.prefixArgs.join(' ')}` : py.cmd;
    console.log(`[Persian OCR Helpers] Python: ${pyLabel}`);
    console.log(`[Persian OCR Helpers] Mode: ${autoMode ? 'auto-update' : 'manual'}${force ? ' (force)' : ''}`);
    console.log(`[Persian OCR Helpers] Packages (Native Persian, NO PyTorch/PaddlePaddle): ${PACKAGES.join(', ')}`);
    console.log(`[Persian OCR Helpers] Bina-0.4-Rizeh Persian INT4 ONNX dir: ${BINA_DIR}`);
    console.log(`[Persian OCR Helpers] KetabOCR Persian offline cache dir: ${KETAB_CACHE_DIR}`);
    console.log(`[Persian OCR Helpers] Sayadi layout anchors file: ${LAYOUT_ANCHORS_FILE}`);

    if (dryRun) {
        console.log('[Persian OCR Helpers] Dry run complete — no changes made.');
        process.exit(0);
    }

    // 1) Install pure-ONNX Python packages only if missing (or --force)
    const status = checkPythonDeps(py);
    const missing = [];
    if (force || !status.cv2) missing.push('opencv-python-headless');
    if (force || !status.numpy) missing.push('numpy');
    if (force || !status.PIL) missing.push('pillow');
    if (force || !status.onnxruntime) missing.push('onnxruntime');
    if (force || !status.huggingface_hub) missing.push('huggingface_hub');
    if (force || !status.ketab_ocr) missing.push('ketab-ocr');

    if (missing.length > 0) {
        console.log(`[Persian OCR Helpers] Installing missing packages: ${missing.join(', ')}`);
        try {
            execFileSync(
                py.cmd,
                [...py.prefixArgs, '-m', 'pip', 'install', '--default-timeout', '90', ...(force ? ['--upgrade'] : []), ...missing],
                {
                    stdio: 'inherit',
                    windowsHide: true
                }
            );
        } catch (err) {
            const msg = `[Persian OCR Helpers] pip install warning: ${err?.message || err}`;
            if (autoMode) {
                console.warn(msg);
            } else {
                console.error(msg);
                process.exit(1);
            }
        }
    } else {
        console.log('[Persian OCR Helpers] All Python ONNX packages are already installed.');
    }

    const hfEndpoints = [
        process.env.HF_ENDPOINT || '',
        'https://hf-mirror.com'
    ].filter((val, idx, arr) => arr.indexOf(val) === idx);

    // 2) Download Native Persian Bina-0.4-Rizeh-ONNX-INT4 reader components + official inference.py
    if (force || !hasBinaComponentsOnDisk()) {
        console.log(`[Persian OCR Helpers] Downloading ${BINA_REPO_ID} (INT4 ONNX Persian readers)...`);
        const dlCode = [
            'import os, sys',
            'os.environ.pop("HF_HUB_OFFLINE", None)',
            'from huggingface_hub import snapshot_download',
            `snapshot_download(repo_id=${JSON.stringify(BINA_REPO_ID)}, local_dir=${JSON.stringify(BINA_DIR)}, allow_patterns=["*.py", "*.json", "components/**"], ignore_patterns=["*.md", "experimental-detectors/**"])`,
            'print("BINA_RIZEH_PERSIAN_ONNX_READY")'
        ].join('; ');
        let binaOk = false;
        let lastBinaErr = '';
        for (const ep of hfEndpoints) {
            const env = { ...process.env };
            if (ep) {
                env.HF_ENDPOINT = ep;
                console.log(`[Persian OCR Helpers] Retrying Bina-0.4-Rizeh download via mirror: ${ep}`);
            } else {
                delete env.HF_ENDPOINT;
            }
            try {
                execFileSync(py.cmd, [...py.prefixArgs, '-c', dlCode], { stdio: 'inherit', windowsHide: true, env });
                binaOk = true;
                break;
            } catch (err) {
                lastBinaErr = err?.message || String(err);
            }
        }
        if (!binaOk) {
            console.warn(`[Persian OCR Helpers] Bina-0.4-Rizeh download failed (direct & mirror): ${lastBinaErr}`);
        }
    } else {
        console.log('[Persian OCR Helpers] Bina-0.4-Rizeh Persian INT4 ONNX models already cached.');
    }

    // 3) Warm up offline Native Persian iw4p/ketab-ocr cache
    if (!skipWarmup) {
        const hasKetabFiles = (() => {
            try {
                return fs.readdirSync(KETAB_CACHE_DIR).some(f => f.includes('ketab'));
            } catch {
                return false;
            }
        })();
        if (force || !hasKetabFiles) {
            console.log('[Persian OCR Helpers] Warming up iw4p/ketab-ocr Persian offline cache...');
            const warmupCode = [
                'import os',
                `os.environ["HF_HUB_CACHE"] = ${JSON.stringify(KETAB_CACHE_DIR)}`,
                'os.environ.pop("HF_HUB_OFFLINE", None)',
                'from ketab_ocr import KetabOCR',
                'KetabOCR.from_hub()',
                'print("KETAB_OCR_PERSIAN_READY")'
            ].join('; ');
            let ketabOk = false;
            let lastKetabErr = '';
            for (const ep of hfEndpoints) {
                const env = { ...process.env };
                if (ep) {
                    env.HF_ENDPOINT = ep;
                    console.log(`[Persian OCR Helpers] Retrying KetabOCR cache warmup via mirror: ${ep}`);
                } else {
                    delete env.HF_ENDPOINT;
                }
                try {
                    execFileSync(py.cmd, [...py.prefixArgs, '-c', warmupCode], { stdio: 'inherit', windowsHide: true, env });
                    ketabOk = true;
                    break;
                } catch (err) {
                    lastKetabErr = err?.message || String(err);
                }
            }
            if (!ketabOk) {
                console.warn('[Persian OCR Helpers] KetabOCR cache warmup failed (direct & mirror):', lastKetabErr);
            }
        } else {
            console.log('[Persian OCR Helpers] KetabOCR Persian offline cache already present.');
        }
    }

    // 4) Run final offline activation probe so Option 10 shows exact active engine readiness
    if (fs.existsSync(RUNNER_PATH)) {
        try {
            const probeOut = execFileSync(
                py.cmd,
                [...py.prefixArgs, RUNNER_PATH, '--probe-helpers', '--model-dir', TINYOCR_DIR],
                { encoding: 'utf8', windowsHide: true }
            );
            const lastLine = probeOut.trim().split(/\r?\n/).pop() || '{}';
            const probe = JSON.parse(lastLine);
            if (probe?.success) {
                console.log(
                    `[Persian OCR Helpers] Activation Probe => onnxruntime:${probe.onnxruntime ? 'OK' : 'MISSING'} | opencv:${probe.opencv ? 'OK' : 'MISSING'} | bina:${probe.binaReady ? 'OK' : 'PENDING'} | ketab-ocr:${probe.ketabOcr ? 'OK' : 'MISSING'} | layout-anchors:${probe.layoutAnchorsPresent ? 'OK' : 'DEFAULT'} | layout-onnx:${probe.layoutModelPresent ? 'OK' : 'GEOM+QR'}`
                );
            }
        } catch (err) {
            console.warn(`[Persian OCR Helpers] Activation probe warning: ${err?.message || err}`);
        }
    }

    console.log('[Persian OCR Helpers] Setup complete. All engines are native Persian and run 100% offline.');
    process.exit(0);
}

main().catch((err) => {
    console.warn(`[Persian OCR Helpers] Unexpected warning: ${err?.message || err}`);
    process.exit(autoMode ? 0 : 1);
});
