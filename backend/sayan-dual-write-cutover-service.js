import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getDb, saveDb } from './db-manager.js';
import { executeSayanQuery } from './sayan-order-automation.js';
import * as utils from './utils.js';

/**
 * Sayan <-> Delkam Dual-Write Outbox, Daily 4-Pillar Auto-Reconciliation & Cutover Bug Tracker
 *
 * Architecture:
 * 1. Single-Entry in Delkam: Staff enter all documents (Accounting, Treasury, Production/Warehouse, Trade) in Delkam.
 * 2. Persistent Outbox Queue: Newly created non-mirror documents are immediately committed to Delkam PostgreSQL
 *    and asynchronously enqueued with a deterministic Idempotency Key (`DLK-<MOD>-<DOCID>`).
 * 3. Safe Sayan Writers:
 *      - Accounting (`ACT_TBL_008` / `ACT_TBL_009`): Defaults to DRAFT (`موقت`, Field_009=0) so accountants verify before finalizing.
 *      - Production & Warehouse (`STR_TBL_010` / `STR_TBL_011` / `STR_TBL_013`): Receipts, issues, transfers & sales remittances.
 *      - Treasury & Cheques (`BUR_TBL_008` / `BUR_TBL_009` / `BUR_TBL_012`): Cash, bank wires, and cheques.
 *      - Trade (`STR_TBL_010` / `STR_TBL_011` / `STR_TBL_013` / `STR_TBL_029`): Sales/purchase invoices & returns.
 * 4. 4-Pillar Daily Auto-Reconciliation & Cutover Bug Tracker:
 *      - Compares Delkam vs. Sayan across Accounting, Warehouse/Labels, Treasury/Cheques, and Trade.
 *      - Automatically creates/updates structured bug tickets on sync failures or reconciliation variances.
 */

const VALID_MODULE_MODES = new Set(['dual_write', 'dry_run', 'delkam_only']);
const VALID_VOUCHER_MODES = new Set(['DRAFT', 'FINALIZED']);
const MAX_QUEUE_ITEMS = 2500;
const MAX_BUG_TICKETS = 500;
const MAX_RECON_HISTORY = 30;

export const DEFAULT_CUTOVER_DUAL_WRITE_CONFIG = {
  enabled: false,
  fiscalYearCode: '4', // Default Sayan FY 4 = 1405
  accountingVoucherMode: 'DRAFT', // 'DRAFT' (موقت) | 'FINALIZED' (قطعی)
  modules: {
    accounting: 'dual_write',
    treasury: 'dual_write',
    production_warehouse: 'dual_write',
    trade: 'dual_write'
  },
  autoProcessSeconds: 20,
  autoReconcileTime: '22:30',
  zeroVarianceTargetDays: 7
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'sayan-cutover-outbox.json');

let storeCache = null;
let processorTimer = null;
let isProcessingQueue = false;

const sqlEscape = (val) => String(val ?? '').replace(/'/g, "''").replace(/\0/g, '').trim();
const safeNum = (val, fallback = 0) => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

const formatTodayJalali = () => {
  try {
    if (typeof utils.getTodayJalali === 'function') return utils.getTodayJalali();
  } catch {}
  return new Date().toISOString().slice(0, 10);
};

const jalaliOrIsoToSqlDate = (dateJalali) => {
  try {
    if (typeof utils.jalaliToGregorian === 'function' && dateJalali && /^\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}$/.test(String(dateJalali).trim())) {
      const parts = String(dateJalali).trim().split(/[\/\-]/).map(Number);
      const g = utils.jalaliToGregorian(parts[0], parts[1], parts[2]);
      if (g && g.gy && g.gm && g.gd) {
        return `${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')} 12:00:00.000`;
      }
    }
  } catch {}
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} 12:00:00.000`;
};

const loadStore = () => {
  if (storeCache) return storeCache;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      storeCache = {
        configByCompany: parsed.configByCompany || {},
        queue: Array.isArray(parsed.queue) ? parsed.queue : [],
        bugs: Array.isArray(parsed.bugs) ? parsed.bugs : [],
        reconciliations: Array.isArray(parsed.reconciliations) ? parsed.reconciliations : []
      };
      return storeCache;
    }
  } catch (err) {
    console.warn('[SayanCutover] Store load warning:', err?.message);
  }
  storeCache = {
    configByCompany: {},
    queue: [],
    bugs: [],
    reconciliations: []
  };
  return storeCache;
};

const persistStore = () => {
  const s = loadStore();
  if (s.queue.length > MAX_QUEUE_ITEMS) s.queue = s.queue.slice(-MAX_QUEUE_ITEMS);
  if (s.bugs.length > MAX_BUG_TICKETS) s.bugs = s.bugs.slice(-MAX_BUG_TICKETS);
  if (s.reconciliations.length > MAX_RECON_HISTORY) s.reconciliations = s.reconciliations.slice(-MAX_RECON_HISTORY);
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  } catch (err) {
    console.error('[SayanCutover] Store persist error:', err?.message);
  }
};

export const getCutoverConfig = (companyId = 'default') => {
  const s = loadStore();
  const key = String(companyId || 'default').trim() || 'default';
  const saved = s.configByCompany[key] || {};
  return {
    ...DEFAULT_CUTOVER_DUAL_WRITE_CONFIG,
    ...saved,
    modules: {
      ...DEFAULT_CUTOVER_DUAL_WRITE_CONFIG.modules,
      ...(saved.modules || {})
    }
  };
};

export const saveCutoverConfig = (companyId = 'default', patch = {}) => {
  const s = loadStore();
  const key = String(companyId || 'default').trim() || 'default';
  const prev = getCutoverConfig(key);
  const nextModules = { ...prev.modules };
  if (patch.modules && typeof patch.modules === 'object') {
    for (const mKey of ['accounting', 'treasury', 'production_warehouse', 'trade']) {
      if (patch.modules[mKey] && VALID_MODULE_MODES.has(patch.modules[mKey])) {
        nextModules[mKey] = patch.modules[mKey];
      }
    }
  }
  const fyClean = patch.fiscalYearCode !== undefined
    ? String(patch.fiscalYearCode || '4').replace(/[^0-9]/g, '').slice(0, 4) || '4'
    : prev.fiscalYearCode;

  const next = {
    ...prev,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    fiscalYearCode: fyClean,
    accountingVoucherMode: VALID_VOUCHER_MODES.has(patch.accountingVoucherMode || patch.accountingSayanStatus)
      ? (patch.accountingVoucherMode || patch.accountingSayanStatus)
      : prev.accountingVoucherMode,
    modules: nextModules,
    autoProcessSeconds: patch.autoProcessSeconds !== undefined
      ? Math.max(5, Math.min(300, Math.floor(safeNum(patch.autoProcessSeconds, 20))))
      : prev.autoProcessSeconds,
    autoReconcileTime: patch.autoReconcileTime !== undefined
      ? String(patch.autoReconcileTime || '22:30').trim().slice(0, 10)
      : prev.autoReconcileTime,
    zeroVarianceTargetDays: patch.zeroVarianceTargetDays !== undefined
      ? Math.max(1, Math.min(30, Math.floor(safeNum(patch.zeroVarianceTargetDays, 7))))
      : prev.zeroVarianceTargetDays
  };
  s.configByCompany[key] = next;
  persistStore();
  return next;
};

/**
 * Automatically log or update a Cutover Bug Ticket when an outbox item fails or reconciliation finds variance
 */
export const upsertCutoverBug = ({
  companyId,
  dedupeKey,
  source = 'OUTBOX_FAILURE', // 'OUTBOX_FAILURE' | 'RECONCILIATION_DIFF'
  module = 'accounting',
  docNo = '',
  title = '',
  details = '',
  severity = 'HIGH',
  createdBy = 'سیستم پایش سوییچ'
}) => {
  const s = loadStore();
  const existing = s.bugs.find((b) => b.companyId === companyId && b.dedupeKey === dedupeKey && b.status !== 'FIXED');
  const nowIso = new Date().toISOString();
  if (existing) {
    existing.occurrences = (existing.occurrences || 1) + 1;
    existing.details = details || existing.details;
    existing.updatedAt = nowIso;
    persistStore();
    return existing;
  }
  const ticket = {
    id: `bug_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    companyId: String(companyId || 'default'),
    dedupeKey,
    source,
    module,
    docNo: String(docNo || ''),
    title: String(title || 'خطای همگام‌سازی سایان'),
    details: String(details || ''),
    severity,
    status: 'OPEN', // 'OPEN' | 'INVESTIGATING' | 'FIXED'
    occurrences: 1,
    resolutionNote: '',
    createdBy,
    createdDateJalali: formatTodayJalali(),
    createdAt: nowIso,
    updatedAt: nowIso
  };
  s.bugs.unshift(ticket);
  persistStore();
  return ticket;
};

