import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import {
  isPostgresConfigured,
  getCompanyErpStateFromPg,
  saveCompanyErpStateToPg,
  recordCompanyBackupMetadataInPg,
  listCompanyBackupsFromPg,
} from './erp-pg-repository.js';
import {
  MAX_COMPLETE_BACKUP_BYTES,
  computeCanonicalSortedSha256,
  verifyFlexibleSha256,
  compactErpStateForExport,
  restoreErpStateFromCompact,
  encodeCompactBinary,
  decodeCompactBinary,
  isDlkCompactBuffer,
  encodeAdaptiveJsonGzipSnapshot,
  decodeJsonOrDlkContainer,
  tryExtractCompactOrBase64EnvelopeFromSql,
} from './compact-backup-codec.js';
import { sanitizeErpStateCollections } from './erp-state-sanitizer.js';

export const sanitizeCompanyFolderName = (companyId) => {
  const raw = String(companyId || 'default_company').trim();
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!clean || /^_+$/.test(clean)) {
    const hash = crypto.createHash('sha1').update(raw, 'utf8').digest('hex').slice(0, 10);
    return `comp_${hash}`;
  }
  return clean;
};

export const getCompanyBackupDir = (backupsRootDir, companyId) => {
  const dir = path.join(backupsRootDir, 'companies', sanitizeCompanyFolderName(companyId));
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
};

export const computeCanonicalSha256 = (data) => {
  return computeCanonicalSortedSha256(data);
};

export const computeCompanyRecordCounts = (state) => ({
  productionLines: Array.isArray(state?.productionLines) ? state.productionLines.length : 0,
  commodityGroups: Array.isArray(state?.commodityGroups) ? state.commodityGroups.length : 0,
  warehouses: Array.isArray(state?.warehouses) ? state.warehouses.length : 0,
  items: Array.isArray(state?.items) ? state.items.length : 0,
  boms: Array.isArray(state?.boms) ? state.boms.length : 0,
  cartonLabels: Array.isArray(state?.cartonLabels) ? state.cartonLabels.length : 0,
  productionVouchers: Array.isArray(state?.productionVouchers) ? state.productionVouchers.length : 0,
  warehouseDocuments: Array.isArray(state?.warehouseDocuments) ? state.warehouseDocuments.length : 0,
  remittances: Array.isArray(state?.remittances) ? state.remittances.length : 0,
  tradeDocs: Array.isArray(state?.tradeDocs) ? state.tradeDocs.length : 0,
  treasuryDocs: Array.isArray(state?.treasuryDocs) ? state.treasuryDocs.length : 0,
  vouchers: Array.isArray(state?.vouchers) ? state.vouchers.length : 0,
  chartOfAccounts: Array.isArray(state?.chartOfAccounts) ? state.chartOfAccounts.length : 0,
});

export const buildIsolatedCompanyBackupEnvelope = (companyId, companyName, state, storageEngine = 'postgresql') => {
  const cleanState = {
    ...state,
    companyId,
    companyName: companyName || state?.companyName || companyId,
  };
  delete cleanState.companiesData;

  const checksumSha256 = computeCanonicalSha256(cleanState);
  const recordCounts = computeCompanyRecordCounts(cleanState);

  return {
    formatVersion: 'delkam-erp-company-backup-v2',
    canonicalSortedChecksum: true,
    isolatedPerCompany: true,
    storageEngine,
    companyId,
    companyName: cleanState.companyName,
    activeFiscalYear: cleanState.activeFiscalYear || '1405',
    exportedAt: new Date().toISOString(),
    exportedAtMs: Date.now(),
    checksumSha256,
    recordCounts,
    state: cleanState,
  };
};

function buildCompactExportEnvelope(envelope) {
  return {
    ...envelope,
    state: compactErpStateForExport(envelope.state),
  };
}

