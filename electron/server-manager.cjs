'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

/**
 * Embedded Offline Windows Server (Desktop 10/11 + Windows Server 2016/2019/2022/2025)
 * + Portable PostgreSQL + Offline Runtime Prerequisite Orchestrator.
 *
 * Runs ONLY in Windows Electron Server Edition (`isServerEdition === true`).
 * Zero runtime downloads: bundles `server.js`, `backend/*`, `dist/*`, `public/*` (fonts + OCR),
 * `node_modules/*`, `resources/postgres/`, `resources/prereqs/`, and `resources/chromium/`.
 */

function isDirWritable(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    const probe = path.join(dirPath, `.write-test-${process.pid}.tmp`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return true;
  } catch (_) {
    return false;
  }
}

function isAsciiPath(p) {
  return typeof p === 'string' && /^[\x20-\x7E]+$/.test(p);
}

function resolveDefaultServerDataDir(app) {
  if (process.env.DELKAM_DATA_DIR) {
    return path.resolve(process.env.DELKAM_DATA_DIR);
  }

  const userDataDir = path.join(app.getPath('userData'), 'server-data');
  if (process.platform !== 'win32') {
    return userDataDir;
  }

  // 1. Preserve existing legacy data directory if already initialized & ASCII-safe
  const hasLegacyData =
    fs.existsSync(path.join(userDataDir, 'database.json')) ||
    fs.existsSync(path.join(userDataDir, 'pgdata', 'PG_VERSION'));
  if (hasLegacyData && isAsciiPath(userDataDir) && isDirWritable(userDataDir)) {
    return userDataDir;
  }

  // 2. Prefer ASCII-safe shared ProgramData on Windows Server / Desktop so PostgreSQL's
  // restricted token works seamlessly even when logged in as Administrator or non-ASCII username
  const programDataRoot = process.env.ProgramData || 'C:\\ProgramData';
  const sharedServerDir = path.join(programDataRoot, 'DlkamOfflineServer', 'server-data');
  if (isAsciiPath(sharedServerDir) && isDirWritable(sharedServerDir)) {
    return sharedServerDir;
  }

  // 3. Fallback to ASCII-safe LocalAppData / system drive path if non-elevated domain policy blocks ProgramData
  const localAppRoot = process.env.LOCALAPPDATA || '';
  const localAsciiCandidate = path.join(localAppRoot, 'DlkamOfflineServer', 'server-data');
  if (localAppRoot && isAsciiPath(localAsciiCandidate) && isDirWritable(localAsciiCandidate)) {
    return localAsciiCandidate;
  }

  if (!isAsciiPath(userDataDir)) {
    const driveFallback = 'C:\\DlkamOfflineServer\\server-data';
    if (isDirWritable(driveFallback)) {
      return driveFallback;
    }
  }

  return userDataDir;
}

class EmbeddedServerManager {
  constructor({ app, rootDir, dataDir }) {
    this.app = app;
    this.rootDir = rootDir || path.resolve(__dirname, '..');
    this.dataDir = dataDir || resolveDefaultServerDataDir(app);
    this.pgDataDir = path.join(this.dataDir, 'pgdata');
    this.configPath = path.join(this.dataDir, 'server-config.json');
    this.pgPassPath = path.join(this.dataDir, '.delkam-pg-pass');

    this.pgProcStarted = false;
    this.serverProc = null;
    this.serverStatus = 'stopped'; // stopped | starting | running | error
    this.pgStatus = 'stopped';     // stopped | starting | running | external | fallback | error
    this.lastError = '';
    this.logs = [];
    this.config = this._loadConfig();
    this.trayWindow = null;
  }

  _appendLog(line) {
    const entry = `[${new Date().toLocaleTimeString('en-GB', { hour12: false })}] ${String(line || '').trim()}`;
    this.logs.push(entry);
    if (this.logs.length > 300) this.logs.shift();
    if (this.trayWindow && !this.trayWindow.isDestroyed()) {
      try {
        this.trayWindow.webContents.send('server-log-line', entry);
      } catch (_) {}
    }
  }

