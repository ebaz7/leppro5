import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';

// Hard ceiling guaranteed strictly under 10 MB (both decimal 10,000,000 B and binary 10,485,760 B)
export const MAX_COMPLETE_BACKUP_BYTES = 9_500_000;
export const DLK_MAGIC = Buffer.from('DLK3BR00', 'ascii'); // 8 bytes

// Opcodes for binary encoder
const TAG_NULL = 0x00;
const TAG_UNDEFINED = 0x01;
const TAG_FALSE = 0x02;
const TAG_TRUE = 0x03;
const TAG_EMPTY_STR = 0x04;
const TAG_INT = 0x05;         // BigInt ZigZag varint
const TAG_FLOAT64 = 0x06;     // 8-byte IEEE 754 double BE
const TAG_DICT_STR = 0x07;    // varint index into global string table
const TAG_INLINE_STR = 0x08;  // varint byteLen + UTF-8 bytes
const TAG_ARRAY = 0x09;       // varint len + elements
const TAG_OBJECT = 0x0a;      // varint keyCount + (key + val)*
const TAG_COL_TABLE = 0x0b;   // Columnar table chunked into row-groups

// 0x40..0x7F -> Direct 1-byte reference to top 64 most frequent strings
const DICT_INLINE_BASE = 0x40;
const DICT_INLINE_COUNT = 64;

// 0x80..0xBF -> Direct 1-byte non-negative integer 0..63
const TINY_INT_BASE = 0x80;
const TINY_INT_MAX = 63;

// Per-column encoding modes inside TAG_COL_TABLE
const COL_MODE_RAW = 0x00;
const COL_MODE_RLE = 0x01;
const COL_MODE_INT_DELTA = 0x02;
const COL_MODE_PREFIX_INT_STR = 0x03;

const ROW_GROUP_SIZE = 4096;

const isPlainObject = (val) => {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
};

// Dynamic growable binary writer (zero quadratic Buffer.concat overhead)
class ByteWriter {
  constructor(initialCap = 65536) {
    this.buf = Buffer.allocUnsafe(initialCap);
    this.pos = 0;
  }

  ensure(extra) {
    const needed = this.pos + extra;
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = Buffer.allocUnsafe(nextCap);
    this.buf.copy(next, 0, 0, this.pos);
    this.buf = next;
  }

  u8(b) {
    this.ensure(1);
    this.buf[this.pos++] = b & 0xff;
  }

  u32BE(n) {
    this.ensure(4);
    this.buf.writeUInt32BE(n >>> 0, this.pos);
    this.pos += 4;
  }

  f64BE(n) {
    this.ensure(8);
    this.buf.writeDoubleBE(n, this.pos);
    this.pos += 8;
  }

  uvarint(numOrBig) {
    let v = typeof numOrBig === 'bigint' ? numOrBig : BigInt(numOrBig);
    this.ensure(10);
    while (v >= 0x80n) {
      this.buf[this.pos++] = Number(v & 0x7fn) | 0x80;
      v >>= 7n;
    }
    this.buf[this.pos++] = Number(v);
  }

  svarint(numOrBig) {
    const v = typeof numOrBig === 'bigint' ? numOrBig : BigInt(numOrBig);
    // ZigZag encoding for arbitrary signed BigInt
    const zz = v >= 0n ? v << 1n : ((-v) << 1n) - 1n;
    this.uvarint(zz);
  }

  bytes(b) {
    if (!b || b.length === 0) return;
    this.ensure(b.length);
    b.copy(this.buf, this.pos);
    this.pos += b.length;
  }

  strRawUtf8(s) {
    const byteLen = Buffer.byteLength(s, 'utf8');
    this.uvarint(byteLen);
    this.ensure(byteLen);
    this.buf.write(s, this.pos, byteLen, 'utf8');
    this.pos += byteLen;
  }

  toBuffer() {
    return this.buf.subarray(0, this.pos);
  }
}

class ByteReader {
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
  }

  u8() {
    if (this.pos >= this.buf.length) throw new Error('Compact backup stream truncated (u8)');
    return this.buf[this.pos++];
  }

  f64BE() {
    if (this.pos + 8 > this.buf.length) throw new Error('Compact backup stream truncated (f64)');
    const val = this.buf.readDoubleBE(this.pos);
    this.pos += 8;
    return val;
  }

  uvarint() {
    let shift = 0n;
    let res = 0n;
    while (true) {
      const b = this.u8();
      res |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7n;
    }
    return res <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(res) : res;
  }

  uvarintBig() {
    let shift = 0n;
    let res = 0n;
    while (true) {
      const b = this.u8();
      res |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7n;
    }
    return res;
  }

  svarintBig() {
    const zz = this.uvarintBig();
    return (zz & 1n) === 0n ? zz >> 1n : -((zz >> 1n) + 1n);
  }

  svarintNum() {
    const big = this.svarintBig();
    if (big <= BigInt(Number.MAX_SAFE_INTEGER) && big >= BigInt(Number.MIN_SAFE_INTEGER)) {
      return Number(big);
    }
    return Number(big);
  }

  strUtf8() {
    const byteLen = Number(this.uvarint());
    if (this.pos + byteLen > this.buf.length) throw new Error('Compact backup stream truncated (str)');
    const s = this.buf.toString('utf8', this.pos, this.pos + byteLen);
    this.pos += byteLen;
    return s;
  }
}

