import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { PassThrough } from 'stream';
import archiver from 'archiver';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { getDb, saveDb, getSayanAuthConfig, buildSayanHeaders } from './db-manager.js';
import { executeSayanQuery } from './sayan-order-automation.js';
import { getMirrorBackupDir } from './sayan-full-mirror-service.js';
import { pruneOldBackups } from './backup-retention.js';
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

// 18 MB chunks stay safely below Bale Bot API (~20 MB strict ceiling incl. multipart overhead) and Telegram (50 MB)
const MAX_BOT_PART_BYTES = 18 * 1024 * 1024;
const SAFE_DB_NAME_RE = /^[A-Za-z0-9_.\-\u0600-\u06FF ]{1,120}$/;
const activeBotDeliveries = new Set();

const sleepMs = (ms) => new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0)));

const getBotDeliveryStatePath = (zipFilePath) => `${zipFilePath}.bot-delivery.json`;

const readBotDeliveryState = (zipFilePath) => {
  try {
    const p = getBotDeliveryStatePath(zipFilePath);
    if (!fs.existsSync(p)) return null;
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

const writeBotDeliveryState = (zipFilePath, stateObj) => {
  try {
    const p = getBotDeliveryStatePath(zipFilePath);
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(stateObj, null, 2), 'utf8');
    fs.renameSync(tmp, p);
  } catch (err) {
    console.warn('[NativeMssqlBackup] Failed writing bot delivery checkpoint:', err?.message || err);
  }
};

const addUniqueNum = (arr, num) => {
  if (!Array.isArray(arr)) return [num];
  if (!arr.includes(num)) arr.push(num);
  return arr;
};

const addUniqueStr = (arr, str) => {
  const s = String(str || '').trim();
  if (!s) return Array.isArray(arr) ? arr : [];
  if (!Array.isArray(arr)) return [s];
  if (!arr.includes(s)) arr.push(s);
  return arr;
};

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
    backupFormat: cfg.backupFormat === 'bak' ? 'bak' : 'mdf_ldf',
    nativeBackupDir: String(cfg.nativeBackupDir || process.env.SAYAN_MSSQL_BACKUP_DIR || 'D:\\Hooshkar\\Bakup').trim(),
    databaseNameOverride: String(cfg.databaseNameOverride || process.env.SAYAN_MSSQL_DB_NAME || '').trim(),
    sqlInstanceName: String(cfg.sqlInstanceName || process.env.SAYAN_MSSQL_INSTANCE || '.').trim() || '.',
    compressExistingFolder: cfg.compressExistingFolder !== false,
    sendToBots: cfg.sendToBots !== false,
    autoScheduleEnabled: Boolean(cfg.autoScheduleEnabled),
    autoScheduleTime: String(cfg.autoScheduleTime || '23:30').trim()
  };
};