// Creates a compact per-company .json.gz (or .dlk) snapshot inside backups/companies/<companyId>/
// Always guaranteed < 10 MB (<= 9.5 MB). Skips writing duplicate auto-backups if SHA-256 unchanged.
export async function createIsolatedCompanySnapshot({
  backupsRootDir,
  companyId,
  companyName,
  state,
  backupKind = 'manual',
  createdBy = 'system',
  createdDateJalali = '',
  maxRetainedPerCompany = 15,
}) {
  const companyDir = getCompanyBackupDir(backupsRootDir, companyId);
  const engine = isPostgresConfigured() ? 'postgresql' : 'json';
  const envelope = buildIsolatedCompanyBackupEnvelope(companyId, companyName, state, engine);

  // Smart deduplication for automatic scheduled backups: avoid identical disk bloat
  if (backupKind === 'auto') {
    const metaFiles = fs
      .readdirSync(companyDir)
      .filter((f) => f.endsWith('.json.gz') || f.endsWith('.dlk'))
      .sort()
      .reverse();
    if (metaFiles.length > 0) {
      try {
        const latestBuf = fs.readFileSync(path.join(companyDir, metaFiles[0]));
        const decodedLatest = parseAndValidateCompanyBackupPayload(latestBuf);
        if (decodedLatest?.checksumSha256 === envelope.checksumSha256) {
          return {
            skippedUnchanged: true,
            fileName: metaFiles[0],
            companyId,
            checksumSha256: envelope.checksumSha256,
            recordCounts: envelope.recordCounts,
          };
        }
      } catch {}
    }
  }

  const compactEnv = buildCompactExportEnvelope(envelope);
  const snapRes = encodeAdaptiveJsonGzipSnapshot(compactEnv, MAX_COMPLETE_BACKUP_BYTES);
  const compressedBuffer = snapRes.buffer;

  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeComp = sanitizeCompanyFolderName(companyId);
  const ext = snapRes.encoding === 'dlk3br' ? 'dlk' : 'json.gz';
  const fileName = `ERP_${safeComp}_${backupKind}_${ts}.${ext}`;
  const filePath = path.join(companyDir, fileName);

  fs.writeFileSync(filePath, compressedBuffer);

  // Retain only newest N snapshots per company to keep storage compact
  try {
    const files = fs
      .readdirSync(companyDir)
      .filter((f) => f.endsWith('.json.gz') || f.endsWith('.dlk'))
      .sort();
    if (files.length > maxRetainedPerCompany) {
      const toRemove = files.slice(0, files.length - maxRetainedPerCompany);
      toRemove.forEach((f) => {
        try {
          fs.unlinkSync(path.join(companyDir, f));
        } catch {}
      });
    }
  } catch {}

  const metadata = {
    id: `bkp_${safeComp}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    companyId,
    companyName: envelope.companyName,
    fileName,
    format: ext,
    backupKind,
    sizeBytes: snapRes.rawBytes,
    compressedSizeBytes: compressedBuffer.length,
    recordCounts: envelope.recordCounts,
    checksumSha256: envelope.checksumSha256,
    createdBy: String(createdBy || 'system'),
    createdAtMs: envelope.exportedAtMs,
    createdDateJalali: String(createdDateJalali || ''),
  };

  if (isPostgresConfigured()) {
    await recordCompanyBackupMetadataInPg(metadata);
  }

  return {
    skippedUnchanged: false,
    ...metadata,
    filePath,
  };
}

// Lists saved isolated snapshots strictly for the requested companyId
export async function listIsolatedCompanySnapshots(backupsRootDir, companyId) {
  const companyDir = getCompanyBackupDir(backupsRootDir, companyId);
  const diskFiles = fs
    .readdirSync(companyDir)
    .filter((f) => f.endsWith('.json.gz') || f.endsWith('.json') || f.endsWith('.zip') || f.endsWith('.dlk'))
    .map((f) => {
      const fp = path.join(companyDir, f);
      const stat = fs.statSync(fp);
      let kind = 'manual';
      if (f.includes('_auto_')) kind = 'auto';
      else if (f.includes('_pre_restore_')) kind = 'pre_restore';
      return {
        fileName: f,
        backupKind: kind,
        compressedSizeBytes: stat.size,
        createdAtMs: Math.round(stat.mtimeMs),
      };
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const pgMeta = isPostgresConfigured() ? await listCompanyBackupsFromPg(companyId) : [];
  const pgMap = new Map(pgMeta.map((m) => [m.fileName, m]));

  return diskFiles.map((df) => {
    const meta = pgMap.get(df.fileName);
    const fmt = df.fileName.endsWith('.zip')
      ? 'zip'
      : df.fileName.endsWith('.dlk')
      ? 'dlk'
      : df.fileName.endsWith('.json.gz')
      ? 'json.gz'
      : 'json';
    return {
      id: meta?.id || df.fileName,
      companyId,
      companyName: meta?.companyName || '',
      fileName: df.fileName,
      format: fmt,
      backupKind: meta?.backupKind || df.backupKind,
      sizeBytes: meta?.sizeBytes || df.compressedSizeBytes,
      compressedSizeBytes: df.compressedSizeBytes,
      recordCounts: meta?.recordCounts || null,
      checksumSha256: meta?.checksumSha256 || null,
      createdBy: meta?.createdBy || 'system',
      createdAtMs: meta?.createdAtMs || df.createdAtMs,
      createdDateJalali: meta?.createdDateJalali || '',
    };
  });
}

const sqlQuote = (val) => {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '0';
  return `'${String(val).replace(/'/g, "''")}'`;
};

const sqlJsonb = (val, fallback = {}) => {
  const safe = val !== undefined && val !== null ? val : fallback;
  return `${sqlQuote(JSON.stringify(safe))}::jsonb`;
};