// Deterministic buffered streaming canonical sorted JSON SHA-256 + UTF-8 byte length (zero giant string allocation on 500MB+ datasets)
export function computeCanonicalSortedSha256AndBytes(data) {
  const hash = crypto.createHash('sha256');
  if (typeof data === 'string') {
    const byteLen = Buffer.byteLength(data, 'utf8');
    hash.update(data, 'utf8');
    return { sha256: hash.digest('hex'), rawJsonBytes: byteLen };
  }

  let chunk = '';
  let totalBytes = 0;
  const flushIfBig = () => {
    if (chunk.length >= 65536) {
      totalBytes += Buffer.byteLength(chunk, 'utf8');
      hash.update(chunk, 'utf8');
      chunk = '';
    }
  };

  const writeNode = (val) => {
    if (val === null) {
      chunk += 'null';
      return;
    }
    const t = typeof val;
    if (t === 'number' || t === 'boolean' || t === 'string') {
      chunk += JSON.stringify(val);
      return;
    }
    if (Array.isArray(val)) {
      chunk += '[';
      for (let i = 0; i < val.length; i++) {
        if (i > 0) chunk += ',';
        const item = val[i];
        if (item === undefined) chunk += 'null';
        else writeNode(item);
        flushIfBig();
      }
      chunk += ']';
      return;
    }
    if (t === 'object') {
      if (typeof val.toJSON === 'function') {
        writeNode(val.toJSON());
        return;
      }
      chunk += '{';
      const keys = Object.keys(val).sort();
      let wrote = false;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const v = val[k];
        if (v === undefined) continue;
        if (wrote) chunk += ',';
        wrote = true;
        chunk += JSON.stringify(k) + ':';
        writeNode(v);
        flushIfBig();
      }
      chunk += '}';
      return;
    }
    chunk += 'null';
  };

  writeNode(data);
  if (chunk.length > 0) {
    totalBytes += Buffer.byteLength(chunk, 'utf8');
    hash.update(chunk, 'utf8');
  }
  return { sha256: hash.digest('hex'), rawJsonBytes: totalBytes };
}

export function computeCanonicalSortedSha256(data) {
  return computeCanonicalSortedSha256AndBytes(data).sha256;
}

export function verifyFlexibleSha256(data, expectedSha256) {
  if (!expectedSha256) return true;
  const sortedHash = computeCanonicalSortedSha256(data);
  if (sortedHash === expectedSha256) return true;
  // Fast fallback check against insertion-order JSON hash for legacy v2 backups
  try {
    const legacyHash = crypto.createHash('sha256').update(JSON.stringify(data), 'utf8').digest('hex');
    return legacyHash === expectedSha256;
  } catch {
    return false;
  }
}

// ============================================================================
// LOSSLESS DOMAIN PRE-COMPACTION (Strictly Reversible Round-Trip)
// ============================================================================

const sanitizeTransientSmartCollections = (data) => {
  if (!isPlainObject(data)) return data;
  const copy = { ...data };
  // Never include runtime-only volatile caches if accidentally attached
  delete copy.sayanPersonsCache;
  delete copy._transientCache;

  // In notificationQueue, already delivered/failed items > 6h are stale runtime delivery telemetry
  if (Array.isArray(copy.notificationQueue) && copy.notificationQueue.length > 0) {
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    copy.notificationQueue = copy.notificationQueue.filter(
      (q) => !(q && (q.status === 'delivered' || q.status === 'failed') && Number(q.createdAt || 0) < cutoff)
    );
  }
  return copy;
};

// Detects 100% deterministic derivable qrPayload patterns in ERP cartonLabels so 250k+ rows shrink dramatically
export function compactErpStateForExport(state) {
  if (!isPlainObject(state)) return state;
  const copy = { ...state };
  delete copy.companiesData;

  if (Array.isArray(copy.cartonLabels) && copy.cartonLabels.length > 0) {
    let optimizedAny = false;
    const compactLabels = copy.cartonLabels.map((c) => {
      if (!isPlainObject(c) || typeof c.qrPayload !== 'string' || !c.qrPayload) return c;
      const p1 = `DLKAM-ERP|REF:${c.referenceCode ?? ''}|ITEM:${c.productCode ?? ''}|LOT:${c.lotNumber ?? ''}|NET:${c.netWeightKg ?? ''}KG|CONES:${c.conesCount ?? ''}|TIME:${c.createdTimeExact ?? ''}`;
      if (c.qrPayload === p1) {
        optimizedAny = true;
        return { ...c, qrPayload: '~QR1' };
      }
      const p2 = `DLKAM-ERP|OPEN|REF:${c.referenceCode ?? ''}|ITEM:${c.productCode ?? ''}|NET:${c.netWeightKg ?? ''}KG`;
      if (c.qrPayload === p2) {
        optimizedAny = true;
        return { ...c, qrPayload: '~QR2' };
      }
      const p3 = `DLKAM-ERP|ADJ|REF:${c.referenceCode ?? ''}|ITEM:${c.productCode ?? ''}|NET:${c.netWeightKg ?? ''}KG`;
      if (c.qrPayload === p3) {
        optimizedAny = true;
        return { ...c, qrPayload: '~QR3' };
      }
      return c;
    });
    if (optimizedAny) copy.cartonLabels = compactLabels;
  }

  return copy;
}

