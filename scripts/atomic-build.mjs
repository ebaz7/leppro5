import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { spawn } from 'child_process';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const STAGING_DIR = path.join(ROOT_DIR, 'dist-staging');
const VITE_BIN = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');

// Retain previously built hashed assets for 72h (up to 350 files) so open tabs,
// mobile PWAs, and CDN-cached index.html never hit 404 "Failed to fetch dynamically imported module"
const PREVIOUS_ASSET_RETENTION_MS = 72 * 60 * 60 * 1000;
const MAX_RETAINED_LEGACY_ASSETS = 350;

function safeRemoveDir(targetDir) {
  if (!fs.existsSync(targetDir)) return;
  try {
    fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (_) {}
}

function cleanupOldDistDirs() {
  try {
    for (const entry of fs.readdirSync(ROOT_DIR)) {
      if (entry.startsWith('dist-old-')) {
        safeRemoveDir(path.join(ROOT_DIR, entry));
      }
    }
  } catch (_) {}
}

/**
 * Pre-compress built JS/CSS assets into .gz sidecar files at build time
 * so Express can serve them at disk speed with 0% runtime CPU overhead.
 */
function precompressAssets(assetsDir) {
  if (!fs.existsSync(assetsDir)) return 0;
  let compressedCount = 0;
  try {
    const entries = fs.readdirSync(assetsDir);
    for (const name of entries) {
      if (!/\.(js|mjs|css|svg)$/i.test(name)) continue;
      const fullPath = path.join(assetsDir, name);
      const gzPath = `${fullPath}.gz`;
      if (fs.existsSync(gzPath)) continue;
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size < 4096) continue;
        const raw = fs.readFileSync(fullPath);
        const gz = zlib.gzipSync(raw, { level: 6 });
        if (gz.length < raw.length * 0.95) {
          fs.writeFileSync(gzPath, gz);
          compressedCount++;
        }
      } catch (_) {}
    }
  } catch (_) {}
  return compressedCount;
}

/**
 * Carry over non-conflicting content-hashed assets from the previous live dist/assets
 * into staging/assets before atomic swap (skew protection for active clients & CDNs).
 */
function preservePreviousHashedAssets(currentDistDir, stagingDir) {
  const prevAssetsDir = path.join(currentDistDir, 'assets');
  const nextAssetsDir = path.join(stagingDir, 'assets');
  if (!fs.existsSync(prevAssetsDir) || !fs.existsSync(nextAssetsDir)) return 0;

  let preserved = 0;
  try {
    const now = Date.now();
    const nextNames = new Set(fs.readdirSync(nextAssetsDir));
    const candidates = [];

    for (const name of fs.readdirSync(prevAssetsDir)) {
      if (nextNames.has(name)) continue;
      if (!/\.(js|mjs|css|map|js\.gz|mjs\.gz|css\.gz|woff2?)$/i.test(name)) continue;
      const srcPath = path.join(prevAssetsDir, name);
      try {
        const stat = fs.statSync(srcPath);
        if (!stat.isFile()) continue;
        if (now - stat.mtimeMs > PREVIOUS_ASSET_RETENTION_MS) continue;
        candidates.push({ name, srcPath, mtimeMs: stat.mtimeMs });
      } catch (_) {}
    }

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const keepList = candidates.slice(0, MAX_RETAINED_LEGACY_ASSETS);

    for (const item of keepList) {
      const destPath = path.join(nextAssetsDir, item.name);
      try {
        fs.copyFileSync(item.srcPath, destPath);
        fs.utimesSync(destPath, new Date(item.mtimeMs), new Date(item.mtimeMs));
        preserved++;
      } catch (_) {}
    }
  } catch (_) {}
  return preserved;
}

function getFreeDiskMB(targetDir) {
  try {
    if (typeof fs.statfsSync !== 'function') return null;
    const stats = fs.statfsSync(targetDir);
    return Math.floor((Number(stats.bavail) * Number(stats.bsize)) / (1024 * 1024));
  } catch (_) {
    return null;
  }
}

