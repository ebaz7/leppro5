/**
 * Real Digital Scale / Weighbridge Reader Utility
 * -----------------------------------------------
 * Supports 3 cross-platform modes equally across Desktop Web, Mobile Web & Android:
 * 1. WEB_SERIAL — Direct USB-to-RS232 / COM industrial scale reading (Chrome / Edge Desktop)
 * 2. LAN_BRIDGE — Configurable local HTTP bridge URL (Wi-Fi / LAN PC Bridge for Desktop, Mobile Web & Android)
 * 3. MANUAL     — Direct keyboard entry fallback (never blocks weighing or label printing)
 */

export interface ScaleReadingResult {
  weightKg: number;
  stable: boolean;
  rawFrame: string;
  unit: 'kg' | 'g' | 'lb' | 'unknown';
  timestamp: number;
}

export interface SerialScaleOptions {
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  onReading?: (reading: ScaleReadingResult) => void;
  onStatusChange?: (status: 'CONNECTED' | 'DISCONNECTED' | 'ERROR', message?: string) => void;
}

const toEnglishDigits = (str: string): string =>
  String(str ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export const isWebSerialSupported = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  return 'serial' in navigator && typeof (navigator as any).serial?.requestPort === 'function';
};

/**
 * Parses common industrial scale ASCII frames into normalized Kg readings:
 * Examples supported:
 *  - "ST,GS,+ 17.01kg"
 *  - "US,NT,  25.40 kg"
 *  - "WT: 17.015 KG"
 *  - "+0017500 g"
 *  - "  ۲۵.۴۰  "
 *  - "17,01" (European decimal comma when no dot exists)
 */
export const parseScaleWeightFrame = (rawFrame: string): ScaleReadingResult | null => {
  const cleaned = toEnglishDigits(rawFrame)
    .replace(/[\r\n\0\x02\x03]+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  const isUnstable = /\bUS\b|UNSTABLE|MOTION|MOVING/.test(upper);
  const isStable = /\bST\b|STABLE/.test(upper) || !isUnstable;

  // Detect unit
  let unit: 'kg' | 'g' | 'lb' | 'unknown' = 'unknown';
  if (/\bKG\b|KILO|\dKG/.test(upper)) {
    unit = 'kg';
  } else if (/\bG\b|\bGR\b|GRAM|\dG(?:\s|$)/.test(upper)) {
    unit = 'g';
  } else if (/\bLB\b|LBS|\dLB/.test(upper)) {
    unit = 'lb';
  }

  // Extract signed decimal numeric token (avoid matching stray status words)
  const numMatch = cleaned.match(/([+-]?\s*\d+(?:[.,]\d+)?)\s*(?:kg|g|gr|lb|lbs)?/i);
  if (!numMatch) return null;

  let numStr = numMatch[1].replace(/\s+/g, '');
  if (numStr.includes(',') && !numStr.includes('.')) {
    numStr = numStr.replace(',', '.');
  } else {
    numStr = numStr.replace(/,/g, '');
  }

  const parsed = parseFloat(numStr);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000) {
    return null;
  }

  let weightKg = parsed;
  if (unit === 'g') {
    weightKg = parsed / 1000;
  } else if (unit === 'lb') {
    weightKg = parsed * 0.45359237;
  }

  return {
    weightKg: Number(weightKg.toFixed(3)),
    stable: isStable,
    rawFrame: cleaned.slice(0, 120),
    unit: unit === 'unknown' ? 'kg' : unit,
    timestamp: Date.now()
  };
};

/**
 * Formats Sayan-compatible `سری ساخت` barcode/batch string matching live Sayan format:
 * e.g. `PO-F-7597-1-17.01`
 */
export const formatSayanBatchSerial = (
  prefix: string,
  performanceNo: string | number,
  rowNo: number,
  netWeightKg: number
): string => {
  const cleanPrefix = (prefix || 'PO-F').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || 'PO-F';
  const cleanPerf = toEnglishDigits(String(performanceNo || '0')).replace(/[^A-Za-z0-9]/g, '').slice(0, 16) || '0';
  const cleanRow = Math.max(1, Math.floor(Number(rowNo) || 1));
  const weightFixed = (Number.isFinite(Number(netWeightKg)) ? Number(netWeightKg) : 0).toFixed(2);
  return `${cleanPrefix}-${cleanPerf}-${cleanRow}-${weightFixed}`;
};

/**
 * Reads a single weight measurement from a local LAN / Wi-Fi HTTP scale bridge endpoint.
 * Accepts JSON (`{ weightKg, weight, grossWeightKg, raw, stable }`) or plain text ASCII frame.
 */