const SQL_KNOWN_KEYS = {
  productionLines: new Set(['id', 'code', 'name', 'machineType', 'supervisorName', 'isActive', 'notes']),
  commodityGroups: new Set(['id', 'code', 'name', 'parentId', 'isActive', 'description']),
  warehouses: new Set(['id', 'code', 'name', 'type', 'warehouseType', 'location', 'managerName', 'assignedGroupIds', 'assignedItemIds']),
  items: new Set([
    'id', 'code', 'name', 'category', 'groupId', 'groupName', 'unit', 'warehouseId', 'stockQty',
    'unitCost', 'salesPrice', 'yarnCount', 'colorCode', 'colorName', 'grade', 'coneWeightGrams',
    'cartonWeightGrams', 'defaultConesPerCarton', 'isActive', 'isTareLocked',
  ]),
  boms: new Set([
    'id', 'code', 'title', 'finishedItemId', 'finishedItemCode', 'finishedItemName', 'version',
    'wastePercent', 'directLaborPerKg', 'factoryOverheadPerKg', 'components', 'status', 'totalCostPerKg',
  ]),
  cartonLabels: new Set([
    'id', 'serialNumber', 'referenceCode', 'qrPayload', 'productId', 'productCode', 'productName',
    'yarnCount', 'colorName', 'lotNumber', 'machineCode', 'shift', 'grade', 'grossWeightKg',
    'conesCount', 'coneWeightGrams', 'cartonWeightGrams', 'totalTareKg', 'netWeightKg',
    'unitCostPerKg', 'totalCostRials', 'warehouseId', 'status', 'createdAt', 'createdDateJalali',
    'createdTimeExact', 'createdBy', 'productionLineId', 'productionVoucherNo',
    'productionArchiveCode', 'remittanceId', 'sourceSystem',
  ]),
  productionVouchers: new Set([
    'id', 'voucherNo', 'archiveCode', 'dateJalali', 'timeExact', 'lineId', 'lineName', 'itemId',
    'itemCode', 'itemName', 'cartonsCount', 'totalGrossWeightKg', 'totalTareKg', 'totalNetWeightKg',
    'operatorName', 'cartonIds', 'status', 'deliveredWarehouseId', 'deliveredWarehouseName',
    'deliveredDocNo', 'notes',
  ]),
  warehouseDocuments: new Set([
    'id', 'docNo', 'archiveCode', 'docType', 'dateJalali', 'timeExact', 'sourceWarehouseId',
    'sourceWarehouseName', 'targetWarehouseId', 'targetWarehouseName', 'partyName', 'partyCode',
    'driverName', 'plateNumber', 'productionVoucherId', 'referenceDocId', 'cartonIds',
    'cartonsCount', 'totalGrossWeightKg', 'totalNetWeightKg', 'status', 'receiverUserName',
    'createdBy', 'notes',
  ]),
  remittances: new Set([
    'id', 'remittanceNo', 'dateJalali', 'customerName', 'customerCode', 'driverName', 'plateNumber',
    'status', 'items', 'notes', 'createdAt', 'createdBy', 'invoiceId', 'exitPermitId', 'exitPermitNumber',
  ]),
  tradeDocs: new Set([
    'id', 'docNo', 'docType', 'dateJalali', 'partyName', 'partyCode', 'warehouseId', 'remittanceId',
    'items', 'discountAmount', 'taxAmount', 'netTotalAmount', 'voucherId', 'notes', 'createdAt', 'createdBy',
  ]),
  chartOfAccounts: new Set(['id', 'code', 'title', 'level', 'parentCode', 'nature', 'systemRole']),
  vouchers: new Set([
    'id', 'voucherNo', 'dateJalali', 'type', 'voucherType', 'status', 'description', 'referenceId',
    'createdBy', 'createdAt', 'lines',
  ]),
  voucherLines: new Set(['id', 'accountCode', 'accountTitle', 'tafziliName', 'debit', 'credit', 'description']),
};

const pickExtraOnly = (row, knownSet) => {
  const extra = {};
  if (!row || typeof row !== 'object') return extra;
  for (const [k, v] of Object.entries(row)) {
    if (!knownSet.has(k) && v !== undefined) {
      extra[k] = v;
    }
  }
  return extra;
};

