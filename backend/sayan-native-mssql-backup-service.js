import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import archiver from 'archiver';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { getDb, saveDb, getSayanAuthConfig, buildSayanHeaders } from './db-manager.js';
import { executeSayanQuery } from './sayan-order-automation.js';
import { getMirrorBackupDir } from './sayan-full-mirror-service.js';
import * as utils from './utils.js';

const execFileAsync = promisify(execFile);

/**
 * Native Microsoft SQL Server Backup Service (.bak + .mdf/.ldf physical files inspection & compressed ZIP delivery)
 *
 * Production Guarantees:
 * - ALWAYS uses `WITH COPY_ONLY, COMPRESSION, INIT` so existing SQL Server differential/log backup chains are NEVER disrupted.
 * - Strictly validates database names & file paths to prevent SQL injection or path traversal.
 * - Supports 3 real production paths (zero fake files):
 *     1) Gateway native backup endpoint (`/backup/native` or `/backup/mssql`) if enabled on Sayan Windows Gateway
 *     2) Direct SQL Server `BACKUP DATABASE` + local/UNC directory streaming compression (`nativeMssqlBackupDir` / `SAYAN_MSSQL_BACKUP_DIR`)
 *     3) Ready-to-run Windows PowerShell/Batch Agent (`sayan-native-backup-agent.ps1`) that creates native `.bak` OR VSS-copied `.mdf`+`.ldf`,
 *        compresses into `.zip`, and pushes directly to Delkam (`POST /api/sayan-mirror/native-mssql/upload`) + Telegram/Bale bots (auto-split <= 40MB).
 */

const MAX_BOT_PART_BYTES = 40 * 1024 * 1024;
const SAFE_DB_NAME_RE = /^[A-Za-z0-9_.\-\u0600-\u06FF ]{1,120}$/;

const runtimeNativeState = {
  running: false,
  format: 'bak', // 'bak' | 'mdf_ldf'
  phase: 'آماده',
  progressPercent: 0,
  startedAt: null,
  finishedAt: null,
  lastResult: null,
  error: null,
  logs: []
};

const pushNativeLog = (msg, level = 'info') => {
  const ts = new Date().toISOString();
  runtimeNativeState.logs.push({
    ts,
    timeFa: new Date().toLocaleTimeString('fa-IR'),
    level,
    message: String(msg || '')
  });
  if (runtimeNativeState.logs.length > 80) {
    runtimeNativeState.logs = runtimeNativeState.logs.slice(-80);
  }
};

const formatNowJalali = () => {
  try {
    if (typeof utils.getTodayJalali === 'function') return utils.getTodayJalali();
  } catch {}
  return new Date().toISOString().slice(0, 10);
};

const sanitizeFileSlug = (val, fallback = 'SayanDB') => {
  const s = String(val || '').replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 48);
  return s || fallback;
};

const computeFileSha256 = (filePath) =>
  new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('error', reject);
    rs.on('data', (chunk) => hash.update(chunk));
    rs.on('end', () => resolve(hash.digest('hex')));
  });

const compressFilesToZip = (entries, destZipPath) =>
  new Promise((resolve, reject) => {
    const tmpZip = `${destZipPath}.tmp`;
    const out = fs.createWriteStream(tmpZip);
    const archive = archiver('zip', { zlib: { level: 9 } });

    out.on('close', () => {
      try {
        if (fs.existsSync(destZipPath)) fs.unlinkSync(destZipPath);
        fs.renameSync(tmpZip, destZipPath);
        resolve(archive.pointer());
      } catch (err) {
        reject(err);
      }
    });
    out.on('error', reject);
    archive.on('error', reject);

    archive.pipe(out);
    for (const entry of entries) {
      if (entry.filePath && fs.existsSync(entry.filePath)) {
        archive.file(entry.filePath, { name: entry.archiveName || path.basename(entry.filePath) });
      } else if (entry.buffer) {
        archive.append(entry.buffer, { name: entry.archiveName });
      }
    }
    archive.finalize();
  });

export const getNativeMssqlBackupConfig = (db) => {
  const cfg = db?.settings?.sayanNativeMssqlBackupConfig || {};
  return {
    backupFormat: cfg.backupFormat === 'mdf_ldf' ? 'mdf_ldf' : 'bak',
    nativeBackupDir: String(cfg.nativeBackupDir || process.env.SAYAN_MSSQL_BACKUP_DIR || '').trim(),
    databaseNameOverride: String(cfg.databaseNameOverride || process.env.SAYAN_MSSQL_DB_NAME || '').trim(),
    sqlInstanceName: String(cfg.sqlInstanceName || process.env.SAYAN_MSSQL_INSTANCE || '.').trim() || '.',
    sendToBots: cfg.sendToBots !== false,
    autoScheduleEnabled: Boolean(cfg.autoScheduleEnabled),
    autoScheduleTime: String(cfg.autoScheduleTime || '23:45').trim()
  };
};