export const updateCutoverBugStatus = (bugId, status, resolutionNote = '') => {
  const s = loadStore();
  const validStatuses = new Set(['OPEN', 'INVESTIGATING', 'FIXED']);
  if (!validStatuses.has(status)) throw new Error('وضعیت باگ نامعتبر است.');
  const bug = s.bugs.find((b) => b.id === bugId);
  if (!bug) throw new Error('گزارش باگ مورد نظر یافت نشد.');
  bug.status = status;
  if (resolutionNote !== undefined) bug.resolutionNote = String(resolutionNote || '').trim().slice(0, 500);
  bug.updatedAt = new Date().toISOString();
  persistStore();
  return bug;
};

/**
 * Enqueue a single Delkam document into the persistent Sayan Outbox Queue (strictly idempotent)
 */
export const enqueueDocumentForSayan = ({
  companyId,
  module,
  docType,
  docId,
  docNo,
  payload,
  modeOverride = null,
  createdBy = 'کاربر سیستم'
}) => {
  const s = loadStore();
  const cid = String(companyId || 'default');
  const cfg = getCutoverConfig(cid);
  const modKey = ['accounting', 'treasury', 'production_warehouse', 'trade'].includes(module) ? module : 'accounting';
  const effectiveMode = modeOverride || cfg.modules[modKey] || 'delkam_only';

  if (!modeOverride && (!cfg.enabled || effectiveMode === 'delkam_only')) {
    return { enqueued: false, skipped: true, reason: 'حالت ارسال همزمان برای این ماژول غیرفعال است.' };
  }

  const cleanDocId = String(docId || '').trim();
  if (!cleanDocId) return { enqueued: false, skipped: true, reason: 'شناسه سند نامعتبر است.' };

  // Never re-push historical documents imported FROM Sayan!
  if (
    cleanDocId.includes('_sayan_') ||
    String(payload?.source || '').toUpperCase() === 'SAYAN_MIRROR' ||
    String(payload?.createdBy || '').toUpperCase() === 'SAYAN_MIRROR' ||
    String(payload?.sourceModule || '').toUpperCase() === 'SAYAN_MIRROR'
  ) {
    return { enqueued: false, skipped: true, reason: 'سند وارداتی از سایان در صف ارسال مجدد قرار نمی‌گیرد.' };
  }

  const idempotencyKey = `DLK-${modKey.slice(0, 3).toUpperCase()}-${cleanDocId.replace(/[^A-Za-z0-9_-]/g, '').slice(-28)}`;
  const existing = s.queue.find((q) => q.companyId === cid && q.idempotencyKey === idempotencyKey);
  if (existing) {
    if (!modeOverride && existing.status !== 'FAILED') {
      return { enqueued: false, duplicate: true, item: existing };
    }
    if (existing.status === 'SYNCED' || existing.status === 'SKIPPED_MANUAL') {
      return { enqueued: false, duplicate: true, item: existing };
    }
    // Update payload if previously failed or explicitly overridden and re-queue
    existing.payload = payload;
    existing.status = 'PENDING';
    existing.mode = effectiveMode;
    existing.updatedAt = new Date().toISOString();
    persistStore();
    return { enqueued: true, updated: true, item: existing };
  }

  const item = {
    id: `out_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    companyId: cid,
    module: modKey,
    docType: String(docType || ''),
    docId: cleanDocId,
    docNo: String(docNo || cleanDocId),
    idempotencyKey,
    mode: effectiveMode, // 'dual_write' | 'dry_run'
    fiscalYearCode: cfg.fiscalYearCode || '4',
    sayanVoucherMode: cfg.accountingVoucherMode || 'DRAFT',
    payload,
    status: 'PENDING', // 'PENDING' | 'PROCESSING' | 'SYNCED' | 'FAILED' | 'DRY_RUN_OK' | 'SKIPPED_MANUAL'
    sayanDocNo: null,
    sayanArchiveCode: null,
    dryRunPreview: null,
    attempts: 0,
    maxAttempts: 5,
    lastError: null,
    nextRetryAt: null,
    createdBy: String(createdBy || 'کاربر سیستم'),
    createdDateJalali: formatTodayJalali(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    syncedAt: null
  };

  s.queue.unshift(item);
  persistStore();
  return { enqueued: true, item };
};

/**
 * Automatic diff hook called after `/api/industrial-erp/save-state` commits a company state:
 * Detects newly created non-mirror documents across all 4 ERP modules and enqueues them automatically.
 */
export const detectAndEnqueueNewErpDocuments = ({ companyId, prevState, nextState, actorName = 'کاربر سیستم' }) => {
  const cfg = getCutoverConfig(companyId);
  if (!cfg.enabled) return { enqueuedCount: 0, items: [] };

  const enqueuedItems = [];
  const collectNew = (prevArr, nextArr) => {
    const prevIds = new Set((Array.isArray(prevArr) ? prevArr : []).map((x) => String(x?.id || '')));
    return (Array.isArray(nextArr) ? nextArr : []).filter((x) => x && x.id && !prevIds.has(String(x.id)));
  };

  // 1. Accounting Vouchers
  if (cfg.modules.accounting !== 'delkam_only') {
    for (const v of collectNew(prevState?.vouchers, nextState?.vouchers)) {
      const res = enqueueDocumentForSayan({
        companyId,
        module: 'accounting',
        docType: v.type || 'GENERAL',
        docId: v.id,
        docNo: String(v.voucherNo || v.id),
        payload: v,
        createdBy: v.createdBy || actorName
      });
      if (res.enqueued) enqueuedItems.push(res.item);
    }
  }

  // 2. Treasury & Cheques
  if (cfg.modules.treasury !== 'delkam_only') {
    for (const td of collectNew(prevState?.treasuryDocs, nextState?.treasuryDocs)) {
      const res = enqueueDocumentForSayan({
        companyId,
        module: 'treasury',
        docType: td.docType || 'RECEIPT_CASH',
        docId: td.id,
        docNo: td.docNo || td.chequeSerial || td.id,
        payload: td,
        createdBy: actorName
      });
      if (res.enqueued) enqueuedItems.push(res.item);
    }
  }

  // 3. Production & Warehouse Documents
  if (cfg.modules.production_warehouse !== 'delkam_only') {
    for (const wd of collectNew(prevState?.warehouseDocuments, nextState?.warehouseDocuments)) {
      const res = enqueueDocumentForSayan({
        companyId,
        module: 'production_warehouse',
        docType: wd.docType || 'RECEIPT_PRODUCTION',
        docId: wd.id,
        docNo: wd.docNo || wd.id,
        payload: wd,
        createdBy: wd.createdBy || actorName
      });
      if (res.enqueued) enqueuedItems.push(res.item);
    }
  }

  // 4. Commercial Trade Invoices
  if (cfg.modules.trade !== 'delkam_only') {
    for (const tr of collectNew(prevState?.tradeDocs, nextState?.tradeDocs)) {
      const res = enqueueDocumentForSayan({
        companyId,
        module: 'trade',
        docType: tr.docType || tr.type || 'SALES',
        docId: tr.id,
        docNo: tr.docNo || tr.id,
        payload: tr,
        createdBy: tr.createdBy || actorName
      });
      if (res.enqueued) enqueuedItems.push(res.item);
    }
  }

  return { enqueuedCount: enqueuedItems.length, items: enqueuedItems };
};

// ============================================================================
// SAYAN SQL WRITERS (STRICT IDEMPOTENCY + BALANCED VALIDATION + DRY-RUN SUPPORT)
// ============================================================================

const resolveSayanActiveUserGuid = async () => {
  try {
    const rows = await executeSayanQuery(
      `SELECT TOP 1 Field_013 AS UserGuid FROM ACT_TBL_008 WITH (NOLOCK) WHERE Field_013 IS NOT NULL AND LEN(RTRIM(LTRIM(CAST(Field_013 AS NVARCHAR(64))))) > 10 ORDER BY CAST(Field_001 AS BIGINT) DESC`,
      12000
    );
    if (Array.isArray(rows) && rows[0]?.UserGuid) return String(rows[0].UserGuid).trim();
  } catch {}
  return '00000000-0000-0000-0000-000000000000';
};

const writeAccountingVoucherToSayan = async (item, { dryRun = false } = {}) => {
  const v = item.payload || {};
  const lines = Array.isArray(v.lines) ? v.lines : [];
  if (lines.length < 2) {
    throw new Error('سند حسابداری باید حداقل ۲ آرتیکل داشته باشد.');
  }

  let totalDebit = 0;
  let totalCredit = 0;
  const normalizedLines = lines.map((l, idx) => {
    const debit = Math.max(0, Math.round(safeNum(l.debit, 0)));
    const credit = Math.max(0, Math.round(safeNum(l.credit, 0)));
    totalDebit += debit;
    totalCredit += credit;
    const rawCode = String(l.accountCode || '').replace(/[^0-9]/g, '');
    if (!rawCode) {
      throw new Error(`ردیف ${idx + 1} سند فاقد کد حساب معین معتبر است.`);
    }
    // Sayan splits 5-level code into Group (1 digit), Kol (2-3 digits), Moein (remaining)
    const grp = rawCode.slice(0, 1) || '1';
    const kol = rawCode.length >= 3 ? rawCode.slice(0, 3) : rawCode;
    const moein = rawCode.length > 3 ? rawCode.slice(3) : rawCode;
    const tafCode = String(l.tafziliCode || '').replace(/[^0-9A-Za-z_-]/g, '');
    const ccCode = String(l.costCenterCode || '').replace(/[^0-9A-Za-z_-]/g, '');
    const tafExpr = [tafCode ? `11:${tafCode}` : '', ccCode ? `16:${ccCode}` : ''].filter(Boolean).join('-');
    const tafLabel = [l.tafziliName ? `تفصیلی: ${l.tafziliName}` : '', l.costCenterName ? `مرکز هزینه: ${l.costCenterName}` : ''].filter(Boolean).join(' | ');
    return {
      seq: idx + 1,
      grp,
      kol,
      moein,
      debit,
      credit,
      desc: sqlEscape(l.description || v.description || `سند دلکام #${v.voucherNo || ''}`).slice(0, 240),
      trackingNo: sqlEscape(l.trackingNo || ''),
      tafExpr: sqlEscape(tafExpr).slice(0, 120),
      tafLabel: sqlEscape(tafLabel).slice(0, 200)
    };
  });

  if (Math.abs(totalDebit - totalCredit) > 1 || totalDebit <= 0) {
    throw new Error(`سند تراز نیست (جمع بدهکار: ${totalDebit.toLocaleString('fa-IR')} | جمع بستانکار: ${totalCredit.toLocaleString('fa-IR')}).`);
  }

  const fy = sqlEscape(item.fiscalYearCode || '4');
  const refKey = sqlEscape(item.idempotencyKey);
  const statusFlag = item.sayanVoucherMode === 'FINALIZED' ? 1 : 0; // 0 = موقت (Draft), 1 = قطعی
  const docDateTime = jalaliOrIsoToSqlDate(v.dateJalali);

  const preview = {
    targetTables: ['ACT_TBL_008', 'ACT_TBL_009'],
    fiscalYearCode: fy,
    sayanStatus: statusFlag === 0 ? 'موقت (Draft)' : 'قطعی (Finalized)',
    totalDebit,
    totalCredit,
    linesCount: normalizedLines.length,
    idempotencyKey: refKey
  };

  if (dryRun) {
    return { dryRun: true, preview };
  }

  // Strict idempotency pre-check in ACT_TBL_009
  const existingRows = await executeSayanQuery(
    `SELECT TOP 1 Field_004 AS ExistingDocNo FROM ACT_TBL_009 WITH (NOLOCK) WHERE Field_003 = '${fy}' AND Field_012 = N'${refKey}'`,
    15000
  );
  if (Array.isArray(existingRows) && existingRows[0]?.ExistingDocNo) {
    return {
      alreadyExisted: true,
      sayanDocNo: String(existingRows[0].ExistingDocNo),
      sayanArchiveCode: String(existingRows[0].ExistingDocNo),
      preview
    };
  }

  const userGuid = sqlEscape(await resolveSayanActiveUserGuid());
  const maxRes = await executeSayanQuery(
    `SELECT ISNULL(MAX(CAST(Field_005 AS BIGINT)), 0) + 1 AS NextActNo FROM ACT_TBL_008 WITH (NOLOCK) WHERE Field_004 = '${fy}'`,
    15000
  );
  const nextActNo = Number(maxRes?.[0]?.NextActNo || 1);
  const headerDesc = sqlEscape(`[دلکام #${v.voucherNo || ''}] ${v.description || ''}`).slice(0, 240);
  const nowSql = jalaliOrIsoToSqlDate(null);

  // Insert ACT_TBL_008 Header (Field_009: 0=موقت, 1=قطعی)
  await executeSayanQuery(
    `INSERT INTO ACT_TBL_008 (Field_004, Field_005, Field_006, Field_007, Field_008, Field_009, Field_010, Field_011, Field_012, Field_013, Field_014, Field_015, Field_017) ` +
      `VALUES ('${fy}', '${nextActNo}', '${nextActNo}', N'${refKey}', '${docDateTime}', ${statusFlag}, 0, N'${headerDesc}', 1, '${userGuid}', ${totalDebit}, ${totalCredit}, '${nowSql}')`,
    25000
  );

  // Insert ACT_TBL_009 Lines
  for (const ln of normalizedLines) {
    await executeSayanQuery(
      `INSERT INTO ACT_TBL_009 (Field_003, Field_004, Field_005, Field_006, Field_007, Field_008, Field_009, Field_010, Field_011, Field_012, Field_013, Field_015, Field_018, Field_019) ` +
        `VALUES ('${fy}', '${nextActNo}', '${ln.grp}', '${ln.kol}', '${ln.moein}', '${nextActNo}', ${ln.debit}, ${ln.credit}, N'${ln.desc}', N'${refKey}', N'${ln.trackingNo}', N'${ln.tafExpr}', N'${ln.tafLabel}', '${ln.seq}')`,
      20000
    );
  }

  return {
    sayanDocNo: String(nextActNo),
    sayanArchiveCode: String(nextActNo),
    preview
  };
};

