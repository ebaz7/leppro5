import fs from 'fs';
import path from 'path';

const ALLOWED_BACKUP_EXTENSIONS = [
  '.zip',
  '.dlk',
  '.sql.gz',
  '.json.gz',
  '.tar.gz',
  '.sql',
  '.json',
  '.dump',
  '.bak',
  '.tgz',
  '.7z',
  '.rar',
];

const IGNORED_DIR_NAMES = new Set([
  'table-cache', // Sayan incremental mirror cache (not a backup archive)
  'pgdata',
  'uploads',
  'wauth',
  'purchase_wa_auth',
  'purchase_wa_data',
  'bale_web_auth',
  'bale_web_data',
  'node_modules',
  '.git',
]);

const hasAllowedBackupExtension = (fileName) => {
  const lower = String(fileName || '').toLowerCase();
  return ALLOWED_BACKUP_EXTENSIONS.some((ext) => lower.endsWith(ext));
};

const isStrictlyInside = (rootResolved, targetResolved) => {
  const normRoot = rootResolved.endsWith(path.sep) ? rootResolved : rootResolved + path.sep;
  return targetResolved.startsWith(normRoot);
};

const collectTargetBackupDirs = (rootResolved) => {
  const dirs = [];
  const pushIfValidDir = (dirPath) => {
    try {
      const resolved = path.resolve(dirPath);
      if (resolved !== rootResolved && !isStrictlyInside(rootResolved, resolved)) return;
      if (!fs.existsSync(resolved)) return;
      const lst = fs.lstatSync(resolved);
      if (lst.isSymbolicLink() || !lst.isDirectory()) return;
      const base = path.basename(resolved).toLowerCase();
      if (IGNORED_DIR_NAMES.has(base)) return;
      dirs.push(resolved);
    } catch {}
  };

  pushIfValidDir(rootResolved);
  pushIfValidDir(path.join(rootResolved, 'smart'));
  pushIfValidDir(path.join(rootResolved, 'postgres'));
  pushIfValidDir(path.join(rootResolved, 'sayan-mirror'));

  const companiesRoot = path.join(rootResolved, 'companies');
  if (fs.existsSync(companiesRoot)) {
    try {
      const lst = fs.lstatSync(companiesRoot);
      if (!lst.isSymbolicLink() && lst.isDirectory()) {
        for (const entry of fs.readdirSync(companiesRoot)) {
          if (IGNORED_DIR_NAMES.has(entry.toLowerCase())) continue;
          pushIfValidDir(path.join(companiesRoot, entry));
        }
      }
    } catch {}
  }

  return Array.from(new Set(dirs));
};

const isSidecarMetadataFile = (fileName) => {
  const lower = String(fileName || '').toLowerCase();
  return lower.endsWith('.meta.json') || lower.endsWith('.bot-delivery.json');
};

const readJsonSafe = (filePath) => {
  try {
    if (!fs.existsSync(filePath)) return null;
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink() || !lst.isFile() || lst.size > 2 * 1024 * 1024) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
};

const isMdfLdfBackupFile = (fileName, fullPath) => {
  if (/mdf_ldf/i.test(String(fileName || ''))) return true;
  const meta = readJsonSafe(`${fullPath}.meta.json`);
  if (!meta || typeof meta !== 'object') return false;
  return (
    String(meta.nativeFormat || '').toLowerCase() === 'mdf_ldf' ||
    String(meta.mode || '').toLowerCase().includes('mdf_ldf')
  );
};

const isVerifiedDeliveredToBots = (fullPath) => {
  const deliveryPath = `${fullPath}.bot-delivery.json`;
  if (fs.existsSync(deliveryPath)) {
    try {
      const lst = fs.lstatSync(deliveryPath);
      // Never delete while bot delivery checkpoint was recently updated
      if (Date.now() - Number(lst.mtimeMs || 0) < 10 * 60 * 1000) return false;
    } catch {
      return false;
    }
    const cp = readJsonSafe(deliveryPath);
    if (!cp || cp.completed !== true) return false;
    const tgTargets = Array.isArray(cp.targets?.tg) ? cp.targets.tg.length : 0;
    const baleTargets = Array.isArray(cp.targets?.bale) ? cp.targets.bale.length : 0;
    return tgTargets > 0 || baleTargets > 0;
  }

  const meta = readJsonSafe(`${fullPath}.meta.json`);
  return Boolean(meta?.botDispatchStatus?.success === true);
};

const removePairedSidecars = (rootResolved, archiveFullPath, result) => {
  for (const suffix of ['.meta.json', '.bot-delivery.json']) {
    const sidecarPath = path.resolve(`${archiveFullPath}${suffix}`);
    if (!isStrictlyInside(rootResolved, sidecarPath)) continue;
    try {
      if (!fs.existsSync(sidecarPath)) continue;
      const lst = fs.lstatSync(sidecarPath);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      fs.unlinkSync(sidecarPath);
      result.freedBytes += Number(lst.size || 0);
      result.orphanSidecarsDeletedCount += 1;
    } catch (err) {
      result.errors.push(`${path.relative(rootResolved, sidecarPath)}: ${err?.message || err}`);
    }
  }
};