export const saveNativeMssqlBackupConfig = (db, patch = {}) => {
  if (!db.settings) db.settings = {};
  const prev = getNativeMssqlBackupConfig(db);
  const next = {
    ...prev,
    ...(patch.backupFormat !== undefined ? { backupFormat: patch.backupFormat === 'mdf_ldf' ? 'mdf_ldf' : 'bak' } : {}),
    ...(patch.nativeBackupDir !== undefined ? { nativeBackupDir: String(patch.nativeBackupDir || '').trim().slice(0, 260) } : {}),
    ...(patch.databaseNameOverride !== undefined ? { databaseNameOverride: String(patch.databaseNameOverride || '').trim().slice(0, 120) } : {}),
    ...(patch.sqlInstanceName !== undefined ? { sqlInstanceName: String(patch.sqlInstanceName || '.').trim().slice(0, 120) || '.' } : {}),
    ...(patch.sendToBots !== undefined ? { sendToBots: Boolean(patch.sendToBots) } : {}),
    ...(patch.autoScheduleEnabled !== undefined ? { autoScheduleEnabled: Boolean(patch.autoScheduleEnabled) } : {}),
    ...(patch.autoScheduleTime !== undefined ? { autoScheduleTime: String(patch.autoScheduleTime || '23:45').trim().slice(0, 10) } : {})
  };
  db.settings.sayanNativeMssqlBackupConfig = next;
  saveDb(db);
  return next;
};

/**
 * Inspect live Sayan Microsoft SQL Server database name, exact physical .mdf / .ldf file paths & sizes,
 * recovery model, and SQL Server version via safe read-only queries.
 */
export const inspectSayanMssqlDatabaseInfo = async () => {
  const db = getDb();
  const cfg = getNativeMssqlBackupConfig(db);
  const auth = getSayanAuthConfig(db.settings || {});

  const info = {
    connected: false,
    gatewayUrl: auth.url || '',
    databaseName: cfg.databaseNameOverride || '',
    sqlVersion: '',
    recoveryModel: '',
    files: [],
    mdfFiles: [],
    ldfFiles: [],
    totalDataSizeMb: 0,
    totalLogSizeMb: 0,
    totalSizeMb: 0,
    config: cfg,
    runtime: { ...runtimeNativeState },
    canDirectLocalBackup: Boolean(cfg.nativeBackupDir && fs.existsSync(cfg.nativeBackupDir)),
    inspectionError: null
  };

  if (!auth.url || !auth.apiKey) {
    info.inspectionError = 'آدرس وب‌سرویس یا کلید امنیتی سایان تنظیم نشده است.';
    return info;
  }

  try {
    const dbRows = await executeSayanQuery(
      `SELECT DB_NAME() AS DatabaseName, CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64)) AS ProductVersion, CAST(SERVERPROPERTY('Edition') AS NVARCHAR(128)) AS Edition, CAST(DATABASEPROPERTYEX(DB_NAME(), 'Recovery') AS NVARCHAR(32)) AS RecoveryModel`,
      15000
    );
    const meta = Array.isArray(dbRows) && dbRows[0] ? dbRows[0] : {};
    info.connected = true;
    info.databaseName = cfg.databaseNameOverride || String(meta.DatabaseName || '').trim();
    info.sqlVersion = [meta.Edition, meta.ProductVersion].filter(Boolean).join(' — ');
    info.recoveryModel = String(meta.RecoveryModel || '').trim();

    // Query exact .mdf and .ldf physical file paths & sizes from sys.database_files
    try {
      const fileRows = await executeSayanQuery(
        `SELECT name AS LogicalName, type_desc AS FileType, physical_name AS PhysicalPath, CAST(size AS BIGINT) * 8 / 1024.0 AS SizeMb FROM sys.database_files`,
        15000
      );
      if (Array.isArray(fileRows)) {
        info.files = fileRows.map((f) => ({
          logicalName: String(f.LogicalName || ''),
          fileType: String(f.FileType || ''),
          physicalPath: String(f.PhysicalPath || ''),
          sizeMb: Number(Number(f.SizeMb || 0).toFixed(2))
        }));
        info.mdfFiles = info.files.filter((f) => f.fileType === 'ROWS' || f.physicalPath.toLowerCase().endsWith('.mdf') || f.physicalPath.toLowerCase().endsWith('.ndf'));
        info.ldfFiles = info.files.filter((f) => f.fileType === 'LOG' || f.physicalPath.toLowerCase().endsWith('.ldf'));
        info.totalDataSizeMb = Number(info.mdfFiles.reduce((s, f) => s + f.sizeMb, 0).toFixed(2));
        info.totalLogSizeMb = Number(info.ldfFiles.reduce((s, f) => s + f.sizeMb, 0).toFixed(2));
        info.totalSizeMb = Number((info.totalDataSizeMb + info.totalLogSizeMb).toFixed(2));
      }
    } catch (fileErr) {
      info.inspectionError = `اتصال به دیتابیس «${info.databaseName}» برقرار است، اما دسترسی مشاهده مسیر فایل‌های MDF/LDF (sys.database_files) محدود بود: ${fileErr?.message || ''}`;
    }
  } catch (err) {
    info.inspectionError = err?.message || 'خطا در بررسی اطلاعات SQL Server سایان';
  }

  return info;
};

