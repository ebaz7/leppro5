/**
 * Automated Android APK / AAB Builder & Publisher
 * Usage:
 *   npm run release:android               -> Bumps patch version, generates icons, builds signed APK, copies to downloads/
 *   npm run release:android -- 1.2.0      -> Sets version to 1.2.0, builds signed APK, copies to downloads/
 *   npm run build:apk                     -> Builds signed direct APK and places it in downloads/
 *   npm run build:apk:store               -> Builds signed store APK (Cafe Bazaar / Myket)
 *   npm run build:aab                     -> Builds signed store AAB (Google Play / Bazaar / Myket)
 */

import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { generateAllIcons } = require('./setup-assets.cjs');
const { syncBuildVersion } = require('./setup-build-version.cjs');

// Permanent official release certificate (SHA-256: 24:CA:96:B8:5D:82:09:1A:1B:15:A2:15:FB:E6:90:2A:F5:0B:73:44:3D:9D:04:4F:EC:B7:7F:4E:75:82:FF:92)
const OFFICIAL_KEYSTORE_BASE64 =
  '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' +
  'Kqm7hWupZiSRLu+sezsECH65k9VELpYfAgIIAA==';

function loadDotEnvIfPresent() {
  try {
    const envPath = path.join(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (_) {}
}

function resolveBlueGreenContext(currentDir = __dirname) {
  try {
    const resolvedCur = path.resolve(currentDir);
    const parentDir = path.dirname(resolvedCur);
    const folderName = path.basename(resolvedCur);
    const slotMatch = folderName.match(/^(.+)-(blue|green)$/i);

    let baseDir = null;
    let currentSlot = null;

    if (fs.existsSync(path.join(resolvedCur, 'bg-state.json'))) {
      baseDir = resolvedCur;
    } else if (slotMatch) {
      const candidateBase = path.join(parentDir, slotMatch[1]);
      if (fs.existsSync(path.join(candidateBase, 'bg-state.json'))) {
        baseDir = candidateBase;
        currentSlot = slotMatch[2].toLowerCase();
      }
    }

    if (!baseDir) return null;

    const rawState = fs.readFileSync(path.join(baseDir, 'bg-state.json'), 'utf8').replace(/^\uFEFF/, '');
    const state = JSON.parse(rawState);
    const activeSlot = String(state?.activeSlot || '').trim().toLowerCase();
    if (activeSlot !== 'blue' && activeSlot !== 'green') {
      return { baseDir, currentSlot, activeSlot: null, activeSlotDir: null };
    }

    const baseFolder = path.basename(baseDir);
    const activeSlotDir = path.join(path.dirname(baseDir), `${baseFolder}-${activeSlot}`);
    return {
      baseDir,
      currentSlot,
      activeSlot,
      activeSlotDir: fs.existsSync(activeSlotDir) ? activeSlotDir : null
    };
  } catch (_) {
    return null;
  }
}

function findVerifiedKeystoreInDir(rootDir, storePassword, keyAlias, preferredStoreFile = 'release-key.keystore') {
  if (!rootDir || !storePassword) return null;
  const keytoolCmd = findKeytoolBinary();
  const candidates = [];
  if (preferredStoreFile) {
    candidates.push(
      path.isAbsolute(preferredStoreFile)
        ? preferredStoreFile
        : path.join(rootDir, 'android', 'app', preferredStoreFile)
    );
  }
  candidates.push(
    path.join(rootDir, 'android', 'app', 'release-key.keystore'),
    path.join(rootDir, '.keystore-backup', 'release-key.keystore')
  );
  const backupDir = path.join(rootDir, '.keystore-backup');
  if (fs.existsSync(backupDir)) {
    try {
      for (const name of fs.readdirSync(backupDir)) {
        if (/\.keystore$/i.test(name)) {
          candidates.push(path.join(backupDir, name));
        }
      }
    } catch (_) {}
  }

  const seen = new Set();
  for (const cand of candidates) {
    if (!cand) continue;
    const resolved = path.resolve(cand);
    if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
    seen.add(resolved);
    const check = verifyKeystorePassword(keytoolCmd, resolved, storePassword, keyAlias);
    if (check.ok) {
      return resolved;
    }
  }
  return null;
}

function getBlueGreenCandidateDirs(currentDir = __dirname) {
  const dirs = [];
  const bg = resolveBlueGreenContext(currentDir);
  if (bg && bg.baseDir) {
    dirs.push(bg.baseDir);
    const baseParent = path.dirname(bg.baseDir);
    const baseName = path.basename(bg.baseDir);
    dirs.push(path.join(baseParent, `${baseName}-blue`));
    dirs.push(path.join(baseParent, `${baseName}-green`));
  }
  const seen = new Set();
  return dirs.filter((d) => {
    const r = path.resolve(d);
    if (seen.has(r) || !fs.existsSync(r)) return false;
    seen.add(r);
    return true;
  });
}

function syncSigningFilesIfMissing(sourceRootDir, targetRootDir) {
  if (!sourceRootDir || !targetRootDir) return;
  if (path.resolve(sourceRootDir) === path.resolve(targetRootDir)) return;

  const isPlaceholder = (v) => !v || v === 'CHANGE_ME_STRONG_PASSWORD';
  const keytoolCmd = findKeytoolBinary();

  // Check if target already has a valid, matching (signing.properties + keystore) pair
  const dstPropsPath = path.join(targetRootDir, 'android', 'signing.properties');
  const dstProps = readSigningProps(dstPropsPath);
  const dstStoreFile = dstProps.storeFile || 'release-key.keystore';
  const dstKeystorePath = path.isAbsolute(dstStoreFile)
    ? dstStoreFile
    : path.join(targetRootDir, 'android', 'app', dstStoreFile);
  if (
    !isPlaceholder(dstProps.storePassword) &&
    fs.existsSync(dstKeystorePath) &&
    verifyKeystorePassword(keytoolCmd, dstKeystorePath, dstProps.storePassword, dstProps.keyAlias || 'my-key-alias').ok
  ) {
    return;
  }

  // Otherwise inherit BOTH signing.properties AND its matching release-key.keystore as an atomic pair!
  const srcPropsPath = path.join(sourceRootDir, 'android', 'signing.properties');
  const srcProps = readSigningProps(srcPropsPath);
  if (!isPlaceholder(srcProps.storePassword)) {
    const srcAlias = srcProps.keyAlias || 'my-key-alias';
    const matchingKeystore = findVerifiedKeystoreInDir(
      sourceRootDir,
      srcProps.storePassword,
      srcAlias,
      srcProps.storeFile || 'release-key.keystore'
    );
    if (matchingKeystore) {
      try {
        const targetKeystoreDst = path.join(targetRootDir, 'android', 'app', 'release-key.keystore');
        const targetBackupDst = path.join(targetRootDir, '.keystore-backup', 'release-key.keystore');
        fs.mkdirSync(path.dirname(dstPropsPath), { recursive: true });
        fs.mkdirSync(path.dirname(targetKeystoreDst), { recursive: true });
        fs.mkdirSync(path.dirname(targetBackupDst), { recursive: true });
        fs.copyFileSync(matchingKeystore, targetKeystoreDst);
        fs.copyFileSync(matchingKeystore, targetBackupDst);
        writeSigningProps(dstPropsPath, {
          storeFile: 'release-key.keystore',
          storePassword: srcProps.storePassword,
          keyAlias: srcAlias,
          keyPassword: srcProps.keyPassword || srcProps.storePassword
        });
        console.log(`[SIGNING] Synced verified signing pair (signing.properties + release-key.keystore) from ${path.basename(sourceRootDir)}.`);
        return;
      } catch (_) {}
    }
  }

  // Fallback when source only has keystore backup (no signing.properties yet)
  const fallbackPairs = [
    [path.join(sourceRootDir, 'android', 'app', 'release-key.keystore'), path.join(targetRootDir, 'android', 'app', 'release-key.keystore')],
    [path.join(sourceRootDir, '.keystore-backup', 'release-key.keystore'), path.join(targetRootDir, '.keystore-backup', 'release-key.keystore')]
  ];
  for (const [src, dst] of fallbackPairs) {
    try {
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
        console.log(`[SIGNING] Inherited ${path.relative(targetRootDir, dst)} from ${path.basename(sourceRootDir)}.`);
      }
    } catch (_) {}
  }
}

function syncGradleWrapperIfMissing(targetRootDir) {
  if (!targetRootDir) return;
  const targetAndroidDir = path.join(targetRootDir, 'android');
  if (!fs.existsSync(targetAndroidDir)) return;

  const wrapperFiles = [
    'gradlew.bat',
    'gradlew',
    path.join('gradle', 'wrapper', 'gradle-wrapper.jar'),
    path.join('gradle', 'wrapper', 'gradle-wrapper.properties'),
    'local.properties'
  ];

  const candidateDirs = getBlueGreenCandidateDirs(targetRootDir).filter(
    (d) => path.resolve(d) !== path.resolve(targetRootDir)
  );
  if (candidateDirs.length === 0) return;

  for (const rel of wrapperFiles) {
    const dst = path.join(targetAndroidDir, rel);
    if (fs.existsSync(dst)) continue;
    for (const candRoot of candidateDirs) {
      const src = path.join(candRoot, 'android', rel);
      if (fs.existsSync(src)) {
        try {
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(src, dst);
          console.log(`[GRADLE] Restored android/${rel.replace(/\\/g, '/')} from ${path.basename(candRoot)}.`);
          break;
        } catch (_) {}
      }
    }
  }
}

function delegateToActiveBlueGreenSlotIfNeeded() {
  if (process.env.DLKAM_BG_SLOT_DELEGATED === '1' || process.argv.includes('--current-dir')) {
    return;
  }
  const bg = resolveBlueGreenContext(__dirname);
  if (!bg || !bg.activeSlotDir) return;
  if (path.resolve(bg.activeSlotDir) === path.resolve(__dirname)) return;

  const slotScript = path.join(bg.activeSlotDir, 'build-android.js');
  if (!fs.existsSync(slotScript)) return;

  console.log('====================================================================');
  console.log(`[BLUE-GREEN] Active live slot is ${bg.activeSlot.toUpperCase()}: ${bg.activeSlotDir}`);
  console.log(`[BLUE-GREEN] Current folder (${__dirname}) does not hold the active live deploy.`);
  console.log('[BLUE-GREEN] Automatically building Android APK from the active slot so it matches live web!');
  console.log('             (Pass --current-dir to override and force building in this folder.)');
  console.log('====================================================================\n');

  syncSigningFilesIfMissing(bg.baseDir, bg.activeSlotDir);
  syncSigningFilesIfMissing(__dirname, bg.activeSlotDir);
  syncGradleWrapperIfMissing(bg.activeSlotDir);

  try {
    execFileSync(process.execPath, [slotScript, ...process.argv.slice(2)], {
      cwd: bg.activeSlotDir,
      stdio: 'inherit',
      env: { ...process.env, DLKAM_BG_SLOT_DELEGATED: '1' }
    });
    process.exit(0);
  } catch (err) {
    process.exit(typeof err?.status === 'number' ? err.status : 1);
  }
}

function readSigningProps(filePath) {
  const props = {};
  if (!fs.existsSync(filePath)) return props;
  try {
    for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq > 0) {
        const key = line.slice(0, eq).trim();
        const val = line.slice(eq + 1).trim().replace(/\\\\/g, '\\');
        props[key] = val;
      }
    }
  } catch (_) {}
  return props;
}

