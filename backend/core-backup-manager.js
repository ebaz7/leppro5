import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import AdmZip from 'adm-zip';
import {
  SMART_EXCLUDED_ROOT_KEYS,
  isPostgresConfigured,
  recordSmartBackupMetadataInPg,
  listSmartBackupsFromPg,
} from './core-pg-repository.js';
import {
  MAX_COMPLETE_BACKUP_BYTES,
  computeCanonicalSortedSha256,
  verifyFlexibleSha256,
  compactSmartDataForExport,
  restoreSmartDataFromCompact,
  encodeCompactBinary,
  decodeCompactBinary,
  isDlkCompactBuffer,
  encodeAdaptiveJsonGzipSnapshot,
  decodeJsonOrDlkContainer,
  tryExtractCompactOrBase64EnvelopeFromSql,
  collectBudgetedUploads,
} from './compact-backup-codec.js';

export const getSmartBackupDir = (backupsRootDir) => {
  const dir = path.join(backupsRootDir, 'smart');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
};

export const computeCanonicalSha256 = (data) => {
  return computeCanonicalSortedSha256(data);
};

export const extractSmartManagementState = (db) => {
  const clean = {};
  if (!db || typeof db !== 'object') return clean;
  for (const [k, v] of Object.entries(db)) {
    if (SMART_EXCLUDED_ROOT_KEYS.has(k)) continue;
    clean[k] = v;
  }
  return compactSmartDataForExport(clean);
};

export const computeSmartRecordCounts = (smartData) => {
  const d = smartData || {};
  return {
    users: Array.isArray(d.users) ? d.users.length : 0,
    orders: Array.isArray(d.orders) ? d.orders.length : 0,
    exitPermits: Array.isArray(d.exitPermits) ? d.exitPermits.length : 0,
    warehouseItems: Array.isArray(d.warehouseItems) ? d.warehouseItems.length : 0,
    warehouseTransactions: Array.isArray(d.warehouseTransactions) ? d.warehouseTransactions.length : 0,
    tradeRecords: Array.isArray(d.tradeRecords) ? d.tradeRecords.length : 0,
    chequeReceipts: Array.isArray(d.chequeReceipts) ? d.chequeReceipts.length : 0,
    sayanChequeReceipts: Array.isArray(d.sayan_cheque_receipts) ? d.sayan_cheque_receipts.length : 0,
    sayanSalesInvoicesArchive: Array.isArray(d.sayanSalesInvoicesArchive) ? d.sayanSalesInvoicesArchive.length : 0,
    messages: Array.isArray(d.messages) ? d.messages.length : 0,
    groups: Array.isArray(d.groups) ? d.groups.length : 0,
    tasks: Array.isArray(d.tasks) ? d.tasks.length : 0,
    notes: Array.isArray(d.notes) ? d.notes.length : 0,
    securityLogs: Array.isArray(d.securityLogs) ? d.securityLogs.length : 0,
    secretariatLetters: Array.isArray(d.secretariatLetters) ? d.secretariatLetters.length : 0,
    meetings: Array.isArray(d.meetings) ? d.meetings.length : 0,
    tickets: Array.isArray(d.tickets) ? d.tickets.length : 0,
    purchaseRequests: Array.isArray(d.purchaseRequests) ? d.purchaseRequests.length : 0,
  };
};

export const buildSmartBackupEnvelope = (smartData, storageEngine = 'postgresql') => {
  const cleanData = extractSmartManagementState(smartData);
  const checksumSha256 = computeCanonicalSha256(cleanData);
  const recordCounts = computeSmartRecordCounts(cleanData);

  return {
    formatVersion: 'delkam-smart-core-backup-v2',
    canonicalSortedChecksum: true,
    scope: 'smart_management',
    isolatedFromCompanyAccounting: true,
    storageEngine,
    exportedAt: new Date().toISOString(),
    exportedAtMs: Date.now(),
    checksumSha256,
    recordCounts,
    data: cleanData,
  };
};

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

