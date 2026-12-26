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

/**
 * Safely deletes backup archive files older than `maxAgeDays` strictly inside `backupsRootDir`,
 * always keeping at least the newest `minKeepPerDir` files in each backup directory.
 */
export function pruneOldBackups({
  backupsRootDir,
  maxAgeDays = 30,
  minKeepPerDir = 3,
  dryRun = false,
} = {}) {
  const safeDays = Math.max(7, Math.min(365, Math.floor(Number(maxAgeDays) || 30)));
  const safeMinKeep = Math.max(1, Math.min(50, Math.floor(Number(minKeepPerDir) || 3)));
  const result = {
    maxAgeDays: safeDays,
    minKeepPerDir: safeMinKeep,
    dryRun: Boolean(dryRun),
    deletedCount: 0,
    freedBytes: 0,
    freedMB: 0,
    keptCount: 0,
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

  const cutoffMs = Date.now() - safeDays * 24 * 60 * 60 * 1000;
  const targetDirs = collectTargetBackupDirs(rootResolved);

  for (const dirPath of targetDirs) {
    let entries;
    try {
      entries = fs.readdirSync(dirPath);
    } catch (err) {
      result.errors.push(`${path.basename(dirPath)}: ${err?.message || err}`);
      continue;
    }

    const candidates = [];
    for (const name of entries) {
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
        candidates.push({
          fullPath,
          relPath: path.relative(rootResolved, fullPath),
          size: Number(lst.size || 0),
          mtimeMs: Number(lst.mtimeMs || 0),
        });
      } catch {}
    }

    // Sort newest first; always preserve at least `safeMinKeep` newest backups in each folder
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (let i = 0; i < candidates.length; i++) {
      const f = candidates[i];
      if (i < safeMinKeep || f.mtimeMs >= cutoffMs) {
        result.keptCount += 1;
        continue;
      }

      if (!dryRun) {
        try {
          fs.unlinkSync(f.fullPath);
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
  }

  result.freedMB = Math.round((result.freedBytes / (1024 * 1024)) * 100) / 100;
  return result;
}
