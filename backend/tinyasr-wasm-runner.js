/**
 * Strictly offline Telegram TinyASR WebAssembly runner for Node.js.
 * Loads official quantized Persian INT4 model (fa.tzf), Silero VAD (silero_vad.onnx),
 * optional paragrapher (tinypar.tpar), and single-threaded SIMD128 runtime (tinyasr.wasm)
 * from ./models/stt/tinyasr/ with zero Python or native compilation dependencies.
 */
import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';

export const TINYASR_MODEL_NAME = 'tinyasr-fa';
export const TINYASR_FILES = {
    wasm: 'tinyasr.wasm',
    asr: 'fa.tzf',
    vad: 'silero_vad.onnx',
    para: 'tinypar.tpar'
};

const CHUNK_SAMPLES = 80_000; // 5 seconds at 16 kHz
const DEFAULT_BEAM = 4;
const DEFAULT_CONTEXT_BIAS = 1.5;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');

let cachedRuntime = null;
let tinyAsrLock = Promise.resolve();

export function getTinyAsrDir(modelsRoot) {
    return path.join(modelsRoot, 'tinyasr');
}

export function isTinyAsrDirValid(tinyAsrDir) {
    try {
        if (!tinyAsrDir || !fs.existsSync(tinyAsrDir) || !fs.statSync(tinyAsrDir).isDirectory()) {
            return false;
        }
        const wasmPath = path.join(tinyAsrDir, TINYASR_FILES.wasm);
        const asrPath = path.join(tinyAsrDir, TINYASR_FILES.asr);
        const vadPath = path.join(tinyAsrDir, TINYASR_FILES.vad);
        if (!fs.existsSync(wasmPath) || !fs.existsSync(asrPath) || !fs.existsSync(vadPath)) {
            return false;
        }
        const wasmStat = fs.statSync(wasmPath);
        const asrStat = fs.statSync(asrPath);
        const vadStat = fs.statSync(vadPath);
        return (
            wasmStat.isFile() && wasmStat.size > 100 * 1024 &&
            asrStat.isFile() && asrStat.size > 10 * 1024 * 1024 &&
            vadStat.isFile() && vadStat.size > 100 * 1024
        );
    } catch {
        return false;
    }
}

export function resetTinyAsrCache() {
    if (cachedRuntime) {
        try {
            if (cachedRuntime.modelsPtr && typeof cachedRuntime.exports?.tinyasr_free === 'function') {
                cachedRuntime.exports.tinyasr_free(cachedRuntime.modelsPtr);
            }
        } catch {
            // ignore cleanup errors on shutdown/reload
        }
        cachedRuntime = null;
    }
}

process.once('exit', resetTinyAsrCache);

function buildMtimeSignature(tinyAsrDir) {
    const names = [TINYASR_FILES.wasm, TINYASR_FILES.asr, TINYASR_FILES.vad, TINYASR_FILES.para];
    return names.map((name) => {
        const p = path.join(tinyAsrDir, name);
        try {
            const st = fs.statSync(p);
            return `${name}:${st.size}:${Math.floor(st.mtimeMs)}`;
        } catch {
            return `${name}:missing`;
        }
    }).join('|');
}

function createWasmHelpers(exports) {
    const memU8 = () => new Uint8Array(exports.memory.buffer);

    const putBytes = (u8) => {
        const ptr = exports.tinyasr_alloc(u8.length);
        if (!ptr && u8.length > 0) {
            throw new Error('TinyASR WASM memory allocation failed');
        }
        memU8().set(u8, ptr);
        return [ptr, u8.length];
    };

    const freeBuf = ([ptr, len]) => {
        if (ptr && len > 0) {
            exports.tinyasr_dealloc(ptr, len);
        }
    };

    const putCStr = (s) => {
        const encoded = textEncoder.encode(String(s || ''));
        const buf = new Uint8Array(encoded.length + 1);
        buf.set(encoded, 0);
        buf[encoded.length] = 0;
        return putBytes(buf);
    };

    const readCStr = (ptr) => {
        if (!ptr) return '';
        const u8 = memU8();
        let end = ptr;
        while (end < u8.length && u8[end] !== 0) {
            end++;
        }
        return textDecoder.decode(u8.subarray(ptr, end));
    };

    return { memU8, putBytes, freeBuf, putCStr, readCStr };
}