const computeSha1 = (val) => {
  const s = typeof val === 'string' ? val : JSON.stringify(val ?? null);
  return crypto.createHash('sha1').update(s, 'utf8').digest('hex');
};

export function generateSmartPostgresSqlDump(envelope, options = {}) {
  const includeCompactEnvelope = options.includeCompactEnvelope !== false;
  const data = extractSmartManagementState(envelope?.data || envelope || {});

  let compactB64Line = '';
  if (includeCompactEnvelope) {
    const dlkRes = encodeCompactBinary(envelope, { brotliQuality: 9 });
    compactB64Line = `-- DELKAM_COMPACT_B64:${dlkRes.buffer.toString('base64')}`;
  }

  const lines = [
    '-- ============================================================================',
    '-- Delkam Smart Management ("مدیریت هوشمند") - PostgreSQL Isolated SQL Dump',
    '-- Scope: smart_kv_store, smart_users, smart_collection_items ONLY',
    '-- Company Accounting (erp_* tables) is 100% isolated and untouched.',
    `-- Exported At:     ${envelope?.exportedAt || new Date().toISOString()}`,
    `-- SHA-256 Checksum:${envelope?.checksumSha256 || ''}`,
    ...(compactB64Line ? [compactB64Line] : []),
    '-- ============================================================================',
    '',
    "SET client_encoding = 'UTF8';",
    'SET standard_conforming_strings = on;',
    'BEGIN;',
    '',
    '-- Clear ONLY Smart Management tables (erp_* accounting tables remain untouched)',
    'DELETE FROM smart_collection_items;',
    'DELETE FROM smart_users;',
    'DELETE FROM smart_kv_store;',
    '',
  ];

  // 1. KV Store entries
  for (const [key, val] of Object.entries(data)) {
    if (SMART_EXCLUDED_ROOT_KEYS.has(key) || val === undefined || Array.isArray(val)) continue;
    const hash = computeSha1(val);
    lines.push(
      `INSERT INTO smart_kv_store (key, value_json, checksum) VALUES (${sqlQuote(key)}, ${sqlJsonb(val, {})}, ${sqlQuote(hash)});`
    );
  }

  // 2. Users
  const usersArr = Array.isArray(data.users) ? data.users : [];
  const seenUsers = new Set();
  usersArr.forEach((u, idx) => {
    let uid =
      u && typeof u === 'object' && u.id != null && String(u.id).trim() !== ''
        ? String(u.id).trim()
        : u?.username
        ? `u_${String(u.username).trim()}`
        : `__idx_${idx}`;
    if (seenUsers.has(uid)) uid = `${uid}__dup_${idx}`;
    seenUsers.add(uid);
    const hash = computeSha1(u ?? {});
    const isActive = u?.isActive !== false && u?.disabled !== true;
    const role = String(u?.role || (Array.isArray(u?.roles) ? u.roles[0] : '') || '');
    lines.push(
      `INSERT INTO smart_users (id, username, full_name, role, is_active, record_hash, data) VALUES (${sqlQuote(uid)}, ${sqlQuote(u?.username || '')}, ${sqlQuote(u?.fullName || u?.name || '')}, ${sqlQuote(role)}, ${sqlQuote(isActive)}, ${sqlQuote(hash)}, ${sqlJsonb(u, {})});`
    );
  });

  // 3. All array collections
  for (const [colName, arr] of Object.entries(data)) {
    if (colName === 'users' || SMART_EXCLUDED_ROOT_KEYS.has(colName) || !Array.isArray(arr)) continue;
    const seenIds = new Set();
    arr.forEach((item, idx) => {
      let itemId = '';
      if (item && typeof item === 'object') {
        if (item.id != null && String(item.id).trim() !== '') itemId = String(item.id).trim();
        else if (item._pgId != null && String(item._pgId).trim() !== '') itemId = String(item._pgId).trim();
        else if (item.key != null && String(item.key).trim() !== '') itemId = `k_${String(item.key).trim()}`;
      }
      if (!itemId) itemId = `__idx_${idx}`;
      if (seenIds.has(itemId)) itemId = `${itemId}__dup_${idx}`;
      seenIds.add(itemId);

      const hash = computeSha1(item ?? null);
      const createdMs = Number(item?.createdAt || item?.timestamp || 0) || 0;
      const updatedMs = Number(item?.updatedAt || createdMs || 0) || 0;
      lines.push(
        `INSERT INTO smart_collection_items (collection_name, item_id, item_index, record_hash, created_at_ms, updated_at_ms, data) VALUES (${sqlQuote(colName)}, ${sqlQuote(itemId)}, ${sqlQuote(idx)}, ${sqlQuote(hash)}, ${sqlQuote(createdMs)}, ${sqlQuote(updatedMs)}, ${sqlJsonb(item, {})});`
      );
    });
  }

  lines.push('');
  lines.push('COMMIT;');
  lines.push('-- End of Delkam Smart Management PostgreSQL Dump');
  return lines.join('\n');
}