export function swapStagingIntoDist(stagingDir = STAGING_DIR, distDir = DIST_DIR) {
  const stagingIndex = path.join(stagingDir, 'index.html');
  if (!fs.existsSync(stagingIndex)) {
    throw new Error(`Staging build incomplete: missing ${stagingIndex}`);
  }

  const freeMB = getFreeDiskMB(path.dirname(distDir));
  if (freeMB !== null && freeMB < 250) {
    throw new Error(`Low disk space (${freeMB} MB free). Free up disk space first (minimum 250 MB required) — build swap aborted to protect existing files and database.`);
  }
  const lowDisk = freeMB !== null && freeMB < 350;
  if (freeMB !== null && freeMB < 500) {
    console.warn(`⚠️ Low free disk space (${freeMB} MB) — clean old backups in backups/postgres/ or old installers in downloads/ soon.`);
  }

  const gzCount = precompressAssets(path.join(stagingDir, 'assets'));
  const preservedCount = lowDisk ? 0 : preservePreviousHashedAssets(distDir, stagingDir);
  if (lowDisk) {
    console.warn(`⚠️ Skipping legacy hashed asset retention (${freeMB} MB free) to prevent ENOSPC.`);
  } else if (gzCount > 0 || preservedCount > 0) {
    console.log(`📦 Build optimization: pre-compressed ${gzCount} assets (.gz), retained ${preservedCount} previous hashed chunks for zero-downtime clients.`);
  }

  const backupDir = path.join(path.dirname(distDir), `dist-old-${Date.now()}`);
  let movedOld = false;

  try {
    if (fs.existsSync(distDir)) {
      fs.renameSync(distDir, backupDir);
      movedOld = true;
    }
    fs.renameSync(stagingDir, distDir);
    if (movedOld) {
      safeRemoveDir(backupDir);
    }
    return { mode: 'atomic-rename', gzCount, preservedCount };
  } catch (renameErr) {
    // Rollback if old dist was moved away but staging rename failed
    if (movedOld && !fs.existsSync(distDir) && fs.existsSync(backupDir)) {
      try {
        fs.renameSync(backupDir, distDir);
      } catch (_) {}
    }

    // Windows fallback if an external process holds a lock on dist/:
    // Copy new files over dist/ (keeping live service uninterrupted) and clean staging
    try {
      fs.cpSync(stagingDir, distDir, { recursive: true, force: true });
      safeRemoveDir(stagingDir);
      return { mode: 'copy-fallback', warning: renameErr?.message, gzCount, preservedCount };
    } catch (cpErr) {
      throw cpErr;
    }
  }
}