export const readWeightFromBridgeUrl = async (bridgeUrl: string, timeoutMs = 4000): Promise<ScaleReadingResult> => {
  const trimmed = String(bridgeUrl || '').trim();
  if (!trimmed) {
    throw new Error('آدرس پل شبکه ترازو (LAN Bridge URL) وارد نشده است.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error('فرمت آدرس پل شبکه ترازو نامعتبر است (مثال: http://192.168.1.50:8787/weight).');
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('فقط پروتکل http یا https برای پل شبکه ترازو مجاز است.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json, text/plain, */*' }
    });

    if (!res.ok) {
      throw new Error(`پاسخ نامعتبر از پل شبکه ترازو (کد ${res.status})`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json();
      const rawCandidate =
        data?.rawFrame ?? data?.raw ?? data?.frame ?? '';
      const numericCandidate =
        data?.weightKg ?? data?.grossWeightKg ?? data?.netWeightKg ?? data?.weight ?? data?.value;

      if (numericCandidate !== undefined && Number.isFinite(Number(numericCandidate))) {
        const w = Number(numericCandidate);
        if (w < 0 || w > 100000) {
          throw new Error('وزن دریافتی از پل شبکه خارج از محدوده مجاز است.');
        }
        return {
          weightKg: Number(w.toFixed(3)),
          stable: data?.stable !== false,
          rawFrame: String(rawCandidate || `JSON:${w}`).slice(0, 120),
          unit: 'kg',
          timestamp: Date.now()
        };
      }

      if (rawCandidate) {
        const parsed = parseScaleWeightFrame(String(rawCandidate));
        if (parsed) return parsed;
      }

      throw new Error('فیلد وزن معتبر در پاسخ JSON پل شبکه یافت نشد.');
    }

    const text = await res.text();
    const parsed = parseScaleWeightFrame(text);
    if (!parsed) {
      throw new Error('امکان استخراج عدد وزن از خروجی متنی پل شبکه وجود ندارد.');
    }
    return parsed;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('زمان انتظار اتصال به پل شبکه ترازو به پایان رسید (Timeout).');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Stateful Web Serial API session manager for Desktop Chrome / Edge USB-RS232 scales.
 */
export class WebSerialScaleSession {
  private port: any = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private pipeClosedPromise: Promise<void> | null = null;
  private isReading = false;
  private latestReading: ScaleReadingResult | null = null;
  private buffer = '';

  public isConnected(): boolean {
    return Boolean(this.port && this.isReading);
  }

  public getLatestReading(): ScaleReadingResult | null {
    return this.latestReading;
  }

  public async connect(options: SerialScaleOptions = {}): Promise<void> {
    if (!isWebSerialSupported()) {
      throw new Error('مرورگر فعلی از اتصال مستقیم پورت سریال (Web Serial) پشتیبانی نمی‌کند. در دسکتاپ از Chrome یا Edge استفاده کنید یا حالت پل شبکه/ورود دستی را انتخاب نمایید.');
    }

    await this.disconnect();

    const serial = (navigator as any).serial;
    const port = await serial.requestPort();

    await port.open({
      baudRate: Number(options.baudRate) || 9600,
      dataBits: options.dataBits === 7 ? 7 : 8,
      stopBits: options.stopBits === 2 ? 2 : 1,
      parity: options.parity === 'even' || options.parity === 'odd' ? options.parity : 'none'
    });

    this.port = port;
    this.isReading = true;
    this.buffer = '';
    options.onStatusChange?.('CONNECTED', 'ترازو از طریق پورت سریال متصل شد');

    this.startReadLoop(options).catch((err) => {
      if (this.isReading) {
        options.onStatusChange?.('ERROR', err?.message || 'خطا در خواندن داده از پورت سریال');
      }
    });
  }

  private async startReadLoop(options: SerialScaleOptions): Promise<void> {
    if (!this.port?.readable) return;

    const decoder = new TextDecoderStream();
    this.pipeClosedPromise = this.port.readable.pipeTo(decoder.writable).catch(() => {});
    const reader = decoder.readable.getReader();
    this.reader = reader;

    try {
      while (this.isReading) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;

        this.buffer += value;
        if (this.buffer.length > 512) {
          this.buffer = this.buffer.slice(-256);
        }

        // Split on CRLF, CR, LF, or ETX framing bytes
        const parts = this.buffer.split(/[\r\n\x03]+/);
        this.buffer = parts.pop() || '';

        for (const frame of parts) {
          const parsed = parseScaleWeightFrame(frame);
          if (parsed) {
            this.latestReading = parsed;
            options.onReading?.(parsed);
          }
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore lock release error
      }
      this.reader = null;
    }
  }

  public async disconnect(): Promise<void> {
    this.isReading = false;
    if (this.reader) {
      try {
        await this.reader.cancel();
      } catch {
        // ignore
      }
      this.reader = null;
    }
    if (this.pipeClosedPromise) {
      try {
        await this.pipeClosedPromise;
      } catch {
        // ignore
      }
      this.pipeClosedPromise = null;
    }
    if (this.port) {
      try {
        await this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }
    this.buffer = '';
  }
}