function escapeJavaPropertyValue(val) {
  return String(val || '').replace(/\\/g, '\\\\');
}

function writeSigningProps(filePath, { storeFile, storePassword, keyAlias, keyPassword }) {
  const content = [
    '# Local Android Release Signing Credentials (gitignored - never commit)',
    `storeFile=${escapeJavaPropertyValue(storeFile)}`,
    `storePassword=${escapeJavaPropertyValue(storePassword)}`,
    `keyAlias=${escapeJavaPropertyValue(keyAlias)}`,
    `keyPassword=${escapeJavaPropertyValue(keyPassword)}`,
    ''
  ].join('\n');
  fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
}

function findKeytoolBinary() {
  const isWin = process.platform === 'win32';
  const exe = isWin ? 'keytool.exe' : 'keytool';
  const candidates = [];
  if (process.env.JAVA_HOME) {
    candidates.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  }
  candidates.push(exe);
  for (const cmd of candidates) {
    try {
      execFileSync(cmd, ['-help'], { stdio: 'ignore', timeout: 5000, windowsHide: true });
      return cmd;
    } catch (_) {}
  }
  return null;
}

function verifyKeystorePassword(keytoolCmd, keystorePath, storePassword, keyAlias) {
  if (!keytoolCmd || !fs.existsSync(keystorePath)) return { checked: false, ok: true };
  try {
    const args = ['-list', '-keystore', keystorePath, '-storepass:env', 'DLKAM_KT_PASS'];
    if (keyAlias) args.push('-alias', keyAlias);
    execFileSync(keytoolCmd, args, {
      stdio: 'ignore',
      timeout: 10000,
      windowsHide: true,
      env: { ...process.env, DLKAM_KT_PASS: storePassword }
    });
    return { checked: true, ok: true };
  } catch (_) {
    return { checked: true, ok: false };
  }
}

function promptLine(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(String(answer || '').trim());
    });
  });
}

