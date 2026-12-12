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
    encodeCompactBinaryAsync,
    decodeCompactBinary,
    verifyCompactBinaryIntegrity,
    computeCanonicalSortedSha256,
    computeCanonicalSortedSha256AndBytes
} from './compact-backup-codec.js';

/**
 * Enterprise 100% Uncapped Sayan Full Database Mirror, All-Labels Sync,
 * Delkam Industrial Accounting Converter (شرکت لپان بافت), and
 * Separate Ultra-Compressed 100% Pure Sayan DB Bot Backup Engine.
 *
 * Production & Security Guarantees:
 * 1. ZERO artificial row or page caps (paginates every table to 100.0% completion and verifies against SQL COUNT(*)).
 * 2. ONLY pure single-statement SELECT queries (zero ';', zero SQL comments, zero EXEC, zero UNION, zero system tables).
 * 3. Polite rate-limit pacing + automatic HTTP 429 exponential backoff + adaptive batch shrinking on slow tables.
 * 4. Deterministic ID upserts (`*_sayan_*`) — NEVER wipes or corrupts manual Delkam entries.
 * 5. Produces TWO strictly separate compressed archives:
 *      (A) `SayanPureDB_100pct_*.dlk.zip` — 100% pure raw Sayan SQL Server tables backup (sent separately to Telegram/Bale bots)
 *      (B) `DelkamLepanERP_*.dlk.zip`     — Converted Delkam Industrial Accounting backup for شرکت لپان بافت
 * 6. Instant ON/OFF toggleable daily automatic incremental sync scheduler.
 */

const MAX_BOT_PART_BYTES = 40 * 1024 * 1024; // 40 MB safe cap under Telegram/Bale 50 MB limit
const DEFAULT_PAGE_SIZE = 3000;
const REQUEST_PACE_MS = 50; // Primary global rate-limit pacing (650ms) is enforced centrally in executeSayanQuery
const MAX_RETAINED_MIRROR_BACKUPS = 20;

// Complete catalog of verified Sayan ERP SQL tables across all modules
const SAYAN_FULL_TABLE_CATALOG = [
    // Master / System / Fiscal Years
    { name: 'COM_TBL_001', fyCol: null, group: 'master', optional: true },
    { name: 'TBL_001', fyCol: null, group: 'master', optional: true },
    { name: 'GNR_TBL_001', fyCol: null, group: 'master', optional: true },
    { name: 'GNR_TBL_002', fyCol: null, group: 'master', optional: true },
    { name: 'GNR_TBL_003', fyCol: null, group: 'master', optional: true },
    { name: 'GNR_TBL_005', fyCol: null, group: 'master', optional: true },
    { name: 'GNR_TBL_028', fyCol: null, group: 'master', optional: true },
    // Industrial & Warehouses & Items
    { name: 'STR_TBL_001', fyCol: null, group: 'warehouse', optional: true },
    { name: 'STR_TBL_004', fyCol: null, group: 'warehouse', optional: true },
    { name: 'STR_TBL_006', fyCol: null, group: 'warehouse', optional: true },
    { name: 'STR_TBL_008', fyCol: null, group: 'warehouse', optional: true },
    { name: 'IND_TBL_002', fyCol: null, group: 'industrial', optional: true },
    { name: 'IND_TBL_021', fyCol: null, group: 'industrial', optional: true },
    { name: 'IND_TBL_022', fyCol: null, group: 'industrial', optional: true },
    // Warehouse Docs, Carton Labels, Line Params, Invoices & Links
    { name: 'STR_TBL_010', fyCol: 'Field_004', group: 'warehouse', optional: true },
    { name: 'STR_TBL_011', fyCol: 'Field_003', group: 'warehouse', optional: true },
    { name: 'STR_TBL_009', fyCol: 'Field_003', group: 'warehouse', optional: true },
    { name: 'STR_TBL_013', fyCol: 'Field_003', group: 'warehouse', optional: true },
    { name: 'STR_TBL_021', fyCol: 'Field_003', group: 'warehouse', optional: true },
    { name: 'STR_TBL_029', fyCol: 'Field_004', group: 'warehouse', optional: true },
    // Accounting Chart, Vouchers, Lines, Tafsili Links & Module Links
    { name: 'ACT_TBL_004', fyCol: null, group: 'accounting', optional: true },
    { name: 'ACT_TBL_005', fyCol: null, group: 'accounting', optional: true },
    { name: 'ACT_TBL_006', fyCol: null, group: 'accounting', optional: true },
    { name: 'ACT_TBL_007', fyCol: null, group: 'accounting', optional: true },
    { name: 'ACT_TBL_008', fyCol: 'Field_004', group: 'accounting', optional: false },
    { name: 'ACT_TBL_009', fyCol: 'Field_003', group: 'accounting', optional: false },
    { name: 'ACT_TBL_010', fyCol: 'Field_003', group: 'accounting', optional: true },
    { name: 'ACT_TBL_012', fyCol: 'Field_003', group: 'accounting', optional: true },
    // Treasury / Bursary / Cheques
    { name: 'BUR_TBL_006', fyCol: 'Field_003', group: 'treasury', optional: true },
    { name: 'BUR_TBL_008', fyCol: 'Field_004', group: 'treasury', optional: true },
    { name: 'BUR_TBL_009', fyCol: 'Field_003', group: 'treasury', optional: true },
    { name: 'BUR_TBL_012', fyCol: null, group: 'treasury', optional: true },
    { name: 'BUR_TBL_016', fyCol: 'Field_003', group: 'treasury', optional: true }
];

export const DEFAULT_MIRROR_CONFIG = {
    enabled: false, // Toggleable ON/OFF at any time by user (auto conversion sync)
    targetCompanyId: '',
    targetCompanyName: 'شرکت لپان بافت',
    fiscalYearCode: 'ALL', // Default: ALL = 100% of ALL fiscal years with ZERO truncation
    dailySyncTime: '23:15', // Asia/Tehran HH:MM
    syncIntervalHours: 0, // 0 = daily only, or e.g. 4/6/12 hours
    syncLabels: true,
    syncAccountingDocs: true,
    syncWarehouseAndTrade: true,
    syncTreasuryCheques: true,
    sendCompressedBackupToBots: true, // Always sends separate 100% pure Sayan compressed backup to bots
    sendDelkamConvertedBackupToBots: false, // Optional second separate file for Delkam converted ERP
    includeRawTablesInBackup: true,
    // Dedicated automatic scheduled bot-send settings for 100% Pure Sayan compressed backup
    autoSendBackupToBots: false, // Independent ON/OFF toggle for automatic scheduled backup sending to bots
    autoSendBackupTime: '23:30', // Asia/Tehran HH:MM
    autoSendIntervalHours: 0, // 0 = daily at autoSendBackupTime, or 4/6/12 hours
    autoSendOnlyIfChanged: false, // If true, skip bot send when zero changes detected across all Sayan tables
    watermarks: {
        lastActHeaderId: 0,
        lastActLineId: 0,
        lastStrHeaderId: 0,
        lastStrLineId: 0,
        lastStrParamId: 0,
        lastChequeId: 0,
        lastFullSyncAt: null,
        lastIncrementalSyncAt: null,
        lastBackupAt: null
    },
    lastRunSummary: null
};

export const SAYAN_CONVERSION_SECTIONS = [
    'master',
    'parties',
    'labels_warehouse',
    'accounting',
    'treasury',
    'merge_backup'
];

const createInitialSectionStatuses = () => ({
    master: { status: 'pending', updatedAt: null, details: '', error: null },
    parties: { status: 'pending', updatedAt: null, details: '', error: null },
    labels_warehouse: { status: 'pending', updatedAt: null, details: '', error: null },
    accounting: { status: 'pending', updatedAt: null, details: '', error: null },
    treasury: { status: 'pending', updatedAt: null, details: '', error: null },
    merge_backup: { status: 'pending', updatedAt: null, details: '', error: null }
});

const cloneSectionStatuses = (src) => {
    const out = {};
    for (const k of SAYAN_CONVERSION_SECTIONS) {
        const s = src?.[k] || {};
        out[k] = {
            status: s.status || 'pending',
            updatedAt: s.updatedAt || null,
            details: s.details || '',
            error: s.error || null
        };
    }
    return out;
};

const runtimeState = {
    running: false,
    aborted: false,
    mode: null, // 'full' | 'incremental' | 'labels_only' | 'backup_only' | 'pure_sayan_backup'
    currentSection: null,
    sectionStatuses: createInitialSectionStatuses(),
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
        rawRowsTotal: 0,
        expectedSqlRowsTotal: 0,
        completenessPercent: 100
    },
    cacheStats: {
        unchangedTables: 0,
        deltaTables: 0,
        tailRefreshedTables: 0,
        fullExtractedTables: 0,
        reusedCachedRows: 0,
        fetchedNewOrChangedRows: 0,
        totalChangesDetected: 0
    },
    tableAudit: {},
    backupInfo: null, // Pure 100% Sayan DB compressed backup info
    delkamBackupInfo: null, // Separate converted Delkam Lepan backup info
    logs: [],
    error: null
};

const setSectionStatus = (sectionKey, status, details = '', error = null) => {
    if (!SAYAN_CONVERSION_SECTIONS.includes(sectionKey)) return;
    if (!runtimeState.sectionStatuses || typeof runtimeState.sectionStatuses !== 'object') {
        runtimeState.sectionStatuses = createInitialSectionStatuses();
    }
    runtimeState.sectionStatuses[sectionKey] = {
        status,
        updatedAt: new Date().toISOString(),
        details: details || '',
        error: error || null
    };
    if (status === 'running') {
        runtimeState.currentSection = sectionKey;
    } else if (runtimeState.currentSection === sectionKey) {
        runtimeState.currentSection = null;
    }
};

let activeDailyCronJob = null;
let activeIntervalTimer = null;
let activeAutoBackupCronJob = null;
let activeAutoBackupIntervalTimer = null;
let schedulerDeps = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const interruptibleSleep = async (ms) => {
    let remaining = Math.max(0, Number(ms) || 0);
    while (remaining > 0) {
        if (runtimeState.aborted) {
            throw new Error('عملیات توسط کاربر متوقف شد.');
        }
        const slice = Math.min(1000, remaining);
        await sleep(slice);
        remaining -= slice;
    }
};

