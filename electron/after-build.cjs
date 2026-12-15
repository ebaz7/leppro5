/**
 * electron-builder afterAllArtifactBuild hook
 * Supports both Electron Client Edition and Electron Offline Server Edition.
 */

const fs = require('fs');
const path = require('path');

function copyElectronInstallersToDownloads(artifactPaths = [], editionOverride = '') {
  const ROOT_DIR = path.resolve(__dirname, '..');
  const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');
  const PUBLIC_DOWNLOADS_DIR = path.join(ROOT_DIR, 'public', 'downloads');
  const PKG_PATH = path.join(ROOT_DIR, 'package.json');
  const RELEASE_JSON_PATH = path.join(ROOT_DIR, 'release-version.json');

  let pkgVersion = '1.0.29';
  try {
    if (fs.existsSync(PKG_PATH)) {
      const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
      if (pkg?.version) pkgVersion = String(pkg.version).trim();
    }
  } catch (_) {}

  const candidates = [];
  if (Array.isArray(artifactPaths)) {
    for (const p of artifactPaths) {
      if (
        p &&
        typeof p === 'string' &&
        p.toLowerCase().endsWith('.exe') &&
        !p.toLowerCase().includes('__uninstaller') &&
        fs.existsSync(p)
      ) {
        candidates.push(p);
      }
    }
  }

  const detectEdition = () => {
    if (editionOverride === 'server' || editionOverride === 'client') return editionOverride;
    if (process.env.DLKAM_ELECTRON_EDITION === 'server') return 'server';
    if (candidates.some((p) => path.basename(p).toLowerCase().includes('server'))) return 'server';
    return 'client';
  };
  const edition = detectEdition();
  const RELEASE_DIR = path.join(
    ROOT_DIR,
    edition === 'server' ? 'release-electron-server' : 'release-electron'
  );

  if (candidates.length === 0 && fs.existsSync(RELEASE_DIR)) {
    try {
      for (const f of fs.readdirSync(RELEASE_DIR)) {
        const lower = f.toLowerCase();
        if (lower.endsWith('.exe') && !lower.includes('uninstaller') && !lower.includes('blockmap')) {
          const full = path.join(RELEASE_DIR, f);
          if (fs.statSync(full).isFile()) {
            candidates.push(full);
          }
        }
      }
    } catch (_) {}
  }

  if (candidates.length === 0) {
    console.warn(`[Electron AfterBuild:${edition}] ⚠️ فایل نصبی .exe یافت نشد.`);
    return [];
  }

  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const newestExe = candidates[0];
  const stat = fs.statSync(newestExe);

  [DOWNLOADS_DIR, PUBLIC_DOWNLOADS_DIR].forEach((dir) => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });

  const versionedFileName =
    edition === 'server'
      ? `dlkam-electron-server-setup-v${pkgVersion}.exe`
      : `dlkam-electron-setup-v${pkgVersion}.exe`;
  const targets =
    edition === 'server'
      ? [
          { path: path.join(DOWNLOADS_DIR, versionedFileName), required: true },
          { path: path.join(DOWNLOADS_DIR, 'dlkam-electron-server-setup.exe'), required: false },
          { path: path.join(PUBLIC_DOWNLOADS_DIR, 'dlkam-electron-server-setup.exe'), required: false }
        ]
      : [
          { path: path.join(DOWNLOADS_DIR, versionedFileName), required: true },
          { path: path.join(DOWNLOADS_DIR, `dlkam-electron-client-setup-v${pkgVersion}.exe`), required: false },
          { path: path.join(DOWNLOADS_DIR, 'dlkam-electron-setup.exe'), required: false },
          { path: path.join(PUBLIC_DOWNLOADS_DIR, 'dlkam-electron-setup.exe'), required: false }
        ];

  const cleanPattern =
    edition === 'server'
      ? /^dlkam-electron-server-setup-v[\d.]+\.exe$/i
      : /^dlkam-electron-(client-)?setup-v[\d.]+\.exe$/i;

  try {
    for (const existing of fs.readdirSync(DOWNLOADS_DIR)) {
      const lower = existing.toLowerCase();
      if (
        (lower.includes('.tmp-') && lower.includes('dlkam-electron')) ||
        (cleanPattern.test(lower) &&
          !targets.some((t) => path.basename(t.path).toLowerCase() === lower))
      ) {
        try {
          fs.unlinkSync(path.join(DOWNLOADS_DIR, existing));
        } catch (_) {}
      }
    }
  } catch (_) {}

  const sleepSync = (ms) => {
    try {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    } catch (_) {
      const end = Date.now() + ms;
      while (Date.now() < end) {}
    }
  };

  const isTargetAlreadySynced = (targetPath) => {
    try {
      if (!fs.existsSync(targetPath)) return false;
      const tStat = fs.statSync(targetPath);
      if (!tStat.isFile() || tStat.size !== stat.size) return false;
      const fd = fs.openSync(targetPath, 'r');
      const hdr = Buffer.alloc(2);
      const bytesRead = fs.readSync(fd, hdr, 0, 2, 0);
      fs.closeSync(fd);
      if (bytesRead < 2 || hdr[0] !== 0x4d || hdr[1] !== 0x5a) return false;
      return tStat.mtimeMs >= stat.mtimeMs - 5000;
    } catch (_) {
      return false;
    }
  };

  const copyWithRetry = (src, dest) => {
    if (isTargetAlreadySynced(dest)) return 'already-synced';
    const maxAttempts = 8;
    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const tmpDest = `${dest}.tmp-${process.pid}-${attempt}`;
      try {
        fs.copyFileSync(src, tmpDest);
        try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch (_) {}
        try {
          fs.renameSync(tmpDest, dest);
        } catch (_) {
          try { if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest); } catch (_) {}
          fs.copyFileSync(src, dest);
        }
        return 'copied';
      } catch (err) {
        lastErr = err;
        try { if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest); } catch (_) {}
        const code = err && err.code;
        if ((code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') && attempt < maxAttempts) {
          sleepSync(400 * attempt);
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  };

  for (const target of targets) {
    try {
      copyWithRetry(newestExe, target.path);
    } catch (copyErr) {
      if (target.required) throw copyErr;
      console.warn(`⚠️ [Electron AfterBuild] فایل کمکی ${path.basename(target.path)} رد شد (${copyErr.code || copyErr.message})`);
    }
  }

  try {
    let relData = {};
    if (fs.existsSync(RELEASE_JSON_PATH)) {
      relData = JSON.parse(fs.readFileSync(RELEASE_JSON_PATH, 'utf8'));
    }
    const updatedRel =
      edition === 'server'
        ? {
            ...relData,
            electronServerVersion: pkgVersion,
            electronServerInstallerFileName: versionedFileName,
            electronServerInstallerSize: stat.size,
            electronServerBuiltAt: new Date().toISOString()
          }
        : {
            ...relData,
            electronVersion: pkgVersion,
            electronLatestVersion: pkgVersion,
            electronInstallerFileName: versionedFileName,
            electronInstallerSize: stat.size,
            electronBuiltAt: new Date().toISOString()
          };
    fs.writeFileSync(RELEASE_JSON_PATH, JSON.stringify(updatedRel, null, 2) + '\n', 'utf8');
  } catch (_) {}

  console.log(`✅ [Electron AfterBuild:${edition}] فایل نصبی (${(stat.size / (1024 * 1024)).toFixed(1)} MB) منتشر شد: downloads/${versionedFileName}`);
  return [];
}

module.exports = async function afterAllArtifactBuild(buildResult) {
  const artifacts = buildResult && Array.isArray(buildResult.artifactPaths) ? buildResult.artifactPaths : [];
  return copyElectronInstallersToDownloads(artifacts);
};

module.exports.copyElectronInstallersToDownloads = copyElectronInstallersToDownloads;