function ensureKeystoreFile(androidDir) {
  const appDir = path.join(androidDir, 'app');
  if (!fs.existsSync(appDir)) return null;
  const keystorePath = path.join(appDir, 'release-key.keystore');
  const backupKeystoreDir = path.join(__dirname, '.keystore-backup');
  const backupKeystorePath = path.join(backupKeystoreDir, 'release-key.keystore');

  if (!fs.existsSync(keystorePath)) {
    if (fs.existsSync(backupKeystorePath)) {
      try {
        fs.copyFileSync(backupKeystorePath, keystorePath);
        console.log('[SIGNING] Restored release-key.keystore from .keystore-backup.');
      } catch (_) {}
    }
    if (!fs.existsSync(keystorePath)) {
      try {
        fs.writeFileSync(keystorePath, Buffer.from(OFFICIAL_KEYSTORE_BASE64, 'base64'));
        console.warn('[SIGNING WARN] Deployed embedded fallback release-key.keystore. For production security, store this exact keystore externally and configure android/signing.properties or ANDROID_KEYSTORE_* env vars (do not rotate the cert if preserving phone upgrades).');
      } catch (_) {}
    }
  }

  if (fs.existsSync(keystorePath)) {
    try {
      if (!fs.existsSync(backupKeystoreDir)) fs.mkdirSync(backupKeystoreDir, { recursive: true });
      fs.copyFileSync(keystorePath, backupKeystorePath);
    } catch (_) {}
  }
  return keystorePath;
}

async function resolveAndEnsureReleaseSigning(androidDir) {
  const bg = resolveBlueGreenContext(__dirname);
  if (bg && bg.baseDir && path.resolve(bg.baseDir) !== path.resolve(__dirname)) {
    syncSigningFilesIfMissing(bg.baseDir, __dirname);
  }
  const signingPropsFile = path.join(androidDir, 'signing.properties');
  const backupKeystoreDir = path.join(__dirname, '.keystore-backup');
  ensureKeystoreFile(androidDir);

  const isPlaceholder = (v) => !v || v === 'CHANGE_ME_STRONG_PASSWORD';

  const loadResolved = () => {
    const props = readSigningProps(signingPropsFile);
    const storeFile = process.env.ANDROID_KEYSTORE_PATH || props.storeFile || 'release-key.keystore';
    const storePath = path.isAbsolute(storeFile)
      ? storeFile
      : path.join(androidDir, 'app', storeFile);
    const storePassword = process.env.ANDROID_KEYSTORE_PASSWORD || props.storePassword || '';
    const keyAlias = process.env.ANDROID_KEY_ALIAS || props.keyAlias || 'my-key-alias';
    const keyPassword = process.env.ANDROID_KEY_PASSWORD || props.keyPassword || storePassword;
    const valid = Boolean(
      !isPlaceholder(storePassword) &&
      !isPlaceholder(keyAlias) &&
      !isPlaceholder(keyPassword) &&
      fs.existsSync(storePath)
    );
    return { storeFile, storePath, storePassword, keyAlias, keyPassword, valid };
  };

  let creds = loadResolved();
  const keytoolCmd = findKeytoolBinary();

  if (creds.valid) {
    let check = verifyKeystorePassword(keytoolCmd, creds.storePath, creds.storePassword, creds.keyAlias);
    if (check.checked && !check.ok) {
      // Auto-recover if a git reset left a different repo keystore in this Blue-Green slot while base/sibling dir has the matching production keystore
      for (const candDir of getBlueGreenCandidateDirs(__dirname)) {
        const matchedKs = findVerifiedKeystoreInDir(candDir, creds.storePassword, creds.keyAlias, creds.storeFile);
        if (matchedKs && path.resolve(matchedKs) !== path.resolve(creds.storePath)) {
          try {
            fs.copyFileSync(matchedKs, creds.storePath);
            fs.mkdirSync(backupKeystoreDir, { recursive: true });
            fs.copyFileSync(matchedKs, path.join(backupKeystoreDir, 'release-key.keystore'));
            check = verifyKeystorePassword(keytoolCmd, creds.storePath, creds.storePassword, creds.keyAlias);
            if (check.ok) {
              console.log(`[SIGNING] Auto-synced matching release-key.keystore from ${path.basename(candDir)}.`);
              break;
            }
          } catch (_) {}
        }
      }
    }
    if (check.checked && !check.ok) {
      console.error('\n====================================================================');
      console.error('[ERROR] Signing password in android/signing.properties (or env) does NOT match the keystore!');
      console.error(`        Keystore: ${creds.storePath}`);
      console.error(`        Alias:    ${creds.keyAlias}`);
      console.error('        Please fix storePassword/keyPassword in android/signing.properties.');
      console.error('====================================================================\n');
      process.exit(1);
    }
    console.log(`[SIGNING] Release signing verified (${path.basename(creds.storePath)}, alias=${creds.keyAlias}).`);
    return creds;
  }

  // Not configured yet: if interactive terminal, offer one-time setup right here (ASCII-safe for Windows CMD)
  if (process.stdin.isTTY) {
    console.log('\n====================================================================');
    console.log('[SIGNING SETUP] Android release signing is not configured yet.');
    console.log('This one-time setup saves android/signing.properties (gitignored)');
    console.log('so all future builds succeed automatically without asking again.');
    console.log('');
    console.log('  - Enter the password of your existing release-key.keystore');
    console.log('    (keeps in-place upgrades working on existing phones)');
    console.log('  - OR type NEW to create a brand-new signing keystore');
    console.log('    (existing phones will need uninstall once before installing)');
    console.log('====================================================================');

    const input = await promptLine('Keystore password (or type NEW to generate a new keystore): ');
    if (!input) {
      console.error('\n[ERROR] Build stopped: no signing password entered.');
      console.error('Create android/signing.properties from android/signing.properties.example and retry.\n');
      process.exit(1);
    }

    if (input.toUpperCase() === 'NEW') {
      if (!keytoolCmd) {
        console.error('\n[ERROR] Java keytool was not found on PATH or JAVA_HOME.');
        console.error('Install JDK 17+ or add JAVA_HOME\\bin to PATH, then retry.\n');
        process.exit(1);
      }
      const newPass = await promptLine('Choose a new strong keystore password (min 6 chars): ');
      if (!newPass || newPass.length < 6) {
        console.error('\n[ERROR] Password must be at least 6 characters.\n');
        process.exit(1);
      }
      const targetKeystore = path.join(androidDir, 'app', 'release-key.keystore');
      if (fs.existsSync(targetKeystore)) {
        fs.mkdirSync(backupKeystoreDir, { recursive: true });
        const archivePath = path.join(backupKeystoreDir, `release-key.old.${Date.now()}.keystore`);
        fs.copyFileSync(targetKeystore, archivePath);
        fs.unlinkSync(targetKeystore);
        console.log(`[SIGNING] Previous keystore backed up to ${path.relative(__dirname, archivePath)}`);
      }
      execFileSync(keytoolCmd, [
        '-genkeypair', '-v',
        '-keystore', targetKeystore,
        '-storetype', 'PKCS12',
        '-keyalg', 'RSA',
        '-keysize', '2048',
        '-validity', '10000',
        '-alias', 'my-key-alias',
        '-dname', 'CN=Dlkam, OU=Mobile, O=Dlkam, L=Tehran, S=Tehran, C=IR',
        '-storepass:env', 'DLKAM_KT_PASS',
        '-keypass:env', 'DLKAM_KT_PASS'
      ], {
        stdio: 'inherit',
        windowsHide: true,
        env: { ...process.env, DLKAM_KT_PASS: newPass }
      });
      fs.mkdirSync(backupKeystoreDir, { recursive: true });
      fs.copyFileSync(targetKeystore, path.join(backupKeystoreDir, 'release-key.keystore'));
      writeSigningProps(signingPropsFile, {
        storeFile: 'release-key.keystore',
        storePassword: newPass,
        keyAlias: 'my-key-alias',
        keyPassword: newPass
      });
      console.log('[SIGNING] New keystore generated and saved to android/signing.properties.');
      return loadResolved();
    }

    const aliasInput = await promptLine('Key alias (press Enter for default: my-key-alias): ');
    const chosenAlias = aliasInput || 'my-key-alias';
    const targetKeystore = path.join(androidDir, 'app', 'release-key.keystore');
    const verify = verifyKeystorePassword(keytoolCmd, targetKeystore, input, chosenAlias);
    if (verify.checked && !verify.ok) {
      console.error('\n[ERROR] That password does NOT unlock release-key.keystore!');
      console.error('        Re-run the command with the correct password, OR type NEW to create a new keystore.\n');
      process.exit(1);
    }

    writeSigningProps(signingPropsFile, {
      storeFile: 'release-key.keystore',
      storePassword: input,
      keyAlias: chosenAlias,
      keyPassword: input
    });
    console.log('[SIGNING] Saved android/signing.properties. Future builds will run automatically.');
    return loadResolved();
  }

  // Non-interactive failure — crystal-clear ASCII for Windows CMD & CI logs (fails BEFORE version bump!)
  console.error('\n====================================================================');
  console.error('[ERROR] Android Release build stopped: Signing credentials are NOT configured!');
  console.error('        Without signing, Gradle outputs an -unsigned.apk that CANNOT install on phones.');
  console.error('');
  console.error('[HOW TO FIX - ONE TIME ONLY]:');
  console.error('  1) Copy android/signing.properties.example -> android/signing.properties');
  console.error('  2) Set real storePassword and keyPassword (and keyAlias=my-key-alias)');
  console.error(`  3) Ensure keystore exists at: ${creds.storePath}`);
  console.error('  OR set ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD in .env');
  console.error('====================================================================\n');
  process.exit(1);
}