const pushRuntimeLog = (msg, level = 'info') => {
    const entry = {
        ts: new Date().toISOString(),
        timeFa: new Date().toLocaleTimeString('fa-IR'),
        level,
        message: String(msg || '')
    };
    runtimeState.logs.push(entry);
    if (runtimeState.logs.length > 180) {
        runtimeState.logs = runtimeState.logs.slice(-180);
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
    const s = String(val || 'ALL').trim().toUpperCase();
    if (s === 'ALL' || s === '*') return 'ALL';
    if (/^[0-9]{1,4}$/.test(s)) return s;
    return 'ALL';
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
 * Strip empty/null/whitespace-only fields from raw SQL rows to maximize columnar RLE + Brotli compression
 * while remaining 100% lossless (all non-empty column names and values are preserved verbatim).
 * Idempotent: returns immediately if already compacted (`rows.__dlkCompacted === true`).
 */
const markCompactedArray = (arr) => {
    if (Array.isArray(arr) && arr.__dlkCompacted !== true) {
        Object.defineProperty(arr, '__dlkCompacted', { value: true, enumerable: false, configurable: true });
    }
    return arr;
};

const compactRawRows = (rows) => {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    if (rows.__dlkCompacted === true) return rows;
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
    return markCompactedArray(out);
};

/**
 * Resolve target company (prioritizing شرکت لپان بافت automatically)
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
        fiscalYearCode: sanitizeFiscalYearCode(current.fiscalYearCode || 'ALL'),
        dailySyncTime: sanitizeDailyTime(current.dailySyncTime || '23:15'),
        syncIntervalHours: Math.max(0, Math.min(24, Number(current.syncIntervalHours || 0) || 0)),
        autoSendBackupToBots: Boolean(current.autoSendBackupToBots),
        autoSendBackupTime: sanitizeDailyTime(current.autoSendBackupTime || '23:30'),
        autoSendIntervalHours: Math.max(0, Math.min(24, Number(current.autoSendIntervalHours || 0) || 0)),
        autoSendOnlyIfChanged: Boolean(current.autoSendOnlyIfChanged),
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
        sendDelkamConvertedBackupToBots: patch.sendDelkamConvertedBackupToBots !== undefined
            ? Boolean(patch.sendDelkamConvertedBackupToBots)
            : prev.sendDelkamConvertedBackupToBots,
        includeRawTablesInBackup: patch.includeRawTablesInBackup !== undefined
            ? Boolean(patch.includeRawTablesInBackup)
            : prev.includeRawTablesInBackup,
        autoSendBackupToBots: patch.autoSendBackupToBots !== undefined
            ? Boolean(patch.autoSendBackupToBots)
            : prev.autoSendBackupToBots,
        autoSendBackupTime: patch.autoSendBackupTime !== undefined
            ? sanitizeDailyTime(patch.autoSendBackupTime)
            : prev.autoSendBackupTime,
        autoSendIntervalHours: patch.autoSendIntervalHours !== undefined
            ? Math.max(0, Math.min(24, Math.floor(Number(patch.autoSendIntervalHours) || 0)))
            : prev.autoSendIntervalHours,
        autoSendOnlyIfChanged: patch.autoSendOnlyIfChanged !== undefined
            ? Boolean(patch.autoSendOnlyIfChanged)
            : prev.autoSendOnlyIfChanged,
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

const getTableCacheDir = (backupsRootDir, fiscalYearCode = 'ALL') => {
    const fy = sanitizeFiscalYearCode(fiscalYearCode);
    const dir = path.join(getMirrorBackupDir(backupsRootDir), 'table-cache', `FY_${fy}`);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
};

const loadTableCacheIndex = (backupsRootDir, fiscalYearCode = 'ALL') => {
    if (!backupsRootDir) return { tables: {}, updatedAt: null };
    try {
        const idxPath = path.join(getTableCacheDir(backupsRootDir, fiscalYearCode), 'cache-index.json');
        if (!fs.existsSync(idxPath)) return { tables: {}, updatedAt: null };
        const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
        return {
            tables: (parsed && typeof parsed.tables === 'object' && parsed.tables) ? parsed.tables : {},
            updatedAt: parsed?.updatedAt || null
        };
    } catch (_) {
        return { tables: {}, updatedAt: null };
    }
};

const saveTableCacheIndex = (backupsRootDir, fiscalYearCode, indexObj) => {
    if (!backupsRootDir) return;
    try {
        const dir = getTableCacheDir(backupsRootDir, fiscalYearCode);
        const idxPath = path.join(dir, 'cache-index.json');
        const tmpPath = `${idxPath}.tmp`;
        fs.writeFileSync(tmpPath, JSON.stringify({
            tables: indexObj.tables || {},
            updatedAt: new Date().toISOString()
        }, null, 2), 'utf8');
        fs.renameSync(tmpPath, idxPath);
    } catch (err) {
        console.warn('[SayanMirror Cache] Failed to save cache-index.json:', err.message);
    }
};

const getTablePartsDir = (backupsRootDir, fiscalYearCode, tableName) => {
    return path.join(getTableCacheDir(backupsRootDir, fiscalYearCode), `${tableName}.parts`);
};

const cleanupPartialTableCheckpoints = (backupsRootDir, fiscalYearCode, tableName) => {
    if (!backupsRootDir) return;
    try {
        const dir = getTableCacheDir(backupsRootDir, fiscalYearCode);
        const partialPath = path.join(dir, `${tableName}.partial.dlk`);
        if (fs.existsSync(partialPath)) {
            try { fs.unlinkSync(partialPath); } catch (_) {}
        }
        const partsDir = path.join(dir, `${tableName}.parts`);
        if (fs.existsSync(partsDir)) {
            try { fs.rmSync(partsDir, { recursive: true, force: true }); } catch (_) {}
        }
    } catch (_) {}
};

const loadCachedTableRows = (backupsRootDir, fiscalYearCode, tableName) => {
    if (!backupsRootDir) return null;
    try {
        const filePath = path.join(getTableCacheDir(backupsRootDir, fiscalYearCode), `${tableName}.dlk`);
        if (!fs.existsSync(filePath)) return null;
        const buf = fs.readFileSync(filePath);
        const decoded = decodeCompactBinary(buf);
        if (decoded && Array.isArray(decoded.rows)) {
            return markCompactedArray(decoded.rows);
        }
    } catch (err) {
        console.warn(`[SayanMirror Cache] Corrupted cache for ${tableName}, will rebuild:`, err.message);
    }
    return null;
};

const saveCachedTableRows = async (backupsRootDir, fiscalYearCode, tableName, rows, metaPatch = {}, indexObj = null) => {
    if (!backupsRootDir) return;
    try {
        const dir = getTableCacheDir(backupsRootDir, fiscalYearCode);
        const filePath = path.join(dir, `${tableName}.dlk`);
        const tmpPath = `${filePath}.tmp`;
        const compacted = compactRawRows(rows);
        const encoded = await encodeCompactBinaryAsync(
            { tableName, rows: compacted },
            { brotliQuality: compacted.length > 100000 ? 4 : 5 }
        );
        fs.writeFileSync(tmpPath, encoded.buffer);
        fs.renameSync(tmpPath, filePath);

        // Clean partial checkpoints now that full table cache is 100% committed
        cleanupPartialTableCheckpoints(backupsRootDir, fiscalYearCode, tableName);

        const idx = indexObj || loadTableCacheIndex(backupsRootDir, fiscalYearCode);
        idx.tables[tableName] = {
            tableName,
            rowCount: compacted.length,
            maxId: Number(metaPatch.maxId || 0),
            minId: metaPatch.minId !== undefined ? Number(metaPatch.minId) : 0,
            tableChecksum: metaPatch.tableChecksum !== undefined && metaPatch.tableChecksum !== null ? String(metaPatch.tableChecksum) : null,
            hasChecksum: Boolean(metaPatch.hasChecksum),
            tailAnchorId: metaPatch.tailAnchorId !== undefined ? Number(metaPatch.tailAnchorId) : null,
            tailAnchorCount: metaPatch.tailAnchorCount !== undefined ? Number(metaPatch.tailAnchorCount) : null,
            tailAnchorChecksum: metaPatch.tailAnchorChecksum !== undefined && metaPatch.tailAnchorChecksum !== null ? String(metaPatch.tailAnchorChecksum) : null,
            sizeBytes: encoded.buffer.length,
            updatedAt: new Date().toISOString()
        };
        saveTableCacheIndex(backupsRootDir, fiscalYearCode, idx);
    } catch (err) {
        console.warn(`[SayanMirror Cache] Failed to persist ${tableName}:`, err.message);
    }
};

const loadPartialTableCheckpoint = (backupsRootDir, fiscalYearCode, tableName) => {
    if (!backupsRootDir) return null;
    try {
        // Preferred format: append-only chunk directory (<tableName>.parts/)
        const partsDir = getTablePartsDir(backupsRootDir, fiscalYearCode, tableName);
        if (fs.existsSync(partsDir)) {
            const partFiles = fs.readdirSync(partsDir)
                .filter((f) => /^part_\d+\.dlk$/.test(f))
                .sort();
            if (partFiles.length > 0) {
                const combinedRows = [];
                let highestValidLastId = -1;
                for (const pf of partFiles) {
                    try {
                        const decoded = decodeCompactBinary(fs.readFileSync(path.join(partsDir, pf)));
                        if (decoded && Array.isArray(decoded.rows)) {
                            for (let i = 0; i < decoded.rows.length; i++) {
                                combinedRows.push(decoded.rows[i]);
                            }
                            if (Number.isFinite(Number(decoded.lastId)) && Number(decoded.lastId) > highestValidLastId) {
                                highestValidLastId = Number(decoded.lastId);
                            }
                        }
                    } catch (partErr) {
                        console.warn(`[SayanMirror Cache] Ignoring incomplete part ${pf} for ${tableName}:`, partErr.message);
                        break;
                    }
                }
                const metaPath = path.join(partsDir, 'meta.json');
                if (fs.existsSync(metaPath)) {
                    try {
                        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
                        if (Number.isFinite(Number(meta?.lastId)) && Number(meta.lastId) > highestValidLastId) {
                            highestValidLastId = Number(meta.lastId);
                        }
                    } catch (_) {}
                }
                if (combinedRows.length > 0 && highestValidLastId > 0) {
                    return {
                        rows: markCompactedArray(combinedRows),
                        lastId: highestValidLastId,
                        partCount: partFiles.length
                    };
                }
            }
        }

        // Legacy single-file fallback (<tableName>.partial.dlk)
        const partialPath = path.join(getTableCacheDir(backupsRootDir, fiscalYearCode), `${tableName}.partial.dlk`);
        if (!fs.existsSync(partialPath)) return null;
        const decoded = decodeCompactBinary(fs.readFileSync(partialPath));
        if (decoded && Array.isArray(decoded.rows) && Number.isFinite(Number(decoded.lastId))) {
            return { rows: markCompactedArray(decoded.rows), lastId: Number(decoded.lastId), partCount: 1 };
        }
    } catch (_) {}
    return null;
};

// Append ONLY newly fetched delta slice (e.g., ~40,000 rows) as a small segment file (<80ms, zero multi-million-row re-encoding!)
const appendPartialTableCheckpointSegment = async (backupsRootDir, fiscalYearCode, tableName, newRowsSlice, lastId) => {
    if (!backupsRootDir || !Array.isArray(newRowsSlice) || newRowsSlice.length === 0) return;
    try {
        const partsDir = getTablePartsDir(backupsRootDir, fiscalYearCode, tableName);
        if (!fs.existsSync(partsDir)) {
            fs.mkdirSync(partsDir, { recursive: true });
        }
        // If a legacy single-blob .partial.dlk existed from earlier version, remove it once we start .parts/
        const legacyPath = path.join(getTableCacheDir(backupsRootDir, fiscalYearCode), `${tableName}.partial.dlk`);
        if (fs.existsSync(legacyPath) && !fs.existsSync(path.join(partsDir, 'meta.json'))) {
            // Convert legacy checkpoint into part_00001.dlk once so nothing is lost
            const legacyPartPath = path.join(partsDir, 'part_00001.dlk');
            try { fs.renameSync(legacyPath, legacyPartPath); } catch (_) {}
        }

        const existingParts = fs.readdirSync(partsDir)
            .filter((f) => /^part_\d+\.dlk$/.test(f))
            .sort();
        const lastSeq = existingParts.length > 0
            ? parseInt(existingParts[existingParts.length - 1].replace(/\D/g, ''), 10) || existingParts.length
            : 0;
        const nextSeq = lastSeq + 1;
        const partFileName = `part_${String(nextSeq).padStart(5, '0')}.dlk`;
        const partFullPath = path.join(partsDir, partFileName);
        const tmpPartPath = `${partFullPath}.tmp`;

        const compactedSlice = compactRawRows(newRowsSlice);
        const encoded = await encodeCompactBinaryAsync(
            { tableName, lastId, rows: compactedSlice },
            { brotliQuality: 3 }
        );
        fs.writeFileSync(tmpPartPath, encoded.buffer);
        fs.renameSync(tmpPartPath, partFullPath);

        const metaPath = path.join(partsDir, 'meta.json');
        const tmpMetaPath = `${metaPath}.tmp`;
        fs.writeFileSync(
            tmpMetaPath,
            JSON.stringify({
                tableName,
                lastId: Number(lastId),
                partCount: nextSeq,
                lastChunkRows: compactedSlice.length,
                updatedAt: new Date().toISOString()
            }),
            'utf8'
        );
        fs.renameSync(tmpMetaPath, metaPath);
    } catch (err) {
        console.warn(`[SayanMirror Checkpoint] Warning saving part segment for ${tableName}:`, err.message);
    }
};

export const getMirrorCacheSummary = (backupsRootDir, fiscalYearCode = 'ALL') => {
    if (!backupsRootDir) {
        return { tablesCount: 0, totalRows: 0, totalSizeMb: 0, updatedAt: null, fiscalYearCode };
    }
    const idx = loadTableCacheIndex(backupsRootDir, fiscalYearCode);
    const entries = Object.values(idx.tables || {});
    let totalRows = 0;
    let totalBytes = 0;
    for (const e of entries) {
        totalRows += Number(e?.rowCount || 0);
        totalBytes += Number(e?.sizeBytes || 0);
    }
    return {
        fiscalYearCode: sanitizeFiscalYearCode(fiscalYearCode),
        tablesCount: entries.length,
        totalRows,
        totalSizeMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
        updatedAt: idx.updatedAt || null
    };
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
                const inferredKind = fileName.startsWith('SayanPureDB_')
                    ? 'pure_sayan'
                    : fileName.startsWith('DelkamLepanERP_')
                    ? 'delkam_erp'
                    : 'combined';
                return {
                    fileName,
                    backupKind: meta?.backupKind || inferredKind,
                    sizeBytes: stat.size,
                    sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
                    createdAtMs: stat.mtimeMs,
                    createdAtIso: new Date(stat.mtimeMs).toISOString(),
                    createdDateJalali: meta?.createdDateJalali || formatDateToJalali(new Date(stat.mtimeMs)),
                    companyId: meta?.companyId || '',
                    companyName: meta?.companyName || '',
                    mode: meta?.mode || 'full',
                    fiscalYearCode: meta?.fiscalYearCode || 'ALL',
                    rawEstimatedBytes: meta?.rawEstimatedBytes || 0,
                    rawJsonBytes: meta?.rawJsonBytes || 0,
                    compressionRatioPercent: meta?.compressionRatioPercent || 0,
                    completenessPercent: meta?.completenessPercent ?? 100,
                    tablesCount: meta?.tablesCount || 0,
                    totalRows: meta?.totalRows || 0,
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
    const cacheSummary = backupsRootDir ? getMirrorCacheSummary(backupsRootDir, config.fiscalYearCode) : null;
    return {
        config,
        cacheSummary,
        runtime: {
            ...runtimeState,
            sectionStatuses: cloneSectionStatuses(runtimeState.sectionStatuses),
            counts: { ...runtimeState.counts },
            cacheStats: { ...runtimeState.cacheStats },
            tableAudit: { ...runtimeState.tableAudit },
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
 * Execute a pure single-statement SELECT query with:
 *  - HTTP 429 rate-limit exponential backoff
 *  - Automatic 13.5s wait when Sayan SQL circuit breaker activates (instead of failing immediately!)
 *  - Automatic retry on transient socket hangups / ECONNRESET / 502 / 503 / 504 / timeouts
 */
const isSqlCircuitOpenMessage = (msg = '') => /محافظ اتصال SQL Server|circuit/i.test(String(msg || ''));
const isSqlTimeoutMessage = (msg = '') => /مهلت|timeout|timed out|aborted/i.test(String(msg || ''));
const isSqlPermanentError = (err, msg = '') => {
    const s = Number(err?.status || 0);
    if (s >= 400 && s < 500 && s !== 429 && s !== 408) return true;
    return /Invalid object name|Invalid column name|Security violation|Conversion failed|Arithmetic overflow|operand type clash|Implicit conversion|TRY_CAST|نامعتبر|نتوانست/i.test(msg);
};

const executeSelectPolite = async (sql, timeoutMs = 45000, maxRetries = 6, options = {}) => {
    const cleaned = String(sql || '').trim();
    if (!/^SELECT\b/i.test(cleaned) || cleaned.includes(';') || cleaned.includes('--') || cleaned.includes('/*')) {
        throw new Error('امنیت کوئری: تنها کوئری تک‌دستوره SELECT مجاز است.');
    }

    const allowTimeoutRetry = options.allowTimeoutRetry !== false;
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
            const isPermanent = isSqlPermanentError(err, msg);
            if (isPermanent) {
                throw err;
            }

            const isRateLimit = err?.status === 429 || /429|too many requests|rate\s*limit|زیادی|محدودیت نرخ/i.test(msg);
            const isCircuit = isSqlCircuitOpenMessage(msg);
            const isTimeout = isSqlTimeoutMessage(msg);
            const isTransientNet =
                err?.status >= 500 ||
                err?.status === 408 ||
                /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|TCP Provider|عدم امکان اتصال|establishing a connection/i.test(msg);

            if (attempt < maxRetries && (isRateLimit || isCircuit || isTransientNet || (isTimeout && allowTimeoutRetry))) {
                const waitMs = isCircuit
                    ? 13500 // Wait out Sayan's 12s circuit-breaker cooldown cleanly before retrying
                    : isRateLimit
                    ? Math.min(25000, 2000 * Math.pow(2, attempt))
                    : Math.min(22000, 3500 * (attempt + 1));

                const reasonLabel = isCircuit
                    ? 'محافظ موقت SQL سایان'
                    : isRateLimit
                    ? 'محدودیت نرخ (429)'
                    : isTimeout
                    ? 'کندی پاسخ سرور SQL'
                    : 'نوسان موقت شبکه سایان';

                const prevPhase = runtimeState.phase;
                runtimeState.phase = `${reasonLabel} — انتظار ${Math.round(waitMs / 1000)} ثانیه و ادامه خودکار...`;
                pushRuntimeLog(`${reasonLabel} در اجرای کوئری — صبر خودکار ${Math.round(waitMs / 1000)} ثانیه و تلاش مجدد (${attempt + 1}/${maxRetries})...`, 'warn');
                await interruptibleSleep(waitMs);
                runtimeState.phase = prevPhase;
                attempt++;
                continue;
            }
            throw err;
        }
    }
    return [];
};

/**
 * 100% UNCAPPED table extractor:
 *  - ZERO maxPages limit (paginates until EVERY single row is fetched!)
 *  - Uses fast SARGable Clustered Index Seek (`Field_001 > lastId`) first with automatic fallback to `TRY_CAST` / `CAST`
 *  - Compacts every incoming batch immediately (cuts V8 heap usage by ~65% on 2.21M-row tables)
 *  - Saves append-only incremental checkpoints every 40,000 rows without re-encoding previous slices
 *  - Handles timeouts + circuit breaker cooldown cleanly with adaptive batch shrinking
 */
const fetchTableUncapped = async ({
    tableName,
    idColumn = 'Field_001',
    whereClause = '',
    startAfterId = -1,
    initialRows = null,
    initialPageSize = DEFAULT_PAGE_SIZE,
    optional = false,
    expectedCountOverride = null,
    onBatch = null,
    onCheckpoint = null,
    checkpointEveryRows = 40000
}) => {
    if (!/^[A-Za-z0-9_]+$/.test(tableName) || !/^[A-Za-z0-9_]+$/.test(idColumn)) {
        throw new Error(`شناسه جدول یا ستون نامعتبر است: ${tableName}.${idColumn}`);
    }

    // Step 1: Query exact expected row count for 100% completeness verification (reuse if already queried)
    let expectedCount = expectedCountOverride !== null && expectedCountOverride !== undefined
        ? Number(expectedCountOverride)
        : null;
    if (expectedCount === null) {
        try {
            const countWhere = whereClause ? `WHERE (${whereClause})` : '';
            const cntRows = await executeSelectPolite(`SELECT COUNT(*) as TotalRows FROM ${tableName} WITH (NOLOCK) ${countWhere}`, 30000, 4);
            if (cntRows && cntRows[0] && cntRows[0].TotalRows !== undefined) {
                expectedCount = Number(cntRows[0].TotalRows);
            }
        } catch (cntErr) {
            if (optional) {
                const msg = String(cntErr?.message || '');
                if (msg.includes('Invalid object name') || msg.includes('400') || msg.includes('Security')) {
                    return { rows: [], maxId: Math.max(0, startAfterId), expectedCount: 0, skipped: true };
                }
            }
        }
    }

    if (expectedCount === 0) {
        return { rows: [], maxId: Math.max(0, startAfterId), expectedCount: 0, skipped: false };
    }

    const allRows = Array.isArray(initialRows) ? [...initialRows] : [];
    let lastCheckpointedCount = allRows.length;
    let lastId = Number.isFinite(Number(startAfterId)) ? Math.floor(Number(startAfterId)) : -1;
    let pageSize = Math.max(500, Math.min(5000, Number(initialPageSize) || DEFAULT_PAGE_SIZE));
    // 0 = direct SARGable `idColumn > lastId` (Clustered Index Seek!), 1 = TRY_CAST, 2 = ISNUMERIC + CAST
    let sqlDialectMode = 0;
    let consecutiveTimeouts = 0;

    const flushCheckpointSlice = async (curLastId) => {
        if (typeof onCheckpoint !== 'function') return;
        const unsavedCount = allRows.length - lastCheckpointedCount;
        if (unsavedCount > 0 && curLastId > 0) {
            const slice = allRows.slice(lastCheckpointedCount);
            await onCheckpoint(slice, curLastId);
            lastCheckpointedCount = allRows.length;
        }
    };

    // Unlimited keyset loop — continues until 100% of rows are fetched (breaks only when batch < pageSize or aborted)
    while (true) {
        if (runtimeState.aborted) {
            await flushCheckpointSlice(lastId);
            throw new Error('عملیات توسط کاربر متوقف شد.');
        }

        const extraWhere = whereClause ? `AND (${whereClause})` : '';
        const sql = sqlDialectMode === 0
            ? `SELECT TOP ${pageSize} * FROM ${tableName} WITH (NOLOCK) WHERE ${idColumn} > ${lastId} ${extraWhere} ORDER BY ${idColumn} ASC`
            : sqlDialectMode === 2
            ? `SELECT TOP ${pageSize} * FROM ${tableName} WITH (NOLOCK) WHERE ISNUMERIC(${idColumn}) = 1 AND CAST(${idColumn} AS BIGINT) > ${lastId} ${extraWhere} ORDER BY CAST(${idColumn} AS BIGINT) ASC`
            : `SELECT TOP ${pageSize} * FROM ${tableName} WITH (NOLOCK) WHERE TRY_CAST(${idColumn} AS BIGINT) > ${lastId} ${extraWhere} ORDER BY TRY_CAST(${idColumn} AS BIGINT) ASC`;

        let rows;
        try {
            // Allow timeout fast-path when pageSize can still be halved so we adjust batch size immediately
            rows = await executeSelectPolite(sql, 45000, 6, { allowTimeoutRetry: pageSize <= 500 });
            consecutiveTimeouts = 0;
        } catch (err) {
            const msg = String(err?.message || '');
            if (sqlDialectMode === 0 && /Conversion failed|operand type clash|Implicit conversion|bigint|varchar|nvarchar/i.test(msg)) {
                sqlDialectMode = 1;
                continue;
            }
            if (sqlDialectMode === 1 && msg.includes('TRY_CAST')) {
                sqlDialectMode = 2;
                continue;
            }

            // On timeout: executeSayanQuery trips a 12s circuit breaker! Shrink pageSize AND wait 13.5s cleanly before next attempt!
            if (isSqlTimeoutMessage(msg) && pageSize > 500 && consecutiveTimeouts < 5) {
                consecutiveTimeouts++;
                pageSize = Math.max(500, Math.floor(pageSize / 2));
                pushRuntimeLog(`کاهش هوشمند اندازه بسته جدول ${tableName} به ${pageSize} ردیف + صبر ۱۴ ثانیه برای پایداری SQL Server...`, 'warn');
                await flushCheckpointSlice(lastId);
                await interruptibleSleep(13500);
                continue;
            }

            if (optional && isSqlPermanentError(err, msg)) {
                pushRuntimeLog(`جدول اختیاری ${tableName} با کلید ${idColumn} قابل خواندن نبود (${msg})`, 'warn');
                break;
            }

            await flushCheckpointSlice(lastId);
            throw err;
        }

        if (!rows || rows.length === 0) break;

        // Compact immediately per batch to slash memory usage by ~65% on multi-million-row tables
        const compactedBatch = compactRawRows(rows);
        let batchMaxId = lastId;
        for (let i = 0; i < compactedBatch.length; i++) {
            const r = compactedBatch[i];
            allRows.push(r);
            const rawCid = r?.[idColumn];
            const cid = rawCid !== null && rawCid !== undefined && rawCid !== '' ? Number(rawCid) : NaN;
            if (Number.isFinite(cid) && cid > batchMaxId) {
                batchMaxId = cid;
            }
        }

        if (typeof onBatch === 'function') {
            onBatch(allRows.length, expectedCount, batchMaxId);
        }

        if (checkpointEveryRows > 0 && (allRows.length - lastCheckpointedCount) >= checkpointEveryRows && batchMaxId > 0) {
            await flushCheckpointSlice(batchMaxId);
        }

        if (batchMaxId <= lastId || rows.length < pageSize) {
            lastId = batchMaxId;
            break;
        }
        lastId = batchMaxId;
    }

    // Fallback for tables with non-numeric Field_001 or rows skipped when startAfterId < 0
    if (startAfterId < 0 && expectedCount !== null && expectedCount > 0 && allRows.length === 0) {
        try {
            const directWhere = whereClause ? `WHERE (${whereClause})` : '';
            if (expectedCount <= 5000) {
                const directRows = await executeSelectPolite(`SELECT * FROM ${tableName} WITH (NOLOCK) ${directWhere}`, 45000);
                if (directRows.length > 0) {
                    const compactedDirect = compactRawRows(directRows);
                    for (let i = 0; i < compactedDirect.length; i++) allRows.push(compactedDirect[i]);
                }
            } else {
                // Uncapped OFFSET/FETCH fallback for large tables lacking numeric Field_001
                let offset = 0;
                const chunkSz = 2000;
                while (offset < expectedCount) {
                    if (runtimeState.aborted) throw new Error('عملیات توسط کاربر متوقف شد.');
                    const offSql = `SELECT * FROM ${tableName} WITH (NOLOCK) ${directWhere} ORDER BY (SELECT NULL) OFFSET ${offset} ROWS FETCH NEXT ${chunkSz} ROWS ONLY`;
                    const batch = await executeSelectPolite(offSql, 45000);
                    if (!batch || batch.length === 0) break;
                    const compactedOff = compactRawRows(batch);
                    for (let i = 0; i < compactedOff.length; i++) allRows.push(compactedOff[i]);
                    offset += batch.length;
                    if (typeof onBatch === 'function') onBatch(allRows.length, expectedCount, offset);
                    if (batch.length < chunkSz) break;
                }
            }
        } catch (fbErr) {
            if (!optional) throw fbErr;
            pushRuntimeLog(`پشتیبان خوانش جدول ${tableName}: ${fbErr.message}`, 'warn');
        }
    }

    markCompactedArray(allRows);

    return {
        rows: allRows,
        maxId: Math.max(0, lastId),
        expectedCount: expectedCount !== null ? expectedCount : allRows.length,
        skipped: false
    };
};