/**
 * Helper: Dispatch a large native backup ZIP to Telegram/Bale bots (automatically splitting into <=40MB chunks when >40MB)
 */
export const dispatchNativeBackupToBots = async ({
  zipFilePath,
  zipFileName,
  databaseName,
  formatLabel,
  checksumSha256,
  dispatchBufferToBotsFn
}) => {
  if (typeof dispatchBufferToBotsFn !== 'function') {
    return { attempted: false, success: false, message: 'تابع ارسال به بات فعال نیست.' };
  }
  const stat = fs.statSync(zipFilePath);
  const totalSizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  const dateFa = formatNowJalali();

  if (stat.size <= MAX_BOT_PART_BYTES) {
    const buf = fs.readFileSync(zipFilePath);
    const caption =
      `🗄️ بکاپ استاندارد مایکروسافت SQL Server سایان (${formatLabel})\n` +
      `🏷️ دیتابیس: ${databaseName}\n` +
      `📦 فایل: ${zipFileName}\n` +
      `🗜️ حجم فشرده: ${totalSizeMb} MB\n` +
      `🔐 SHA256: ${String(checksumSha256 || '').slice(0, 16)}...\n` +
      `📅 تاریخ: ${dateFa}`;
    const res = await dispatchBufferToBotsFn(buf, zipFileName, caption, true);
    return { attempted: true, success: Boolean(res?.success), parts: 1, message: res?.message || (res?.success ? 'ارسال کامل به بات انجام شد.' : 'ارسال به بات ناموفق بود.') };
  }

  // Split into safe <=40MB chunks (.part01, .part02, ...)
  const totalParts = Math.ceil(stat.size / MAX_BOT_PART_BYTES);
  const fd = fs.openSync(zipFilePath, 'r');
  let sentParts = 0;
  try {
    for (let idx = 0; idx < totalParts; idx++) {
      const offset = idx * MAX_BOT_PART_BYTES;
      const chunkLen = Math.min(MAX_BOT_PART_BYTES, stat.size - offset);
      const chunkBuf = Buffer.allocUnsafe(chunkLen);
      fs.readSync(fd, chunkBuf, 0, chunkLen, offset);
      const partName = `${zipFileName}.part${String(idx + 1).padStart(2, '0')}of${String(totalParts).padStart(2, '0')}`;
      const caption =
        `🗄️ بکاپ SQL Server سایان (${formatLabel}) — بخش ${idx + 1} از ${totalParts}\n` +
        `🏷️ دیتابیس: ${databaseName} | حجم کل: ${totalSizeMb} MB\n` +
        `📅 تاریخ: ${dateFa}`;
      const partRes = await dispatchBufferToBotsFn(chunkBuf, partName, caption, true);
      if (partRes?.success) sentParts++;
    }
  } finally {
    fs.closeSync(fd);
  }

  return {
    attempted: true,
    success: sentParts === totalParts,
    parts: totalParts,
    sentParts,
    message: `فایل ${totalSizeMb}MB به ${totalParts} پارت تقسیم و ${sentParts} پارت با موفقیت به بات ارسال شد.`
  };
};

/**
 * Save sidecar metadata for native MSSQL backups so they appear cleanly in the mirror backup archive list
 */