function runCommand(command, cwd = __dirname, extraEnv = {}) {
  console.log(`\n[RUN] ${command}`);
  try {
    execSync(command, {
      stdio: 'inherit',
      cwd,
      env: { ...process.env, ...extraEnv }
    });
  } catch (error) {
    console.error(`\n[ERROR] Command failed: ${command}`);
    process.exit(1);
  }
}

async function buildAndroid() {
  delegateToActiveBlueGreenSlotIfNeeded();
  loadDotEnvIfPresent();

  console.log('====================================================================');
  console.log('[ANDROID BUILD] Automated Android APK / AAB Builder & Publisher');
  console.log(`[SOURCE] Directory: ${__dirname}`);
  console.log('====================================================================');

  const args = process.argv.slice(2).filter(a => a !== '--release' && a !== '--debug' && a !== '--current-dir');
  const isRelease = !process.argv.includes('--debug');
  const isAab = args.includes('--aab') || args.includes('--bundle');
  const isStore = isAab || args.includes('--store') || args.includes('--play') || args.includes('--bazaar') || args.includes('--myket');
  const flavorName = isStore ? 'store' : 'direct';
  const flavorCap = isStore ? 'Store' : 'Direct';
  const noBump = args.includes('--no-bump') || args.includes('--same-version');
  const explicitVersion = args.find(a => !a.startsWith('-'));
  console.log(`[TARGET] Output: ${isAab ? 'AAB (Google Play / Bazaar / Myket)' : `APK (${flavorName} ${isRelease ? 'Release' : 'Debug'})`}`);

  const androidDir = path.join(__dirname, 'android');

  // 0. Validate / set up Release signing BEFORE bumping version or building Vite assets!
  let signingCreds = null;
  if (isRelease && fs.existsSync(path.join(androidDir, 'app'))) {
    signingCreds = await resolveAndEnsureReleaseSigning(androidDir);
  }

  // 1. Bump / Sync Version across package.json, build.gradle, release-version.json, and database.json
  const verInfo = syncBuildVersion({
    bump: !noBump && !explicitVersion,
    explicitVersion,
    platform: 'android'
  });
  console.log(`[VERSION] Android version set to v${verInfo.version} (versionCode: ${verInfo.versionCode})`);

  // 2. Generate all icons preserving exact background color or transparency
  await generateAllIcons();

  // 3. Build web assets (or reuse verified fresh dist/ already built by Blue-Green deploy inside the active slot)
  const forceRebuildWeb = args.includes('--rebuild-web') || args.includes('--force-build');
  const distIndexPath = path.join(__dirname, 'dist', 'index.html');
  const distAssetsDir = path.join(__dirname, 'dist', 'assets');
  const bgBuildCtx = resolveBlueGreenContext(__dirname);
  const isActiveBlueGreenSlot = Boolean(
    bgBuildCtx && bgBuildCtx.activeSlotDir && path.resolve(bgBuildCtx.activeSlotDir) === path.resolve(__dirname)
  );
  const hasFreshSlotDist = (() => {
    try {
      return (
        fs.existsSync(distIndexPath) &&
        fs.existsSync(distAssetsDir) &&
        fs.readdirSync(distAssetsDir).some((f) => /\.(js|css)$/i.test(f))
      );
    } catch (_) {
      return false;
    }
  })();

  if (isActiveBlueGreenSlot && hasFreshSlotDist && !forceRebuildWeb) {
    console.log('\n[STEP 1/4] Reusing live dist/ already built by Blue-Green deploy (skips heavy Vite rebuild; pass --rebuild-web to force).');
  } else {
    console.log('\n[STEP 1/4] Building web assets (Vite Build)...');
    runCommand('npm run build', __dirname, {
      GOMAXPROCS: process.env.GOMAXPROCS || '1',
      GOGC: process.env.GOGC || '30'
    });
  }

  // Note: Do NOT delete folders from __dirname/dist (may serve live web traffic in Blue-Green mode).
  // Server-only folders (downloads, assets/aistudio, tesseract) are excluded by vite.config.ts and
  // purged strictly inside android/app/src/main/assets/public right after Capacitor sync below.

  // 4. Add or sync android platform
  if (!fs.existsSync(androidDir)) {
    console.log('\n[STEP 2/4] Adding Capacitor Android platform...');
    runCommand('npx cap add android');
    await generateAllIcons();
    if (isRelease && !signingCreds) {
      signingCreds = await resolveAndEnsureReleaseSigning(androidDir);
    }
  } else {
    console.log('\n[STEP 2/4] Syncing web assets to Android (Capacitor Sync)...');
    runCommand('npx cap sync android');
    await generateAllIcons();
  }

  // Clean any leftover heavy/server-only folders inside android/app/src/main/assets/public
  const heavyAndroidDirs = [
    path.join(androidDir, 'app', 'src', 'main', 'assets', 'public', 'downloads'),
    path.join(androidDir, 'app', 'src', 'main', 'assets', 'public', 'assets', 'aistudio'),
    path.join(androidDir, 'app', 'src', 'main', 'assets', 'public', 'tesseract')
  ];
  for (const dir of heavyAndroidDirs) {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  // 5. Auto-detect Android SDK and configure local.properties if needed
  const isWindows = process.platform === 'win32';
  const localPropertiesPath = path.join(androidDir, 'local.properties');
  let sdkPath = '';
  if (isWindows) {
    const candidates = [
      'C:\\Users\\Factorythird\\AppData\\Local\\Android\\Sdk',
      path.join(process.env.USERPROFILE || 'C:\\', 'AppData', 'Local', 'Android', 'Sdk'),
      'C:\\Android\\Sdk',
      process.env.ANDROID_HOME,
      process.env.ANDROID_SDK_ROOT
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) {
        sdkPath = c;
        break;
      }
    }
  } else {
    const candidates = [
      path.join(process.env.HOME || '/', 'Android', 'Sdk'),
      path.join(process.env.HOME || '/', 'Library', 'Android', 'sdk'),
      process.env.ANDROID_HOME,
      process.env.ANDROID_SDK_ROOT
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) {
        sdkPath = c;
        break;
      }
    }
  }

  if (sdkPath && !fs.existsSync(localPropertiesPath)) {
    const formattedPath = sdkPath.replace(/\\/g, '/');
    fs.writeFileSync(localPropertiesPath, `sdk.dir=${formattedPath}\n`, 'utf8');
  }

  // 6. Ensure AndroidManifest.xml is AGP 8+ compliant (no package="..." attribute)
  const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    let manifestContent = fs.readFileSync(manifestPath, 'utf8');
    let modified = false;

    if (/<manifest[^>]*\s+package\s*=\s*["'][^"']*["']/.test(manifestContent)) {
      manifestContent = manifestContent.replace(
        /(<manifest[^>]*?)\s+package\s*=\s*["'][^"']*["']([^>]*>)/,
        '$1$2'
      );
      modified = true;
      console.log('   [MANIFEST] Removed deprecated package attribute for AGP 8+ compatibility.');
    }

    const legacyMainActivityJava = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'payment', 'system', 'MainActivity.java');
    if (fs.existsSync(legacyMainActivityJava) && manifestContent.includes('android:name=".MainActivity"')) {
      manifestContent = manifestContent.replace(
        'android:name=".MainActivity"',
        'android:name="com.payment.system.MainActivity"'
      );
      modified = true;
    }

    if (modified) {
      fs.writeFileSync(manifestPath, manifestContent, 'utf8');
    }
  }

  // Ensure res/xml/file_paths.xml exists for FileProvider (without <root-path> which triggers Play Protect heuristics)
  const xmlResDir = path.join(androidDir, 'app', 'src', 'main', 'res', 'xml');
  const filePathsXml = path.join(xmlResDir, 'file_paths.xml');
  fs.mkdirSync(xmlResDir, { recursive: true });
  fs.writeFileSync(
    filePathsXml,
    `<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android">\n    <files-path name="files" path="." />\n    <cache-path name="cache" path="." />\n    <external-path name="external" path="." />\n    <external-files-path name="external_files" path="." />\n    <external-cache-path name="external_cache" path="." />\n</paths>\n`,
    'utf8'
  );

  // Ensure res/values/strings.xml sets app_name and title_activity_main to "dlkam"
  const stringsXmlPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
  if (fs.existsSync(stringsXmlPath)) {
    let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
    stringsXml = stringsXml
      .replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">dlkam</string>')
      .replace(/<string name="title_activity_main">[^<]*<\/string>/, '<string name="title_activity_main">dlkam</string>');
    fs.writeFileSync(stringsXmlPath, stringsXml, 'utf8');
  }

  // 6.5. Fix google-services.json package_name mismatch & guard build.gradle
  const appBuildGradlePath = path.join(androidDir, 'app', 'build.gradle');
  let appPackageName = 'com.dikam.paymentorder';
  if (fs.existsSync(appBuildGradlePath)) {
    let gradleText = fs.readFileSync(appBuildGradlePath, 'utf8');
    let gradleModified = false;
    const appIdMatch = gradleText.match(/applicationId\s+["']([^"']+)["']/);
    if (appIdMatch && appIdMatch[1]) {
      appPackageName = appIdMatch[1].trim();
    }

    if (!gradleText.includes('noCompress')) {
      gradleText = gradleText.replace(
        /ignoreAssetsPattern\s+["'][^"']+["']/,
        `ignoreAssetsPattern "!.svn:!.git:!.ds_store:!*.scc:.*:g*.tbi:f*.tbi:!downloads:!*.apk:!*.exe:!*.msi"\n             noCompress "wasm", "gz", "traineddata", "apk", "exe", "msi", "zip", "mp4", "mp3"`
      );
      gradleModified = true;
    }

    if (/\b(v3SigningEnabled|v4SigningEnabled)\b/.test(gradleText)) {
      gradleText = gradleText.replace(/\s*(v3SigningEnabled|v4SigningEnabled)\s+(true|false)/g, '');
      gradleModified = true;
    }
    if (/v2SigningEnabled\s+true/.test(gradleText) && !/enableV3Signing\s+true/.test(gradleText)) {
      gradleText = gradleText.replace(
        /(v2SigningEnabled\s+true)/,
        '$1\n                enableV3Signing true'
      );
      gradleModified = true;
    }

    if (gradleModified) {
      fs.writeFileSync(appBuildGradlePath, gradleText, 'utf8');
    }
  }

  const googleServicesPath = path.join(androidDir, 'app', 'google-services.json');
  if (fs.existsSync(googleServicesPath)) {
    try {
      const gsRaw = fs.readFileSync(googleServicesPath, 'utf8');
      const gsJson = JSON.parse(gsRaw);
      if (gsJson && Array.isArray(gsJson.client) && gsJson.client.length > 0) {
        const hasMatchingClient = gsJson.client.some(
          c => c?.client_info?.android_client_info?.package_name === appPackageName
        );
        if (!hasMatchingClient) {
          const clonedClient = JSON.parse(JSON.stringify(gsJson.client[0]));
          if (!clonedClient.client_info) clonedClient.client_info = {};
          if (!clonedClient.client_info.android_client_info) clonedClient.client_info.android_client_info = {};
          clonedClient.client_info.android_client_info.package_name = appPackageName;
          gsJson.client.push(clonedClient);
          fs.writeFileSync(googleServicesPath, JSON.stringify(gsJson, null, 2) + '\n', 'utf8');
          console.log(`   [GOOGLE-SERVICES] Synced package_name (${appPackageName}).`);
        }
      }
    } catch (_) {
      console.warn('[WARN] google-services.json is invalid and was skipped.');
    }
  }

  // 6.8. Ensure gradle.properties has sufficient heap memory (4GB) and capped workers to prevent OOM
  const gradlePropsPath = path.join(androidDir, 'gradle.properties');
  if (fs.existsSync(gradlePropsPath)) {
    let gradleProps = fs.readFileSync(gradlePropsPath, 'utf8');
    let propsModified = false;
    if (/org\.gradle\.jvmargs\s*=/.test(gradleProps)) {
      if (!gradleProps.includes('-Xmx4096m')) {
        gradleProps = gradleProps.replace(
          /org\.gradle\.jvmargs\s*=.*/,
          'org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+HeapDumpOnOutOfMemoryError -Dfile.encoding=UTF-8'
        );
        propsModified = true;
      }
    } else {
      gradleProps += '\norg.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+HeapDumpOnOutOfMemoryError -Dfile.encoding=UTF-8\n';
      propsModified = true;
    }
    if (!gradleProps.includes('org.gradle.workers.max')) {
      gradleProps += '\norg.gradle.workers.max=2\n';
      propsModified = true;
    }
    if (propsModified) {
      fs.writeFileSync(gradlePropsPath, gradleProps, 'utf8');
    }
  }

  // Remove any accidental .apk, .exe, .msi, .map, server-hosted OCR assets, or Express sidecar .gz files
  const assetsPublicDir = path.join(androidDir, 'app', 'src', 'main', 'assets', 'public');
  function purgeHeavyBinariesFromAssets(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          entry.name === 'downloads' ||
          entry.name === 'backups' ||
          entry.name === 'uploads' ||
          entry.name === 'chat_uploads' ||
          entry.name === 'tesseract' ||
          entry.name === 'aistudio'
        ) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        } else {
          purgeHeavyBinariesFromAssets(fullPath);
        }
      } else if (/\.(apk|exe|msi|zip|rar|7z|bak|map)$/i.test(entry.name)) {
        fs.rmSync(fullPath, { force: true });
      } else if (/\.(js|mjs|css|svg|map)\.gz$/i.test(entry.name)) {
        fs.rmSync(fullPath, { force: true });
      } else if (/^tesseract-core.*\.wasm\.js$/i.test(entry.name)) {
        fs.rmSync(fullPath, { force: true });
      }
    }
  }
  purgeHeavyBinariesFromAssets(assetsPublicDir);

  // Ensure android/app/src/main/assets/capacitor.config.json uses the unified packageId
  const capAssetsConfigPath = path.join(androidDir, 'app', 'src', 'main', 'assets', 'capacitor.config.json');
  if (fs.existsSync(capAssetsConfigPath)) {
    try {
      const capCfg = JSON.parse(fs.readFileSync(capAssetsConfigPath, 'utf-8'));
      if (capCfg.appId !== 'com.dikam.paymentorder') {
        capCfg.appId = 'com.dikam.paymentorder';
        fs.writeFileSync(capAssetsConfigPath, JSON.stringify(capCfg, null, 2), 'utf-8');
      }
    } catch (_) {}
  }

  // 7. Compile Signed APK/AAB using Gradle
  syncGradleWrapperIfMissing(__dirname);

  const gradlewName = isWindows ? 'gradlew.bat' : 'gradlew';
  const gradlewFile = path.join(androidDir, gradlewName);
  const wrapperJarFile = path.join(androidDir, 'gradle', 'wrapper', 'gradle-wrapper.jar');
  let gradleCmd = null;

  if (fs.existsSync(gradlewFile) && fs.existsSync(wrapperJarFile)) {
    if (!isWindows) {
      try {
        fs.chmodSync(gradlewFile, 0o755);
      } catch (_) {
        runCommand('chmod +x gradlew', androidDir);
      }
    }
    gradleCmd = `"${gradlewFile}"`;
  } else {
    let hasSystemGradle = false;
    try {
      execSync('gradle --version', { stdio: 'ignore', windowsHide: true });
      hasSystemGradle = true;
    } catch (_) {}

    if (hasSystemGradle) {
      console.warn(`[GRADLE] ${gradlewName} or gradle-wrapper.jar is missing in android/; falling back to system gradle on PATH.`);
      gradleCmd = 'gradle';
    } else if (fs.existsSync(gradlewFile) && !fs.existsSync(wrapperJarFile)) {
      console.error('\n====================================================================');
      console.error('[ERROR] android/gradle/wrapper/gradle-wrapper.jar is missing!');
      console.error(`        Looked in: ${wrapperJarFile}`);
      console.error('        Copy gradlew.bat, gradlew, and gradle\\wrapper\\* from your main folder');
      console.error(`        into: ${androidDir}`);
      console.error('====================================================================\n');
      process.exit(1);
    } else {
      console.error('\n====================================================================');
      console.error(`[ERROR] ${gradlewName} was not found in the active Android folder!`);
      console.error(`        Looked in: ${gradlewFile}`);
      const candidates = getBlueGreenCandidateDirs(__dirname).filter(
        (d) => path.resolve(d) !== path.resolve(__dirname)
      );
      if (candidates.length > 0) {
        console.error('        Also checked sibling folders:');
        for (const c of candidates) {
          console.error(`          - ${path.join(c, 'android', gradlewName)}`);
        }
      }
      console.error('        Copy gradlew.bat, gradlew, and gradle\\wrapper\\* into android\\ and retry.');
      console.error('====================================================================\n');
      process.exit(1);
    }
  }

  const buildType = isRelease ? 'Release' : 'Debug';
  const gradleTask = isAab
    ? `bundle${flavorCap}${buildType}`
    : `assemble${flavorCap}${buildType}`;

  const apkCandidates = isRelease
    ? [
        path.join(androidDir, 'app', 'build', 'outputs', 'apk', flavorName, 'release', `app-${flavorName}-release.apk`),
        path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
      ]
    : [
        path.join(androidDir, 'app', 'build', 'outputs', 'apk', flavorName, 'debug', `app-${flavorName}-debug.apk`),
        path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
      ];

  const aabCandidates = [
    path.join(androidDir, 'app', 'build', 'outputs', 'bundle', `${flavorName}${buildType}`, `app-${flavorName}-${buildType.toLowerCase()}.aab`),
    path.join(androidDir, 'app', 'build', 'outputs', 'bundle', `${flavorName}${buildType}`, 'app.aab')
  ];

  // Clear stale Gradle outputs so we can never accidentally publish an older APK/AAB
  for (const stale of [...apkCandidates, ...aabCandidates]) {
    try {
      if (fs.existsSync(stale)) fs.unlinkSync(stale);
    } catch (_) {}
  }

  console.log(`\n[STEP 3/4] Compiling Android output (${gradleTask}) with Gradle...`);
  const localTempDir = path.join(__dirname, '.temp');
  let localGradleHome = path.join(__dirname, '.gradle_home');
  const localAndroidHome = path.join(__dirname, '.android_home');

  // Reuse populated .gradle_home from base/sibling Blue-Green dir when this slot has no cached wrapper/deps yet
  const hasGradleCache = (dir) => fs.existsSync(path.join(dir, 'wrapper')) || fs.existsSync(path.join(dir, 'caches'));
  if (!hasGradleCache(localGradleHome)) {
    for (const candRoot of getBlueGreenCandidateDirs(__dirname)) {
      if (path.resolve(candRoot) === path.resolve(__dirname)) continue;
      const candGradleHome = path.join(candRoot, '.gradle_home');
      if (hasGradleCache(candGradleHome)) {
        localGradleHome = candGradleHome;
        console.log(`[GRADLE] Reusing cached Gradle home from ${path.basename(candRoot)} (avoids re-downloading dependencies).`);
        break;
      }
    }
  }

  for (const d of [localTempDir, localGradleHome, localAndroidHome]) {
    if (!fs.existsSync(d)) {
      fs.mkdirSync(d, { recursive: true });
    }
  }
  const sysTemp = process.env.TEMP || process.env.TMP;
  if (sysTemp && fs.existsSync(sysTemp) && sysTemp !== localTempDir) {
    try {
      for (const entry of fs.readdirSync(sysTemp)) {
        if (/^(gradle|kotlin|android|rustc|vite|npm-|v8-compile-cache)/i.test(entry)) {
          try {
            fs.rmSync(path.join(sysTemp, entry), { recursive: true, force: true });
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  const extraEnv = {
    ...(sdkPath ? { ANDROID_HOME: sdkPath, ANDROID_SDK_ROOT: sdkPath } : {}),
    ...(signingCreds ? {
      ANDROID_KEYSTORE_PATH: signingCreds.storePath,
      ANDROID_KEYSTORE_PASSWORD: signingCreds.storePassword,
      ANDROID_KEY_ALIAS: signingCreds.keyAlias,
      ANDROID_KEY_PASSWORD: signingCreds.keyPassword
    } : {}),
    TEMP: localTempDir,
    TMP: localTempDir,
    TMPDIR: localTempDir,
    GRADLE_USER_HOME: localGradleHome,
    ANDROID_USER_HOME: localAndroidHome,
    GRADLE_OPTS: `-Dorg.gradle.jvmargs="-Xmx4096m -XX:MaxMetaspaceSize=1024m -Dfile.encoding=UTF-8 -Djava.io.tmpdir=${localTempDir.replace(/\\/g, '/')}" -Dorg.gradle.workers.max=2`
  };
  try {
    execSync(`${gradleCmd} --stop`, { cwd: androidDir, stdio: 'ignore', env: { ...process.env, ...extraEnv } });
  } catch (_) {}

  const forceOfflineGradle =
    process.argv.includes('--offline') ||
    process.env.ANDROID_OFFLINE_BUILD === '1' ||
    process.env.GRADLE_OFFLINE === '1';
  const hasCachedGradleDeps = hasGradleCache(localGradleHome);

  if (forceOfflineGradle) {
    console.log('[GRADLE] Running in --offline mode (National Internet / local cache).');
    runCommand(`${gradleCmd} ${gradleTask} --offline --max-workers=2`, androidDir, extraEnv);
  } else {
    try {
      execSync(`${gradleCmd} ${gradleTask} --max-workers=2`, {
        cwd: androidDir,
        stdio: 'inherit',
        env: { ...process.env, ...extraEnv }
      });
    } catch (onlineErr) {
      if (hasCachedGradleDeps) {
        console.warn('\n[GRADLE] Online build failed (possible National Internet / Maven timeout). Retrying automatically in --offline mode using cached dependencies...');
        runCommand(`${gradleCmd} ${gradleTask} --offline --max-workers=2`, androidDir, extraEnv);
      } else {
        throw onlineErr;
      }
    }
  }

  console.log('\n[STEP 4/4] Publishing built package to downloads/...');
  const downloadsDir = path.join(__dirname, 'downloads');
  const publicDownloadsDir = path.join(__dirname, 'public', 'downloads');
  [downloadsDir, publicDownloadsDir].forEach(d => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  });

  if (isAab) {
    const aabSource = aabCandidates.find(p => fs.existsSync(p));
    if (!aabSource) {
      console.error('\n[ERROR] Gradle finished but expected AAB output file was not found.');
      process.exit(1);
    }
    const targetAab = path.join(downloadsDir, `dlkam-android-${flavorName}-v${verInfo.version}.aab`);
    fs.copyFileSync(aabSource, targetAab);
    const sizeMb = (fs.statSync(targetAab).size / (1024 * 1024)).toFixed(2);
    console.log('\n====================================================================');
    console.log(`[SUCCESS] Signed AAB v${verInfo.version} (${sizeMb} MB) is ready for Play / Bazaar / Myket!`);
    console.log(`[FILE]    downloads/dlkam-android-${flavorName}-v${verInfo.version}.aab`);
    console.log('====================================================================');
    return;
  }

  const apkSourcePath = apkCandidates.find(p => fs.existsSync(p)) || null;

  if (apkSourcePath && fs.existsSync(apkSourcePath)) {
    if (isRelease && /-unsigned\.apk$/i.test(apkSourcePath)) {
      console.error('\n[ERROR] Built APK is unsigned and cannot install on phones. Publish aborted.');
      process.exit(1);
    }

    if (isRelease) {
      let localPropsSdk = '';
      if (fs.existsSync(localPropertiesPath)) {
        try {
          const lpContent = fs.readFileSync(localPropertiesPath, 'utf8');
          const m = lpContent.match(/^sdk\.dir\s*=\s*(.+)$/m);
          if (m && m[1]) {
            localPropsSdk = m[1].trim().replace(/\\:/g, ':').replace(/\\\\/g, '\\');
          }
        } catch (_) {}
      }

      const sdkRoot = sdkPath || localPropsSdk || process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
      const exeName = process.platform === 'win32' ? 'apksigner.bat' : 'apksigner';
      let apksignerJar = null;
      let apksignerCmd = null;
      if (sdkRoot) {
        const buildToolsDir = path.join(sdkRoot, 'build-tools');
        if (fs.existsSync(buildToolsDir)) {
          const parseVer = (v) => String(v).split('.').map(n => parseInt(n, 10) || 0);
          const versions = fs.readdirSync(buildToolsDir).sort((a, b) => {
            const pa = parseVer(a);
            const pb = parseVer(b);
            for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
              const diff = (pb[i] || 0) - (pa[i] || 0);
              if (diff !== 0) return diff;
            }
            return 0;
          });
          for (const v of versions) {
            const jarCandidate = path.join(buildToolsDir, v, 'lib', 'apksigner.jar');
            if (fs.existsSync(jarCandidate) && !apksignerJar) {
              apksignerJar = jarCandidate;
            }
            const cmdCandidate = path.join(buildToolsDir, v, exeName);
            if (fs.existsSync(cmdCandidate) && !apksignerCmd) {
              apksignerCmd = cmdCandidate;
            }
            if (apksignerJar && apksignerCmd) break;
          }
        }
      }

      const javaBin = process.env.JAVA_HOME
        ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
        : 'java';
      const jarsignerBin = process.env.JAVA_HOME && fs.existsSync(path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'jarsigner.exe' : 'jarsigner'))
        ? path.join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'jarsigner.exe' : 'jarsigner')
        : 'jarsigner';

      let verifiedWithApksigner = false;
      if (apksignerJar || apksignerCmd) {
        try {
          let verifyOut = '';
          if (apksignerJar) {
            verifyOut = execFileSync(
              fs.existsSync(javaBin) || javaBin === 'java' ? javaBin : 'java',
              ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', apkSourcePath],
              { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
            );
          } else if (process.platform === 'win32') {
            verifyOut = execFileSync(
              'cmd.exe',
              ['/d', '/c', apksignerCmd, 'verify', '--verbose', '--print-certs', apkSourcePath],
              { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
            );
          } else {
            verifyOut = execFileSync(
              apksignerCmd,
              ['verify', '--verbose', '--print-certs', apkSourcePath],
              { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
            );
          }
          const v1Ok = /Verified using v1 scheme.*:\s*true/i.test(verifyOut);
          const v2Ok = /Verified using v2 scheme.*:\s*true/i.test(verifyOut);
          const v3Ok = /Verified using v3 scheme.*:\s*true/i.test(verifyOut);
          const shaMatch = verifyOut.match(/Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/);
          console.log(`   [OK] APK signature verified via apksigner (v1=${v1Ok}, v2=${v2Ok}, v3=${v3Ok}).`);
          if (shaMatch && shaMatch[1]) {
            console.log(`   [CERT] SHA-256: ${shaMatch[1]}`);
          }
          if (!v2Ok) {
            console.error('[ERROR] APK failed mandatory v2 signature verification. Publish aborted.');
            process.exit(1);
          }
          verifiedWithApksigner = true;
        } catch (sigErr) {
          const detail = [sigErr?.stdout, sigErr?.stderr, sigErr?.message].filter(Boolean).join('\n').trim();
          console.error('[ERROR] apksigner verification failed:', detail || sigErr);
          process.exit(1);
        }
      }

      if (!verifiedWithApksigner) {
        try {
          // Do NOT pass -strict: self-signed Android release certificates trigger exit code 16 under -strict.
          const jarOut = execFileSync(
            jarsignerBin,
            ['-verify', apkSourcePath],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
          );
          if (!/jar verified\./i.test(jarOut)) {
            console.error('[ERROR] APK signature verification failed (jarsigner):', jarOut.trim() || 'APK is not verified.');
            process.exit(1);
          }
          console.log('   [OK] APK digital signature verified via jarsigner (install Android SDK build-tools for full v2/v3 apksigner check).');
        } catch (jarErr) {
          const detail = [jarErr?.stdout, jarErr?.stderr, jarErr?.message].filter(Boolean).join('\n').trim();
          console.error('[ERROR] APK signature verification failed (jarsigner):', detail || jarErr);
          process.exit(1);
        }
      }
    }
    const sizeMb = (fs.statSync(apkSourcePath).size / (1024 * 1024)).toFixed(2);
    if (isStore) {
      const storeTarget = path.join(downloadsDir, `dlkam-android-store-v${verInfo.version}.apk`);
      fs.copyFileSync(apkSourcePath, storeTarget);
      console.log('\n====================================================================');
      console.log(`[SUCCESS] Signed Store APK v${verInfo.version} (${sizeMb} MB) is ready for Bazaar / Myket!`);
      console.log(`[FILE]    downloads/dlkam-android-store-v${verInfo.version}.apk`);
      console.log('====================================================================');
      return;
    }

    const targets = [
      path.join(downloadsDir, 'dlkam-android-latest.apk'),
      path.join(downloadsDir, 'sayan-android-latest.apk'),
      path.join(downloadsDir, `dlkam-android-v${verInfo.version}.apk`),
      path.join(publicDownloadsDir, 'dlkam-android-latest.apk'),
      path.join(publicDownloadsDir, 'sayan-android-latest.apk'),
      path.join(publicDownloadsDir, `dlkam-android-v${verInfo.version}.apk`),
      path.join(__dirname, 'payment-system-release.apk'),
      path.join(__dirname, 'dlkam-android-latest.apk')
    ];

    for (const target of targets) {
      fs.copyFileSync(apkSourcePath, target);
    }

    const bgAfter = resolveBlueGreenContext(__dirname);
    if (bgAfter && bgAfter.baseDir && path.resolve(bgAfter.baseDir) !== path.resolve(__dirname)) {
      for (const baseRootName of ['payment-system-release.apk', 'dlkam-android-latest.apk']) {
        try {
          fs.copyFileSync(apkSourcePath, path.join(bgAfter.baseDir, baseRootName));
        } catch (_) {}
      }
    }

    console.log('\n====================================================================');
    console.log(`[SUCCESS] Signed Android APK v${verInfo.version} (${sizeMb} MB) built and published!`);
    console.log(`[LATEST]  downloads/dlkam-android-latest.apk`);
    console.log(`[ARCHIVE] downloads/dlkam-android-v${verInfo.version}.apk`);
    console.log('====================================================================');
  } else {
    console.error('\n[ERROR] Gradle finished but expected signed APK file was not found.');
    process.exit(1);
  }
}

buildAndroid().catch(err => {
  console.error('[ERROR] Unexpected failure during Android build:', err?.message || err);
  process.exit(1);
});