/**
 * Ultra-fast 1-query live fingerprint for any Sayan table:
 * Returns { totalRows, maxId, minId, tableChecksum, hasChecksum, skipped }
 * Prefers SARGable MAX(idColumn)/MIN(idColumn) index lookup with TRY_CAST/CAST fallback.
 */
const queryTableLiveStats = async ({
    tableName,
    idColumn = 'Field_001',
    whereClause = '',
    maxIdUpperBound = null,
    optional = false
}) => {
    const conds = [];
    if (whereClause) conds.push(`(${whereClause})`);
    if (maxIdUpperBound !== null && maxIdUpperBound !== undefined) {
        conds.push(`${idColumn} <= ${Math.floor(Number(maxIdUpperBound))}`);
    }
    const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

    const parseRow = (row, hasChecksum) => {
        const rawMax = Number(row?.MaxId || 0);
        const rawMin = Number(row?.MinId || 0);
        return {
            totalRows: Number(row?.TotalRows || 0),
            maxId: Number.isFinite(rawMax) ? rawMax : 0,
            minId: Number.isFinite(rawMin) ? rawMin : 0,
            tableChecksum: hasChecksum && row?.TableChecksum !== undefined && row?.TableChecksum !== null
                ? String(row.TableChecksum)
                : null,
            hasChecksum,
            skipped: false
        };
    };

    try {
        const rows = await executeSelectPolite(
            `SELECT COUNT(*) as TotalRows, MAX(${idColumn}) as MaxId, MIN(${idColumn}) as MinId, SUM(CAST(CHECKSUM(*) AS BIGINT)) as TableChecksum FROM ${tableName} WITH (NOLOCK) ${whereSql}`,
            40000,
            5
        );
        const parsed = parseRow(rows[0] || {}, true);
        if (parsed.totalRows === 0 || rows[0]?.MaxId === null || typeof rows[0]?.MaxId === 'number') {
            return parsed;
        }
    } catch (err0) {
        const msg0 = String(err0?.message || '');
        if (optional && (msg0.includes('Invalid object name') || msg0.includes('Security'))) {
            return { totalRows: 0, maxId: 0, minId: 0, tableChecksum: null, hasChecksum: false, skipped: true };
        }
    }

    const castConds = [];
    if (whereClause) castConds.push(`(${whereClause})`);
    if (maxIdUpperBound !== null && maxIdUpperBound !== undefined) {
        castConds.push(`TRY_CAST(${idColumn} AS BIGINT) <= ${Math.floor(Number(maxIdUpperBound))}`);
    }
    const castWhereSql = castConds.length > 0 ? `WHERE ${castConds.join(' AND ')}` : '';

    try {
        const rows = await executeSelectPolite(
            `SELECT COUNT(*) as TotalRows, MAX(TRY_CAST(${idColumn} AS BIGINT)) as MaxId, MIN(TRY_CAST(${idColumn} AS BIGINT)) as MinId, SUM(CAST(CHECKSUM(*) AS BIGINT)) as TableChecksum FROM ${tableName} WITH (NOLOCK) ${castWhereSql}`,
            40000,
            5
        );
        return parseRow(rows[0] || {}, true);
    } catch (err1) {
        const msg1 = String(err1?.message || '');
        if (optional && (msg1.includes('Invalid object name') || msg1.includes('Security'))) {
            return { totalRows: 0, maxId: 0, minId: 0, tableChecksum: null, hasChecksum: false, skipped: true };
        }
        // Fallback 2: table has TEXT/NTEXT/IMAGE/XML or TRY_CAST unsupported -> query without CHECKSUM(*)
        try {
            const legacyWhere = castConds
                .map((c) => c.replace(/TRY_CAST\(([^)]+)\s+AS\s+BIGINT\)/gi, 'CASE WHEN ISNUMERIC($1)=1 THEN CAST($1 AS BIGINT) ELSE NULL END'))
                .join(' AND ');
            const fbWhereSql = legacyWhere ? `WHERE ${legacyWhere}` : '';
            const rows2 = await executeSelectPolite(
                `SELECT COUNT(*) as TotalRows, MAX(CASE WHEN ISNUMERIC(${idColumn})=1 THEN CAST(${idColumn} AS BIGINT) ELSE 0 END) as MaxId, MIN(CASE WHEN ISNUMERIC(${idColumn})=1 THEN CAST(${idColumn} AS BIGINT) ELSE 0 END) as MinId FROM ${tableName} WITH (NOLOCK) ${fbWhereSql}`,
                40000,
                5
            );
            return parseRow(rows2[0] || {}, false);
        } catch (err2) {
            if (optional) {
                return { totalRows: 0, maxId: 0, minId: 0, tableChecksum: null, hasChecksum: false, skipped: true };
            }
            throw err2;
        }
    }
};

const mergeRowsByNumericId = (baseRows, incomingRows, idColumn = 'Field_001', replaceAboveId = null) => {
    const byId = new Map();
    const nonNumeric = [];
    for (const r of baseRows || []) {
        const rawCid = r?.[idColumn];
        const cid = rawCid !== null && rawCid !== undefined && rawCid !== '' ? Number(rawCid) : NaN;
        if (Number.isFinite(cid)) {
            if (replaceAboveId !== null && cid > replaceAboveId) continue; // drop replaced tail rows (handles deletes cleanly)
            byId.set(cid, r);
        } else {
            nonNumeric.push(r);
        }
    }
    for (const r of incomingRows || []) {
        const rawCid = r?.[idColumn];
        const cid = rawCid !== null && rawCid !== undefined && rawCid !== '' ? Number(rawCid) : NaN;
        if (Number.isFinite(cid)) {
            byId.set(cid, r);
        } else {
            nonNumeric.push(r);
        }
    }
    const sortedNumeric = Array.from(byId.entries())
        .sort((a, b) => a[0] - b[0])
        .map((e) => e[1]);
    return nonNumeric.length > 0 ? [...sortedNumeric, ...nonNumeric] : sortedNumeric;
};

/**
 * Smart Persistent Local Cache + Ultra-Fast Change-Detection Extractor:
 *  - Extracts a table 100% ONLY once and persists compressed .dlk + live SQL fingerprint to disk.
 *  - On EVERY subsequent run:
 *      1) Checks live COUNT(*) + MAX(ID) + MIN(ID) + SUM(CHECKSUM(*)) in 1 single query (<300ms even on 2.2M rows).
 *      2) If 100% UNCHANGED -> fetches ZERO rows from Sayan, instantly reuses local cache!
 *      3) If APPEND-ONLY new rows -> verifies previous rows (<= cached.maxId) via 1 query; if untouched, fetches ONLY new rows (> cached.maxId) and merges!
 *      4) If RECENT rows were edited/deleted -> checks historical prefix (<= tailAnchorId); if untouched, refreshes ONLY recent tail window!
 *      5) If historical rows changed -> refreshes ONLY that single modified table (never re-extracts the other 31 unchanged tables).
 */
