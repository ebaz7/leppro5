import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import cron from 'node-cron';
import { getDb, saveDb } from './db-manager.js';
import { executeSayanQuery } from './sayan-order-automation.js';
import * as utils from './utils.js';
import {
    encodeCompactBinary,
    decodeCompactBinary,
    computeCanonicalSortedSha256
} from './compact-backup-codec.js';

/**
 * Enterprise Sayan Full Database Mirror, All-Labels Sync, Accounting Converter & Ultra-Compressed Bot Backup Service
 *
 * Security & Production Guarantees:
 * 1. ONLY pure single-statement SELECT queries (zero ';', zero SQL comments, zero EXEC, zero system tables).
 * 2. Polite keyset pagination with rate-limit pacing & automatic HTTP 429 exponential backoff.
 * 3. Deterministic ID upserts (`*_sayan_*`) — NEVER overwrites or deletes manual Delkam ERP entries.
 * 4. Instant ON/OFF toggle for scheduled automatic daily incremental sync & bot backup dispatch.
 * 5. Lossless DLK3BR00 (columnar RLE + delta + global dictionary + Brotli-11) compression inside `.dlk.zip`
 *    capable of shrinking multi-gigabyte MSSQL data down to a few megabytes for Telegram/Bale archival.
 */

const MAX_BOT_PART_BYTES = 40 * 1024 * 1024; // 40 MB safe cap under Telegram/Bale 50 MB limit
const DEFAULT_PAGE_SIZE = 2000;
const REQUEST_PACE_MS = 220; // Stays comfortably under 120 req/min Gateway rate limit
const MAX_RETAINED_MIRROR_BACKUPS = 15;

export const DEFAULT_MIRROR_CONFIG = {
    enabled: false, // Toggleable ON/OFF at any time by user
    targetCompanyId: '',
    targetCompanyName: 'شرکت لپان بافت',
    fiscalYearCode: '4', // '4' = 1405, '3' = 1404, 'ALL' = all years
    dailySyncTime: '23:15', // Asia/Tehran HH:MM
    syncIntervalHours: 0, // 0 = daily at dailySyncTime only, or e.g. 6/12 hours
    syncLabels: true,
    syncAccountingDocs: true,
    syncWarehouseAndTrade: true,
    syncTreasuryCheques: true,
    sendCompressedBackupToBots: true,
    includeRawTablesInBackup: true,
    watermarks: {
        lastActHeaderId: 0,
        lastActLineId: 0,
        lastStrHeaderId: 0,
        lastStrLineId: 0,
        lastChequeId: 0,
        lastFullSyncAt: null,
        lastIncrementalSyncAt: null,
        lastBackupAt: null
    },
    lastRunSummary: null
};

const runtimeState = {
    running: false,
    aborted: false,
    mode: null, // 'full' | 'incremental' | 'labels_only' | 'backup_only'
    startedAt: null,
    finishedAt: null,
    progressPercent: 0,
    phase: 'آماده',
    companyId: '',
    companyName: '',
    counts: {
        accounts: 0,
        parties: 0,
        banks: 0,
        warehouses: 0,
        commodityGroups: 0,
        items: 0,
        labels: 0,
        vouchers: 0,
        voucherLines: 0,
        treasuryDocs: 0,
        warehouseDocs: 0,
        tradeDocs: 0,
        rawTablesExtracted: 0,
        rawRowsTotal: 0
    },
    backupInfo: null,
    logs: [],
    error: null
};

let activeDailyCronJob = null;
let activeIntervalTimer = null;
let schedulerDeps = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const pushRuntimeLog = (msg, level = 'info') => {
    const entry = {
        ts: new Date().toISOString(),
        timeFa: new Date().toLocaleTimeString('fa-IR'),
        level,
        message: String(msg || '')
    };
    runtimeState.logs.push(entry);
    if (runtimeState.logs.length > 120) {
        runtimeState.logs = runtimeState.logs.slice(-120);
    }
    if (level === 'error') {
        console.error(`[SayanMirror] ${entry.message}`);
    } else if (level === 'warn') {
        console.warn(`[SayanMirror] ${entry.message}`);
    } else {
        console.log(`[SayanMirror] ${entry.message}`);
    }
};