const writeWarehouseOrTradeDocToSayan = async (item, { dryRun = false } = {}) => {
  const doc = item.payload || {};
  const isTrade = item.module === 'trade';
  const fy = Number(item.fiscalYearCode || 4) || 4;
  const subSys = isTrade ? 2 : 1; // 1=Warehouse, 2=Sales/Purchase Trade
  const docType = String(doc.docType || doc.type || item.docType || '').toUpperCase();

  // Map Delkam document type to Sayan official STR_TBL_010 OpCode
  const opCodeMap = {
    RECEIPT_PRODUCTION: '11',
    PRODUCTION_DELIVERY: '11',
    RECEIPT_PURCHASE: '1',
    ISSUE_PRODUCTION: '12',
    SALES_REMITTANCE: '23',
    INTER_WH_TRANSFER: '14',
    INTER_WH_RECEIPT: '13',
    SALES_RETURN: '21',
    SALES: '2',
    PURCHASE: '1',
    SALES_INVOICE: '2',
    PURCHASE_INVOICE: '1'
  };
  const opCode = sqlEscape(opCodeMap[docType] || (isTrade ? '2' : '11'));
  const whCode = sqlEscape(String(doc.sourceWarehouseId || doc.targetWarehouseId || doc.warehouseId || '11').replace(/^wh_sayan_/, '')) || '11';
  const partyCode = sqlEscape(String(doc.partyCode || '').replace(/[^0-9A-Za-z_-]/g, ''));
  const refKey = sqlEscape(item.idempotencyKey);
  const docDateSql = jalaliOrIsoToSqlDate(doc.dateJalali);

  const rawItems = Array.isArray(doc.docItems) && doc.docItems.length > 0
    ? doc.docItems
    : Array.isArray(doc.items)
    ? doc.items
    : [];

  if (rawItems.length === 0) {
    throw new Error('سند انبار/بازرگانی فاقد ردیف کالا است.');
  }

  const lines = rawItems.map((ln, idx) => {
    const code = sqlEscape(String(ln.itemCode || ln.code || ln.itemId || '').replace(/^itm_sayan_/, '')) || 'ITEM';
    const qty = Math.max(0.001, safeNum(ln.netWeightKg ?? ln.qty, 0));
    const unitPrice = Math.max(0, Math.round(safeNum(ln.unitPrice ?? ln.unitCostRials, 0)));
    const total = Math.max(0, Math.round(safeNum(ln.lineTotal ?? ln.totalCostRials, qty * unitPrice)));
    const note = sqlEscape(ln.description || ln.itemName || '').slice(0, 180);
    return { rowNo: idx + 1, code, qty, unitPrice, total, note };
  });

  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const discount = Math.max(0, Math.round(safeNum(doc.discountAmount, 0)));
  const vat = Math.max(0, Math.round(safeNum(doc.taxAmount, 0)));
  const grandTotal = Math.max(0, Math.round(safeNum(doc.netTotalAmount ?? doc.totalCostRials, subtotal - discount + vat)));

  const preview = {
    targetTables: isTrade ? ['STR_TBL_010', 'STR_TBL_011', 'STR_TBL_013', 'STR_TBL_029'] : ['STR_TBL_010', 'STR_TBL_011', 'STR_TBL_013'],
    fiscalYearCode: fy,
    subSys,
    opCode,
    warehouseCode: whCode,
    partyCode,
    linesCount: lines.length,
    grandTotal,
    idempotencyKey: refKey
  };

  if (dryRun) {
    return { dryRun: true, preview };
  }

  // Strict idempotency check in STR_TBL_010.Field_017
  const existing = await executeSayanQuery(
    `SELECT TOP 1 Field_005 AS ArchNo, Field_006 AS DocNo FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fy} AND Field_018 = ${subSys} AND Field_017 LIKE N'%${refKey}%'`,
    15000
  );
  if (Array.isArray(existing) && existing[0]?.ArchNo) {
    return {
      alreadyExisted: true,
      sayanDocNo: String(existing[0].DocNo || existing[0].ArchNo),
      sayanArchiveCode: String(existing[0].ArchNo),
      preview
    };
  }

  const [archRes, docRes] = await Promise.all([
    executeSayanQuery(`SELECT ISNULL(MAX(Field_005), 0) + 1 AS NextArch FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fy} AND Field_018 = ${subSys}`, 15000),
    executeSayanQuery(`SELECT ISNULL(MAX(Field_006), 0) + 1 AS NextDoc FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${fy} AND RTRIM(LTRIM(Field_009)) = N'${opCode}' AND Field_018 = ${subSys}`, 15000)
  ]);
  const nextArch = Number(archRes?.[0]?.NextArch || 1);
  const nextDoc = Number(docRes?.[0]?.NextDoc || 1);
  const userGuid = sqlEscape(await resolveSayanActiveUserGuid());
  const headerNote = sqlEscape(`[${refKey}] ${doc.notes || ''}`).slice(0, 220);

  await executeSayanQuery(
    `INSERT INTO STR_TBL_010 (Field_004, Field_005, Field_006, Field_008, Field_009, Field_010, Field_011, Field_015, Field_016, Field_017, Field_018, Field_019, Field_020, Field_021, Field_024, Field_025, Field_026, Field_029, Field_036, Field_037, Field_040) ` +
      `VALUES (${fy}, ${nextArch}, ${nextDoc}, CAST('${docDateSql}' AS DATETIME), N'${opCode}', ${partyCode ? `N'${partyCode}'` : 'NULL'}, N'${whCode}', 0, 1, N'${headerNote}', ${subSys}, 0, N'${userGuid}', 0, ${discount}, ${vat}, ${subtotal}, N'${headerNote}', GETDATE(), ${grandTotal}, ${grandTotal})`,
    25000
  );

  for (const ln of lines) {
    await executeSayanQuery(
      `INSERT INTO STR_TBL_011 (Field_003, Field_004, Field_005, Field_006, Field_007, Field_009, Field_010, Field_011, Field_012, Field_013, Field_024, Field_025, Field_031, Field_034, Field_035) ` +
        `VALUES (${fy}, ${nextArch}, N'${ln.code}', ${ln.qty}, ${ln.total}, ${ln.unitPrice}, N'${refKey}', N'', ${subSys}, ${partyCode ? `N'${partyCode}'` : 'NULL'}, 1, 0, N'${ln.note}', ${ln.rowNo}, 0)`,
      20000
    );
  }

  return {
    sayanDocNo: String(nextDoc),
    sayanArchiveCode: String(nextArch),
    preview
  };
};