  _loadConfig() {
    const defaults = {
      appPort: 8080,
      pgPort: 5433,
      pgDbName: 'delkam_erp',
      pgUser: 'postgres',
      useBundledPostgres: true,
      externalPgHost: '',
      externalPgPort: 5432,
      externalPgDb: '',
      externalPgUser: '',
      externalPgPassword: ''
    };
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        return { ...defaults, ...(parsed || {}) };
      }
    } catch (_) {}
    return defaults;
  }

  saveConfig(patch = {}) {
    const next = { ...this.config, ...(patch || {}) };
    next.appPort = Math.max(1024, Math.min(65535, Number(next.appPort) || 8080));
    next.pgPort = Math.max(1024, Math.min(65535, Number(next.pgPort) || 5433));
    this.config = next;
    try {
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(next, null, 2), 'utf8');
    } catch (err) {
      this._appendLog(`خطا در ذخیره تنظیمات سرور: ${err.message}`);
    }
    return next;
  }

  _getOrCreatePgPassword() {
    try {
      if (fs.existsSync(this.pgPassPath)) {
        const val = fs.readFileSync(this.pgPassPath, 'utf8').trim();
        if (val.length >= 16) return val;
      }
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      const generated = crypto.randomBytes(24).toString('hex');
      fs.writeFileSync(this.pgPassPath, generated, { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch (_) {
      return crypto.randomBytes(24).toString('hex');
    }
  }

  getBundledPostgresRoot() {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'postgres') : '',
      path.join(this.rootDir, 'resources', 'postgres'),
      path.join(this.rootDir, 'electron', 'vendor', 'postgres-win-x64'),
      path.join(this.rootDir, 'vendor', 'postgres')
    ].filter(Boolean);

    for (const dir of candidates) {
      const binName = process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl';
      if (fs.existsSync(path.join(dir, 'bin', binName))) {
        return dir;
      }
    }
    return null;
  }

  getBundledPrereqsDir() {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'prereqs') : '',
      path.join(this.rootDir, 'resources', 'prereqs'),
      path.join(this.rootDir, 'electron', 'vendor', 'prereqs-win-x64')
    ].filter(Boolean);
    for (const d of candidates) {
      if (fs.existsSync(d)) return d;
    }
    return null;
  }

  getBundledChromiumExecutable() {
    const roots = [
      process.resourcesPath ? path.join(process.resourcesPath, 'chromium') : '',
      path.join(this.rootDir, 'resources', 'chromium'),
      path.join(this.rootDir, 'electron', 'vendor', 'chromium-win-x64'),
      path.join(this.rootDir, '.puppeteer')
    ].filter(Boolean);

    const searchDir = (dir, depth = 0) => {
      try {
        if (!dir || depth > 3 || !fs.existsSync(dir)) return null;
        for (const rel of ['chrome.exe', path.join('chrome-win64', 'chrome.exe'), path.join('chrome-win', 'chrome.exe'), 'chrome']) {
          const cand = path.join(dir, rel);
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
        }
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (ent.isDirectory()) {
            const sub = searchDir(path.join(dir, ent.name), depth + 1);
            if (sub) return sub;
          }
        }
      } catch (_) {}
      return null;
    };

    for (const r of roots) {
      const hit = searchDir(r, 0);
      if (hit) return hit;
    }

    if (process.platform === 'win32') {
      const localApp = process.env.LOCALAPPDATA || '';
      const sysCandidates = [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        localApp ? path.join(localApp, 'Google\\Chrome\\Application\\chrome.exe') : '',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
      ].filter(Boolean);
      for (const c of sysCandidates) {
        if (fs.existsSync(c)) return c;
      }
    }
    return null;
  }

  detectWindowsOsEdition() {
    if (process.platform !== 'win32') return `${os.platform()} ${os.release()}`;
    try {
      const ver = typeof os.version === 'function' ? os.version() : '';
      if (/server/i.test(ver)) return ver;
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', '/v', 'ProductName'],
        { windowsHide: true, timeout: 3000 }
      ).toString('utf8');
      const m = out.match(/ProductName\s+REG_SZ\s+(.+)/i);
      if (m && m[1]) return m[1].trim();
      return ver || `Windows ${os.release()}`;
    } catch (_) {
      return `Windows ${os.release()}`;
    }
  }

  checkVcRuntimeInstalled() {
    if (process.platform !== 'win32') return { installed: true, source: 'non-windows' };
    const winDir = process.env.WINDIR || 'C:\\Windows';
    const sys32 = path.join(winDir, 'System32');
    const hasSysDlls =
      fs.existsSync(path.join(sys32, 'vcruntime140.dll')) &&
      fs.existsSync(path.join(sys32, 'msvcp140.dll'));
    if (hasSysDlls) return { installed: true, source: 'System32' };

    const prereqDir = this.getBundledPrereqsDir();
    const pgRoot = this.getBundledPostgresRoot();
    const bundledDllDirs = [prereqDir, pgRoot ? path.join(pgRoot, 'bin') : ''].filter(Boolean);
    for (const d of bundledDllDirs) {
      if (fs.existsSync(path.join(d, 'vcruntime140.dll'))) {
        return { installed: true, source: 'bundled-dll' };
      }
    }
    return {
      installed: false,
      hasOfflineInstaller: Boolean(prereqDir && fs.existsSync(path.join(prereqDir, 'vc_redist.x64.exe'))),
      source: 'missing'
    };
  }

  installBundledVcRuntimeIfMissing() {
    if (process.platform !== 'win32') return false;
    const status = this.checkVcRuntimeInstalled();
    if (status.installed) return true;
    const prereqDir = this.getBundledPrereqsDir();
    const redist = prereqDir ? path.join(prereqDir, 'vc_redist.x64.exe') : '';
    if (!redist || !fs.existsSync(redist)) return false;
    try {
      this._appendLog('در حال نصب آفلاین پیش‌نیاز Visual C++ x64 Runtime...');
      execFileSync(redist, ['/install', '/quiet', '/norestart'], { windowsHide: true, timeout: 120000 });
      this._appendLog('پیش‌نیاز Visual C++ x64 Runtime با موفقیت نصب شد.');
      return true;
    } catch (err) {
      this._appendLog(`هشدار نصب Visual C++ Runtime: ${err?.message || err}`);
      return false;
    }
  }

  _ensurePgDataAcl(targetDir) {
    if (process.platform !== 'win32') return;
    try {
      // Grant BUILTIN\Users (SID *S-1-5-32-545) & Authenticated Users (*S-1-5-11) full inherited access
      // so PostgreSQL pg_ctl restricted token succeeds on BOTH Windows Server (Administrator) and Windows Desktop
      execFileSync(
        'icacls',
        [targetDir, '/grant', '*S-1-5-32-545:(OI)(CI)F', '/grant', '*S-1-5-11:(OI)(CI)F', '/T', '/C', '/Q'],
        { windowsHide: true, timeout: 15000 }
      );
    } catch (_) {}
  }

  _buildPgEnv(pgRoot, extra = {}) {
    const prereqDir = this.getBundledPrereqsDir();
    const frontPaths = [
      path.join(pgRoot, 'bin'),
      path.join(pgRoot, 'lib'),
      prereqDir || ''
    ].filter(Boolean);
    const mergedPath = [...frontPaths, process.env.PATH || process.env.Path || ''].join(path.delimiter);
    return {
      ...process.env,
      PATH: mergedPath,
      Path: mergedPath,
      PGDATA: this.pgDataDir,
      PGCLIENTENCODING: 'UTF8',
      LC_ALL: 'C',
      LANG: 'C',
      ...extra
    };
  }

  ensureFirewallRule(port = this.config.appPort) {
    if (process.platform !== 'win32') {
      return { ok: true, message: 'فایروال فقط روی ویندوز اعمال می‌شود.' };
    }
    const cleanPort = Math.max(1024, Math.min(65535, Number(port) || 8080));
    const ruleName = `Delkam Offline Server Port ${cleanPort}`;
    try {
      try {
        execFileSync('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${ruleName}`], {
          windowsHide: true,
          timeout: 8000
        });
      } catch (_) {}
      execFileSync(
        'netsh',
        [
          'advfirewall', 'firewall', 'add', 'rule',
          `name=${ruleName}`, 'dir=in', 'action=allow',
          'protocol=TCP', `localport=${cleanPort}`, 'enable=yes', 'profile=any'
        ],
        { windowsHide: true, timeout: 10000 }
      );
      this._appendLog(`قانون فایروال ویندوز برای پورت TCP ${cleanPort} ثبت شد.`);
      return { ok: true, message: `پورت ${cleanPort} در فایروال ویندوز برای شبکه باز شد.` };
    } catch (err) {
      return {
        ok: false,
        message: `برای ثبت خودکار قانون فایروال، یک‌بار با دسترسی Administrator اجرا کنید (${err?.message || 'Access denied'}).`
      };
    }
  }

  getAutoStartEnabled() {
    try {
      if (this.app && typeof this.app.getLoginItemSettings === 'function') {
        return Boolean(this.app.getLoginItemSettings().openAtLogin);
      }
    } catch (_) {}
    return false;
  }

  setAutoStartEnabled(enabled) {
    try {
      if (this.app && typeof this.app.setLoginItemSettings === 'function') {
        this.app.setLoginItemSettings({
          openAtLogin: Boolean(enabled),
          args: ['--edition=server', '--minimized']
        });
        return { ok: true, enabled: Boolean(enabled) };
      }
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
    return { ok: false, error: 'Unsupported' };
  }

  checkPrerequisites() {
    const pgRoot = this.getBundledPostgresRoot();
    const vc = this.checkVcRuntimeInstalled();
    const chromePath = this.getBundledChromiumExecutable();
    const fontsDir = path.join(this.rootDir, 'public', 'fonts');
    const tesseractDir = path.join(this.rootDir, 'public', 'tesseract');
    const fontsCount = fs.existsSync(fontsDir)
      ? fs.readdirSync(fontsDir).filter((f) => /\.(woff2?|ttf|otf)$/i.test(f)).length
      : 0;
    const tesseractReady = fs.existsSync(path.join(tesseractDir, 'worker.min.js')) &&
      fs.existsSync(path.join(tesseractDir, 'lang-data', 'fas.traineddata.gz'));

    return {
      osEdition: this.detectWindowsOsEdition(),
      isAsciiDataDir: isAsciiPath(this.dataDir),
      dataDirWritable: isDirWritable(this.dataDir),
      vcRuntimeReady: vc.installed,
      vcRuntimeSource: vc.source,
      pgBundled: Boolean(pgRoot),
      pgRootPath: pgRoot || '',
      chromiumReady: Boolean(chromePath),
      chromiumPath: chromePath || '',
      fontsReady: fontsCount > 0,
      fontsCount,
      tesseractReady,
      autoStartEnabled: this.getAutoStartEnabled()
    };
  }

  getLanUrls() {
    const port = Number(this.config.appPort) || 8080;
    const urls = [`http://127.0.0.1:${port}`];
    try {
      const nets = os.networkInterfaces();
      for (const ifaces of Object.values(nets || {})) {
        for (const iface of ifaces || []) {
          if (iface && iface.family === 'IPv4' && !iface.internal && iface.address) {
            urls.push(`http://${iface.address}:${port}`);
          }
        }
      }
    } catch (_) {}
    return Array.from(new Set(urls));
  }

  async _ensureAndStartPortablePostgres() {
    const pgRoot = this.getBundledPostgresRoot();
    if (!this.config.useBundledPostgres || !pgRoot) {
      if (this.config.externalPgHost && this.config.externalPgDb && this.config.externalPgUser) {
        this.pgStatus = 'external';
        this._appendLog(`اتصال به PostgreSQL خارجی (${this.config.externalPgHost}:${this.config.externalPgPort})`);
        return {
          host: this.config.externalPgHost,
          port: String(this.config.externalPgPort || 5432),
          dbName: this.config.externalPgDb,
          user: this.config.externalPgUser,
          password: this.config.externalPgPassword || ''
        };
      }
      this.pgStatus = 'fallback';
      this._appendLog('پکیج Portable PostgreSQL یافت نشد؛ استفاده از موتور ذخیره داخلی / تنظیمات محیطی.');
      return null;
    }

    // Ensure VC++ Runtime on clean Windows Server / Windows Desktop before running postgres.exe
    this.installBundledVcRuntimeIfMissing();

    this.pgStatus = 'starting';
    const binExt = process.platform === 'win32' ? '.exe' : '';
    const initdbBin = path.join(pgRoot, 'bin', `initdb${binExt}`);
    const pgCtlBin = path.join(pgRoot, 'bin', `pg_ctl${binExt}`);
    const psqlBin = path.join(pgRoot, 'bin', `psql${binExt}`);
    const pgPass = this._getOrCreatePgPassword();
    const pgPort = Number(this.config.pgPort) || 5433;
    const pgUser = this.config.pgUser || 'postgres';
    const pgDb = this.config.pgDbName || 'delkam_erp';
    const pgEnv = this._buildPgEnv(pgRoot);

    try {
      if (!fs.existsSync(this.pgDataDir)) fs.mkdirSync(this.pgDataDir, { recursive: true });
      this._ensurePgDataAcl(this.dataDir);
      const pgVerFile = path.join(this.pgDataDir, 'PG_VERSION');

      // 1. Initialize cluster if first run
      if (!fs.existsSync(pgVerFile)) {
        this._appendLog('راه‌اندازی اولیه کلاستر دیتابیس Portable PostgreSQL (UTF-8)...');
        const pwFile = path.join(this.dataDir, '.tmp-pg-pw.txt');
        fs.writeFileSync(pwFile, pgPass, 'utf8');
        try {
          execFileSync(
            initdbBin,
            ['-D', this.pgDataDir, '-U', pgUser, '--encoding=UTF8', '--locale=C', '--auth=scram-sha-256', '--pwfile=' + pwFile],
            { env: pgEnv, windowsHide: true, timeout: 60000 }
          );
        } finally {
          try { if (fs.existsSync(pwFile)) fs.unlinkSync(pwFile); } catch (_) {}
        }
        const confFile = path.join(this.pgDataDir, 'postgresql.conf');
        fs.appendFileSync(
          confFile,
          `\nlisten_addresses = '127.0.0.1'\nport = ${pgPort}\nmax_connections = 120\nshared_buffers = 128MB\n`,
          'utf8'
        );
        this._ensurePgDataAcl(this.pgDataDir);
      }

      // 2. Check if already running; recover stale postmaster.pid after unexpected Windows Server shutdown
      const pgLogFile = path.join(this.dataDir, 'postgresql.log');
      const pidFile = path.join(this.pgDataDir, 'postmaster.pid');
      let alreadyRunning = false;
      try {
        execFileSync(pgCtlBin, ['-D', this.pgDataDir, 'status'], { env: pgEnv, windowsHide: true, timeout: 5000 });
        alreadyRunning = true;
      } catch (_) {}

      if (!alreadyRunning && fs.existsSync(pidFile)) {
        try {
          fs.unlinkSync(pidFile);
          this._appendLog('فایل قفل قدیمی postmaster.pid پاکسازی شد.');
        } catch (_) {}
      }

      if (!alreadyRunning) {
        this._appendLog(`اجرای سرویس داخلی PostgreSQL روی پورت 127.0.0.1:${pgPort}...`);
        execFileSync(
          pgCtlBin,
          ['-D', this.pgDataDir, '-l', pgLogFile, '-o', `-p ${pgPort} -h 127.0.0.1`, '-w', 'start'],
          { env: pgEnv, windowsHide: true, timeout: 35000 }
        );
      }
      this.pgProcStarted = true;

      // 3. Ensure application database exists
      try {
        const cleanDb = pgDb.replace(/[^a-zA-Z0-9_]/g, '') || 'delkam_erp';
        const existsRes = execFileSync(
          psqlBin,
          ['-h', '127.0.0.1', '-p', String(pgPort), '-U', pgUser, '-d', 'postgres', '-tAc', `SELECT 1 FROM pg_database WHERE datname='${cleanDb}'`],
          { env: { ...pgEnv, PGPASSWORD: pgPass }, windowsHide: true, timeout: 10000 }
        ).toString('utf8').trim();
        if (existsRes !== '1') {
          execFileSync(
            psqlBin,
            ['-h', '127.0.0.1', '-p', String(pgPort), '-U', pgUser, '-d', 'postgres', '-c', `CREATE DATABASE "${cleanDb}" ENCODING 'UTF8';`],
            { env: { ...pgEnv, PGPASSWORD: pgPass }, windowsHide: true, timeout: 15000 }
          );
          this._appendLog(`دیتابیس ${cleanDb} در PostgreSQL داخلی ایجاد شد.`);
        }
      } catch (dbErr) {
        this._appendLog(`هشدار بررسی دیتابیس PostgreSQL: ${dbErr.message}`);
      }

      this.pgStatus = 'running';
      this._appendLog(`سرویس PostgreSQL داخلی فعال است (127.0.0.1:${pgPort}).`);
      return {
        host: '127.0.0.1',
        port: String(pgPort),
        dbName: pgDb,
        user: pgUser,
        password: pgPass
      };
    } catch (err) {
      this.pgStatus = 'error';
      this.lastError = err?.message || String(err);
      this._appendLog(`خطا در راه‌اندازی Portable PostgreSQL: ${this.lastError}`);
      return null;
    }
  }

  _stopPortablePostgres() {
    const pgRoot = this.getBundledPostgresRoot();
    if (!pgRoot || !this.pgProcStarted) return;
    try {
      const binExt = process.platform === 'win32' ? '.exe' : '';
      const pgCtlBin = path.join(pgRoot, 'bin', `pg_ctl${binExt}`);
      execFileSync(pgCtlBin, ['-D', this.pgDataDir, '-m', 'fast', 'stop'], {
        env: this._buildPgEnv(pgRoot),
        windowsHide: true,
        timeout: 15000
      });
      this._appendLog('سرویس PostgreSQL داخلی متوقف شد.');
    } catch (err) {
      this._appendLog(`هشدار توقف PostgreSQL: ${err.message}`);
    } finally {
      this.pgProcStarted = false;
      this.pgStatus = 'stopped';
    }
  }

  _getOrCreateAuthSecret() {
    const secretFile = path.join(this.dataDir, '.delkam-auth-secret');
    try {
      if (fs.existsSync(secretFile)) {
        const val = fs.readFileSync(secretFile, 'utf8').trim();
        if (val.length >= 32) return val;
      }
      if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
      const generated = crypto.randomBytes(48).toString('hex');
      fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch (_) {
      return crypto.randomBytes(48).toString('hex');
    }
  }

  async _waitForHealth(port, timeoutMs = 25000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const ok = await new Promise((resolve) => {
        const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 2000 }, (res) => {
          res.resume();
          resolve(res.statusCode >= 200 && res.statusCode < 500);
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => { try { req.destroy(); } catch (_) {} resolve(false); });
      });
      if (ok) return true;
      await new Promise((r) => setTimeout(r, 350));
    }
    return false;
  }

  async start() {
    if (this.serverProc && !this.serverProc.killed && this.serverStatus === 'running') {
      return this.getStatus();
    }

    this.lastError = '';
    this.serverStatus = 'starting';
    const pgConn = await this._ensureAndStartPortablePostgres();
    const port = Number(this.config.appPort) || 8080;
    const serverScript = path.join(this.rootDir, 'server.js');
    if (!fs.existsSync(serverScript)) {
      this.serverStatus = 'error';
      this.lastError = 'فایل server.js در بسته سرور یافت نشد.';
      this._appendLog(this.lastError);
      return this.getStatus();
    }

    const authSecret = this._getOrCreateAuthSecret();
    const chromeExec = this.getBundledChromiumExecutable();
    const prereqDir = this.getBundledPrereqsDir();
    const extraPath = [prereqDir || ''].filter(Boolean);
    const mergedPath = [...extraPath, process.env.PATH || process.env.Path || ''].join(path.delimiter);

    const env = {
      ...process.env,
      PATH: mergedPath,
      Path: mergedPath,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      APP_PORT: String(port),
      PORT: String(port),
      DELKAM_DATA_DIR: this.dataDir,
      DELKAM_AUTH_SECRET: authSecret
    };
    if (chromeExec) {
      env.PUPPETEER_EXECUTABLE_PATH = chromeExec;
    }
    if (pgConn) {
      env.SQL_HOST = pgConn.host;
      env.SQL_PORT = pgConn.port;
      env.SQL_DB_NAME = pgConn.dbName;
      env.SQL_USER = pgConn.user;
      env.SQL_PASSWORD = pgConn.password;
    }

    this._appendLog(`در حال اجرای هسته سرور دلکام روی پورت ${port}...`);
    const proc = spawn(process.execPath, [serverScript, '--port', String(port)], {
      cwd: this.rootDir,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.serverProc = proc;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      String(chunk || '').split(/\r?\n/).filter(Boolean).forEach((l) => this._appendLog(l));
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      String(chunk || '').split(/\r?\n/).filter(Boolean).forEach((l) => this._appendLog(`[ERR] ${l}`));
    });
    proc.on('exit', (code) => {
      this._appendLog(`هسته سرور با کد ${code} متوقف شد.`);
      if (this.serverProc === proc) {
        this.serverProc = null;
        if (this.serverStatus !== 'stopped') {
          this.serverStatus = code === 0 ? 'stopped' : 'error';
        }
      }
    });

    const healthy = await this._waitForHealth(port, 30000);
    if (healthy) {
      this.serverStatus = 'running';
      this._appendLog(`سرور آماده سرویس‌دهی در ${this.getLanUrls().join(' | ')}`);
    } else {
      this.serverStatus = 'error';
      this.lastError = 'مهلت پاسخ‌دهی سرور به پایان رسید.';
      this._appendLog(this.lastError);
    }
    return this.getStatus();
  }

  async stop() {
    this.serverStatus = 'stopped';
    if (this.serverProc && !this.serverProc.killed) {
      try {
        this.serverProc.kill('SIGTERM');
      } catch (_) {}
      await new Promise((r) => setTimeout(r, 600));
      try {
        if (this.serverProc && !this.serverProc.killed) this.serverProc.kill('SIGKILL');
      } catch (_) {}
      this.serverProc = null;
    }
    this._stopPortablePostgres();
    return this.getStatus();
  }

  async restart() {
    await this.stop();
    return await this.start();
  }

  getStatus() {
    const prereqs = this.checkPrerequisites();
    return {
      isServerEdition: true,
      serverStatus: this.serverStatus,
      pgStatus: this.pgStatus,
      pgBundled: prereqs.pgBundled,
      pgRootPath: prereqs.pgRootPath,
      prerequisites: prereqs,
      dataDir: this.dataDir,
      config: {
        ...this.config,
        externalPgPassword: this.config.externalPgPassword ? '********' : ''
      },
      lanUrls: this.getLanUrls(),
      localUrl: `http://127.0.0.1:${Number(this.config.appPort) || 8080}`,
      lastError: this.lastError,
      logs: this.logs.slice(-80)
    };
  }

  /**
   * Mints a short-lived local Admin Bearer token matching `backend/security-service.js`
   * (`typ: 'access'`, `usr`, `role`, `roles`, `pv`) so Tray Control Panel 3-way backups
   * authenticate seamlessly without hardcoded credentials.
   */
  _mintLoopbackAdminToken() {
    const secret = this._getOrCreateAuthSecret();
    let adminUser = { id: 'tray-local-admin', username: 'admin', role: 'admin', roles: ['admin'], passwordUpdatedAt: 0 };
    try {
      const dbPath = path.join(this.dataDir, 'database.json');
      if (fs.existsSync(dbPath)) {
        const raw = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
        const users = Array.isArray(raw?.users) ? raw.users : [];
        const foundAdmin = users.find((u) => {
          const role = String(u?.role || '').toLowerCase();
          const roles = Array.isArray(u?.roles) ? u.roles.map((r) => String(r).toLowerCase()) : [];
          return (
            u?.isSuperAdmin === true ||
            role === 'admin' ||
            roles.includes('admin') ||
            String(u?.username || '').toLowerCase() === 'admin'
          );
        });
        if (foundAdmin) {
          adminUser = foundAdmin;
        }
      }
    } catch (_) {}

    const nowSec = Math.floor(Date.now() / 1000);
    const payload = {
      typ: 'access',
      sid: crypto.randomBytes(12).toString('hex'),
      sub: String(adminUser.id || adminUser._id || ''),
      usr: String(adminUser.username || 'admin'),
      role: String(adminUser.role || 'admin'),
      roles: Array.isArray(adminUser.roles) ? adminUser.roles.map(String) : ['admin'],
      pv: Number(adminUser.passwordUpdatedAt || 0) || 0,
      iat: nowSec,
      exp: nowSec + 3600
    };
    const b64url = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const hdr = b64url({ alg: 'HS256', typ: 'JWT' });
    const body = b64url(payload);
    const sig = crypto.createHmac('sha256', secret).update(`${hdr}.${body}`).digest('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    return `${hdr}.${body}.${sig}`;
  }

  async callLocalApiJson(apiPath, method = 'GET', bodyObj = null) {
    const port = Number(this.config.appPort) || 8080;
    const token = this._mintLoopbackAdminToken();
    const res = await fetch(`http://127.0.0.1:${port}${apiPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(bodyObj ? { 'Content-Type': 'application/json' } : {})
      },
      body: bodyObj ? JSON.stringify(bodyObj) : undefined
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : {}; } catch (_) { parsed = { raw: text }; }
    if (!res.ok) {
      throw new Error(parsed?.error || parsed?.message || `HTTP_${res.status}`);
    }
    return parsed;
  }

  async downloadLocalApiToFile(apiPath, destFilePath) {
    const port = Number(this.config.appPort) || 8080;
    const token = this._mintLoopbackAdminToken();
    const res = await fetch(`http://127.0.0.1:${port}${apiPath}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(txt || `HTTP_${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(destFilePath, buf);
    return { size: buf.length, filePath: destFilePath };
  }
}

module.exports = { EmbeddedServerManager, resolveDefaultServerDataDir, isAsciiPath };
