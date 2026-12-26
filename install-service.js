import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { execFileSync } from 'child_process';
import dotenv from 'dotenv';

// CRITICAL FIX: If the user's Windows environment variables are corrupted (e.g. ComSpec is missing a backslash like C:\WindowsSystem32),
// it will cause ALL child_process.exec calls to pop up a "Windows cannot find..." alert box.
// We force the correct cmd.exe path here to bypass any corrupted environment variables.
const SYSTEM32_DIR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const cmdPath = path.join(SYSTEM32_DIR, 'cmd.exe');
const NET_EXE = path.join(SYSTEM32_DIR, 'net.exe');
const SC_EXE = path.join(SYSTEM32_DIR, 'sc.exe');
process.env.ComSpec = cmdPath;
process.env.comspec = cmdPath;
process.env.COMSPEC = cmdPath;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INSTALL_DIR = __dirname;

// Read config from .env if exists
dotenv.config();
const port = process.env.APP_PORT || process.env.PORT || '3000';
const proxy = process.env.PROXY_URL || '';

const PG_TEMP_DIR = path.join(INSTALL_DIR, 'pgtemp');
if (!fs.existsSync(PG_TEMP_DIR)) {
  try { fs.mkdirSync(PG_TEMP_DIR, { recursive: true }); } catch {}
}

const maxHeapMb = String(process.env.NODE_MAX_OLD_SPACE_MB || '4096').replace(/[^0-9]/g, '') || '4096';