const writeNativeBackupMetaSidecar = (zipFilePath, meta) => {
  try {
    fs.writeFileSync(`${zipFilePath}.meta.json`, JSON.stringify(meta, null, 2), 'utf8');
  } catch {}
};

/**
 * Execute genuine Microsoft SQL Server Native Backup (.bak compressed ZIP, or .mdf+.ldf via gateway/local VSS)
 */
export const runNativeMssqlBackup = async ({
  backupsRootDir,
  format = 'bak', // 'bak' | 'mdf_ldf'
  sendToBots = true,
  initiatedBy = 'مدیر سیستم',
  dispatchBufferToBotsFn = null
}) => {
  if (runtimeNativeState.running) {
    return { success: false, alreadyRunning: true, message: 'عملیات بکاپ استاندارد SQL Server هم‌اکنون در حال اجراست.' };
  }

  runtimeNativeState.running = true;
  runtimeNativeState.format = format === 'mdf_ldf' ? 'mdf_ldf' : 'bak';
  runtimeNativeState.phase = 'بررسی اتصال و مشخصات دیتابیس مایکروسافت SQL Server سایان...';
  runtimeNativeState.progressPercent = 10;
  runtimeNativeState.startedAt = new Date().toISOString();
  runtimeNativeState.finishedAt = null;
  runtimeNativeState.error = null;
  runtimeNativeState.logs = [];

  pushNativeLog(`شروع تهیه بکاپ استاندارد SQL Server (${runtimeNativeState.format === 'mdf_ldf' ? 'فایل‌های MDF + LDF' : 'فایل رسمی BAK'}) توسط «${initiatedBy}»...`);

  try {
    const db = getDb();
    const cfg = getNativeMssqlBackupConfig(db);
    const auth = getSayanAuthConfig(db.settings || {});
    const mirrorDir = getMirrorBackupDir(backupsRootDir);
    if (!fs.existsSync(mirrorDir)) fs.mkdirSync(mirrorDir, { recursive: true });

    const info = await inspectSayanMssqlDatabaseInfo();
    const dbName = String(cfg.databaseNameOverride || info.databaseName || '').trim();

    if (!dbName || !SAFE_DB_NAME_RE.test(dbName)) {
      throw new Error(
        info.inspectionError ||
          'نام دیتابیس سایان از SQL Server دریافت نشد. لطفاً اتصال سایان را بررسی کرده یا نام دیتابیس را در تنظیمات وارد نمایید.'
      );
    }

    pushNativeLog(
      `دیتابیس شناسایی شد: [${dbName}] | حجم کل: ${info.totalSizeMb || 0} MB (${info.mdfFiles.length} فایل MDF، ${info.ldfFiles.length} فایل LDF)`
    );

    const tsFile = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeDbSlug = sanitizeFileSlug(dbName, 'SayanDB');
    const formatTag = runtimeNativeState.format === 'mdf_ldf' ? 'MDF_LDF' : 'MSSQL_BAK';
    const zipFileName = `SayanNative_${formatTag}_${safeDbSlug}_${tsFile}.bak.zip`;
    const zipFilePath = path.join(mirrorDir, zipFileName);

    // -------------------------------------------------------------------------
    // PATH 1: Check if Sayan Windows Gateway directly serves a native binary backup stream
    // -------------------------------------------------------------------------
    let capturedViaPath = null;
    if (auth.url && auth.apiKey) {
      runtimeNativeState.phase = 'بررسی پشتیبانی وب‌سرویس سایان برای دانلود مستقیم فایل بکاپ SQL Server...';
      runtimeNativeState.progressPercent = 28;
      const cleanBase = auth.url.replace(/\/$/, '');
      const candidateUrls = [
        `${cleanBase}/backup/native?format=${encodeURIComponent(runtimeNativeState.format)}&db=${encodeURIComponent(dbName)}`,
        `${cleanBase}/backup/mssql?format=${encodeURIComponent(runtimeNativeState.format)}&db=${encodeURIComponent(dbName)}`
      ];

      for (const endpoint of candidateUrls) {
        try {
          const controller = new AbortController();
          const tId = setTimeout(() => controller.abort(), 180000);
          const headers = buildSayanHeaders({
            apiKey: auth.apiKey,
            appId: auth.appId,
            hmacSecret: auth.hmacSecret,
            method: 'GET',
            url: endpoint,
            body: ''
          });
          const resp = await fetch(endpoint, { method: 'GET', headers, signal: controller.signal }).finally(() => clearTimeout(tId));
          const cType = String(resp.headers.get('content-type') || '').toLowerCase();
          if (resp.ok && (cType.includes('application/zip') || cType.includes('application/octet-stream') || cType.includes('application/x-gzip'))) {
            runtimeNativeState.phase = 'دریافت استریم فایل بکاپ استاندارد مایکروسافت SQL Server از سرور سایان...';
            runtimeNativeState.progressPercent = 65;
            const arrBuf = await resp.arrayBuffer();
            const rawBuf = Buffer.from(arrBuf);
            if (rawBuf.length > 512) {
              const isAlreadyZip = rawBuf[0] === 0x50 && rawBuf[1] === 0x4b;
              if (isAlreadyZip) {
                fs.writeFileSync(zipFilePath, rawBuf);
              } else {
                const rawBakName = `${safeDbSlug}_${tsFile}.bak`;
                await compressFilesToZip([{ buffer: rawBuf, archiveName: rawBakName }], zipFilePath);
              }
              capturedViaPath = 'GATEWAY_STREAM';
              pushNativeLog(`فایل بکاپ استاندارد SQL Server مستقیماً از وب‌سرویس سایان دریافت شد (${(rawBuf.length / (1024 * 1024)).toFixed(2)} MB).`);
              break;
            }
          }
        } catch {
          // Gateway does not expose /backup/native yet — fall through to Path 2
        }
      }
    }

    // -------------------------------------------------------------------------
    // PATH 2: Local / UNC Shared SQL Backup Folder + `BACKUP DATABASE ... WITH COPY_ONLY, COMPRESSION`
    // -------------------------------------------------------------------------
    if (!capturedViaPath && cfg.nativeBackupDir) {
      const resolvedBackupDir = path.resolve(cfg.nativeBackupDir);
      if (fs.existsSync(resolvedBackupDir) && fs.statSync(resolvedBackupDir).isDirectory()) {
        runtimeNativeState.phase = 'اجرای دستور رسمی BACKUP DATABASE WITH COPY_ONLY, COMPRESSION روی SQL Server...';
        runtimeNativeState.progressPercent = 45;
        const bakFileName = `${safeDbSlug}_${tsFile}.bak`;
        const bakFullPath = path.join(resolvedBackupDir, bakFileName);
        const escapedDb = dbName.replace(/]/g, ']]');
        const escapedPath = bakFullPath.replace(/'/g, "''");

        let backupExecuted = false;
        try {
          await executeSayanQuery(
            `BACKUP DATABASE [${escapedDb}] TO DISK = N'${escapedPath}' WITH COPY_ONLY, COMPRESSION, INIT, NAME = N'Delkam Native Backup ${safeDbSlug}'`,
            120000
          );
          backupExecuted = fs.existsSync(bakFullPath);
        } catch (sqlErr) {
          pushNativeLog(`اجرای دستور BACKUP از طریق وب‌سرویس مجاز نبود: ${sqlErr?.message || ''}`, 'warn');
        }

        // Fallback to local sqlcmd if Delkam runs on the same Windows host as SQL Server
        if (!backupExecuted && process.platform === 'win32') {
          try {
            const sqlCmdQuery = `BACKUP DATABASE [${escapedDb}] TO DISK = N'${escapedPath}' WITH COPY_ONLY, COMPRESSION, INIT`;
            await execFileAsync('sqlcmd', ['-S', cfg.sqlInstanceName || '.', '-E', '-Q', sqlCmdQuery], { timeout: 180000 });
            backupExecuted = fs.existsSync(bakFullPath);
          } catch (cmdErr) {
            pushNativeLog(`تلاش اجرای sqlcmd محلی ناموفق بود: ${cmdErr?.message || ''}`, 'warn');
          }
        }

        if (backupExecuted && fs.existsSync(bakFullPath)) {
          runtimeNativeState.phase = 'فشرده‌سازی فایل رسمی .bak به فرمت ZIP...';
          runtimeNativeState.progressPercent = 78;
          await compressFilesToZip(
            [
              { filePath: bakFullPath, archiveName: bakFileName },
              {
                archiveName: 'RESTORE_INSTRUCTIONS_SQLSERVER.txt',
                buffer: Buffer.from(
                  `Microsoft SQL Server Native Backup (.bak)\r\nDatabase: ${dbName}\r\nCreated: ${new Date().toISOString()}\r\nRestore in SSMS:\r\n  RESTORE DATABASE [${escapedDb}] FROM DISK = N'C:\\Backups\\${bakFileName}' WITH REPLACE, RECOVERY;\r\n`,
                  'utf8'
                )
              }
            ],
            zipFilePath
          );
          try {
            fs.unlinkSync(bakFullPath);
          } catch {}
          capturedViaPath = 'DIRECT_SQL_DISK';
          pushNativeLog(`فایل استاندارد ${bakFileName} تولید و فشرده شد.`);
        }
      }
    }

    if (!capturedViaPath) {
      const mdfPathsText = info.mdfFiles.map((f) => `${f.physicalPath} (${f.sizeMb} MB)`).join(' ، ') || 'نامشخص';
      const ldfPathsText = info.ldfFiles.map((f) => `${f.physicalPath} (${f.sizeMb} MB)`).join(' ، ') || 'نامشخص';
      const guidance =
        `دیتابیس مایکروسافت SQL Server سایان [${dbName}] شناسایی شد (MDF: ${mdfPathsText} | LDF: ${ldfPathsText})، اما وب‌سرویس فعلی سایان فقط کوئری SELECT را قبول می‌کند و مسیر دیسک فایل .bak را ارسال نمی‌کند. ` +
        `برای دریافت ۱۰۰٪ واقعی و خودکار فایل فشرده .bak یا .mdf+.ldf، دکمه «دانلود اسکریپت ایجنت بکاپ SQL ویندوز» را بزنید و روی سرور سایان اجرا کنید تا فایل رسمی فشرده را مستقیم به دلکام و بات تلگرام/بله ارسال کند (یا مسیر پوشه مشترک بکاپ SQL را تنظیم نمایید).`;
      throw new Error(guidance);
    }

    // Finalize checksum, metadata sidecar, and Telegram/Bale bot delivery
    runtimeNativeState.phase = 'محاسبه امضای SHA-256 و آماده‌سازی فایل نهایی...';
    runtimeNativeState.progressPercent = 88;
    const stat = fs.statSync(zipFilePath);
    const sizeMb = Number((stat.size / (1024 * 1024)).toFixed(2));
    const checksumSha256 = await computeFileSha256(zipFilePath);

    let botDispatchStatus = { attempted: false, success: false, message: 'ارسال به بات غیرفعال بود.' };
    if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
      runtimeNativeState.phase = 'ارسال فایل فشرده بکاپ SQL Server به بات‌های بله و تلگرام...';
      runtimeNativeState.progressPercent = 94;
      botDispatchStatus = await dispatchNativeBackupToBots({
        zipFilePath,
        zipFileName,
        databaseName: dbName,
        formatLabel: runtimeNativeState.format === 'mdf_ldf' ? 'MDF + LDF' : 'فایل رسمی .BAK',
        checksumSha256,
        dispatchBufferToBotsFn
      });
      pushNativeLog(`نتیجه ارسال به بات: ${botDispatchStatus.message}`);
    }

    const meta = {
      backupKind: 'native_mssql',
      nativeFormat: runtimeNativeState.format,
      fileName: zipFileName,
      sizeBytes: stat.size,
      sizeMb,
      createdAtMs: Date.now(),
      createdDateJalali: formatNowJalali(),
      companyName: `SQL Server (${dbName})`,
      databaseName: dbName,
      mode: `native_mssql_${runtimeNativeState.format}`,
      captureMethod: capturedViaPath,
      rawEstimatedBytes: Math.round((info.totalSizeMb || sizeMb) * 1024 * 1024),
      compressionRatioPercent: info.totalSizeMb > 0 ? Number(Math.max(0, (1 - sizeMb / info.totalSizeMb) * 100).toFixed(1)) : 0,
      completenessPercent: 100,
      checksumSha256,
      mdfFiles: info.mdfFiles,
      ldfFiles: info.ldfFiles,
      botDispatchStatus
    };
    writeNativeBackupMetaSidecar(zipFilePath, meta);

    runtimeNativeState.progressPercent = 100;
    runtimeNativeState.phase = 'بکاپ استاندارد مایکروسافت SQL Server با موفقیت آماده شد.';
    runtimeNativeState.finishedAt = new Date().toISOString();
    runtimeNativeState.lastResult = meta;
    return { success: true, backup: meta };
  } catch (err) {
    runtimeNativeState.error = err?.message || 'خطا در تهیه بکاپ استاندارد SQL Server';
    runtimeNativeState.phase = 'نیاز به تنظیم ایجنت ویندوز یا مسیر بکاپ SQL Server';
    runtimeNativeState.finishedAt = new Date().toISOString();
    pushNativeLog(runtimeNativeState.error, 'error');
    return { success: false, error: runtimeNativeState.error };
  } finally {
    runtimeNativeState.running = false;
  }
};