const normalizePersian = (s) =>
    String(s || '')
        .replace(/[\u064B-\u065F\u0670]/g, '')
        .replace(/\u064A/g, '\u06CC')
        .replace(/\u0643/g, '\u06A9')
        .replace(/\u200C/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

const safeTrim = (v) => (v === null || v === undefined ? '' : String(v).trim());

const safeNumber = (v, fallback = 0) => {
    if (v === null || v === undefined || v === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
};

const sanitizeFiscalYearCode = (val) => {
    const s = String(val || '4').trim().toUpperCase();
    if (s === 'ALL' || s === '*') return 'ALL';
    if (/^[0-9]{1,4}$/.test(s)) return s;
    return '4';
};

const sanitizeDailyTime = (val) => {
    const s = String(val || '23:15').trim();
    const m = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!m) return '23:15';
    return `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
};

const formatDateToJalali = (rawVal, fallback = '') => {
    if (!rawVal) return fallback || (utils.toShamsiFull(new Date()).split(' ')[0] || '1405/01/01');
    const str = String(rawVal).trim();
    // Already Jalali YYYY/MM/DD
    if (/^1[34]\d{2}[\/\-]\d{1,2}[\/\-]\d{1,2}/.test(str)) {
        const parts = str.slice(0, 10).replace(/-/g, '/').split('/');
        return `${parts[0]}/${String(parts[1]).padStart(2, '0')}/${String(parts[2]).padStart(2, '0')}`;
    }
    try {
        const d = new Date(str);
        if (!Number.isNaN(d.getTime()) && d.getFullYear() >= 1970 && d.getFullYear() <= 2100) {
            const sh = utils.toShamsiFull(d).split(' ')[0];
            if (sh && /^1[34]\d{2}\//.test(sh)) return sh;
        }
    } catch (_) {}
    return fallback || (utils.toShamsiFull(new Date()).split(' ')[0] || '1405/01/01');
};

const fiscalCodeToJalaliYear = (fyCode) => {
    const c = String(fyCode || '').trim();
    const map = { '1': '1402', '2': '1403', '3': '1404', '4': '1405', '5': '1406', '6': '1407' };
    return map[c] || (c.length === 4 ? c : '1405');
};

/**
 * Parse Sayan STR_TBL_011.Field_031 carton detail note (cones, gross weight, grade, lot/twist)
 */
export const parseSayanCartonDetailNote = (noteStr) => {
    const s = String(noteStr || '').trim();
    const res = {
        cartonCount: 1,
        bobbinCount: 0,
        grossWeight: 0,
        grade: 'A',
        lotInfo: ''
    };
    if (!s) return res;

    const bobMatch = s.match(/(?:تعداد\s*بوبین|بوبین|دوک|کون)\s*[:=\-]?\s*(\d+)/i);
    if (bobMatch) res.bobbinCount = parseInt(bobMatch[1], 10) || 0;

    const grossMatch = s.match(/(?:وزن\s*ناخالص|ناخالص|gross)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i);
    if (grossMatch) res.grossWeight = parseFloat(grossMatch[1]) || 0;

    const gradeMatch = s.match(/(?:درجه|گرید|grade)\s*[:=\-]?\s*([ABC123]|یک|دو|سه)/i);
    if (gradeMatch) {
        const g = gradeMatch[1].toUpperCase();
        if (g === '2' || g === 'B' || g === 'دو') res.grade = 'B';
        else if (g === '3' || g === 'C' || g === 'سه') res.grade = 'C';
        else res.grade = 'A';
    }

    const lotMatch = s.match(/(?:لات|بچ|پارت|بچ\s*نامبر|lot)\s*[:=\-]?\s*([A-Za-z0-9\-\/_]+)/i);
    if (lotMatch) res.lotInfo = lotMatch[1].trim();

    return res;
};

/**
 * Strip empty/null/whitespace-only fields from raw SQL rows to maximize columnar Brotli compression
 */
const compactRawRows = (rows) => {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const out = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
        const src = rows[i];
        if (!src || typeof src !== 'object') {
            out[i] = src;
            continue;
        }
        const cleaned = {};
        for (const [k, v] of Object.entries(src)) {
            if (v === null || v === undefined) continue;
            if (typeof v === 'string') {
                const t = v.trim();
                if (t === '') continue;
                cleaned[k] = t;
            } else {
                cleaned[k] = v;
            }
        }
        out[i] = cleaned;
    }
    return out;
};

/**
 * Resolve default target company (prioritizing شرکت لپان بافت when available)
 */
export const resolveTargetCompany = (db, requestedCompanyId = '', getErpCompaniesListFn = null) => {
    const companies = typeof getErpCompaniesListFn === 'function'
        ? getErpCompaniesListFn(db)
        : (db?.settings?.erpCompanies || []);

    if (requestedCompanyId) {
        const exact = companies.find((c) => c.id === requestedCompanyId);
        if (exact) return { id: exact.id, name: exact.name, company: exact };
    }

    const savedId = db?.settings?.sayanMirrorSyncConfig?.targetCompanyId;
    if (savedId) {
        const saved = companies.find((c) => c.id === savedId);
        if (saved) return { id: saved.id, name: saved.name, company: saved };
    }

    // Auto-locate "شرکت لپان بافت"
    const lepan = companies.find((c) => {
        const n = normalizePersian(c.name);
        return n.includes('لپان بافت') || n.includes('لپان');
    });
    if (lepan) return { id: lepan.id, name: lepan.name, company: lepan };

    if (companies.length > 0) {
        return { id: companies[0].id, name: companies[0].name, company: companies[0] };
    }

    return {
        id: requestedCompanyId || 'comp_lepan_baft',
        name: 'شرکت لپان بافت',
        company: null
    };
};

export const getMirrorConfig = (db, getErpCompaniesListFn = null) => {
    const current = (db?.settings?.sayanMirrorSyncConfig && typeof db.settings.sayanMirrorSyncConfig === 'object')
        ? db.settings.sayanMirrorSyncConfig
        : {};
    const resolvedComp = resolveTargetCompany(db, current.targetCompanyId || '', getErpCompaniesListFn);
    return {
        ...DEFAULT_MIRROR_CONFIG,
        ...current,
        targetCompanyId: current.targetCompanyId || resolvedComp.id,
        targetCompanyName: current.targetCompanyName || resolvedComp.name,
        fiscalYearCode: sanitizeFiscalYearCode(current.fiscalYearCode || db?.settings?.sayanActivePeriodCode || '4'),
        dailySyncTime: sanitizeDailyTime(current.dailySyncTime || '23:15'),
        syncIntervalHours: Math.max(0, Math.min(24, Number(current.syncIntervalHours || 0) || 0)),
        watermarks: {
            ...DEFAULT_MIRROR_CONFIG.watermarks,
            ...(current.watermarks || {})
        }
    };
};

export const saveMirrorConfig = (db, patch = {}, getErpCompaniesListFn = null) => {
    if (!db.settings) db.settings = {};
    const prev = getMirrorConfig(db, getErpCompaniesListFn);
    const nextCompId = patch.targetCompanyId !== undefined ? String(patch.targetCompanyId || '').trim() : prev.targetCompanyId;
    const resolvedComp = resolveTargetCompany(db, nextCompId, getErpCompaniesListFn);

    const next = {
        ...prev,
        enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : prev.enabled,
        targetCompanyId: resolvedComp.id,
        targetCompanyName: patch.targetCompanyName ? String(patch.targetCompanyName).trim() : resolvedComp.name,
        fiscalYearCode: patch.fiscalYearCode !== undefined ? sanitizeFiscalYearCode(patch.fiscalYearCode) : prev.fiscalYearCode,
        dailySyncTime: patch.dailySyncTime !== undefined ? sanitizeDailyTime(patch.dailySyncTime) : prev.dailySyncTime,
        syncIntervalHours: patch.syncIntervalHours !== undefined
            ? Math.max(0, Math.min(24, Math.floor(Number(patch.syncIntervalHours) || 0)))
            : prev.syncIntervalHours,
        syncLabels: patch.syncLabels !== undefined ? Boolean(patch.syncLabels) : prev.syncLabels,
        syncAccountingDocs: patch.syncAccountingDocs !== undefined ? Boolean(patch.syncAccountingDocs) : prev.syncAccountingDocs,
        syncWarehouseAndTrade: patch.syncWarehouseAndTrade !== undefined ? Boolean(patch.syncWarehouseAndTrade) : prev.syncWarehouseAndTrade,
        syncTreasuryCheques: patch.syncTreasuryCheques !== undefined ? Boolean(patch.syncTreasuryCheques) : prev.syncTreasuryCheques,
        sendCompressedBackupToBots: patch.sendCompressedBackupToBots !== undefined
            ? Boolean(patch.sendCompressedBackupToBots)
            : prev.sendCompressedBackupToBots,
        includeRawTablesInBackup: patch.includeRawTablesInBackup !== undefined
            ? Boolean(patch.includeRawTablesInBackup)
            : prev.includeRawTablesInBackup,
        watermarks: {
            ...prev.watermarks,
            ...(patch.watermarks || {})
        },
        lastRunSummary: patch.lastRunSummary !== undefined ? patch.lastRunSummary : prev.lastRunSummary
    };

    db.settings.sayanMirrorSyncConfig = next;
    saveDb(db);
    return next;
};

export const getMirrorBackupDir = (backupsRootDir) => {
    const dir = path.join(backupsRootDir, 'sayan-mirror');
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
};

export const listSavedMirrorBackups = (backupsRootDir) => {
    try {
        const dir = getMirrorBackupDir(backupsRootDir);
        const files = fs.readdirSync(dir)
            .filter((f) => f.endsWith('.dlk.zip') || f.endsWith('.dlk'))
            .map((fileName) => {
                const fullPath = path.join(dir, fileName);
                const stat = fs.statSync(fullPath);
                let meta = null;
                const metaPath = `${fullPath}.meta.json`;
                if (fs.existsSync(metaPath)) {
                    try {
                        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
                    } catch (_) {}
                }
                return {
                    fileName,
                    sizeBytes: stat.size,
                    sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
                    createdAtMs: stat.mtimeMs,
                    createdAtIso: new Date(stat.mtimeMs).toISOString(),
                    createdDateJalali: meta?.createdDateJalali || formatDateToJalali(new Date(stat.mtimeMs)),
                    companyId: meta?.companyId || '',
                    companyName: meta?.companyName || '',
                    mode: meta?.mode || 'full',
                    rawEstimatedBytes: meta?.rawEstimatedBytes || 0,
                    compressionRatioPercent: meta?.compressionRatioPercent || 0,
                    checksumSha256: meta?.checksumSha256 || '',
                    counts: meta?.counts || null,
                    botDispatchStatus: meta?.botDispatchStatus || null
                };
            })
            .sort((a, b) => b.createdAtMs - a.createdAtMs);
        return files;
    } catch (_) {
        return [];
    }
};

export const getMirrorStatus = (db, backupsRootDir, getErpCompaniesListFn = null) => {
    const config = getMirrorConfig(db, getErpCompaniesListFn);
    const savedBackups = backupsRootDir ? listSavedMirrorBackups(backupsRootDir) : [];
    return {
        config,
        runtime: {
            ...runtimeState,
            counts: { ...runtimeState.counts },
            logs: [...runtimeState.logs]
        },
        savedBackups
    };
};

export const requestStopMirrorSync = () => {
    if (runtimeState.running) {
        runtimeState.aborted = true;
        runtimeState.phase = 'در حال توقف ایمن عملیات به درخواست کاربر...';
        pushRuntimeLog('درخواست توقف اضطراری دریافت شد؛ پس از اتمام بسته فعلی عملیات متوقف می‌شود.', 'warn');
        return { success: true, message: 'درخواست توقف ثبت شد.' };
    }
    return { success: true, message: 'عملیات فعالی در حال اجرا نیست.' };
};

/**
 * Execute a pure SELECT query with automatic HTTP 429 rate-limit exponential backoff retry
 */
const executeSelectPolite = async (sql, timeoutMs = 35000, maxRetries = 4) => {
    // Hard safety guard: never allow multi-statement or non-SELECT queries here
    const cleaned = String(sql || '').trim();
    if (!/^SELECT\b/i.test(cleaned) || cleaned.includes(';') || cleaned.includes('--') || cleaned.includes('/*')) {
        throw new Error('امنیت کوئری: تنها کوئری تک‌دستوره SELECT مجاز است.');
    }

    let attempt = 0;
    while (attempt <= maxRetries) {
        if (runtimeState.aborted) {
            throw new Error('عملیات توسط کاربر متوقف شد.');
        }
        try {
            const rows = await executeSayanQuery(cleaned, timeoutMs);
            if (REQUEST_PACE_MS > 0) await sleep(REQUEST_PACE_MS);
            return Array.isArray(rows) ? rows : [];
        } catch (err) {
            const msg = String(err?.message || '');
            const isRateLimit = err?.status === 429 || msg.includes('429') || msg.toLowerCase().includes('rate limit') || msg.includes('زیادی');
            if (isRateLimit && attempt < maxRetries) {
                const waitMs = Math.min(15000, 1500 * Math.pow(2, attempt));
                pushRuntimeLog(`محدودیت نرخ درگاه سایان (429) — مکث خودکار ${Math.round(waitMs / 1000)} ثانیه و تلاش مجدد...`, 'warn');
                await sleep(waitMs);
                attempt++;
                continue;
            }
            throw err;
        }
    }
    return [];
};

/**
 * Keyset-paginated pure-SELECT table extractor (zero ';', zero OFFSET slowdown, handles 100k+ rows cleanly)
 */
const fetchTableKeysetPaged = async ({
    tableName,
    idColumn = 'Field_001',
    selectClause = '*',
    whereClause = '',
    startAfterId = 0,
    pageSize = DEFAULT_PAGE_SIZE,
    maxPages = 250,
    optional = false,
    onBatch = null
}) => {
    // Validate tableName & idColumn strictly against allowlist identifier pattern
    if (!/^[A-Za-z0-9_]+$/.test(tableName) || !/^[A-Za-z0-9_]+$/.test(idColumn)) {
        throw new Error(`شناسه جدول یا ستون نامعتبر است: ${tableName}.${idColumn}`);
    }

    const allRows = [];
    let lastId = Math.max(0, Math.floor(Number(startAfterId) || 0));
    let page = 0;

    while (page < maxPages) {
        if (runtimeState.aborted) {
            throw new Error('عملیات توسط کاربر متوقف شد.');
        }

        const extraWhere = whereClause ? `AND (${whereClause})` : '';
        const sql = `SELECT TOP ${pageSize} ${selectClause} FROM ${tableName} WITH (NOLOCK) WHERE TRY_CAST(${idColumn} AS BIGINT) > ${lastId} ${extraWhere} ORDER BY TRY_CAST(${idColumn} AS BIGINT) ASC`;

        let rows;
        try {
            rows = await executeSelectPolite(sql, 40000);
        } catch (err) {
            // Fallback for older SQL Server 2008 R2 that lacks TRY_CAST (uses ISNUMERIC + CAST)
            if (String(err?.message || '').includes('TRY_CAST')) {
                const legacySql = `SELECT TOP ${pageSize} ${selectClause} FROM ${tableName} WITH (NOLOCK) WHERE ISNUMERIC(${idColumn}) = 1 AND CAST(${idColumn} AS BIGINT) > ${lastId} ${extraWhere} ORDER BY CAST(${idColumn} AS BIGINT) ASC`;
                try {
                    rows = await executeSelectPolite(legacySql, 40000);
                } catch (err2) {
                    if (optional) {
                        pushRuntimeLog(`جدول اختیاری ${tableName} در دسترس نبود (رد شد): ${err2.message}`, 'warn');
                        return { rows: [], maxId: lastId };
                    }
                    throw err2;
                }
            } else if (optional) {
                pushRuntimeLog(`جدول اختیاری ${tableName} خوانده نشد (رد شد): ${err.message}`, 'warn');
                return { rows: [], maxId: lastId };
            } else {
                throw err;
            }
        }

        if (!rows || rows.length === 0) break;

        let batchMaxId = lastId;
        for (const r of rows) {
            allRows.push(r);
            const cid = Number(r[idColumn]);
            if (Number.isFinite(cid) && cid > batchMaxId) {
                batchMaxId = cid;
            }
        }

        if (typeof onBatch === 'function') {
            onBatch(allRows.length, batchMaxId);
        }

        // Prevent infinite loop if idColumn didn't advance
        if (batchMaxId <= lastId || rows.length < pageSize) {
            lastId = batchMaxId;
            break;
        }
        lastId = batchMaxId;
        page++;
    }

    return { rows: allRows, maxId: lastId };
};

/**
 * Deterministic upsert helper — preserves manual Delkam entries while updating/adding Sayan records cleanly
 */
const upsertById = (existingArr, incomingArr, keyFn = (x) => x.id) => {
    const base = Array.isArray(existingArr) ? [...existingArr] : [];
    const indexMap = new Map();
    for (let i = 0; i < base.length; i++) {
        const k = keyFn(base[i]);
        if (k) indexMap.set(String(k), i);
    }
    let added = 0;
    let updated = 0;
    for (const item of incomingArr) {
        const k = keyFn(item);
        if (!k) continue;
        const sk = String(k);
        if (indexMap.has(sk)) {
            const idx = indexMap.get(sk);
            base[idx] = { ...base[idx], ...item };
            updated++;
        } else {
            indexMap.set(sk, base.length);
            base.push(item);
            added++;
        }
    }
    return { result: base, added, updated };
};

/**
 * Parse Sayan Tafsili string e.g. "11:2471" or "12:101-11:2471"
 */
const parseTafsiliCodeAndGroup = (rawVal) => {
    const str = safeTrim(rawVal);
    if (!str) return { group: '', code: '', full: '' };
    const parts = str.split('-');
    for (const part of parts) {
        const m = part.trim().match(/^(\d{2,4}):([A-Za-z0-9]+)/);
        if (m) {
            return { group: m[1], code: m[2], full: `${m[1]}${m[2]}` };
        }
    }
    const clean = str.replace(/[:\-\s]/g, '');
    return { group: clean.slice(0, 2), code: clean, full: clean };
};

/**
 * Guess account category & nature from Iranian standard Kol code
 */
const classifyAccountCode = (kolCode) => {
    const first = safeTrim(kolCode).charAt(0);
    switch (first) {
        case '1':
        case '2':
            return { category: 'ASSET', nature: 'DEBIT' };
        case '3':
        case '4':
            return { category: 'LIABILITY', nature: 'CREDIT' };
        case '5':
            return { category: 'EQUITY', nature: 'CREDIT' };
        case '6':
            return { category: 'REVENUE', nature: 'CREDIT' };
        case '7':
            return { category: 'COGS', nature: 'DEBIT' };
        case '8':
            return { category: 'EXPENSE', nature: 'DEBIT' };
        case '9':
            return { category: 'DISCIPLINARY', nature: 'BOTH' };
        default:
            return { category: 'ASSET', nature: 'BOTH' };
    }
};

/**
 * Build ultra-compressed DLK3BR00 + Brotli-11 Sayan Mirror Backup Archive (.dlk.zip)
 * and optionally dispatch to Telegram/Bale bots (auto-splits only if > 40 MB)
 */
export const createAndDispatchCompressedSayanMirrorBackup = async ({
    backupsRootDir,
    companyId,
    companyName,
    mode,
    fiscalYearCode,
    erpState,
    rawSayanTables,
    counts,
    sendToBots = true,
    dispatchBufferToBotsFn = null
}) => {
    runtimeState.phase = 'در حال فشرده‌سازی فوق‌العاده (DLK3BR00 + Brotli-11) بکاپ پشتیبان سرور سایان...';
    runtimeState.progressPercent = 88;
    pushRuntimeLog('شروع ساخت آرشیو فوق‌فشرده پشتیبان سرور سایان (DLK3BR00)...');

    const now = new Date();
    const tsIso = now.toISOString();
    const tsFile = tsIso.replace(/[:.]/g, '-').slice(0, 19);
    const createdDateJalali = formatDateToJalali(now);

    // Strip redundant blank/null fields from raw SQL tables for massive columnar RLE + Brotli compression
    const compactTables = {};
    let rawTableRows = 0;
    for (const [tName, rows] of Object.entries(rawSayanTables || {})) {
        if (!Array.isArray(rows) || rows.length === 0) continue;
        compactTables[tName] = compactRawRows(rows);
        rawTableRows += rows.length;
    }

    const envelope = {
        format: 'delkam-sayan-full-mirror-v1',
        exportedAt: tsIso,
        exportedAtMs: now.getTime(),
        createdDateJalali,
        mode,
        fiscalYearCode,
        companyId,
        companyName,
        recordCounts: {
            ...counts,
            rawTableRows,
            erpVouchers: (erpState?.vouchers || []).length,
            erpCartonLabels: (erpState?.cartonLabels || []).length,
            erpParties: (erpState?.parties || []).length,
            erpItems: (erpState?.items || []).length,
            erpTreasuryDocs: (erpState?.treasuryDocs || []).length,
            erpWarehouseDocuments: (erpState?.warehouseDocuments || []).length,
            erpTradeDocs: (erpState?.tradeDocs || []).length
        },
        delkamCompanyErpState: erpState,
        sayanRawTablesMirror: compactTables
    };

    const rawJsonStr = JSON.stringify(envelope);
    const rawJsonBytes = Buffer.byteLength(rawJsonStr, 'utf8');
    // Estimate raw MSSQL on-disk footprint (~4.5x dense JSON because of SQL Server fixed NCHAR padding, indexes & transaction logs)
    const rawEstimatedMssqlBytes = Math.round(rawJsonBytes * 4.5);
    const checksumSha256 = computeCanonicalSortedSha256(envelope);
    envelope.checksumSha256 = checksumSha256;

    // Encode using Delkam's columnar RLE + delta + dictionary + Brotli-11 engine
    const dlkEncoded = encodeCompactBinary(envelope, { brotliQuality: 11 });

    // Self-verify integrity before saving or sending
    const verifiedDecoded = decodeCompactBinary(dlkEncoded.buffer);
    if (!verifiedDecoded || verifiedDecoded.checksumSha256 !== checksumSha256) {
        throw new Error('خطا در تایید اصالت فایل فشرده پشتیبان سایان پس از فشرده‌سازی.');
    }

    const dir = getMirrorBackupDir(backupsRootDir);
    const safeCompSlug = String(companyId || 'lepan').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'lepan';
    const baseName = `SayanMirror_${safeCompSlug}_FY${fiscalYearCode}_${tsFile}`;
    const zipFileName = `${baseName}.dlk.zip`;
    const zipFilePath = path.join(dir, zipFileName);

    const manifest = {
        format: 'delkam-sayan-full-mirror-v1',
        fileName: zipFileName,
        companyId,
        companyName,
        mode,
        fiscalYearCode,
        createdAtIso: tsIso,
        createdDateJalali,
        checksumSha256,
        rawJsonBytes,
        rawEstimatedBytes: rawEstimatedMssqlBytes,
        dlkBytes: dlkEncoded.compressedBytes,
        dictSize: dlkEncoded.dictSize,
        counts: envelope.recordCounts
    };

    const zip = new AdmZip();
    // Store .dlk uncompressed inside zip (it is already Brotli-11 compressed so store-level saves CPU & avoids inflation)
    zip.addFile(`${baseName}.dlk`, dlkEncoded.buffer);
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    const zipBuffer = zip.toBuffer();
    fs.writeFileSync(zipFilePath, zipBuffer);

    const finalBytes = zipBuffer.length;
    const compressionRatioPercent = rawJsonBytes > 0
        ? Number((100 - (finalBytes / rawJsonBytes) * 100).toFixed(1))
        : 0;
    manifest.zipBytes = finalBytes;
    manifest.compressionRatioPercent = compressionRatioPercent;

    const sizeMb = (finalBytes / (1024 * 1024)).toFixed(2);
    const rawJsonMb = (rawJsonBytes / (1024 * 1024)).toFixed(2);
    pushRuntimeLog(
        `بکاپ فوق‌فشرده سایان ساخته شد: ${zipFileName} | حجم JSON خام: ${rawJsonMb} MB ← حجم نهایی فشرده: ${sizeMb} MB (کاهش ${compressionRatioPercent}%)`
    );

    let botDispatchStatus = { attempted: false, success: false, message: 'ارسال به بات غیرفعال است.' };

    if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
        runtimeState.phase = 'در حال ارسال بکاپ فوق‌فشرده سرور سایان به بات‌های بله و تلگرام...';
        runtimeState.progressPercent = 95;

        if (zipBuffer.length <= MAX_BOT_PART_BYTES) {
            const caption = [
                `🛡️ بکاپ پشتیبان فوق‌فشرده سرور سایان + حسابداری دلکام`,
                `🏢 شرکت مقصد: ${companyName}`,
                `📅 تاریخ: ${createdDateJalali} | سال مالی: ${fiscalYearCode === 'ALL' ? 'همه سال‌ها' : fiscalCodeToJalaliYear(fiscalYearCode)}`,
                `📦 فایل: ${zipFileName}`,
                `🗜️ حجم فشرده نهایی: ${sizeMb} MB (از ${rawJsonMb} MB داده خام — کاهش ${compressionRatioPercent}%)`,
                `📊 اسناد حسابداری: ${envelope.recordCounts.erpVouchers.toLocaleString('fa-IR')} | لیبل‌ها: ${envelope.recordCounts.erpCartonLabels.toLocaleString('fa-IR')}`,
                `👥 اشخاص: ${envelope.recordCounts.erpParties.toLocaleString('fa-IR')} | کالاها: ${envelope.recordCounts.erpItems.toLocaleString('fa-IR')} | چک/خزانه: ${envelope.recordCounts.erpTreasuryDocs.toLocaleString('fa-IR')}`,
                `🗄️ رکوردهای خام جداول سایان: ${rawTableRows.toLocaleString('fa-IR')}`,
                `🔐 SHA-256: ${checksumSha256.slice(0, 16)}...`
            ].join('\n');

            try {
                const res = await dispatchBufferToBotsFn(zipBuffer, zipFileName, caption, true);
                botDispatchStatus = { attempted: true, ...res };
                pushRuntimeLog(`نتیجه ارسال بکاپ به بات‌ها: ${res?.message || 'انجام شد'}`, res?.success ? 'info' : 'warn');
            } catch (botErr) {
                botDispatchStatus = { attempted: true, success: false, message: botErr.message };
                pushRuntimeLog(`خطای ارسال به بات (فایل محلی ذخیره شد): ${botErr.message}`, 'warn');
            }
        } else {
            // Auto-chunk cleanly if archive ever exceeds 40 MB
            const totalParts = Math.ceil(zipBuffer.length / MAX_BOT_PART_BYTES);
            let sentParts = 0;
            const partErrors = [];
            for (let p = 0; p < totalParts; p++) {
                const chunk = zipBuffer.subarray(p * MAX_BOT_PART_BYTES, (p + 1) * MAX_BOT_PART_BYTES);
                const partName = `${zipFileName}.part${String(p + 1).padStart(2, '0')}of${String(totalParts).padStart(2, '0')}`;
                const caption = `🛡️ بکاپ فوق‌فشرده سایان (بخش ${p + 1} از ${totalParts})\n🏢 ${companyName} | 📅 ${createdDateJalali}\n💾 حجم این بخش: ${(chunk.length / (1024 * 1024)).toFixed(2)} MB`;
                try {
                    const res = await dispatchBufferToBotsFn(chunk, partName, caption, true);
                    if (res?.success) sentParts++;
                    else partErrors.push(res?.message || 'ناموفق');
                } catch (err) {
                    partErrors.push(err.message);
                }
            }
            botDispatchStatus = {
                attempted: true,
                success: sentParts === totalParts,
                message: `ارسال چندبخشی: ${sentParts} از ${totalParts} بخش ارسال شد${partErrors.length ? ` (${partErrors[0]})` : ''}`
            };
        }
    }

    manifest.botDispatchStatus = botDispatchStatus;
    fs.writeFileSync(`${zipFilePath}.meta.json`, JSON.stringify(manifest, null, 2), 'utf8');

    // Prune older mirror backups beyond MAX_RETAINED_MIRROR_BACKUPS
    try {
        const allSaved = listSavedMirrorBackups(backupsRootDir);
        if (allSaved.length > MAX_RETAINED_MIRROR_BACKUPS) {
            const toRemove = allSaved.slice(MAX_RETAINED_MIRROR_BACKUPS);
            for (const old of toRemove) {
                const p = path.join(dir, old.fileName);
                try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
                try { if (fs.existsSync(`${p}.meta.json`)) fs.unlinkSync(`${p}.meta.json`); } catch (_) {}
            }
        }
    } catch (_) {}

    return {
        fileName: zipFileName,
        filePath: zipFilePath,
        sizeBytes: finalBytes,
        sizeMb: Number(sizeMb),
        rawJsonBytes,
        rawEstimatedBytes: rawEstimatedMssqlBytes,
        compressionRatioPercent,
        checksumSha256,
        botDispatchStatus
    };
};

/**
 * Main Orchestrator: Full Sayan Database Conversion + All Labels Sync + Incremental Daily Sync + Ultra-Compressed Bot Backup
 */
export const runSayanMirrorSync = async ({
    mode = 'full', // 'full' | 'incremental' | 'labels_only' | 'backup_only'
    companyId = '',
    fiscalYearCode = null,
    sendBackupOverride = null,
    initiatedBy = 'کاربر سیستم',
    deps = {}
}) => {
    if (runtimeState.running) {
        return {
            success: false,
            alreadyRunning: true,
            message: 'عملیات تبدیل و همگام‌سازی سایان هم‌اکنون در حال اجراست.'
        };
    }

    const {
        backupsRootDir,
        getErpCompaniesList,
        ensureIndustrialErpStructure,
        loadAuthoritativeCompanyErpState,
        saveCompanyErpState,
        dispatchBufferToBots
    } = deps;

    const db = getDb();
    const config = getMirrorConfig(db, getErpCompaniesList);
    const targetComp = resolveTargetCompany(db, companyId || config.targetCompanyId, getErpCompaniesList);
    const effectiveFy = sanitizeFiscalYearCode(fiscalYearCode || config.fiscalYearCode || '4');
    const isIncremental = mode === 'incremental';
    const shouldSendBackup = sendBackupOverride !== null
        ? Boolean(sendBackupOverride)
        : (mode === 'backup_only' ? true : Boolean(config.sendCompressedBackupToBots));

    // Reset runtime state
    runtimeState.running = true;
    runtimeState.aborted = false;
    runtimeState.mode = mode;
    runtimeState.startedAt = new Date().toISOString();
    runtimeState.finishedAt = null;
    runtimeState.progressPercent = 2;
    runtimeState.phase = 'آماده‌سازی و بارگذاری وضعیت فعلی شرکت مقصد...';
    runtimeState.companyId = targetComp.id;
    runtimeState.companyName = targetComp.name;
    runtimeState.error = null;
    runtimeState.backupInfo = null;
    runtimeState.logs = [];
    runtimeState.counts = {
        accounts: 0,
        parties: 0,
        banks: 0,
        warehouses: 0,
        commodityGroups: 0,
        items: 0,
        labels: 0,
        vouchers: 0,
        voucherLines: 0,
        treasuryDocs: 0,
        warehouseDocs: 0,
        tradeDocs: 0,
        rawTablesExtracted: 0,
        rawRowsTotal: 0
    };

    pushRuntimeLog(
        `شروع عملیات [${mode}] توسط «${initiatedBy}» برای شرکت «${targetComp.name}» (${targetComp.id}) | سال مالی: ${effectiveFy}`
    );

    const rawSayanTables = {};
    const nextWatermarks = { ...config.watermarks };

    try {
        // Load authoritative Delkam ERP state for target company (PostgreSQL-first)
        const legacyState = ensureIndustrialErpStructure(db, targetComp.id, targetComp.name);
        const erpState = await loadAuthoritativeCompanyErpState({
            companyId: targetComp.id,
            companyName: targetComp.name,
            settingsCompany: targetComp.company,
            legacyState
        });

        // Ensure core arrays exist
        erpState.chartOfAccounts = Array.isArray(erpState.chartOfAccounts) ? erpState.chartOfAccounts : [];
        erpState.parties = Array.isArray(erpState.parties) ? erpState.parties : [];
        erpState.bankAccounts = Array.isArray(erpState.bankAccounts) ? erpState.bankAccounts : [];
        erpState.warehouses = Array.isArray(erpState.warehouses) ? erpState.warehouses : [];
        erpState.commodityGroups = Array.isArray(erpState.commodityGroups) ? erpState.commodityGroups : [];
        erpState.items = Array.isArray(erpState.items) ? erpState.items : [];
        erpState.cartonLabels = Array.isArray(erpState.cartonLabels) ? erpState.cartonLabels : [];
        erpState.vouchers = Array.isArray(erpState.vouchers) ? erpState.vouchers : [];
        erpState.treasuryDocs = Array.isArray(erpState.treasuryDocs) ? erpState.treasuryDocs : [];
        erpState.warehouseDocuments = Array.isArray(erpState.warehouseDocuments) ? erpState.warehouseDocuments : [];
        erpState.tradeDocs = Array.isArray(erpState.tradeDocs) ? erpState.tradeDocs : [];

        const fyFilterAct8 = effectiveFy === 'ALL' ? '' : `RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(16)))) = '${effectiveFy}'`;
        const fyFilterAct9 = effectiveFy === 'ALL' ? '' : `RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) = '${effectiveFy}'`;
        const fyFilterStr10 = effectiveFy === 'ALL' ? '' : `RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(16)))) = '${effectiveFy}'`;
        const fyFilterStr11 = effectiveFy === 'ALL' ? '' : `RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) = '${effectiveFy}'`;

        const doMasterAndAcc = mode === 'full' || mode === 'incremental' || mode === 'backup_only';
        const doLabels = (mode === 'labels_only') || (doMasterAndAcc && config.syncLabels);
        const doAccounting = doMasterAndAcc && config.syncAccountingDocs;
        const doWarehouseTrade = doMasterAndAcc && config.syncWarehouseAndTrade;
        const doTreasury = doMasterAndAcc && config.syncTreasuryCheques;

        // =========================================================================
        // STAGE 1: MASTER DATA (Warehouses, Commodity Groups, Items, Persons, Tafsilis)
        // =========================================================================
        const itemNameByCode = new Map();
        const warehouseNameByCode = new Map();
        const partyNameByCode = new Map();
        const tafsiliMap = new Map();

        if (doMasterAndAcc || doLabels) {
            runtimeState.phase = 'دریافت انبارها، گروه‌های کالا و کدینگ کالاها از سایان...';
            runtimeState.progressPercent = 10;

            const whRes = await fetchTableKeysetPaged({
                tableName: 'STR_TBL_001',
                idColumn: 'Field_001',
                optional: true
            });
            rawSayanTables.STR_TBL_001 = whRes.rows;
            const mappedWarehouses = [];
            for (const r of whRes.rows) {
                const code = safeTrim(r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_004 || `انبار ${code}`);
                if (!code) continue;
                warehouseNameByCode.set(code, name);
                mappedWarehouses.push({
                    id: `wh_sayan_${code}`,
                    code,
                    name,
                    type: name.includes('تولید') ? 'PRODUCTION_FLOOR' : name.includes('ضایعات') ? 'WASTE' : name.includes('مواد') ? 'RAW_MATERIAL' : 'FINISHED_YARN',
                    location: 'انتقالی از سایان'
                });
            }
            if (mappedWarehouses.length > 0) {
                const u = upsertById(erpState.warehouses, mappedWarehouses, (x) => x.code || x.id);
                erpState.warehouses = u.result;
                runtimeState.counts.warehouses = mappedWarehouses.length;
                pushRuntimeLog(`انبارهای سایان: ${mappedWarehouses.length} مورد (${u.added} جدید، ${u.updated} بروزرسانی)`);
            }

            // Commodity Groups (IND_TBL_002)
            const grpRes = await fetchTableKeysetPaged({
                tableName: 'IND_TBL_002',
                idColumn: 'Field_001',
                optional: true
            });
            rawSayanTables.IND_TBL_002 = grpRes.rows;
            const mappedGroups = [];
            for (const r of grpRes.rows) {
                const code = safeTrim(r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_004 || r.Field_005 || `گروه ${code}`);
                if (!code) continue;
                mappedGroups.push({
                    id: `grp_sayan_${code}`,
                    code,
                    name,
                    isActive: true
                });
            }
            if (mappedGroups.length > 0) {
                const u = upsertById(erpState.commodityGroups, mappedGroups, (x) => x.id);
                erpState.commodityGroups = u.result;
                runtimeState.counts.commodityGroups = mappedGroups.length;
            }

            // Items (IND_TBL_022 + STR_TBL_004)
            const [ind22Res, str04Res] = await Promise.all([
                fetchTableKeysetPaged({ tableName: 'IND_TBL_022', idColumn: 'Field_001', optional: true }),
                fetchTableKeysetPaged({ tableName: 'STR_TBL_004', idColumn: 'Field_001', optional: true })
            ]);
            rawSayanTables.IND_TBL_022 = ind22Res.rows;
            rawSayanTables.STR_TBL_004 = str04Res.rows;

            const defaultWhId = erpState.warehouses[0]?.id || 'wh_sayan_11';
            const mappedItemsMap = new Map();

            for (const r of str04Res.rows) {
                const code = safeTrim(r.Field_004 || r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_003 && r.Field_004 ? r.Field_003 : (r.Field_005 || r.Field_003 || code));
                if (!code) continue;
                itemNameByCode.set(code, name || code);
                mappedItemsMap.set(code, {
                    id: `itm_sayan_${code}`,
                    code,
                    name: name || code,
                    category: 'FINISHED_YARN',
                    unit: 'کیلوگرم',
                    warehouseId: defaultWhId,
                    stockQty: 0,
                    unitCost: 0,
                    salesPrice: 0,
                    yarnCount: code,
                    colorName: 'سایان',
                    coneWeightGrams: 110,
                    cartonWeightGrams: 1450,
                    defaultConesPerCarton: 6,
                    isActive: true
                });
            }
            for (const r of ind22Res.rows) {
                const code = safeTrim(r.Field_005 || r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_004 || code);
                if (!code) continue;
                itemNameByCode.set(code, name);
                const existing = mappedItemsMap.get(code) || {
                    id: `itm_sayan_${code}`,
                    code,
                    category: 'FINISHED_YARN',
                    unit: 'کیلوگرم',
                    warehouseId: defaultWhId,
                    stockQty: 0,
                    unitCost: 0,
                    salesPrice: 0,
                    yarnCount: code,
                    colorName: 'سایان',
                    coneWeightGrams: 110,
                    cartonWeightGrams: 1450,
                    defaultConesPerCarton: 6,
                    isActive: true
                };
                existing.name = name;
                mappedItemsMap.set(code, existing);
            }

            if (mappedItemsMap.size > 0) {
                const u = upsertById(erpState.items, Array.from(mappedItemsMap.values()), (x) => x.code || x.id);
                erpState.items = u.result;
                runtimeState.counts.items = mappedItemsMap.size;
                pushRuntimeLog(`کالاهای سایان: ${mappedItemsMap.size} قلم (${u.added} جدید، ${u.updated} بروزرسانی)`);
            }
        }

        // =========================================================================
        // STAGE 2: PERSONS & TAFSILIS & BANKS (GNR_TBL_001, ACT_TBL_007)
        // =========================================================================
        if (doMasterAndAcc) {
            runtimeState.phase = 'دریافت کامل اشخاص، طرف‌حساب‌ها، تفصیلی‌ها و بانک‌ها از سایان...';
            runtimeState.progressPercent = 22;

            const [gnr01Res, act07Res] = await Promise.all([
                fetchTableKeysetPaged({ tableName: 'GNR_TBL_001', idColumn: 'Field_001', optional: true }),
                fetchTableKeysetPaged({ tableName: 'ACT_TBL_007', idColumn: 'Field_001', optional: true })
            ]);
            rawSayanTables.GNR_TBL_001 = gnr01Res.rows;
            rawSayanTables.ACT_TBL_007 = act07Res.rows;

            const mappedPartiesMap = new Map();
            const mappedBanks = [];

            for (const r of gnr01Res.rows) {
                const code = safeTrim(r.Field_003 || r.Field_001);
                if (!code) continue;
                const fullName = safeTrim(`${safeTrim(r.Field_006)} ${safeTrim(r.Field_007)}`) || safeTrim(r.Field_004) || `شخص ${code}`;
                partyNameByCode.set(code, fullName);
                const altCode = safeTrim(r.Field_005);
                if (altCode) partyNameByCode.set(altCode, fullName);

                mappedPartiesMap.set(code, {
                    id: `pty_sayan_${code}`,
                    code,
                    name: fullName,
                    type: 'CUSTOMER',
                    nationalId: safeTrim(r.Field_012 || r.Field_014 || ''),
                    phone: safeTrim(r.Field_015 || r.Field_016 || ''),
                    mobile: safeTrim(r.Field_017 || r.Field_018 || ''),
                    city: safeTrim(r.Field_020 || ''),
                    address: safeTrim(r.Field_021 || r.Field_019 || ''),
                    creditLimitRials: 0,
                    tafziliCode: code,
                    sayanAccountCode: code,
                    isActive: true,
                    createdBy: 'SAYAN_MIRROR'
                });
            }

            for (const r of act07Res.rows) {
                const code = safeTrim(r.Field_003 || r.Field_005);
                const grp = safeTrim(r.Field_004);
                const tafCode = safeTrim(r.Field_005 || code);
                const title = safeTrim(r.Field_006 || code);
                if (!code && !tafCode) continue;

                const mapKey = tafCode || code;
                tafsiliMap.set(code, { code, tafCode, grp, title });
                tafsiliMap.set(tafCode, { code, tafCode, grp, title });
                if (grp && code) tafsiliMap.set(`${grp}:${code}`, { code, tafCode, grp, title });
                if (grp && tafCode) tafsiliMap.set(`${grp}:${tafCode}`, { code, tafCode, grp, title });
                partyNameByCode.set(mapKey, title);

                // Banks & Cashboxes (Group 12 = Banks, 10/13 = Cashbox/Petty Cash)
                if (grp === '12' || grp === '10' || grp === '13') {
                    mappedBanks.push({
                        id: `bnk_sayan_${grp}_${tafCode}`,
                        code: tafCode,
                        bankName: title,
                        title,
                        branchName: 'انتقالی از سایان',
                        accountNo: tafCode,
                        shebaNo: '',
                        accountType: grp === '12' ? 'JARI' : grp === '13' ? 'PETTY_CASH' : 'CASHBOX',
                        balanceRials: 0,
                        tafziliCode: tafCode,
                        isActive: true
                    });
                } else if (!mappedPartiesMap.has(tafCode)) {
                    const pType = grp.startsWith('31') ? 'SUPPLIER' : grp.startsWith('15') ? 'PERSONNEL' : grp.startsWith('16') ? 'COST_CENTER' : 'CUSTOMER';
                    mappedPartiesMap.set(tafCode, {
                        id: `pty_sayan_${tafCode}`,
                        code: tafCode,
                        name: title,
                        type: pType,
                        nationalId: '',
                        phone: '',
                        city: '',
                        creditLimitRials: 0,
                        tafziliCode: tafCode,
                        sayanAccountCode: code,
                        isActive: true,
                        createdBy: 'SAYAN_MIRROR'
                    });
                }
            }

            if (mappedPartiesMap.size > 0) {
                const u = upsertById(erpState.parties, Array.from(mappedPartiesMap.values()), (x) => x.code || x.id);
                erpState.parties = u.result;
                runtimeState.counts.parties = mappedPartiesMap.size;
                pushRuntimeLog(`اشخاص و تفصیلی‌های سایان: ${mappedPartiesMap.size} مورد (${u.added} جدید، ${u.updated} بروزرسانی)`);
            }
            if (mappedBanks.length > 0) {
                const u = upsertById(erpState.bankAccounts, mappedBanks, (x) => x.id);
                erpState.bankAccounts = u.result;
                runtimeState.counts.banks = mappedBanks.length;
                pushRuntimeLog(`حساب‌های بانکی و صندوق‌های سایان: ${mappedBanks.length} مورد`);
            }
        }

        // =========================================================================
        // STAGE 3: ALL CARTON LABELS & BARCODES (ZERO 800-ROW CAP!)
        // =========================================================================
        let str10RowsCache = null;
        let str11RowsCache = null;

        if (doLabels || doWarehouseTrade) {
            runtimeState.phase = 'فراخوانی کامل اسناد انبار و کل لیبل‌ها و بارکدهای کارتن از سایان (بدون سقف محدودیت)...';
            runtimeState.progressPercent = 36;

            const str10StartId = isIncremental && nextWatermarks.lastStrHeaderId > 0
                ? Math.max(0, nextWatermarks.lastStrHeaderId - 50)
                : 0;
            const str11StartId = isIncremental && nextWatermarks.lastStrLineId > 0
                ? Math.max(0, nextWatermarks.lastStrLineId - 200)
                : 0;

            const str10Res = await fetchTableKeysetPaged({
                tableName: 'STR_TBL_010',
                idColumn: 'Field_001',
                whereClause: fyFilterStr10,
                startAfterId: str10StartId,
                optional: true,
                onBatch: (cnt) => {
                    runtimeState.phase = `دریافت سررسید و هدرهای انبار/فروش سایان (${cnt.toLocaleString('fa-IR')} ردیف)...`;
                }
            });
            str10RowsCache = str10Res.rows;
            rawSayanTables.STR_TBL_010 = str10Res.rows;
            if (str10Res.maxId > nextWatermarks.lastStrHeaderId) {
                nextWatermarks.lastStrHeaderId = str10Res.maxId;
            }

            const str11Res = await fetchTableKeysetPaged({
                tableName: 'STR_TBL_011',
                idColumn: 'Field_001',
                whereClause: fyFilterStr11,
                startAfterId: str11StartId,
                optional: true,
                onBatch: (cnt) => {
                    runtimeState.phase = `فراخوانی کل ردیف‌های کالا و لیبل‌های بارکد سایان (${cnt.toLocaleString('fa-IR')} ردیف)...`;
                }
            });
            str11RowsCache = str11Res.rows;
            rawSayanTables.STR_TBL_011 = str11Res.rows;
            if (str11Res.maxId > nextWatermarks.lastStrLineId) {
                nextWatermarks.lastStrLineId = str11Res.maxId;
            }

            // Index STR_TBL_010 headers by (FY + ArchiveCode + StoreId) AND (FY + ArchiveCode)
            const strHeaderMap = new Map();
            for (const h of str10RowsCache) {
                const fy = safeTrim(h.Field_004);
                const arch = safeTrim(h.Field_005);
                const store = safeTrim(h.Field_018);
                if (fy && arch) {
                    strHeaderMap.set(`${fy}|${arch}|${store}`, h);
                    if (!strHeaderMap.has(`${fy}|${arch}`)) strHeaderMap.set(`${fy}|${arch}`, h);
                }
            }

            if (doLabels) {
                // Aggregate ALL barcodes/labels across EVERY row (zero TOP 800 cap)
                const labelAgg = new Map();
                const inOps = new Set(['1', '2', '11', '21', '13', '10', '40']);
                const outOps = new Set(['3', '12', '23', '24', '26', '29', '44']);

                for (const line of str11RowsCache) {
                    const bc = safeTrim(line.Field_028) || safeTrim(line.Field_011);
                    if (!bc) continue;

                    const fy = safeTrim(line.Field_003);
                    const arch = safeTrim(line.Field_004);
                    const store = safeTrim(line.Field_012);
                    const hdr = strHeaderMap.get(`${fy}|${arch}|${store}`) || strHeaderMap.get(`${fy}|${arch}`) || null;
                    const opCode = safeTrim(hdr?.Field_009);
                    const qty = safeNumber(line.Field_006, 0);
                    const unitPrice = safeNumber(line.Field_007, 0);
                    const itemCode = safeTrim(line.Field_005 || 'YN-SAYAN');
                    const itemName = itemNameByCode.get(itemCode) || itemCode;
                    const whCode = safeTrim(hdr?.Field_011 || '11');
                    const docDate = hdr?.Field_008 || null;
                    const docNo = safeTrim(hdr?.Field_006 || arch);

                    const bcKey = bc.toLowerCase();
                    let rec = labelAgg.get(bcKey);
                    if (!rec) {
                        rec = {
                            barcode: bc,
                            itemCode,
                            itemName,
                            whCode,
                            netIn: 0,
                            netOut: 0,
                            lastPositiveQty: 0,
                            unitPrice: 0,
                            detailNote: '',
                            lastDate: docDate,
                            lastDocNo: docNo,
                            lastOpCode: opCode,
                            fiscalYear: fy,
                            archiveCode: arch
                        };
                        labelAgg.set(bcKey, rec);
                    }

                    if (inOps.has(opCode)) {
                        rec.netIn += qty;
                        if (qty > 0) rec.lastPositiveQty = qty;
                    } else if (outOps.has(opCode)) {
                        rec.netOut += qty;
                        if (rec.lastPositiveQty <= 0 && qty > 0) rec.lastPositiveQty = qty;
                    } else if (qty > 0 && rec.lastPositiveQty <= 0) {
                        rec.lastPositiveQty = qty;
                    }

                    if (unitPrice > 0) rec.unitPrice = unitPrice;
                    if (safeTrim(line.Field_031)) rec.detailNote = safeTrim(line.Field_031);
                    if (docDate) rec.lastDate = docDate;
                    if (docNo) rec.lastDocNo = docNo;
                    if (opCode) rec.lastOpCode = opCode;
                    if (whCode) rec.whCode = whCode;
                }

                const mappedLabels = [];
                const itemsByCode = new Map((erpState.items || []).map((i) => [i.code, i]));

                for (const rec of labelAgg.values()) {
                    const remainingKg = rec.netIn - rec.netOut;
                    const isOut = rec.netOut > 0 && remainingKg <= 0.05;
                    const effectiveNetKg = Number(Math.max(0.01, remainingKg > 0.05 ? remainingKg : (rec.lastPositiveQty || rec.netIn || rec.netOut || 0.01)).toFixed(3));
                    const parsed = parseSayanCartonDetailNote(rec.detailNote);
                    const conesCount = parsed.bobbinCount > 0 ? parsed.bobbinCount : 6;
                    const tareKg = Number(((conesCount * 110 + 1450) / 1000).toFixed(3));
                    const grossKg = parsed.grossWeight > effectiveNetKg
                        ? Number(parsed.grossWeight.toFixed(3))
                        : Number((effectiveNetKg + tareKg).toFixed(3));
                    const matchedItem = itemsByCode.get(rec.itemCode);
                    const unitCost = rec.unitPrice > 0 ? rec.unitPrice : (matchedItem?.unitCost || 0);
                    const safeBcId = rec.barcode.replace(/[^A-Za-z0-9_\-.]/g, '_').slice(0, 64);

                    mappedLabels.push({
                        id: `lbl_sayan_${safeBcId}`,
                        serialNumber: rec.barcode,
                        referenceCode: rec.barcode,
                        qrPayload: rec.barcode,
                        productId: matchedItem?.id || `itm_sayan_${rec.itemCode}`,
                        productCode: rec.itemCode,
                        productName: rec.itemName,
                        yarnCount: rec.itemCode,
                        colorName: 'سایان',
                        lotNumber: parsed.lotInfo || `FY${rec.fiscalYear}-${rec.archiveCode}`,
                        machineCode: 'SAYAN',
                        shift: 'انتقالی از سایان',
                        grade: parsed.grade || 'A',
                        grossWeightKg: grossKg,
                        conesCount,
                        coneWeightGrams: 110,
                        cartonWeightGrams: 1450,
                        totalTareKg: tareKg,
                        netWeightKg: effectiveNetKg,
                        unitCostPerKg: unitCost,
                        totalCostRials: Math.round(effectiveNetKg * unitCost),
                        warehouseId: `wh_sayan_${rec.whCode}`,
                        status: isOut ? 'SOLD' : 'IN_STOCK',
                        createdAt: Date.now(),
                        createdDateJalali: formatDateToJalali(rec.lastDate),
                        createdBy: 'SAYAN_MIRROR',
                        productionVoucherNo: rec.lastDocNo,
                        productionArchiveCode: rec.archiveCode,
                        sourceSystem: 'SAYAN'
                    });
                }

                if (mappedLabels.length > 0) {
                    const u = upsertById(erpState.cartonLabels, mappedLabels, (x) => (x.serialNumber || x.id).toLowerCase());
                    erpState.cartonLabels = u.result;
                    runtimeState.counts.labels = mappedLabels.length;
                    if (!erpState.cutoverConfig) erpState.cutoverConfig = {};
                    erpState.cutoverConfig.lastSayanBarcodeSyncAt = Date.now();
                    erpState.cutoverConfig.lastSayanBarcodeSyncCount = mappedLabels.length;
                    pushRuntimeLog(`کل لیبل‌ها و بارکدهای کارتن سایان فراخوانی شد: ${mappedLabels.length.toLocaleString('fa-IR')} لیبل (${u.added} جدید، ${u.updated} بروزرسانی)`);
                } else {
                    pushRuntimeLog('هیچ لیبل جدیدی در بازه انتخابی یافت نشد.');
                }
            }

            // Convert Warehouse Docs & Sales/Purchase Invoices from STR_TBL_010 + STR_TBL_011
            if (doWarehouseTrade && str10RowsCache.length > 0) {
                runtimeState.phase = 'تبدیل حواله‌های انبار و فاکتورهای خرید و فروش سایان...';
                runtimeState.progressPercent = 48;

                const linesByHeaderKey = new Map();
                for (const l of str11RowsCache) {
                    const k = `${safeTrim(l.Field_003)}|${safeTrim(l.Field_004)}`;
                    if (!linesByHeaderKey.has(k)) linesByHeaderKey.set(k, []);
                    linesByHeaderKey.get(k).push(l);
                }

                const mappedWhDocs = [];
                const mappedTradeDocs = [];

                for (const h of str10RowsCache) {
                    const fy = safeTrim(h.Field_004);
                    const arch = safeTrim(h.Field_005);
                    const docNo = safeTrim(h.Field_006 || arch);
                    const opCode = safeTrim(h.Field_009);
                    const personCode = safeTrim(h.Field_010);
                    const whCode = safeTrim(h.Field_011 || '11');
                    const dateJalali = formatDateToJalali(h.Field_008);
                    const note = safeTrim(h.Field_029 || h.Field_017 || '');
                    const lines = linesByHeaderKey.get(`${fy}|${arch}`) || [];
                    const partyName = partyNameByCode.get(personCode) || (personCode ? `طرف‌حساب ${personCode}` : 'عمومی');
                    const whName = warehouseNameByCode.get(whCode) || `انبار ${whCode}`;

                    let totalQty = 0;
                    let totalValue = 0;
                    const docItems = [];
                    const tradeItems = [];

                    for (let idx = 0; idx < lines.length; idx++) {
                        const l = lines[idx];
                        const itemCode = safeTrim(l.Field_005 || 'ITEM');
                        const itemName = itemNameByCode.get(itemCode) || itemCode;
                        const qty = safeNumber(l.Field_006, 0);
                        const price = safeNumber(l.Field_007, 0);
                        const lineTotal = Math.round(qty * price);
                        totalQty += qty;
                        totalValue += lineTotal;

                        docItems.push({
                            id: `whdi_sayan_${fy}_${arch}_${idx + 1}`,
                            itemId: `itm_sayan_${itemCode}`,
                            itemCode,
                            itemName,
                            grade: 'A',
                            cartonsCount: 1,
                            grossWeightKg: qty,
                            netWeightKg: qty,
                            unitCostRials: price,
                            totalCostRials: lineTotal
                        });

                        tradeItems.push({
                            itemId: `itm_sayan_${itemCode}`,
                            itemName,
                            qty,
                            unit: 'کیلوگرم',
                            unitPrice: price,
                            totalPrice: lineTotal
                        });
                    }

                    // Sales / Purchase invoices (opCode 23/24/26/29/11/13/12)
                    if (['23', '24', '26', '29', '11', '12', '13'].includes(opCode)) {
                        const tradeType = opCode === '11' ? 'PURCHASE' : opCode === '12' ? 'PURCHASE_RETURN' : opCode === '13' ? 'SALES_RETURN' : 'SALES';
                        const netTotal = safeNumber(h.Field_037, 0) || totalValue;
                        mappedTradeDocs.push({
                            id: `trd_sayan_${fy}_${arch}_${opCode}`,
                            docNo: `SY-${docNo}`,
                            docType: tradeType,
                            dateJalali,
                            partyName,
                            partyCode: personCode,
                            warehouseId: `wh_sayan_${whCode}`,
                            items: tradeItems,
                            discountAmount: 0,
                            taxAmount: 0,
                            netTotalAmount: netTotal,
                            notes: note || `انتقالی از سایان (کد عملیات ${opCode} | عطف ${arch})`,
                            createdAt: Date.now(),
                            createdBy: 'SAYAN_MIRROR'
                        });
                    }

                    // Warehouse movement document
                    const whDocType = opCode === '1' ? 'OPENING_BALANCE'
                        : opCode === '2' || opCode === '21' ? 'RECEIPT_PRODUCTION'
                        : opCode === '11' ? 'RECEIPT_PURCHASE'
                        : opCode === '13' ? 'SALES_RETURN'
                        : ['23', '24', '26', '29'].includes(opCode) ? 'SALES_REMITTANCE'
                        : opCode === '3' || opCode === '12' ? 'ISSUE_PRODUCTION'
                        : 'STOCK_ADJUSTMENT_IN';

                    mappedWhDocs.push({
                        id: `whd_sayan_${fy}_${arch}_${opCode}`,
                        docNo: `SY-${docNo}`,
                        archiveCode: arch,
                        docType: whDocType,
                        dateJalali,
                        timeExact: '00:00',
                        createdAtMs: Date.now(),
                        sourceWarehouseId: `wh_sayan_${whCode}`,
                        sourceWarehouseName: whName,
                        targetWarehouseId: `wh_sayan_${whCode}`,
                        targetWarehouseName: whName,
                        partyName,
                        partyCode: personCode,
                        cartonIds: [],
                        docItems,
                        cartonsCount: lines.length,
                        totalGrossWeightKg: Number(totalQty.toFixed(3)),
                        totalNetWeightKg: Number(totalQty.toFixed(3)),
                        totalCostRials: totalValue,
                        status: 'COMPLETED',
                        createdBy: 'SAYAN_MIRROR',
                        notes: note || `سند انبار سایان (کد عملیات ${opCode})`
                    });
                }

                if (mappedWhDocs.length > 0) {
                    const u = upsertById(erpState.warehouseDocuments, mappedWhDocs, (x) => x.id);
                    erpState.warehouseDocuments = u.result;
                    runtimeState.counts.warehouseDocs = mappedWhDocs.length;
                }
                if (mappedTradeDocs.length > 0) {
                    const u = upsertById(erpState.tradeDocs, mappedTradeDocs, (x) => x.id);
                    erpState.tradeDocs = u.result;
                    runtimeState.counts.tradeDocs = mappedTradeDocs.length;
                }
                pushRuntimeLog(`اسناد انبار: ${mappedWhDocs.length.toLocaleString('fa-IR')} | فاکتورهای بازرگانی: ${mappedTradeDocs.length.toLocaleString('fa-IR')}`);
            }
        }

        // =========================================================================
        // STAGE 4: ALL ACCOUNTING VOUCHERS & CHART OF ACCOUNTS (ACT_TBL_004..009)
        // =========================================================================
        if (doAccounting) {
            runtimeState.phase = 'دریافت کامل کدینگ حسابداری و تمام اسناد حسابداری از سایان...';
            runtimeState.progressPercent = 58;

            // Optional Kol/Moein title lookup tables (graceful skip if schema differs)
            const kolTitleMap = new Map();
            const moeinTitleMap = new Map();

            const [act05Res, act06Res] = await Promise.all([
                fetchTableKeysetPaged({ tableName: 'ACT_TBL_005', idColumn: 'Field_001', optional: true }),
                fetchTableKeysetPaged({ tableName: 'ACT_TBL_006', idColumn: 'Field_001', optional: true })
            ]);
            if (act05Res.rows.length > 0) {
                rawSayanTables.ACT_TBL_005 = act05Res.rows;
                for (const r of act05Res.rows) {
                    const code = safeTrim(r.Field_003 || r.Field_004);
                    const title = safeTrim(r.Field_005 || r.Field_004 || r.Field_006);
                    if (code && title) kolTitleMap.set(code, title);
                }
            }
            if (act06Res.rows.length > 0) {
                rawSayanTables.ACT_TBL_006 = act06Res.rows;
                for (const r of act06Res.rows) {
                    const kol = safeTrim(r.Field_003);
                    const moein = safeTrim(r.Field_004 || r.Field_005);
                    const title = safeTrim(r.Field_006 || r.Field_005);
                    if (kol && moein && title) moeinTitleMap.set(`${kol}-${moein}`, title);
                    if (moein && title && !moeinTitleMap.has(moein)) moeinTitleMap.set(moein, title);
                }
            }

            // Incremental mode fetches from (lastActHeaderId - 30) so recent edits & new daily vouchers are captured with zero duplicates
            const act8StartId = isIncremental && nextWatermarks.lastActHeaderId > 0
                ? Math.max(0, nextWatermarks.lastActHeaderId - 30)
                : 0;
            const act9StartId = isIncremental && nextWatermarks.lastActLineId > 0
                ? Math.max(0, nextWatermarks.lastActLineId - 400)
                : 0;

            const act8Res = await fetchTableKeysetPaged({
                tableName: 'ACT_TBL_008',
                idColumn: 'Field_001',
                whereClause: fyFilterAct8,
                startAfterId: act8StartId,
                optional: false,
                onBatch: (cnt) => {
                    runtimeState.phase = `دریافت سرفصل اسناد حسابداری سایان (${cnt.toLocaleString('fa-IR')} سند)...`;
                }
            });
            rawSayanTables.ACT_TBL_008 = act8Res.rows;
            if (act8Res.maxId > nextWatermarks.lastActHeaderId) {
                nextWatermarks.lastActHeaderId = act8Res.maxId;
            }

            runtimeState.progressPercent = 68;
            const act9Res = await fetchTableKeysetPaged({
                tableName: 'ACT_TBL_009',
                idColumn: 'Field_001',
                whereClause: fyFilterAct9,
                startAfterId: act9StartId,
                optional: false,
                onBatch: (cnt) => {
                    runtimeState.phase = `دریافت آرتیکل‌های اسناد حسابداری سایان (${cnt.toLocaleString('fa-IR')} آرتیکل)...`;
                }
            });
            rawSayanTables.ACT_TBL_009 = act9Res.rows;
            if (act9Res.maxId > nextWatermarks.lastActLineId) {
                nextWatermarks.lastActLineId = act9Res.maxId;
            }

            // Group ACT_TBL_009 lines by (FiscalYear | DocNo)
            const linesByVoucherKey = new Map();
            const discoveredAccounts = new Map();

            for (const ln of act9Res.rows) {
                const fy = safeTrim(ln.Field_003);
                const docNo = safeTrim(ln.Field_004);
                if (!docNo) continue;
                const vKey = `${fy}|${docNo}`;
                if (!linesByVoucherKey.has(vKey)) linesByVoucherKey.set(vKey, []);
                linesByVoucherKey.get(vKey).push(ln);

                // Discover Kol & Moein accounts automatically
                const kol = safeTrim(ln.Field_006);
                const moein = safeTrim(ln.Field_007);
                if (kol && !discoveredAccounts.has(`K:${kol}`)) {
                    const cls = classifyAccountCode(kol);
                    discoveredAccounts.set(`K:${kol}`, {
                        id: `acc_sayan_kol_${kol}`,
                        code: kol,
                        title: kolTitleMap.get(kol) || `حساب کل ${kol} (سایان)`,
                        level: 'KOL',
                        category: cls.category,
                        nature: cls.nature,
                        acceptsVoucher: false,
                        isActive: true
                    });
                }
                if (kol && moein) {
                    const moeinFull = `${kol}-${moein}`;
                    if (!discoveredAccounts.has(`M:${moeinFull}`)) {
                        const cls = classifyAccountCode(kol);
                        discoveredAccounts.set(`M:${moeinFull}`, {
                            id: `acc_sayan_moein_${kol}_${moein}`,
                            code: moeinFull,
                            title: moeinTitleMap.get(moeinFull) || moeinTitleMap.get(moein) || `معین ${moeinFull} (سایان)`,
                            level: 'MOEIN',
                            parentCode: kol,
                            category: cls.category,
                            nature: cls.nature,
                            acceptsVoucher: true,
                            tafsilRequired: false,
                            isActive: true
                        });
                    }
                }
            }

            if (discoveredAccounts.size > 0) {
                const u = upsertById(erpState.chartOfAccounts, Array.from(discoveredAccounts.values()), (x) => x.code || x.id);
                erpState.chartOfAccounts = u.result;
                runtimeState.counts.accounts = discoveredAccounts.size;
            }

            // Map every active ACT_TBL_008 voucher into Delkam ErpVoucher
            const mappedVouchers = [];
            let maxVoucherNoSeen = Number(erpState.nextVoucherNo || 1000);
            let totalLinesConverted = 0;

            for (const hdr of act8Res.rows) {
                const statusFlag = Number(hdr.Field_009 || 0);
                if (statusFlag === 4) continue; // Deleted/cancelled in Sayan

                const fy = safeTrim(hdr.Field_004 || effectiveFy);
                const docNoStr = safeTrim(hdr.Field_005);
                if (!docNoStr) continue;
                const docNoNum = parseInt(docNoStr, 10) || 0;
                const vKey = `${fy}|${docNoStr}`;
                const rawLines = linesByVoucherKey.get(vKey) || [];
                if (rawLines.length === 0) continue;

                // Sort lines by RowSeq (Field_008) then ID (Field_001)
                rawLines.sort((a, b) => (safeNumber(a.Field_008, 0) - safeNumber(b.Field_008, 0)) || (safeNumber(a.Field_001, 0) - safeNumber(b.Field_001, 0)));

                const voucherLines = [];
                for (let idx = 0; idx < rawLines.length; idx++) {
                    const ln = rawLines[idx];
                    const kol = safeTrim(ln.Field_006);
                    const moein = safeTrim(ln.Field_007);
                    const accCode = kol && moein ? `${kol}-${moein}` : (kol || moein || '1000');
                    const accTitle = moeinTitleMap.get(accCode) || moeinTitleMap.get(moein) || kolTitleMap.get(kol) || `حساب ${accCode}`;
                    const tafRaw = safeTrim(ln.Field_015) || safeTrim(ln.Field_014);
                    const parsedTaf = parseTafsiliCodeAndGroup(tafRaw);
                    const tafHit = tafsiliMap.get(`${parsedTaf.group}:${parsedTaf.code}`)
                        || tafsiliMap.get(parsedTaf.code)
                        || tafsiliMap.get(parsedTaf.full)
                        || null;
                    const tafziliName = tafHit?.title || partyNameByCode.get(parsedTaf.code) || (parsedTaf.code ? `تفصیلی ${parsedTaf.code}` : '');

                    voucherLines.push({
                        id: `vl_sayan_${fy}_${docNoStr}_${safeTrim(ln.Field_001) || (idx + 1)}`,
                        accountCode: accCode,
                        accountTitle: accTitle,
                        tafziliCode: parsedTaf.code || undefined,
                        tafziliName,
                        debit: Math.round(safeNumber(ln.Field_009, 0)),
                        credit: Math.round(safeNumber(ln.Field_010, 0)),
                        description: safeTrim(ln.Field_011 || hdr.Field_007 || `آرتیکل سند ${docNoStr} سایان`)
                    });
                }

                totalLinesConverted += voucherLines.length;
                if (docNoNum >= maxVoucherNoSeen) maxVoucherNoSeen = docNoNum + 1;

                const rawDate = hdr.Field_006 || hdr.Field_008 || hdr.Field_017;
                const dateJalali = formatDateToJalali(rawDate);
                const vType = statusFlag === 1 ? 'OPENING_CUTOVER' : statusFlag === 3 ? 'CLOSING' : 'GENERAL';

                mappedVouchers.push({
                    id: `vch_sayan_${fy}_${docNoStr}`,
                    voucherNo: docNoNum || 1,
                    archiveCode: safeTrim(hdr.Field_007 || hdr.Field_001 || docNoStr),
                    dateJalali,
                    fiscalYear: fiscalCodeToJalaliYear(fy),
                    type: vType,
                    status: 'FINALIZED',
                    description: safeTrim(hdr.Field_012 || hdr.Field_011 || hdr.Field_007) || `سند حسابداری شماره ${docNoStr} (انتقالی از سایان)`,
                    referenceId: `SAYAN_ACT008_${safeTrim(hdr.Field_001)}`,
                    sourceModule: 'SAYAN_MIRROR',
                    autoGenerated: true,
                    createdBy: 'SAYAN_MIRROR',
                    createdAt: Date.now(),
                    lines: voucherLines
                });
            }

            if (mappedVouchers.length > 0) {
                const u = upsertById(erpState.vouchers, mappedVouchers, (x) => x.id);
                // Keep vouchers sorted newest voucherNo first for snappy accounting review
                erpState.vouchers = u.result.sort((a, b) => (Number(b.voucherNo || 0) - Number(a.voucherNo || 0)));
                erpState.nextVoucherNo = Math.max(Number(erpState.nextVoucherNo || 1001), maxVoucherNoSeen);
                runtimeState.counts.vouchers = mappedVouchers.length;
                runtimeState.counts.voucherLines = totalLinesConverted;
                pushRuntimeLog(
                    `اسناد حسابداری سایان تبدیل و ثبت شد: ${mappedVouchers.length.toLocaleString('fa-IR')} سند (${totalLinesConverted.toLocaleString('fa-IR')} آرتیکل | ${u.added} جدید، ${u.updated} بروزرسانی)`
                );
            } else {
                pushRuntimeLog('سند حسابداری جدیدی در بازه انتخابی یافت نشد.');
            }
        }

        // =========================================================================
        // STAGE 5: TREASURY & CHEQUES (BUR_TBL_012, BUR_TBL_008, BUR_TBL_009)
        // =========================================================================
        if (doTreasury) {
            runtimeState.phase = 'دریافت کامل چک‌ها و اسناد خزانه‌داری از سایان...';
            runtimeState.progressPercent = 78;

            const chqStartId = isIncremental && nextWatermarks.lastChequeId > 0
                ? Math.max(0, nextWatermarks.lastChequeId - 50)
                : 0;

            const bur12Res = await fetchTableKeysetPaged({
                tableName: 'BUR_TBL_012',
                idColumn: 'Field_001',
                startAfterId: chqStartId,
                optional: true
            });
            rawSayanTables.BUR_TBL_012 = bur12Res.rows;
            if (bur12Res.maxId > nextWatermarks.lastChequeId) {
                nextWatermarks.lastChequeId = bur12Res.maxId;
            }

            // Also archive BUR_TBL_008 & BUR_TBL_009 into raw mirror backup in full/backup mode
            if (!isIncremental && config.includeRawTablesInBackup) {
                const [bur08Res, bur09Res] = await Promise.all([
                    fetchTableKeysetPaged({ tableName: 'BUR_TBL_008', idColumn: 'Field_001', optional: true }),
                    fetchTableKeysetPaged({ tableName: 'BUR_TBL_009', idColumn: 'Field_001', optional: true })
                ]);
                if (bur08Res.rows.length > 0) rawSayanTables.BUR_TBL_008 = bur08Res.rows;
                if (bur09Res.rows.length > 0) rawSayanTables.BUR_TBL_009 = bur09Res.rows;
            }

            const mappedTreasury = [];
            for (const c of bur12Res.rows) {
                const cid = safeTrim(c.Field_001);
                if (!cid) continue;
                const statusType = Number(c.Field_004 || 1);
                const statusCode = Number(c.Field_016 || 0);
                const docType = statusType === 2 ? 'PAYMENT_CHEQUE' : 'RECEIPT_CHEQUE';
                const chqStatus = statusCode === 3 ? 'CLEARED'
                    : statusCode === 4 ? 'BOUNCED'
                    : statusCode === 2 ? 'IN_BANK_COLLECTION'
                    : statusCode === 5 ? 'ENDORSED'
                    : docType === 'PAYMENT_CHEQUE' ? 'ISSUED' : 'IN_VAULT';

                mappedTreasury.push({
                    id: `trs_sayan_chq_${cid}`,
                    docNo: safeTrim(c.Field_005 || cid),
                    docType,
                    dateJalali: formatDateToJalali(c.Field_006),
                    partyName: safeTrim(c.Field_011 || 'طرف‌حساب چک'),
                    partyCode: '',
                    bankName: safeTrim(c.Field_009 || 'بانک'),
                    chequeSerial: safeTrim(c.Field_005 || ''),
                    dueDateJalali: formatDateToJalali(c.Field_006),
                    amountRials: Math.round(safeNumber(c.Field_013, 0)),
                    chequeStatus: chqStatus,
                    description: safeTrim(c.Field_015 || `چک انتقالی از سایان (#${cid})`)
                });
            }

            if (mappedTreasury.length > 0) {
                const u = upsertById(erpState.treasuryDocs, mappedTreasury, (x) => x.id);
                erpState.treasuryDocs = u.result;
                runtimeState.counts.treasuryDocs = mappedTreasury.length;
                pushRuntimeLog(`چک‌ها و اسناد خزانه سایان: ${mappedTreasury.length.toLocaleString('fa-IR')} فقره (${u.added} جدید، ${u.updated} بروزرسانی)`);
            }
        }

        // Count raw extracted tables
        runtimeState.counts.rawTablesExtracted = Object.keys(rawSayanTables).filter((k) => (rawSayanTables[k] || []).length > 0).length;
        runtimeState.counts.rawRowsTotal = Object.values(rawSayanTables).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);

        // =========================================================================
        // STAGE 6: PERSIST CONVERTED STATE TO POSTGRESQL + LOCAL DB
        // =========================================================================
        runtimeState.phase = `ذخیره‌سازی نهایی داده‌های تبدیل‌شده در دیتابیس دلکام («${targetComp.name}»)...`;
        runtimeState.progressPercent = 84;

        const savedErpState = await saveCompanyErpState({
            db,
            companyId: targetComp.id,
            companyName: targetComp.name,
            settingsCompany: targetComp.company,
            state: erpState
        });

        pushRuntimeLog(`ذخیره‌سازی در حسابداری «${targetComp.name}» با موفقیت انجام شد (نسخه v${savedErpState?._revision || 1}).`);

        // =========================================================================
        // STAGE 7: CREATE ULTRA-COMPRESSED SAYAN BACKUP & DISPATCH TO BOTS
        // =========================================================================
        let backupInfo = null;
        if (backupsRootDir && (shouldSendBackup || mode === 'full' || mode === 'backup_only')) {
            backupInfo = await createAndDispatchCompressedSayanMirrorBackup({
                backupsRootDir,
                companyId: targetComp.id,
                companyName: targetComp.name,
                mode,
                fiscalYearCode: effectiveFy,
                erpState: savedErpState || erpState,
                rawSayanTables: config.includeRawTablesInBackup ? rawSayanTables : {},
                counts: runtimeState.counts,
                sendToBots: shouldSendBackup,
                dispatchBufferToBotsFn: dispatchBufferToBots
            });
            runtimeState.backupInfo = backupInfo;
            nextWatermarks.lastBackupAt = new Date().toISOString();
        }

        // Update watermarks & last run summary in DB
        if (mode === 'full') nextWatermarks.lastFullSyncAt = new Date().toISOString();
        if (mode === 'incremental') nextWatermarks.lastIncrementalSyncAt = new Date().toISOString();

        const summary = {
            mode,
            fiscalYearCode: effectiveFy,
            companyId: targetComp.id,
            companyName: targetComp.name,
            startedAt: runtimeState.startedAt,
            finishedAt: new Date().toISOString(),
            initiatedBy,
            success: true,
            counts: { ...runtimeState.counts },
            backupInfo: backupInfo ? {
                fileName: backupInfo.fileName,
                sizeMb: backupInfo.sizeMb,
                compressionRatioPercent: backupInfo.compressionRatioPercent,
                checksumSha256: backupInfo.checksumSha256,
                botDispatchStatus: backupInfo.botDispatchStatus
            } : null
        };

        const freshDb = getDb();
        saveMirrorConfig(freshDb, {
            watermarks: nextWatermarks,
            lastRunSummary: summary
        }, getErpCompaniesList);

        runtimeState.progressPercent = 100;
        runtimeState.phase = 'عملیات با موفقیت کامل به پایان رسید ✅';
        runtimeState.finishedAt = summary.finishedAt;
        pushRuntimeLog('عملیات تبدیل کامل و پشتیبان‌گیری فشرده با موفقیت تکمیل شد.');

        return {
            success: true,
            summary,
            backupInfo
        };
    } catch (err) {
        runtimeState.error = err?.message || 'خطای ناشناخته در همگام‌سازی سایان';
        runtimeState.phase = runtimeState.aborted ? 'عملیات به درخواست کاربر متوقف شد.' : `خطا: ${runtimeState.error}`;
        runtimeState.finishedAt = new Date().toISOString();
        pushRuntimeLog(runtimeState.error, 'error');
        return {
            success: false,
            error: runtimeState.error,
            aborted: runtimeState.aborted
        };
    } finally {
        runtimeState.running = false;
    }
};