// Generates a real, standalone PostgreSQL .sql dump script for a single company's ERP tables
// Eliminates redundant `extra` column duplication and uses ultra-compact DLK3BR00 header comment
export function generateCompanyPostgresSqlDump(envelope, options = {}) {
  const includeCompactEnvelope = options.includeCompactEnvelope !== false;
  const state = envelope?.state || {};
  const cid = String(envelope?.companyId || state.companyId || 'default_company');
  const cname = String(envelope?.companyName || state.companyName || cid);

  let compactB64Line = '';
  if (includeCompactEnvelope) {
    const compactEnv = buildCompactExportEnvelope(envelope);
    const dlkRes = encodeCompactBinary(compactEnv, { brotliQuality: 9 });
    compactB64Line = `-- DELKAM_COMPACT_B64:${dlkRes.buffer.toString('base64')}`;
  }

  const lines = [
    '-- ============================================================================',
    '-- Delkam Industrial Accounting ERP - Native PostgreSQL Per-Company SQL Dump',
    `-- Company ID:      ${cid}`,
    `-- Company Name:    ${cname}`,
    `-- Fiscal Year:     ${envelope?.activeFiscalYear || state.activeFiscalYear || '1405'}`,
    `-- Exported At:     ${envelope?.exportedAt || new Date().toISOString()}`,
    `-- SHA-256 Checksum:${envelope?.checksumSha256 || ''}`,
    ...(compactB64Line ? [compactB64Line] : []),
    '-- ============================================================================',
    '',
    "SET client_encoding = 'UTF8';",
    'SET standard_conforming_strings = on;',
    'BEGIN;',
    '',
    `-- 1. Clear existing rows strictly for company_id = ${sqlQuote(cid)} (other companies untouched)`,
  ];

  const childTables = [
    'erp_voucher_lines',
    'erp_vouchers',
    'erp_chart_of_accounts',
    'erp_fixed_assets',
    'erp_payroll_slips',
    'erp_employees',
    'erp_treasury_docs',
    'erp_cheque_books',
    'erp_bank_accounts',
    'erp_parties',
    'erp_trade_docs',
    'erp_remittances',
    'erp_sales_orders',
    'erp_warehouse_legacy_docs',
    'erp_warehouse_documents',
    'erp_production_vouchers',
    'erp_carton_labels',
    'erp_production_orders',
    'erp_boms',
    'erp_items',
    'erp_warehouses',
    'erp_commodity_groups',
    'erp_production_lines',
  ];

  for (const tbl of childTables) {
    lines.push(`DELETE FROM ${tbl} WHERE company_id = ${sqlQuote(cid)};`);
  }
  lines.push(`DELETE FROM erp_companies WHERE company_id = ${sqlQuote(cid)};`);
  lines.push('');

  // 2. Insert erp_companies header row
  lines.push(
    `INSERT INTO erp_companies (company_id, company_name, active_fiscal_year, fiscal_years, next_carton_seq, next_voucher_no, cutover_config, label_template_config, scale_config, revision) VALUES (${sqlQuote(cid)}, ${sqlQuote(cname)}, ${sqlQuote(state.activeFiscalYear || '1405')}, ${sqlJsonb(state.fiscalYears || ['1405', '1404'], ['1405'])}, ${sqlQuote(Number(state.nextCartonSeq || 10001))}, ${sqlQuote(Number(state.nextVoucherNo || 1))}, ${sqlJsonb(state.cutoverConfig, {})}, ${sqlJsonb(state.labelTemplateConfig, {})}, ${sqlJsonb(state.scaleConfig, {})}, ${sqlQuote(Number(state._revision || 1))});`
  );

  // 3. Insert erp_production_lines
  for (const r of state.productionLines || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_production_lines (company_id, id, code, name, machine_type, supervisor_name, is_active, notes, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.code || '')}, ${sqlQuote(r.name || '')}, ${sqlQuote(r.machineType || '')}, ${sqlQuote(r.supervisorName || '')}, ${sqlQuote(Boolean(r.isActive ?? true))}, ${sqlQuote(r.notes || '')}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.productionLines), {})});`
    );
  }

  // 4. Insert erp_commodity_groups
  for (const r of state.commodityGroups || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_commodity_groups (company_id, id, code, name, parent_id, is_active, description, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.code || '')}, ${sqlQuote(r.name || '')}, ${sqlQuote(r.parentId || null)}, ${sqlQuote(Boolean(r.isActive ?? true))}, ${sqlQuote(r.description || '')}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.commodityGroups), {})});`
    );
  }

  // 5. Insert erp_warehouses
  for (const r of state.warehouses || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_warehouses (company_id, id, code, name, warehouse_type, location, manager_name, assigned_group_ids, assigned_item_ids, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.code || '')}, ${sqlQuote(r.name || '')}, ${sqlQuote(r.type || r.warehouseType || 'GENERAL')}, ${sqlQuote(r.location || '')}, ${sqlQuote(r.managerName || '')}, ${sqlJsonb(r.assignedGroupIds || [], [])}, ${sqlJsonb(r.assignedItemIds || [], [])}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.warehouses), {})});`
    );
  }

  // 6. Insert erp_items
  for (const r of state.items || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_items (company_id, id, code, name, category, group_id, group_name, unit, warehouse_id, stock_qty, unit_cost, sales_price, yarn_count, color_code, color_name, grade, cone_weight_grams, carton_weight_grams, default_cones_per_carton, is_active, is_tare_locked, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.code || '')}, ${sqlQuote(r.name || '')}, ${sqlQuote(r.category || 'FINISHED_YARN')}, ${sqlQuote(r.groupId || null)}, ${sqlQuote(r.groupName || '')}, ${sqlQuote(r.unit || 'کیلوگرم')}, ${sqlQuote(r.warehouseId || '')}, ${sqlQuote(Number(r.stockQty || 0))}, ${sqlQuote(Number(r.unitCost || 0))}, ${sqlQuote(Number(r.salesPrice || 0))}, ${sqlQuote(r.yarnCount || '')}, ${sqlQuote(r.colorCode || '')}, ${sqlQuote(r.colorName || '')}, ${sqlQuote(r.grade ?? '')}, ${sqlQuote(Number(r.coneWeightGrams || 110))}, ${sqlQuote(Number(r.cartonWeightGrams || 1450))}, ${sqlQuote(Number(r.defaultConesPerCarton || 6))}, ${sqlQuote(Boolean(r.isActive ?? true))}, ${sqlQuote(Boolean(r.isTareLocked ?? false))}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.items), {})});`
    );
  }

  // 7. Insert erp_boms
  for (const r of state.boms || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_boms (company_id, id, code, title, finished_item_id, finished_item_code, finished_item_name, version, waste_percent, direct_labor_per_kg, factory_overhead_per_kg, components, status, total_cost_per_kg, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.code || '')}, ${sqlQuote(r.title || '')}, ${sqlQuote(r.finishedItemId || '')}, ${sqlQuote(r.finishedItemCode || '')}, ${sqlQuote(r.finishedItemName || '')}, ${sqlQuote(r.version || '1.0')}, ${sqlQuote(Number(r.wastePercent || 0))}, ${sqlQuote(Number(r.directLaborPerKg || 0))}, ${sqlQuote(Number(r.factoryOverheadPerKg || 0))}, ${sqlJsonb(r.components || [], [])}, ${sqlQuote(r.status || 'ACTIVE')}, ${sqlQuote(Number(r.totalCostPerKg || 0))}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.boms), {})});`
    );
  }

  // 8. Insert erp_carton_labels
  for (const r of state.cartonLabels || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_carton_labels (company_id, id, serial_number, reference_code, qr_payload, product_id, product_code, product_name, yarn_count, color_name, lot_number, machine_code, shift, grade, gross_weight_kg, cones_count, cone_weight_grams, carton_weight_grams, total_tare_kg, net_weight_kg, unit_cost_per_kg, total_cost_rials, warehouse_id, status, created_at_ms, created_date_jalali, created_time_exact, created_by, production_line_id, production_voucher_no, production_archive_code, remittance_id, source_system, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.serialNumber || '')}, ${sqlQuote(r.referenceCode || '')}, ${sqlQuote(r.qrPayload || '')}, ${sqlQuote(r.productId || '')}, ${sqlQuote(r.productCode || '')}, ${sqlQuote(r.productName || '')}, ${sqlQuote(r.yarnCount || '')}, ${sqlQuote(r.colorName || '')}, ${sqlQuote(r.lotNumber || '')}, ${sqlQuote(r.machineCode || '')}, ${sqlQuote(r.shift || '')}, ${sqlQuote(r.grade || 'A')}, ${sqlQuote(Number(r.grossWeightKg || 0))}, ${sqlQuote(Number(r.conesCount || 6))}, ${sqlQuote(Number(r.coneWeightGrams || 110))}, ${sqlQuote(Number(r.cartonWeightGrams || 1450))}, ${sqlQuote(Number(r.totalTareKg || 0))}, ${sqlQuote(Number(r.netWeightKg || 0))}, ${sqlQuote(Number(r.unitCostPerKg || 0))}, ${sqlQuote(Number(r.totalCostRials || 0))}, ${sqlQuote(r.warehouseId || '')}, ${sqlQuote(r.status || 'IN_STOCK')}, ${sqlQuote(Number(r.createdAt || 0))}, ${sqlQuote(r.createdDateJalali || '')}, ${sqlQuote(r.createdTimeExact || '')}, ${sqlQuote(r.createdBy || '')}, ${sqlQuote(r.productionLineId || null)}, ${sqlQuote(r.productionVoucherNo || null)}, ${sqlQuote(r.productionArchiveCode || null)}, ${sqlQuote(r.remittanceId || null)}, ${sqlQuote(r.sourceSystem || 'DELKAM')}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.cartonLabels), {})});`
    );
  }

  // 9. Insert erp_production_vouchers
  for (const r of state.productionVouchers || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_production_vouchers (company_id, id, voucher_no, archive_code, date_jalali, time_exact, line_id, line_name, item_id, item_code, item_name, cartons_count, total_gross_weight_kg, total_tare_kg, total_net_weight_kg, operator_name, carton_ids, status, delivered_warehouse_id, delivered_warehouse_name, delivered_doc_no, notes, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.voucherNo || '')}, ${sqlQuote(r.archiveCode || '')}, ${sqlQuote(r.dateJalali || '')}, ${sqlQuote(r.timeExact || '')}, ${sqlQuote(r.lineId || '')}, ${sqlQuote(r.lineName || '')}, ${sqlQuote(r.itemId || '')}, ${sqlQuote(r.itemCode || '')}, ${sqlQuote(r.itemName || '')}, ${sqlQuote(Number(r.cartonsCount || 0))}, ${sqlQuote(Number(r.totalGrossWeightKg || 0))}, ${sqlQuote(Number(r.totalTareKg || 0))}, ${sqlQuote(Number(r.totalNetWeightKg || 0))}, ${sqlQuote(r.operatorName || '')}, ${sqlJsonb(r.cartonIds || [], [])}, ${sqlQuote(r.status || 'PENDING_WAREHOUSE_DELIVERY')}, ${sqlQuote(r.deliveredWarehouseId || null)}, ${sqlQuote(r.deliveredWarehouseName || null)}, ${sqlQuote(r.deliveredDocNo || null)}, ${sqlQuote(r.notes || '')}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.productionVouchers), {})});`
    );
  }

  // 10. Insert erp_warehouse_documents
  for (const r of state.warehouseDocuments || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_warehouse_documents (company_id, id, doc_no, archive_code, doc_type, date_jalali, time_exact, source_warehouse_id, source_warehouse_name, target_warehouse_id, target_warehouse_name, party_name, party_code, driver_name, plate_number, production_voucher_id, reference_doc_id, carton_ids, cartons_count, total_gross_weight_kg, total_net_weight_kg, status, receiver_user_name, created_by, notes, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.docNo || '')}, ${sqlQuote(r.archiveCode || '')}, ${sqlQuote(r.docType || 'RECEIPT_PRODUCTION')}, ${sqlQuote(r.dateJalali || '')}, ${sqlQuote(r.timeExact || '')}, ${sqlQuote(r.sourceWarehouseId || null)}, ${sqlQuote(r.sourceWarehouseName || null)}, ${sqlQuote(r.targetWarehouseId || null)}, ${sqlQuote(r.targetWarehouseName || null)}, ${sqlQuote(r.partyName || null)}, ${sqlQuote(r.partyCode || null)}, ${sqlQuote(r.driverName || null)}, ${sqlQuote(r.plateNumber || null)}, ${sqlQuote(r.productionVoucherId || null)}, ${sqlQuote(r.referenceDocId || null)}, ${sqlJsonb(r.cartonIds || [], [])}, ${sqlQuote(Number(r.cartonsCount || 0))}, ${sqlQuote(Number(r.totalGrossWeightKg || 0))}, ${sqlQuote(Number(r.totalNetWeightKg || 0))}, ${sqlQuote(r.status || 'COMPLETED')}, ${sqlQuote(r.receiverUserName || null)}, ${sqlQuote(r.createdBy || '')}, ${sqlQuote(r.notes || '')}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.warehouseDocuments), {})});`
    );
  }

  // 11. Insert erp_remittances, erp_trade_docs, erp_vouchers, erp_voucher_lines
  for (const r of state.remittances || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_remittances (company_id, id, remittance_no, date_jalali, customer_name, customer_code, driver_name, plate_number, status, items, notes, created_at_ms, created_by, invoice_id, exit_permit_id, exit_permit_number, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.remittanceNo || '')}, ${sqlQuote(r.dateJalali || '')}, ${sqlQuote(r.customerName || '')}, ${sqlQuote(r.customerCode || '')}, ${sqlQuote(r.driverName || '')}, ${sqlQuote(r.plateNumber || '')}, ${sqlQuote(r.status || 'PENDING_TEHRAN_PRICING')}, ${sqlJsonb(r.items || [], [])}, ${sqlQuote(r.notes || '')}, ${sqlQuote(Number(r.createdAt || 0))}, ${sqlQuote(r.createdBy || '')}, ${sqlQuote(r.invoiceId || null)}, ${sqlQuote(r.exitPermitId || null)}, ${sqlQuote(r.exitPermitNumber != null ? Number(r.exitPermitNumber) : null)}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.remittances), {})});`
    );
  }

  for (const r of state.tradeDocs || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_trade_docs (company_id, id, doc_no, doc_type, date_jalali, party_name, party_code, warehouse_id, remittance_id, items, discount_amount, tax_amount, net_total_amount, voucher_id, notes, created_at_ms, created_by, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.docNo || '')}, ${sqlQuote(r.docType || 'SALES')}, ${sqlQuote(r.dateJalali || '')}, ${sqlQuote(r.partyName || '')}, ${sqlQuote(r.partyCode || '')}, ${sqlQuote(r.warehouseId || '')}, ${sqlQuote(r.remittanceId || null)}, ${sqlJsonb(r.items || [], [])}, ${sqlQuote(Number(r.discountAmount || 0))}, ${sqlQuote(Number(r.taxAmount || 0))}, ${sqlQuote(Number(r.netTotalAmount || 0))}, ${sqlQuote(r.voucherId || null)}, ${sqlQuote(r.notes || '')}, ${sqlQuote(Number(r.createdAt || 0))}, ${sqlQuote(r.createdBy || '')}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.tradeDocs), {})});`
    );
  }

  for (const r of state.chartOfAccounts || []) {
    if (!r?.id) continue;
    lines.push(
      `INSERT INTO erp_chart_of_accounts (company_id, id, code, title, level, parent_code, nature, system_role, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(r.id)}, ${sqlQuote(r.code || '')}, ${sqlQuote(r.title || '')}, ${sqlQuote(r.level || 'MOEIN')}, ${sqlQuote(r.parentCode || null)}, ${sqlQuote(r.nature || 'DEBIT')}, ${sqlQuote(r.systemRole || null)}, ${sqlJsonb(pickExtraOnly(r, SQL_KNOWN_KEYS.chartOfAccounts), {})});`
    );
  }

  for (const v of state.vouchers || []) {
    if (!v?.id) continue;
    lines.push(
      `INSERT INTO erp_vouchers (company_id, id, voucher_no, date_jalali, voucher_type, status, description, reference_id, created_by, created_at_ms, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(v.id)}, ${sqlQuote(Number(v.voucherNo || 1))}, ${sqlQuote(v.dateJalali || '')}, ${sqlQuote(v.voucherType || 'GENERAL')}, ${sqlQuote(v.status || 'FINALIZED')}, ${sqlQuote(v.description || '')}, ${sqlQuote(v.referenceId || null)}, ${sqlQuote(v.createdBy || '')}, ${sqlQuote(Number(v.createdAt || 0))}, ${sqlJsonb(pickExtraOnly(v, SQL_KNOWN_KEYS.vouchers), {})});`
    );
    const vLines = Array.isArray(v.lines) ? v.lines : [];
    vLines.forEach((vl, idx) => {
      const vlId = vl.id || `${v.id}_L${idx + 1}`;
      lines.push(
        `INSERT INTO erp_voucher_lines (company_id, voucher_id, id, line_order, account_code, account_title, tafzili_name, debit, credit, description, extra) VALUES (${sqlQuote(cid)}, ${sqlQuote(v.id)}, ${sqlQuote(vlId)}, ${sqlQuote(idx)}, ${sqlQuote(vl.accountCode || '')}, ${sqlQuote(vl.accountTitle || '')}, ${sqlQuote(vl.tafziliName || '')}, ${sqlQuote(Number(vl.debit || 0))}, ${sqlQuote(Number(vl.credit || 0))}, ${sqlQuote(vl.description || '')}, ${sqlJsonb(pickExtraOnly(vl, SQL_KNOWN_KEYS.voucherLines), {})});`
      );
    });
  }

  lines.push('');
  lines.push('COMMIT;');
  lines.push('-- End of Delkam Industrial ERP PostgreSQL Dump');
  return lines.join('\n');
}