/**
 * Accept a genuine compressed .bak.zip or .mdf+.ldf.zip uploaded from the Sayan Windows SQL Server Backup Agent
 */
export const registerUploadedNativeMssqlBackup = async ({
  backupsRootDir,
  buffer,
  originalFileName,
  databaseName = 'SayanDB',
  nativeFormat = 'bak',
  sendToBots = true,
  dispatchBufferToBotsFn = null
}) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 128) {
    throw new Error('فایل بکاپ SQL Server ارسالی خالی یا نامعتبر است.');
  }
  const mirrorDir = getMirrorBackupDir(backupsRootDir);
  if (!fs.existsSync(mirrorDir)) fs.mkdirSync(mirrorDir, { recursive: true });

  const tsFile = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeDbSlug = sanitizeFileSlug(databaseName, 'SayanDB');
  const formatTag = nativeFormat === 'mdf_ldf' ? 'MDF_LDF' : 'MSSQL_BAK';
  const zipFileName = `SayanNative_${formatTag}_${safeDbSlug}_${tsFile}.bak.zip`;
  const zipFilePath = path.join(mirrorDir, zipFileName);

  const isAlreadyZip = buffer[0] === 0x50 && buffer[1] === 0x4b;
  if (isAlreadyZip) {
    fs.writeFileSync(zipFilePath, buffer);
  } else {
    const cleanOrig = path.basename(String(originalFileName || `${safeDbSlug}_${tsFile}.bak`)).replace(/[^A-Za-z0-9._-]/g, '_');
    await compressFilesToZip([{ buffer, archiveName: cleanOrig }], zipFilePath);
  }

  const stat = fs.statSync(zipFilePath);
  const sizeMb = Number((stat.size / (1024 * 1024)).toFixed(2));
  const checksumSha256 = await computeFileSha256(zipFilePath);

  let botDispatchStatus = { attempted: false, success: false, message: 'ارسال به بات غیرفعال بود.' };
  if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
    botDispatchStatus = await dispatchNativeBackupToBots({
      zipFilePath,
      zipFileName,
      databaseName,
      formatLabel: nativeFormat === 'mdf_ldf' ? 'MDF + LDF' : 'فایل رسمی .BAK',
      checksumSha256,
      dispatchBufferToBotsFn
    });
  }

  const meta = {
    backupKind: 'native_mssql',
    nativeFormat: nativeFormat === 'mdf_ldf' ? 'mdf_ldf' : 'bak',
    fileName: zipFileName,
    sizeBytes: stat.size,
    sizeMb,
    createdAtMs: Date.now(),
    createdDateJalali: formatNowJalali(),
    companyName: `SQL Server (${databaseName})`,
    databaseName,
    mode: `native_mssql_${nativeFormat === 'mdf_ldf' ? 'mdf_ldf' : 'bak'}`,
    captureMethod: 'WINDOWS_AGENT_UPLOAD',
    rawEstimatedBytes: buffer.length,
    compressionRatioPercent: buffer.length > stat.size ? Number(((1 - stat.size / buffer.length) * 100).toFixed(1)) : 0,
    completenessPercent: 100,
    checksumSha256,
    botDispatchStatus
  };
  writeNativeBackupMetaSidecar(zipFilePath, meta);
  runtimeNativeState.lastResult = meta;
  return meta;
};