const writeTreasuryDocToSayan = async (item, { dryRun = false } = {}) => {
  const td = item.payload || {};
  const fy = Number(item.fiscalYearCode || 4) || 4;
  const amount = Math.round(safeNum(td.amountRials, 0));
  if (amount <= 0) throw new Error('مبلغ سند خزانه باید بزرگ‌تر از صفر باشد.');

  const docType = String(td.docType || item.docType || 'RECEIPT_CASH').toUpperCase();
  const isPayment = docType.includes('PAYMENT');
  const burOpCode = isPayment ? '21' : '11'; // 11=دریافت, 21=پرداخت
  const rowKind = docType.includes('CHEQUE') ? '12' : docType.includes('WIRE') || docType.includes('POS') ? '13' : '11';
  const partyCode = sqlEscape(String(td.partyCode || '').replace(/[^0-9A-Za-z_-]/g, '')) || '1';
  const refKey = sqlEscape(item.idempotencyKey);
  const docDateSql = jalaliOrIsoToSqlDate(td.dateJalali);

  const preview = {
    targetTables: ['BUR_TBL_008', 'BUR_TBL_009'],
    fiscalYearCode: fy,
    burOpCode,
    rowKind,
    partyCode,
    amountRials: amount,
    idempotencyKey: refKey
  };

  if (dryRun) {
    return { dryRun: true, preview };
  }

  const existing = await executeSayanQuery(
    `SELECT TOP 1 Field_005 AS ArchNo, Field_006 AS DocNo FROM BUR_TBL_008 WITH (NOLOCK) WHERE Field_004 = ${fy} AND Field_028 LIKE N'%${refKey}%'`,
    15000
  );
  if (Array.isArray(existing) && existing[0]?.ArchNo) {
    return {
      alreadyExisted: true,
      sayanDocNo: String(existing[0].DocNo || existing[0].ArchNo),
      sayanArchiveCode: String(existing[0].ArchNo),
      preview
    };
  }

  const [archRes, docRes] = await Promise.all([
    executeSayanQuery(`SELECT ISNULL(MAX(Field_005), 0) + 1 AS NextArch FROM BUR_TBL_008 WITH (NOLOCK) WHERE Field_004 = ${fy}`, 15000),
    executeSayanQuery(`SELECT ISNULL(MAX(Field_006), 0) + 1 AS NextDoc FROM BUR_TBL_008 WITH (NOLOCK) WHERE Field_004 = ${fy} AND RTRIM(LTRIM(Field_010)) = '${burOpCode}'`, 15000)
  ]);
  const nextArch = Number(archRes?.[0]?.NextArch || 1);
  const nextDoc = Number(docRes?.[0]?.NextDoc || 1);
  const userGuid = sqlEscape(await resolveSayanActiveUserGuid());
  const nowSql = jalaliOrIsoToSqlDate(null);
  const desc = sqlEscape(`[${refKey}] ${td.description || td.partyName || ''}`).slice(0, 220);

  await executeSayanQuery(
    `INSERT INTO BUR_TBL_008 (Field_004, Field_005, Field_006, Field_008, Field_010, Field_011, Field_019, Field_020, Field_021, Field_022, Field_023, Field_024, Field_025, Field_028, Field_030) ` +
      `VALUES (${fy}, ${nextArch}, ${nextDoc}, '${docDateSql}', '${burOpCode}', '${partyCode}', 0, 1, '1', '${userGuid}', 0, 0, ${amount}, N'${desc}', '${nowSql}')`,
    25000
  );

  await executeSayanQuery(
    `INSERT INTO BUR_TBL_009 (Field_003, Field_004, Field_005, Field_006, Field_008, Field_010, Field_011, Field_023, Field_024, Field_025) ` +
      `VALUES (${fy}, ${nextArch}, '${rowKind}', ${amount}, N'${desc}', '${partyCode}', '1', '${burOpCode}', '1', 1)`,
    20000
  );

  return {
    sayanDocNo: String(nextDoc),
    sayanArchiveCode: String(nextArch),
    preview
  };
};