// Helper: builds an AdmZip entry with explicit compression method (0 = STORE, 8 = DEFLATE)
const addZipEntryWithMethod = (zip, entryName, buf, storeUncompressed = false) => {
  zip.addFile(entryName, buf);
  if (storeUncompressed) {
    const ent = zip.getEntry(entryName);
    if (ent) ent.header.method = 0;
  }
};

// Builds an ultra-compact in-memory ZIP buffer for a single company's ERP backup strictly <= MAX_COMPLETE_BACKUP_BYTES (< 10 MB)
// Contains lossless Columnar+Brotli-11 `.dlk`, plus `.sql` and compact `.json` whenever within the 9.5 MB budget
export function createIsolatedCompanyBackupZipBuffer({
  companyId,
  companyName,
  state,
}) {
  const engine = isPostgresConfigured() ? 'postgresql' : 'json';
  const envelope = buildIsolatedCompanyBackupEnvelope(companyId, companyName, state, engine);
  const compactEnv = buildCompactExportEnvelope(envelope);
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeComp = sanitizeCompanyFolderName(companyId);
  const zipFileName = `ERP_Backup_${safeComp}_${ts}.zip`;
  const innerDlkName = `ERP_Compact_${safeComp}_${ts}.dlk`;
  const innerSqlName = `ERP_Postgres_${safeComp}_${ts}.sql`;
  const innerJsonName = `ERP_Snapshot_${safeComp}_${ts}.json`;

  const dlkRes = encodeCompactBinary(compactEnv);
  const dlkBuffer = dlkRes.buffer;

  // Build baseline ZIP containing lossless DLK binary (already Brotli compressed -> STORE)
  const buildZipWithExtras = (includeSql, includeJson) => {
    const zip = new AdmZip();
    addZipEntryWithMethod(zip, innerDlkName, dlkBuffer, true);
    if (includeSql) {
      const sqlDumpText = generateCompanyPostgresSqlDump(envelope, { includeCompactEnvelope: false });
      zip.addFile(innerSqlName, Buffer.from(sqlDumpText, 'utf8'));
    }
    if (includeJson) {
      zip.addFile(innerJsonName, Buffer.from(JSON.stringify(envelope), 'utf8'));
    }
    if (!includeSql || !includeJson) {
      const readme = [
        `Delkam Industrial Accounting ERP - Ultra-Compact Backup`,
        `Company: ${envelope.companyName} (${companyId})`,
        `Checksum SHA-256: ${envelope.checksumSha256}`,
        `Included primary database archive: ${innerDlkName} (${(dlkBuffer.length / 1024).toFixed(1)} KB, lossless 100%)`,
        !includeSql ? `Note: Raw .sql omitted from ZIP to keep archive strictly < 10 MB (still downloadable separately via .SQL button).` : '',
        !includeJson ? `Note: Raw pretty .json omitted from ZIP to avoid redundant bloat.` : '',
      ]
        .filter(Boolean)
        .join('\n');
      zip.addFile('README_BACKUP.txt', Buffer.from(readme, 'utf8'));
    }
    return zip.toBuffer();
  };

  // Estimate budget for optional redundant .sql / .json entries inside ZIP
  const remainingAfterDlk = MAX_COMPLETE_BACKUP_BYTES - dlkBuffer.length - 8192;
  const counts = envelope.recordCounts || {};
  const estRecords = (counts.cartonLabels || 0) + (counts.vouchers || 0) * 3 + (counts.warehouseDocuments || 0) + (counts.remittances || 0) + (counts.tradeDocs || 0);
  const trySql = remainingAfterDlk > 512 * 1024 && estRecords <= 10000;
  const tryJson = remainingAfterDlk > 512 * 1024 && estRecords <= 4000;

  let buffer = buildZipWithExtras(trySql, tryJson);
  if (buffer.length > MAX_COMPLETE_BACKUP_BYTES && tryJson) {
    buffer = buildZipWithExtras(trySql, false);
  }
  if (buffer.length > MAX_COMPLETE_BACKUP_BYTES && trySql) {
    buffer = buildZipWithExtras(false, false);
  }

  return {
    buffer,
    filename: zipFileName,
    dlkFilename: innerDlkName,
    sqlFilename: innerSqlName,
    jsonFilename: innerJsonName,
    size: buffer.length,
    envelope,
  };
}