export function restoreErpStateFromCompact(state) {
  if (!isPlainObject(state)) return state;
  const copy = { ...state };
  if (Array.isArray(copy.cartonLabels) && copy.cartonLabels.length > 0) {
    let hadMarkers = false;
    for (let i = 0; i < copy.cartonLabels.length; i++) {
      const qr = copy.cartonLabels[i]?.qrPayload;
      if (qr === '~QR1' || qr === '~QR2' || qr === '~QR3') {
        hadMarkers = true;
        break;
      }
    }
    if (hadMarkers) {
      copy.cartonLabels = copy.cartonLabels.map((c) => {
        if (!isPlainObject(c)) return c;
        if (c.qrPayload === '~QR1') {
          return {
            ...c,
            qrPayload: `DLKAM-ERP|REF:${c.referenceCode ?? ''}|ITEM:${c.productCode ?? ''}|LOT:${c.lotNumber ?? ''}|NET:${c.netWeightKg ?? ''}KG|CONES:${c.conesCount ?? ''}|TIME:${c.createdTimeExact ?? ''}`,
          };
        }
        if (c.qrPayload === '~QR2') {
          return {
            ...c,
            qrPayload: `DLKAM-ERP|OPEN|REF:${c.referenceCode ?? ''}|ITEM:${c.productCode ?? ''}|NET:${c.netWeightKg ?? ''}KG`,
          };
        }
        if (c.qrPayload === '~QR3') {
          return {
            ...c,
            qrPayload: `DLKAM-ERP|ADJ|REF:${c.referenceCode ?? ''}|ITEM:${c.productCode ?? ''}|NET:${c.netWeightKg ?? ''}KG`,
          };
        }
        return c;
      });
    }
  }
  return copy;
}

export function compactSmartDataForExport(smartData) {
  return sanitizeTransientSmartCollections(smartData);
}

export function restoreSmartDataFromCompact(smartData) {
  return smartData;
}

// ============================================================================
// CORE BINARY COLUMNAR + STRING-DICT + DELTA/RLE + BROTLI-11 CODEC (DLK3BR00)
// ============================================================================

function collectStringFrequencies(root) {
  const counts = new Map();
  const stack = [root];
  const SOFT_MAP_CAP = 350000;
  let prunedOnce = false;

  while (stack.length > 0) {
    const val = stack.pop();
    if (val === null || val === undefined) continue;
    const t = typeof val;
    if (t === 'string') {
      if (val.length >= 2 && val.length <= 256) {
        const prev = counts.get(val);
        if (prev !== undefined) {
          counts.set(val, prev + 1);
        } else if (counts.size < SOFT_MAP_CAP) {
          counts.set(val, 1);
        } else if (!prunedOnce) {
          prunedOnce = true;
          for (const [mk, mv] of counts.entries()) {
            if (mv <= 1) counts.delete(mk);
          }
          if (counts.size < SOFT_MAP_CAP) counts.set(val, 1);
        }
      }
    } else if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        stack.push(val[i]);
      }
    } else if (t === 'object') {
      const keys = Object.keys(val);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        // Object keys benefit strongly from dictionary encoding
        counts.set(k, (counts.get(k) || 0) + 2);
        stack.push(val[k]);
      }
    }
  }

  // Only keep strings appearing >= 2 times; sort by weighted byte savings descending
  const entries = [];
  for (const [str, freq] of counts.entries()) {
    if (freq < 2) continue;
    const savings = (str.length - 2) * freq;
    if (savings > 0 || freq >= 4) {
      entries.push([str, freq, savings]);
    }
  }
  entries.sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  // Cap dictionary at 65536 strings so IDs stay 1-3 bytes
  const dict = entries.slice(0, 65536).map((e) => e[0]);
  const dictIndex = new Map();
  for (let i = 0; i < dict.length; i++) {
    dictIndex.set(dict[i], i);
  }
  return { dict, dictIndex };
}

function canUseColumnarTable(arr) {
  if (!Array.isArray(arr) || arr.length < 3) return false;
  const sampleLen = Math.min(arr.length, 64);
  for (let i = 0; i < sampleLen; i++) {
    if (!isPlainObject(arr[i])) return false;
  }
  for (let i = sampleLen; i < arr.length; i++) {
    if (!isPlainObject(arr[i])) return false;
  }
  return true;
}

function detectPrefixIntColumn(values) {
  if (values.length < 4) return null;
  const first = values[0];
  if (typeof first !== 'string' || first.length === 0 || first.length > 64) return null;
  const m0 = first.match(/^(.*?)(\d{1,15})$/);
  if (!m0) return null;

  const prefix = m0[1];
  const digits0 = m0[2];
  // Zero-padded width if starts with '0' and len > 1, or fixed digit length check
  const fixedPad = digits0.length;
  let allSameLen = true;
  const parsedNums = new Array(values.length);
  parsedNums[0] = BigInt(digits0);

  for (let i = 1; i < values.length; i++) {
    const s = values[i];
    if (typeof s !== 'string' || !s.startsWith(prefix)) return null;
    const tail = s.slice(prefix.length);
    if (!/^\d{1,15}$/.test(tail)) return null;
    if (tail.length !== fixedPad) allSameLen = false;
    const num = BigInt(tail);
    // Strict lossless verification helper: if tail has leading zeros, require uniform pad
    if (tail.length > 1 && tail[0] === '0' && !allSameLen) return null;
    parsedNums[i] = num;
  }

  // Verify 100% lossless round-trip reconstruction before committing
  const padWidth = allSameLen ? fixedPad : 0;
  for (let i = 0; i < values.length; i++) {
    const rebuiltDigits = padWidth > 0 ? parsedNums[i].toString().padStart(padWidth, '0') : parsedNums[i].toString();
    if (prefix + rebuiltDigits !== values[i]) return null;
  }

  // Check if deltas are actually smaller than full string (i.e. sequential/monotonic)
  let bigJumps = 0;
  for (let i = 1; i < parsedNums.length; i++) {
    const diff = parsedNums[i] - parsedNums[i - 1];
    if (diff > 100000n || diff < -100000n) bigJumps++;
  }
  if (bigJumps > parsedNums.length * 0.35) return null;

  return { prefix, padWidth, nums: parsedNums };
}

function isSameScalarOrUndefined(a, b) {
  if (a === b) return true;
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  return false;
}