const cleanupOrphanSidecarsInDir = (rootResolved, dirPath, cutoffMs, dryRun, result) => {
  let entries;
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return;
  }
  for (const name of entries) {
    if (!isSidecarMetadataFile(name)) continue;
    const sidecarPath = path.resolve(dirPath, name);
    if (!isStrictlyInside(rootResolved, sidecarPath)) continue;
    const parentName = name.replace(/\.(meta|bot-delivery)\.json$/i, '');
    const parentPath = path.resolve(dirPath, parentName);
    if (fs.existsSync(parentPath)) continue;
    try {
      const lst = fs.lstatSync(sidecarPath);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      if (Number(lst.mtimeMs || 0) >= cutoffMs) continue;
      if (!dryRun) {
        fs.unlinkSync(sidecarPath);
      }
      result.orphanSidecarsDeletedCount += 1;
      result.freedBytes += Number(lst.size || 0);
    } catch (err) {
      result.errors.push(`${path.relative(rootResolved, sidecarPath)}: ${err?.message || err}`);
    }
  }
};

const cleanupStaleMirrorChunkUploads = (rootResolved, cutoffMs, dryRun, result) => {
  const chunkDir = path.resolve(rootResolved, 'sayan-mirror', '.chunk-uploads');
  if (!isStrictlyInside(rootResolved, chunkDir) || !fs.existsSync(chunkDir)) return;
  let lstDir;
  try {
    lstDir = fs.lstatSync(chunkDir);
    if (lstDir.isSymbolicLink() || !lstDir.isDirectory()) return;
  } catch {
    return;
  }
  let entries;
  try {
    entries = fs.readdirSync(chunkDir);
  } catch {
    return;
  }
  for (const name of entries) {
    const lower = name.toLowerCase();
    if (!lower.endsWith('.part') && !lower.endsWith('.json') && !lower.endsWith('.tmp')) continue;
    const fullPath = path.resolve(chunkDir, name);
    if (!isStrictlyInside(rootResolved, fullPath)) continue;
    try {
      const lst = fs.lstatSync(fullPath);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      if (Number(lst.mtimeMs || 0) >= cutoffMs) continue;
      if (!dryRun) {
        fs.unlinkSync(fullPath);
      }
      result.staleChunksDeletedCount += 1;
      result.staleChunksFreedBytes += Number(lst.size || 0);
      result.deletedCount += 1;
      result.freedBytes += Number(lst.size || 0);
      if (result.deletedFiles.length < 100) {
        result.deletedFiles.push(path.relative(rootResolved, fullPath));
      }
    } catch (err) {
      result.errors.push(`${path.relative(rootResolved, fullPath)}: ${err?.message || err}`);
    }
  }
};

/**
 * Safely deletes backup archive files older than `maxAgeDays` strictly inside `backupsRootDir`,
 * always keeping at least the newest `minKeepPerDir` files in each backup directory.
 *
 * For Sayan native MDF+LDF archives inside `sayan-mirror/`, applies a shorter retention
 * (`mdfLdfMaxAgeDays`, default 2 days) ONLY when delivery to Telegram/Bale is verified complete.
 */