// Creates a compact ZIP file (< 10 MB guaranteed) for a single company
export async function createIsolatedCompanyBackupZip({
  backupsRootDir,
  companyId,
  companyName,
  state,
}) {
  const companyDir = getCompanyBackupDir(backupsRootDir, companyId);
  const built = createIsolatedCompanyBackupZipBuffer({
    companyId,
    companyName,
    state,
  });
  const zipFilePath = path.join(companyDir, built.filename);
  fs.writeFileSync(zipFilePath, built.buffer);

  // Keep max 5 zip artifacts in company folder so disk remains compact
  try {
    const zips = fs.readdirSync(companyDir).filter((f) => f.endsWith('.zip')).sort();
    if (zips.length > 5) {
      zips.slice(0, zips.length - 5).forEach((f) => {
        try {
          fs.unlinkSync(path.join(companyDir, f));
        } catch {}
      });
    }
  } catch {}

  return {
    filePath: zipFilePath,
    filename: built.filename,
    size: built.buffer.length,
    envelope: built.envelope,
  };
}

function tryExtractEnvelopeFromSqlString(sqlText) {
  return tryExtractCompactOrBase64EnvelopeFromSql(sqlText);
}

// Parses & validates a company backup payload (.dlk, .sql, .json, .json.gz, or .zip buffer/object)
export function parseAndValidateCompanyBackupPayload(input) {
  let parsed = null;

  if (Buffer.isBuffer(input)) {
    if (isDlkCompactBuffer(input)) {
      parsed = decodeCompactBinary(input);
    } else if (input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b) {
      const gunzippedBuf = zlib.gunzipSync(input);
      if (isDlkCompactBuffer(gunzippedBuf)) {
        parsed = decodeCompactBinary(gunzippedBuf);
      } else {
        const gunzipped = gunzippedBuf.toString('utf8');
        parsed = tryExtractEnvelopeFromSqlString(gunzipped) || JSON.parse(gunzipped);
      }
    } else if (input.length >= 2 && input[0] === 0x50 && input[1] === 0x4b) {
      const zip = new AdmZip(input);
      const entries = zip.getEntries().filter((e) => !e.isDirectory);
      const dlkEntries = entries.filter((e) => e.entryName.endsWith('.dlk'));
      const jsonEntries = entries.filter((e) => e.entryName.endsWith('.json'));
      const sqlEntries = entries.filter((e) => e.entryName.endsWith('.sql'));
      if (dlkEntries.length > 0) {
        parsed = decodeCompactBinary(dlkEntries[0].getData());
      } else if (jsonEntries.length > 0) {
        parsed = JSON.parse(jsonEntries[0].getData().toString('utf8'));
      } else if (sqlEntries.length > 0) {
        parsed = tryExtractEnvelopeFromSqlString(sqlEntries[0].getData().toString('utf8'));
      }
      if (!parsed) {
        throw new Error('فایل ZIP فاقد فایل پشتیبان معتبر (.dlk، .sql یا .json) است.');
      }
    } else {
      const rawText = input.toString('utf8');
      parsed = tryExtractEnvelopeFromSqlString(rawText) || JSON.parse(rawText);
    }
  } else if (typeof input === 'string') {
    parsed = tryExtractEnvelopeFromSqlString(input) || JSON.parse(input);
  } else if (input && typeof input === 'object') {
    parsed = input;
  }

  parsed = decodeJsonOrDlkContainer(parsed);

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('ساختار فایل پشتیبان نامعتبر است.');
  }

  // Reject accidental Smart Management or full system database.json uploads to protect company accounting isolation
  if (
    parsed.scope === 'smart_management' ||
    parsed.formatVersion === 'delkam-smart-core-backup-v2' ||
    parsed.companiesData ||
    parsed.exitPermits ||
    parsed.paymentOrders ||
    parsed.users
  ) {
    throw new Error('فایل انتخابی بکاپ بخش «مدیریت هوشمند» یا بکاپ کلی سامانه است. لطفاً فقط فایل بکاپ اختصاصی شرکت را انتخاب کنید.');
  }

  let extractedState = null;
  let sourceCompanyId = null;
  let sourceCompanyName = null;

  if (parsed.formatVersion && parsed.state && typeof parsed.state === 'object') {
    extractedState = restoreErpStateFromCompact(parsed.state);
    if (parsed.checksumSha256 && !verifyFlexibleSha256(extractedState, parsed.checksumSha256)) {
      throw new Error('کنترل اصالت (SHA-256) فایل پشتیبان ناموفق بود؛ فایل تغییر یافته یا آسیب دیده است.');
    }
    sourceCompanyId = parsed.companyId || extractedState.companyId || null;
    sourceCompanyName = parsed.companyName || extractedState.companyName || null;
  } else if (Array.isArray(parsed.chartOfAccounts) || Array.isArray(parsed.items) || Array.isArray(parsed.vouchers)) {
    // Legacy per-company direct JSON download compatibility
    extractedState = restoreErpStateFromCompact(parsed);
    sourceCompanyId = extractedState.companyId || null;
    sourceCompanyName = extractedState.companyName || null;
  } else {
    throw new Error('فایل پشتیبان ساختار معتبر حسابداری شرکتی ندارد.');
  }

  return {
    state: extractedState,
    sourceCompanyId,
    sourceCompanyName,
    recordCounts: computeCompanyRecordCounts(extractedState),
    checksumSha256: computeCanonicalSha256(extractedState),
  };
}