function loadTinyAsrRuntime(tinyAsrDir) {
    if (!isTinyAsrDirValid(tinyAsrDir)) {
        throw new Error('فایل‌های مدل Telegram TinyASR به‌طور کامل روی سرور نصب نشده‌اند.');
    }

    const mtimeKey = buildMtimeSignature(tinyAsrDir);
    if (cachedRuntime && cachedRuntime.tinyAsrDir === tinyAsrDir && cachedRuntime.mtimeKey === mtimeKey) {
        return cachedRuntime;
    }

    resetTinyAsrCache();

    const wasmBytes = fs.readFileSync(path.join(tinyAsrDir, TINYASR_FILES.wasm));
    const asrBytes = fs.readFileSync(path.join(tinyAsrDir, TINYASR_FILES.asr));
    const vadBytes = fs.readFileSync(path.join(tinyAsrDir, TINYASR_FILES.vad));
    const paraPath = path.join(tinyAsrDir, TINYASR_FILES.para);
    const paraBytes = fs.existsSync(paraPath) && fs.statSync(paraPath).size > 1024
        ? fs.readFileSync(paraPath)
        : null;

    const wasmModule = new WebAssembly.Module(wasmBytes);
    const wasmInstance = new WebAssembly.Instance(wasmModule, {
        env: {
            now: () => performance.now() / 1000
        }
    });
    const exports = wasmInstance.exports;
    const h = createWasmHelpers(exports);

    const asrBuf = h.putBytes(asrBytes);
    const vadBuf = h.putBytes(vadBytes);
    const errPtr = exports.tinyasr_alloc(512);
    let modelsPtr = 0;
    let loadErr = '';
    try {
        h.memU8()[errPtr] = 0;
        modelsPtr = exports.tinyasr_load(asrBuf[0], asrBuf[1], vadBuf[0], vadBuf[1], errPtr, 512);
        loadErr = h.readCStr(errPtr);
    } finally {
        h.freeBuf(asrBuf);
        h.freeBuf(vadBuf);
        exports.tinyasr_dealloc(errPtr, 512);
    }

    if (!modelsPtr) {
        throw new Error(`TinyASR model load failed: ${loadErr || 'unknown error'}`);
    }

    let hasPara = false;
    if (paraBytes && typeof exports.tinyasr_set_para === 'function') {
        const paraBuf = h.putBytes(paraBytes);
        const pErrPtr = exports.tinyasr_alloc(512);
        try {
            h.memU8()[pErrPtr] = 0;
            const ok = exports.tinyasr_set_para(modelsPtr, paraBuf[0], paraBuf[1], pErrPtr, 512);
            hasPara = Boolean(ok);
        } catch {
            hasPara = false;
        } finally {
            h.freeBuf(paraBuf);
            exports.tinyasr_dealloc(pErrPtr, 512);
        }
    }

    cachedRuntime = {
        tinyAsrDir,
        mtimeKey,
        exports,
        helpers: h,
        modelsPtr,
        hasPara,
        version: typeof exports.tinyasr_version === 'function' ? exports.tinyasr_version() : null
    };
    return cachedRuntime;
}

/**
 * Parses a standard RIFF/WAVE file (16-bit PCM or 32-bit IEEE float) into mono Float32 [-1, 1].
 * Properly walks RIFF subchunks so ffmpeg metadata chunks (LIST/INFO/JUNK) before `data` work safely.
 */
