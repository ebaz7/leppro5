/**
 * Pure-JavaScript / WebAssembly audio decoder fallback (no ffmpeg binary required).
 * Decodes Bale/Telegram voice notes (.ogg / .oga / .opus via ogg-opus-decoder WASM)
 * and standard PCM/Float .wav files into 16 kHz mono 16-bit PCM WAV for TinyASR.
 */
import fs from 'fs';

const TARGET_SAMPLE_RATE = 16000;

export function detectAudioContainer(buffer, filePath = '') {
    if (Buffer.isBuffer(buffer) && buffer.length >= 12) {
        if (buffer.toString('ascii', 0, 4) === 'OggS') return 'ogg';
        if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') return 'wav';
    }
    const lower = String(filePath || '').toLowerCase();
    if (lower.endsWith('.ogg') || lower.endsWith('.oga') || lower.endsWith('.opus')) return 'ogg';
    if (lower.endsWith('.wav')) return 'wav';
    return null;
}

export function canDecodeVoiceFileWithoutFfmpeg(filePath) {
    try {
        if (!filePath || !fs.existsSync(filePath)) return false;
        const fd = fs.openSync(filePath, 'r');
        try {
            const header = Buffer.alloc(12);
            const bytesRead = fs.readSync(fd, header, 0, 12, 0);
            return Boolean(detectAudioContainer(header.subarray(0, bytesRead), filePath));
        } finally {
            fs.closeSync(fd);
        }
    } catch {
        return false;
    }
}

export function downmixAndResampleTo16k(channelData, sourceRate, sampleCount) {
    const channels = Array.isArray(channelData) ? channelData : [];
    if (channels.length === 0 || !sourceRate || sourceRate <= 0) {
        return new Float32Array(0);
    }
    const totalFrames = Number.isFinite(sampleCount) && sampleCount > 0
        ? Math.min(sampleCount, channels[0].length)
        : channels[0].length;
    if (totalFrames <= 0) {
        return new Float32Array(0);
    }

    // Step 1: downmix to mono
    let mono;
    if (channels.length === 1) {
        mono = channels[0].subarray(0, totalFrames);
    } else {
        mono = new Float32Array(totalFrames);
        const chCount = channels.length;
        for (let i = 0; i < totalFrames; i++) {
            let sum = 0;
            for (let c = 0; c < chCount; c++) {
                sum += channels[c][i] || 0;
            }
            mono[i] = sum / chCount;
        }
    }

    if (sourceRate === TARGET_SAMPLE_RATE) {
        return mono instanceof Float32Array ? mono : Float32Array.from(mono);
    }

    // Step 2: downsample / resample cleanly to 16 kHz
    const ratio = sourceRate / TARGET_SAMPLE_RATE;
    const outLen = Math.max(1, Math.floor(totalFrames / ratio));
    const out = new Float32Array(outLen);

    if (ratio > 1) {
        // Windowed box averaging reduces aliasing (e.g., exact 3:1 average for 48 kHz -> 16 kHz)
        for (let i = 0; i < outLen; i++) {
            const start = Math.floor(i * ratio);
            const end = Math.min(totalFrames, Math.floor((i + 1) * ratio));
            if (end <= start) {
                out[i] = mono[Math.min(start, totalFrames - 1)] || 0;
                continue;
            }
            let sum = 0;
            for (let j = start; j < end; j++) {
                sum += mono[j];
            }
            out[i] = sum / (end - start);
        }
    } else {
        // Upsample with linear interpolation
        for (let i = 0; i < outLen; i++) {
            const pos = i * ratio;
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const a = mono[Math.min(idx, totalFrames - 1)] || 0;
            const b = mono[Math.min(idx + 1, totalFrames - 1)] || a;
            out[i] = a + (b - a) * frac;
        }
    }
    return out;
}