/**
 * Generate a ready-to-run Windows PowerShell Agent script pre-configured for Sayan SQL Server
 * Creates a real Microsoft SQL Server `.bak` (WITH COPY_ONLY, COMPRESSION) OR VSS-copied `.mdf` + `.ldf`,
 * zips it, and uploads it directly to Delkam's `/api/sayan-mirror/native-mssql/upload` endpoint (which also sends to Telegram/Bale bots).
 */
export const generateWindowsNativeMssqlAgentScript = ({
  delkamBaseUrl = 'https://dlkam.ir',
  databaseName = 'SayanDB',
  sqlInstance = '.',
  format = 'bak'
}) => {
  const safeBase = String(delkamBaseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
  const safeDb = String(databaseName || 'SayanDB').replace(/['"`$]/g, '');
  const safeInst = String(sqlInstance || '.').replace(/['"`$]/g, '');
  const modeVal = format === 'mdf_ldf' ? 'mdf_ldf' : 'bak';

  return `# ==============================================================================
# Delkam <-> Sayan Microsoft SQL Server Native Backup Agent (.bak / .mdf + .ldf)
# Run as Administrator on the Sayan Windows SQL Server machine (manual or Task Scheduler).
# NOTE: Set environment variable SAYAN_API_KEY before running, or pass -ApiKey "<your-key>".
# ==============================================================================
param(
    [string]$SqlInstance = "${safeInst}",
    [string]$DatabaseName = "${safeDb}",
    [ValidateSet("bak", "mdf_ldf")]
    [string]$Format = "${modeVal}",
    [string]$DelkamUploadUrl = "${safeBase}/api/sayan-mirror/native-mssql/upload",
    [string]$ApiKey = $env:SAYAN_API_KEY,
    [string]$WorkDir = "C:\\DelkamSayanBackups"
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($ApiKey)) {
    $ApiKey = Read-Host "Enter Sayan API Key (configured in Delkam Settings)"
}

New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
$ts = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$zipPath = Join-Path $WorkDir "SayanNative_$($Format)_$($DatabaseName)_$($ts).bak.zip"

if ($Format -eq "bak") {
    $bakPath = Join-Path $WorkDir "$($DatabaseName)_$($ts).bak"
    Write-Host "[1/3] Running native SQL Server BACKUP DATABASE (COPY_ONLY, COMPRESSION)..." -ForegroundColor Cyan
    $sql = "BACKUP DATABASE [$DatabaseName] TO DISK = N'$bakPath' WITH COPY_ONLY, COMPRESSION, INIT, STATS = 10;"
    & sqlcmd -S $SqlInstance -E -b -Q $sql
    if (!(Test-Path $bakPath)) { throw "Backup file was not created at $bakPath" }

    Write-Host "[2/3] Compressing .bak into ZIP archive..." -ForegroundColor Cyan
    Compress-Archive -Path $bakPath -DestinationPath $zipPath -CompressionLevel Optimal -Force
    Remove-Item -Force $bakPath -ErrorAction SilentlyContinue
} else {
    Write-Host "[1/3] Detecting physical .mdf and .ldf paths via SQL Server..." -ForegroundColor Cyan
    $fileList = & sqlcmd -S $SqlInstance -E -h -1 -W -Q "SET NOCOUNT ON; SELECT physical_name FROM [$DatabaseName].sys.database_files;"
    $paths = $fileList | Where-Object { $_ -and (Test-Path $_.Trim()) } | ForEach-Object { $_.Trim() }
    if ($paths.Count -eq 0) { throw "Could not locate MDF/LDF files for $DatabaseName" }

    Write-Host "[2/3] Creating Volume Shadow Copy (VSS) so SQL Server stays ONLINE (zero downtime)..." -ForegroundColor Cyan
    $drive = Split-Path -Qualifier $paths[0]
    $vss = (Get-WmiObject -List Win32_ShadowCopy).Create("$drive\\", "ClientAccessible")
    $shadow = Get-WmiObject Win32_ShadowCopy | Where-Object { $_.ID -eq $vss.ShadowID }
    $deviceRoot = $shadow.DeviceObject
    $stageDir = Join-Path $WorkDir "vss_stage_$ts"
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

    try {
        foreach ($p in $paths) {
            $rel = $p.Substring(2)
            $src = "$deviceRoot$rel"
            $dst = Join-Path $stageDir (Split-Path -Leaf $p)
            cmd /c "copy /Y \`"$src\`" \`"$dst\`"" | Out-Null
        }
        Compress-Archive -Path (Join-Path $stageDir "*") -DestinationPath $zipPath -CompressionLevel Optimal -Force
    } finally {
        $shadow.Delete() | Out-Null
        Remove-Item -Recurse -Force $stageDir -ErrorAction SilentlyContinue
    }
}

Write-Host "[3/3] Uploading compressed SQL Server backup to Delkam & Bots..." -ForegroundColor Green
$headers = @{
    "x-sayan-api-key" = $ApiKey
    "x-sayan-db-name" = $DatabaseName
    "x-sayan-backup-format" = $Format
    "x-sayan-file-name" = (Split-Path -Leaf $zipPath)
}
$resp = Invoke-RestMethod -Uri $DelkamUploadUrl -Method Post -InFile $zipPath -ContentType "application/zip" -Headers $headers -TimeoutSec 600
Write-Host "DONE! Delkam response: $($resp | ConvertTo-Json -Depth 4)" -ForegroundColor Green
`;
};

export const getNativeMssqlRuntimeStatus = () => ({ ...runtimeNativeState });