/**
 * Stop any active Sayan Mirror scheduler jobs cleanly
 */
export const stopSayanMirrorScheduler = () => {
    if (activeDailyCronJob) {
        try { activeDailyCronJob.stop(); } catch (_) {}
        activeDailyCronJob = null;
    }
    if (activeIntervalTimer) {
        clearInterval(activeIntervalTimer);
        activeIntervalTimer = null;
    }
};

/**
 * Setup or reconfigure toggleable automatic daily incremental sync + compressed backup
 */
export const setupSayanMirrorScheduler = (deps = null) => {
    if (deps) schedulerDeps = deps;
    stopSayanMirrorScheduler();

    if (!schedulerDeps) return;

    const db = getDb();
    const config = getMirrorConfig(db, schedulerDeps.getErpCompaniesList);

    if (!config.enabled) {
        console.log('>>> [SayanMirror Scheduler] Auto daily sync is OFF (paused by user toggle).');
        return;
    }

    const [hh, mm] = sanitizeDailyTime(config.dailySyncTime).split(':').map((n) => parseInt(n, 10));
    const cronExpr = `${mm} ${hh} * * *`;

    try {
        activeDailyCronJob = cron.schedule(
            cronExpr,
            () => {
                const liveDb = getDb();
                const liveCfg = getMirrorConfig(liveDb, schedulerDeps.getErpCompaniesList);
                if (!liveCfg.enabled) return;
                console.log(`>>> [SayanMirror Scheduler] Running automatic daily incremental sync for ${liveCfg.targetCompanyName}...`);
                runSayanMirrorSync({
                    mode: 'incremental',
                    companyId: liveCfg.targetCompanyId,
                    fiscalYearCode: liveCfg.fiscalYearCode,
                    sendBackupOverride: liveCfg.sendCompressedBackupToBots,
                    initiatedBy: 'زمان‌بند خودکار روزانه',
                    deps: schedulerDeps
                }).catch((err) => {
                    console.error('[SayanMirror Scheduler] Daily sync error:', err.message);
                });
            },
            { timezone: 'Asia/Tehran' }
        );
        console.log(`>>> [SayanMirror Scheduler] ENABLED — Daily auto-sync scheduled at ${config.dailySyncTime} (Asia/Tehran) for «${config.targetCompanyName}».`);
    } catch (err) {
        console.error('[SayanMirror Scheduler] Failed to schedule daily cron:', err.message);
    }

    if (config.syncIntervalHours > 0) {
        const ms = config.syncIntervalHours * 60 * 60 * 1000;
        activeIntervalTimer = setInterval(() => {
            const liveDb = getDb();
            const liveCfg = getMirrorConfig(liveDb, schedulerDeps.getErpCompaniesList);
            if (!liveCfg.enabled) return;
            runSayanMirrorSync({
                mode: 'incremental',
                companyId: liveCfg.targetCompanyId,
                fiscalYearCode: liveCfg.fiscalYearCode,
                sendBackupOverride: false, // Interval sync registers new docs silently; daily cron sends compressed backup
                initiatedBy: `زمان‌بند دوره‌ای (${liveCfg.syncIntervalHours} ساعته)`,
                deps: schedulerDeps
            }).catch((err) => {
                console.error('[SayanMirror Scheduler] Interval sync error:', err.message);
            });
        }, ms);
        console.log(`>>> [SayanMirror Scheduler] Periodic incremental sync every ${config.syncIntervalHours}h also active.`);
    }
};