const fetchTableSmartCached = async ({
    tableName,
    idColumn = 'Field_001',
    whereClause = '',
    optional = false,
    backupsRootDir = '',
    fiscalYearCode = 'ALL',
    cacheIndex = null,
    forceFullRefresh = false,
    onBatch = null
}) => {
    const canUseCache = Boolean(backupsRootDir) && !forceFullRefresh;
    const cachedMeta = canUseCache ? cacheIndex?.tables?.[tableName] : null;

    // Step 1: 1-query live fingerprint on Sayan
    const live = await queryTableLiveStats({ tableName, idColumn, whereClause, optional });
    if (live.skipped) {
        return {
            rows: [],
            changedRows: [],
            maxId: 0,
            expectedCount: 0,
            skipped: true,
            cacheAction: 'skipped',
            fetchedCount: 0
        };
    }

    if (live.totalRows === 0) {
        if (backupsRootDir) {
            await saveCachedTableRows(backupsRootDir, fiscalYearCode, tableName, [], {
                maxId: 0,
                minId: 0,
                tableChecksum: live.tableChecksum,
                hasChecksum: live.hasChecksum
            }, cacheIndex);
        }
        return {
            rows: [],
            changedRows: [],
            maxId: 0,
            expectedCount: 0,
            skipped: false,
            cacheAction: cachedMeta && cachedMeta.rowCount === 0 ? 'unchanged' : 'full_extract',
            fetchedCount: 0
        };
    }

    const computeAndAttachTailAnchor = async (metaObj) => {
        if (live.totalRows > 20000 && live.maxId > 15000 && live.hasChecksum) {
            const anchorId = Math.max(1, live.maxId - 15000);
            const anchorStats = await queryTableLiveStats({
                tableName,
                idColumn,
                whereClause,
                maxIdUpperBound: anchorId,
                optional: true
            });
            if (!anchorStats.skipped && anchorStats.hasChecksum) {
                metaObj.tailAnchorId = anchorId;
                metaObj.tailAnchorCount = anchorStats.totalRows;
                metaObj.tailAnchorChecksum = anchorStats.tableChecksum;
            }
        }
        return metaObj;
    };

    // Step 2: Check against local disk cache
    if (cachedMeta) {
        const cachedRows = loadCachedTableRows(backupsRootDir, fiscalYearCode, tableName);
        if (Array.isArray(cachedRows) && cachedRows.length === cachedMeta.rowCount) {
            const checksumMatches = !live.hasChecksum || !cachedMeta.hasChecksum || String(live.tableChecksum) === String(cachedMeta.tableChecksum);

            // CASE A: 100% UNCHANGED -> ZERO rows fetched from Sayan!
            if (
                live.totalRows === cachedMeta.rowCount &&
                live.maxId === cachedMeta.maxId &&
                live.minId === cachedMeta.minId &&
                checksumMatches
            ) {
                return {
                    rows: cachedRows,
                    changedRows: [],
                    maxId: live.maxId,
                    expectedCount: live.totalRows,
                    skipped: false,
                    cacheAction: 'unchanged',
                    fetchedCount: 0
                };
            }

            // CASE B: APPEND-ONLY NEW ROWS -> verify old rows <= cachedMeta.maxId via 1 fast query
            if (
                live.totalRows > cachedMeta.rowCount &&
                live.maxId > cachedMeta.maxId &&
                live.minId === cachedMeta.minId &&
                cachedMeta.maxId > 0
            ) {
                const prevStats = await queryTableLiveStats({
                    tableName,
                    idColumn,
                    whereClause,
                    maxIdUpperBound: cachedMeta.maxId,
                    optional: true
                });
                const prevIntact = !prevStats.skipped &&
                    prevStats.totalRows === cachedMeta.rowCount &&
                    (!live.hasChecksum || !cachedMeta.hasChecksum || String(prevStats.tableChecksum) === String(cachedMeta.tableChecksum));

                if (prevIntact) {
                    const deltaExpected = Math.max(0, live.totalRows - cachedMeta.rowCount);
                    const deltaRes = await fetchTableUncapped({
                        tableName,
                        idColumn,
                        whereClause,
                        startAfterId: cachedMeta.maxId,
                        expectedCountOverride: deltaExpected,
                        optional,
                        onBatch
                    });
                    const merged = markCompactedArray(mergeRowsByNumericId(cachedRows, deltaRes.rows, idColumn));
                    const metaToSave = await computeAndAttachTailAnchor({
                        maxId: Math.max(live.maxId, deltaRes.maxId),
                        minId: live.minId,
                        tableChecksum: live.tableChecksum,
                        hasChecksum: live.hasChecksum
                    });
                    await saveCachedTableRows(backupsRootDir, fiscalYearCode, tableName, merged, metaToSave, cacheIndex);
                    return {
                        rows: merged,
                        changedRows: deltaRes.rows,
                        maxId: metaToSave.maxId,
                        expectedCount: live.totalRows,
                        skipped: false,
                        cacheAction: 'delta_append',
                        fetchedCount: deltaRes.rows.length
                    };
                }
            }

            // CASE C: SOME EXISTING ROWS EDITED OR DELETED -> test historical tailAnchorId first!
            if (
                cachedMeta.tailAnchorId &&
                cachedMeta.tailAnchorId > 0 &&
                cachedMeta.tailAnchorCount !== null &&
                cachedMeta.tailAnchorChecksum
            ) {
                const anchorLive = await queryTableLiveStats({
                    tableName,
                    idColumn,
                    whereClause,
                    maxIdUpperBound: cachedMeta.tailAnchorId,
                    optional: true
                });
                if (
                    !anchorLive.skipped &&
                    anchorLive.hasChecksum &&
                    anchorLive.totalRows === cachedMeta.tailAnchorCount &&
                    String(anchorLive.tableChecksum) === String(cachedMeta.tailAnchorChecksum)
                ) {
                    const tailExpected = Math.max(0, live.totalRows - anchorLive.totalRows);
                    const tailRes = await fetchTableUncapped({
                        tableName,
                        idColumn,
                        whereClause,
                        startAfterId: cachedMeta.tailAnchorId,
                        expectedCountOverride: tailExpected,
                        optional,
                        onBatch
                    });
                    const merged = markCompactedArray(mergeRowsByNumericId(cachedRows, tailRes.rows, idColumn, cachedMeta.tailAnchorId));
                    const metaToSave = await computeAndAttachTailAnchor({
                        maxId: Math.max(live.maxId, tailRes.maxId),
                        minId: live.minId,
                        tableChecksum: live.tableChecksum,
                        hasChecksum: live.hasChecksum
                    });
                    await saveCachedTableRows(backupsRootDir, fiscalYearCode, tableName, merged, metaToSave, cacheIndex);
                    return {
                        rows: merged,
                        changedRows: tailRes.rows,
                        maxId: metaToSave.maxId,
                        expectedCount: live.totalRows,
                        skipped: false,
                        cacheAction: 'tail_refresh',
                        fetchedCount: tailRes.rows.length
                    };
                }
            }
        }
    }

    // CASE D: FIRST EXTRACTION (or historical modification / forced rebuild) — resume from incremental .parts checkpoint if present!
    let startAfterId = -1;
    let initialRows = null;
    if (canUseCache) {
        const partial = loadPartialTableCheckpoint(backupsRootDir, fiscalYearCode, tableName);
        if (partial && partial.rows.length > 0 && partial.lastId > 0 && (partial.rows.length < live.totalRows || partial.lastId < live.maxId)) {
            startAfterId = partial.lastId;
            initialRows = partial.rows;
            pushRuntimeLog(`⚡ ادامه خودکار استخراج جدول ${tableName} از بخش ذخیره‌شده قبلی (${partial.rows.length.toLocaleString('fa-IR')} ردیف از ${live.totalRows.toLocaleString('fa-IR')})...`);
        }
    } else if (forceFullRefresh && backupsRootDir) {
        cleanupPartialTableCheckpoints(backupsRootDir, fiscalYearCode, tableName);
    }

    const fullRes = await fetchTableUncapped({
        tableName,
        idColumn,
        whereClause,
        startAfterId,
        initialRows,
        expectedCountOverride: live.totalRows,
        optional,
        onBatch,
        onCheckpoint: backupsRootDir
            ? (newRowsSlice, curLastId) => appendPartialTableCheckpointSegment(backupsRootDir, fiscalYearCode, tableName, newRowsSlice, curLastId)
            : null
    });

    if (backupsRootDir && !fullRes.skipped) {
        const metaToSave = await computeAndAttachTailAnchor({
            maxId: Math.max(live.maxId, fullRes.maxId),
            minId: live.minId,
            tableChecksum: live.tableChecksum,
            hasChecksum: live.hasChecksum
        });
        await saveCachedTableRows(backupsRootDir, fiscalYearCode, tableName, fullRes.rows, metaToSave, cacheIndex);
    }

    return {
        rows: fullRes.rows,
        changedRows: fullRes.rows,
        maxId: Math.max(live.maxId, fullRes.maxId),
        expectedCount: live.totalRows,
        skipped: false,
        cacheAction: cachedMeta ? 'full_refresh_changed' : 'full_extract',
        fetchedCount: fullRes.rows.length - (Array.isArray(initialRows) ? initialRows.length : 0)
    };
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
 * Helper to dispatch a buffer to bots, automatically chunking cleanly ONLY if > 40 MB
 */
const dispatchArchiveBufferToBotsSafe = async ({
    zipBuffer,
    zipFileName,
    captionBuilder,
    dispatchBufferToBotsFn
}) => {
    if (typeof dispatchBufferToBotsFn !== 'function') {
        return { attempted: false, success: false, message: 'تابع ارسال به بات تنظیم نشده است.' };
    }

    if (zipBuffer.length <= MAX_BOT_PART_BYTES) {
        try {
            const caption = captionBuilder({ partIndex: 1, totalParts: 1, chunkBytes: zipBuffer.length });
            const res = await dispatchBufferToBotsFn(zipBuffer, zipFileName, caption, true);
            return { attempted: true, ...res };
        } catch (err) {
            return { attempted: true, success: false, message: err.message };
        }
    }

    const totalParts = Math.ceil(zipBuffer.length / MAX_BOT_PART_BYTES);
    let sentParts = 0;
    const partErrors = [];
    for (let p = 0; p < totalParts; p++) {
        const chunk = zipBuffer.subarray(p * MAX_BOT_PART_BYTES, (p + 1) * MAX_BOT_PART_BYTES);
        const partName = `${zipFileName}.part${String(p + 1).padStart(2, '0')}of${String(totalParts).padStart(2, '0')}`;
        const caption = captionBuilder({ partIndex: p + 1, totalParts, chunkBytes: chunk.length });
        try {
            const res = await dispatchBufferToBotsFn(chunk, partName, caption, true);
            if (res?.success) sentParts++;
            else partErrors.push(res?.message || 'ناموفق');
        } catch (err) {
            partErrors.push(err.message);
        }
    }
    return {
        attempted: true,
        success: sentParts === totalParts,
        message: `ارسال چندبخشی: ${sentParts} از ${totalParts} بخش ارسال شد${partErrors.length ? ` (${partErrors[0]})` : ''}`
    };
};

/**
 * Low-RAM streaming file dispatcher: reads <= 40 MB slices directly from disk
 * instead of holding duplicate full-archive buffers in V8 memory.
 */
const dispatchArchiveFileToBotsSafe = async ({
    zipFilePath,
    zipFileName,
    fileSizeBytes,
    captionBuilder,
    dispatchBufferToBotsFn
}) => {
    if (typeof dispatchBufferToBotsFn !== 'function') {
        return { attempted: false, success: false, message: 'تابع ارسال به بات تنظیم نشده است.' };
    }
    if (!zipFilePath || !fs.existsSync(zipFilePath)) {
        return { attempted: true, success: false, message: 'فایل بکاپ روی دیسک یافت نشد.' };
    }

    const totalSize = Number(fileSizeBytes || fs.statSync(zipFilePath).size || 0);
    if (totalSize <= MAX_BOT_PART_BYTES) {
        try {
            const buf = fs.readFileSync(zipFilePath);
            const caption = captionBuilder({ partIndex: 1, totalParts: 1, chunkBytes: buf.length });
            const res = await dispatchBufferToBotsFn(buf, zipFileName, caption, true);
            return { attempted: true, ...res };
        } catch (err) {
            return { attempted: true, success: false, message: err.message };
        }
    }

    const totalParts = Math.ceil(totalSize / MAX_BOT_PART_BYTES);
    let sentParts = 0;
    const partErrors = [];
    const fd = fs.openSync(zipFilePath, 'r');
    try {
        for (let p = 0; p < totalParts; p++) {
            const offset = p * MAX_BOT_PART_BYTES;
            const len = Math.min(MAX_BOT_PART_BYTES, totalSize - offset);
            const chunk = Buffer.allocUnsafe(len);
            let bytesReadTotal = 0;
            while (bytesReadTotal < len) {
                const n = fs.readSync(fd, chunk, bytesReadTotal, len - bytesReadTotal, offset + bytesReadTotal);
                if (n <= 0) break;
                bytesReadTotal += n;
            }
            const payload = bytesReadTotal === len ? chunk : chunk.subarray(0, bytesReadTotal);
            const partName = `${zipFileName}.part${String(p + 1).padStart(2, '0')}of${String(totalParts).padStart(2, '0')}`;
            const caption = captionBuilder({ partIndex: p + 1, totalParts, chunkBytes: payload.length });
            try {
                const res = await dispatchBufferToBotsFn(payload, partName, caption, true);
                if (res?.success) sentParts++;
                else partErrors.push(res?.message || 'ناموفق');
            } catch (err) {
                partErrors.push(err.message);
            }
        }
    } finally {
        try { fs.closeSync(fd); } catch (_) {}
    }

    return {
        attempted: true,
        success: sentParts === totalParts,
        message: `ارسال چندبخشی: ${sentParts} از ${totalParts} بخش ارسال شد${partErrors.length ? ` (${partErrors[0]})` : ''}`
    };
};

const listDiskCachedTableFiles = (backupsRootDir, fiscalYearCode = 'ALL') => {
    if (!backupsRootDir) return { cacheDir: '', files: [], cacheIndex: { tables: {} } };
    const cacheDir = getTableCacheDir(backupsRootDir, fiscalYearCode);
    if (!fs.existsSync(cacheDir)) return { cacheDir, files: [], cacheIndex: { tables: {} } };
    const cacheIndex = loadTableCacheIndex(backupsRootDir, fiscalYearCode);
    const catalogOrder = new Map(SAYAN_FULL_TABLE_CATALOG.map((t, idx) => [t.name, idx]));
    const entries = fs.readdirSync(cacheDir)
        .filter((f) => f.endsWith('.dlk') && !f.endsWith('.partial.dlk') && !f.endsWith('.tmp'))
        .map((fileName) => {
            const tableName = fileName.slice(0, -4);
            return {
                tableName,
                fileName,
                filePath: path.join(cacheDir, fileName),
                order: catalogOrder.has(tableName) ? catalogOrder.get(tableName) : 9999
            };
        })
        .sort((a, b) => (a.order - b.order) || a.tableName.localeCompare(b.tableName));
    return { cacheDir, files: entries, cacheIndex };
};

/**
 * Low-RAM Archive A (Disk-Merge): Packages all cached `.dlk` table files on disk
 * directly into `SayanPureDB_100pct_*.dlk.zip` without decoding millions of rows into memory.
 */
export const mergePureSayanFinalBackupFromDisk = async ({
    backupsRootDir,
    companyId,
    companyName,
    mode = 'full',
    fiscalYearCode = 'ALL',
    tableAudit = null,
    counts = null,
    cacheStats = null,
    sendToBots = true,
    dispatchBufferToBotsFn = null
}) => {
    runtimeState.phase = 'ادغام و بسته‌بندی فایل‌های کش سایان روی دیسک در بکاپ نهایی (بدون اشغال رم)...';
    runtimeState.progressPercent = 90;
    pushRuntimeLog('شروع ادغام کم‌مصرف بکاپ نهایی ۱۰۰ درصدی سایان از فایل‌های کش دیسک...');

    const effectiveFy = sanitizeFiscalYearCode(fiscalYearCode);
    const { files, cacheIndex } = listDiskCachedTableFiles(backupsRootDir, effectiveFy);
    if (files.length === 0) {
        throw new Error('هیچ فایل کش جدولی (.dlk) روی دیسک برای ادغام بکاپ یافت نشد.');
    }

    const now = new Date();
    const tsIso = now.toISOString();
    const tsFile = tsIso.replace(/[:.]/g, '-').slice(0, 19);
    const createdDateJalali = formatDateToJalali(now);

    const shaHash = crypto.createHash('sha256');
    const zip = new AdmZip();
    const mergedAudit = { ...(tableAudit || {}) };
    let totalRows = 0;
    let tablesCount = 0;
    let totalDlkBytes = 0;

    for (let idx = 0; idx < files.length; idx++) {
        const entry = files[idx];
        const buf = fs.readFileSync(entry.filePath);
        shaHash.update(entry.tableName);
        shaHash.update(buf);
        totalDlkBytes += buf.length;
        zip.addFile(`tables/${entry.tableName}.dlk`, buf);
        tablesCount++;

        const idxMeta = cacheIndex?.tables?.[entry.tableName];
        const existingAudit = mergedAudit[entry.tableName];
        let rowCount = Number(idxMeta?.rowCount ?? existingAudit?.extracted ?? 0);
        if (rowCount === 0 && buf.length > 0 && !idxMeta) {
            try {
                const decodedSingle = decodeCompactBinary(buf);
                if (decodedSingle && Array.isArray(decodedSingle.rows)) {
                    rowCount = decodedSingle.rows.length;
                }
            } catch (_) {}
        }
        totalRows += rowCount;
        if (!existingAudit) {
            mergedAudit[entry.tableName] = {
                extracted: rowCount,
                expected: rowCount,
                cacheAction: 'disk_cached',
                fetchedCount: 0,
                pct: 100
            };
        }
    }

    const checksumSha256 = shaHash.digest('hex');
    const dir = getMirrorBackupDir(backupsRootDir);
    const baseName = `SayanPureDB_100pct_FY${effectiveFy}_${tsFile}`;
    const zipFileName = `${baseName}.dlk.zip`;
    const zipFilePath = path.join(dir, zipFileName);

    const estimatedRawJsonBytes = Math.round(totalDlkBytes * 6);
    const rawEstimatedMssqlBytes = Math.round(estimatedRawJsonBytes * 4.5);
    const completenessPercent = counts?.completenessPercent ?? 100;

    const manifest = {
        format: 'delkam-sayan-pure-db-100pct-v2',
        diskMerged: true,
        backupKind: 'pure_sayan',
        fileName: zipFileName,
        companyId,
        companyName,
        mode,
        fiscalYearCode: effectiveFy,
        createdAtIso: tsIso,
        createdDateJalali,
        checksumSha256,
        tablesCount,
        totalRows,
        completenessPercent,
        tableAudit: mergedAudit,
        rawJsonBytes: estimatedRawJsonBytes,
        rawEstimatedBytes: rawEstimatedMssqlBytes,
        dlkBytes: totalDlkBytes,
        counts: {
            ...(counts || {}),
            rawTablesExtracted: tablesCount,
            rawRowsTotal: totalRows,
            completenessPercent
        }
    };

    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.writeZip(zipFilePath);

    const finalBytes = fs.statSync(zipFilePath).size;
    const compressionRatioPercent = estimatedRawJsonBytes > 0
        ? Number(Math.max(0, Math.min(99.9, 100 - (finalBytes / estimatedRawJsonBytes) * 100)).toFixed(1))
        : 0;
    manifest.zipBytes = finalBytes;
    manifest.compressionRatioPercent = compressionRatioPercent;

    const sizeMb = (finalBytes / (1024 * 1024)).toFixed(2);
    const rawJsonMb = (estimatedRawJsonBytes / (1024 * 1024)).toFixed(2);
    pushRuntimeLog(
        `بکاپ نهایی از دیسک ادغام شد: ${zipFileName} | حجم نهایی: ${sizeMb} MB (${tablesCount} جدول، ${totalRows.toLocaleString('fa-IR')} ردیف)`
    );

    let botDispatchStatus = { attempted: false, success: false, message: 'ارسال به بات غیرفعال است.' };
    if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
        runtimeState.phase = 'در حال ارسال بکاپ ادغام‌شده ۱۰۰ درصدی سایان به بات‌های بله و تلگرام...';
        runtimeState.progressPercent = 95;

        botDispatchStatus = await dispatchArchiveFileToBotsSafe({
            zipFilePath,
            zipFileName,
            fileSizeBytes: finalBytes,
            dispatchBufferToBotsFn,
            captionBuilder: ({ partIndex, totalParts, chunkBytes }) => {
                const partNote = totalParts > 1 ? ` (بخش ${partIndex} از ${totalParts})` : '';
                const cacheLine = cacheStats && (cacheStats.unchangedTables > 0 || cacheStats.deltaTables > 0 || cacheStats.tailRefreshedTables > 0)
                    ? `⚡ کش هوشمند: ${(cacheStats.unchangedTables || 0).toLocaleString('fa-IR')} جدول از کش | ${(cacheStats.fetchedNewOrChangedRows || 0).toLocaleString('fa-IR')} ردیف جدید/ویرایش‌شده`
                    : null;
                return [
                    `🗄️ بکاپ ۱۰۰ درصدی و جداگانه دیتابیس خام سرور «سایان»${partNote}`,
                    `📅 تاریخ: ${createdDateJalali} | دوره: ${effectiveFy === 'ALL' ? 'همه سال‌های مالی (۱۰۰٪ بدون سقف)' : fiscalCodeToJalaliYear(effectiveFy)}`,
                    `📦 فایل: ${zipFileName}`,
                    `🗜️ حجم فشرده: ${(chunkBytes / (1024 * 1024)).toFixed(2)} MB (کاهش ~${compressionRatioPercent}%)`,
                    `📊 جداول سایان: ${tablesCount} جدول | کل رکوردها: ${totalRows.toLocaleString('fa-IR')} ردیف (${completenessPercent}% پوشش تاییدشده)`,
                    ...(cacheLine ? [cacheLine] : []),
                    `🏷️ کل لیبل‌ها: ${(counts?.labels || 0).toLocaleString('fa-IR')} | اسناد مالی: ${(counts?.vouchers || 0).toLocaleString('fa-IR')} | چک‌ها: ${(counts?.treasuryDocs || 0).toLocaleString('fa-IR')}`,
                    `🔐 SHA-256: ${checksumSha256.slice(0, 16)}...`
                ].join('\n');
            }
        });
        pushRuntimeLog(`نتیجه ارسال بکاپ نهایی سایان به بات‌ها: ${botDispatchStatus?.message || 'انجام شد'}`, botDispatchStatus?.success ? 'info' : 'warn');
    }

    manifest.botDispatchStatus = botDispatchStatus;
    fs.writeFileSync(`${zipFilePath}.meta.json`, JSON.stringify(manifest, null, 2), 'utf8');
    pruneMirrorBackups(backupsRootDir);

    return {
        backupKind: 'pure_sayan',
        diskMerged: true,
        fileName: zipFileName,
        filePath: zipFilePath,
        sizeBytes: finalBytes,
        sizeMb: Number(sizeMb),
        rawJsonBytes: estimatedRawJsonBytes,
        rawEstimatedBytes: rawEstimatedMssqlBytes,
        compressionRatioPercent,
        tablesCount,
        totalRows,
        completenessPercent,
        checksumSha256,
        botDispatchStatus
    };
};