/**
 * Process a single outbox queue item (either real dual-write or dry-run)
 */
export const processSingleOutboxItem = async (itemId, { forceDryRun = false } = {}) => {
  const s = loadStore();
  const item = s.queue.find((q) => q.id === itemId);
  if (!item) throw new Error('آیتم صف مورد نظر یافت نشد.');

  const isDryRun = forceDryRun || item.mode === 'dry_run';
  item.status = 'PROCESSING';
  item.attempts = (item.attempts || 0) + 1;
  item.updatedAt = new Date().toISOString();
  persistStore();

  try {
    let result;
    if (item.module === 'accounting') {
      result = await writeAccountingVoucherToSayan(item, { dryRun: isDryRun });
    } else if (item.module === 'treasury') {
      result = await writeTreasuryDocToSayan(item, { dryRun: isDryRun });
    } else {
      result = await writeWarehouseOrTradeDocToSayan(item, { dryRun: isDryRun });
    }

    if (isDryRun) {
      item.status = 'DRY_RUN_OK';
      item.dryRunPreview = result.preview || null;
      item.lastError = null;
    } else {
      item.status = 'SYNCED';
      item.sayanDocNo = result.sayanDocNo || null;
      item.sayanArchiveCode = result.sayanArchiveCode || null;
      item.dryRunPreview = result.preview || null;
      item.lastError = null;
      item.syncedAt = new Date().toISOString();
    }
    item.updatedAt = new Date().toISOString();
    persistStore();
    return { success: true, item };
  } catch (err) {
    const errMsg = err?.message || 'خطای نامشخص در ارسال به سایان';
    item.status = 'FAILED';
    item.lastError = errMsg;
    const backoffSec = Math.min(600, 15 * Math.pow(2, Math.min(item.attempts, 5)));
    item.nextRetryAt = new Date(Date.now() + backoffSec * 1000).toISOString();
    item.updatedAt = new Date().toISOString();
    persistStore();

    upsertCutoverBug({
      companyId: item.companyId,
      dedupeKey: `outbox_${item.idempotencyKey}`,
      source: 'OUTBOX_FAILURE',
      module: item.module,
      docNo: item.docNo,
      title: `خطا در ارسال سند #${item.docNo} (${item.module}) به سایان`,
      details: errMsg,
      severity: 'HIGH',
      createdBy: item.createdBy
    });

    return { success: false, error: errMsg, item };
  }
};