function ensureDaemonXmlHeapLimit(installDir, heapMb) {
  const xmlPath = path.join(installDir, 'daemon', 'paymentsystem.xml');
  if (!fs.existsSync(xmlPath)) return false;
  try {
    let xml = fs.readFileSync(xmlPath, 'utf8');
    const original = xml;
    const heapFlag = `--max-old-space-size=${heapMb}`;

    // 1. Update or inject <argument>--max-old-space-size=4096</argument> before node script/wrapper argument
    if (/<argument>--max-old-space-size=\d+<\/argument>/i.test(xml)) {
      xml = xml.replace(/<argument>--max-old-space-size=\d+<\/argument>/gi, `<argument>${heapFlag}</argument>`);
    } else if (/<argument>--harmony<\/argument>/i.test(xml)) {
      xml = xml.replace(/<argument>--harmony<\/argument>/i, `<argument>--harmony</argument>\n\t<argument>${heapFlag}</argument>`);
    } else if (/<executable>[^<]*<\/executable>/i.test(xml)) {
      xml = xml.replace(/(<executable>[^<]*<\/executable>)/i, `$1\n\t<argument>${heapFlag}</argument>`);
    }

    // 2. Update or inject <env name="NODE_OPTIONS" value="--max-old-space-size=4096"/>
    if (/<env\s+name=["']NODE_OPTIONS["'][^>]*\/>/i.test(xml)) {
      xml = xml.replace(
        /<env\s+name=["']NODE_OPTIONS["'][^>]*\/>/i,
        `<env name="NODE_OPTIONS" value="${heapFlag}"/>`
      );
    } else if (/<\/service>/i.test(xml)) {
      xml = xml.replace(/<\/service>/i, `\t<env name="NODE_OPTIONS" value="${heapFlag}"/>\n</service>`);
    }

    if (xml !== original) {
      const tmpPath = `${xmlPath}.tmp-${process.pid}`;
      fs.writeFileSync(tmpPath, xml, 'utf8');
      fs.renameSync(tmpPath, xmlPath);
      console.log(`> Patched daemon/paymentsystem.xml with ${heapFlag} (V8 heap limit).`);
      return true;
    }
    return false;
  } catch (err) {
    console.warn('> Could not patch daemon/paymentsystem.xml:', err?.message || err);
    return false;
  }
}

function queryWindowsService(serviceName) {
  if (process.platform !== 'win32') return null;
  try {
    return execFileSync(SC_EXE, ['query', serviceName], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
  } catch {
    return null;
  }
}

function findInstalledServiceName() {
  const candidates = ['paymentsystem.exe', 'PaymentSystem'];
  for (const name of candidates) {
    const out = queryWindowsService(name);
    if (out) return { name, statusText: out };
  }
  return null;
}

// Start the Windows service directly via full System32\net.exe (never node-windows svc.start() / elevate.vbs),
// which avoids ShellExecute("NET", ...) colliding with any ".NET" file/folder in the install directory.
function startServiceDirectly(preferredName) {
  if (process.platform !== 'win32') return false;
  const candidates = preferredName
    ? [preferredName, 'paymentsystem.exe', 'PaymentSystem'].filter((v, i, a) => a.indexOf(v) === i)
    : ['paymentsystem.exe', 'PaymentSystem'];

  for (const name of candidates) {
    const statusText = queryWindowsService(name);
    if (!statusText) continue;

    if (/\b(RUNNING|START_PENDING)\b/i.test(statusText)) {
      console.log(`> Windows Service "${name}" is already running.`);
      return true;
    }

    try {
      execFileSync(NET_EXE, ['start', name], { stdio: 'inherit', windowsHide: true });
      console.log(`> Windows Service "${name}" started successfully.`);
      return true;
    } catch {
      try {
        execFileSync(SC_EXE, ['start', name], { stdio: 'inherit', windowsHide: true });
        console.log(`> Windows Service "${name}" start requested via sc.exe.`);
        return true;
      } catch (scErr) {
        console.warn(`> Could not start Windows Service "${name}":`, scErr?.message || scErr);
        return false;
      }
    }
  }

  console.warn('> Windows Service not found via sc.exe after install.');
  return false;
}

if (process.argv.includes('--patch-xml-only')) {
  ensureDaemonXmlHeapLimit(INSTALL_DIR, maxHeapMb);
  process.exit(0);
}

console.log("---------------------------------------------------------");
console.log("   Payment System - Windows Service Installer            ");
console.log(`   Configured Port: ${port}`);
if (proxy) {
  console.log(`   Configured Proxy: ${proxy}`);
}
console.log("---------------------------------------------------------");

ensureDaemonXmlHeapLimit(INSTALL_DIR, maxHeapMb);

// If the service is already installed on Windows, patch XML and start directly without invoking node-windows elevate.vbs.
const existingService = findInstalledServiceName();
if (existingService) {
  console.log(`> Service "${existingService.name}" is already installed.`);
  if (!process.argv.includes('--no-start')) {
    startServiceDirectly(existingService.name);
  }
  process.exit(0);
}

const { Service } = await import('node-windows');

const svc = new Service({
  name: 'PaymentSystem',
  description: 'Payment Order Management System Web Server',
  script: path.join(INSTALL_DIR, 'server.js'), 
  workingDirectory: INSTALL_DIR,
  nodeOptions: [
      `--max-old-space-size=${maxHeapMb}`
  ],
  env: [
      { name: "NODE_ENV", value: "production" },
      { name: "NODE_OPTIONS", value: `--max-old-space-size=${maxHeapMb}` },
      { name: "PORT", value: port },
      { name: "PUPPETEER_CACHE_DIR", value: path.join(INSTALL_DIR, '.puppeteer') },
      { name: "TEMP", value: PG_TEMP_DIR },
      { name: "TMP", value: PG_TEMP_DIR },
      ...(proxy ? [{ name: "PROXY_URL", value: proxy }] : [])
  ]
});

svc.on('install', function() {
  ensureDaemonXmlHeapLimit(INSTALL_DIR, maxHeapMb);
  console.log('> Service installed successfully! Starting...');
  if (!process.argv.includes('--no-start')) {
    startServiceDirectly();
  }
});

svc.on('alreadyinstalled', function() {
  ensureDaemonXmlHeapLimit(INSTALL_DIR, maxHeapMb);
  console.log('Service already installed. Starting...');
  if (!process.argv.includes('--no-start')) {
    startServiceDirectly();
  }
});

svc.install();