export function pruneOldBackups({
  backupsRootDir,
  maxAgeDays = 30,
  mdfLdfMaxAgeDays = 2,
  minKeepPerDir = 3,
  minKeepMdfLdf = 0,
  requireMdfLdfBotDelivery = true,
  staleChunkUploadMaxAgeDays = 2,
  dryRun = false,
} = {}) {
  const safeDays = Math.max(7, Math.min(365, Math.floor(Number(maxAgeDays) || 30)));
  const safeMdfDays = Math.max(1, Math.min(365, Math.floor(Number(mdfLdfMaxAgeDays) || 2)));
  const safeChunkDays = Math.max(1, Math.min(30, Math.floor(Number(staleChunkUploadMaxAgeDays) || 2)));
  const safeMinKeep = Math.max(1, Math.min(50, Math.floor(Number(minKeepPerDir) || 3)));
  const safeMinKeepMdf = Math.max(0, Math.min(20, Math.floor(Number(minKeepMdfLdf ?? 0))));
  const result = {
    maxAgeDays: safeDays,
    mdfLdfMaxAgeDays: safeMdfDays,
    minKeepPerDir: safeMinKeep,
    minKeepMdfLdf: safeMinKeepMdf,
    dryRun: Boolean(dryRun),
    deletedCount: 0,
    freedBytes: 0,
    freedMB: 0,
    keptCount: 0,
    mdfLdfDeletedCount: 0,
    mdfLdfFreedBytes: 0,
    mdfLdfFreedMB: 0,
    mdfLdfSkippedUnconfirmedCount: 0,
    staleChunksDeletedCount: 0,
    staleChunksFreedBytes: 0,
    orphanSidecarsDeletedCount: 0,
    deletedFiles: [],
    errors: [],
  };

  if (!backupsRootDir) return result;
  const rootResolved = path.resolve(backupsRootDir);
  if (!fs.existsSync(rootResolved)) return result;

  try {
    const rootStat = fs.lstatSync(rootResolved);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return result;
  } catch {
    return result;
  }

  const nowMs = Date.now();
  const cutoffMs = nowMs - safeDays * 24 * 60 * 60 * 1000;
  const mdfCutoffMs = nowMs - safeMdfDays * 24 * 60 * 60 * 1000;
  const chunkCutoffMs = nowMs - safeChunkDays * 24 * 60 * 60 * 1000;
  const mirrorDirResolved = path.resolve(rootResolved, 'sayan-mirror');
  const targetDirs = collectTargetBackupDirs(rootResolved);

  for (const dirPath of targetDirs) {
    let entries;
    try {
      entries = fs.readdirSync(dirPath);
    } catch (err) {
      result.errors.push(`${path.basename(dirPath)}: ${err?.message || err}`);
      continue;
    }

    const isMirrorDir = dirPath === mirrorDirResolved;
    const regularCandidates = [];
    const mdfCandidates = [];

    for (const name of entries) {
      // Sidecar files (*.meta.json / *.bot-delivery.json) must NEVER count as backup archives
      if (isSidecarMetadataFile(name)) continue;
      if (!hasAllowedBackupExtension(name)) continue;
      // For the root backups/ directory, only target clearly named backup files
      if (
        dirPath === rootResolved &&
        !/^(AutoBackup_|Full_Backup_|Smart_|ERP_|PreAction_|pre_update_)/i.test(name)
      ) {
        continue;
      }

      const fullPath = path.resolve(dirPath, name);
      if (!isStrictlyInside(rootResolved, fullPath)) continue;

      try {
        const lst = fs.lstatSync(fullPath);
        if (lst.isSymbolicLink() || !lst.isFile()) continue;
        const entryObj = {
          fullPath,
          name,
          relPath: path.relative(rootResolved, fullPath),
          size: Number(lst.size || 0),
          mtimeMs: Number(lst.mtimeMs || 0),
        };
        if (isMirrorDir && isMdfLdfBackupFile(name, fullPath)) {
          mdfCandidates.push(entryObj);
        } else {
          regularCandidates.push(entryObj);
        }
      } catch {}
    }

    // 1) Native Sayan MDF+LDF archives: delete after `safeMdfDays` (default 2d) ONLY if bot delivery is verified
    mdfCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = 0; i < mdfCandidates.length; i++) {
      const f = mdfCandidates[i];
      if (i < safeMinKeepMdf || f.mtimeMs >= mdfCutoffMs) {
        result.keptCount += 1;
        continue;
      }

      const botDelivered = !requireMdfLdfBotDelivery || isVerifiedDeliveredToBots(f.fullPath);
      if (!botDelivered) {
        // Keep unconfirmed deliveries safe under the normal 30-day fallback rule (never drop prematurely)
        result.mdfLdfSkippedUnconfirmedCount += 1;
        result.keptCount += 1;
        continue;
      }

      if (!dryRun) {
        try {
          fs.unlinkSync(f.fullPath);
          removePairedSidecars(rootResolved, f.fullPath, result);
        } catch (err) {
          result.errors.push(`${f.relPath}: ${err?.message || err}`);
          result.keptCount += 1;
          continue;
        }
      }

      result.mdfLdfDeletedCount += 1;
      result.mdfLdfFreedBytes += f.size;
      result.deletedCount += 1;
      result.freedBytes += f.size;
      if (result.deletedFiles.length < 100) {
        result.deletedFiles.push(f.relPath);
      }
    }

    // 2) Standard backups: sort newest first; preserve at least `safeMinKeep` newest backups in each folder
    regularCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (let i = 0; i < regularCandidates.length; i++) {
      const f = regularCandidates[i];
      if (i < safeMinKeep || f.mtimeMs >= cutoffMs) {
        result.keptCount += 1;
        continue;
      }

      if (!dryRun) {
        try {
          fs.unlinkSync(f.fullPath);
          if (isMirrorDir) {
            removePairedSidecars(rootResolved, f.fullPath, result);
          }
        } catch (err) {
          result.errors.push(`${f.relPath}: ${err?.message || err}`);
          result.keptCount += 1;
          continue;
        }
      }

      result.deletedCount += 1;
      result.freedBytes += f.size;
      if (result.deletedFiles.length < 100) {
        result.deletedFiles.push(f.relPath);
      }
    }

    // 3) Remove stale orphaned sidecars whose archive is already gone
    if (isMirrorDir) {
      cleanupOrphanSidecarsInDir(rootResolved, dirPath, mdfCutoffMs, dryRun, result);
    }
  }

  // 4) Remove abandoned partial uploads in sayan-mirror/.chunk-uploads/ older than 2 days
  cleanupStaleMirrorChunkUploads(rootResolved, chunkCutoffMs, dryRun, result);

  result.mdfLdfFreedMB = Math.round((result.mdfLdfFreedBytes / (1024 * 1024)) * 100) / 100;
  result.freedMB = Math.round((result.freedBytes / (1024 * 1024)) * 100) / 100;
  return result;
}