export const actOnOutboxItem = async (itemId, action) => {
  const s = loadStore();
  const item = s.queue.find((q) => q.id === itemId);
  if (!item) throw new Error('آیتم صف یافت نشد.');

  if (action === 'retry') {
    item.mode = 'dual_write';
    item.status = 'PENDING';
    item.nextRetryAt = null;
    persistStore();
    return await processSingleOutboxItem(itemId, { forceDryRun: false });
  }
  if (action === 'dry_run') {
    return await processSingleOutboxItem(itemId, { forceDryRun: true });
  }
  if (action === 'skip_manual') {
    item.status = 'SKIPPED_MANUAL';
    item.lastError = null;
    item.updatedAt = new Date().toISOString();
    persistStore();
    return { success: true, item };
  }
  throw new Error('عملیات درخواستی نامعتبر است.');
};

export const processPendingOutboxQueue = async ({ companyId = null, includeFailed = false } = {}) => {
  if (isProcessingQueue) return { processed: 0, skippedBusy: true };
  isProcessingQueue = true;
  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  try {
    const s = loadStore();
    const nowMs = Date.now();
    const candidates = s.queue.filter((q) => {
      if (companyId && q.companyId !== companyId) return false;
      if (q.status === 'PENDING') return true;
      if (includeFailed && q.status === 'FAILED') return true;
      if (q.status === 'FAILED' && q.attempts < (q.maxAttempts || 5) && q.nextRetryAt && Date.parse(q.nextRetryAt) <= nowMs) {
        return true;
      }
      return false;
    });

    for (const item of candidates.slice(0, 25)) {
      const res = await processSingleOutboxItem(item.id, { forceDryRun: item.mode === 'dry_run' });
      processed++;
      if (res.success) succeeded++;
      else failed++;
    }
  } finally {
    isProcessingQueue = false;
  }
  return { processed, succeeded, failed };
};