export function parseWavToFloat32Mono16k(wavPath) {
    const buf = fs.readFileSync(wavPath);
    if (buf.length < 44) {
        throw new Error('WAV file is too short.');
    }
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error('Invalid WAV header.');
    }

    let audioFormat = 0;
    let numChannels = 0;
    let sampleRate = 0;
    let bitsPerSample = 0;
    let dataOffset = -1;
    let dataSize = 0;

    let offset = 12;
    while (offset + 8 <= buf.length) {
        const chunkId = buf.toString('ascii', offset, offset + 4);
        const chunkSize = buf.readUInt32LE(offset + 4);
        const payloadStart = offset + 8;

        if (chunkId === 'fmt ' && payloadStart + 16 <= buf.length) {
            audioFormat = buf.readUInt16LE(payloadStart);
            numChannels = buf.readUInt16LE(payloadStart + 2);
            sampleRate = buf.readUInt32LE(payloadStart + 4);
            bitsPerSample = buf.readUInt16LE(payloadStart + 14);
        } else if (chunkId === 'data') {
            dataOffset = payloadStart;
            dataSize = Math.min(chunkSize, buf.length - payloadStart);
            break;
        }

        const nextOffset = payloadStart + chunkSize + (chunkSize & 1);
        if (nextOffset <= offset) break;
        offset = nextOffset;
    }

    if (dataOffset < 0 || dataSize <= 0) {
        throw new Error('WAV data chunk not found.');
    }
    if (numChannels < 1) {
        throw new Error('Invalid WAV channel count.');
    }
    if (sampleRate !== 16000) {
        throw new Error(`Expected 16000 Hz WAV for TinyASR, got ${sampleRate} Hz.`);
    }

    const bytesPerSample = bitsPerSample / 8;
    if ((audioFormat !== 1 || bitsPerSample !== 16) && (audioFormat !== 3 || bitsPerSample !== 32)) {
        throw new Error(`Unsupported WAV encoding (format=${audioFormat}, bits=${bitsPerSample}).`);
    }

    const frameSize = bytesPerSample * numChannels;
    const numFrames = Math.floor(dataSize / frameSize);
    const pcm = new Float32Array(numFrames);

    if (audioFormat === 1 && bitsPerSample === 16) {
        if (numChannels === 1) {
            for (let i = 0; i < numFrames; i++) {
                pcm[i] = buf.readInt16LE(dataOffset + i * 2) / 32768.0;
            }
        } else {
            for (let i = 0; i < numFrames; i++) {
                let sum = 0;
                const base = dataOffset + i * frameSize;
                for (let c = 0; c < numChannels; c++) {
                    sum += buf.readInt16LE(base + c * 2) / 32768.0;
                }
                pcm[i] = sum / numChannels;
            }
        }
    } else {
        // 32-bit IEEE float
        for (let i = 0; i < numFrames; i++) {
            let sum = 0;
            const base = dataOffset + i * frameSize;
            for (let c = 0; c < numChannels; c++) {
                sum += buf.readFloatLE(base + c * 4);
            }
            pcm[i] = sum / numChannels;
        }
    }

    return pcm;
}