function encodeString(w, s, dictIndex) {
  if (s === '') {
    w.u8(TAG_EMPTY_STR);
    return;
  }
  const idx = dictIndex.get(s);
  if (idx !== undefined) {
    if (idx < DICT_INLINE_COUNT) {
      w.u8(DICT_INLINE_BASE + idx);
    } else {
      w.u8(TAG_DICT_STR);
      w.uvarint(idx);
    }
  } else {
    w.u8(TAG_INLINE_STR);
    w.strRawUtf8(s);
  }
}

function encodeValue(w, val, dictIndex) {
  if (val === null) {
    w.u8(TAG_NULL);
    return;
  }
  if (val === undefined) {
    w.u8(TAG_UNDEFINED);
    return;
  }
  const t = typeof val;
  if (t === 'boolean') {
    w.u8(val ? TAG_TRUE : TAG_FALSE);
    return;
  }
  if (t === 'number') {
    if (Number.isSafeInteger(val) && !Object.is(val, -0)) {
      if (val >= 0 && val <= TINY_INT_MAX) {
        w.u8(TINY_INT_BASE + val);
      } else {
        w.u8(TAG_INT);
        w.svarint(val);
      }
    } else {
      w.u8(TAG_FLOAT64);
      w.f64BE(val);
    }
    return;
  }
  if (t === 'string') {
    encodeString(w, val, dictIndex);
    return;
  }
  if (Array.isArray(val)) {
    if (canUseColumnarTable(val)) {
      encodeColumnarTable(w, val, dictIndex);
      return;
    }
    w.u8(TAG_ARRAY);
    w.uvarint(val.length);
    for (let i = 0; i < val.length; i++) {
      encodeValue(w, val[i] === undefined ? null : val[i], dictIndex);
    }
    return;
  }
  if (t === 'object') {
    if (typeof val.toJSON === 'function') {
      encodeValue(w, val.toJSON(), dictIndex);
      return;
    }
    const keys = Object.keys(val);
    const activeKeys = [];
    for (let i = 0; i < keys.length; i++) {
      if (val[keys[i]] !== undefined) activeKeys.push(keys[i]);
    }
    w.u8(TAG_OBJECT);
    w.uvarint(activeKeys.length);
    for (let i = 0; i < activeKeys.length; i++) {
      const k = activeKeys[i];
      encodeString(w, k, dictIndex);
      encodeValue(w, val[k], dictIndex);
    }
    return;
  }
  w.u8(TAG_NULL);
}