export function decodeWavBufferToMono16k(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 44) {
        throw new Error('فایل WAV کوتاه یا نامعتبر است.');
    }
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error('ساختار هدر فایل WAV نامعتبر است.');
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

    if (dataOffset < 0 || dataSize <= 0 || numChannels < 1 || sampleRate <= 0) {
        throw new Error('داده صوتی فایل WAV یافت نشد.');
    }

    const bytesPerSample = bitsPerSample / 8;
    if (!Number.isInteger(bytesPerSample) || bytesPerSample <= 0) {
        throw new Error('تعداد بیت نمونه فایل WAV نامعتبر است.');
    }

    const frameSize = bytesPerSample * numChannels;
    const numFrames = Math.floor(dataSize / frameSize);
    const channels = Array.from({ length: numChannels }, () => new Float32Array(numFrames));

    if (audioFormat === 1 && bitsPerSample === 16) {
        for (let i = 0; i < numFrames; i++) {
            const base = dataOffset + i * frameSize;
            for (let c = 0; c < numChannels; c++) {
                channels[c][i] = buf.readInt16LE(base + c * 2) / 32768.0;
            }
        }
    } else if (audioFormat === 3 && bitsPerSample === 32) {
        for (let i = 0; i < numFrames; i++) {
            const base = dataOffset + i * frameSize;
            for (let c = 0; c < numChannels; c++) {
                channels[c][i] = buf.readFloatLE(base + c * 4);
            }
        }
    } else if (audioFormat === 1 && bitsPerSample === 8) {
        for (let i = 0; i < numFrames; i++) {
            const base = dataOffset + i * frameSize;
            for (let c = 0; c < numChannels; c++) {
                channels[c][i] = (buf.readUInt8(base + c) - 128) / 128.0;
            }
        }
    } else if (audioFormat === 1 && bitsPerSample === 24) {
        for (let i = 0; i < numFrames; i++) {
            const base = dataOffset + i * frameSize;
            for (let c = 0; c < numChannels; c++) {
                const pos = base + c * 3;
                let val = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16);
                if (val & 0x800000) val |= ~0xffffff;
                channels[c][i] = val / 8388608.0;
            }
        }
    } else {
        throw new Error(`فرمت WAV پشتیبانی نمی‌شود (format=${audioFormat}, bits=${bitsPerSample}).`);
    }

    return downmixAndResampleTo16k(channels, sampleRate, numFrames);
}

export async function decodeOggOpusBufferToMono16k(buf) {
    const { OggOpusDecoder } = await import('ogg-opus-decoder');
    const decoder = new OggOpusDecoder();
    try {
        await decoder.ready;
        const decoded = await decoder.decodeFile(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
        if (!decoded || !decoded.channelData || decoded.channelData.length === 0 || !decoded.samplesDecoded) {
            throw new Error('داده صوتی Opus در فایل OGG یافت نشد.');
        }
        return downmixAndResampleTo16k(decoded.channelData, decoded.sampleRate || 48000, decoded.samplesDecoded);
    } finally {
        try {
            decoder.free();
        } catch {
            // ignore WASM cleanup error
        }
    }
}

export function encodeFloat32Mono16kToWav(pcm) {
    const length = pcm ? pcm.length : 0;
    const dataByteLen = length * 2;
    const wav = Buffer.alloc(44 + dataByteLen);
    wav.write('RIFF', 0, 'ascii');
    wav.writeUInt32LE(36 + dataByteLen, 4);
    wav.write('WAVE', 8, 'ascii');
    wav.write('fmt ', 12, 'ascii');
    wav.writeUInt32LE(16, 16); // PCM chunk size
    wav.writeUInt16LE(1, 20); // PCM format
    wav.writeUInt16LE(1, 22); // mono
    wav.writeUInt32LE(TARGET_SAMPLE_RATE, 24);
    wav.writeUInt32LE(TARGET_SAMPLE_RATE * 2, 28); // byte rate
    wav.writeUInt16LE(2, 32); // block align
    wav.writeUInt16LE(16, 34); // bits per sample
    wav.write('data', 36, 'ascii');
    wav.writeUInt32LE(dataByteLen, 40);

    for (let i = 0; i < length; i++) {
        let s = pcm[i];
        if (!Number.isFinite(s)) s = 0;
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        wav.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), 44 + i * 2);
    }
    return wav;
}

export async function convertAudioFileWithoutFfmpeg(inputPath, outputWavPath) {
    const buf = fs.readFileSync(inputPath);
    const container = detectAudioContainer(buf, inputPath);
    if (!container) {
        return { ok: false, unsupportedFormat: true, error: 'فرمت فایل بدون ffmpeg پشتیبانی نمی‌شود.' };
    }
    const pcm = container === 'ogg'
        ? await decodeOggOpusBufferToMono16k(buf)
        : decodeWavBufferToMono16k(buf);
    if (!pcm || pcm.length === 0) {
        return { ok: false, error: 'فایل صوتی قابل رمزگشایی نیست یا خالی است.' };
    }
    const wavBuf = encodeFloat32Mono16kToWav(pcm);
    fs.writeFileSync(outputWavPath, wavBuf);
    return { ok: true, method: container === 'ogg' ? 'ogg-opus-decoder' : 'pure-js-wav' };
}
