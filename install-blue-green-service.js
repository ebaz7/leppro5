import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Force clean System32 paths to avoid broken ComSpec / .NET folder collisions
const SYSTEM32_DIR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const NET_EXE = path.join(SYSTEM32_DIR, 'net.exe');
const SC_EXE = path.join(SYSTEM32_DIR, 'sc.exe');
process.env.ComSpec = path.join(SYSTEM32_DIR, 'cmd.exe');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getArg(name, fallback = '') {
  const idx = process.argv.indexOf(name);
  if (idx !== -1 && process.argv[idx + 1]) return String(process.argv[idx + 1]);
  return fallback;
}

const role = getArg('--role').toLowerCase(); // proxy | blue | green
const slotDir = path.resolve(getArg('--dir', __dirname));
const dataDir = path.resolve(getArg('--data-dir', __dirname));
const port = String(getArg('--port', role === 'blue' ? '3001' : role === 'green' ? '3002' : '80'));
const controlPort = String(getArg('--control-port', '3099'));
const workersEnabled = getArg('--workers', role === 'blue' ? 'true' : 'false');
const maxHeapMb = String(getArg('--max-heap', '4096')).replace(/[^0-9]/g, '') || '4096';

if (!['proxy', 'blue', 'green'].includes(role)) {
  console.error('Usage: node install-blue-green-service.js --role <proxy|blue|green> --dir <slotDir> --data-dir <sharedDataDir> --port <port> [--workers true|false]');
  process.exit(1);
}

const ROLE_META = {
  proxy: {
    name: 'PaymentSystem-Proxy',
    xmlBase: 'paymentsystemproxy',
    description: 'Delkam Blue-Green Zero-Downtime Reverse Proxy (Port 80)',
    script: path.join(slotDir, 'scripts', 'blue-green-proxy.mjs'),
    nodeOptions: ['--max-old-space-size=512'],
    env: [
      { name: 'NODE_ENV', value: 'production' },
      { name: 'DELKAM_DATA_DIR', value: dataDir },
      { name: 'PROXY_PORT', value: port },
      { name: 'BG_CONTROL_PORT', value: controlPort },
      { name: 'BG_BLUE_PORT', value: getArg('--blue-port', '3001') },
      { name: 'BG_GREEN_PORT', value: getArg('--green-port', '3002') }
    ]
  },
  blue: {
    name: 'PaymentSystem-Blue',
    xmlBase: 'paymentsystemblue',
    description: 'Delkam ERP Slot BLUE (Zero-Downtime)',
    script: path.join(slotDir, 'server.js'),
    nodeOptions: [`--max-old-space-size=${maxHeapMb}`],
    env: [
      { name: 'NODE_ENV', value: 'production' },
      { name: 'NODE_OPTIONS', value: `--max-old-space-size=${maxHeapMb}` },
      { name: 'PORT', value: port },
      { name: 'APP_PORT', value: port },
      { name: 'DELKAM_DATA_DIR', value: dataDir },
      { name: 'BG_SLOT', value: 'blue' },
      { name: 'BACKGROUND_WORKERS_ENABLED', value: workersEnabled },
      { name: 'PUPPETEER_CACHE_DIR', value: path.join(dataDir, '.puppeteer') },
      { name: 'TEMP', value: path.join(dataDir, 'pgtemp') },
      { name: 'TMP', value: path.join(dataDir, 'pgtemp') }
    ]
  },
  green: {
    name: 'PaymentSystem-Green',
    xmlBase: 'paymentsystemgreen',
    description: 'Delkam ERP Slot GREEN (Zero-Downtime)',
    script: path.join(slotDir, 'server.js'),
    nodeOptions: [`--max-old-space-size=${maxHeapMb}`],
    env: [
      { name: 'NODE_ENV', value: 'production' },
      { name: 'NODE_OPTIONS', value: `--max-old-space-size=${maxHeapMb}` },
      { name: 'PORT', value: port },
      { name: 'APP_PORT', value: port },
      { name: 'DELKAM_DATA_DIR', value: dataDir },
      { name: 'BG_SLOT', value: 'green' },
      { name: 'BACKGROUND_WORKERS_ENABLED', value: workersEnabled },
      { name: 'PUPPETEER_CACHE_DIR', value: path.join(dataDir, '.puppeteer') },
      { name: 'TEMP', value: path.join(dataDir, 'pgtemp') },
      { name: 'TMP', value: path.join(dataDir, 'pgtemp') }
    ]
  }
};