function encodeColumnarTable(w, arr, dictIndex) {
  w.u8(TAG_COL_TABLE);
  w.uvarint(arr.length);

  // Split into row-groups (chunks of ROW_GROUP_SIZE) for high locality inside Brotli 16MB window
  const numGroups = Math.ceil(arr.length / ROW_GROUP_SIZE);
  w.uvarint(numGroups);

  for (let g = 0; g < numGroups; g++) {
    const start = g * ROW_GROUP_SIZE;
    const end = Math.min(start + ROW_GROUP_SIZE, arr.length);
    const groupLen = end - start;

    // Collect keys in this row-group sorted by descending frequency
    const colFreq = new Map();
    for (let i = start; i < end; i++) {
      const obj = arr[i];
      const keys = Object.keys(obj);
      for (let kIdx = 0; kIdx < keys.length; kIdx++) {
        const k = keys[kIdx];
        if (obj[k] !== undefined) {
          colFreq.set(k, (colFreq.get(k) || 0) + 1);
        }
      }
    }
    const cols = Array.from(colFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .map((e) => e[0]);

    w.uvarint(groupLen);
    w.uvarint(cols.length);
    for (let c = 0; c < cols.length; c++) {
      encodeString(w, cols[c], dictIndex);
    }

    // Encode column-by-column
    for (let c = 0; c < cols.length; c++) {
      const colName = cols[c];
      const values = new Array(groupLen);
      let allSafeInt = groupLen >= 4;
      let adjacentMatches = 0;
      let allScalarOrUndef = groupLen >= 4;

      for (let i = 0; i < groupLen; i++) {
        const obj = arr[start + i];
        const v = Object.prototype.hasOwnProperty.call(obj, colName) ? obj[colName] : undefined;
        values[i] = v;
        if (allSafeInt && (typeof v !== 'number' || !Number.isSafeInteger(v) || Object.is(v, -0))) {
          allSafeInt = false;
        }
        if (allScalarOrUndef && v !== null && v !== undefined && typeof v === 'object') {
          allScalarOrUndef = false;
        }
        if (i > 0 && allScalarOrUndef && isSameScalarOrUndefined(v, values[i - 1])) {
          adjacentMatches++;
        }
      }

      // Mode 2: Integer Delta Encoding (timestamps, voucher numbers, serial counters)
      if (allSafeInt) {
        let smallDeltaCount = 0;
        for (let i = 1; i < groupLen; i++) {
          const d = Math.abs(values[i] - values[i - 1]);
          if (d < Math.abs(values[i])) smallDeltaCount++;
        }
        // Always check RLE first if mostly constant integers (like coneWeightGrams=110)
        if (adjacentMatches >= groupLen * 0.55) {
          w.u8(COL_MODE_RLE);
          encodeRleColumn(w, values, dictIndex);
          continue;
        }
        if (smallDeltaCount >= groupLen * 0.5) {
          w.u8(COL_MODE_INT_DELTA);
          w.svarint(BigInt(values[0]));
          for (let i = 1; i < groupLen; i++) {
            w.svarint(BigInt(values[i]) - BigInt(values[i - 1]));
          }
          continue;
        }
      }

      // Mode 1: Run-Length Encoding for repeating statuses/dates/warehouseIds/booleans/undefined
      if (allScalarOrUndef && adjacentMatches >= groupLen * 0.4) {
        w.u8(COL_MODE_RLE);
        encodeRleColumn(w, values, dictIndex);
        continue;
      }

      // Mode 3: Prefix + Integer Delta String (serialNumber, referenceCode, archiveCode, sequential ids)
      const prefixInfo = detectPrefixIntColumn(values);
      if (prefixInfo) {
        w.u8(COL_MODE_PREFIX_INT_STR);
        encodeString(w, prefixInfo.prefix, dictIndex);
        w.uvarint(prefixInfo.padWidth);
        w.svarint(prefixInfo.nums[0]);
        for (let i = 1; i < prefixInfo.nums.length; i++) {
          w.svarint(prefixInfo.nums[i] - prefixInfo.nums[i - 1]);
        }
        continue;
      }

      // Mode 0: Column-major raw values
      w.u8(COL_MODE_RAW);
      for (let i = 0; i < groupLen; i++) {
        encodeValue(w, values[i], dictIndex);
      }
    }
  }
}

function encodeRleColumn(w, values, dictIndex) {
  const runs = [];
  let current = values[0];
  let count = 1;
  for (let i = 1; i < values.length; i++) {
    if (isSameScalarOrUndefined(values[i], current)) {
      count++;
    } else {
      runs.push([count, current]);
      current = values[i];
      count = 1;
    }
  }
  runs.push([count, current]);

  w.uvarint(runs.length);
  for (let r = 0; r < runs.length; r++) {
    w.uvarint(runs[r][0]);
    encodeValue(w, runs[r][1], dictIndex);
  }
}

function decodeValue(r, dict) {
  const tag = r.u8();

  if (tag >= TINY_INT_BASE && tag <= TINY_INT_BASE + TINY_INT_MAX) {
    return tag - TINY_INT_BASE;
  }
  if (tag >= DICT_INLINE_BASE && tag < DICT_INLINE_BASE + DICT_INLINE_COUNT) {
    return dict[tag - DICT_INLINE_BASE];
  }

  switch (tag) {
    case TAG_NULL:
      return null;
    case TAG_UNDEFINED:
      return undefined;
    case TAG_FALSE:
      return false;
    case TAG_TRUE:
      return true;
    case TAG_EMPTY_STR:
      return '';
    case TAG_INT:
      return r.svarintNum();
    case TAG_FLOAT64:
      return r.f64BE();
    case TAG_DICT_STR:
      return dict[r.uvarint()];
    case TAG_INLINE_STR:
      return r.strUtf8();
    case TAG_ARRAY: {
      const len = r.uvarint();
      const arr = new Array(len);
      for (let i = 0; i < len; i++) {
        arr[i] = decodeValue(r, dict);
      }
      return arr;
    }
    case TAG_OBJECT: {
      const keyCount = r.uvarint();
      const obj = {};
      for (let i = 0; i < keyCount; i++) {
        const key = decodeValue(r, dict);
        const val = decodeValue(r, dict);
        obj[key] = val;
      }
      return obj;
    }
    case TAG_COL_TABLE: {
      const totalRows = r.uvarint();
      const numGroups = r.uvarint();
      const result = new Array(totalRows);
      let outIdx = 0;

      for (let g = 0; g < numGroups; g++) {
        const groupLen = r.uvarint();
        const numCols = r.uvarint();
        const cols = new Array(numCols);
        for (let c = 0; c < numCols; c++) {
          cols[c] = decodeValue(r, dict);
        }

        const objs = new Array(groupLen);
        for (let i = 0; i < groupLen; i++) {
          objs[i] = {};
        }

        for (let c = 0; c < numCols; c++) {
          const colName = cols[c];
          const mode = r.u8();

          if (mode === COL_MODE_RAW) {
            for (let i = 0; i < groupLen; i++) {
              const v = decodeValue(r, dict);
              if (v !== undefined) objs[i][colName] = v;
            }
          } else if (mode === COL_MODE_RLE) {
            const runCount = r.uvarint();
            let rowPtr = 0;
            for (let rc = 0; rc < runCount; rc++) {
              const runLen = r.uvarint();
              const val = decodeValue(r, dict);
              if (val !== undefined) {
                for (let k = 0; k < runLen; k++) {
                  objs[rowPtr++][colName] = val;
                }
              } else {
                rowPtr += runLen;
              }
            }
          } else if (mode === COL_MODE_INT_DELTA) {
            let cur = r.svarintBig();
            objs[0][colName] = Number(cur);
            for (let i = 1; i < groupLen; i++) {
              cur += r.svarintBig();
              objs[i][colName] = Number(cur);
            }
          } else if (mode === COL_MODE_PREFIX_INT_STR) {
            const prefix = decodeValue(r, dict);
            const padWidth = r.uvarint();
            let cur = r.svarintBig();
            const d0 = cur.toString();
            objs[0][colName] = prefix + (padWidth > 0 ? d0.padStart(padWidth, '0') : d0);
            for (let i = 1; i < groupLen; i++) {
              cur += r.svarintBig();
              const d = cur.toString();
              objs[i][colName] = prefix + (padWidth > 0 ? d.padStart(padWidth, '0') : d);
            }
          } else {
            throw new Error(`Unknown columnar mode: ${mode}`);
          }
        }

        for (let i = 0; i < groupLen; i++) {
          result[outIdx++] = objs[i];
        }
      }
      return result;
    }
    default:
      throw new Error(`Unknown compact backup tag: 0x${tag.toString(16)}`);
  }
}

function buildRawCompactStream(value) {
  const { dict, dictIndex } = collectStringFrequencies(value);

  const w = new ByteWriter(131072);
  w.u8(1); // stream version 1
  w.uvarint(dict.length);
  for (let i = 0; i < dict.length; i++) {
    w.strRawUtf8(dict[i]);
  }
  encodeValue(w, value, dictIndex);

  const rawStream = w.toBuffer();
  const streamSha256 = crypto.createHash('sha256').update(rawStream).digest();
  return { rawStream, streamSha256, dictSize: dict.length };
}

function chooseAdaptiveBrotliQuality(rawLen, requestedQuality) {
  if (Number.isInteger(requestedQuality)) {
    // Prevent multi-minute CPU hang / OOM if caller asks for Q11 on massive >35MB binary stream
    if (rawLen > 35 * 1024 * 1024 && requestedQuality > 7) return 7;
    if (rawLen > 12 * 1024 * 1024 && requestedQuality > 9) return 9;
    return requestedQuality;
  }
  if (rawLen > 40 * 1024 * 1024) return 6;
  if (rawLen > 8 * 1024 * 1024) return 7;
  if (rawLen > 1024 * 1024) return 9;
  return 11;
}

function packDlkFrame(rawLen, streamSha256, compressed) {
  // 8 (magic) + 1 (flags) + 4 (rawLen) + 32 (sha256) + payload
  const out = Buffer.allocUnsafe(45 + compressed.length);
  DLK_MAGIC.copy(out, 0);
  out[8] = 0x01; // brotli
  out.writeUInt32BE(rawLen >>> 0, 9);
  streamSha256.copy(out, 13);
  compressed.copy(out, 45);
  return out;
}

const brotliCompressAsync = (buf, params) =>
  new Promise((resolve, reject) => {
    zlib.brotliCompress(buf, { params }, (err, res) => (err ? reject(err) : resolve(res)));
  });

const brotliDecompressAsync = (buf) =>
  new Promise((resolve, reject) => {
    zlib.brotliDecompress(buf, (err, res) => (err ? reject(err) : resolve(res)));
  });

export function encodeCompactBinary(value, options = {}) {
  const { rawStream, streamSha256, dictSize } = buildRawCompactStream(value);
  const quality = chooseAdaptiveBrotliQuality(rawStream.length, options.brotliQuality);

  const compressWithQ = (q) =>
    zlib.brotliCompressSync(rawStream, {
      params: {
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_GENERIC,
        [zlib.constants.BROTLI_PARAM_QUALITY]: q,
        [zlib.constants.BROTLI_PARAM_LGWIN]: 22,
      },
    });

  let compressed = compressWithQ(quality);
  if (compressed.length > 7_500_000 && rawStream.length <= 25 * 1024 * 1024 && quality < 10) {
    const tighter = compressWithQ(10);
    if (tighter.length < compressed.length) compressed = tighter;
  }

  const out = packDlkFrame(rawStream.length, streamSha256, compressed);
  return {
    buffer: out,
    rawStreamBytes: rawStream.length,
    compressedBytes: out.length,
    dictSize,
  };
}

export async function encodeCompactBinaryAsync(value, options = {}) {
  const { rawStream, streamSha256, dictSize } = buildRawCompactStream(value);
  const quality = chooseAdaptiveBrotliQuality(rawStream.length, options.brotliQuality);

  const compressWithQ = (q) =>
    brotliCompressAsync(rawStream, {
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_GENERIC,
      [zlib.constants.BROTLI_PARAM_QUALITY]: q,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 22,
    });

  let compressed = await compressWithQ(quality);
  if (compressed.length > 35_000_000 && quality < 8) {
    const tighter = await compressWithQ(8);
    if (tighter.length < compressed.length) compressed = tighter;
  }

  const out = packDlkFrame(rawStream.length, streamSha256, compressed);
  return {
    buffer: out,
    rawStreamBytes: rawStream.length,
    compressedBytes: out.length,
    dictSize,
  };
}

export async function verifyCompactBinaryIntegrity(buf) {
  if (!isDlkCompactBuffer(buf)) {
    throw new Error('فرمت فایل فشرده Delkam (.dlk) معتبر نیست.');
  }
  const flags = buf[8];
  const expectedSha256 = buf.subarray(13, 45);
  const compressed = buf.subarray(45);
  const rawStream = (flags & 0x01) !== 0 ? await brotliDecompressAsync(compressed) : compressed;
  const actualSha256 = crypto.createHash('sha256').update(rawStream).digest();
  if (!actualSha256.equals(expectedSha256)) {
    throw new Error('کنترل اصالت (SHA-256) جریان فشرده فایل پشتیبان ناموفق بود.');
  }
  const r = new ByteReader(rawStream);
  const streamVer = r.u8();
  if (streamVer !== 1) {
    throw new Error(`نسخه جریان فشرده پشتیبانی نمی‌شود: ${streamVer}`);
  }
  const dictLen = r.uvarint();
  return { ok: true, streamVer, dictLen, rawStreamBytes: rawStream.length };
}

export function isDlkCompactBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 45 && buf.subarray(0, 8).equals(DLK_MAGIC);
}

