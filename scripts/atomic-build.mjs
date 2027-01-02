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

const V8_OOM_PATTERN = /Reached heap limit|JavaScript heap out of memory|Allocation failed - JavaScript heap|ERR_WORKER_OUT_OF_MEMORY/i;
const ESBUILD_OOM_PATTERN = /\[vite:esbuild-transpile\]\s*The service was stopped|esbuild[\s\S]{0,120}The service was stopped|runtime:\s*out of memory|fatal error:\s*out of memory/i;
const MAX_OUTPUT_TAIL_CHARS = 16384;

function stripHeapFlagsFromNodeOptions(rawOpts) {
  return String(rawOpts || '')
    .replace(/--max-old-space-size=\d+/gi, '')
    .replace(/--max-semi-space-size=\d+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function computeInitialHeapMB(totalMB, existingNodeOpts) {
  const envHeapOverride = Number(process.env.VITE_BUILD_MAX_HEAP_MB) || 0;
  if (envHeapOverride >= 1024) return Math.round(envHeapOverride);

  const matchEnvHeap = String(existingNodeOpts || '').match(/--max-old-space-size=(\d+)/i);
  const envNodeOptsHeap = matchEnvHeap ? Number(matchEnvHeap[1]) : 0;

  // This codebase transforms 3500+ modules plus heavy vendor bundles (ExcelJS, XLSX, PDF, DOCX, Recharts, Quill).
  // Capping V8 at 1536MB reliably causes fatal OOM during Rollup renderChunk right after modules transform.
  const recommendedHeapMB = totalMB >= 10240
    ? 4096
    : totalMB >= 6144
    ? 3584
    : totalMB >= 3072
    ? 2560
    : 2048;

  // Preserve an explicit caller NODE_OPTIONS heap only if it is at least the safe floor.
  if (envNodeOptsHeap >= recommendedHeapMB) {
    return envNodeOptsHeap;
  }
  return recommendedHeapMB;
}

function main() {
  cleanupOldDistDirs();
  safeRemoveDir(STAGING_DIR);

  const totalMB = Math.round(os.totalmem() / (1024 * 1024));
  const freeMB = Math.round(os.freemem() / (1024 * 1024));
  const existingNodeOpts = String(process.env.NODE_OPTIONS || '');
  const sanitizedNodeOpts = stripHeapFlagsFromNodeOptions(existingNodeOpts);
  const initialHeapMB = computeInitialHeapMB(totalMB, existingNodeOpts);
  const lowRamBuild = freeMB < 2200 || totalMB <= 5120;
  const stallTimeoutMs = Math.max(60000, Number(process.env.VITE_BUILD_STALL_TIMEOUT_MS) || 300000);
  const maxTimeoutMs = Math.max(stallTimeoutMs, Number(process.env.VITE_BUILD_TIMEOUT_MS) || 1500000);
  const extraArgs = process.argv.slice(2);

  if (freeMB < 1800) {
    console.warn(`⚠️ Low free RAM (${freeMB} MB free / ${totalMB} MB total). Running Vite with heap=${initialHeapMB}MB, low-ram mode, GOGC=25, GOMAXPROCS=1 so Rollup won't OOM at 1536MB (live dist/ stays online).`);
  }

  let aborted = false;
  let activeChild = null;
  const overallStartedAt = Date.now();

  const killChildSafely = (child) => {
    if (!child) return;
    try {
      if (child.pid) child.kill('SIGTERM');
    } catch (_) {}
    setTimeout(() => {
      try {
        if (child.exitCode === null && child.pid) child.kill('SIGKILL');
      } catch (_) {}
    }, 3000).unref?.();
  };

  const onSignal = () => {
    if (aborted) return;
    aborted = true;
    console.warn('\n⚠️ [build] Cancelled by user — cleaning dist-staging (live dist/ stays untouched)...');
    killChildSafely(activeChild);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const runViteAttempt = (opts) => new Promise((resolve) => {
    safeRemoveDir(STAGING_DIR);

    const nodeArgs = [`--max-old-space-size=${opts.heapMB}`];
    if (opts.semiSpaceMB) {
      nodeArgs.push(`--max-semi-space-size=${opts.semiSpaceMB}`);
    }
    nodeArgs.push(VITE_BIN, 'build', '--outDir', 'dist-staging', '--emptyOutDir', ...extraArgs);

    const childEnv = {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV || 'production',
      UV_THREADPOOL_SIZE: String(opts.uvThreadPoolSize),
      GOMAXPROCS: String(opts.goMaxProcs),
      GOGC: String(opts.goGc),
      VITE_BUILD_LOW_RAM: opts.lowRam ? '1' : '0',
    };
    if (sanitizedNodeOpts) {
      childEnv.NODE_OPTIONS = sanitizedNodeOpts;
    } else {
      delete childEnv.NODE_OPTIONS;
    }

    const attemptFreeMB = Math.round(os.freemem() / (1024 * 1024));
    const label = opts.attempt > 1 ? `retry #${opts.attempt - 1} (${opts.reason})` : 'initial';
    console.log(`⚡ Starting zero-downtime staging Vite build [${label}] (live dist/ stays online | heap=${opts.heapMB}MB | free=${attemptFreeMB}MB | esbuild-procs=${childEnv.GOMAXPROCS} | gogc=${childEnv.GOGC} | low-ram=${childEnv.VITE_BUILD_LOW_RAM})...`);

    const startedAt = Date.now();
    let lastActivityAt = startedAt;
    let timedOut = false;
    let outputTail = '';

    const appendTail = (chunk) => {
      outputTail += chunk.toString('utf8');
      if (outputTail.length > MAX_OUTPUT_TAIL_CHARS) {
        outputTail = outputTail.slice(-MAX_OUTPUT_TAIL_CHARS);
      }
    };

    const child = spawn(process.execPath, nodeArgs, {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    });
    activeChild = child;

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        lastActivityAt = Date.now();
        appendTail(chunk);
        process.stdout.write(chunk);
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        lastActivityAt = Date.now();
        appendTail(chunk);
        process.stderr.write(chunk);
      });
    }

    const heartbeatTimer = setInterval(() => {
      const now = Date.now();
      const elapsedSec = Math.round((now - startedAt) / 1000);
      const idleSec = Math.round((now - lastActivityAt) / 1000);
      const curFreeMB = Math.round(os.freemem() / (1024 * 1024));
      console.log(`\n⏳ [build] still working... ${elapsedSec}s elapsed (last output ${idleSec}s ago) | free RAM: ${curFreeMB} MB / ${totalMB} MB`);

      if (!timedOut && !aborted) {
        if (now - lastActivityAt >= stallTimeoutMs) {
          timedOut = true;
          console.error(`❌ [build] Watchdog stall timeout (${Math.round(stallTimeoutMs / 1000)}s with no output) reached — stopping stuck Vite process. Live dist/ is untouched.`);
          killChildSafely(child);
        } else if (now - startedAt >= maxTimeoutMs) {
          timedOut = true;
          console.error(`❌ [build] Watchdog max timeout (${Math.round(maxTimeoutMs / 1000)}s) reached — stopping Vite process. Live dist/ is untouched.`);
          killChildSafely(child);
        }
      }
    }, 15000);
    heartbeatTimer.unref?.();

    child.on('error', (err) => {
      clearInterval(heartbeatTimer);
      activeChild = null;
      safeRemoveDir(STAGING_DIR);
      console.error('❌ [build] Failed to start Vite:', err?.message || err);
      resolve({ code: 1, timedOut: false, outputTail, startError: true });
    });

    child.on('close', (code) => {
      clearInterval(heartbeatTimer);
      activeChild = null;
      resolve({ code: code ?? 1, timedOut, outputTail, startError: false });
    });
  });

  (async () => {
    let result = await runViteAttempt({
      attempt: 1,
      heapMB: initialHeapMB,
      semiSpaceMB: lowRamBuild ? 32 : 0,
      lowRam: lowRamBuild,
      uvThreadPoolSize: process.env.UV_THREADPOOL_SIZE || (lowRamBuild ? '1' : '2'),
      goMaxProcs: process.env.GOMAXPROCS || (lowRamBuild ? '1' : '2'),
      goGc: process.env.GOGC || (lowRamBuild ? '25' : '50'),
    });

    if (!aborted && !result.timedOut && !result.startError && result.code !== 0) {
      const isV8Oom = V8_OOM_PATTERN.test(result.outputTail);
      const isEsbuildOom = ESBUILD_OOM_PATTERN.test(result.outputTail);

      if (isV8Oom || isEsbuildOom) {
        await new Promise((r) => setTimeout(r, 2000));
        if (!aborted) {
          const retryHeapMB = isV8Oom
            ? Math.min(6144, Math.max(initialHeapMB + 1024, 3584))
            : Math.max(2560, Math.min(initialHeapMB, 3072));
          const retryReason = isV8Oom ? 'V8 heap OOM recovery' : 'esbuild memory recovery';
          console.warn(`\n⚠️ [build] Detected ${isV8Oom ? 'Node/V8 JavaScript heap out of memory' : 'esbuild process crash / memory pressure'}. Retrying once automatically with heap=${retryHeapMB}MB, GOMAXPROCS=1, GOGC=${isV8Oom ? 20 : 15}, low-ram=1 (live dist/ stays online)...`);

          result = await runViteAttempt({
            attempt: 2,
            reason: retryReason,
            heapMB: retryHeapMB,
            semiSpaceMB: 32,
            lowRam: true,
            uvThreadPoolSize: '1',
            goMaxProcs: '1',
            goGc: isV8Oom ? '20' : '15',
          });
        }
      }
    }

    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);

    if (aborted || result.timedOut || result.code !== 0) {
      safeRemoveDir(STAGING_DIR);
      if (!aborted && !result.timedOut && (V8_OOM_PATTERN.test(result.outputTail) || ESBUILD_OOM_PATTERN.test(result.outputTail))) {
        console.error('💡 [build] Tip: ensure Windows virtual memory (pagefile) is enabled, close unused heavy apps, or run with a higher heap (e.g. set VITE_BUILD_MAX_HEAP_MB=4096 && npm run build). Live dist/ was NOT modified.');
      }
      process.exit(aborted ? 130 : result.timedOut ? 124 : (result.code || 1));
    }

    const elapsedSec = Math.round((Date.now() - overallStartedAt) / 1000);
    try {
      const swapResult = swapStagingIntoDist(STAGING_DIR, DIST_DIR);
      cleanupOldDistDirs();
      console.log(`✅ Atomic dist swap complete in ${elapsedSec}s (${swapResult.mode}).`);
    } catch (swapErr) {
      console.error('❌ [build] Staging swap failed (live dist/ preserved):', swapErr?.message || swapErr);
      process.exit(1);
    }
  })();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  main();
}