export const startOutboxBackgroundWorker = () => {
  if (processorTimer) return;
  processorTimer = setInterval(() => {
    processPendingOutboxQueue().catch((err) => {
      console.warn('[SayanCutover] Background outbox tick warning:', err?.message);
    });
  }, 20000);
};

// ============================================================================
// 4-PILLAR DAILY AUTO-RECONCILIATION (DELKAM vs. SAYAN)
// ============================================================================

export const runDailyReconciliation = async ({ companyId, companyName, erpState, fiscalYearCode = null }) => {
  const cfg = getCutoverConfig(companyId);
  const fy = String(fiscalYearCode || cfg.fiscalYearCode || '4').replace(/[^0-9]/g, '') || '4';

  // 1. Delkam live aggregates from authoritative ERP state
  const vouchers = Array.isArray(erpState?.vouchers) ? erpState.vouchers : [];
  let delkamDebit = 0;
  let delkamCredit = 0;
  for (const v of vouchers) {
    for (const l of Array.isArray(v.lines) ? v.lines : []) {
      delkamDebit += Math.round(safeNum(l.debit, 0));
      delkamCredit += Math.round(safeNum(l.credit, 0));
    }
  }

  const cartons = Array.isArray(erpState?.cartonLabels) ? erpState.cartonLabels : [];
  const inStockCartons = cartons.filter((c) => c.status === 'IN_STOCK' || c.status === 'RETURNED' || !c.status);
  const delkamStockKg = Number(
    (erpState?.items || []).reduce((s, it) => s + Math.max(0, safeNum(it.stockQty, 0)), 0).toFixed(2)
  );
  const delkamWhDocs = (erpState?.warehouseDocuments || []).length;

  const treasuryDocs = Array.isArray(erpState?.treasuryDocs) ? erpState.treasuryDocs : [];
  const delkamTreasuryTotal = Math.round(treasuryDocs.reduce((s, t) => s + safeNum(t.amountRials, 0), 0));

  const tradeDocs = Array.isArray(erpState?.tradeDocs) ? erpState.tradeDocs : [];
  const delkamTradeTotal = Math.round(tradeDocs.reduce((s, t) => s + safeNum(t.netTotalAmount ?? t.totalAmount, 0), 0));

  // 2. Sayan live SQL Server aggregates (read-only NOLOCK)
  const sayanStats = {
    connected: false,
    error: null,
    vouchersCount: 0,
    totalDebit: 0,
    totalCredit: 0,
    warehouseDocsCount: 0,
    totalQtyKg: 0,
    treasuryCount: 0,
    treasuryTotal: 0,
    tradeDocsCount: 0,
    tradeTotal: 0
  };

  try {
    const [actH, actL, strWh, strTr, burH] = await Promise.all([
      executeSayanQuery(`SELECT COUNT(*) AS Cnt FROM ACT_TBL_008 WITH (NOLOCK) WHERE Field_004 = '${fy}'`, 20000),
      executeSayanQuery(`SELECT ISNULL(SUM(CAST(Field_009 AS FLOAT)), 0) AS SumDeb, ISNULL(SUM(CAST(Field_010 AS FLOAT)), 0) AS SumCred FROM ACT_TBL_009 WITH (NOLOCK) WHERE Field_003 = '${fy}'`, 25000),
      executeSayanQuery(`SELECT COUNT(*) AS Cnt FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${Number(fy)} AND Field_018 = 1`, 20000),
      executeSayanQuery(`SELECT COUNT(*) AS Cnt, ISNULL(SUM(CAST(Field_037 AS FLOAT)), 0) AS SumTotal FROM STR_TBL_010 WITH (NOLOCK) WHERE Field_004 = ${Number(fy)} AND Field_018 = 2`, 20000),
      executeSayanQuery(`SELECT COUNT(*) AS Cnt, ISNULL(SUM(CAST(Field_025 AS FLOAT)), 0) AS SumAmt FROM BUR_TBL_008 WITH (NOLOCK) WHERE Field_004 = ${Number(fy)}`, 20000)
    ]);
    sayanStats.connected = true;
    sayanStats.vouchersCount = Number(actH?.[0]?.Cnt || 0);
    sayanStats.totalDebit = Math.round(safeNum(actL?.[0]?.SumDeb, 0));
    sayanStats.totalCredit = Math.round(safeNum(actL?.[0]?.SumCred, 0));
    sayanStats.warehouseDocsCount = Number(strWh?.[0]?.Cnt || 0);
    sayanStats.tradeDocsCount = Number(strTr?.[0]?.Cnt || 0);
    sayanStats.tradeTotal = Math.round(safeNum(strTr?.[0]?.SumTotal, 0));
    sayanStats.treasuryCount = Number(burH?.[0]?.Cnt || 0);
    sayanStats.treasuryTotal = Math.round(safeNum(burH?.[0]?.SumAmt, 0));
  } catch (err) {
    sayanStats.error = err?.message || 'خطا در اتصال به SQL Server سایان جهت مغایرت‌گیری';
  }

  const pillars = [
    {
      key: 'accounting',
      title: 'تراز مالی و اسناد حسابداری',
      delkamCount: vouchers.length,
      sayanCount: sayanStats.vouchersCount,
      delkamValue: delkamDebit,
      sayanValue: sayanStats.totalDebit,
      diffCount: vouchers.length - sayanStats.vouchersCount,
      diffValue: delkamDebit - sayanStats.totalDebit,
      unit: 'ریال',
      isBalanced: sayanStats.connected && Math.abs(delkamDebit - sayanStats.totalDebit) <= 10 && Math.abs(delkamCredit - sayanStats.totalCredit) <= 10
    },
    {
      key: 'production_warehouse',
      title: 'انبار، تولید و لیبل کارتن',
      delkamCount: delkamWhDocs,
      sayanCount: sayanStats.warehouseDocsCount,
      delkamValue: inStockCartons.length,
      sayanValue: delkamStockKg,
      diffCount: delkamWhDocs - sayanStats.warehouseDocsCount,
      diffValue: 0,
      unit: 'کارتن موجود / کیلوگرم',
      isBalanced: sayanStats.connected && Math.abs(delkamWhDocs - sayanStats.warehouseDocsCount) === 0
    },
    {
      key: 'treasury',
      title: 'خزانه‌داری، نقد، بانک و چک',
      delkamCount: treasuryDocs.length,
      sayanCount: sayanStats.treasuryCount,
      delkamValue: delkamTreasuryTotal,
      sayanValue: sayanStats.treasuryTotal,
      diffCount: treasuryDocs.length - sayanStats.treasuryCount,
      diffValue: delkamTreasuryTotal - sayanStats.treasuryTotal,
      unit: 'ریال',
      isBalanced: sayanStats.connected && Math.abs(delkamTreasuryTotal - sayanStats.treasuryTotal) <= 10
    },
    {
      key: 'trade',
      title: 'خرید و فروش و فاکتورها',
      delkamCount: tradeDocs.length,
      sayanCount: sayanStats.tradeDocsCount,
      delkamValue: delkamTradeTotal,
      sayanValue: sayanStats.tradeTotal,
      diffCount: tradeDocs.length - sayanStats.tradeDocsCount,
      diffValue: delkamTradeTotal - sayanStats.tradeTotal,
      unit: 'ریال',
      isBalanced: sayanStats.connected && Math.abs(delkamTradeTotal - sayanStats.tradeTotal) <= 10
    }
  ];

  const allZeroVariance = sayanStats.connected && pillars.every((p) => p.isBalanced);
  const report = {
    id: `rec_${Date.now()}`,
    companyId: String(companyId || 'default'),
    companyName: String(companyName || ''),
    fiscalYearCode: fy,
    dateJalali: formatTodayJalali(),
    createdAt: new Date().toISOString(),
    sayanConnected: sayanStats.connected,
    sayanError: sayanStats.error,
    allZeroVariance,
    pillars
  };

  const s = loadStore();
  s.reconciliations.unshift(report);
  persistStore();

  // Auto-create bug tickets for any detected variance so bugs surface immediately
  if (sayanStats.connected) {
    for (const p of pillars) {
      if (!p.isBalanced) {
        upsertCutoverBug({
          companyId,
          dedupeKey: `recon_${report.dateJalali}_${p.key}`,
          source: 'RECONCILIATION_DIFF',
          module: p.key,
          docNo: report.dateJalali,
          title: `مغایرت روزانه در «${p.title}» (${report.dateJalali})`,
          details: `تعداد دلکام: ${p.delkamCount.toLocaleString('fa-IR')} در برابر سایان: ${p.sayanCount.toLocaleString('fa-IR')} (اختلاف: ${p.diffCount}) | اختلاف مبلغ/مقدار: ${p.diffValue.toLocaleString('fa-IR')} ${p.unit}`,
          severity: Math.abs(p.diffValue) > 0 ? 'HIGH' : 'MEDIUM',
          createdBy: 'موتور مغایرت‌گیری روزانه'
        });
      }
    }
  }

  return report;
};

