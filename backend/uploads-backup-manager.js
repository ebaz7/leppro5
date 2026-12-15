import fs from 'fs';
import path from 'path';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import { isPathConfined, sanitizeZipRelativePath } from './security-service.js';

export function collectUploadsStats(uploadsDir) {
  const resolvedRoot = path.resolve(uploadsDir);
  if (!fs.existsSync(resolvedRoot)) {
    return {
      exists: false,
      fileCount: 0,
      totalBytes: 0,
      categories: {},
      latestModifiedMs: 0
    };
  }

  let fileCount = 0;
  let totalBytes = 0;
  let latestModifiedMs = 0;
  const categories = {};

  const walk = (currentDir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const fullPath = path.join(currentDir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        walk(fullPath);
      } else if (ent.isFile()) {
        try {
          const st = fs.statSync(fullPath);
          fileCount++;
          totalBytes += st.size || 0;
          if (st.mtimeMs > latestModifiedMs) latestModifiedMs = Math.round(st.mtimeMs);
          const rel = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');
          const topCat = rel.includes('/') ? rel.split('/')[0] : '(ریشه آپلودها)';
          if (!categories[topCat]) {
            categories[topCat] = { count: 0, bytes: 0 };
          }
          categories[topCat].count++;
          categories[topCat].bytes += st.size || 0;
        } catch {}
      }
    }
  };

  walk(resolvedRoot);
  return {
    exists: true,
    fileCount,
    totalBytes,
    categories,
    latestModifiedMs
  };
}

export async function streamUploadsArchiveZip({ uploadsDir, res }) {
  const resolvedRoot = path.resolve(uploadsDir);
  if (!fs.existsSync(resolvedRoot)) {
    fs.mkdirSync(resolvedRoot, { recursive: true });
  }

  const stats = collectUploadsStats(resolvedRoot);
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `Delkam_Uploads_Backup_${ts}.zip`;

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('X-Uploads-File-Count', String(stats.fileCount));
  res.setHeader('X-Uploads-Total-Bytes', String(stats.totalBytes));

  const archive = archiver('zip', { zlib: { level: 6 } });
  return new Promise((resolve, reject) => {
    archive.on('error', (err) => {
      reject(err);
    });
    res.on('finish', () => {
      resolve({ filename, ...stats });
    });
    archive.pipe(res);

    const manifest = {
      scope: 'uploads_only',
      formatVersion: 'delkam-uploads-backup-v1',
      exportedAt: new Date().toISOString(),
      fileCount: stats.fileCount,
      totalBytes: stats.totalBytes,
      categories: stats.categories
    };
    archive.append(JSON.stringify(manifest, null, 2), { name: 'uploads_manifest.json' });
    archive.directory(resolvedRoot, 'uploads');
    archive.finalize();
  });
}

function clearDirectoryContentsSafely(dirPath) {
  const resolvedDir = path.resolve(dirPath);
  if (!fs.existsSync(resolvedDir)) return;
  for (const entry of fs.readdirSync(resolvedDir, { withFileTypes: true })) {
    const child = path.join(resolvedDir, entry.name);
    if (!isPathConfined(resolvedDir, child)) continue;
    fs.rmSync(child, { recursive: true, force: true });
  }
}

export function restoreUploadsFromZipBuffer({
  uploadsDir,
  zipBuffer,
  mode = 'merge'
}) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 4) {
    throw new Error('فایل فشرده (ZIP) پوشه آپلودها نامعتبر یا خالی است.');
  }
  if (zipBuffer[0] !== 0x50 || zipBuffer[1] !== 0x4b) {
    throw new Error('فرمت فایل انتخابی ZIP معتبر نیست.');
  }

  const resolvedRoot = path.resolve(uploadsDir);
  if (!fs.existsSync(resolvedRoot)) {
    fs.mkdirSync(resolvedRoot, { recursive: true });
  }

  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();

  // Reject any Smart/Company DB-only ZIP that actually has zero upload entries unless it only contains uploads
  const fileEntries = entries.filter((e) => !e.isDirectory);
  const candidateEntries = [];

  for (const entry of fileEntries) {
    const rawName = String(entry.entryName || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const lowerBase = path.basename(rawName).toLowerCase();
    // Skip backup metadata files if archive came from a Smart ZIP
    if (
      lowerBase === 'uploads_manifest.json' ||
      lowerBase === 'readme_backup.txt' ||
      lowerBase === 'database.json' ||
      lowerBase.endsWith('.dlk') ||
      (rawName === lowerBase && (lowerBase.startsWith('smart_compact_') || lowerBase.startsWith('smart_snapshot_') || lowerBase.startsWith('smart_postgres_')))
    ) {
      continue;
    }

    let innerRel = rawName;
    if (innerRel.toLowerCase().startsWith('uploads/')) {
      innerRel = innerRel.slice('uploads/'.length);
    }
    const sanitized = sanitizeZipRelativePath(innerRel);
    if (!sanitized) continue;
    if (sanitized.rejectedExtension) {
      candidateEntries.push({ skipped: true, reason: `forbidden_ext:${sanitized.rejectedExtension}`, relPath: sanitized.relPath });
      continue;
    }

    const targetPath = path.resolve(resolvedRoot, sanitized.relPath);
    if (!isPathConfined(resolvedRoot, targetPath) || targetPath === resolvedRoot) {
      candidateEntries.push({ skipped: true, reason: 'path_escape', relPath: sanitized.relPath });
      continue;
    }

    candidateEntries.push({
      skipped: false,
      relPath: sanitized.relPath,
      targetPath,
      entry
    });
  }

  const validCount = candidateEntries.filter((c) => !c.skipped).length;
  if (validCount === 0) {
    throw new Error('هیچ فایل قابل بازگردانی در این آرشیو برای پوشه آپلودها یافت نشد.');
  }

  const cleanMode = mode === 'replace' ? 'replace' : 'merge';
  if (cleanMode === 'replace') {
    clearDirectoryContentsSafely(resolvedRoot);
  }

  let filesRestored = 0;
  let filesSkipped = 0;
  let totalBytes = 0;

  for (const item of candidateEntries) {
    if (item.skipped) {
      filesSkipped++;
      continue;
    }
    fs.mkdirSync(path.dirname(item.targetPath), { recursive: true });
    const data = item.entry.getData();
    fs.writeFileSync(item.targetPath, data);
    filesRestored++;
    totalBytes += data.length;
  }

  return {
    success: true,
    mode: cleanMode,
    filesRestored,
    filesSkipped,
    totalBytes,
    stats: collectUploadsStats(resolvedRoot)
  };
}