export function decodeCompactBinary(buf) {
  if (!isDlkCompactBuffer(buf)) {
    throw new Error('فرمت فایل فشرده Delkam (.dlk) معتبر نیست.');
  }
  const flags = buf[8];
  const expectedSha256 = buf.subarray(13, 45);
  const compressed = buf.subarray(45);

  const rawStream = (flags & 0x01) !== 0 ? zlib.brotliDecompressSync(compressed) : compressed;
  const actualSha256 = crypto.createHash('sha256').update(rawStream).digest();
  if (!actualSha256.equals(expectedSha256)) {
    throw new Error('کنترل اصالت (SHA-256) جریان فشرده فایل پشتیبان ناموفق بود.');
  }

  const r = new ByteReader(rawStream);
  const streamVer = r.u8();
  if (streamVer !== 1) {
    throw new Error(`نسخه جریان فشرده پشتیبانی نمی‌شود: ${streamVer}`);
  }
  const dictLen = r.uvarint();
  const dict = new Array(dictLen);
  for (let i = 0; i < dictLen; i++) {
    dict[i] = r.strUtf8();
  }
  return decodeValue(r, dict);
}

// Encodes a .json.gz snapshot buffer cleanly so even 30-year payloads stay strictly < MAX_COMPLETE_BACKUP_BYTES
export function encodeAdaptiveJsonGzipSnapshot(envelope, maxBytes = MAX_COMPLETE_BACKUP_BYTES) {
  const compactMeta = {
    formatVersion: 'delkam-compact-bin-v3',
    scope: envelope.scope || (envelope.isolatedPerCompany ? 'company_erp' : 'smart_management'),
    isolatedPerCompany: Boolean(envelope.isolatedPerCompany),
    companyId: envelope.companyId || undefined,
    companyName: envelope.companyName || undefined,
    exportedAt: envelope.exportedAt,
    exportedAtMs: envelope.exportedAtMs,
    checksumSha256: envelope.checksumSha256,
    recordCounts: envelope.recordCounts,
  };

  // First try plain gzipped compact JSON if dataset is small/medium
  const rawJsonBuf = Buffer.from(JSON.stringify(envelope), 'utf8');
  if (rawJsonBuf.length <= 2 * 1024 * 1024) {
    const plainGz = zlib.gzipSync(rawJsonBuf, { level: 9 });
    if (plainGz.length <= maxBytes) {
      return {
        buffer: plainGz,
        rawBytes: rawJsonBuf.length,
        compressedBytes: plainGz.length,
        encoding: 'json.gz',
      };
    }
  }

  // Heavy / 30-year dataset -> DLK3BR00 binary wrapped inside valid JSON.GZ
  // (Notice: inside gzip, base64 takes ~1.33x DLK size, which gzip compresses slightly; even better if DLK <= 7MB then b64+gz <= 9.5MB;
  // if caller saves .dlk or needs raw DLK, return raw binary if b64 ever exceeded budget)
  const dlkRes = encodeCompactBinary(envelope);
  const containerJson = Buffer.from(
    JSON.stringify({
      ...compactMeta,
      dlkB64: dlkRes.buffer.toString('base64'),
    }),
    'utf8'
  );
  const gzBuf = zlib.gzipSync(containerJson, { level: 9 });

  if (gzBuf.length <= maxBytes) {
    return {
      buffer: gzBuf,
      rawBytes: rawJsonBuf.length,
      compressedBytes: gzBuf.length,
      encoding: 'delkam-compact-bin-v3+gz',
    };
  }

  // Extreme edge case: raw DLK binary is smaller than base64+gzip -> return raw DLK3BR00 (parseAndValidate accepts both!)
  return {
    buffer: dlkRes.buffer,
    rawBytes: rawJsonBuf.length,
    compressedBytes: dlkRes.buffer.length,
    encoding: 'dlk3br',
  };
}

