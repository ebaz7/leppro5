'use strict';

/**
 * Full Offline Readiness Verifier & Staging Helper for Windows Electron Server Edition
 * Compatible with BOTH Windows Desktop (10/11) and Windows Server (2016/2019/2022/2025).
 *
 * Ensures every vendor directory exists cleanly for electron-builder (`extraResources`) and checks:
 *  1. Local offline fonts (`public/fonts/*.woff2`)
 *  2. Local offline OCR WASM + Persian/English models (`public/tesseract/*`)
 *  3. Local PWA manifest, service worker & theme assets (`public/manifest.json`, `public/sw.js`)
 *  4. Zero external CDN `<link>/<script>` URLs in `index.html` or `electron/tray-control.html`
 *  5. Bundled Portable PostgreSQL win-x64 binaries (`electron/vendor/postgres-win-x64/bin/pg_ctl.exe`, `initdb.exe`, `postgres.exe`, `psql.exe`)
 *  6. Offline Microsoft Visual C++ 2015-2022 x64 Runtime (`electron/vendor/prereqs-win-x64/vc_redist.x64.exe` or bundled `vcruntime140.dll`)
 *  7. Bundled Headless Chromium PDF Engine (`electron/vendor/chromium-win-x64/chrome.exe`)
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const VENDOR_DIR = path.join(ROOT_DIR, 'electron', 'vendor');
const PG_VENDOR_DIR = path.join(VENDOR_DIR, 'postgres-win-x64');
const PREREQS_VENDOR_DIR = path.join(VENDOR_DIR, 'prereqs-win-x64');
const CHROMIUM_VENDOR_DIR = path.join(VENDOR_DIR, 'chromium-win-x64');

const FONTS_DIR = path.join(ROOT_DIR, 'public', 'fonts');
const TESSERACT_DIR = path.join(ROOT_DIR, 'public', 'tesseract');
const INDEX_HTML = path.join(ROOT_DIR, 'index.html');
const TRAY_HTML = path.join(ROOT_DIR, 'electron', 'tray-control.html');

function ensureVendorDirWithReadme(dir, readmeName, readmeBody) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const readmePath = path.join(dir, readmeName);
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(readmePath, readmeBody, 'utf8');
  }
}

function findChromeExeRecursive(dir, depth = 0) {
  try {
    if (!dir || depth > 3 || !fs.existsSync(dir)) return null;
    for (const rel of ['chrome.exe', path.join('chrome-win64', 'chrome.exe'), path.join('chrome-win', 'chrome.exe')]) {
      const p = path.join(dir, rel);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        const sub = findChromeExeRecursive(path.join(dir, ent.name), depth + 1);
        if (sub) return sub;
      }
    }
  } catch (_) {}
  return null;
}

function verifyOfflineAssets() {
  ensureVendorDirWithReadme(
    PG_VENDOR_DIR,
    'README_POSTGRES.txt',
    'Place Portable PostgreSQL win-x64 binaries here (bin/initdb.exe, bin/pg_ctl.exe, bin/postgres.exe, bin/psql.exe, lib/*, share/*) so Delkam Offline Server runs on Windows Desktop & Windows Server without downloads.\n'
  );
  ensureVendorDirWithReadme(
    PREREQS_VENDOR_DIR,
    'README_PREREQS.txt',
    'Place vc_redist.x64.exe (or vcruntime140.dll, vcruntime140_1.dll, msvcp140.dll) here for zero-internet installation on clean Windows Server 2016/2019/2022/2025 hosts.\n'
  );
  ensureVendorDirWithReadme(
    CHROMIUM_VENDOR_DIR,
    'README_CHROMIUM.txt',
    'Optional: place portable Chromium win64 (chrome.exe + dlls) here so Puppeteer PDF rendering works offline on clean Windows Server OS without Chrome/Edge installed.\n'
  );

  const report = {
    fontsPresent: false,
    fontFilesCount: 0,
    tesseractReady: false,
    pwaAssetsReady: false,
    noExternalCdnInHtml: true,
    cdnViolations: [],
    postgresBinariesReady: false,
    postgresVendorDir: PG_VENDOR_DIR,
    vcRuntimeReady: false,
    prereqsVendorDir: PREREQS_VENDOR_DIR,
    chromiumReady: false,
    chromiumVendorDir: CHROMIUM_VENDOR_DIR
  };

  if (fs.existsSync(FONTS_DIR)) {
    const fonts = fs.readdirSync(FONTS_DIR).filter((f) => /\.(woff2?|ttf|otf)$/i.test(f));
    report.fontFilesCount = fonts.length;
    report.fontsPresent = fonts.length > 0;
  }

  report.tesseractReady =
    fs.existsSync(path.join(TESSERACT_DIR, 'worker.min.js')) &&
    fs.existsSync(path.join(TESSERACT_DIR, 'lang-data', 'fas.traineddata.gz')) &&
    fs.existsSync(path.join(TESSERACT_DIR, 'lang-data', 'eng.traineddata.gz'));

  report.pwaAssetsReady =
    fs.existsSync(path.join(ROOT_DIR, 'public', 'manifest.json')) &&
    fs.existsSync(path.join(ROOT_DIR, 'public', 'sw.js')) &&
    fs.existsSync(path.join(ROOT_DIR, 'public', 'lepan-logo.png'));

  for (const htmlFile of [INDEX_HTML, TRAY_HTML]) {
    if (!fs.existsSync(htmlFile)) continue;
    const content = fs.readFileSync(htmlFile, 'utf8');
    const cdnMatches = content.match(/https?:\/\/(fonts\.googleapis|cdn\.|unpkg\.com|cdnjs\.)[^\s"'<>]*/gi) || [];
    if (cdnMatches.length > 0) {
      report.noExternalCdnInHtml = false;
      report.cdnViolations.push(...cdnMatches.map((m) => `${path.basename(htmlFile)}: ${m}`));
    }
  }

  const pgBinDir = path.join(PG_VENDOR_DIR, 'bin');
  report.postgresBinariesReady =
    fs.existsSync(path.join(pgBinDir, 'pg_ctl.exe')) &&
    fs.existsSync(path.join(pgBinDir, 'initdb.exe')) &&
    fs.existsSync(path.join(pgBinDir, 'postgres.exe')) &&
    fs.existsSync(path.join(pgBinDir, 'psql.exe'));

  report.vcRuntimeReady =
    fs.existsSync(path.join(PREREQS_VENDOR_DIR, 'vc_redist.x64.exe')) ||
    (fs.existsSync(path.join(PREREQS_VENDOR_DIR, 'vcruntime140.dll')) && fs.existsSync(path.join(PREREQS_VENDOR_DIR, 'msvcp140.dll'))) ||
    fs.existsSync(path.join(pgBinDir, 'vcruntime140.dll'));

  report.chromiumReady = Boolean(findChromeExeRecursive(CHROMIUM_VENDOR_DIR, 0));

  console.log('=== Offline Electron Server Readiness Report (Windows Desktop & Windows Server) ===');
  console.log(`- Bundled Local Fonts: ${report.fontsPresent ? 'OK' : 'MISSING'} (${report.fontFilesCount} files)`);
  console.log(`- Bundled Offline OCR (Tesseract + fas/eng): ${report.tesseractReady ? 'OK' : 'MISSING'}`);
  console.log(`- Bundled PWA/Manifest/Logo Assets: ${report.pwaAssetsReady ? 'OK' : 'MISSING'}`);
  console.log(`- Zero CDN Links in HTML: ${report.noExternalCdnInHtml ? 'OK' : 'VIOLATION: ' + report.cdnViolations.join(', ')}`);
  console.log(`- Portable PostgreSQL win-x64 (${PG_VENDOR_DIR}): ${report.postgresBinariesReady ? 'READY' : 'EMPTY STAGING DIR (add PostgreSQL win-x64 bin/lib/share before Windows .exe build)'}`);
  console.log(`- Offline Visual C++ x64 Runtime (${PREREQS_VENDOR_DIR}): ${report.vcRuntimeReady ? 'READY' : 'EMPTY STAGING DIR (add vc_redist.x64.exe for clean Windows Server hosts)'}`);
  console.log(`- Bundled Chromium PDF Engine (${CHROMIUM_VENDOR_DIR}): ${report.chromiumReady ? 'READY' : 'OPTIONAL (add chrome.exe if target Windows Server has no Edge/Chrome)'}`);

  return report;
}

if (require.main === module) {
  verifyOfflineAssets();
}

module.exports = {
  verifyOfflineAssets,
  PG_VENDOR_DIR,
  PREREQS_VENDOR_DIR,
  CHROMIUM_VENDOR_DIR
};