const addZipEntryStoredOrDeflate = (zip, entryName, buf, storeUncompressed = false) => {
  zip.addFile(entryName, buf);
  if (storeUncompressed) {
    const ent = zip.getEntry(entryName);
    if (ent) ent.header.method = 0;
  }
};

// Builds an ultra-compact Smart Management ZIP buffer strictly <= MAX_COMPLETE_BACKUP_BYTES (< 10 MB)
// Contains lossless Columnar+Brotli-11 `.dlk`, prioritized & budgeted `uploads/`, and optional `.sql` / `.json` when within budget
export async function createSmartBackupZipBuffer({
  smartData,
  includeUploadsDir = false,
  uploadsDir = '',
}) {
  const engine = isPostgresConfigured() ? 'postgresql' : 'json';
  const envelope = buildSmartBackupEnvelope(smartData, engine);
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const zipFileName = `Smart_Backup_${ts}.zip`;
  const innerDlkName = `Smart_Compact_${ts}.dlk`;
  const innerSqlName = `Smart_Postgres_${ts}.sql`;
  const innerJsonName = `Smart_Snapshot_${ts}.json`;

  const dlkRes = encodeCompactBinary(envelope);
  const dlkBuffer = dlkRes.buffer;

  // Reserve budget for SQL/ZIP headers; prioritize 100% lossless DB first, then critical/recent uploads strictly within 9.5 MB
  const remainingAfterDlk = MAX_COMPLETE_BACKUP_BYTES - dlkBuffer.length - 8192;
  let uploadResult = { files: [], manifest: null };
  if (includeUploadsDir && uploadsDir && fs.existsSync(uploadsDir) && remainingAfterDlk > 16384) {
    uploadResult = await collectBudgetedUploads({
      uploadsDir,
      smartData: envelope.data,
      maxBytes: Math.max(0, remainingAfterDlk - 16384),
    });
  }

  let uploadFilesSubset = [...uploadResult.files];

  const assembleZip = (includeSql, includeJson, filesSlice) => {
    const zip = new AdmZip();
    addZipEntryStoredOrDeflate(zip, innerDlkName, dlkBuffer, true);
    for (const uf of filesSlice) {
      zip.addFile(uf.zipName, uf.data);
    }
    if (uploadResult.manifest) {
      const manifestPayload = {
        ...uploadResult.manifest,
        includedInThisArchive: filesSlice.length,
      };
      zip.addFile('uploads_manifest.json', Buffer.from(JSON.stringify(manifestPayload, null, 2), 'utf8'));
    }
    if (includeSql) {
      const sqlDumpText = generateSmartPostgresSqlDump(envelope, { includeCompactEnvelope: false });
      zip.addFile(innerSqlName, Buffer.from(sqlDumpText, 'utf8'));
    }
    if (includeJson) {
      zip.addFile(innerJsonName, Buffer.from(JSON.stringify(envelope), 'utf8'));
    }
    if (!includeSql || !includeJson) {
      const readme = [
        `Delkam Smart Management - Ultra-Compact Backup`,
        `Exported At: ${envelope.exportedAt}`,
        `Checksum SHA-256: ${envelope.checksumSha256}`,
        `Included lossless DB archive: ${innerDlkName} (${(dlkBuffer.length / 1024).toFixed(1)} KB)`,
        !includeSql ? `Note: Raw .sql omitted from ZIP to keep archive strictly < 10 MB (use standalone .SQL button if needed).` : '',
        !includeJson ? `Note: Raw .json omitted from ZIP to eliminate redundant size.` : '',
      ]
        .filter(Boolean)
        .join('\n');
      zip.addFile('README_BACKUP.txt', Buffer.from(readme, 'utf8'));
    }
    return zip.toBuffer();
  };

  // First assemble base without redundant SQL/JSON to know exact room left for optional SQL/JSON
  let buffer = assembleZip(false, false, uploadFilesSubset);

  // If uploads + DLK slightly exceeded budget due to ZIP overhead, trim oldest Tier-2 uploads cleanly
  while (buffer.length > MAX_COMPLETE_BACKUP_BYTES && uploadFilesSubset.length > 0) {
    uploadFilesSubset.pop();
    buffer = assembleZip(false, false, uploadFilesSubset);
  }

  const headroom = MAX_COMPLETE_BACKUP_BYTES - buffer.length;
  const totalRecords = Object.values(envelope.recordCounts || {}).reduce((s, n) => s + (Number(n) || 0), 0);
  const trySql = headroom > 512 * 1024 && totalRecords <= 12000;
  const tryJson = headroom > 512 * 1024 && totalRecords <= 5000;

  if (trySql) {
    const withSql = assembleZip(true, tryJson, uploadFilesSubset);
    if (withSql.length <= MAX_COMPLETE_BACKUP_BYTES) {
      buffer = withSql;
    } else if (tryJson) {
      const withSqlOnly = assembleZip(true, false, uploadFilesSubset);
      if (withSqlOnly.length <= MAX_COMPLETE_BACKUP_BYTES) {
        buffer = withSqlOnly;
      }
    }
  }

  return {
    buffer,
    filename: zipFileName,
    dlkFilename: innerDlkName,
    sqlFilename: innerSqlName,
    jsonFilename: innerJsonName,
    size: buffer.length,
    envelope,
    uploadManifest: uploadResult.manifest,
  };
}