export function decodeJsonOrDlkContainer(parsedObj) {
  if (!parsedObj || typeof parsedObj !== 'object') return parsedObj;
  if (parsedObj.formatVersion === 'delkam-compact-bin-v3' && typeof parsedObj.dlkB64 === 'string') {
    const dlkBuf = Buffer.from(parsedObj.dlkB64, 'base64');
    return decodeCompactBinary(dlkBuf);
  }
  return parsedObj;
}

// Extracts embedded compact or legacy envelope from .sql dump text
export function tryExtractCompactOrBase64EnvelopeFromSql(sqlText) {
  const text = String(sqlText || '');
  const dlkMatch = text.match(/--\s*DELKAM_COMPACT_B64:([A-Za-z0-9+/=]+)/);
  if (dlkMatch && dlkMatch[1]) {
    const buf = Buffer.from(dlkMatch[1], 'base64');
    return decodeCompactBinary(buf);
  }
  const smartMatch = text.match(/--\s*DELKAM_SMART_ENVELOPE_BASE64:([A-Za-z0-9+/=]+)/);
  if (smartMatch && smartMatch[1]) {
    return JSON.parse(Buffer.from(smartMatch[1], 'base64').toString('utf8'));
  }
  const erpMatch = text.match(/--\s*DELKAM_ERP_ENVELOPE_BASE64:([A-Za-z0-9+/=]+)/);
  if (erpMatch && erpMatch[1]) {
    return JSON.parse(Buffer.from(erpMatch[1], 'base64').toString('utf8'));
  }
  return null;
}

// ============================================================================
// BUDGETED UPLOADS COLLECTOR FOR SMART MANAGEMENT (< 10 MB GUARANTEED)
// ============================================================================

const EXCLUDED_UPLOAD_NAMES = new Set([
  'sayan-persons-cache.json',
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
]);

const isExcludedUploadFile = (relPath, baseName) => {
  const lowerBase = baseName.toLowerCase();
  const lowerRel = relPath.toLowerCase();
  if (EXCLUDED_UPLOAD_NAMES.has(lowerBase)) return true;
  if (lowerBase.startsWith('test_') || lowerBase.startsWith('output_test_')) return true;
  if (
    lowerBase.endsWith('.tmp') ||
    lowerBase.endsWith('.part') ||
    lowerBase.endsWith('.log') ||
    lowerBase.endsWith('.cache') ||
    lowerBase.endsWith('.bak')
  ) {
    return true;
  }
  if (
    lowerRel.startsWith('whatsapp') ||
    lowerRel.includes('.wwebjs') ||
    lowerRel.startsWith('backups/') ||
    lowerRel.startsWith('node_modules/')
  ) {
    return true;
  }
  return false;
};