function main() {
  cleanupOldDistDirs();
  safeRemoveDir(STAGING_DIR);

  const totalMB = Math.round(os.totalmem() / (1024 * 1024));
  const freeMB = Math.round(os.freemem() / (1024 * 1024));
  const existingNodeOpts = String(process.env.NODE_OPTIONS || '');
  const hasHeapFlag = /--max-old-space-size=\d+/.test(existingNodeOpts);
  // Keep headroom for the Go-based esbuild process & live Blue-Green services on busy Windows servers
  const targetHeapMB = Number(process.env.VITE_BUILD_MAX_HEAP_MB) || (
    freeMB < 1000
      ? 1536
      : freeMB < 1800
      ? 2048
      : totalMB <= 4608
      ? 2048
      : 3072
  );
  const lowRamBuild = freeMB < 2200 || totalMB <= 4608;
  const stallTimeoutMs = Math.max(60000, Number(process.env.VITE_BUILD_STALL_TIMEOUT_MS) || 300000);
  const maxTimeoutMs = Math.max(stallTimeoutMs, Number(process.env.VITE_BUILD_TIMEOUT_MS) || 1500000);

  if (freeMB < 1800) {
    console.warn(`⚠️ Low free RAM (${freeMB} MB free / ${totalMB} MB total). Running Vite with heap=${targetHeapMB}MB, GOGC=30, GOMAXPROCS=1 to protect esbuild.`);
  }

  const extraArgs = process.argv.slice(2);
  const nodeArgs = [];
  if (!hasHeapFlag) {
    nodeArgs.push(`--max-old-space-size=${targetHeapMB}`);
  }
  nodeArgs.push(VITE_BIN, 'build', '--outDir', 'dist-staging', '--emptyOutDir', ...extraArgs);

  const childEnv = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || 'production',
    UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || '2',
    GOMAXPROCS: process.env.GOMAXPROCS || (lowRamBuild ? '1' : '2'),
    GOGC: process.env.GOGC || (lowRamBuild ? '30' : '50'),
  };

  console.log(`⚡ Starting zero-downtime staging Vite build (live dist/ stays online | heap=${hasHeapFlag ? 'env' : `${targetHeapMB}MB`} | free=${freeMB}MB | esbuild-procs=${childEnv.GOMAXPROCS} | gogc=${childEnv.GOGC})...`);
  const startedAt = Date.now();
  let lastActivityAt = startedAt;
  let timedOut = false;
  let timeoutReason = '';
  let aborted = false;

  const child = spawn(process.execPath, nodeArgs, {
    cwd: ROOT_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
  });

  if (child.stdout) {
    child.stdout.on('data', (chunk) => {
      lastActivityAt = Date.now();
      process.stdout.write(chunk);
    });
  }
  if (child.stderr) {
    child.stderr.on('data', (chunk) => {
      lastActivityAt = Date.now();
      process.stderr.write(chunk);
    });
  }

  const killChildSafely = () => {
    try {
      if (child.pid) child.kill('SIGTERM');
    } catch (_) {}
    setTimeout(() => {
      try {
        if (child.exitCode === null && child.pid) child.kill('SIGKILL');
      } catch (_) {}
    }, 3000).unref?.();
  };

  const heartbeatTimer = setInterval(() => {
    const now = Date.now();
    const elapsedSec = Math.round((now - startedAt) / 1000);
    const idleSec = Math.round((now - lastActivityAt) / 1000);
    const curFreeMB = Math.round(os.freemem() / (1024 * 1024));
    console.log(`\n⏳ [build] still working... ${elapsedSec}s elapsed (last output ${idleSec}s ago) | free RAM: ${curFreeMB} MB / ${totalMB} MB`);

    if (!timedOut && !aborted) {
      if (now - lastActivityAt >= stallTimeoutMs) {
        timedOut = true;
        timeoutReason = `stall timeout (${Math.round(stallTimeoutMs / 1000)}s with no output)`;
        console.error(`❌ [build] Watchdog ${timeoutReason} reached — stopping stuck Vite process. Live dist/ is untouched.`);
        killChildSafely();
      } else if (now - startedAt >= maxTimeoutMs) {
        timedOut = true;
        timeoutReason = `max timeout (${Math.round(maxTimeoutMs / 1000)}s)`;
        console.error(`❌ [build] Watchdog ${timeoutReason} reached — stopping Vite process. Live dist/ is untouched.`);
        killChildSafely();
      }
    }
  }, 15000);
  heartbeatTimer.unref?.();

  const onSignal = () => {
    if (aborted) return;
    aborted = true;
    console.warn('\n⚠️ [build] Cancelled by user — cleaning dist-staging (live dist/ stays untouched)...');
    killChildSafely();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  child.on('error', (err) => {
    clearInterval(heartbeatTimer);
    safeRemoveDir(STAGING_DIR);
    console.error('❌ [build] Failed to start Vite:', err?.message || err);
    process.exit(1);
  });

  child.on('close', (code) => {
    clearInterval(heartbeatTimer);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);

    if (aborted || timedOut || code !== 0) {
      safeRemoveDir(STAGING_DIR);
      process.exit(aborted ? 130 : timedOut ? 124 : (code || 1));
    }

    const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
    try {
      const swapResult = swapStagingIntoDist(STAGING_DIR, DIST_DIR);
      cleanupOldDistDirs();
      console.log(`✅ Atomic dist swap complete in ${elapsedSec}s (${swapResult.mode}).`);
    } catch (swapErr) {
      console.error('❌ [build] Staging swap failed (live dist/ preserved):', swapErr?.message || swapErr);
      process.exit(1);
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  main();
}

