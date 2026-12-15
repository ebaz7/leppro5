'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

/**
 * Embedded Offline Windows Server + Portable PostgreSQL Orchestrator
 * Runs ONLY in Windows Electron Server Edition (`isServerEdition === true`).
 * Zero runtime downloads: expects bundled `resources/postgres/` (when compiled offline)
 * and bundled `server.js` + `backend/*` + `dist/*` + production `node_modules/*`,
 * executing `server.js` using Electron's own Node runtime (`ELECTRON_RUN_AS_NODE=1`).
 */
class EmbeddedServerManager {
  constructor({ app, rootDir, dataDir }) {
    this.app = app;
    this.rootDir = rootDir || path.resolve(__dirname, '..');
    this.dataDir = dataDir || path.join(app.getPath('userData'), 'server-data');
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
    if (this.logs.length > 250) this.logs.shift();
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

    this.pgStatus = 'starting';
    const binExt = process.platform === 'win32' ? '.exe' : '';
    const initdbBin = path.join(pgRoot, 'bin', `initdb${binExt}`);
    const pgCtlBin = path.join(pgRoot, 'bin', `pg_ctl${binExt}`);
    const psqlBin = path.join(pgRoot, 'bin', `psql${binExt}`);
    const pgPass = this._getOrCreatePgPassword();
    const pgPort = Number(this.config.pgPort) || 5433;
    const pgUser = this.config.pgUser || 'postgres';
    const pgDb = this.config.pgDbName || 'delkam_erp';

    try {
      if (!fs.existsSync(this.pgDataDir)) fs.mkdirSync(this.pgDataDir, { recursive: true });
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
            { windowsHide: true, timeout: 60000 }
          );
        } finally {
          try { if (fs.existsSync(pwFile)) fs.unlinkSync(pwFile); } catch (_) {}
        }
        // Restrict listen_addresses to 127.0.0.1 for security
        const confFile = path.join(this.pgDataDir, 'postgresql.conf');
        fs.appendFileSync(
          confFile,
          `\nlisten_addresses = '127.0.0.1'\nport = ${pgPort}\nmax_connections = 100\nshared_buffers = 128MB\n`,
          'utf8'
        );
      }

      // 2. Check if already running; otherwise start pg_ctl
      const pgLogFile = path.join(this.dataDir, 'postgresql.log');
      let alreadyRunning = false;
      try {
        execFileSync(pgCtlBin, ['-D', this.pgDataDir, 'status'], { windowsHide: true, timeout: 5000 });
        alreadyRunning = true;
      } catch (_) {}

      if (!alreadyRunning) {
        this._appendLog(`اجرای سرویس داخلی PostgreSQL روی پورت 127.0.0.1:${pgPort}...`);
        execFileSync(
          pgCtlBin,
          ['-D', this.pgDataDir, '-l', pgLogFile, '-o', `-p ${pgPort} -h 127.0.0.1`, '-w', 'start'],
          { windowsHide: true, timeout: 30000 }
        );
      }
      this.pgProcStarted = true;

      // 3. Ensure application database exists
      try {
        const existsRes = execFileSync(
          psqlBin,
          ['-h', '127.0.0.1', '-p', String(pgPort), '-U', pgUser, '-d', 'postgres', '-tAc', `SELECT 1 FROM pg_database WHERE datname='${pgDb.replace(/[^a-zA-Z0-9_]/g, '')}'`],
          { env: { ...process.env, PGPASSWORD: pgPass }, windowsHide: true, timeout: 10000 }
        ).toString('utf8').trim();
        if (existsRes !== '1') {
          execFileSync(
            psqlBin,
            ['-h', '127.0.0.1', '-p', String(pgPort), '-U', pgUser, '-d', 'postgres', '-c', `CREATE DATABASE "${pgDb.replace(/[^a-zA-Z0-9_]/g, '')}" ENCODING 'UTF8';`],
            { env: { ...process.env, PGPASSWORD: pgPass }, windowsHide: true, timeout: 15000 }
          );
          this._appendLog(`دیتابیس ${pgDb} در PostgreSQL داخلی ایجاد شد.`);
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
      execFileSync(pgCtlBin, ['-D', this.pgDataDir, '-m', 'fast', 'stop'], { windowsHide: true, timeout: 15000 });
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
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      APP_PORT: String(port),
      PORT: String(port),
      DELKAM_DATA_DIR: this.dataDir,
      DELKAM_AUTH_SECRET: authSecret
    };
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
    const pgRoot = this.getBundledPostgresRoot();
    return {
      isServerEdition: true,
      serverStatus: this.serverStatus,
      pgStatus: this.pgStatus,
      pgBundled: Boolean(pgRoot),
      pgRootPath: pgRoot || '',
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
   * Mints a short-lived local Admin Bearer token directly from the live `.delkam-auth-secret`
   * + an active admin user record in `database.json` so Tray control panel backup/restore actions
   * work cleanly against authenticated `/api/*` routes without any hardcoded credentials.
   */
  _mintLoopbackAdminToken() {
    const secret = this._getOrCreateAuthSecret();
    let adminUser = { id: 'tray-local-admin', username: 'admin', fullName: 'ادمین سرور ویندوز', role: 'مدیر سیستم', permissions: ['ALL'] };
    try {
      const dbPath = path.join(this.dataDir, 'database.json');
      if (fs.existsSync(dbPath)) {
        const raw = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
        const users = Array.isArray(raw?.users) ? raw.users : [];
        const foundAdmin = users.find((u) => {
          const role = String(u?.role || '').toLowerCase();
          const uname = String(u?.username || '').toLowerCase();
          return uname === 'admin' || role.includes('admin') || role.includes('مدیر') || (Array.isArray(u?.permissions) && u.permissions.includes('ALL'));
        });
        if (foundAdmin) {
          adminUser = foundAdmin;
        }
      }
    } catch (_) {}

    const nowSec = Math.floor(Date.now() / 1000);
    const payload = {
      sub: String(adminUser.id || adminUser.username || 'admin'),
      username: String(adminUser.username || 'admin'),
      fullName: String(adminUser.fullName || adminUser.name || adminUser.username || 'ادمین سیستم'),
      role: String(adminUser.role || 'مدیر سیستم'),
      type: 'access',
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

module.exports = { EmbeddedServerManager };