export async function createSmartBackupZipFile({
  targetFilePath,
  smartData,
  includeUploadsDir = false,
  uploadsDir = '',
}) {
  const built = await createSmartBackupZipBuffer({
    smartData,
    includeUploadsDir,
    uploadsDir,
  });

  const dir = path.dirname(targetFilePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(targetFilePath, built.buffer);

  return {
    filePath: targetFilePath,
    filename: path.basename(targetFilePath),
    size: built.buffer.length,
    envelope: built.envelope,
    uploadManifest: built.uploadManifest,
  };
}

export async function createSmartSnapshot({
  backupsRootDir,
  smartData,
  backupKind = 'manual',
  createdBy = 'system',
  createdDateJalali = '',
  maxRetained = 25,
}) {
  const smartDir = getSmartBackupDir(backupsRootDir);
  const engine = isPostgresConfigured() ? 'postgresql' : 'json';
  const envelope = buildSmartBackupEnvelope(smartData, engine);

  if (backupKind === 'auto') {
    const existing = fs
      .readdirSync(smartDir)
      .filter((f) => f.endsWith('.json.gz') || f.endsWith('.dlk'))
      .sort()
      .reverse();
    if (existing.length > 0) {
      try {
        const latestBuf = fs.readFileSync(path.join(smartDir, existing[0]));
        const decodedLatest = parseAndValidateSmartBackupPayload(latestBuf);
        if (decodedLatest?.checksumSha256 === envelope.checksumSha256) {
          return {
            skippedUnchanged: true,
            fileName: existing[0],
            checksumSha256: envelope.checksumSha256,
            recordCounts: envelope.recordCounts,
          };
        }
      } catch {}
    }
  }

  const snapRes = encodeAdaptiveJsonGzipSnapshot(envelope, MAX_COMPLETE_BACKUP_BYTES);
  const compressedBuffer = snapRes.buffer;
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = snapRes.encoding === 'dlk3br' ? 'dlk' : 'json.gz';
  const fileName = `Smart_${backupKind}_${ts}.${ext}`;
  const filePath = path.join(smartDir, fileName);
  fs.writeFileSync(filePath, compressedBuffer);

  try {
    const files = fs
      .readdirSync(smartDir)
      .filter((f) => f.endsWith('.json.gz') || f.endsWith('.dlk'))
      .sort();
    if (files.length > maxRetained) {
      files.slice(0, files.length - maxRetained).forEach((f) => {
        try {
          fs.unlinkSync(path.join(smartDir, f));
        } catch {}
      });
    }
  } catch {}

  const metadata = {
    id: `smart_bkp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    fileName,
    format: ext,
    backupKind,
    scope: 'smart_management',
    sizeBytes: snapRes.rawBytes,
    compressedSizeBytes: compressedBuffer.length,
    recordCounts: envelope.recordCounts,
    checksumSha256: envelope.checksumSha256,
    createdBy: String(createdBy || 'system'),
    createdAtMs: envelope.exportedAtMs,
    createdDateJalali: String(createdDateJalali || ''),
  };

  if (isPostgresConfigured()) {
    await recordSmartBackupMetadataInPg(metadata);
  }

  return {
    skippedUnchanged: false,
    ...metadata,
    filePath,
  };
}

export async function listSmartBackups(backupsRootDir) {
  const results = [];
  const seen = new Set();

  const smartDir = getSmartBackupDir(backupsRootDir);
  if (fs.existsSync(smartDir)) {
    for (const f of fs.readdirSync(smartDir)) {
      if (
        !f.endsWith('.zip') &&
        !f.endsWith('.json.gz') &&
        !f.endsWith('.sql') &&
        !f.endsWith('.json') &&
        !f.endsWith('.dlk')
      ) {
        continue;
      }
      const fp = path.join(smartDir, f);
      const stat = fs.statSync(fp);
      if (!stat.isFile()) continue;
      seen.add(f);
      results.push({
        name: f,
        size: stat.size,
        date: stat.mtime,
        scope: 'smart_management',
      });
    }
  }

  // Backward compatibility: list legacy root backups (excluding companies/ and ERP_* files)
  if (fs.existsSync(backupsRootDir)) {
    for (const f of fs.readdirSync(backupsRootDir)) {
      if (f === 'companies' || f === 'smart' || f.startsWith('ERP_')) continue;
      if (
        !(
          f.startsWith('AutoBackup_') ||
          f.startsWith('Full_Backup_') ||
          f.startsWith('Smart_') ||
          f.endsWith('.zip') ||
          f.endsWith('.dlk')
        )
      ) {
        continue;
      }
      if (seen.has(f)) continue;
      const fp = path.join(backupsRootDir, f);
      const stat = fs.statSync(fp);
      if (!stat.isFile()) continue;
      results.push({
        name: f,
        size: stat.size,
        date: stat.mtime,
        scope: 'smart_management',
      });
    }
  }

  const pgMeta = isPostgresConfigured() ? await listSmartBackupsFromPg(50).catch(() => []) : [];
  const pgMap = new Map(pgMeta.map((m) => [m.fileName, m]));

  return results
    .map((r) => {
      const meta = pgMap.get(r.name);
      return {
        ...r,
        backupKind: meta?.backupKind || (r.name.includes('Auto') || r.name.includes('_auto_') ? 'auto' : 'manual'),
        checksumSha256: meta?.checksumSha256 || null,
        recordCounts: meta?.recordCounts || null,
      };
    })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export function resolveSmartBackupFilePath(backupsRootDir, rawFilename) {
  const fileName = path.basename(String(rawFilename || ''));
  if (!fileName || fileName.startsWith('ERP_')) return null;

  const smartDir = path.resolve(getSmartBackupDir(backupsRootDir));
  const smartCandidate = path.resolve(smartDir, fileName);
  if (smartCandidate.startsWith(smartDir + path.sep) && fs.existsSync(smartCandidate)) {
    return smartCandidate;
  }

  const rootDir = path.resolve(backupsRootDir);
  const rootCandidate = path.resolve(rootDir, fileName);
  if (
    rootCandidate.startsWith(rootDir + path.sep) &&
    fs.existsSync(rootCandidate) &&
    fs.statSync(rootCandidate).isFile()
  ) {
    return rootCandidate;
  }
  return null;
}

function tryExtractSmartEnvelopeFromSql(sqlText) {
  return tryExtractCompactOrBase64EnvelopeFromSql(sqlText);
}

export function parseAndValidateSmartBackupPayload(input) {
  let parsed = null;
  let zipInstance = null;

  if (Buffer.isBuffer(input)) {
    if (isDlkCompactBuffer(input)) {
      parsed = decodeCompactBinary(input);
    } else if (input.length >= 2 && input[0] === 0x1f && input[1] === 0x8b) {
      const gunzippedBuf = zlib.gunzipSync(input);
      if (isDlkCompactBuffer(gunzippedBuf)) {
        parsed = decodeCompactBinary(gunzippedBuf);
      } else {
        const gunzipped = gunzippedBuf.toString('utf8');
        parsed = tryExtractSmartEnvelopeFromSql(gunzipped) || JSON.parse(gunzipped);
      }
    } else if (input.length >= 2 && input[0] === 0x50 && input[1] === 0x4b) {
      zipInstance = new AdmZip(input);
      const entries = zipInstance.getEntries().filter((e) => !e.isDirectory);
      const smartDlkEntry = entries.find((e) => /^Smart_Compact_.*\.dlk$/i.test(path.basename(e.entryName)))
        || entries.find((e) => e.entryName.endsWith('.dlk'));
      const smartJsonEntry = entries.find((e) => /^Smart_Snapshot_.*\.json$/i.test(path.basename(e.entryName)));
      const legacyDbEntry = entries.find((e) => e.entryName === 'database.json' || path.basename(e.entryName) === 'database.json');
      const smartSqlEntry = entries.find((e) => /^Smart_Postgres_.*\.sql$/i.test(path.basename(e.entryName)));
      const anyJsonEntry = entries.find((e) => e.entryName.endsWith('.json') && path.basename(e.entryName) !== 'uploads_manifest.json');
      const anySqlEntry = entries.find((e) => e.entryName.endsWith('.sql'));

      if (smartDlkEntry) {
        parsed = decodeCompactBinary(smartDlkEntry.getData());
      } else if (smartJsonEntry) {
        parsed = JSON.parse(smartJsonEntry.getData().toString('utf8'));
      } else if (legacyDbEntry) {
        parsed = JSON.parse(legacyDbEntry.getData().toString('utf8'));
      } else if (smartSqlEntry) {
        parsed = tryExtractSmartEnvelopeFromSql(smartSqlEntry.getData().toString('utf8'));
      } else if (anyJsonEntry) {
        parsed = JSON.parse(anyJsonEntry.getData().toString('utf8'));
      } else if (anySqlEntry) {
        parsed = tryExtractSmartEnvelopeFromSql(anySqlEntry.getData().toString('utf8'));
      }
      if (!parsed) {
        throw new Error('فایل ZIP فاقد فایل پشتیبان معتبر بخش مدیریت هوشمند است.');
      }
    } else {
      const rawText = input.toString('utf8');
      parsed = tryExtractSmartEnvelopeFromSql(rawText) || JSON.parse(rawText);
    }
  } else if (typeof input === 'string') {
    parsed = tryExtractSmartEnvelopeFromSql(input) || JSON.parse(input);
  } else if (input && typeof input === 'object') {
    parsed = input;
  }

  parsed = decodeJsonOrDlkContainer(parsed);

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('ساختار فایل پشتیبان نامعتبر است.');
  }

  // Strict guard: Reject Company Accounting backups so they never accidentally restore into Smart Management
  if (
    parsed.formatVersion === 'delkam-erp-company-backup-v2' ||
    parsed.isolatedPerCompany === true ||
    (parsed.state && !parsed.users && !parsed.settings && (Array.isArray(parsed.state.chartOfAccounts) || Array.isArray(parsed.state.vouchers))) ||
    (!parsed.users && !parsed.settings && (Array.isArray(parsed.chartOfAccounts) || Array.isArray(parsed.vouchers)))
  ) {
    throw new Error('فایل انتخاب‌شده بکاپ اختصاصی «حسابداری شرکت‌ها» است. لطفاً آن را از بخش حسابداری صنعتی شرکت‌ها بازیابی کنید.');
  }

  let extractedData = null;
  if (parsed.formatVersion === 'delkam-smart-core-backup-v2' && parsed.data && typeof parsed.data === 'object') {
    const restoredData = restoreSmartDataFromCompact(parsed.data);
    if (parsed.checksumSha256 && !verifyFlexibleSha256(restoredData, parsed.checksumSha256)) {
      throw new Error('کنترل اصالت (SHA-256) فایل پشتیبان ناموفق بود؛ فایل آسیب دیده یا تغییر یافته است.');
    }
    extractedData = extractSmartManagementState(restoredData);
  } else if (parsed.settings || parsed.users || parsed.orders || parsed.exitPermits || parsed.messages) {
    // Legacy database.json or offline JSON cache backup
    extractedData = extractSmartManagementState(restoreSmartDataFromCompact(parsed));
  } else {
    throw new Error('فایل انتخاب‌شده فاقد ساختار معتبر پشتیبان مدیریت هوشمند است.');
  }

  return {
    smartData: extractedData,
    zipInstance,
    recordCounts: computeSmartRecordCounts(extractedData),
    checksumSha256: computeCanonicalSha256(extractedData),
  };
}

export async function restoreSmartBackup({
  backupsRootDir,
  currentDb,
  backupInput,
  restoredBy = 'system',
  createdDateJalali = '',
  extractUploadsFn = null,
  saveImmediateFn,
}) {
  const validated = parseAndValidateSmartBackupPayload(backupInput);

  // Automatic pre-restore safety snapshot of current Smart Management data
  if (currentDb && typeof currentDb === 'object') {
    await createSmartSnapshot({
      backupsRootDir,
      smartData: extractSmartManagementState(currentDb),
      backupKind: 'pre_restore',
      createdBy: restoredBy,
      createdDateJalali,
    }).catch(() => {});
  }

  // Strictly preserve existing Industrial ERP / Company Accounting state in memory & PostgreSQL
  const preservedIndustrialErp = currentDb?.industrialErp;
  const restoredFullDb = {
    ...validated.smartData,
    ...(preservedIndustrialErp ? { industrialErp: preservedIndustrialErp } : {}),
  };

  if (typeof saveImmediateFn === 'function') {
    const savedOk = await saveImmediateFn(restoredFullDb, { forceFullSync: true, isExplicitRestore: true });
    if (savedOk === false) {
      throw new Error('ذخیره اطلاعات بازیابی‌شده در دیتابیس PostgreSQL ناموفق بود؛ لطفاً فعال بودن سرویس PostgreSQL و فضای خالی دیسک را بررسی کنید.');
    }
  }

  let uploadsRestored = false;
  if (validated.zipInstance && typeof extractUploadsFn === 'function') {
    uploadsRestored = Boolean(extractUploadsFn(validated.zipInstance));
  }

  return {
    mode: validated.zipInstance ? 'zip' : 'db',
    uploadsRestored,
    recordCounts: validated.recordCounts,
    checksumSha256: validated.checksumSha256,
  };
}
