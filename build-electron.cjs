/**
 * Automated Electron Windows Installer Builder & Publisher
 * Usage:
 *   npm run build:electron              -> Client Edition (.exe)
 *   npm run build:electron:server       -> Offline Server Edition (.exe with backend + offline fonts + PostgreSQL)
 *   npm run build:electron:exact        -> Client Edition without version bump
 *   node build-electron.cjs --edition=server --no-bump
 */

const fs = require('fs');
const path = require('path');
const { execSync, execFileSync } = require('child_process');
const { generateAllIcons, refreshWindowsIconCache } = require('./setup-assets.cjs');
const { syncBuildVersion } = require('./setup-build-version.cjs');
const { copyElectronInstallersToDownloads } = require('./electron/after-build.cjs');
const { verifyOfflineAssets } = require('./scripts/prepare-offline-electron-server.cjs');

const ROOT_DIR = __dirname;

function delegateElectronToActiveBlueGreenSlotIfNeeded() {
  if (process.env.DLKAM_BG_SLOT_DELEGATED === '1' || process.argv.includes('--current-dir')) {
    return;
  }
  try {
    const resolvedCur = path.resolve(ROOT_DIR);
    const parentDir = path.dirname(resolvedCur);
    const folderName = path.basename(resolvedCur);
    const slotMatch = folderName.match(/^(.+)-(blue|green)$/i);

    let baseDir = null;
    if (fs.existsSync(path.join(resolvedCur, 'bg-state.json'))) {
      baseDir = resolvedCur;
    } else if (slotMatch) {
      const candidateBase = path.join(parentDir, slotMatch[1]);
      if (fs.existsSync(path.join(candidateBase, 'bg-state.json'))) {
        baseDir = candidateBase;
      }
    }
    if (!baseDir) return;

    const rawState = fs.readFileSync(path.join(baseDir, 'bg-state.json'), 'utf8').replace(/^\uFEFF/, '');
    const state = JSON.parse(rawState);
    const activeSlot = String(state?.activeSlot || '').trim().toLowerCase();
    if (activeSlot !== 'blue' && activeSlot !== 'green') return;

    const activeSlotDir = path.join(path.dirname(baseDir), `${path.basename(baseDir)}-${activeSlot}`);
    const slotScript = path.join(activeSlotDir, 'build-electron.cjs');
    if (path.resolve(activeSlotDir) === resolvedCur || !fs.existsSync(slotScript)) return;

    console.log('====================================================================');
    console.log(`[BLUE-GREEN] Active live slot is ${activeSlot.toUpperCase()}: ${activeSlotDir}`);
    console.log('[BLUE-GREEN] Automatically building Electron installer from active slot.');
    console.log('             (Pass --current-dir to force building in the current folder.)');
    console.log('====================================================================\n');

    execFileSync(process.execPath, [slotScript, ...process.argv.slice(2)], {
      cwd: activeSlotDir,
      stdio: 'inherit',
      env: { ...process.env, DLKAM_BG_SLOT_DELEGATED: '1' }
    });
    process.exit(0);
  } catch (err) {
    if (typeof err?.status === 'number') process.exit(err.status);
  }
}

function runCommand(command, extraEnv = {}) {
  console.log(`\n⏳ Running: ${command}`);
  execSync(command, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_OPTIONS: '--max-old-space-size=4096',
      TEMP: path.join(ROOT_DIR, '.temp'),
      TMP: path.join(ROOT_DIR, '.temp'),
      TMPDIR: path.join(ROOT_DIR, '.temp'),
      XDG_CACHE_HOME: path.join(ROOT_DIR, '.cache'),
      ELECTRON_CACHE: path.join(ROOT_DIR, '.electron_cache'),
      ELECTRON_BUILDER_CACHE: path.join(ROOT_DIR, '.electron_builder_cache'),
      ...extraEnv
    }
  });
}