const seedCompactLookupsIfNeeded = ({
    erpState,
    backupsRootDir,
    effectiveFy,
    warehouseNameByCode,
    itemNameByCode,
    partyNameByCode,
    tafsiliMap
}) => {
    for (const wh of erpState?.warehouses || []) {
        if (wh?.code && wh?.name && !warehouseNameByCode.has(wh.code)) {
            warehouseNameByCode.set(String(wh.code), String(wh.name));
        }
    }
    for (const itm of erpState?.items || []) {
        if (itm?.code && itm?.name && !itemNameByCode.has(itm.code)) {
            itemNameByCode.set(String(itm.code), String(itm.name));
        }
    }
    for (const p of erpState?.parties || []) {
        if (p?.code && p?.name && !partyNameByCode.has(p.code)) {
            partyNameByCode.set(String(p.code), String(p.name));
        }
        if (p?.tafziliCode && p?.name) {
            const tc = String(p.tafziliCode);
            if (!partyNameByCode.has(tc)) partyNameByCode.set(tc, String(p.name));
            if (!tafsiliMap.has(tc)) tafsiliMap.set(tc, { code: tc, tafCode: tc, grp: '', title: String(p.name) });
        }
    }
    for (const b of erpState?.bankAccounts || []) {
        const tc = safeTrim(b?.tafziliCode || b?.code);
        const title = safeTrim(b?.bankName || b?.title);
        if (tc && title && !tafsiliMap.has(tc)) {
            tafsiliMap.set(tc, { code: tc, tafCode: tc, grp: '12', title });
        }
    }

    if (backupsRootDir) {
        if (warehouseNameByCode.size === 0) {
            for (const r of loadCachedTableRows(backupsRootDir, effectiveFy, 'STR_TBL_001') || []) {
                const code = safeTrim(r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_004 || `انبار ${code}`);
                if (code) warehouseNameByCode.set(code, name);
            }
        }
        if (itemNameByCode.size === 0) {
            for (const r of loadCachedTableRows(backupsRootDir, effectiveFy, 'STR_TBL_004') || []) {
                const code = safeTrim(r.Field_004 || r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_003 && r.Field_004 ? r.Field_003 : (r.Field_005 || r.Field_003 || code));
                if (code) itemNameByCode.set(code, name || code);
            }
            for (const r of loadCachedTableRows(backupsRootDir, effectiveFy, 'IND_TBL_022') || []) {
                const code = safeTrim(r.Field_005 || r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_004 || code);
                if (code) itemNameByCode.set(code, name);
            }
        }
        if (tafsiliMap.size === 0) {
            for (const r of loadCachedTableRows(backupsRootDir, effectiveFy, 'ACT_TBL_007') || []) {
                const code = safeTrim(r.Field_003 || r.Field_005);
                const grp = safeTrim(r.Field_004);
                const tafCode = safeTrim(r.Field_005 || code);
                const title = safeTrim(r.Field_006 || code);
                if (!code && !tafCode) continue;
                tafsiliMap.set(code, { code, tafCode, grp, title });
                tafsiliMap.set(tafCode, { code, tafCode, grp, title });
                if (grp && code) tafsiliMap.set(`${grp}:${code}`, { code, tafCode, grp, title });
                if (grp && tafCode) tafsiliMap.set(`${grp}:${tafCode}`, { code, tafCode, grp, title });
                partyNameByCode.set(tafCode || code, title);
            }
        }
    }
};

/**
 * Archive A (SEPARATE): 100% Pure Raw Sayan SQL Server Database Ultra-Compressed Backup (`SayanPureDB_100pct_*.dlk.zip`)
 * Contains ONLY Sayan's own raw tables + schema + completeness audit + SHA-256 verification.
 * Sent SEPARATELY to Telegram & Bale bots!
 */
export const createPureSayanCompressedBackup = async ({
    backupsRootDir,
    companyId,
    companyName,
    mode,
    fiscalYearCode,
    rawSayanTables,
    tableAudit,
    counts,
    cacheStats = null,
    sendToBots = true,
    dispatchBufferToBotsFn = null
}) => {
    runtimeState.phase = 'در حال ساخت بکاپ ۱۰۰ درصدی و جداگانه خود دیتابیس سایان (فشرده‌سازی فوق‌العاده DLK3BR00)...';
    runtimeState.progressPercent = 88;
    pushRuntimeLog('شروع ساخت بکاپ مجزای ۱۰۰ درصدی خود دیتابیس سایان (SayanPureDB)...');

    const now = new Date();
    const tsIso = now.toISOString();
    const tsFile = tsIso.replace(/[:.]/g, '-').slice(0, 19);
    const createdDateJalali = formatDateToJalali(now);

    const compactTables = {};
    const tableSchemas = {};
    let totalRows = 0;
    let tablesCount = 0;

    for (const [tName, rows] of Object.entries(rawSayanTables || {})) {
        if (!Array.isArray(rows)) continue;
        tablesCount++;
        totalRows += rows.length;
        const colSet = new Set();
        for (let i = 0; i < Math.min(rows.length, 50); i++) {
            if (rows[i] && typeof rows[i] === 'object') {
                for (const k of Object.keys(rows[i])) colSet.add(k);
            }
        }
        tableSchemas[tName] = Array.from(colSet);
        compactTables[tName] = compactRawRows(rows);
    }

    const pureEnvelope = {
        format: 'delkam-sayan-pure-db-100pct-v2',
        backupKind: 'pure_sayan',
        exportedAt: tsIso,
        exportedAtMs: now.getTime(),
        createdDateJalali,
        fiscalYearCode,
        sourceSystem: 'SAYAN_MSSQL',
        tablesCount,
        totalRows,
        completenessPercent: counts?.completenessPercent ?? 100,
        tableAudit: tableAudit || {},
        tableSchemas,
        tables: compactTables
    };

    const { sha256: checksumSha256, rawJsonBytes } = computeCanonicalSortedSha256AndBytes(pureEnvelope);
    // MSSQL .mdf/.bak overhead (fixed NCHAR padding + clustered/non-clustered indexes + log pages)
    const rawEstimatedMssqlBytes = Math.round(rawJsonBytes * 4.5);
    pureEnvelope.checksumSha256 = checksumSha256;

    const dlkEncoded = await encodeCompactBinaryAsync(pureEnvelope, { brotliQuality: totalRows > 500000 ? 7 : 10 });
    await verifyCompactBinaryIntegrity(dlkEncoded.buffer);

    const dir = getMirrorBackupDir(backupsRootDir);
    const baseName = `SayanPureDB_100pct_FY${fiscalYearCode}_${tsFile}`;
    const zipFileName = `${baseName}.dlk.zip`;
    const zipFilePath = path.join(dir, zipFileName);

    const manifest = {
        format: 'delkam-sayan-pure-db-100pct-v2',
        backupKind: 'pure_sayan',
        fileName: zipFileName,
        companyId,
        companyName,
        mode,
        fiscalYearCode,
        createdAtIso: tsIso,
        createdDateJalali,
        checksumSha256,
        tablesCount,
        totalRows,
        completenessPercent: counts?.completenessPercent ?? 100,
        tableAudit: tableAudit || {},
        rawJsonBytes,
        rawEstimatedBytes: rawEstimatedMssqlBytes,
        dlkBytes: dlkEncoded.compressedBytes,
        dictSize: dlkEncoded.dictSize,
        counts: { ...counts }
    };

    const zip = new AdmZip();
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
        `بکاپ مجزای ۱۰۰ درصدی خود دیتابیس سایان آماده شد: ${zipFileName} | حجم خام: ${rawJsonMb} MB ← فشرده نهایی: ${sizeMb} MB (کاهش ${compressionRatioPercent}% | ${tablesCount} جدول، ${totalRows.toLocaleString('fa-IR')} ردیف)`
    );

    let botDispatchStatus = { attempted: false, success: false, message: 'ارسال به بات غیرفعال است.' };
    if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
        runtimeState.phase = 'در حال ارسال بکاپ مجزای ۱۰۰ درصدی خود سایان به بات‌های بله و تلگرام...';
        runtimeState.progressPercent = 94;

        botDispatchStatus = await dispatchArchiveBufferToBotsSafe({
            zipBuffer,
            zipFileName,
            dispatchBufferToBotsFn,
            captionBuilder: ({ partIndex, totalParts, chunkBytes }) => {
                const partNote = totalParts > 1 ? ` (بخش ${partIndex} از ${totalParts})` : '';
                const cacheLine = cacheStats && (cacheStats.unchangedTables > 0 || cacheStats.deltaTables > 0 || cacheStats.tailRefreshedTables > 0)
                    ? `⚡ کش هوشمند: ${cacheStats.unchangedTables.toLocaleString('fa-IR')} جدول بدون تغییر از کش | ${(cacheStats.fetchedNewOrChangedRows || 0).toLocaleString('fa-IR')} ردیف جدید/ویرایش‌شده ادغام شد`
                    : null;
                return [
                    `🗄️ بکاپ ۱۰۰ درصدی و جداگانه دیتابیس خام سرور «سایان»${partNote}`,
                    `📅 تاریخ: ${createdDateJalali} | دوره: ${fiscalYearCode === 'ALL' ? 'همه سال‌های مالی (۱۰۰٪ بدون سقف)' : fiscalCodeToJalaliYear(fiscalYearCode)}`,
                    `📦 فایل: ${zipFileName}`,
                    `🗜️ حجم فوق‌فشرده: ${(chunkBytes / (1024 * 1024)).toFixed(2)} MB (از ${rawJsonMb} MB داده خام — کاهش ${compressionRatioPercent}%)`,
                    `📊 جداول سایان: ${tablesCount} جدول | کل رکوردها: ${totalRows.toLocaleString('fa-IR')} ردیف (${counts?.completenessPercent ?? 100}% پوشش تاییدشده)`,
                    ...(cacheLine ? [cacheLine] : []),
                    `🏷️ کل لیبل‌ها: ${(counts?.labels || 0).toLocaleString('fa-IR')} | اسناد مالی: ${(counts?.vouchers || 0).toLocaleString('fa-IR')} | چک‌ها: ${(counts?.treasuryDocs || 0).toLocaleString('fa-IR')}`,
                    `🔐 SHA-256: ${checksumSha256.slice(0, 16)}...`
                ].join('\n');
            }
        });
        pushRuntimeLog(`نتیجه ارسال بکاپ ۱۰۰ درصدی سایان به بات‌ها: ${botDispatchStatus?.message || 'انجام شد'}`, botDispatchStatus?.success ? 'info' : 'warn');
    }

    manifest.botDispatchStatus = botDispatchStatus;
    fs.writeFileSync(`${zipFilePath}.meta.json`, JSON.stringify(manifest, null, 2), 'utf8');
    pruneMirrorBackups(backupsRootDir);

    return {
        backupKind: 'pure_sayan',
        fileName: zipFileName,
        filePath: zipFilePath,
        sizeBytes: finalBytes,
        sizeMb: Number(sizeMb),
        rawJsonBytes,
        rawEstimatedBytes: rawEstimatedMssqlBytes,
        compressionRatioPercent,
        tablesCount,
        totalRows,
        completenessPercent: counts?.completenessPercent ?? 100,
        checksumSha256,
        botDispatchStatus
    };
};

/**
 * Archive B (SEPARATE): Converted Delkam Industrial Accounting ERP Backup for شرکت لپان بافت (`DelkamLepanERP_*.dlk.zip`)
 */
export const createDelkamConvertedBackup = async ({
    backupsRootDir,
    companyId,
    companyName,
    mode,
    fiscalYearCode,
    erpState,
    counts,
    sendToBots = false,
    dispatchBufferToBotsFn = null
}) => {
    const now = new Date();
    const tsIso = now.toISOString();
    const tsFile = tsIso.replace(/[:.]/g, '-').slice(0, 19);
    const createdDateJalali = formatDateToJalali(now);

    const erpEnvelope = {
        format: 'delkam-erp-company-backup-v2',
        backupKind: 'delkam_erp',
        isolatedPerCompany: true,
        companyId,
        companyName,
        exportedAt: tsIso,
        exportedAtMs: now.getTime(),
        createdDateJalali,
        fiscalYearCode,
        recordCounts: {
            vouchers: (erpState?.vouchers || []).length,
            cartonLabels: (erpState?.cartonLabels || []).length,
            parties: (erpState?.parties || []).length,
            items: (erpState?.items || []).length,
            treasuryDocs: (erpState?.treasuryDocs || []).length,
            warehouseDocuments: (erpState?.warehouseDocuments || []).length,
            tradeDocs: (erpState?.tradeDocs || []).length
        },
        state: erpState
    };

    const { sha256: checksumSha256, rawJsonBytes } = computeCanonicalSortedSha256AndBytes(erpEnvelope);
    erpEnvelope.checksumSha256 = checksumSha256;

    const dlkEncoded = await encodeCompactBinaryAsync(erpEnvelope, { brotliQuality: 9 });
    const dir = getMirrorBackupDir(backupsRootDir);
    const safeSlug = String(companyId || 'lepan').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'lepan';
    const baseName = `DelkamLepanERP_${safeSlug}_FY${fiscalYearCode}_${tsFile}`;
    const zipFileName = `${baseName}.dlk.zip`;
    const zipFilePath = path.join(dir, zipFileName);

    const manifest = {
        format: 'delkam-erp-company-backup-v2',
        backupKind: 'delkam_erp',
        fileName: zipFileName,
        companyId,
        companyName,
        mode,
        fiscalYearCode,
        createdAtIso: tsIso,
        createdDateJalali,
        checksumSha256,
        rawJsonBytes,
        dlkBytes: dlkEncoded.compressedBytes,
        counts: erpEnvelope.recordCounts
    };

    const zip = new AdmZip();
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

    let botDispatchStatus = { attempted: false, success: false, message: 'فقط ذخیره در سرور (ارسال مجزا غیرفعال)' };
    if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
        botDispatchStatus = await dispatchArchiveBufferToBotsSafe({
            zipBuffer,
            zipFileName,
            dispatchBufferToBotsFn,
            captionBuilder: ({ partIndex, totalParts, chunkBytes }) => {
                const partNote = totalParts > 1 ? ` (بخش ${partIndex} از ${totalParts})` : '';
                return [
                    `🏢 بکاپ حسابداری صنعتی دلکام (کانورت‌شده از سایان)${partNote}`,
                    `شرکت: ${companyName} | 📅 ${createdDateJalali}`,
                    `📦 فایل: ${zipFileName} (${(chunkBytes / (1024 * 1024)).toFixed(2)} MB)`,
                    `📊 اسناد: ${erpEnvelope.recordCounts.vouchers.toLocaleString('fa-IR')} | کل لیبل‌ها: ${erpEnvelope.recordCounts.cartonLabels.toLocaleString('fa-IR')} | اشخاص: ${erpEnvelope.recordCounts.parties.toLocaleString('fa-IR')}`,
                    `🔐 SHA-256: ${checksumSha256.slice(0, 16)}...`
                ].join('\n');
            }
        });
    }

    manifest.botDispatchStatus = botDispatchStatus;
    fs.writeFileSync(`${zipFilePath}.meta.json`, JSON.stringify(manifest, null, 2), 'utf8');
    pruneMirrorBackups(backupsRootDir);

    return {
        backupKind: 'delkam_erp',
        fileName: zipFileName,
        filePath: zipFilePath,
        sizeBytes: finalBytes,
        sizeMb: Number((finalBytes / (1024 * 1024)).toFixed(2)),
        rawJsonBytes,
        compressionRatioPercent,
        checksumSha256,
        botDispatchStatus
    };
};