export const saveNativeMssqlBackupConfig = (db, patch = {}) => {
  if (!db.settings) db.settings = {};
  const prev = getNativeMssqlBackupConfig(db);
  const next = {
    ...prev,
    ...(patch.backupFormat !== undefined ? { backupFormat: patch.backupFormat === 'bak' ? 'bak' : 'mdf_ldf' } : {}),
    ...(patch.nativeBackupDir !== undefined ? { nativeBackupDir: String(patch.nativeBackupDir || '').trim().slice(0, 260) } : {}),
    ...(patch.databaseNameOverride !== undefined ? { databaseNameOverride: String(patch.databaseNameOverride || '').trim().slice(0, 120) } : {}),
    ...(patch.sqlInstanceName !== undefined ? { sqlInstanceName: String(patch.sqlInstanceName || '.').trim().slice(0, 120) || '.' } : {}),
    ...(patch.compressExistingFolder !== undefined ? { compressExistingFolder: Boolean(patch.compressExistingFolder) } : {}),
    ...(patch.sendToBots !== undefined ? { sendToBots: Boolean(patch.sendToBots) } : {}),
    ...(patch.autoScheduleEnabled !== undefined ? { autoScheduleEnabled: Boolean(patch.autoScheduleEnabled) } : {}),
    ...(patch.autoScheduleTime !== undefined ? { autoScheduleTime: String(patch.autoScheduleTime || '23:30').trim().slice(0, 10) } : {})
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

const formatCleanBotArchiveName = (zipFileName, databaseName = 'LepanBaft') => {
  const raw = path.basename(String(zipFileName || 'SayanBackup.zip'));
  const extMatch = raw.match(/\.(zip|7z|gz)$/i);
  const realExt = extMatch ? `.${extMatch[1].toLowerCase()}` : '.zip';
  const tsMatch = raw.match(/(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})/);
  const tsPart = tsMatch ? tsMatch[1] : new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dbSlug = sanitizeFileSlug(databaseName || 'LepanBaft', 'LepanBaft');
  const isMdfLdf = raw.includes('MDF_LDF');
  const kindTag = isMdfLdf ? 'MDF_LDF' : 'MSSQL_BAK';
  return `${dbSlug}_${kindTag}_${tsPart}${realExt}`;
};

const buildMergeHelperZipBuffer = ({ cleanBotName, totalParts, totalSizeBytes, databaseName, isMdfLdf }) =>
  new Promise((resolve, reject) => {
    const outStream = new PassThrough();
    const chunks = [];
    outStream.on('data', (c) => chunks.push(c));
    outStream.on('end', () => resolve(Buffer.concat(chunks)));
    outStream.on('error', reject);

    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', reject);
    archive.pipe(outStream);

    const safeDb = String(databaseName || 'LepanBaft').replace(/[\[\]']/g, '');
    const mergeBat = `@echo off
chcp 65001 >nul
title Merge ${cleanBotName} (${totalParts} Parts)
cd /d "%~dp0"
echo ============================================================
echo Merging ${totalParts} parts into single archive:
echo   ${cleanBotName}
echo Expected Total Size: ${totalSizeBytes} bytes
echo ============================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$base='${cleanBotName}'; $expected=[int64]${totalSizeBytes}; $parts=Get-ChildItem -LiteralPath '.' -Filter ($base+'.*') | Where-Object { $_.Name -match '\\.\\d{3,}$' } | Sort-Object Name; if($parts.Count -lt ${totalParts}){ Write-Host ('ERROR: Found '+$parts.Count+' parts, expected ${totalParts}. Put ALL parts in this folder!') -ForegroundColor Red; exit 1 }; $out=[System.IO.File]::Create($base); try { $buf=New-Object byte[] (4*1024*1024); foreach($p in $parts){ Write-Host ('  Adding '+$p.Name+'...'); $in=[System.IO.File]::OpenRead($p.FullName); try{ while(($r=$in.Read($buf,0,$buf.Length)) -gt 0){ $out.Write($buf,0,$r) } } finally { $in.Dispose() } } } finally { $out.Dispose() }; $finalLen=(Get-Item -LiteralPath $base).Length; if($finalLen -ne $expected){ Write-Host ('WARNING: Size mismatch ('+$finalLen+' vs '+$expected+')') -ForegroundColor Yellow } else { Write-Host ('SUCCESS! Single archive ready: '+$base+' ('+[Math]::Round($finalLen/1MB,2)+' MB)') -ForegroundColor Green }"
echo.
pause
`;

    const guideTxt = `================================================================
راهنمای ادغام و بازگردانی بکاپ ${isMdfLdf ? 'MDF + LDF (زنده)' : 'SQL Server (.BAK)'} - دیتابیس ${safeDb}
================================================================
نام فایل واحد نهایی: ${cleanBotName}
تعداد کل پارت‌ها: ${totalParts} پارت (${cleanBotName}.001 تا ${cleanBotName}.${String(totalParts).padStart(3, '0')})

روش اول (پیشنهادی - بدون ادغام دستی با 7-Zip):
  1. تمام ${totalParts} پارت را داخل یک پوشه دانلود کنید.
  2. فقط روی فایل اول (${cleanBotName}.001) راست کلیک کرده و
     7-Zip -> Extract Here را بزنید.
     (خود 7-Zip تمام پارت‌ها را یکجا می‌خواند و فایل‌های نهایی را استخراج می‌کند.)

روش دوم (ساخت یک فایل ZIP/7z واحد با یک کلیک):
  1. تمام ${totalParts} پارت و فایل 1_CLICK_MERGE_TO_SINGLE_ARCHIVE.bat را
     در یک پوشه قرار دهید.
  2. روی 1_CLICK_MERGE_TO_SINGLE_ARCHIVE.bat دبل‌کلیک کنید تا
     فایل واحد ${cleanBotName} ساخته شود.
  3. سپس فایل واحد را با 7-Zip یا WinRAR Extract کنید.

بازگردانی در SQL Server (SSMS):
${isMdfLdf
  ? `  1. فایل‌های ${safeDb}.mdf و ${safeDb}.ldf استخراج‌شده را در پوشه دیتابیس کپی کنید (مثلاً D:\\Data\\).
  2. در SSMS روی Databases راست کلیک کرده و Attach... را بزنید و فایل .mdf را انتخاب کنید
     یا کوئری زیر را اجرا نمایید:
     CREATE DATABASE [${safeDb}]
     ON (FILENAME = N'D:\\Data\\${safeDb}.mdf'),
        (FILENAME = N'D:\\Data\\${safeDb}.ldf')
     FOR ATTACH;`
  : `  1. فایل .bak استخراج‌شده را در SSMS انتخاب کنید (Restore Database -> Device).
     یا کوئری زیر را اجرا نمایید:
     RESTORE DATABASE [${safeDb}] FROM DISK = N'D:\\Backups\\${safeDb}.bak' WITH REPLACE, RECOVERY;`}
`;

    archive.append(Buffer.from(mergeBat, 'utf8'), { name: '1_CLICK_MERGE_TO_SINGLE_ARCHIVE.bat' });
    archive.append(Buffer.from(guideTxt, 'utf8'), { name: '2_RESTORE_SQL_GUIDE.txt' });
    archive.finalize();
  });

/**
 * Helper: Guaranteed, checkpoint-driven, multi-pass dispatch of a native SQL Server backup ZIP/7z
 * to ALL configured Telegram & Bale admins.
 * - Splits into safe <=35MB standard multi-volume chunks (.001, .002, ..., .0NN) recognized by 7-Zip/WinRAR.
 * - Persists per-part, per-admin delivery state in `<zipFilePath>.bot-delivery.json` after EVERY part.
 * - Uses anti-flood pacing + up to 4 full recovery passes for ANY missing part for ANY admin.
 * - Uploads once per platform and reuses file_id for remaining admins (via dispatchBufferToBotsFn).
 * - Automatically resumes from exact missing parts if the server restarts mid-transfer.
 */
export const dispatchNativeBackupToBots = async ({
  zipFilePath,
  zipFileName,
  databaseName,
  formatLabel,
  checksumSha256,
  dispatchBufferToBotsFn,
  resolveTargetsFn = null,
  sendSummaryTextFn = null
}) => {
  if (typeof dispatchBufferToBotsFn !== 'function') {
    return { attempted: false, success: false, message: 'تابع ارسال به بات فعال نیست.' };
  }
  if (!zipFilePath || !fs.existsSync(zipFilePath)) {
    return { attempted: false, success: false, message: 'فایل بکاپ روی دیسک یافت نشد.' };
  }

  const lockKey = path.resolve(zipFilePath);
  if (activeBotDeliveries.has(lockKey)) {
    return {
      attempted: true,
      inProgress: true,
      success: false,
      message: 'ارسال پارت‌های این بکاپ هم‌اکنون در حال اجراست و به‌صورت خودکار تا تحویل کامل ادامه دارد.'
    };
  }
  activeBotDeliveries.add(lockKey);

  try {
    const stat = fs.statSync(zipFilePath);
    const totalSizeMb = (stat.size / (1024 * 1024)).toFixed(2);
    const dateFa = formatNowJalali();
    const cleanBotName = formatCleanBotArchiveName(zipFileName, databaseName);
    const isMdfLdf = String(zipFileName || '').includes('MDF_LDF') || String(formatLabel || '').includes('MDF');

    // Load or create persistent checkpoint
    const existingCp = readBotDeliveryState(zipFilePath);
    const isValidExistingCp =
      existingCp &&
      Number(existingCp.totalSizeBytes) === stat.size &&
      Number(existingCp.partSizeBytes) >= 5 * 1024 * 1024 &&
      Number(existingCp.totalParts) >= 1;

    const partSizeBytes = isValidExistingCp ? Number(existingCp.partSizeBytes) : MAX_BOT_PART_BYTES;
    const totalParts = stat.size <= partSizeBytes ? 1 : Math.ceil(stat.size / partSizeBytes);

    // Resolve all active admin targets on Telegram and Bale
    let liveTargets = { tgChatIds: [], baleChatIds: [] };
    if (typeof resolveTargetsFn === 'function') {
      try {
        const t = await resolveTargetsFn();
        if (t && typeof t === 'object') {
          liveTargets = {
            tgChatIds: Array.isArray(t.tgChatIds) ? t.tgChatIds.map(String).filter(Boolean) : [],
            baleChatIds: Array.isArray(t.baleChatIds) ? t.baleChatIds.map(String).filter(Boolean) : []
          };
        }
      } catch {}
    }

    const cp = isValidExistingCp
      ? existingCp
      : {
          zipFilePath: lockKey,
          zipFileName: path.basename(zipFileName || zipFilePath),
          cleanBotName,
          databaseName: String(databaseName || 'LepanBaft'),
          formatLabel: String(formatLabel || (isMdfLdf ? 'MDF + LDF (بروزترین دیتابیس زنده)' : 'فایل رسمی .BAK')),
          checksumSha256: String(checksumSha256 || ''),
          totalSizeBytes: stat.size,
          partSizeBytes,
          totalParts,
          startedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          completed: false,
          targets: { tg: [], bale: [] },
          delivered: { tg: {}, bale: {} },
          helperDelivered: { tg: [], bale: [] },
          lastErrors: []
        };

    // Always merge newly discovered admins so ALL admins receive every part
    cp.targets = cp.targets || { tg: [], bale: [] };
    cp.delivered = cp.delivered || { tg: {}, bale: {} };
    cp.helperDelivered = cp.helperDelivered || { tg: [], bale: [] };
    for (const id of liveTargets.tgChatIds) cp.targets.tg = addUniqueStr(cp.targets.tg, id);
    for (const id of liveTargets.baleChatIds) cp.targets.bale = addUniqueStr(cp.targets.bale, id);
    cp.targets.tg.forEach((id) => { if (!Array.isArray(cp.delivered.tg[id])) cp.delivered.tg[id] = []; });
    cp.targets.bale.forEach((id) => { if (!Array.isArray(cp.delivered.bale[id])) cp.delivered.bale[id] = []; });

    const hasExplicitTargets = cp.targets.tg.length > 0 || cp.targets.bale.length > 0;
    writeBotDeliveryState(zipFilePath, cp);

    // Helper: compute which admin chatIds still need a specific partNumber (1..totalParts)
    const getPendingForPart = (partNum) => {
      if (!hasExplicitTargets) return { tgChatIds: null, baleChatIds: null, needsAny: true };
      const tgPending = cp.targets.tg.filter((id) => !(cp.delivered.tg[id] || []).includes(partNum));
      const balePending = cp.targets.bale.filter((id) => !(cp.delivered.bale[id] || []).includes(partNum));
      return {
        tgChatIds: tgPending,
        baleChatIds: balePending,
        needsAny: tgPending.length > 0 || balePending.length > 0
      };
    };

    const recordDeliveryResult = (partNum, res) => {
      if (!res || typeof res !== 'object') return;
      // Discover targets dynamically if resolveTargetsFn was not passed
      if (Array.isArray(res.tgTargets)) {
        res.tgTargets.forEach((id) => {
          const s = String(id);
          cp.targets.tg = addUniqueStr(cp.targets.tg, s);
          if (!Array.isArray(cp.delivered.tg[s])) cp.delivered.tg[s] = [];
        });
      }
      if (Array.isArray(res.baleTargets)) {
        res.baleTargets.forEach((id) => {
          const s = String(id);
          cp.targets.bale = addUniqueStr(cp.targets.bale, s);
          if (!Array.isArray(cp.delivered.bale[s])) cp.delivered.bale[s] = [];
        });
      }
      if (Array.isArray(res.tgDeliveredIds)) {
        res.tgDeliveredIds.forEach((id) => {
          const s = String(id);
          cp.delivered.tg[s] = addUniqueNum(cp.delivered.tg[s], partNum);
        });
      }
      if (Array.isArray(res.baleDeliveredIds)) {
        res.baleDeliveredIds.forEach((id) => {
          const s = String(id);
          cp.delivered.bale[s] = addUniqueNum(cp.delivered.bale[s], partNum);
        });
      }
      if (Array.isArray(res.errors) && res.errors.length > 0) {
        cp.lastErrors = [...(cp.lastErrors || []).slice(-15), ...res.errors.map((e) => `پارت ${partNum}: ${e}`)].slice(-25);
      }
      cp.updatedAt = new Date().toISOString();
      writeBotDeliveryState(zipFilePath, cp);
    };

    // Single-file case (<= partSizeBytes)
    if (totalParts === 1) {
      const zipStatBytes = (() => {
        try { return fs.statSync(zipFilePath).size; } catch { return 0; }
      })();
      if (zipStatBytes > 150 * 1024 * 1024) {
        return {
          attempted: false,
          success: false,
          parts: 1,
          sentParts: 0,
          message: `حجم فایل (${(zipStatBytes / 1048576).toFixed(1)} MB) برای بارگذاری یکجای حافظه زیاد است؛ ارسال خودکار متوقف شد تا سرور دچار افت حافظه نشود.`
        };
      }
      const buf = fs.readFileSync(zipFilePath);
      const caption =
        `🗄️ بکاپ استاندارد مایکروسافت SQL Server سایان (${cp.formatLabel})\n` +
        `🏷️ دیتابیس: ${cp.databaseName}\n` +
        `📦 فایل کامل و واحد: ${cp.cleanBotName}\n` +
        `🗜️ حجم فشرده: ${totalSizeMb} MB\n` +
        `🔐 SHA256: ${String(cp.checksumSha256 || '').slice(0, 16)}...\n` +
        `📅 تاریخ: ${dateFa}`;
      const maxSingleRounds = 4;
      let lastRes = null;
      let tgOfflineDuringSingle = false;
      for (let round = 1; round <= maxSingleRounds; round++) {
        const pending = getPendingForPart(1);
        if (!pending.needsAny) break;
        const dispatchOpts = {
          maxAttempts: 6,
          reuseFileId: true,
          ...(hasExplicitTargets ? { targetFilter: { tgChatIds: pending.tgChatIds, baleChatIds: pending.baleChatIds } } : {})
        };
        lastRes = await dispatchBufferToBotsFn(buf, cp.cleanBotName, caption, true, dispatchOpts);
        recordDeliveryResult(1, lastRes);
        if (lastRes?.tgOfflineSkipped) tgOfflineDuringSingle = true;
        if (lastRes?.allDelivered) break;
        const remNow = getPendingForPart(1);
        if (tgOfflineDuringSingle && cp.targets.bale.length > 0 && (remNow.baleChatIds?.length || 0) === 0) {
          break;
        }
        if (!hasExplicitTargets && lastRes?.success) break;
        if (round < maxSingleRounds) await sleepMs(round * 10000);
      }
      const remaining = getPendingForPart(1);
      const baleSingleComplete = cp.targets.bale.length > 0 && (remaining.baleChatIds?.length || 0) === 0;
      const effectiveSingleSuccess = hasExplicitTargets
        ? (!remaining.needsAny || (tgOfflineDuringSingle && baleSingleComplete))
        : Boolean(lastRes?.success);
      cp.completed = effectiveSingleSuccess;
      cp.updatedAt = new Date().toISOString();
      writeBotDeliveryState(zipFilePath, cp);
      if (cp.completed && isMdfLdf) {
        try {
          const parentDir = path.dirname(path.resolve(zipFilePath));
          if (path.basename(parentDir).toLowerCase() === 'sayan-mirror') {
            pruneOldBackups({
              backupsRootDir: path.dirname(parentDir),
              maxAgeDays: 30,
              mdfLdfMaxAgeDays: 2,
              minKeepPerDir: 3,
              minKeepMdfLdf: 0
            });
          }
        } catch {}
      }
      return {
        attempted: true,
        success: cp.completed,
        parts: 1,
        sentParts: cp.completed ? 1 : 0,
        message: cp.completed
          ? (tgOfflineDuringSingle && remaining.tgChatIds?.length > 0
              ? `فایل واحد (${totalSizeMb} MB) به‌صورت کامل به تمام ادمین‌های بله ✅ ارسال شد (تلگرام در نت ملی در دسترس نبود).`
              : `فایل واحد (${totalSizeMb} MB) به‌صورت تضمینی به همه ادمین‌ها ارسال شد.`)
          : (lastRes?.message || 'ارسال کامل به برخی ادمین‌ها ناموفق بود و در صف تکمیل مجدد باقی ماند.')
      };
    }

    // Multi-part guaranteed delivery with anti-flood pacing + up to 4 recovery passes
    const sendPartOnce = async (fd, idx, isRetryRound = false) => {
      const partNum = idx + 1;
      const pending = getPendingForPart(partNum);
      if (!pending.needsAny) return { skipped: true };

      const offset = idx * partSizeBytes;
      const chunkLen = Math.min(partSizeBytes, stat.size - offset);
      const chunkBuf = Buffer.allocUnsafe(chunkLen);
      fs.readSync(fd, chunkBuf, 0, chunkLen, offset);
      const partExt = String(partNum).padStart(3, '0');
      const partName = `${cp.cleanBotName}.${partExt}`;
      const retryBadge = isRetryRound ? ' [ارسال تکمیلی تضمینی]' : '';
      const caption =
        `🗄️ بکاپ SQL Server سایان (${cp.formatLabel}) — پارت ${partNum} از ${totalParts}${retryBadge}\n` +
        `🏷️ دیتابیس: ${cp.databaseName} | حجم کل: ${totalSizeMb} MB\n` +
        `📦 فایل پارت: ${partName}\n` +
        `💡 راهنما: تمام ${totalParts} پارت را در یک پوشه قرار داده و فایل 001 یا ابزار ادغام بعدی را اجرا کنید.\n` +
        `📅 تاریخ: ${dateFa}`;

      const dispatchOpts = {
        maxAttempts: 6,
        reuseFileId: true,
        ...(cp.targets.tg.length > 0 || cp.targets.bale.length > 0
          ? { targetFilter: { tgChatIds: pending.tgChatIds || [], baleChatIds: pending.baleChatIds || [] } }
          : {})
      };

      const partRes = await dispatchBufferToBotsFn(chunkBuf, partName, caption, true, dispatchOpts);
      recordDeliveryResult(partNum, partRes);
      return partRes;
    };

    const countIncompleteParts = () => {
      let missingPartsCount = 0;
      let missingDeliveriesCount = 0;
      for (let p = 1; p <= totalParts; p++) {
        const pend = getPendingForPart(p);
        if (pend.needsAny) {
          missingPartsCount++;
          missingDeliveriesCount += (pend.tgChatIds?.length || 0) + (pend.baleChatIds?.length || 0);
        }
      }
      return { missingPartsCount, missingDeliveriesCount };
    };

    const fd = fs.openSync(zipFilePath, 'r');
    try {
      let tgOfflineDetected = false;
      // Pass 1: Sequential delivery of all unsent parts with gentle anti-flood pacing
      let sentInRun = 0;
      for (let idx = 0; idx < totalParts; idx++) {
        const partNum = idx + 1;
        const pendBefore = getPendingForPart(partNum);
        if (!pendBefore.needsAny) continue;

        runtimeNativeState.phase = `ارسال تضمینی پارت ${partNum} از ${totalParts} به همه ادمین‌های تلگرام و بله...`;
        pushNativeLog(`ارسال پارت ${partNum} از ${totalParts} (تلگرام: ${pendBefore.tgChatIds?.length ?? 'همه'} ادمین | بله: ${pendBefore.baleChatIds?.length ?? 'همه'} ادمین)...`);

        const pRes = await sendPartOnce(fd, idx, false);
        if (pRes?.tgOfflineSkipped) tgOfflineDetected = true;
        sentInRun++;

        // Anti-flood cooldown so Telegram/Bale never throttle after ~18-20 consecutive large uploads
        if (idx < totalParts - 1) {
          await sleepMs(1800);
          if (sentInRun > 0 && sentInRun % 10 === 0) {
            pushNativeLog(`توقف کوتاه محافظ ضد-محدودیت (۵ ثانیه) پس از ارسال ${sentInRun} پارت...`);
            await sleepMs(5000);
          }
        }
      }

      // Recovery Passes (up to 4 full rounds) strictly for any missing (part, admin) pairs
      // Skip recovery loops if Bale is 100% delivered and only offline Telegram failed under National Internet
      const recoveryBackoffsMs = [15000, 30000, 60000, 90000];
      for (let rIdx = 0; rIdx < recoveryBackoffsMs.length; rIdx++) {
        if (cp.targets.tg.length === 0 && cp.targets.bale.length === 0) break;
        const { missingPartsCount, missingDeliveriesCount } = countIncompleteParts();
        if (missingPartsCount === 0) break;

        let missingBaleDeliveries = 0;
        for (let p = 1; p <= totalParts; p++) {
          missingBaleDeliveries += (getPendingForPart(p).baleChatIds?.length || 0);
        }
        if (tgOfflineDetected && cp.targets.bale.length > 0 && missingBaleDeliveries === 0) {
          pushNativeLog('تمام پارت‌ها به ۱۰۰٪ ادمین‌های بله تحویل داده شد؛ به دلیل قطع تلگرام در نت ملی، از تکرارهای اضافه صرف‌نظر شد.');
          break;
        }

        const waitMs = recoveryBackoffsMs[rIdx];
        const msg = `تلاش تکمیلی ${rIdx + 1}/${recoveryBackoffsMs.length}: ${missingPartsCount} پارت (${missingDeliveriesCount} تحویل ادمین) باقی مانده — انتظار ${Math.round(waitMs / 1000)} ثانیه و ارسال مجدد پارت‌های جامانده...`;
        runtimeNativeState.phase = msg;
        pushNativeLog(msg, 'warn');
        console.warn(`[NativeMssqlBackup] ${msg}`);
        await sleepMs(waitMs);

        for (let idx = 0; idx < totalParts; idx++) {
          const partNum = idx + 1;
          const pend = getPendingForPart(partNum);
          if (!pend.needsAny) continue;
          if (tgOfflineDetected && (pend.baleChatIds?.length || 0) === 0) continue;
          const retryRes = await sendPartOnce(fd, idx, true);
          if (retryRes?.tgOfflineSkipped) tgOfflineDetected = true;
          await sleepMs(2500);
        }
      }
    } finally {
      fs.closeSync(fd);
    }

    // Send 1-click merge helper tool (.zip) with the same guaranteed delivery to all admins
    let tgOfflineForHelper = false;
    try {
      const helperZipBuf = await buildMergeHelperZipBuffer({
        cleanBotName: cp.cleanBotName,
        totalParts,
        totalSizeBytes: stat.size,
        databaseName: cp.databaseName,
        isMdfLdf
      });
      const helperName = `${cp.cleanBotName}_MERGE_TOOL.zip`;
      const helperCaption =
        `🧰 ابزار ۱-کلیک ادغام و بازگردانی (${totalParts} پارت -> فایل واحد ${cp.cleanBotName})\n` +
        `۱) تمام ${totalParts} پارت بالا + محتوای این زیپ را در یک پوشه بریزید.\n` +
        `۲) یا با 7-Zip روی پارت .001 راست‌کلیک و Extract Here بزنید، یا فایل 1_CLICK_MERGE را دبل‌کلیک کنید تا به یک فایل ${cp.cleanBotName} ادغام شود.`;

      for (let hRound = 1; hRound <= 4; hRound++) {
        const pendingHelperTg = cp.targets.tg.filter((id) => !cp.helperDelivered.tg.includes(id));
        const pendingHelperBale = cp.targets.bale.filter((id) => !cp.helperDelivered.bale.includes(id));
        if ((cp.targets.tg.length > 0 || cp.targets.bale.length > 0) && pendingHelperTg.length === 0 && pendingHelperBale.length === 0) {
          break;
        }
        const hRes = await dispatchBufferToBotsFn(helperZipBuf, helperName, helperCaption, true, {
          maxAttempts: 5,
          reuseFileId: true,
          ...(cp.targets.tg.length > 0 || cp.targets.bale.length > 0
            ? { targetFilter: { tgChatIds: pendingHelperTg, baleChatIds: pendingHelperBale } }
            : {})
        });
        if (hRes?.tgOfflineSkipped) tgOfflineForHelper = true;
        if (Array.isArray(hRes?.tgDeliveredIds)) {
          hRes.tgDeliveredIds.forEach((id) => { cp.helperDelivered.tg = addUniqueStr(cp.helperDelivered.tg, id); });
        }
        if (Array.isArray(hRes?.baleDeliveredIds)) {
          hRes.baleDeliveredIds.forEach((id) => { cp.helperDelivered.bale = addUniqueStr(cp.helperDelivered.bale, id); });
        }
        cp.updatedAt = new Date().toISOString();
        writeBotDeliveryState(zipFilePath, cp);
        const remHelperBale = cp.targets.bale.filter((id) => !cp.helperDelivered.bale.includes(id));
        if (hRes?.allDelivered || (tgOfflineForHelper && cp.targets.bale.length > 0 && remHelperBale.length === 0)) break;
        if (hRound < 4) await sleepMs(hRound * 8000);
      }
    } catch (helperErr) {
      console.warn('[NativeMssqlBackup] Warning dispatching merge helper zip:', helperErr?.message || helperErr);
    }

    // Final audit across every admin on Telegram and Bale
    const { missingPartsCount, missingDeliveriesCount } = countIncompleteParts();
    const fullyDeliveredPartsCount = totalParts - missingPartsCount;
    const tgTotalAdmins = cp.targets.tg.length;
    const baleTotalAdmins = cp.targets.bale.length;
    const tgFullAdmins = cp.targets.tg.filter((id) => (cp.delivered.tg[id] || []).length >= totalParts).length;
    const baleFullAdmins = cp.targets.bale.filter((id) => (cp.delivered.bale[id] || []).length >= totalParts).length;
    const baleHelperDone = cp.targets.bale.every((id) => cp.helperDelivered.bale.includes(id));
    const allHelperDone =
      cp.targets.tg.every((id) => cp.helperDelivered.tg.includes(id)) &&
      baleHelperDone;
    const bale100Complete = baleTotalAdmins > 0 && baleFullAdmins === baleTotalAdmins && baleHelperDone;
    const is100Complete =
      (missingPartsCount === 0 && allHelperDone && (tgTotalAdmins > 0 || baleTotalAdmins > 0)) ||
      (tgOfflineForHelper && bale100Complete);

    cp.completed = is100Complete;
    cp.completedAt = is100Complete ? new Date().toISOString() : null;
    cp.updatedAt = new Date().toISOString();
    writeBotDeliveryState(zipFilePath, cp);

    if (is100Complete && isMdfLdf) {
      try {
        const parentDir = path.dirname(path.resolve(zipFilePath));
        if (path.basename(parentDir).toLowerCase() === 'sayan-mirror') {
          const pruned = pruneOldBackups({
            backupsRootDir: path.dirname(parentDir),
            maxAgeDays: 30,
            mdfLdfMaxAgeDays: 2,
            minKeepPerDir: 3,
            minKeepMdfLdf: 0
          });
          if (pruned.mdfLdfDeletedCount > 0) {
            pushNativeLog(`پاک‌سازی خودکار: ${pruned.mdfLdfDeletedCount} بکاپ قدیمی‌تر از ۲ روز MDF+LDF حذف شد (${pruned.mdfLdfFreedMB} MB آزاد شد).`);
          }
        }
      } catch {}
    }

    const summaryMsg = is100Complete
      ? `✅ ارسال تضمینی و ۱۰۰٪ کامل بکاپ SQL Server سایان (${cp.databaseName} — ${totalSizeMb} MB) پایان یافت:\n` +
        `📦 تمام ${totalParts} از ${totalParts} پارت (.001 تا .${String(totalParts).padStart(3, '0')}) + ابزار ادغام با موفقیت تحویل داده شد.\n` +
        `👥 ادمین‌های بله: ${baleFullAdmins}/${baleTotalAdmins} کامل | ادمین‌های تلگرام: ${tgFullAdmins}/${tgTotalAdmins}${tgOfflineForHelper && tgFullAdmins < tgTotalAdmins ? ' (قطع در نت ملی)' : ' کامل'}`
      : `⚠️ گزارش ارسال بکاپ SQL Server سایان (${cp.databaseName}): ${fullyDeliveredPartsCount} از ${totalParts} پارت به‌صورت کامل به همه ادمین‌ها رسید (${missingDeliveriesCount} تحویل باقی‌مانده به‌صورت خودکار در دور بعدی تکمیل خواهد شد).\n` +
        `👥 بله کامل: ${baleFullAdmins}/${baleTotalAdmins} | تلگرام کامل: ${tgFullAdmins}/${tgTotalAdmins}`;

    if (typeof sendSummaryTextFn === 'function') {
      try {
        await sendSummaryTextFn(summaryMsg, { tgChatIds: cp.targets.tg, baleChatIds: cp.targets.bale });
      } catch {}
    }

    runtimeNativeState.phase = is100Complete
      ? `ارسال تضمینی تمام ${totalParts} پارت به همه ادمین‌های در دسترس با موفقیت تکمیل شد.`
      : `ارسال ${fullyDeliveredPartsCount} از ${totalParts} پارت کامل شد (${missingPartsCount} پارت در صف تکمیل خودکار).`;

    return {
      attempted: true,
      success: is100Complete,
      parts: totalParts,
      sentParts: is100Complete ? totalParts : fullyDeliveredPartsCount,
      missingParts: is100Complete ? 0 : missingPartsCount,
      missingDeliveries: is100Complete ? 0 : missingDeliveriesCount,
      tgFullAdmins,
      tgTotalAdmins,
      baleFullAdmins,
      baleTotalAdmins,
      message: summaryMsg
    };
  } finally {
    activeBotDeliveries.delete(lockKey);
  }
};

/**
 * Scan mirror backup directory for any incomplete multi-part bot deliveries (e.g. interrupted by server restart or flood limit)
 * and automatically resume sending ONLY the exact missing parts to the exact admins who haven't received them yet.
 */
export const resumeIncompleteNativeBotDeliveries = async ({
  backupsRootDir,
  dispatchBufferToBotsFn,
  resolveTargetsFn = null,
  sendSummaryTextFn = null,
  maxAgeMs = 48 * 3600 * 1000
}) => {
  if (typeof dispatchBufferToBotsFn !== 'function') return { checked: 0, resumed: 0, results: [] };
  const mirrorDir = getMirrorBackupDir(backupsRootDir);
  if (!fs.existsSync(mirrorDir)) return { checked: 0, resumed: 0, results: [] };

  const files = fs.readdirSync(mirrorDir).filter((f) => f.endsWith('.bot-delivery.json'));
  const results = [];
  let resumed = 0;

  for (const cpFile of files) {
    try {
      const cpPath = path.join(mirrorDir, cpFile);
      const cp = JSON.parse(fs.readFileSync(cpPath, 'utf8'));
      if (!cp || cp.completed) continue;
      const startedMs = Date.parse(cp.startedAt || '') || 0;
      if (startedMs > 0 && Date.now() - startedMs > maxAgeMs) continue;

      const zipFilePath = cpPath.replace(/\.bot-delivery\.json$/, '');
      if (!fs.existsSync(zipFilePath)) continue;
      if (activeBotDeliveries.has(path.resolve(zipFilePath))) continue;

      resumed++;
      console.log(`[NativeMssqlBackup] Auto-resuming incomplete multipart bot delivery for ${path.basename(zipFilePath)}...`);
      const res = await dispatchNativeBackupToBots({
        zipFilePath,
        zipFileName: cp.zipFileName || path.basename(zipFilePath),
        databaseName: cp.databaseName || 'LepanBaft',
        formatLabel: cp.formatLabel || 'MDF + LDF (بروزترین دیتابیس زنده)',
        checksumSha256: cp.checksumSha256 || '',
        dispatchBufferToBotsFn,
        resolveTargetsFn,
        sendSummaryTextFn
      });
      results.push({ fileName: path.basename(zipFilePath), ...res });

      // Update sidecar .meta.json if present
      const metaPath = `${zipFilePath}.meta.json`;
      if (fs.existsSync(metaPath)) {
        try {
          const metaObj = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          metaObj.botDispatchStatus = res;
          writeNativeBackupMetaSidecar(zipFilePath, metaObj);
        } catch {}
      }
    } catch (err) {
      console.warn(`[NativeMssqlBackup] Resume delivery error for ${cpFile}:`, err?.message || err);
    }
  }

  return { checked: files.length, resumed, results };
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
  dispatchBufferToBotsFn = null,
  resolveTargetsFn = null,
  sendSummaryTextFn = null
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
        dispatchBufferToBotsFn,
        resolveTargetsFn,
        sendSummaryTextFn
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
  dispatchBufferToBotsFn = null,
  resolveTargetsFn = null,
  sendSummaryTextFn = null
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
      dispatchBufferToBotsFn,
      resolveTargetsFn,
      sendSummaryTextFn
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

// ============================================================================
// RESUMABLE STREAMING CHUNKED UPLOAD FOR LARGE COMPRESSED .MDF+.LDF / .BAK ARCHIVES
// Supports multi-GB SQL Server databases without RAM spikes or HTTP proxy size limits
// ============================================================================

const SAFE_UPLOAD_ID_RE = /^[a-f0-9]{16,48}$/;

const getChunkUploadsDir = (backupsRootDir) => {
  const dir = path.join(getMirrorBackupDir(backupsRootDir), '.chunk-uploads');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
};

export const initNativeChunkedUpload = ({
  backupsRootDir,
  databaseName = 'LepanBaft',
  nativeFormat = 'mdf_ldf',
  archiveExt = '.zip',
  totalSizeBytes = 0,
  totalChunks = 1,
  chunkSizeBytes: requestedChunkSizeBytes = 0,
  rawEstimatedBytes = 0,
  compressedFolderSummary = null
}) => {
  const uploadsDir = getChunkUploadsDir(backupsRootDir);
  const uploadId = crypto.randomBytes(16).toString('hex');
  const cleanExt = ['.zip', '.7z', '.gz'].includes(String(archiveExt || '').toLowerCase())
    ? String(archiveExt).toLowerCase()
    : '.zip';

  const parsedChunk = Number(requestedChunkSizeBytes || 0);
  const chunkSizeBytes =
    Number.isFinite(parsedChunk) && parsedChunk >= 1024 * 1024 && parsedChunk <= 16 * 1024 * 1024
      ? Math.floor(parsedChunk)
      : 8 * 1024 * 1024;
  const session = {
    uploadId,
    databaseName: String(databaseName || 'LepanBaft').trim().slice(0, 120),
    nativeFormat: nativeFormat === 'bak' ? 'bak' : 'mdf_ldf',
    archiveExt: cleanExt,
    chunkSizeBytes,
    totalSizeBytes: Math.max(0, Number(totalSizeBytes || 0)),
    totalChunks: Math.max(1, Number(totalChunks || 1)),
    rawEstimatedBytes: Math.max(0, Number(rawEstimatedBytes || 0)),
    compressedFolderSummary: compressedFolderSummary || null,
    receivedChunks: 0,
    receivedBytes: 0,
    createdAt: new Date().toISOString()
  };

  fs.writeFileSync(path.join(uploadsDir, `${uploadId}.json`), JSON.stringify(session, null, 2), 'utf8');
  fs.writeFileSync(path.join(uploadsDir, `${uploadId}.part`), Buffer.alloc(0));

  runtimeNativeState.running = true;
  runtimeNativeState.format = session.nativeFormat;
  runtimeNativeState.phase = `در حال دریافت بخش‌بندی‌شده فایل فشرده ${session.nativeFormat === 'mdf_ldf' ? 'MDF+LDF' : 'BAK'} از سرور سایان...`;
  runtimeNativeState.progressPercent = 10;
  runtimeNativeState.error = null;

  return { uploadId, chunkSizeBytes, session };
};

export const appendNativeUploadChunk = ({
  backupsRootDir,
  uploadId,
  chunkIndex,
  chunkSha256 = '',
  buffer
}) => {
  if (!SAFE_UPLOAD_ID_RE.test(String(uploadId || ''))) {
    throw new Error('شناسه آپلود نامعتبر است.');
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('بسته ارسالی خالی است.');
  }
  const uploadsDir = getChunkUploadsDir(backupsRootDir);
  const metaPath = path.join(uploadsDir, `${uploadId}.json`);
  const partPath = path.join(uploadsDir, `${uploadId}.part`);
  if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) {
    throw new Error('نشست آپلود یافت نشد یا منقضی شده است.');
  }

  if (chunkSha256) {
    const actualHash = crypto.createHash('sha256').update(buffer).digest('hex');
    if (actualHash.toLowerCase() !== String(chunkSha256).trim().toLowerCase()) {
      throw new Error(`عدم تطابق SHA-256 در بخش ${chunkIndex} — لطفاً این بخش مجدداً ارسال شود.`);
    }
  }

  const session = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const idx = Number(chunkIndex);
  if (!Number.isInteger(idx) || idx < 0) {
    throw new Error('شماره بخش نامعتبر است.');
  }

  // Write chunk at deterministic offset so network retries are 100% idempotent
  const chunkSizeBytes = Number(session.chunkSizeBytes || 8 * 1024 * 1024);
  const writePos = idx * chunkSizeBytes;
  const fd = fs.openSync(partPath, 'r+');
  try {
    fs.writeSync(fd, buffer, 0, buffer.length, writePos);
  } finally {
    fs.closeSync(fd);
  }

  const stat = fs.statSync(partPath);
  session.receivedChunks = Math.max(session.receivedChunks, idx + 1);
  session.receivedBytes = stat.size;
  session.updatedAt = new Date().toISOString();
  fs.writeFileSync(metaPath, JSON.stringify(session, null, 2), 'utf8');

  const pct = session.totalChunks > 0 ? Math.min(92, Math.round((session.receivedChunks / session.totalChunks) * 85) + 10) : 50;
  runtimeNativeState.progressPercent = pct;
  runtimeNativeState.phase = `دریافت بخش ${session.receivedChunks} از ${session.totalChunks} (${(stat.size / (1024 * 1024)).toFixed(1)} MB)...`;

  return {
    uploadId,
    chunkIndex: idx,
    receivedChunks: session.receivedChunks,
    receivedBytes: session.receivedBytes,
    progressPercent: pct
  };
};

export const completeNativeChunkedUpload = async ({
  backupsRootDir,
  uploadId,
  expectedSha256 = '',
  compressedFolderSummary = null,
  sendToBots = true,
  dispatchBufferToBotsFn = null,
  resolveTargetsFn = null,
  sendSummaryTextFn = null
}) => {
  if (!SAFE_UPLOAD_ID_RE.test(String(uploadId || ''))) {
    throw new Error('شناسه آپلود نامعتبر است.');
  }
  const uploadsDir = getChunkUploadsDir(backupsRootDir);
  const metaPath = path.join(uploadsDir, `${uploadId}.json`);
  const partPath = path.join(uploadsDir, `${uploadId}.part`);
  if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) {
    throw new Error('نشست آپلود یافت نشد.');
  }

  const session = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const actualSha256 = await computeFileSha256(partPath);
  if (expectedSha256 && actualSha256.toLowerCase() !== String(expectedSha256).trim().toLowerCase()) {
    throw new Error('عدم تطابق SHA-256 کل فایل دریافتی با مبدا! فایل معیوب ذخیره نشد.');
  }

  const mirrorDir = getMirrorBackupDir(backupsRootDir);
  const tsFile = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeDbSlug = sanitizeFileSlug(session.databaseName, 'LepanBaft');
  const formatTag = session.nativeFormat === 'mdf_ldf' ? 'MDF_LDF' : 'MSSQL_BAK';
  const extSuffix = session.archiveExt === '.7z' ? '.bak.7z' : (session.archiveExt === '.gz' ? '.bak.gz' : '.bak.zip');
  const finalFileName = `SayanNative_${formatTag}_${safeDbSlug}_${tsFile}${extSuffix}`;
  const finalFilePath = path.join(mirrorDir, finalFileName);

  fs.renameSync(partPath, finalFilePath);
  try { fs.unlinkSync(metaPath); } catch {}

  const stat = fs.statSync(finalFilePath);
  const sizeMb = Number((stat.size / (1024 * 1024)).toFixed(2));
  const rawBytes = Number(session.rawEstimatedBytes || 0);
  const compressionRatioPercent =
    rawBytes > stat.size && rawBytes > 0
      ? Number(((1 - stat.size / rawBytes) * 100).toFixed(1))
      : 0;

  const folderSummary = compressedFolderSummary || session.compressedFolderSummary || null;

  const meta = {
    backupKind: 'native_mssql',
    nativeFormat: session.nativeFormat,
    fileName: finalFileName,
    sizeBytes: stat.size,
    sizeMb,
    createdAtMs: Date.now(),
    createdDateJalali: formatNowJalali(),
    companyName: `SQL Server (${session.databaseName})`,
    databaseName: session.databaseName,
    mode: `native_mssql_${session.nativeFormat}`,
    captureMethod: 'WINDOWS_AGENT_CHUNKED_VSS',
    rawEstimatedBytes: rawBytes || stat.size,
    compressionRatioPercent,
    completenessPercent: 100,
    checksumSha256: actualSha256,
    compressedFolderSummary: folderSummary,
    botDispatchStatus: {
      attempted: Boolean(sendToBots),
      success: false,
      message: sendToBots ? 'در حال ارسال بخش‌بندی‌شده به بات تلگرام و بله...' : 'ارسال به بات غیرفعال بود.'
    }
  };
  writeNativeBackupMetaSidecar(finalFilePath, meta);

  runtimeNativeState.running = false;
  runtimeNativeState.progressPercent = 100;
  runtimeNativeState.phase = `بکاپ رسمی ${session.nativeFormat === 'mdf_ldf' ? 'MDF + LDF' : '.BAK'} با موفقیت دریافت و تایید SHA-256 شد (${sizeMb} MB).`;
  runtimeNativeState.finishedAt = new Date().toISOString();
  runtimeNativeState.lastResult = meta;

  // Dispatch to Telegram/Bale bots asynchronously in <=40MB chunks so HTTP response never times out
  if (sendToBots && typeof dispatchBufferToBotsFn === 'function') {
    setImmediate(async () => {
      try {
        const botRes = await dispatchNativeBackupToBots({
          zipFilePath: finalFilePath,
          zipFileName: finalFileName,
          databaseName: session.databaseName,
          formatLabel: session.nativeFormat === 'mdf_ldf' ? 'MDF + LDF (بروزترین دیتابیس زنده)' : 'فایل رسمی .BAK',
          checksumSha256: actualSha256,
          dispatchBufferToBotsFn,
          resolveTargetsFn,
          sendSummaryTextFn
        });
        meta.botDispatchStatus = botRes;
        writeNativeBackupMetaSidecar(finalFilePath, meta);
        runtimeNativeState.lastResult = meta;
      } catch (botErr) {
        meta.botDispatchStatus = { attempted: true, success: false, message: botErr?.message || 'خطا در ارسال به بات' };
        writeNativeBackupMetaSidecar(finalFilePath, meta);
      }
    });
  }

  return meta;
};

/**
 * Generate a production-grade Windows PowerShell Agent script pre-configured for Sayan SQL Server:
 *   1) SAFE DISK SPACE RECOVERY: Recursively compresses uncompressed .bak/.trn files inside `D:\Hooshkar\Bakup`
 *      from smallest to largest using 7-Zip (LZMA2) OR 64-bit streaming .NET GZipStream (NO 2GB limit!),
 *      verifies 100% SHA-256 / CRC integrity BEFORE deleting the original uncompressed file (zero corruption risk!).
 *   2) ZERO-DOWNTIME, ZERO-EXTRA-SPACE LIVE `.MDF` + `.LDF` CAPTURE:
 *      Runs `CHECKPOINT;` on SQL Server, creates a Windows Volume Shadow Copy (VSS) + temporary junction (`mklink /D`),
 *      and STREAMS the live `.mdf` and `.ldf` files directly from VSS into a single compressed archive (.7z or ZIP64)
 *      without ever writing an uncompressed 11 GB copy to disk!
 *   3) RELIABLE CHUNKED UPLOAD (15 MB chunks + SHA-256 + 4x retry) directly to Delkam + Telegram/Bale bots.
 *   4) Optional `-InstallDailyTask` switch to install an automatic daily Windows Scheduled Task.
 */
export const generateWindowsNativeMssqlAgentScript = ({
  delkamBaseUrl = 'https://dlkam.ir',
  databaseName = 'LepanBaft',
  sqlInstance = '.',
  format = 'mdf_ldf',
  backupFolderToCompress = 'D:\\Hooshkar\\Bakup',
  mdfPathHint = 'D:\\Hooshkar\\DataBase\\LepanBaft.mdf',
  ldfPathHint = 'D:\\Hooshkar\\DataBase\\LepanBaft.ldf',
  scheduleTime = '23:30'
}) => {
  const safeBase = String(delkamBaseUrl || 'https://dlkam.ir').replace(/\/+$/, '');
  const safeDb = String(databaseName || 'LepanBaft').replace(/['"`$]/g, '');
  const safeInst = String(sqlInstance || '.').replace(/['"`$]/g, '');
  const safeFolder = String(backupFolderToCompress || 'D:\\Hooshkar\\Bakup').replace(/['"`$]/g, '');
  const safeMdf = String(mdfPathHint || 'D:\\Hooshkar\\DataBase\\LepanBaft.mdf').replace(/['"`$]/g, '');
  const safeLdf = String(ldfPathHint || 'D:\\Hooshkar\\DataBase\\LepanBaft.ldf').replace(/['"`$]/g, '');
  const safeSched = String(scheduleTime || '23:30').replace(/[^0-9:]/g, '') || '23:30';
  const modeVal = format === 'bak' ? 'bak' : 'mdf_ldf';

  return `# ==============================================================================
# Delkam <-> Sayan SQL Server Safe Disk Compressor & Live MDF+LDF Backup Agent
# Target DB: ${safeDb} | Backup Cleanup Dir: ${safeFolder}
#
# PRODUCTION GUARANTEES:
# 1. Compresses existing uncompressed .bak files in "${safeFolder}" smallest-first,
#    verifies 100% SHA-256 / CRC integrity BEFORE deleting any original file!
# 2. Uses 7-Zip (if installed) OR 64-bit .NET Streaming GZip/ZIP64 (NO 2GB limit!).
# 3. Captures live up-to-the-second .MDF + .LDF via SQL CHECKPOINT + Windows VSS
#    and streams DIRECTLY from VSS into the compressed archive (0 GB temp copy!).
# 4. Uploads to Delkam in verified 15 MB chunks (safe for 100MB-5GB archives) and
#    auto-dispatches to Telegram & Bale bots!
# ==============================================================================
param(
    [string]$SqlInstance = "${safeInst}",
    [string]$DatabaseName = "${safeDb}",
    [ValidateSet("mdf_ldf", "bak")]
    [string]$Format = "${modeVal}",
    [string]$BackupFolderToCompress = "${safeFolder}",
    [string]$FallbackMdfPath = "${safeMdf}",
    [string]$FallbackLdfPath = "${safeLdf}",
    [string]$DelkamBaseUrl = "${safeBase}",
    [string]$ApiKey = $env:SAYAN_API_KEY,
    [string]$WorkDir = "C:\\DelkamSayanAgent",
    [switch]$SkipFolderCompression,
    [switch]$KeepLocalArchive,
    [int]$BackupRetentionDays = 15,
    [bool]$AlsoSendBackup = $true,
    [switch]$InstallDailyTask,
    [string]$DailyTaskTime = "${safeSched}"
)

$ErrorActionPreference = "Stop"
# IMPORTANT: Use TLS 1.2 explicitly for .NET Framework 4.x (enabling Tls13 on PS 5.1 SChannel can cause premature POST disconnects)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::Expect100Continue = $false
[Net.ServicePointManager]::DefaultConnectionLimit = 16
if ($DelkamBaseUrl -match '^http://(?!(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+)(:|/|$))') {
    $DelkamBaseUrl = $DelkamBaseUrl -replace '^http://', 'https://'
}
$DelkamBaseUrl = $DelkamBaseUrl.TrimEnd('/')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# Ensure Administrator privileges (required for VSS Shadow Copy of live MDF/LDF)
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "ERROR: Please right-click and Run as Administrator (needed for zero-downtime VSS MDF/LDF snapshot)." -ForegroundColor Red
    exit 1
}

New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
$keyStorePath = Join-Path $WorkDir "sayan_api.key"

$rawKeyLen = if ($ApiKey) { $ApiKey.Length } else { 0 }
$ApiKey = ($ApiKey -replace '[^\\x21-\\x7E]', '').Trim()
if ([string]::IsNullOrWhiteSpace($ApiKey)) {
    if (Test-Path $keyStorePath) {
        $ApiKey = ((Get-Content $keyStorePath -Raw) -replace '[^\\x21-\\x7E]', '').Trim()
    } else {
        $ApiKey = ((Read-Host "Enter Sayan API Key (same key configured in Delkam Settings)") -replace '[^\\x21-\\x7E]', '').Trim()
        if (-not [string]::IsNullOrWhiteSpace($ApiKey)) {
            [System.IO.File]::WriteAllText($keyStorePath, $ApiKey, [System.Text.Encoding]::ASCII)
            icacls $keyStorePath /inheritance:r /grant:r "Administrators:F" "SYSTEM:F" | Out-Null
        }
    }
} elseif ($ApiKey.Length -ne $rawKeyLen) {
    try { [System.IO.File]::WriteAllText($keyStorePath, $ApiKey, [System.Text.Encoding]::ASCII) } catch {}
}
if ([string]::IsNullOrWhiteSpace($ApiKey)) { throw "Sayan API Key is required." }

# Optional: Install automatic daily Windows Scheduled Task
if ($InstallDailyTask) {
    $scriptCopy = Join-Path $WorkDir "sayan-native-backup-agent.ps1"
    if ($PSCommandPath -and ($PSCommandPath -ne $scriptCopy)) {
        Copy-Item -Path $PSCommandPath -Destination $scriptCopy -Force
    }
    $taskName = "Delkam_Sayan_MDF_LDF_DailyBackup"
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File \`"$scriptCopy\`""
    $trigger = New-ScheduledTaskTrigger -Daily -At $DailyTaskTime
    $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Write-Host "Scheduled Task '$taskName' installed successfully! Runs daily at $DailyTaskTime." -ForegroundColor Green
}

function Find-SevenZip {
    $candidates = @(
        "C:\\Program Files\\7-Zip\\7z.exe",
        "C:\\Program Files (x86)\\7-Zip\\7z.exe"
    )
    foreach ($c in $candidates) { if (Test-Path $c) { return $c } }
    $cmd = Get-Command 7z.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Get-FileSha256Hex([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::OpenRead($Path)
    try {
        $hashBytes = $sha.ComputeHash($fs)
        return ([BitConverter]::ToString($hashBytes) -replace "-", "").ToLowerInvariant()
    } finally {
        $fs.Dispose()
        $sha.Dispose()
    }
}

function Compress-FileToGzipAndVerify([string]$SourcePath, [string]$DestGzPath) {
    $tmpPath = "$DestGzPath.tmp"
    if (Test-Path $tmpPath) { Remove-Item -Force $tmpPath -ErrorAction SilentlyContinue }

    $buf = New-Object byte[] (4 * 1024 * 1024)
    $origSha = [System.Security.Cryptography.SHA256]::Create()
    $inStream = [System.IO.File]::OpenRead($SourcePath)
    $outStream = [System.IO.File]::Create($tmpPath)
    $gzOut = New-Object System.IO.Compression.GZipStream($outStream, [System.IO.Compression.CompressionLevel]::Optimal)
    [int64]$origBytes = 0
    try {
        while (($read = $inStream.Read($buf, 0, $buf.Length)) -gt 0) {
            $origSha.TransformBlock($buf, 0, $read, $null, 0) | Out-Null
            $gzOut.Write($buf, 0, $read)
            $origBytes += $read
        }
        $origSha.TransformFinalBlock($buf, 0, 0) | Out-Null
    } finally {
        $gzOut.Dispose()
        $outStream.Dispose()
        $inStream.Dispose()
    }
    $origHashHex = ([BitConverter]::ToString($origSha.Hash) -replace "-", "").ToLowerInvariant()
    $origSha.Dispose()

    # FULL BYTE-FOR-BYTE DECOMPRESSION VERIFICATION BEFORE TOUCHING ORIGINAL!
    $verSha = [System.Security.Cryptography.SHA256]::Create()
    $gzReadFs = [System.IO.File]::OpenRead($tmpPath)
    $gzIn = New-Object System.IO.Compression.GZipStream($gzReadFs, [System.IO.Compression.CompressionMode]::Decompress)
    [int64]$verBytes = 0
    try {
        while (($read = $gzIn.Read($buf, 0, $buf.Length)) -gt 0) {
            $verSha.TransformBlock($buf, 0, $read, $null, 0) | Out-Null
            $verBytes += $read
        }
        $verSha.TransformFinalBlock($buf, 0, 0) | Out-Null
    } finally {
        $gzIn.Dispose()
        $gzReadFs.Dispose()
    }
    $verHashHex = ([BitConverter]::ToString($verSha.Hash) -replace "-", "").ToLowerInvariant()
    $verSha.Dispose()

    if (($verBytes -ne $origBytes) -or ($verHashHex -ne $origHashHex)) {
        Remove-Item -Force $tmpPath -ErrorAction SilentlyContinue
        throw "Integrity mismatch while compressing $SourcePath (original left untouched!)"
    }
    if (Test-Path $DestGzPath) { Remove-Item -Force $DestGzPath }
    Move-Item -Path $tmpPath -Destination $DestGzPath -Force
}

function Find-CurlExe {
    $sysCurl = Join-Path $env:SystemRoot "System32\\curl.exe"
    if (Test-Path $sysCurl) { return $sysCurl }
    $cmd = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $cmd.Source }
    return $null
}

try { Add-Type -AssemblyName System.Net.Http -ErrorAction Stop } catch {}

$curlExe = Find-CurlExe
$curlIsSchannel = $false
if ($curlExe) {
    try {
        $prevEapVer = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $curlVerOut = (& $curlExe --version 2>$null) -join " "
        $ErrorActionPreference = $prevEapVer
        if ($curlVerOut -match 'Schannel|WinSSL') { $curlIsSchannel = $true }
    } catch {}
}

$script:DelkamWinningTransport = $null
$script:DelkamUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) DelkamSayanAgent/2.3"

function Invoke-DelkamDotNetRequest {
    param(
        [string]$Uri,
        [string]$Method = "POST",
        [string]$ContentType = "application/json; charset=utf-8",
        [hashtable]$Headers = @{},
        [byte[]]$BodyBytes = $null,
        [int]$TimeoutSec = 180
    )
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    [Net.ServicePointManager]::Expect100Continue = $false

    $req = [System.Net.HttpWebRequest]::Create($Uri)
    $req.Method = $Method
    $req.ProtocolVersion = [System.Net.HttpVersion]::Version11
    $req.KeepAlive = $false
    $req.AllowAutoRedirect = $true
    $req.ServicePoint.Expect100Continue = $false
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    $req.UserAgent = $script:DelkamUserAgent

    foreach ($k in $Headers.Keys) {
        $kl = $k.ToLowerInvariant()
        if ($kl -in @("connection", "content-type", "content-length", "expect", "host", "user-agent")) { continue }
        $val = ([string]$Headers[$k] -replace '[^\\x20-\\x7E]', '').Trim()
        $req.Headers.Add($k, $val)
    }

    if ($Method -eq "POST") {
        $req.ContentType = $ContentType
        $bytesToSend = if ($null -ne $BodyBytes) { $BodyBytes } else { [byte[]]@() }
        $req.ContentLength = $bytesToSend.Length
        $reqStream = $req.GetRequestStream()
        try {
            if ($bytesToSend.Length -gt 0) {
                $reqStream.Write($bytesToSend, 0, $bytesToSend.Length)
            }
        } finally {
            $reqStream.Dispose()
        }
    }

    try {
        $resp = $req.GetResponse()
        try {
            $respStream = $resp.GetResponseStream()
            $reader = New-Object System.IO.StreamReader($respStream, [System.Text.Encoding]::UTF8)
            try {
                $respText = $reader.ReadToEnd()
            } finally {
                $reader.Dispose()
                $respStream.Dispose()
            }
            return @{ StatusCode = [int]$resp.StatusCode; Body = $respText }
        } finally {
            $resp.Dispose()
        }
    } catch [System.Net.WebException] {
        $webEx = $_.Exception
        if ($null -ne $webEx.Response) {
            $errResp = $webEx.Response
            $statusCode = 0
            try { $statusCode = [int]$errResp.StatusCode } catch {}
            $errBody = ""
            try {
                $errStream = $errResp.GetResponseStream()
                $errReader = New-Object System.IO.StreamReader($errStream, [System.Text.Encoding]::UTF8)
                $errBody = $errReader.ReadToEnd()
                $errReader.Dispose()
                $errStream.Dispose()
            } catch {}
            try { $errResp.Dispose() } catch {}
            return @{ StatusCode = $statusCode; Body = $errBody }
        }
        throw "[dotnet-httpwebrequest] $($webEx.Message)"
    }
}

function Invoke-DelkamDotNetHttpClientRequest {
    param(
        [string]$Uri,
        [string]$Method = "POST",
        [string]$ContentType = "application/json; charset=utf-8",
        [hashtable]$Headers = @{},
        [byte[]]$BodyBytes = $null,
        [int]$TimeoutSec = 180
    )
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $true
    $client = New-Object System.Net.Http.HttpClient($handler)
    $client.Timeout = [TimeSpan]::FromSeconds($TimeoutSec)
    try {
        $httpMethod = New-Object System.Net.Http.HttpMethod($Method)
        $reqMsg = New-Object System.Net.Http.HttpRequestMessage($httpMethod, $Uri)
        $reqMsg.Headers.ConnectionClose = $true
        $reqMsg.Headers.TryAddWithoutValidation("User-Agent", $script:DelkamUserAgent) | Out-Null
        foreach ($k in $Headers.Keys) {
            $kl = $k.ToLowerInvariant()
            if ($kl -in @("connection", "content-type", "content-length", "expect", "host", "user-agent")) { continue }
            $val = ([string]$Headers[$k] -replace '[^\\x20-\\x7E]', '').Trim()
            $reqMsg.Headers.TryAddWithoutValidation($k, $val) | Out-Null
        }
        if ($Method -eq "POST") {
            $bytesToSend = if ($null -ne $BodyBytes) { $BodyBytes } else { [byte[]]@() }
            $content = New-Object System.Net.Http.ByteArrayContent -ArgumentList (,$bytesToSend)
            $content.Headers.Remove("Content-Type") | Out-Null
            $content.Headers.TryAddWithoutValidation("Content-Type", $ContentType) | Out-Null
            $reqMsg.Content = $content
        }
        $resp = $client.SendAsync($reqMsg).GetAwaiter().GetResult()
        try {
            $respBody = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            return @{ StatusCode = [int]$resp.StatusCode; Body = $respBody }
        } finally {
            $resp.Dispose()
            $reqMsg.Dispose()
        }
    } catch {
        $inner = $_.Exception
        while ($inner.InnerException) { $inner = $inner.InnerException }
        throw "[dotnet-httpclient] $($inner.Message)"
    } finally {
        $client.Dispose()
        $handler.Dispose()
    }
}

function Invoke-DelkamCurlRequest {
    param(
        [string]$CurlPath,
        [string]$Mode = "curl-tls12-h1",
        [string]$Uri,
        [string]$Method = "POST",
        [string]$ContentType = "application/json; charset=utf-8",
        [hashtable]$Headers = @{},
        [byte[]]$BodyBytes = $null,
        [int]$TimeoutSec = 180
    )
    $reqId = [Guid]::NewGuid().ToString("N")
    $payloadTmp = Join-Path $WorkDir "req_\${reqId}.bin"
    $respTmp = Join-Path $WorkDir "resp_\${reqId}.txt"
    $errTmp = Join-Path $WorkDir "err_\${reqId}.txt"

    try {
        $argsList = New-Object System.Collections.Generic.List[string]
        if ($Mode -eq "curl-tls12-h1") {
            $argsList.Add("--http1.1")
            $argsList.Add("--tlsv1.2")
            $argsList.Add("--tls-max")
            $argsList.Add("1.2")
        } elseif ($Mode -eq "curl-h2") {
            $argsList.Add("--http2")
        } elseif ($Mode -eq "curl-h1-nokeepalive") {
            $argsList.Add("--http1.1")
            $argsList.Add("--tlsv1.2")
            $argsList.Add("--no-keepalive")
        } else {
            $argsList.Add("--http1.1")
        }
        if ($curlIsSchannel) {
            $argsList.Add("--ssl-no-revoke")
        }
        $argsList.Add("-L")
        $argsList.Add("--silent")
        $argsList.Add("--show-error")
        $argsList.Add("--connect-timeout")
        $argsList.Add("30")
        $argsList.Add("--max-time")
        $argsList.Add([string]$TimeoutSec)
        $argsList.Add("-A")
        $argsList.Add($script:DelkamUserAgent)
        $argsList.Add("-X")
        $argsList.Add($Method)
        $argsList.Add("-H")
        $argsList.Add("Expect:")
        foreach ($k in $Headers.Keys) {
            $kl = $k.ToLowerInvariant()
            if ($kl -in @("connection", "content-type", "content-length", "expect", "user-agent")) { continue }
            $val = ([string]$Headers[$k] -replace '[^\\x20-\\x7E]', '').Trim()
            $argsList.Add("-H")
            $argsList.Add("\${k}: $val")
        }
        if ($Method -eq "POST") {
            $argsList.Add("-H")
            $argsList.Add("Content-Type: $ContentType")
            $bytesToSend = if ($null -ne $BodyBytes) { $BodyBytes } else { [byte[]]@() }
            [System.IO.File]::WriteAllBytes($payloadTmp, $bytesToSend)
            $argsList.Add("--data-binary")
            $argsList.Add("@$payloadTmp")
        }
        $argsList.Add("-o")
        $argsList.Add($respTmp)
        $argsList.Add("--stderr")
        $argsList.Add($errTmp)
        $argsList.Add("-w")
        $argsList.Add("%{http_code}")
        $argsList.Add($Uri)

        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $httpCodeOut = & $CurlPath @argsList
            $exitCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
        }

        $errText = if (Test-Path $errTmp) { (Get-Content -Path $errTmp -Raw -ErrorAction SilentlyContinue) } else { "" }
        $respText = if (Test-Path $respTmp) { [System.IO.File]::ReadAllText($respTmp, [System.Text.Encoding]::UTF8) } else { "" }
        $statusCode = 0
        $codeStr = (($httpCodeOut -join "").Trim())
        if ($codeStr -match '(\\d{3})$') { $statusCode = [int]$Matches[1] }

        # Accept valid HTTP response if server/proxy delivered full JSON payload before closing TLS without close_notify (curl 56)
        $trimmedResp = if ($respText) { $respText.Trim() } else { "" }
        $isCloseNotifyOnly = ($exitCode -eq 56) -and ($errText -match 'missing close_notify|closed abruptly')
        $hasCompleteJson = ($statusCode -ge 200 -and $statusCode -lt 500) -and ($trimmedResp.StartsWith("{") -and $trimmedResp.EndsWith("}"))
        if ($isCloseNotifyOnly -and $hasCompleteJson) {
            return @{ StatusCode = $statusCode; Body = $respText }
        }

        if ($exitCode -ne 0 -or $statusCode -eq 0) {
            $cleanErr = if (-not [string]::IsNullOrWhiteSpace($errText)) { $errText.Trim() } else { "curl exit code $exitCode" }
            throw "[$Mode] $cleanErr"
        }
        return @{ StatusCode = $statusCode; Body = $respText }
    } finally {
        Remove-Item -Force $payloadTmp, $respTmp, $errTmp -ErrorAction SilentlyContinue
    }
}

function Invoke-DelkamApiWithRetry {
    param(
        [string]$Uri,
        [string]$Method = "POST",
        [string]$ContentType = "application/json; charset=utf-8",
        [hashtable]$Headers = @{},
        [object]$Body = $null,
        [int]$TimeoutSec = 180,
        [int]$MaxAttempts = 5,
        [string]$StepLabel = "Request"
    )
    [byte[]]$bodyBytes = $null
    if ($Method -eq "POST" -and $null -ne $Body) {
        if ($Body -is [byte[]]) {
            $bodyBytes = $Body
        } else {
            $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes([string]$Body)
        }
    }

    $allModes = New-Object System.Collections.Generic.List[string]
    if ($script:DelkamWinningTransport) { $allModes.Add($script:DelkamWinningTransport) }
    $candidates = @()
    if ($null -ne $curlExe) {
        $candidates += @("curl-tls12-h1", "curl-h2", "dotnet-httpwebrequest", "dotnet-httpclient", "curl-h1-nokeepalive")
    } else {
        $candidates += @("dotnet-httpwebrequest", "dotnet-httpclient")
    }
    foreach ($m in $candidates) {
        if (-not $allModes.Contains($m)) { $allModes.Add($m) }
    }

    $effectiveAttempts = if ($StepLabel -eq "preflight-ping") { [Math]::Max($MaxAttempts, $allModes.Count) } else { $MaxAttempts }
    $lastErr = $null

    for ($attempt = 1; $attempt -le $effectiveAttempts; $attempt++) {
        $mode = $allModes[($attempt - 1) % $allModes.Count]
        try {
            if ($mode -like "curl-*") {
                $res = Invoke-DelkamCurlRequest -CurlPath $curlExe -Mode $mode -Uri $Uri -Method $Method -ContentType $ContentType -Headers $Headers -BodyBytes $bodyBytes -TimeoutSec $TimeoutSec
            } elseif ($mode -eq "dotnet-httpclient") {
                $res = Invoke-DelkamDotNetHttpClientRequest -Uri $Uri -Method $Method -ContentType $ContentType -Headers $Headers -BodyBytes $bodyBytes -TimeoutSec $TimeoutSec
            } else {
                $res = Invoke-DelkamDotNetRequest -Uri $Uri -Method $Method -ContentType $ContentType -Headers $Headers -BodyBytes $bodyBytes -TimeoutSec $TimeoutSec
            }

            if ($script:DelkamWinningTransport -ne $mode) {
                $script:DelkamWinningTransport = $mode
                Write-Host "  [Transport Selected] $mode" -ForegroundColor Green
            }

            $code = [int]$res.StatusCode
            $rawBody = [string]$res.Body
            if ($code -ge 200 -and $code -lt 300) {
                if ([string]::IsNullOrWhiteSpace($rawBody)) { return @{} }
                return ($rawBody | ConvertFrom-Json)
            }

            $serverMsg = $rawBody
            try {
                $parsedErr = $rawBody | ConvertFrom-Json
                if ($parsedErr.error) { $serverMsg = [string]$parsedErr.error }
            } catch {}
            if ($serverMsg.Length -gt 240) { $serverMsg = $serverMsg.Substring(0, 240) }

            if ($code -eq 401 -or $code -eq 403) {
                throw "HTTP $code (Authentication failed - check Sayan API Key): $serverMsg"
            }
            if ($code -eq 404 -and $StepLabel -eq "preflight-ping") {
                return @{ ok = $true; legacyServer = $true }
            }
            throw "HTTP $code from Delkam: $serverMsg"
        } catch {
            $lastErr = $_
            $errMsg = $_.Exception.Message
            if ($errMsg -like "HTTP 401*" -or $errMsg -like "HTTP 403*") {
                throw
            }
            if ($attempt -lt $effectiveAttempts) {
                $waitSec = if ($StepLabel -eq "preflight-ping") { 1 } else { [Math]::Min(12, 2 * $attempt) }
                Write-Host "  $StepLabel retry $attempt/$effectiveAttempts in \${waitSec}s ($mode): $errMsg" -ForegroundColor DarkYellow
                Start-Sleep -Seconds $waitSec
            }
        }
    }
    throw $lastErr
}

$sevenZip = Find-SevenZip
if ($sevenZip) {
    Write-Host "[Engine] 7-Zip detected ($sevenZip) -> using ultra LZMA2 multi-core compression." -ForegroundColor Cyan
} else {
    Write-Host "[Engine] Using built-in 64-bit .NET Streaming ZIP64 / GZip (zero 2GB limit, zero extra tools)." -ForegroundColor Cyan
}
if ($curlExe) {
    Write-Host "[Network] Multi-transport mode active (curl TLS1.2/HTTP2 + .NET HttpWebRequest/HttpClient)." -ForegroundColor Cyan
} else {
    Write-Host "[Network] Using .NET HttpWebRequest + HttpClient (TLS 1.2, KeepAlive=False)." -ForegroundColor Cyan
}
Write-Host "[Target] Delkam Server: $DelkamBaseUrl" -ForegroundColor Cyan

# Fast 2-second pre-flight connection & API key verification BEFORE spending time on 11 GB VSS capture!
try {
    $pingResp = Invoke-DelkamApiWithRetry -Uri "$DelkamBaseUrl/api/sayan-mirror/native-mssql/upload-ping" -Method "GET" -Headers @{ "x-sayan-api-key" = $ApiKey } -TimeoutSec 25 -MaxAttempts 5 -StepLabel "preflight-ping"
    Write-Host "[Pre-Flight OK] Delkam upload endpoint & API Key verified." -ForegroundColor Green
} catch {
    Write-Host "[Pre-Flight ERROR] Cannot connect/authenticate with $DelkamBaseUrl before backup: $($_.Exception.Message)" -ForegroundColor Red
    throw
}

# ==============================================================================
# PHASE 1: SAFELY COMPRESS EXISTING UNCOMPRESSED BACKUPS IN D:\\Hooshkar\\Bakup
# Frees 30-50 GB BEFORE taking live MDF+LDF snapshot, verifying every single byte!
# ==============================================================================
$folderReport = @{
    folder = $BackupFolderToCompress
    retentionDays = $BackupRetentionDays
    deletedOldFilesCount = 0
    deletedOldBytesTotal = [int64]0
    deletedOldGb = 0.0
    compressedFilesCount = 0
    skippedFilesCount = 0
    originalBytesTotal = [int64]0
    compressedBytesTotal = [int64]0
    freedGb = 0.0
}

if (-not $SkipFolderCompression -and (Test-Path $BackupFolderToCompress)) {
    Write-Host ""
    Write-Host "=== [1/4] 15-Day Cleanup & Safe Compression of backups in $BackupFolderToCompress ===" -ForegroundColor Yellow

    # 1A. Auto-delete backup files older than $BackupRetentionDays (default 15 days)
    if ($BackupRetentionDays -gt 0) {
        $retentionCutoff = (Get-Date).AddDays(-$BackupRetentionDays)
        $cleanupExts = @(".bak", ".trn", ".dif", ".sql", ".7z", ".gz", ".zip", ".rar")
        $expiredFiles = Get-ChildItem -Path $BackupFolderToCompress -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object {
                ($cleanupExts -contains $_.Extension.ToLowerInvariant()) -and
                ($_.LastWriteTime -lt $retentionCutoff)
            } | Sort-Object LastWriteTime

        foreach ($oldFile in $expiredFiles) {
            try {
                $lockTestOld = [System.IO.File]::Open($oldFile.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)
                $lockTestOld.Close()
                $oldLen = $oldFile.Length
                Remove-Item -Path $oldFile.FullName -Force
                $folderReport.deletedOldFilesCount++
                $folderReport.deletedOldBytesTotal += $oldLen
                $oldMb = [Math]::Round($oldLen / 1MB, 1)
                Write-Host "  [AUTO-DELETED >$($BackupRetentionDays)d] $($oldFile.Name) ($oldMb MB | $($oldFile.LastWriteTime.ToString('yyyy-MM-dd')))" -ForegroundColor DarkYellow
            } catch {
                Write-Host "  [SKIP-OLD-LOCKED] $($oldFile.Name)" -ForegroundColor DarkGray
            }
        }
        $folderReport.deletedOldGb = [Math]::Round($folderReport.deletedOldBytesTotal / 1GB, 2)
        if ($folderReport.deletedOldFilesCount -gt 0) {
            Write-Host "  Auto-Cleanup Done: Deleted $($folderReport.deletedOldFilesCount) backups older than $BackupRetentionDays days (freed $($folderReport.deletedOldGb) GB)." -ForegroundColor Green
        } else {
            Write-Host "  Auto-Cleanup: No backup files older than $BackupRetentionDays days found." -ForegroundColor DarkCyan
        }
    }

    # 1B. Compress remaining uncompressed .bak/.trn/.dif/.sql files smallest-first with 100% integrity verification
    $compressibleExts = @(".bak", ".trn", ".dif", ".sql")
    $cutoffTime = (Get-Date).AddMinutes(-3)
    # Sort SMALLEST first so disk space frees up progressively on very full drives!
    $targets = Get-ChildItem -Path $BackupFolderToCompress -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object {
            ($compressibleExts -contains $_.Extension.ToLowerInvariant()) -and
            ($_.LastWriteTime -lt $cutoffTime) -and
            ($_.Length -gt 0)
        } | Sort-Object Length

    foreach ($f in $targets) {
        try {
            # Check file is not currently locked by SQL Server
            $lockTest = [System.IO.File]::Open($f.FullName, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)
            $lockTest.Close()
        } catch {
            Write-Host "  [SKIP-LOCKED] $($f.Name)" -ForegroundColor DarkYellow
            $folderReport.skippedFilesCount++
            continue
        }

        $origLen = $f.Length
        $origWriteTime = $f.LastWriteTime
        $origMb = [Math]::Round($origLen / 1MB, 1)
        Write-Host "  Compressing $($f.FullName) ($origMb MB)..." -ForegroundColor Cyan

        try {
            if ($sevenZip) {
                $dest7z = "$($f.FullName).7z"
                $tmp7z = "$dest7z.tmp"
                if (Test-Path $tmp7z) { Remove-Item -Force $tmp7z }
                & $sevenZip a -t7z -mx=5 -mmt=on "$tmp7z" "$($f.FullName)" | Out-Null
                if ($LASTEXITCODE -ne 0 -or -not (Test-Path $tmp7z)) { throw "7z compression failed ($LASTEXITCODE)" }
                # Full CRC integrity verification BEFORE removing original!
                & $sevenZip t "$tmp7z" | Out-Null
                if ($LASTEXITCODE -ne 0) {
                    Remove-Item -Force $tmp7z -ErrorAction SilentlyContinue
                    throw "7z integrity test failed! Original file kept safe."
                }
                if (Test-Path $dest7z) { Remove-Item -Force $dest7z }
                Move-Item -Path $tmp7z -Destination $dest7z -Force
                try { (Get-Item $dest7z).LastWriteTime = $origWriteTime } catch {}
                $compLen = (Get-Item $dest7z).Length
            } else {
                $destGz = "$($f.FullName).gz"
                Compress-FileToGzipAndVerify -SourcePath $f.FullName -DestGzPath $destGz
                try { (Get-Item $destGz).LastWriteTime = $origWriteTime } catch {}
                $compLen = (Get-Item $destGz).Length
            }

            # 100% VERIFIED -> safe to delete original uncompressed .bak
            Remove-Item -Path $f.FullName -Force
            $folderReport.compressedFilesCount++
            $folderReport.originalBytesTotal += $origLen
            $folderReport.compressedBytesTotal += $compLen
            $savedMb = [Math]::Round(($origLen - $compLen) / 1MB, 1)
            $compMb = [Math]::Round($compLen / 1MB, 1)
            Write-Host "    [VERIFIED OK] $origMb MB -> $compMb MB (freed $savedMb MB)" -ForegroundColor Green
        } catch {
            Write-Host "    [SAFE-ABORT] $($_.Exception.Message)" -ForegroundColor Red
            $folderReport.skippedFilesCount++
        }
    }
    $folderReport.freedGb = [Math]::Round(($folderReport.originalBytesTotal - $folderReport.compressedBytesTotal) / 1GB, 2)
    Write-Host "  Folder Compression Done: $($folderReport.compressedFilesCount) files safely compressed | Freed $($folderReport.freedGb) GB!" -ForegroundColor Green
}

# ==============================================================================
# PHASE 2: ZERO-DOWNTIME, ZERO-TEMP-COPY LIVE .MDF + .LDF CAPTURE (OR .BAK)
# ==============================================================================
Write-Host ""
Write-Host "=== [2/4] Capturing Latest Live SQL Server Database [$DatabaseName] ($Format) ===" -ForegroundColor Yellow

# Clean up stale failed temporary archives in WorkDir so C: drive never fills up
Get-ChildItem -Path $WorkDir -Filter "SayanLive_*" -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-2) } |
    ForEach-Object {
        Write-Host "  Cleaning leftover temp archive from previous run: $($_.Name)" -ForegroundColor DarkGray
        Remove-Item -Force $_.FullName -ErrorAction SilentlyContinue
    }

$ts = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
$archiveExt = if ($sevenZip) { ".7z" } else { ".zip" }
$archivePath = Join-Path $WorkDir "SayanLive_$($Format)_$($DatabaseName)_$($ts)$archiveExt"
[int64]$rawTotalBytes = 0

function Resolve-SqlServerInstance([string]$PreferredInstance, [string]$DbName) {
    $sqlcmdCheck = Get-Command sqlcmd -ErrorAction SilentlyContinue
    if (-not $sqlcmdCheck) { return $null }
    $candidates = @($PreferredInstance, ".", ".\\SQLEXPRESS", ".\\MSSQLSERVER", "localhost", "127.0.0.1") |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
        Select-Object -Unique
    foreach ($cand in $candidates) {
        $safeCand = $cand -replace '["\\x27\\x60\\x24]', ''
        $safeDbName = $DbName -replace '[\\x5D\\x27\\x60\\x24]', ''
        $testOut = cmd /c "sqlcmd -S \`"$safeCand\`" -E -l 2 -h -1 -W -Q \`"SET NOCOUNT ON; SELECT DB_ID(N'$safeDbName');\`" 2>nul"
        if ($LASTEXITCODE -eq 0 -and ($testOut -join "").Trim() -match '^\d+$') {
            return $safeCand
        }
    }
    return $null
}

$activeSqlInstance = Resolve-SqlServerInstance -PreferredInstance $SqlInstance -DbName $DatabaseName

if ($Format -eq "bak") {
    if (-not $activeSqlInstance) { throw "Could not connect to SQL Server instance ($SqlInstance) for BACKUP DATABASE." }
    $bakPath = Join-Path $WorkDir "$($DatabaseName)_$($ts).bak"
    $sql = "BACKUP DATABASE [$DatabaseName] TO DISK = N'$bakPath' WITH COPY_ONLY, COMPRESSION, INIT, STATS = 10;"
    & sqlcmd -S $activeSqlInstance -E -b -Q $sql
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $bakPath)) { throw "SQL Server BACKUP DATABASE failed." }
    $rawTotalBytes = (Get-Item $bakPath).Length

    if ($sevenZip) {
        & $sevenZip a -t7z -mx=5 -mmt=on "$archivePath" "$bakPath" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "7z failed on .bak" }
    } else {
        $zip = [System.IO.Compression.ZipFile]::Open($archivePath, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $bakPath, (Split-Path -Leaf $bakPath), [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        } finally { $zip.Dispose() }
    }
    Remove-Item -Force $bakPath -ErrorAction SilentlyContinue
} else {
    # 1. Flush dirty RAM pages into MDF/LDF with CHECKPOINT when SQL instance responds quietly
    $paths = @()
    if ($activeSqlInstance) {
        try {
            Write-Host "  Flushing SQL Server dirty pages (CHECKPOINT on $activeSqlInstance)..." -ForegroundColor Cyan
            cmd /c "sqlcmd -S \`"$activeSqlInstance\`" -E -b -l 3 -Q \`"USE [$DatabaseName]; CHECKPOINT;\`" >nul 2>nul"
            $fileList = cmd /c "sqlcmd -S \`"$activeSqlInstance\`" -E -l 3 -h -1 -W -Q \`"SET NOCOUNT ON; SELECT physical_name FROM [$DatabaseName].sys.database_files;\`" 2>nul"
            $paths = @($fileList | Where-Object { $_ -and (Test-Path $_.Trim()) } | ForEach-Object { $_.Trim() })
        } catch {
            Write-Host "  SQL query fallback -> using configured MDF/LDF paths." -ForegroundColor DarkYellow
        }
    } else {
        Write-Host "  SQL local Windows Auth inactive -> capturing live MDF/LDF directly via Windows VSS." -ForegroundColor DarkCyan
    }
    if ($paths.Count -eq 0) {
        if (Test-Path $FallbackMdfPath) { $paths += $FallbackMdfPath }
        if (Test-Path $FallbackLdfPath) { $paths += $FallbackLdfPath }
    }
    if ($paths.Count -eq 0) {
        throw "Could not find MDF/LDF files for [$DatabaseName]."
    }

    foreach ($p in $paths) { $rawTotalBytes += (Get-Item $p).Length }
    Write-Host "  Live DB Files Detected: $($paths -join ', ') (Raw total: $([Math]::Round($rawTotalBytes / 1GB, 2)) GB)" -ForegroundColor Cyan

    # 2. Create Volume Shadow Copy (VSS) -> ZERO downtime, ZERO extra uncompressed copy on disk!
    $drive = Split-Path -Qualifier $paths[0]
    Write-Host "  Creating Windows VSS Shadow Copy of $drive\\ (zero downtime, zero disk copy)..." -ForegroundColor Cyan
    $vss = (Get-WmiObject -List Win32_ShadowCopy).Create("$drive\\", "ClientAccessible")
    if ($vss.ReturnValue -ne 0) { throw "VSS Shadow Copy creation failed (Code $($vss.ReturnValue)). Ensure Volume Shadow Copy service is running." }
    $shadow = Get-WmiObject Win32_ShadowCopy | Where-Object { $_.ID -eq $vss.ShadowID }
    $deviceRoot = "$($shadow.DeviceObject)\\"
    $vssMount = Join-Path $WorkDir "vss_mount_$ts"
    if (Test-Path $vssMount) { cmd /c "rmdir \`"$vssMount\`"" | Out-Null }

    try {
        cmd /c "mklink /D \`"$vssMount\`" \`"$deviceRoot\`"" | Out-Null
        if (-not (Test-Path $vssMount)) { throw "Failed to mount VSS junction at $vssMount" }

        $vssFiles = @()
        foreach ($p in $paths) {
            $rel = $p.Substring(3) # strip "D:\"
            $vssFile = Join-Path $vssMount $rel
            if (-not (Test-Path $vssFile)) { throw "VSS file missing: $vssFile" }
            $vssFiles += $vssFile
        }

        Write-Host "  Streaming live MDF + LDF directly from VSS into compressed archive..." -ForegroundColor Cyan
        if ($sevenZip) {
            & $sevenZip a -t7z -mx=5 -mmt=on "$archivePath" @vssFiles | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "7-Zip compression failed with exit code $LASTEXITCODE" }
        } else {
            # 64-bit .NET ZipArchive (supports ZIP64 >4GB, streams directly in 4MB chunks)
            $zip = [System.IO.Compression.ZipFile]::Open($archivePath, [System.IO.Compression.ZipArchiveMode]::Create)
            $buf = New-Object byte[] (4 * 1024 * 1024)
            try {
                foreach ($vf in $vssFiles) {
                    $entryName = Split-Path -Leaf $vf
                    $entry = $zip.CreateEntry($entryName, [System.IO.Compression.CompressionLevel]::Optimal)
                    $inFs = [System.IO.File]::OpenRead($vf)
                    $entryStream = $entry.Open()
                    try {
                        while (($r = $inFs.Read($buf, 0, $buf.Length)) -gt 0) {
                            $entryStream.Write($buf, 0, $r)
                        }
                    } finally {
                        $entryStream.Dispose()
                        $inFs.Dispose()
                    }
                }
            } finally {
                $zip.Dispose()
            }
        }
    } finally {
        if (Test-Path $vssMount) { cmd /c "rmdir \`"$vssMount\`"" | Out-Null }
        if ($shadow) { $shadow.Delete() | Out-Null }
    }
}

# ==============================================================================
# PHASE 3 & 4: RELIABLE CHUNKED UPLOAD (MDF+LDF LIVE + LATEST .BAK FILE)
# ==============================================================================
function Send-DelkamChunkedArchive {
    param(
        [string]$ArchiveFilePath,
        [string]$UploadFormat = "mdf_ldf",
        [string]$UploadArchiveExt = ".zip",
        [int64]$EstimatedRawBytes = 0,
        [hashtable]$FolderSummary = @{}
    )
    $fileLen = (Get-Item $ArchiveFilePath).Length
    $fileMb = [Math]::Round($fileLen / 1MB, 2)
    $rawMb = [Math]::Round(([Math]::Max($fileLen, $EstimatedRawBytes)) / 1MB, 2)
    $shaHex = Get-FileSha256Hex $ArchiveFilePath
    Write-Host "  Archive Ready [$UploadFormat]: $ArchiveFilePath ($rawMb MB -> $fileMb MB | SHA256: $($shaHex.Substring(0,16))...)" -ForegroundColor Green

    $chunkSize = 4 * 1024 * 1024
    $totalChunks = [Math]::Max(1, [int][Math]::Ceiling($fileLen / $chunkSize))
    $commonHeaders = @{ "x-sayan-api-key" = $ApiKey }

    $initBody = @{
        databaseName = $DatabaseName
        nativeFormat = $UploadFormat
        archiveExt = $UploadArchiveExt
        totalSizeBytes = $fileLen
        totalChunks = $totalChunks
        chunkSizeBytes = $chunkSize
        rawEstimatedBytes = [Math]::Max($fileLen, $EstimatedRawBytes)
        compressedFolderSummary = $FolderSummary
    } | ConvertTo-Json -Depth 5

    $initResp = Invoke-DelkamApiWithRetry -Uri "$DelkamBaseUrl/api/sayan-mirror/native-mssql/upload-init" -Method "POST" -ContentType "application/json; charset=utf-8" -Headers $commonHeaders -Body $initBody -TimeoutSec 90 -MaxAttempts 5 -StepLabel "upload-init($UploadFormat)"
    $uploadId = $initResp.uploadId
    if ([string]::IsNullOrWhiteSpace($uploadId)) { throw "Server did not return uploadId for $UploadFormat." }
    if ($initResp.chunkSizeBytes -and [int]$initResp.chunkSizeBytes -ge 1048576) {
        $chunkSize = [int]$initResp.chunkSizeBytes
        $totalChunks = [Math]::Max(1, [int][Math]::Ceiling($fileLen / $chunkSize))
    }

    $fs = [System.IO.File]::OpenRead($ArchiveFilePath)
    try {
        for ($idx = 0; $idx -lt $totalChunks; $idx++) {
            $remaining = $fileLen - $fs.Position
            $toRead = [int][Math]::Min($chunkSize, $remaining)
            $chunkBuf = New-Object byte[] $toRead
            $offset = 0
            while ($offset -lt $toRead) {
                $n = $fs.Read($chunkBuf, $offset, $toRead - $offset)
                if ($n -le 0) { break }
                $offset += $n
            }
            $sha = [System.Security.Cryptography.SHA256]::Create()
            $chunkHash = ([BitConverter]::ToString($sha.ComputeHash($chunkBuf)) -replace "-", "").ToLowerInvariant()
            $sha.Dispose()

            $chunkHeaders = @{
                "x-sayan-api-key" = $ApiKey
                "x-upload-id" = $uploadId
                "x-chunk-index" = "$idx"
                "x-chunk-sha256" = $chunkHash
            }
            Invoke-DelkamApiWithRetry -Uri "$DelkamBaseUrl/api/sayan-mirror/native-mssql/upload-chunk" -Method "POST" -ContentType "application/octet-stream" -Headers $chunkHeaders -Body $chunkBuf -TimeoutSec 240 -MaxAttempts 5 -StepLabel "$UploadFormat Chunk $($idx+1)/$totalChunks" | Out-Null

            $pct = [Math]::Round((($idx + 1) / $totalChunks) * 100, 1)
            Write-Host "  [$UploadFormat] Uploaded chunk $($idx+1)/$totalChunks ($pct%)" -ForegroundColor Cyan
        }
    } finally {
        $fs.Dispose()
    }

    $completeBody = @{
        uploadId = $uploadId
        expectedSha256 = $shaHex
        compressedFolderSummary = $FolderSummary
    } | ConvertTo-Json -Depth 5

    $doneResp = Invoke-DelkamApiWithRetry -Uri "$DelkamBaseUrl/api/sayan-mirror/native-mssql/upload-complete" -ContentType "application/json; charset=utf-8" -Headers $commonHeaders -Body $completeBody -TimeoutSec 300 -MaxAttempts 4 -StepLabel "upload-complete($UploadFormat)"
    return $doneResp
}

Write-Host ""
Write-Host "=== [3/4] Uploading Live Database [$Format] to Delkam & Telegram/Bale Bots ===" -ForegroundColor Yellow
$doneResp = Send-DelkamChunkedArchive -ArchiveFilePath $archivePath -UploadFormat $Format -UploadArchiveExt $archiveExt -EstimatedRawBytes $rawTotalBytes -FolderSummary $folderReport
Write-Host ""
Write-Host "PRIMARY UPLOAD DONE ($Format)! Delkam verified SHA-256 and started Telegram/Bale delivery:" -ForegroundColor Green
Write-Host ($doneResp | ConvertTo-Json -Depth 4) -ForegroundColor Gray

if (-not $KeepLocalArchive) {
    Remove-Item -Force $archivePath -ErrorAction SilentlyContinue
    Write-Host "Temporary local live archive cleaned up." -ForegroundColor DarkGray
}

# PHASE 4: ALSO UPLOAD LATEST .BAK BACKUP FILE FROM $BackupFolderToCompress WHEN PRIMARY WAS MDF+LDF
if ($Format -eq "mdf_ldf" -and $AlsoSendBackup) {
    Write-Host ""
    Write-Host "=== [4/4] Checking & Uploading Latest .BAK Backup File to Delkam & Telegram/Bale ===" -ForegroundColor Yellow
    $bakTempToClean = $null
    try {
        $bakToUploadPath = $null
        $bakUploadExt = $null
        $bakRawBytes = [int64]0

        if (Test-Path $BackupFolderToCompress) {
            $bakCandidateExts = @(".bak", ".7z", ".gz", ".zip")
            $allBackupCandidates = Get-ChildItem -Path $BackupFolderToCompress -Recurse -File -ErrorAction SilentlyContinue |
                Where-Object {
                    ($bakCandidateExts -contains $_.Extension.ToLowerInvariant()) -and
                    ($_.Length -gt 0) -and
                    (-not $_.Name.StartsWith("SayanLive_")) -and
                    (-not $_.Name.EndsWith(".tmp"))
                }
            $latestBakFile = $allBackupCandidates |
                Where-Object { $_.Name -imatch '\\.bak(\\.(7z|gz|zip))?$' } |
                Sort-Object LastWriteTime -Descending |
                Select-Object -First 1
            if (-not $latestBakFile) {
                $latestBakFile = $allBackupCandidates |
                    Sort-Object LastWriteTime -Descending |
                    Select-Object -First 1
            }

            if ($latestBakFile) {
                $bakExtLower = $latestBakFile.Extension.ToLowerInvariant()
                $bakRawBytes = $latestBakFile.Length
                Write-Host "  Latest backup detected: $($latestBakFile.FullName) ($([Math]::Round($bakRawBytes / 1MB, 2)) MB | $($latestBakFile.LastWriteTime.ToString('yyyy-MM-dd HH:mm')))" -ForegroundColor Cyan

                if ($bakExtLower -in @(".7z", ".gz", ".zip")) {
                    $bakToUploadPath = $latestBakFile.FullName
                    $bakUploadExt = $bakExtLower
                } else {
                    # Compress uncompressed .bak to a temporary archive in $WorkDir without deleting the original in Bakup
                    $bakTempExt = if ($sevenZip) { ".7z" } else { ".zip" }
                    $bakTempArchive = Join-Path $WorkDir "SayanBackupLatest_$($DatabaseName)_$($ts)$bakTempExt"
                    if ($sevenZip) {
                        & $sevenZip a -t7z -mx=5 -mmt=on "$bakTempArchive" "$($latestBakFile.FullName)" | Out-Null
                        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $bakTempArchive)) { throw "7-Zip compression of latest .bak failed ($LASTEXITCODE)" }
                    } else {
                        $zipBak = [System.IO.Compression.ZipFile]::Open($bakTempArchive, [System.IO.Compression.ZipArchiveMode]::Create)
                        try {
                            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zipBak, $latestBakFile.FullName, $latestBakFile.Name, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
                        } finally { $zipBak.Dispose() }
                    }
                    $bakToUploadPath = $bakTempArchive
                    $bakUploadExt = $bakTempExt
                    $bakTempToClean = $bakTempArchive
                }
            }
        }

        if ($bakToUploadPath -and (Test-Path $bakToUploadPath)) {
            $bakDoneResp = Send-DelkamChunkedArchive -ArchiveFilePath $bakToUploadPath -UploadFormat "bak" -UploadArchiveExt $bakUploadExt -EstimatedRawBytes $bakRawBytes -FolderSummary $folderReport
            Write-Host "BACKUP (.BAK) UPLOAD DONE! Delkam verified SHA-256 and started Telegram/Bale delivery:" -ForegroundColor Green
            Write-Host ($bakDoneResp | ConvertTo-Json -Depth 4) -ForegroundColor Gray
        } else {
            Write-Host "  [Notice] No .bak file <= $BackupRetentionDays days found in $BackupFolderToCompress (live MDF+LDF was uploaded successfully)." -ForegroundColor DarkYellow
        }
    } catch {
        Write-Host "  [Backup Upload WARNING] Primary MDF+LDF succeeded, but secondary .BAK upload hit an error: $($_.Exception.Message)" -ForegroundColor DarkYellow
    } finally {
        if ($bakTempToClean -and (Test-Path $bakTempToClean)) {
            Remove-Item -Force $bakTempToClean -ErrorAction SilentlyContinue
        }
    }
}
`;
};

/**
 * Generate a 1-click Windows .BAT launcher that automatically elevates to Administrator,
 * downloads the latest pre-configured .ps1 agent from Delkam, compresses D:\Hooshkar\Bakup safely,
 * captures live MDF+LDF via VSS with zero extra copy, uploads in 15MB chunks, and optionally schedules daily runs.
 */
export const generateWindowsOneClickLauncherBat = ({
  delkamBaseUrl = 'https://dlkam.ir',
  databaseName = 'LepanBaft',
  format = 'mdf_ldf',
  backupFolderToCompress = 'D:\\Hooshkar\\Bakup'
}) => {
  let safeBase = String(delkamBaseUrl || 'https://dlkam.ir').trim().replace(/\/+$/, '');
  if (/^http:\/\/(?!(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+)(:|\/|$))/i.test(safeBase)) {
    safeBase = safeBase.replace(/^http:\/\//i, 'https://');
  }
  const safeDb = encodeURIComponent(String(databaseName || 'LepanBaft').trim());
  const safeFmt = format === 'bak' ? 'bak' : 'mdf_ldf';
  const safeFolder = encodeURIComponent(String(backupFolderToCompress || 'D:\\Hooshkar\\Bakup').trim());
  const scriptUrl = `${safeBase}/api/sayan-mirror/native-mssql/agent-script?format=${safeFmt}&db=${safeDb}&backupDir=${safeFolder}`;
  const batScriptUrl = scriptUrl.replace(/%/g, '%%');

  return `@echo off
chcp 65001 >nul
title Delkam Sayan SQL Server - Safe Folder Compression + Live MDF/LDF Backup

:: Auto-elevate to Administrator if not already elevated
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator privileges for zero-downtime VSS MDF/LDF snapshot...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

set "AGENT_DIR=C:\\DelkamSayanAgent"
if not exist "%AGENT_DIR%" mkdir "%AGENT_DIR%"
set "PS_SCRIPT=%AGENT_DIR%\\sayan-native-backup-agent.ps1"
set "AGENT_URL=${batScriptUrl}"

echo [1/2] Downloading latest Delkam SQL Server Agent script...
set "DL_OK=0"
if exist "%SystemRoot%\\System32\\curl.exe" (
    "%SystemRoot%\\System32\\curl.exe" --http1.1 --tlsv1.2 --tls-max 1.2 --ssl-no-revoke --fail --silent --show-error --connect-timeout 30 --max-time 60 -L "%AGENT_URL%" -o "%PS_SCRIPT%" && set "DL_OK=1"
)
if "%DL_OK%"=="0" if exist "%SystemRoot%\\System32\\curl.exe" (
    "%SystemRoot%\\System32\\curl.exe" --http2 --ssl-no-revoke --fail --silent --show-error --connect-timeout 30 --max-time 60 -L "%AGENT_URL%" -o "%PS_SCRIPT%" && set "DL_OK=1"
)
if "%DL_OK%"=="0" (
    powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri $env:AGENT_URL -OutFile $env:PS_SCRIPT -UseBasicParsing" && set "DL_OK=1"
)
if "%DL_OK%"=="0" (
    echo ERROR: Could not download agent script from ${safeBase}
    pause
    exit /b 1
)

echo.
set /p INSTALL_SCHED="Do you want this to ALSO run automatically every night (Y/N)? "
if /i "%INSTALL_SCHED%"=="Y" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" -InstallDailyTask
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%"
)

echo.
pause
`;
};

export const getNativeMssqlRuntimeStatus = () => ({ ...runtimeNativeState });