export const getCutoverDashboardStatus = (companyId = 'default') => {
  const s = loadStore();
  const cid = String(companyId || 'default');
  const config = getCutoverConfig(cid);
  const queue = s.queue.filter((q) => q.companyId === cid);
  const bugs = s.bugs.filter((b) => b.companyId === cid);
  const reconciliations = s.reconciliations.filter((r) => r.companyId === cid);

  // Compute consecutive zero-variance days streak
  const seenDates = new Set();
  let zeroVarianceStreakDays = 0;
  for (const r of reconciliations) {
    if (seenDates.has(r.dateJalali)) continue;
    seenDates.add(r.dateJalali);
    if (r.allZeroVariance) zeroVarianceStreakDays++;
    else break;
  }

  const stats = {
    pending: queue.filter((q) => q.status === 'PENDING' || q.status === 'PROCESSING').length,
    synced: queue.filter((q) => q.status === 'SYNCED').length,
    failed: queue.filter((q) => q.status === 'FAILED').length,
    dryRunOk: queue.filter((q) => q.status === 'DRY_RUN_OK').length,
    skippedManual: queue.filter((q) => q.status === 'SKIPPED_MANUAL').length,
    openBugs: bugs.filter((b) => b.status === 'OPEN').length,
    investigatingBugs: bugs.filter((b) => b.status === 'INVESTIGATING').length,
    fixedBugs: bugs.filter((b) => b.status === 'FIXED').length,
    zeroVarianceStreakDays,
    zeroVarianceTargetDays: config.zeroVarianceTargetDays || 7,
    readyForSayanShutoff: zeroVarianceStreakDays >= (config.zeroVarianceTargetDays || 7) && queue.filter((q) => q.status === 'FAILED').length === 0
  };

  return {
    config,
    stats,
    queue: queue.slice(0, 120),
    bugs: bugs.slice(0, 100),
    latestReconciliation: reconciliations[0] || null,
    reconciliationHistory: reconciliations.slice(0, 14)
  };
};