async function buildAndPublishElectron() {
  delegateElectronToActiveBlueGreenSlotIfNeeded();
  const args = process.argv.slice(2).filter((a) => a !== '--release' && a !== '--current-dir');
  const editionArg = args.find((a) => a.startsWith('--edition=')) || '';
  const edition =
    editionArg.split('=')[1] === 'server' || args.includes('--server')
      ? 'server'
      : 'client';

  console.log('====================================================================');
  console.log(
    edition === 'server'
      ? '🚀 شروع فرآیند ساخت و انتشار «سرور آفلاین ویندوز» (Electron Server Edition)'
      : '🚀 شروع فرآیند ساخت و انتشار «کلاینت ویندوز» (Electron Client Edition)'
  );
  console.log(`[SOURCE] Directory: ${ROOT_DIR}`);
  console.log('====================================================================');

  const noBump = args.includes('--no-bump') || args.includes('--same-version');
  const explicitVersion = args.find((a) => !a.startsWith('-'));

  const verInfo = syncBuildVersion({
    bump: !noBump && !explicitVersion,
    explicitVersion,
    platform: 'electron'
  });
  console.log(`✅ نسخه ثبت شد: v${verInfo.version} (${edition})`);

  if (edition === 'server') {
    const preflight = verifyOfflineAssets();
    if (!preflight.postgresBinariesReady) {
      console.warn('⚠️ توجه: پوشه electron/vendor/postgres-win-x64/bin هنوز پر نشده است؛ سرور آفلاین بدون باینری PostgreSQL داخلی با حالت fallback ساخته می‌شود.');
    }
  }

  ['.temp', '.cache', '.electron_cache', '.electron_builder_cache'].forEach((dirName) => {
    const dirPath = path.join(ROOT_DIR, dirName);
    if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
    const cjsPkgPath = path.join(dirPath, 'package.json');
    try {
      let needsWrite = !fs.existsSync(cjsPkgPath);
      if (!needsWrite) {
        const parsed = JSON.parse(fs.readFileSync(cjsPkgPath, 'utf8'));
        if (parsed?.type !== 'commonjs') needsWrite = true;
      }
      if (needsWrite) {
        fs.writeFileSync(cjsPkgPath, JSON.stringify({ type: 'commonjs' }, null, 2) + '\n', 'utf8');
      }
    } catch (_) {
      fs.writeFileSync(cjsPkgPath, JSON.stringify({ type: 'commonjs' }, null, 2) + '\n', 'utf8');
    }
  });

  await generateAllIcons();

  console.log('\n📦 مرحله ۱: ساخت فایل‌های وب و فونت‌های آفلاین (Vite Build)...');
  runCommand('npm run build');

  const distDownloadsDir = path.join(ROOT_DIR, 'dist', 'downloads');
  if (fs.existsSync(distDownloadsDir)) {
    fs.rmSync(distDownloadsDir, { recursive: true, force: true });
  }
  const distAiStudioDir = path.join(ROOT_DIR, 'dist', 'assets', 'aistudio');
  if (fs.existsSync(distAiStudioDir)) {
    fs.rmSync(distAiStudioDir, { recursive: true, force: true });
  }

  console.log('\n🔨 مرحله ۲: کامپایل فایل نصبی ویندوز (Electron NSIS)...');
  const builderCfg = edition === 'server' ? '--config electron-server-builder.json' : '';
  runCommand(`npx electron-builder --win --x64 ${builderCfg}`.trim(), {
    DLKAM_ELECTRON_EDITION: edition
  });

  const expectedExeName =
    edition === 'server'
      ? `dlkam-electron-server-setup-v${verInfo.version}.exe`
      : `dlkam-electron-setup-v${verInfo.version}.exe`;
  const expectedPrimaryExe = path.join(ROOT_DIR, 'downloads', expectedExeName);
  const alreadyCopiedByHook = (() => {
    try {
      if (!fs.existsSync(expectedPrimaryExe)) return false;
      const st = fs.statSync(expectedPrimaryExe);
      return st.isFile() && st.size > 102400;
    } catch (_) {
      return false;
    }
  })();
  if (!alreadyCopiedByHook) {
    copyElectronInstallersToDownloads([], edition);
  }
  refreshWindowsIconCache();

  console.log('\n====================================================================');
  console.log(`🎉 نسخه v${verInfo.version} (${edition}) با موفقیت منتشر شد!`);
  console.log(`📁 فایل خروجی: downloads/${expectedExeName}`);
  console.log('====================================================================');
}

if (require.main === module) {
  buildAndPublishElectron().catch((err) => {
    console.error('❌ خطا در ساخت نسخه الکترون:', err);
    process.exit(1);
  });
}

module.exports = { buildAndPublishElectron };