export function normalizeTinyAsrPersianText(rawText) {
    if (!rawText) return '';
    return String(rawText)
        .replace(/\u064a/g, '\u06cc') // Arabic Yeh -> Persian Yeh
        .replace(/\u0649/g, '\u06cc') // Alef Maksura -> Persian Yeh
        .replace(/\u0643/g, '\u06a9') // Arabic Kaf -> Persian Kaf
        .replace(/\u06c0/g, '\u0647\u200c\u06cc')
        .replace(/[ \t]+/g, ' ')
        .replace(/[ \t]*\n[ \t]*/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function joinTinyAsrWords(words) {
    if (!Array.isArray(words) || words.length === 0) return '';
    let out = '';
    for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (!w || typeof w.text !== 'string') continue;
        if (w.text === '\n' || w.text === '\n\n') {
            out += w.text;
            continue;
        }
        const prev = i > 0 ? words[i - 1] : null;
        const prevIsNewline = Boolean(prev && (prev.text === '\n' || prev.text === '\n\n'));
        if (out.length > 0 && !prevIsNewline && !w.join) {
            out += ' ';
        }
        out += w.text;
    }
    return out;
}

function runTinyAsrSync(wavPath, tinyAsrDir, opts = {}) {
    const rt = loadTinyAsrRuntime(tinyAsrDir);
    const { exports: x, helpers: h, modelsPtr } = rt;

    const pcm = parseWavToFloat32Mono16k(wavPath);
    if (pcm.length === 0) {
        return { success: true, text: '', engine: 'tinyasr', model: TINYASR_MODEL_NAME };
    }

    const lang = String(opts.language || 'fa').trim().toLowerCase() || 'fa';
    const beam = Number.isFinite(Number(opts.beam)) && Number(opts.beam) >= 0 ? Number(opts.beam) : DEFAULT_BEAM;
    const domainPrompt = String(opts.domainPrompt || '').trim();

    const langBuf = h.putCStr(lang);
    const errPtr = x.tinyasr_alloc(512);
    let fileHandle = 0;
    let initErr = '';
    try {
        h.memU8()[errPtr] = 0;
        fileHandle = x.tinyasr_file_new(modelsPtr, langBuf[0], beam, errPtr, 512);
        initErr = h.readCStr(errPtr);
    } finally {
        h.freeBuf(langBuf);
        x.tinyasr_dealloc(errPtr, 512);
    }

    if (!fileHandle) {
        throw new Error(`tinyasr_file_new failed: ${initErr || 'unknown error'}`);
    }

    const allWords = [];
    const drain = () => {
        for (let r; (r = x.tinyasr_file_next(fileHandle));) {
            const rawJson = h.readCStr(r);
            if (!rawJson) continue;
            try {
                const parsed = JSON.parse(rawJson);
                if (Array.isArray(parsed)) {
                    for (const item of parsed) {
                        allWords.push(item);
                    }
                }
            } catch {
                // ignore malformed segment
            }
        }
    };

    try {
        if (domainPrompt && typeof x.tinyasr_file_set_context === 'function') {
            const titleBuf = h.putCStr('');
            const descBuf = h.putCStr(domainPrompt);
            const capBuf = h.putCStr('');
            try {
                const bias = Number.isFinite(Number(opts.contextBias)) ? Number(opts.contextBias) : DEFAULT_CONTEXT_BIAS;
                x.tinyasr_file_set_context(fileHandle, titleBuf[0], descBuf[0], capBuf[0], bias);
            } catch {
                // context biasing is optional; continue safely
            } finally {
                h.freeBuf(titleBuf);
                h.freeBuf(descBuf);
                h.freeBuf(capBuf);
            }
        }

        for (let offset = 0; offset < pcm.length; offset += CHUNK_SAMPLES) {
            const chunk = pcm.subarray(offset, Math.min(offset + CHUNK_SAMPLES, pcm.length));
            const byteLen = chunk.length * 4;
            const ptr = x.tinyasr_alloc(byteLen);
            if (!ptr) {
                throw new Error('TinyASR WASM chunk allocation failed');
            }
            try {
                new Float32Array(x.memory.buffer, ptr, chunk.length).set(chunk);
                x.tinyasr_file_push(fileHandle, ptr, chunk.length);
            } finally {
                x.tinyasr_dealloc(ptr, byteLen);
            }
            drain();
        }

        x.tinyasr_file_finish(fileHandle);
        drain();
    } finally {
        x.tinyasr_file_free(fileHandle);
    }

    const joined = joinTinyAsrWords(allWords);
    const text = lang === 'fa' ? normalizeTinyAsrPersianText(joined) : joined.trim();
    return {
        success: true,
        text,
        engine: 'tinyasr',
        model: TINYASR_MODEL_NAME
    };
}

/**
 * Serialized async wrapper around TinyASR WASM inference.
 * Guarantees safe single-threaded WASM memory usage under concurrent server requests.
 */
export async function transcribeWithTinyAsr(wavPath, tinyAsrDir, opts = {}) {
    const task = async () => runTinyAsrSync(wavPath, tinyAsrDir, opts);
    const next = tinyAsrLock.then(task, task);
    tinyAsrLock = next.then(() => undefined, () => undefined);
    return await next;
}