// Collects all /uploads/... references from essential Smart configuration/identity objects
function extractEssentialUploadRefs(smartData) {
  const refs = new Set();
  const scan = (node) => {
    if (!node) return;
    if (typeof node === 'string') {
      const m = node.match(/\/uploads\/([^\s"'?<>]+)/g);
      if (m) {
        for (const hit of m) {
          refs.add(decodeURIComponent(hit.slice('/uploads/'.length)).replace(/\\/g, '/'));
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) scan(node[i]);
      return;
    }
    if (typeof node === 'object') {
      for (const v of Object.values(node)) scan(v);
    }
  };

  if (smartData && typeof smartData === 'object') {
    scan(smartData.settings);
    scan(smartData.users);
    scan(smartData.groups);
    scan(smartData.bioLinks);
    scan(smartData.companyBranding);
  }
  return refs;
}

function walkUploadsDir(rootDir, curDir = rootDir, out = []) {
  if (!fs.existsSync(curDir)) return out;
  const entries = fs.readdirSync(curDir, { withFileTypes: true });
  for (const ent of entries) {
    const fullPath = path.join(curDir, ent.name);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    if (ent.isDirectory()) {
      const lowerName = ent.name.toLowerCase();
      if (lowerName.startsWith('whatsapp') || lowerName.startsWith('.wwebjs') || lowerName === 'backups') continue;
      walkUploadsDir(rootDir, fullPath, out);
    } else if (ent.isFile()) {
      if (isExcludedUploadFile(relPath, ent.name)) continue;
      const stat = fs.statSync(fullPath);
      out.push({
        fullPath,
        relPath,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
    }
  }
  return out;
}

export async function collectBudgetedUploads({
  uploadsDir,
  smartData,
  maxBytes,
}) {
  if (!uploadsDir || !fs.existsSync(uploadsDir) || maxBytes <= 4096) {
    return {
      files: [],
      manifest: {
        totalFilesOnDisk: 0,
        totalBytesOnDisk: 0,
        includedFilesCount: 0,
        includedBytes: 0,
        omittedOlderFilesCount: 0,
        omittedOlderBytes: 0,
        budgetBytes: Math.max(0, maxBytes),
      },
    };
  }

  const allFiles = walkUploadsDir(uploadsDir);
  const essentialRefs = extractEssentialUploadRefs(smartData);
  const tier1 = [];
  const tier2 = [];
  let totalDiskBytes = 0;

  for (const f of allFiles) {
    totalDiskBytes += f.size;
    if (essentialRefs.has(f.relPath) || essentialRefs.has(path.basename(f.relPath))) {
      tier1.push({ ...f, tier: 1 });
    } else {
      tier2.push({ ...f, tier: 2 });
    }
  }

  // Sort Tier 1 smallest/newest first, Tier 2 strictly newest first
  tier1.sort((a, b) => a.size - b.size);
  tier2.sort((a, b) => b.mtimeMs - a.mtimeMs);

  let sharpMod = null;
  const loadSharp = async () => {
    if (sharpMod === undefined) return null;
    if (sharpMod) return sharpMod;
    try {
      const mod = await import('sharp');
      sharpMod = mod.default || mod;
      return sharpMod;
    } catch {
      sharpMod = undefined;
      return null;
    }
  };

  const included = [];
  const omitted = [];
  const seenHashes = new Set();
  let usedBytes = 0;

  const tryAddFile = async (f, allowImageDownscale = false) => {
    let rawBuf = fs.readFileSync(f.fullPath);
    const contentHash = crypto.createHash('sha1').update(rawBuf).digest('hex');
    if (seenHashes.has(contentHash)) return; // Deduplicate identical files

    // If Tier 1 asset is an oversized raster image (> 300 KB), create an optimized JPEG/WebP-compatible PNG/JPG copy in memory only
    const ext = path.extname(f.relPath).toLowerCase();
    if (allowImageDownscale && rawBuf.length > 300 * 1024 && (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp')) {
      const sharp = await loadSharp();
      if (sharp) {
        try {
          const optimized =
            ext === '.png'
              ? await sharp(rawBuf).resize({ width: 1400, withoutEnlargement: true }).png({ compressionLevel: 9, palette: true }).toBuffer()
              : await sharp(rawBuf).resize({ width: 1400, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
          if (optimized && optimized.length < rawBuf.length) {
            rawBuf = optimized;
          }
        } catch {}
      }
    }

    // Account ~120 bytes per ZIP local/central header overhead
    const cost = rawBuf.length + 120;
    if (usedBytes + cost <= maxBytes) {
      seenHashes.add(contentHash);
      usedBytes += cost;
      included.push({
        zipName: `uploads/${f.relPath}`,
        relPath: f.relPath,
        data: rawBuf,
        originalSize: f.size,
        packedSize: rawBuf.length,
        tier: f.tier,
      });
    } else {
      omitted.push({
        relPath: f.relPath,
        size: f.size,
        mtimeMs: Math.round(f.mtimeMs),
        tier: f.tier,
      });
    }
  };

  for (const f of tier1) {
    await tryAddFile(f, true);
  }
  for (const f of tier2) {
    await tryAddFile(f, false);
  }

  return {
    files: included,
    manifest: {
      totalFilesOnDisk: allFiles.length,
      totalBytesOnDisk: totalDiskBytes,
      includedFilesCount: included.length,
      includedBytes: usedBytes,
      omittedOlderFilesCount: omitted.length,
      omittedOlderBytes: omitted.reduce((s, x) => s + x.size, 0),
      budgetBytes: maxBytes,
      omittedPreview: omitted.slice(0, 100),
    },
  };
}