const pruneMirrorBackups = (backupsRootDir) => {
    try {
        const dir = getMirrorBackupDir(backupsRootDir);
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
};

/**
 * Helper: Build STR_TBL_009 parameter lookup map per STR_TBL_011 line ID (Field_005 = LineId, Field_006 = ParamId, Field_007 = ParamVal)
 */
const buildLineParamsMap = (str09Rows) => {
    const map = new Map();
    if (!Array.isArray(str09Rows)) return map;
    for (const r of str09Rows) {
        const lineId = safeTrim(r.Field_005);
        const pId = safeTrim(r.Field_006);
        const pVal = safeTrim(r.Field_007);
        if (!lineId || !pId || !pVal) continue;
        let obj = map.get(lineId);
        if (!obj) {
            obj = {};
            map.set(lineId, obj);
        }
        // Standard Sayan STR_TBL_009 parameter codes for yarn cartons (batch/barcode, bobbin, carton, grade, twist, grossWeight)
        obj[pId] = pVal;
    }
    return map;
};

/**
 * Reusable 100% Uncapped Label & Stock Extractor (also used by legacy /api/industrial-erp/sync-sayan-inventory-barcodes so ZERO 800-cap remains anywhere!)
 */
export const extractAndMergeAllSayanLabelsIntoState = ({
    erpState,
    str10Rows,
    str11Rows,
    str09Rows = [],
    itemNameByCode = new Map()
}) => {
    const strHeaderMap = new Map();
    for (const h of str10Rows || []) {
        const fy = safeTrim(h.Field_004);
        const arch = safeTrim(h.Field_005);
        const store = safeTrim(h.Field_018);
        if (fy && arch) {
            strHeaderMap.set(`${fy}|${arch}|${store}`, h);
            if (!strHeaderMap.has(`${fy}|${arch}`)) strHeaderMap.set(`${fy}|${arch}`, h);
        }
    }

    const lineParamsByLineId = buildLineParamsMap(str09Rows);
    const labelAgg = new Map();
    const itemStockAgg = new Map();
    const inOps = new Set(['1', '2', '11', '21', '13', '10', '40']);
    const outOps = new Set(['3', '12', '23', '24', '26', '29', '44']);

    for (const line of str11Rows || []) {
        const lineId = safeTrim(line.Field_001);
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

        // Update 100% real stock balance per itemCode
        if (itemCode) {
            let st = itemStockAgg.get(itemCode);
            if (!st) {
                st = { qty: 0, lastPrice: 0, whCode };
                itemStockAgg.set(itemCode, st);
            }
            if (inOps.has(opCode)) st.qty += qty;
            else if (outOps.has(opCode)) st.qty -= qty;
            if (unitPrice > 0) st.lastPrice = unitPrice;
            if (whCode) st.whCode = whCode;
        }

        // Check ALL barcode/label sources: Field_028, Field_011, and STR_TBL_009 batch/barcode params
        const lineP = lineParamsByLineId.get(lineId) || {};
        const paramBarcode = lineP['1'] || lineP['101'] || lineP['201'] || '';
        const bc = safeTrim(line.Field_028) || safeTrim(line.Field_011) || safeTrim(paramBarcode);
        if (!bc) continue;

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
                lineParams: lineP,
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
        if (Object.keys(lineP).length > 0) rec.lineParams = { ...rec.lineParams, ...lineP };
        if (docDate) rec.lastDate = docDate;
        if (docNo) rec.lastDocNo = docNo;
        if (opCode) rec.lastOpCode = opCode;
        if (whCode) rec.whCode = whCode;
    }

    // Apply computed 100% real stock balances & unit costs onto erpState.items
    const itemsByCode = new Map((erpState.items || []).map((i) => [i.code, i]));
    let updatedItemStocks = 0;
    for (const [code, st] of itemStockAgg.entries()) {
        const existing = itemsByCode.get(code);
        if (existing) {
            existing.stockQty = Number(Math.max(0, st.qty).toFixed(3));
            if (st.lastPrice > 0 && (!existing.unitCost || existing.unitCost === 0)) {
                existing.unitCost = Math.round(st.lastPrice);
                existing.salesPrice = existing.salesPrice || Math.round(st.lastPrice * 1.15);
            }
            updatedItemStocks++;
        } else {
            const name = itemNameByCode.get(code) || code;
            const newItem = {
                id: `itm_sayan_${code}`,
                code,
                name,
                category: 'FINISHED_YARN',
                unit: 'کیلوگرم',
                warehouseId: `wh_sayan_${st.whCode || '11'}`,
                stockQty: Number(Math.max(0, st.qty).toFixed(3)),
                unitCost: Math.round(st.lastPrice || 0),
                salesPrice: Math.round((st.lastPrice || 0) * 1.15),
                yarnCount: code,
                colorName: 'سایان',
                coneWeightGrams: 110,
                cartonWeightGrams: 1450,
                defaultConesPerCarton: 6,
                isActive: true
            };
            erpState.items.push(newItem);
            itemsByCode.set(code, newItem);
            updatedItemStocks++;
        }
    }

    const mappedLabels = [];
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
        const safeBcId = rec.barcode.replace(/[^A-Za-z0-9_\-.]/g, '_').slice(0, 80);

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

    const u = upsertById(erpState.cartonLabels, mappedLabels, (x) => (x.serialNumber || x.id).toLowerCase());
    erpState.cartonLabels = u.result;
    if (!erpState.cutoverConfig) erpState.cutoverConfig = {};
    erpState.cutoverConfig.lastSayanBarcodeSyncAt = Date.now();
    erpState.cutoverConfig.lastSayanBarcodeSyncCount = mappedLabels.length;

    return {
        totalLabelsFound: mappedLabels.length,
        added: u.added,
        updated: u.updated,
        updatedItemStocks
    };
};

/**
 * Direct 100% Uncapped Labels Sync helper (called by legacy /api/industrial-erp/sync-sayan-inventory-barcodes too!)
 */
export const syncAllSayanLabelsUncappedDirect = async ({ erpState, fiscalYearCode = 'ALL' }) => {
    const effectiveFy = sanitizeFiscalYearCode(fiscalYearCode);
    const fyFilterStr10 = effectiveFy === 'ALL' ? '' : `RTRIM(LTRIM(CAST(Field_004 AS NVARCHAR(16)))) = '${effectiveFy}'`;
    const fyFilterStr11 = effectiveFy === 'ALL' ? '' : `RTRIM(LTRIM(CAST(Field_003 AS NVARCHAR(16)))) = '${effectiveFy}'`;

    const [ind22Res, str04Res, str10Res, str11Res, str09Res] = await Promise.all([
        fetchTableUncapped({ tableName: 'IND_TBL_022', optional: true }),
        fetchTableUncapped({ tableName: 'STR_TBL_004', optional: true }),
        fetchTableUncapped({ tableName: 'STR_TBL_010', whereClause: fyFilterStr10, optional: true }),
        fetchTableUncapped({ tableName: 'STR_TBL_011', whereClause: fyFilterStr11, optional: true }),
        fetchTableUncapped({ tableName: 'STR_TBL_009', whereClause: fyFilterStr11, optional: true })
    ]);

    const itemNameByCode = new Map();
    for (const r of str04Res.rows) {
        const code = safeTrim(r.Field_004 || r.Field_003 || r.Field_001);
        const name = safeTrim(r.Field_003 && r.Field_004 ? r.Field_003 : (r.Field_005 || r.Field_003 || code));
        if (code) itemNameByCode.set(code, name || code);
    }
    for (const r of ind22Res.rows) {
        const code = safeTrim(r.Field_005 || r.Field_003 || r.Field_001);
        const name = safeTrim(r.Field_004 || code);
        if (code) itemNameByCode.set(code, name || code);
    }

    return extractAndMergeAllSayanLabelsIntoState({
        erpState,
        str10Rows: str10Res.rows,
        str11Rows: str11Res.rows,
        str09Rows: str09Res.rows,
        itemNameByCode
    });
};

/**
 * Main Orchestrator:
 *  - 'full': 100% Uncapped conversion of ENTIRE Sayan DB + ALL labels into شرکت لپان بافت
 *            + SEPARATE 100% Pure Sayan compressed backup sent to bots
 *            + SEPARATE Delkam Lepan converted backup archived
 *  - 'pure_sayan_backup' / 'backup_only': 100% Uncapped extraction of ALL Sayan tables across ALL years -> Separate Pure Sayan compressed backup to bots
 *  - 'incremental': Fast daily incremental sync of new Sayan records + optional compressed backup to bots
 *  - 'labels_only': 100% Uncapped extraction & conversion of ALL carton labels & stock balances into شرکت لپان بافت
 */
export const runSayanMirrorSync = async ({
    mode = 'full',
    section = 'all',
    companyId = '',
    fiscalYearCode = null,
    sendBackupOverride = null,
    forceFullRefresh = false,
    onlySendIfChanged = false,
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
        saveCompanyErpSection,
        dispatchBufferToBots
    } = deps;

    const normalizedSection = String(section || 'all').trim().toLowerCase();
    const effectiveSection = SAYAN_CONVERSION_SECTIONS.includes(normalizedSection) ? normalizedSection : 'all';
    const isAllSections = effectiveSection === 'all';

    const db = getDb();
    const config = getMirrorConfig(db, getErpCompaniesList);
    const targetComp = resolveTargetCompany(db, companyId || config.targetCompanyId, getErpCompaniesList);
    const isPureBackupOnly = mode === 'pure_sayan_backup' || mode === 'backup_only';
    const isIncremental = mode === 'incremental';
    // For full & pure_sayan_backup default to ALL unless explicitly overridden to a specific year
    const effectiveFy = sanitizeFiscalYearCode(
        fiscalYearCode !== null && fiscalYearCode !== undefined
            ? fiscalYearCode
            : (isPureBackupOnly ? 'ALL' : (config.fiscalYearCode || 'ALL'))
    );
    const shouldSendPureSayanBackupToBots = sendBackupOverride !== null
        ? Boolean(sendBackupOverride)
        : (isPureBackupOnly ? true : Boolean(config.sendCompressedBackupToBots));

    runtimeState.running = true;
    runtimeState.aborted = false;
    runtimeState.mode = isAllSections ? mode : `${mode}:${effectiveSection}`;
    runtimeState.currentSection = isAllSections ? null : effectiveSection;
    if (isAllSections) {
        runtimeState.sectionStatuses = createInitialSectionStatuses();
    } else {
        setSectionStatus(effectiveSection, 'running', 'در حال آماده‌سازی بخش...');
    }
    runtimeState.startedAt = new Date().toISOString();
    runtimeState.finishedAt = null;
    runtimeState.progressPercent = 2;
    runtimeState.phase = forceFullRefresh
        ? 'آماده‌سازی استخراج کامل از صفر (بازسازی کش محلی)...'
        : isAllSections
        ? 'آماده‌سازی موتور هوشمند کش محلی + بررسی سریع تغییرات جداول سایان...'
        : `آماده‌سازی اجرای مستقل بخش [${effectiveSection}]...`;
    runtimeState.companyId = targetComp.id;
    runtimeState.companyName = targetComp.name;
    runtimeState.error = null;
    runtimeState.backupInfo = null;
    runtimeState.delkamBackupInfo = null;
    runtimeState.tableAudit = {};
    runtimeState.logs = [];
    runtimeState.cacheStats = {
        unchangedTables: 0,
        deltaTables: 0,
        tailRefreshedTables: 0,
        fullExtractedTables: 0,
        reusedCachedRows: 0,
        fetchedNewOrChangedRows: 0,
        totalChangesDetected: 0
    };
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
        rawRowsTotal: 0,
        expectedSqlRowsTotal: 0,
        completenessPercent: 100
    };

    pushRuntimeLog(
        `شروع عملیات [${mode}${isAllSections ? '' : ` / بخش: ${effectiveSection}`}] ${forceFullRefresh ? '(بازسازی کامل از صفر)' : '(حالت هوشمند کش محلی + تشخیص تغییرات)'} توسط «${initiatedBy}» | شرکت مقصد: «${targetComp.name}» | سال مالی: ${effectiveFy === 'ALL' ? 'همه سال‌ها (۱۰۰٪)' : effectiveFy}`
    );

    const rawSayanTables = {};
    const tableAudit = {};
    const nextWatermarks = { ...config.watermarks };
    const cacheIndex = backupsRootDir ? loadTableCacheIndex(backupsRootDir, effectiveFy) : null;

    const releaseRawTables = (tableNames = []) => {
        for (const tName of tableNames) {
            if (Object.prototype.hasOwnProperty.call(rawSayanTables, tName)) {
                delete rawSayanTables[tName];
            }
        }
    };

    const recordExtractedTable = (name, res) => {
        if (!res || res.skipped) return;
        rawSayanTables[name] = res.rows;
        const extracted = res.rows.length;
        const expected = res.expectedCount !== null && res.expectedCount !== undefined ? res.expectedCount : extracted;
        tableAudit[name] = {
            extracted,
            expected,
            cacheAction: res.cacheAction || 'full_extract',
            fetchedCount: Number(res.fetchedCount || 0),
            pct: expected > 0 ? Number(Math.min(100, (extracted / expected) * 100).toFixed(1)) : 100
        };
        runtimeState.tableAudit[name] = tableAudit[name];

        // Keep live extracted table/row badges updated immediately throughout the run
        const liveEntries = Object.values(tableAudit);
        const liveExtracted = liveEntries.reduce((s, x) => s + (x.extracted || 0), 0);
        const liveExpected = liveEntries.reduce((s, x) => s + (x.expected || 0), 0);
        runtimeState.counts.rawTablesExtracted = Object.keys(tableAudit).length;
        runtimeState.counts.rawRowsTotal = liveExtracted;
        runtimeState.counts.expectedSqlRowsTotal = liveExpected;
        runtimeState.counts.completenessPercent = liveExpected > 0
            ? Number(Math.min(100, (liveExtracted / liveExpected) * 100).toFixed(1))
            : 100;
    };

    const fetchSmart = async (tableName, opts = {}) => {
        const res = await fetchTableSmartCached({
            tableName,
            idColumn: opts.idColumn || 'Field_001',
            whereClause: opts.whereClause || '',
            optional: opts.optional !== undefined ? opts.optional : true,
            backupsRootDir,
            fiscalYearCode: effectiveFy,
            cacheIndex,
            forceFullRefresh,
            onBatch: opts.onBatch || ((cnt, exp) => {
                runtimeState.phase = `دریافت داده‌های جدول ${tableName}: ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''} ردیف...`;
            })
        });

        if (!res.skipped) {
            const fetched = Number(res.fetchedCount || 0);
            const total = res.rows.length;
            const reused = Math.max(0, total - fetched);
            if (res.cacheAction === 'unchanged') {
                runtimeState.cacheStats.unchangedTables++;
                runtimeState.cacheStats.reusedCachedRows += total;
            } else if (res.cacheAction === 'delta_append') {
                runtimeState.cacheStats.deltaTables++;
                runtimeState.cacheStats.reusedCachedRows += reused;
                runtimeState.cacheStats.fetchedNewOrChangedRows += fetched;
                runtimeState.cacheStats.totalChangesDetected += Math.max(1, fetched);
                pushRuntimeLog(`⚡ ${tableName}: ${reused.toLocaleString('fa-IR')} ردیف از کش محلی + فقط ${fetched.toLocaleString('fa-IR')} ردیف جدید اضافه شد.`);
            } else if (res.cacheAction === 'tail_refresh') {
                runtimeState.cacheStats.tailRefreshedTables++;
                runtimeState.cacheStats.reusedCachedRows += reused;
                runtimeState.cacheStats.fetchedNewOrChangedRows += fetched;
                runtimeState.cacheStats.totalChangesDetected += Math.max(1, fetched);
                pushRuntimeLog(`🔄 ${tableName}: تغییر در ردیف‌های اخیر شناسایی شد (${fetched.toLocaleString('fa-IR')} ردیف بروزرسانی، ${reused.toLocaleString('fa-IR')} ردیف قبلی از کش حفظ شد).`);
            } else if (res.cacheAction === 'full_refresh_changed') {
                runtimeState.cacheStats.fullExtractedTables++;
                runtimeState.cacheStats.fetchedNewOrChangedRows += fetched;
                runtimeState.cacheStats.totalChangesDetected += Math.max(1, fetched);
                pushRuntimeLog(`🔍 ${tableName}: تغییر/ویرایش در رکوردهای قبلی شناسایی شد — جدول بازخوانی کامل و کش بروزرسانی شد (${total.toLocaleString('fa-IR')} ردیف).`);
            } else {
                runtimeState.cacheStats.fullExtractedTables++;
                runtimeState.cacheStats.fetchedNewOrChangedRows += fetched;
                if (fetched > 0) runtimeState.cacheStats.totalChangesDetected += fetched;
            }
        }
        recordExtractedTable(tableName, res);
        return res;
    };

    try {
        const legacyState = ensureIndustrialErpStructure(db, targetComp.id, targetComp.name);
        const erpState = await loadAuthoritativeCompanyErpState({
            companyId: targetComp.id,
            companyName: targetComp.name,
            settingsCompany: targetComp.company,
            legacyState
        });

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
        erpState.fiscalYears = Array.isArray(erpState.fiscalYears) ? erpState.fiscalYears : ['1405'];

        const fyFilter = (col) => (effectiveFy === 'ALL' || !col)
            ? ''
            : `RTRIM(LTRIM(CAST(${col} AS NVARCHAR(16)))) = '${effectiveFy}'`;

        // Whenever a Pure Sayan Backup will be dispatched (even in incremental mode), verify & merge all 32 tables via fast smart cache so the archive is ALWAYS 100% complete!
        const doFullCatalogRawDump = mode === 'full' || isPureBackupOnly || shouldSendPureSayanBackupToBots || !isAllSections;
        const doConvertIntoLepan = !isPureBackupOnly;
        const doLabels = (mode === 'labels_only') || (doConvertIntoLepan && config.syncLabels) || doFullCatalogRawDump;
        const doAccounting = (doConvertIntoLepan && config.syncAccountingDocs) || doFullCatalogRawDump;
        const doWarehouseTrade = (doConvertIntoLepan && config.syncWarehouseAndTrade) || doFullCatalogRawDump;
        const doTreasury = (doConvertIntoLepan && config.syncTreasuryCheques) || doFullCatalogRawDump;

        const runMasterStage = (isAllSections && (doConvertIntoLepan || doLabels || doFullCatalogRawDump)) || effectiveSection === 'master';
        const runPartiesStage = (isAllSections && (doConvertIntoLepan || doFullCatalogRawDump)) || effectiveSection === 'parties';
        const runLabelsWarehouseStage = (isAllSections && (doLabels || doWarehouseTrade)) || effectiveSection === 'labels_warehouse';
        const runAccountingStage = (isAllSections && doAccounting) || effectiveSection === 'accounting';
        const runTreasuryStage = (isAllSections && doTreasury) || effectiveSection === 'treasury';
        const runMergeBackupStage = (isAllSections && (shouldSendPureSayanBackupToBots || mode === 'full' || isPureBackupOnly)) || effectiveSection === 'merge_backup';

        const itemNameByCode = new Map();
        const warehouseNameByCode = new Map();
        const partyNameByCode = new Map();
        const tafsiliMap = new Map();

        let lastSavedRevision = erpState._revision || 1;
        let persistedAnySectionDirectly = false;
        const persistSectionIfSupported = async (sectionKey, partialState, labelFa) => {
            if (!doConvertIntoLepan || typeof saveCompanyErpSection !== 'function') return;
            runtimeState.phase = `ذخیره‌سازی مستقل بخش «${labelFa}» در دیتابیس...`;
            const secRes = await saveCompanyErpSection({
                db,
                companyId: targetComp.id,
                companyName: targetComp.name,
                settingsCompany: targetComp.company,
                section: sectionKey,
                partialState: {
                    ...partialState,
                    companyName: erpState.companyName || targetComp.name,
                    activeFiscalYear: erpState.activeFiscalYear,
                    fiscalYears: erpState.fiscalYears,
                    nextVoucherNo: erpState.nextVoucherNo,
                    cutoverConfig: erpState.cutoverConfig
                }
            });
            persistedAnySectionDirectly = true;
            if (secRes?.revision) lastSavedRevision = secRes.revision;
            pushRuntimeLog(`بخش «${labelFa}» با موفقیت ذخیره شد (v${lastSavedRevision}).`);
        };

        if (!isAllSections && ['labels_warehouse', 'accounting', 'treasury'].includes(effectiveSection)) {
            seedCompactLookupsIfNeeded({
                erpState,
                backupsRootDir,
                effectiveFy,
                warehouseNameByCode,
                itemNameByCode,
                partyNameByCode,
                tafsiliMap
            });
        }

        // =========================================================================
        // STAGE 1: 100% MASTER & CATALOG TABLES (COM/TBL/GNR/STR/IND) — SMART CACHED
        // =========================================================================
        if (runMasterStage) {
            setSectionStatus('master', 'running', 'استخراج جداول پایه، انبارها و کالاها...');
            runtimeState.phase = 'بررسی سریع تغییرات جداول پایه، انبارها، واحدها و کالاها (کش هوشمند)...';
            runtimeState.progressPercent = 10;

            const masterTablesToFetch = doFullCatalogRawDump
                ? ['COM_TBL_001', 'TBL_001', 'GNR_TBL_002', 'GNR_TBL_003', 'GNR_TBL_005', 'GNR_TBL_028', 'STR_TBL_001', 'STR_TBL_004', 'STR_TBL_006', 'STR_TBL_008', 'IND_TBL_002', 'IND_TBL_021', 'IND_TBL_022']
                : ['STR_TBL_001', 'STR_TBL_004', 'IND_TBL_002', 'IND_TBL_022'];

            for (const tName of masterTablesToFetch) {
                await fetchSmart(tName, {
                    optional: true,
                    onBatch: (cnt, exp) => {
                        runtimeState.phase = `استخراج جدول ${tName}: ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''} ردیف...`;
                    }
                });
            }

            // Map Warehouses
            const whRows = rawSayanTables.STR_TBL_001 || [];
            const mappedWarehouses = [];
            for (const r of whRows) {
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
            if (doConvertIntoLepan && mappedWarehouses.length > 0) {
                const u = upsertById(erpState.warehouses, mappedWarehouses, (x) => x.code || x.id);
                erpState.warehouses = u.result;
                runtimeState.counts.warehouses = mappedWarehouses.length;
                pushRuntimeLog(`انبارهای سایان: ${mappedWarehouses.length} مورد (${u.added} جدید، ${u.updated} بروزرسانی)`);
            }

            // Map Commodity Groups
            const grpRows = rawSayanTables.IND_TBL_002 || [];
            const mappedGroups = [];
            for (const r of grpRows) {
                const code = safeTrim(r.Field_003 || r.Field_001);
                const name = safeTrim(r.Field_004 || r.Field_005 || `گروه ${code}`);
                if (!code) continue;
                mappedGroups.push({ id: `grp_sayan_${code}`, code, name, isActive: true });
            }
            if (doConvertIntoLepan && mappedGroups.length > 0) {
                const u = upsertById(erpState.commodityGroups, mappedGroups, (x) => x.id);
                erpState.commodityGroups = u.result;
                runtimeState.counts.commodityGroups = mappedGroups.length;
            }

            // Map Items (STR_TBL_004 + IND_TBL_022)
            const defaultWhId = erpState.warehouses[0]?.id || 'wh_sayan_11';
            const mappedItemsMap = new Map();
            for (const r of rawSayanTables.STR_TBL_004 || []) {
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
            for (const r of rawSayanTables.IND_TBL_022 || []) {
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
            if (doConvertIntoLepan && mappedItemsMap.size > 0) {
                const u = upsertById(erpState.items, Array.from(mappedItemsMap.values()), (x) => x.code || x.id);
                erpState.items = u.result;
                runtimeState.counts.items = mappedItemsMap.size;
                pushRuntimeLog(`کالاهای سایان: ${mappedItemsMap.size.toLocaleString('fa-IR')} قلم (۱۰۰٪ استخراج شد)`);
            }

            if (doConvertIntoLepan) {
                await persistSectionIfSupported(
                    'master',
                    {
                        warehouses: erpState.warehouses,
                        commodityGroups: erpState.commodityGroups,
                        items: erpState.items
                    },
                    'اطلاعات پایه، انبارها و کالاها'
                );
            }
            releaseRawTables(masterTablesToFetch);
            setSectionStatus(
                'master',
                'done',
                `${runtimeState.counts.warehouses} انبار، ${runtimeState.counts.items.toLocaleString('fa-IR')} کالا`
            );
        }

        // =========================================================================
        // STAGE 2: 100% PERSONS, TAFSILIS & BANKS (GNR_TBL_001, ACT_TBL_007)
        // =========================================================================
        if (runPartiesStage) {
            setSectionStatus('parties', 'running', 'استخراج اشخاص، تفصیلی‌ها و بانک‌ها...');
            runtimeState.phase = 'استخراج ۱۰۰ درصدی کل اشخاص، طرف‌حساب‌ها، تفصیلی‌ها و بانک‌ها (بدون سقف)...';
            runtimeState.progressPercent = 22;

            const gnr01Res = await fetchSmart('GNR_TBL_001', {
                optional: true,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `استخراج کل اشخاص (GNR_TBL_001): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                }
            });

            const act07Res = await fetchSmart('ACT_TBL_007', {
                optional: true,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `استخراج کل تفصیلی‌ها (ACT_TBL_007): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                }
            });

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

            if (doConvertIntoLepan && mappedPartiesMap.size > 0) {
                const u = upsertById(erpState.parties, Array.from(mappedPartiesMap.values()), (x) => x.code || x.id);
                erpState.parties = u.result;
                runtimeState.counts.parties = mappedPartiesMap.size;
                pushRuntimeLog(`کل اشخاص و تفصیلی‌های سایان: ${mappedPartiesMap.size.toLocaleString('fa-IR')} مورد (۱۰۰٪ بدون سقف)`);
            }
            if (doConvertIntoLepan && mappedBanks.length > 0) {
                const u = upsertById(erpState.bankAccounts, mappedBanks, (x) => x.id);
                erpState.bankAccounts = u.result;
                runtimeState.counts.banks = mappedBanks.length;
            }
            if (doConvertIntoLepan) {
                await persistSectionIfSupported(
                    'parties',
                    {
                        parties: erpState.parties,
                        bankAccounts: erpState.bankAccounts
                    },
                    'اشخاص، طرف‌حساب‌ها و بانک‌ها'
                );
            }
            releaseRawTables(['GNR_TBL_001', 'ACT_TBL_007']);
            setSectionStatus(
                'parties',
                'done',
                `${runtimeState.counts.parties.toLocaleString('fa-IR')} شخص، ${runtimeState.counts.banks} بانک`
            );
        }

        // =========================================================================
        // STAGE 3: 100% UNCAPPED CARTON LABELS, WAREHOUSE DOCS & INVOICES
        // =========================================================================
        if (runLabelsWarehouseStage) {
            setSectionStatus('labels_warehouse', 'running', 'استخراج لیبل‌های کارتن، حواله‌های انبار و فاکتورها...');
            runtimeState.phase = 'بررسی هوشمند تغییرات و استخراج ردیف‌های جدید انبار و لیبل‌های بارکد سایان...';
            runtimeState.progressPercent = 34;

            const str10Res = await fetchSmart('STR_TBL_010', {
                whereClause: fyFilter('Field_004'),
                optional: true,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `دریافت هدر اسناد انبار/فروش (STR_TBL_010): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                }
            });
            if (str10Res.maxId > nextWatermarks.lastStrHeaderId) nextWatermarks.lastStrHeaderId = str10Res.maxId;

            const str11Res = await fetchSmart('STR_TBL_011', {
                whereClause: fyFilter('Field_003'),
                optional: true,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `دریافت ردیف‌ها و لیبل‌های کارتن (STR_TBL_011): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                    if (exp > 0) {
                        runtimeState.progressPercent = Math.min(46, Math.max(35, 35 + Math.round((cnt / exp) * 11)));
                    }
                }
            });
            if (str11Res.maxId > nextWatermarks.lastStrLineId) nextWatermarks.lastStrLineId = str11Res.maxId;

            const str09Res = await fetchSmart('STR_TBL_009', {
                whereClause: fyFilter('Field_003'),
                optional: true,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `دریافت پارامترهای لیبل/کارتن (STR_TBL_009): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                }
            });
            if (str09Res.maxId > nextWatermarks.lastStrParamId) nextWatermarks.lastStrParamId = str09Res.maxId;

            if (doFullCatalogRawDump) {
                for (const extraStr of [
                    { name: 'STR_TBL_013', fyCol: 'Field_003' },
                    { name: 'STR_TBL_021', fyCol: 'Field_003' },
                    { name: 'STR_TBL_029', fyCol: 'Field_004' }
                ]) {
                    await fetchSmart(extraStr.name, {
                        whereClause: fyFilter(extraStr.fyCol),
                        optional: true,
                        onBatch: (cnt, exp) => {
                            runtimeState.phase = `دریافت جدول ${extraStr.name}: ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                        }
                    });
                }
            }

            // Merge 100% of ALL labels + real item stock balances into Lepan Industrial ERP
            if (doConvertIntoLepan && doLabels) {
                const lblResult = extractAndMergeAllSayanLabelsIntoState({
                    erpState,
                    str10Rows: str10Res.rows,
                    str11Rows: str11Res.rows,
                    str09Rows: str09Res.rows,
                    itemNameByCode
                });
                runtimeState.counts.labels = lblResult.totalLabelsFound;
                pushRuntimeLog(
                    `فراخوانی ۱۰۰ درصدی لیبل‌ها بدون سقف: ${lblResult.totalLabelsFound.toLocaleString('fa-IR')} لیبل (${lblResult.added.toLocaleString('fa-IR')} جدید، ${lblResult.updated.toLocaleString('fa-IR')} بروزرسانی | موجودی ${lblResult.updatedItemStocks} کالا محاسبه شد)`
                );
            }

            // Convert 100% of Warehouse Docs & Trade Invoices into Lepan Industrial ERP
            if (doConvertIntoLepan && doWarehouseTrade && str10Res.rows.length > 0) {
                runtimeState.phase = 'تبدیل ۱۰۰ درصدی حواله‌های انبار و فاکتورهای خرید و فروش سایان...';
                runtimeState.progressPercent = 48;

                const linesByHeaderKey = new Map();
                for (const l of str11Res.rows) {
                    const k = `${safeTrim(l.Field_003)}|${safeTrim(l.Field_004)}`;
                    if (!linesByHeaderKey.has(k)) linesByHeaderKey.set(k, []);
                    linesByHeaderKey.get(k).push(l);
                }

                const mappedWhDocs = [];
                const mappedTradeDocs = [];

                for (const h of str10Res.rows) {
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
                pushRuntimeLog(`کل اسناد انبار: ${mappedWhDocs.length.toLocaleString('fa-IR')} | کل فاکتورها: ${mappedTradeDocs.length.toLocaleString('fa-IR')}`);
            }

            if (doConvertIntoLepan) {
                await persistSectionIfSupported(
                    'labels_warehouse',
                    {
                        items: erpState.items,
                        cartonLabels: erpState.cartonLabels,
                        warehouseDocuments: erpState.warehouseDocuments,
                        tradeDocs: erpState.tradeDocs
                    },
                    'لیبل‌ها، حواله‌های انبار و فاکتورها'
                );
            }
            releaseRawTables(['STR_TBL_010', 'STR_TBL_011', 'STR_TBL_009', 'STR_TBL_013', 'STR_TBL_021', 'STR_TBL_029']);
            setSectionStatus(
                'labels_warehouse',
                'done',
                `${runtimeState.counts.labels.toLocaleString('fa-IR')} لیبل، ${(runtimeState.counts.warehouseDocs + runtimeState.counts.tradeDocs).toLocaleString('fa-IR')} حواله/فاکتور`
            );
        }

        // =========================================================================
        // STAGE 4: 100% UNCAPPED ACCOUNTING VOUCHERS, LINES & CHART (ACT_TBL_004..012)
        // =========================================================================
        if (runAccountingStage) {
            setSectionStatus('accounting', 'running', 'استخراج کدینگ و اسناد حسابداری...');
            runtimeState.phase = 'استخراج ۱۰۰ درصدی کدینگ و کل اسناد حسابداری سایان (بدون سقف)...';
            runtimeState.progressPercent = 56;

            const kolTitleMap = new Map();
            const moeinTitleMap = new Map();

            for (const chartTbl of ['ACT_TBL_004', 'ACT_TBL_005', 'ACT_TBL_006']) {
                await fetchSmart(chartTbl, { optional: true });
            }
            for (const r of rawSayanTables.ACT_TBL_005 || []) {
                const code = safeTrim(r.Field_003 || r.Field_004);
                const title = safeTrim(r.Field_005 || r.Field_004 || r.Field_006);
                if (code && title) kolTitleMap.set(code, title);
            }
            for (const r of rawSayanTables.ACT_TBL_006 || []) {
                const kol = safeTrim(r.Field_003);
                const moein = safeTrim(r.Field_004 || r.Field_005);
                const title = safeTrim(r.Field_006 || r.Field_005);
                if (kol && moein && title) moeinTitleMap.set(`${kol}-${moein}`, title);
                if (moein && title && !moeinTitleMap.has(moein)) moeinTitleMap.set(moein, title);
            }

            const act8Res = await fetchSmart('ACT_TBL_008', {
                whereClause: fyFilter('Field_004'),
                optional: false,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `دریافت هدر اسناد حسابداری (ACT_TBL_008): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                }
            });
            if (act8Res.maxId > nextWatermarks.lastActHeaderId) nextWatermarks.lastActHeaderId = act8Res.maxId;

            runtimeState.progressPercent = 66;
            const act9Res = await fetchSmart('ACT_TBL_009', {
                whereClause: fyFilter('Field_003'),
                optional: false,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `دریافت آرتیکل‌های اسناد حسابداری (ACT_TBL_009): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                    if (exp > 0) {
                        runtimeState.progressPercent = Math.min(75, Math.max(66, 66 + Math.round((cnt / exp) * 9)));
                    }
                }
            });
            if (act9Res.maxId > nextWatermarks.lastActLineId) nextWatermarks.lastActLineId = act9Res.maxId;

            if (doFullCatalogRawDump) {
                for (const extraAct of ['ACT_TBL_010', 'ACT_TBL_012']) {
                    await fetchSmart(extraAct, {
                        whereClause: fyFilter('Field_003'),
                        optional: true,
                        onBatch: (cnt, exp) => {
                            runtimeState.phase = `دریافت جدول ${extraAct}: ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                        }
                    });
                }
            }

            if (doConvertIntoLepan) {
                const linesByVoucherKey = new Map();
                const discoveredAccounts = new Map();
                const discoveredFiscalYears = new Set(erpState.fiscalYears || ['1405']);

                for (const ln of act9Res.rows) {
                    const fy = safeTrim(ln.Field_003);
                    const docNo = safeTrim(ln.Field_004);
                    if (!docNo) continue;
                    const vKey = `${fy}|${docNo}`;
                    if (!linesByVoucherKey.has(vKey)) linesByVoucherKey.set(vKey, []);
                    linesByVoucherKey.get(vKey).push(ln);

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

                const mappedVouchers = [];
                let maxVoucherNoSeen = Number(erpState.nextVoucherNo || 1000);
                let totalLinesConverted = 0;

                for (const hdr of act8Res.rows) {
                    const statusFlag = Number(hdr.Field_009 || 0);
                    if (statusFlag === 4) continue;

                    const fy = safeTrim(hdr.Field_004 || effectiveFy);
                    const jalaliFy = fiscalCodeToJalaliYear(fy);
                    discoveredFiscalYears.add(jalaliFy);
                    const docNoStr = safeTrim(hdr.Field_005);
                    if (!docNoStr) continue;
                    const docNoNum = parseInt(docNoStr, 10) || 0;
                    const vKey = `${fy}|${docNoStr}`;
                    const rawLines = linesByVoucherKey.get(vKey) || [];
                    if (rawLines.length === 0) continue;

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
                        fiscalYear: jalaliFy,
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

                erpState.fiscalYears = Array.from(discoveredFiscalYears).sort();

                if (mappedVouchers.length > 0) {
                    const u = upsertById(erpState.vouchers, mappedVouchers, (x) => x.id);
                    erpState.vouchers = u.result.sort((a, b) => (Number(b.voucherNo || 0) - Number(a.voucherNo || 0)));
                    erpState.nextVoucherNo = Math.max(Number(erpState.nextVoucherNo || 1001), maxVoucherNoSeen);
                    runtimeState.counts.vouchers = mappedVouchers.length;
                    runtimeState.counts.voucherLines = totalLinesConverted;
                    pushRuntimeLog(
                        `کانورت ۱۰۰٪ اسناد حسابداری بدون سقف: ${mappedVouchers.length.toLocaleString('fa-IR')} سند (${totalLinesConverted.toLocaleString('fa-IR')} آرتیکل | ${u.added} جدید، ${u.updated} بروزرسانی)`
                    );
                }
            }

            if (doConvertIntoLepan) {
                await persistSectionIfSupported(
                    'accounting',
                    {
                        chartOfAccounts: erpState.chartOfAccounts,
                        vouchers: erpState.vouchers
                    },
                    'کدینگ و اسناد حسابداری'
                );
            }
            releaseRawTables(['ACT_TBL_004', 'ACT_TBL_005', 'ACT_TBL_006', 'ACT_TBL_008', 'ACT_TBL_009', 'ACT_TBL_010', 'ACT_TBL_012']);
            setSectionStatus(
                'accounting',
                'done',
                `${runtimeState.counts.vouchers.toLocaleString('fa-IR')} سند، ${runtimeState.counts.voucherLines.toLocaleString('fa-IR')} آرتیکل`
            );
        }

        // =========================================================================
        // STAGE 5: 100% TREASURY & CHEQUES (BUR_TBL_006, 008, 009, 012, 016)
        // =========================================================================
        if (runTreasuryStage) {
            setSectionStatus('treasury', 'running', 'استخراج چک‌ها و خزانه‌داری...');
            runtimeState.phase = 'استخراج ۱۰۰ درصدی کل چک‌ها و جداول خزانه‌داری سایان...';
            runtimeState.progressPercent = 76;

            const bur12Res = await fetchSmart('BUR_TBL_012', {
                optional: true,
                onBatch: (cnt, exp) => {
                    runtimeState.phase = `دریافت کل چک‌ها (BUR_TBL_012): ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                }
            });
            if (bur12Res.maxId > nextWatermarks.lastChequeId) nextWatermarks.lastChequeId = bur12Res.maxId;

            if (doFullCatalogRawDump) {
                for (const burTbl of [
                    { name: 'BUR_TBL_006', fyCol: 'Field_003' },
                    { name: 'BUR_TBL_008', fyCol: 'Field_004' },
                    { name: 'BUR_TBL_009', fyCol: 'Field_003' },
                    { name: 'BUR_TBL_016', fyCol: 'Field_003' }
                ]) {
                    await fetchSmart(burTbl.name, {
                        whereClause: fyFilter(burTbl.fyCol),
                        optional: true,
                        onBatch: (cnt, exp) => {
                            runtimeState.phase = `دریافت جدول ${burTbl.name}: ${cnt.toLocaleString('fa-IR')}${exp ? ` از ${exp.toLocaleString('fa-IR')}` : ''}...`;
                        }
                    });
                }
            }

            if (doConvertIntoLepan) {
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
                    pushRuntimeLog(`کل چک‌ها و اسناد خزانه سایان: ${mappedTreasury.length.toLocaleString('fa-IR')} فقره (۱۰۰٪ بدون سقف)`);
                }
            }

            if (doConvertIntoLepan) {
                await persistSectionIfSupported(
                    'treasury',
                    {
                        treasuryDocs: erpState.treasuryDocs,
                        chequeBooks: erpState.chequeBooks
                    },
                    'چک‌ها و خزانه‌داری'
                );
            }
            releaseRawTables(['BUR_TBL_012', 'BUR_TBL_006', 'BUR_TBL_008', 'BUR_TBL_009', 'BUR_TBL_016']);
            setSectionStatus(
                'treasury',
                'done',
                `${runtimeState.counts.treasuryDocs.toLocaleString('fa-IR')} چک/سند خزانه`
            );
        }

        // Compute mathematical 100% completeness metrics across all extracted tables
        const auditEntries = Object.values(tableAudit);
        const totalExtractedRows = auditEntries.reduce((s, x) => s + (x.extracted || 0), 0);
        const totalExpectedRows = auditEntries.reduce((s, x) => s + (x.expected || 0), 0);
        runtimeState.counts.rawTablesExtracted = Object.keys(tableAudit).length;
        runtimeState.counts.rawRowsTotal = totalExtractedRows;
        runtimeState.counts.expectedSqlRowsTotal = totalExpectedRows;
        runtimeState.counts.completenessPercent = totalExpectedRows > 0
            ? Number(Math.min(100, (totalExtractedRows / totalExpectedRows) * 100).toFixed(1))
            : 100;

        // =========================================================================
        // STAGE 6: FALLBACK FULL-STATE PERSISTENCE (only when per-section Postgres persistence isn't used)
        // =========================================================================
        let savedErpState = erpState;
        if (doConvertIntoLepan && !persistedAnySectionDirectly && typeof saveCompanyErpState === 'function') {
            runtimeState.phase = `ذخیره‌سازی ۱۰۰ درصدی داده‌های تبدیل‌شده در حسابداری صنعتی «${targetComp.name}»...`;
            runtimeState.progressPercent = 83;
            savedErpState = await saveCompanyErpState({
                db,
                companyId: targetComp.id,
                companyName: targetComp.name,
                settingsCompany: targetComp.company,
                state: erpState
            });
            pushRuntimeLog(`ذخیره‌سازی در حسابداری صنعتی «${targetComp.name}» تکمیل شد (نسخه v${savedErpState?._revision || 1}).`);
        } else if (persistedAnySectionDirectly) {
            erpState._revision = lastSavedRevision;
        }

        // =========================================================================
        // STAGE 7: LOW-RAM DISK MERGE FOR 100% PURE SAYAN BACKUP -> SEND TO BOTS
        //          + OPTIONAL DELKAM LEPAN CONVERTED BACKUP
        // =========================================================================
        let pureSayanBackupInfo = null;
        let delkamBackupInfo = null;

        pushRuntimeLog(
            `خلاصه کش هوشمند: ${runtimeState.cacheStats.unchangedTables} جدول بدون تغییر از کش (${runtimeState.cacheStats.reusedCachedRows.toLocaleString('fa-IR')} ردیف) | ${runtimeState.cacheStats.fetchedNewOrChangedRows.toLocaleString('fa-IR')} ردیف جدید/تغییریافته دریافت و ادغام شد.`
        );

        const skipDuplicateBotSend = Boolean(
            isAllSections &&
            onlySendIfChanged &&
            runtimeState.cacheStats.totalChangesDetected === 0 &&
            backupsRootDir &&
            listSavedMirrorBackups(backupsRootDir).some((b) => b.backupKind === 'pure_sayan')
        );

        if (runMergeBackupStage) {
            setSectionStatus('merge_backup', 'running', 'در حال ادغام فایل‌های کش روی دیسک و ساخت بکاپ نهایی...');
            if (skipDuplicateBotSend) {
                pushRuntimeLog('هیچ تغییری نسبت به بکاپ قبلی سایان شناسایی نشد — به دلیل فعال بودن گزینه «فقط در صورت تغییر ارسال شود»، ارسال تکراری به بات انجام نشد.');
                setSectionStatus('merge_backup', 'done', 'بدون تغییر (ارسال تکراری حذف شد)');
            } else if (backupsRootDir) {
                const diskCached = listDiskCachedTableFiles(backupsRootDir, effectiveFy);
                if (diskCached.files.length > 0) {
                    pureSayanBackupInfo = await mergePureSayanFinalBackupFromDisk({
                        backupsRootDir,
                        companyId: targetComp.id,
                        companyName: targetComp.name,
                        mode,
                        fiscalYearCode: effectiveFy,
                        tableAudit,
                        counts: runtimeState.counts,
                        cacheStats: runtimeState.cacheStats,
                        sendToBots: shouldSendPureSayanBackupToBots,
                        dispatchBufferToBotsFn: dispatchBufferToBots
                    });
                } else if (Object.keys(rawSayanTables).length > 0) {
                    pureSayanBackupInfo = await createPureSayanCompressedBackup({
                        backupsRootDir,
                        companyId: targetComp.id,
                        companyName: targetComp.name,
                        mode,
                        fiscalYearCode: effectiveFy,
                        rawSayanTables,
                        tableAudit,
                        counts: runtimeState.counts,
                        cacheStats: runtimeState.cacheStats,
                        sendToBots: shouldSendPureSayanBackupToBots,
                        dispatchBufferToBotsFn: dispatchBufferToBots
                    });
                } else {
                    throw new Error('هنوز هیچ بخش استخراج‌شده‌ای روی دیسک ذخیره نشده است؛ ابتدا مراحل قبل را اجرا کنید.');
                }
                runtimeState.backupInfo = pureSayanBackupInfo;
                nextWatermarks.lastBackupAt = new Date().toISOString();

                if (
                    ((isAllSections && doConvertIntoLepan) || effectiveSection === 'merge_backup') &&
                    (mode === 'full' || config.sendDelkamConvertedBackupToBots)
                ) {
                    runtimeState.phase = 'ساخت نسخه پشتیبان مجزای حسابداری صنعتی دلکام (لپان بافت)...';
                    runtimeState.progressPercent = 97;
                    delkamBackupInfo = await createDelkamConvertedBackup({
                        backupsRootDir,
                        companyId: targetComp.id,
                        companyName: targetComp.name,
                        mode,
                        fiscalYearCode: effectiveFy,
                        erpState: savedErpState || erpState,
                        counts: runtimeState.counts,
                        sendToBots: Boolean(config.sendDelkamConvertedBackupToBots),
                        dispatchBufferToBotsFn: dispatchBufferToBots
                    });
                    runtimeState.delkamBackupInfo = delkamBackupInfo;
                }

                setSectionStatus(
                    'merge_backup',
                    'done',
                    `${pureSayanBackupInfo.fileName} (${pureSayanBackupInfo.sizeMb} MB)`
                );
            }
        }

        // Release any remaining raw SQL table arrays from memory so V8 heap stays low
        releaseRawTables(Object.keys(rawSayanTables));

        if (isAllSections && mode === 'full') nextWatermarks.lastFullSyncAt = new Date().toISOString();
        if (isAllSections && mode === 'incremental') nextWatermarks.lastIncrementalSyncAt = new Date().toISOString();

        const summary = {
            mode,
            section: effectiveSection,
            fiscalYearCode: effectiveFy,
            companyId: targetComp.id,
            companyName: targetComp.name,
            startedAt: runtimeState.startedAt,
            finishedAt: new Date().toISOString(),
            initiatedBy,
            success: true,
            skippedUnchangedBotSend: skipDuplicateBotSend,
            counts: { ...runtimeState.counts },
            cacheStats: { ...runtimeState.cacheStats },
            sectionStatuses: cloneSectionStatuses(runtimeState.sectionStatuses),
            tableAudit,
            backupInfo: pureSayanBackupInfo ? {
                backupKind: 'pure_sayan',
                fileName: pureSayanBackupInfo.fileName,
                sizeMb: pureSayanBackupInfo.sizeMb,
                compressionRatioPercent: pureSayanBackupInfo.compressionRatioPercent,
                tablesCount: pureSayanBackupInfo.tablesCount,
                totalRows: pureSayanBackupInfo.totalRows,
                completenessPercent: pureSayanBackupInfo.completenessPercent,
                checksumSha256: pureSayanBackupInfo.checksumSha256,
                botDispatchStatus: pureSayanBackupInfo.botDispatchStatus
            } : null,
            delkamBackupInfo: delkamBackupInfo ? {
                backupKind: 'delkam_erp',
                fileName: delkamBackupInfo.fileName,
                sizeMb: delkamBackupInfo.sizeMb,
                compressionRatioPercent: delkamBackupInfo.compressionRatioPercent,
                checksumSha256: delkamBackupInfo.checksumSha256,
                botDispatchStatus: delkamBackupInfo.botDispatchStatus
            } : null
        };

        const freshDb = getDb();
        saveMirrorConfig(freshDb, {
            watermarks: nextWatermarks,
            lastRunSummary: summary
        }, getErpCompaniesList);

        runtimeState.progressPercent = 100;
        runtimeState.currentSection = null;
        runtimeState.phase = skipDuplicateBotSend
            ? `بررسی سریع کامل شد — هیچ تغییری نسبت به بکاپ قبلی یافت نشد ✅`
            : isAllSections
            ? `عملیات ۱۰۰ درصدی با موفقیت کامل پایان یافت (پوشش داده‌ها: ${runtimeState.counts.completenessPercent}%) ✅`
            : `بخش [${effectiveSection}] با موفقیت کامل اجرا و ذخیره شد ✅`;
        runtimeState.finishedAt = summary.finishedAt;
        pushRuntimeLog(`اتمام کامل عملیات [${mode}${isAllSections ? '' : ` / بخش: ${effectiveSection}`}] — پوشش تاییدشده جداول سایان: ${runtimeState.counts.completenessPercent}%`);

        return {
            success: true,
            summary,
            backupInfo: pureSayanBackupInfo,
            delkamBackupInfo,
            skippedUnchangedBotSend: skipDuplicateBotSend
        };
    } catch (err) {
        runtimeState.error = err?.message || 'خطای ناشناخته در همگام‌سازی سایان';
        if (runtimeState.currentSection) {
            setSectionStatus(runtimeState.currentSection, 'error', '', runtimeState.error);
        }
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

export const stopSayanMirrorScheduler = () => {
    if (activeDailyCronJob) {
        try { activeDailyCronJob.stop(); } catch (_) {}
        activeDailyCronJob = null;
    }
    if (activeIntervalTimer) {
        clearInterval(activeIntervalTimer);
        activeIntervalTimer = null;
    }
    if (activeAutoBackupCronJob) {
        try { activeAutoBackupCronJob.stop(); } catch (_) {}
        activeAutoBackupCronJob = null;
    }
    if (activeAutoBackupIntervalTimer) {
        clearInterval(activeAutoBackupIntervalTimer);
        activeAutoBackupIntervalTimer = null;
    }
};

export const setupSayanMirrorScheduler = (deps = null) => {
    if (deps) schedulerDeps = deps;
    stopSayanMirrorScheduler();
    if (!schedulerDeps) return;

    const db = getDb();
    const config = getMirrorConfig(db, schedulerDeps.getErpCompaniesList);

    // 1. Automatic Daily Conversion Sync Scheduler (config.enabled)
    if (config.enabled) {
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
                        onlySendIfChanged: Boolean(liveCfg.autoSendOnlyIfChanged),
                        initiatedBy: 'زمان‌بند خودکار روزانه',
                        deps: schedulerDeps
                    }).catch((err) => {
                        console.error('[SayanMirror Scheduler] Daily sync error:', err.message);
                    });
                },
                { timezone: 'Asia/Tehran' }
            );
            console.log(`>>> [SayanMirror Scheduler] ENABLED — Daily auto-sync at ${config.dailySyncTime} (Asia/Tehran) for «${config.targetCompanyName}».`);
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
                    sendBackupOverride: false,
                    initiatedBy: `زمان‌بند دوره‌ای (${liveCfg.syncIntervalHours} ساعته)`,
                    deps: schedulerDeps
                }).catch((err) => {
                    console.error('[SayanMirror Scheduler] Interval sync error:', err.message);
                });
            }, ms);
            console.log(`>>> [SayanMirror Scheduler] Periodic incremental sync every ${config.syncIntervalHours}h also active.`);
        }
    } else {
        console.log('>>> [SayanMirror Scheduler] Auto daily conversion sync is OFF.');
    }

    // 2. Dedicated Independent Automatic Bot-Send Backup Scheduler (config.autoSendBackupToBots)
    if (config.autoSendBackupToBots) {
        const [bhh, bmm] = sanitizeDailyTime(config.autoSendBackupTime || '23:30').split(':').map((n) => parseInt(n, 10));
        const backupCronExpr = `${bmm} ${bhh} * * *`;
        try {
            activeAutoBackupCronJob = cron.schedule(
                backupCronExpr,
                () => {
                    const liveDb = getDb();
                    const liveCfg = getMirrorConfig(liveDb, schedulerDeps.getErpCompaniesList);
                    if (!liveCfg.autoSendBackupToBots) return;
                    console.log(`>>> [SayanMirror AutoBotBackup] Running scheduled smart-cached full Sayan backup dispatch at ${liveCfg.autoSendBackupTime}...`);
                    runSayanMirrorSync({
                        mode: 'pure_sayan_backup',
                        companyId: liveCfg.targetCompanyId,
                        fiscalYearCode: liveCfg.fiscalYearCode || 'ALL',
                        sendBackupOverride: true,
                        onlySendIfChanged: Boolean(liveCfg.autoSendOnlyIfChanged),
                        initiatedBy: 'ارسال خودکار روزانه بکاپ به بات',
                        deps: schedulerDeps
                    }).catch((err) => {
                        console.error('[SayanMirror AutoBotBackup] Daily cron error:', err.message);
                    });
                },
                { timezone: 'Asia/Tehran' }
            );
            console.log(`>>> [SayanMirror AutoBotBackup] ENABLED — Daily smart backup to bots at ${config.autoSendBackupTime || '23:30'} (Asia/Tehran).`);
        } catch (err) {
            console.error('[SayanMirror AutoBotBackup] Failed to schedule daily backup cron:', err.message);
        }

        if (config.autoSendIntervalHours > 0) {
            const bMs = config.autoSendIntervalHours * 60 * 60 * 1000;
            activeAutoBackupIntervalTimer = setInterval(() => {
                const liveDb = getDb();
                const liveCfg = getMirrorConfig(liveDb, schedulerDeps.getErpCompaniesList);
                if (!liveCfg.autoSendBackupToBots) return;
                runSayanMirrorSync({
                    mode: 'pure_sayan_backup',
                    companyId: liveCfg.targetCompanyId,
                    fiscalYearCode: liveCfg.fiscalYearCode || 'ALL',
                    sendBackupOverride: true,
                    onlySendIfChanged: Boolean(liveCfg.autoSendOnlyIfChanged),
                    initiatedBy: `ارسال دوره‌ای بکاپ به بات (هر ${liveCfg.autoSendIntervalHours} ساعت)`,
                    deps: schedulerDeps
                }).catch((err) => {
                    console.error('[SayanMirror AutoBotBackup] Interval error:', err.message);
                });
            }, bMs);
            console.log(`>>> [SayanMirror AutoBotBackup] Periodic bot backup every ${config.autoSendIntervalHours}h also active.`);
        }
    } else {
        console.log('>>> [SayanMirror AutoBotBackup] Dedicated automatic bot backup schedule is OFF.');
    }
};

export { SAYAN_FULL_TABLE_CATALOG };