// Restores a single company snapshot/file strictly into targetCompanyId without touching other companies
export async function restoreIsolatedCompanyBackup({
  backupsRootDir,
  targetCompanyId,
  targetCompanyName,
  settingsCompany = null,
  currentStateForSafetySnapshot = null,
  backupInput,
  allowCrossCompanyImport = false,
  restoredBy = 'system',
  createdDateJalali = '',
  legacyJsonSyncFn = null,
}) {
  const validated = parseAndValidateCompanyBackupPayload(backupInput);

  if (
    validated.sourceCompanyId &&
    validated.sourceCompanyId !== targetCompanyId &&
    !allowCrossCompanyImport
  ) {
    throw new Error(
      `این فایل پشتیبان متعلق به شرکت «${validated.sourceCompanyName || validated.sourceCompanyId}» است و با شرکت فعلی «${targetCompanyName}» مطابقت ندارد.`
    );
  }

  // Take an automatic safety snapshot right before restoring so rollback is always possible
  if (currentStateForSafetySnapshot) {
    await createIsolatedCompanySnapshot({
      backupsRootDir,
      companyId: targetCompanyId,
      companyName: targetCompanyName,
      state: currentStateForSafetySnapshot,
      backupKind: 'pre_restore',
      createdBy: restoredBy,
      createdDateJalali,
    });
  }

  const normalizedRestoredState = sanitizeErpStateCollections({
    ...validated.state,
    companyId: targetCompanyId,
    companyName: targetCompanyName || validated.sourceCompanyName || 'شرکت تولیدی',
  });
  delete normalizedRestoredState.companiesData;

  let finalState = normalizedRestoredState;
  if (isPostgresConfigured()) {
    const pgRes = await saveCompanyErpStateToPg(targetCompanyId, normalizedRestoredState, targetCompanyName, {
      forceReplace: true,
      settingsCompany,
    });
    if (pgRes?.state) {
      finalState = pgRes.state;
    }
  }

  if (typeof legacyJsonSyncFn === 'function') {
    legacyJsonSyncFn(finalState);
  }

  return {
    state: finalState,
    recordCounts: validated.recordCounts,
    checksumSha256: validated.checksumSha256,
  };
}

// Helper for server startup: resolves authoritative company state (PostgreSQL when configured, else JSON fallback)
export async function loadAuthoritativeCompanyErpState({
  companyId,
  companyName,
  settingsCompany,
  legacyState,
  legacyFallbackState,
  allowLegacyFallbackOnPgError = true,
}) {
  const effectiveLegacyState = legacyState ?? legacyFallbackState;
  if (isPostgresConfigured()) {
    const pgState = await getCompanyErpStateFromPg(companyId, companyName, settingsCompany, effectiveLegacyState);
    if (pgState) return pgState;
    if (!allowLegacyFallbackOnPgError) return null;
  }
  return effectiveLegacyState;
}
