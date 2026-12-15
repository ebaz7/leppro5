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
const { execSync } = require('child_process');
const { generateAllIcons, refreshWindowsIconCache } = require('./setup-assets.cjs');
const { syncBuildVersion } = require('./setup-build-version.cjs');
const { copyElectronInstallersToDownloads } = require('./electron/after-build.cjs');
const { verifyOfflineAssets } = require('./scripts/prepare-offline-electron-server.cjs');

const ROOT_DIR = __dirname;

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
  const args = process.argv.slice(2).filter((a) => a !== '--release');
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