const meta = ROLE_META[role];

function queryService(serviceName) {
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

function findService() {
  const candidates = [`${meta.xmlBase}.exe`, meta.name];
  for (const name of candidates) {
    const out = queryService(name);
    if (out) return { name, out };
  }
  return null;
}

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* wait briefly for Windows SCM registration */ }
}

function startService(name) {
  let found = name ? { name, out: queryService(name) } : findService();
  if (!found || !found.out) {
    for (let i = 0; i < 6; i++) {
      sleepSync(1000);
      found = name ? { name, out: queryService(name) } : findService();
      if (found && found.out) break;
    }
  }
  if (!found || !found.out) {
    console.warn(`> Service "${meta.name}" not found yet.`);
    return;
  }
  if (/\b(RUNNING|START_PENDING)\b/i.test(found.out)) {
    console.log(`> Service "${found.name}" is already running.`);
    return;
  }
  try {
    execFileSync(NET_EXE, ['start', found.name], { stdio: 'inherit', windowsHide: true });
    console.log(`> Started "${found.name}".`);
  } catch {
    execFileSync(SC_EXE, ['start', found.name], { stdio: 'inherit', windowsHide: true });
  }
}

function patchServiceEnvXml(name, envMap = {}) {
  const xmlPath = path.join(slotDir, 'daemon', `${meta.xmlBase}.xml`);
  if (!fs.existsSync(xmlPath)) return false;
  let xml = fs.readFileSync(xmlPath, 'utf8');
  const orig = xml;
  for (const [k, v] of Object.entries(envMap)) {
    const esc = String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const re = new RegExp(`<env\\s+name=["']${k}["'][^>]*\\/>`, 'i');
    if (re.test(xml)) {
      xml = xml.replace(re, `<env name="${k}" value="${esc}"/>`);
    } else if (/<\/service>/i.test(xml)) {
      xml = xml.replace(/<\/service>/i, `\t<env name="${k}" value="${esc}"/>\n</service>`);
    }
  }
  if (xml !== orig) {
    const tmp = `${xmlPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, xml, 'utf8');
    fs.renameSync(tmp, xmlPath);
    console.log(`> Updated daemon XML env for ${name}`);
    return true;
  }
  return false;
}

if (process.argv.includes('--patch-workers')) {
  patchServiceEnvXml(meta.name, { BACKGROUND_WORKERS_ENABLED: workersEnabled });
  process.exit(0);
}

const existing = findService();
if (existing) {
  console.log(`> Service "${existing.name}" already installed.`);
  patchServiceEnvXml(
    existing.name,
    role === 'proxy'
      ? { PROXY_PORT: port, DELKAM_DATA_DIR: dataDir }
      : { PORT: port, APP_PORT: port, DELKAM_DATA_DIR: dataDir, BG_SLOT: role, BACKGROUND_WORKERS_ENABLED: workersEnabled }
  );
  if (!process.argv.includes('--no-start')) startService(existing.name);
  process.exit(0);
}

const { Service } = await import('node-windows');
const svc = new Service({
  name: meta.name,
  description: meta.description,
  script: meta.script,
  workingDirectory: slotDir,
  nodeOptions: meta.nodeOptions,
  env: meta.env
});

svc.on('install', () => {
  console.log(`> Installed Windows Service "${meta.name}".`);
  if (!process.argv.includes('--no-start')) startService();
});

svc.on('alreadyinstalled', () => {
  console.log(`> Windows Service "${meta.name}" already installed.`);
  if (!process.argv.includes('--no-start')) startService();
});

svc.install();