export function restoreUploadsFromRelativeFiles({
  uploadsDir,
  files = [],
  mode = 'merge',
  clearBeforeRestore = false
}) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('فایلی برای بازگردانی ارسال نشده است.');
  }
  const resolvedRoot = path.resolve(uploadsDir);
  if (!fs.existsSync(resolvedRoot)) {
    fs.mkdirSync(resolvedRoot, { recursive: true });
  }

  if (mode === 'replace' && clearBeforeRestore) {
    clearDirectoryContentsSafely(resolvedRoot);
  }

  let filesRestored = 0;
  let filesSkipped = 0;
  let totalBytes = 0;

  for (const f of files) {
    if (!f || !f.relativePath || !f.base64Data) {
      filesSkipped++;
      continue;
    }
    let rel = String(f.relativePath).replace(/\\/g, '/').replace(/^\/+/, '');
    // Strip selected top-level folder prefix if user picked ".../uploads/..." via folder picker
    const idxUploads = rel.toLowerCase().indexOf('uploads/');
    if (idxUploads >= 0) {
      rel = rel.slice(idxUploads + 'uploads/'.length);
    }
    const sanitized = sanitizeZipRelativePath(rel);
    if (!sanitized || sanitized.rejectedExtension) {
      filesSkipped++;
      continue;
    }
    const targetPath = path.resolve(resolvedRoot, sanitized.relPath);
    if (!isPathConfined(resolvedRoot, targetPath) || targetPath === resolvedRoot) {
      filesSkipped++;
      continue;
    }
    const base64Clean = String(f.base64Data).replace(/^data:.*;base64,/, '');
    const buf = Buffer.from(base64Clean, 'base64');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, buf);
    filesRestored++;
    totalBytes += buf.length;
  }

  return {
    success: true,
    mode: mode === 'replace' ? 'replace' : 'merge',
    filesRestored,
    filesSkipped,
    totalBytes,
    stats: collectUploadsStats(resolvedRoot)
  };
}

export function restoreUploadsFromLocalFolder({
  uploadsDir,
  sourceFolder,
  mode = 'merge'
}) {
  const resolvedSource = path.resolve(String(sourceFolder || ''));
  if (!resolvedSource || !fs.existsSync(resolvedSource) || !fs.statSync(resolvedSource).isDirectory()) {
    throw new Error('پوشه مبدا انتخاب‌شده وجود ندارد یا معتبر نیست.');
  }

  const resolvedRoot = path.resolve(uploadsDir);
  if (resolvedSource === resolvedRoot) {
    throw new Error('پوشه مبدا و پوشه فعلی آپلودها یکسان هستند.');
  }
  if (!fs.existsSync(resolvedRoot)) {
    fs.mkdirSync(resolvedRoot, { recursive: true });
  }

  const cleanMode = mode === 'replace' ? 'replace' : 'merge';
  if (cleanMode === 'replace') {
    clearDirectoryContentsSafely(resolvedRoot);
  }

  let filesRestored = 0;
  let filesSkipped = 0;
  let totalBytes = 0;

  const copyWalk = (curDir) => {
    for (const ent of fs.readdirSync(curDir, { withFileTypes: true })) {
      if (ent.isSymbolicLink()) continue;
      const srcPath = path.join(curDir, ent.name);
      if (ent.isDirectory()) {
        copyWalk(srcPath);
      } else if (ent.isFile()) {
        const relRaw = path.relative(resolvedSource, srcPath).replace(/\\/g, '/');
        const sanitized = sanitizeZipRelativePath(relRaw);
        if (!sanitized || sanitized.rejectedExtension) {
          filesSkipped++;
          continue;
        }
        const targetPath = path.resolve(resolvedRoot, sanitized.relPath);
        if (!isPathConfined(resolvedRoot, targetPath) || targetPath === resolvedRoot) {
          filesSkipped++;
          continue;
        }
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.copyFileSync(srcPath, targetPath);
        const st = fs.statSync(targetPath);
        filesRestored++;
        totalBytes += st.size || 0;
      }
    }
  };

  copyWalk(resolvedSource);

  return {
    success: true,
    mode: cleanMode,
    filesRestored,
    filesSkipped,
    totalBytes,
    stats: collectUploadsStats(resolvedRoot)
  };
}
