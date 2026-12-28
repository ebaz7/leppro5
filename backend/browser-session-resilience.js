import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import puppeteer from 'puppeteer';

/**
 * Shared production-safe browser session resilience helpers for Windows (Blue-Green / NTFS)
 * and Linux containers. Used by Purchasing WhatsApp lines and Bale Web user sessions.
 *
 * Design guarantees:
 * 1. Exact folder-boundary matching when terminating orphaned Chromium/Chrome/Edge processes
 *    so cleaning `session-purchase_line_session` can NEVER kill `session-purchase_line_session_2`
 *    or `bale_web_auth`.
 * 2. Fixes Windows PowerShell `Get-CimInstance Win32_Process | Stop-Process` bug
 *    (`Win32_Process` exposes `ProcessId`, not `Id`) and uses `taskkill /PID <pid> /T /F`
 *    so child renderer/GPU/crashpad processes release NTFS file handles immediately.
 * 3. Removes ONLY stale Chromium lockfiles (`SingletonLock`, `SingletonSocket`,
 *    `SingletonCookie`, `DevToolsActivePort`, `lockfile`) — preserves cookies, IndexedDB,
 *    Local Storage, and session authentication intact across restarts and updates.
 * 4. Retries transient Windows `EPERM` / `EBUSY` / `ENOTEMPTY` errors cleanly on file/dir ops.
 */

const STALE_LOCK_EXACT_NAMES = new Set([
    'singletonlock',
    'singletonsocket',
    'singletoncookie',
    'devtoolsactiveport',
    'lockfile',
    'runningchromeversion'
]);

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES', 'EMFILE']);

export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

export function isRetryableWindowsFsError(err) {
    const code = String(err?.code || '').toUpperCase();
    if (RETRYABLE_FS_CODES.has(code)) return true;
    const msg = String(err?.message || err || '');
    return /\b(EPERM|EBUSY|ENOTEMPTY|EACCES)\b/i.test(msg);
}

export function isBrowserAlreadyRunningError(err) {
    const msg = String(err?.message || err || '');
    return /browser is already running|userDataDir|singletonlock|processsingleton|profile appears to be in use|Target closed|Session closed/i.test(msg);
}

export function isTransientLaunchError(err) {
    const msg = String(err?.message || err || '');
    return (
        isBrowserAlreadyRunningError(err) ||
        isRetryableWindowsFsError(err) ||
        /ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_CONNECTION_REFUSED|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|Navigation timeout|Execution context was destroyed/i.test(msg)
    );
}

export function findChromeExecutable() {
    if (process.env.PUPPETEER_EXECUTABLE_PATH && fs.existsSync(process.env.PUPPETEER_EXECUTABLE_PATH)) {
        return process.env.PUPPETEER_EXECUTABLE_PATH;
    }
    try {
        const pPath = puppeteer.executablePath();
        if (pPath && fs.existsSync(pPath)) return pPath;
    } catch {}

    const candidates = process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe') : null,
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft\\Edge\\Application\\msedge.exe') : null
        ].filter(Boolean)
        : process.platform === 'darwin'
            ? [
                '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
            ]
            : [
                '/usr/bin/google-chrome',
                '/usr/bin/google-chrome-stable',
                '/usr/bin/chromium',
                '/usr/bin/chromium-browser',
                '/snap/bin/chromium'
            ];

    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

/**
 * Safely escape a string for single-quoted PowerShell literal usage.
 */
function escapePowerShellSingleQuoted(value) {
    return String(value || '').replace(/'/g, "''");
}

/**
 * Build exact PowerShell command to list PIDs of Chrome/Edge/Chromium processes
 * whose CommandLine references the exact session folder token with a strict boundary.
 */
export function buildWindowsFindBrowserPidsScript(sessionFolder) {
    const safeFolder = String(sessionFolder || '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeFolder) return '';
    const regexFolder = safeFolder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Strict trailing boundary regex: avoids matching `session-foo_2` when targeting `session-foo`.
    const pattern = `(?:[\\\\/])${regexFolder}(?:[\\\\/"'\\s]|$)`;
    const psPattern = escapePowerShellSingleQuoted(pattern);
    return [
        `$p = '${psPattern}';`,
        `Get-CimInstance Win32_Process | Where-Object {`,
        `  $_.Name -match '^(chrome|chromium|msedge|chrome_headless_shell|headless_shell)(\\.exe)?$' -and`,
        `  $_.CommandLine -and`,
        `  ($_.CommandLine -match $p)`,
        `} | ForEach-Object { $_.ProcessId }`
    ].join(' ');
}

/**
 * Find orphaned browser PIDs holding a specific session folder.
 */
export function findBrowserPidsForSession(sessionFolder) {
    const safeFolder = String(sessionFolder || '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeFolder) return [];
    const pids = new Set();
    try {
        if (process.platform === 'win32') {
            const psScript = buildWindowsFindBrowserPidsScript(safeFolder);
            if (!psScript) return [];
            const out = execFileSync(
                'powershell',
                ['-NoProfile', '-NonInteractive', '-Command', psScript],
                { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, windowsHide: true }
            );
            for (const line of String(out || '').split(/\r?\n/)) {
                const n = Number(line.trim());
                if (Number.isInteger(n) && n > 0 && n !== process.pid) pids.add(n);
            }
        } else {
            const regex = `${safeFolder}(/|\\s|"|'|$)`;
            try {
                const out = execFileSync('pgrep', ['-f', regex], {
                    encoding: 'utf8',
                    stdio: ['ignore', 'pipe', 'ignore'],
                    timeout: 5000
                });
                for (const line of String(out || '').split(/\r?\n/)) {
                    const n = Number(line.trim());
                    if (Number.isInteger(n) && n > 0 && n !== process.pid) pids.add(n);
                }
            } catch {
                // pgrep exits 1 when no processes match — completely normal
            }
        }
    } catch {
        // Best-effort discovery
    }
    return Array.from(pids);
}

/**
 * Kill a single PID and its entire child process tree cleanly.
 */
export function killProcessTreeByPid(pid) {
    const num = Number(pid);
    if (!Number.isInteger(num) || num <= 0 || num === process.pid) return false;
    try {
        if (process.platform === 'win32') {
            try {
                execFileSync('taskkill', ['/PID', String(num), '/T', '/F'], {
                    stdio: 'ignore',
                    timeout: 6000,
                    windowsHide: true
                });
                return true;
            } catch {
                try {
                    execFileSync(
                        'powershell',
                        ['-NoProfile', '-NonInteractive', '-Command', `Stop-Process -Id ${num} -Force -ErrorAction SilentlyContinue`],
                        { stdio: 'ignore', timeout: 5000, windowsHide: true }
                    );
                    return true;
                } catch {
                    return false;
                }
            }
        } else {
            try {
                process.kill(num, 'SIGKILL');
                return true;
            } catch {
                return false;
            }
        }
    } catch {
        return false;
    }
}

/**
 * Terminate all orphaned browser processes strictly bound to `sessionFolder`
 * (plus an optional known browser PID) and wait briefly until processes exit.
 */
export function terminateSessionBrowsersSync(sessionFolder, { knownPid = null, waitMs = 1800 } = {}) {
    const killed = [];
    if (knownPid && Number.isInteger(Number(knownPid)) && Number(knownPid) > 0) {
        if (killProcessTreeByPid(knownPid)) killed.push(Number(knownPid));
    }

    const safeFolder = String(sessionFolder || '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeFolder) return killed;

    const matchingPids = findBrowserPidsForSession(safeFolder);
    for (const pid of matchingPids) {
        if (!killed.includes(pid) && killProcessTreeByPid(pid)) {
            killed.push(pid);
        }
    }

    // Fallback pkill on Linux in case pgrep wasn't installed
    if (process.platform !== 'win32' && matchingPids.length === 0) {
        try {
            execFileSync('pkill', ['-9', '-f', `${safeFolder}(/|\\s|"|'|$)`], {
                stdio: 'ignore',
                timeout: 5000
            });
        } catch {}
    }

    if (killed.length > 0 && waitMs > 0) {
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline) {
            const remaining = findBrowserPidsForSession(safeFolder);
            if (remaining.length === 0) break;
            for (const remPid of remaining) {
                killProcessTreeByPid(remPid);
            }
            const pauseUntil = Math.min(deadline, Date.now() + 200);
            while (Date.now() < pauseUntil) {
                // Short sync poll to let Windows kernel release NTFS handles
            }
        }
    }
    return killed;
}

/**
 * Remove ONLY stale Chromium lockfiles inside `sessionDir`.
 * Strictly preserves `Default/` cookies, IndexedDB, Local Storage, and auth state.
 */
export function removeStaleChromiumLockFiles(sessionDir) {
    const removed = [];
    if (!sessionDir || !fs.existsSync(sessionDir)) return removed;

    const walk = (dir, depth = 0) => {
        if (depth > 5) return;
        let entries = [];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            const lower = entry.name.toLowerCase();
            // Always remove top-level & profile-level Singleton* / lockfile / DevToolsActivePort
            if (
                lower.startsWith('singleton') ||
                STALE_LOCK_EXACT_NAMES.has(lower) ||
                (depth <= 1 && lower.endsWith('.lock'))
            ) {
                try {
                    const lst = fs.lstatSync(full);
                    if (lst.isSymbolicLink() || lst.isFile()) {
                        fs.unlinkSync(full);
                        removed.push(full);
                    }
                } catch {}
                continue;
            }
            if (entry.isDirectory()) {
                // Skip huge cache directories to keep startup fast
                if (lower === 'cache' || lower === 'code cache' || lower === 'gpucache' || lower === 'grshadercache') {
                    continue;
                }
                walk(full, depth + 1);
            }
        }
    };

    walk(sessionDir, 0);
    return removed;
}

/**
 * Safe complete cleanup for a session before launch:
 * 1) Terminates orphaned browser processes matching ONLY this exact `sessionFolder`
 * 2) Removes stale Chromium lockfiles while preserving login/auth data
 */
export function prepareSessionForLaunch(authRootDir, sessionFolder, { knownPid = null } = {}) {
    const killedPids = terminateSessionBrowsersSync(sessionFolder, { knownPid, waitMs: 1800 });
    const sessionDir = path.join(authRootDir, sessionFolder);
    const removedLocks = removeStaleChromiumLockFiles(sessionDir);
    return { killedPids, removedLocks, sessionDir };
}

/**
 * Remove a session directory safely on Windows even if a lingering Chrome handle
 * briefly throws EPERM / EBUSY / ENOTEMPTY.
 * Kills the owning browser tree before each retry and backs off smoothly.
 */
export async function removeSessionDirWithRetry(authRootDir, sessionFolder, { knownPid = null, maxAttempts = 5 } = {}) {
    const sessionDir = path.join(authRootDir, sessionFolder);
    if (!fs.existsSync(sessionDir)) {
        return { ok: true, removed: false };
    }

    let lastErr = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        terminateSessionBrowsersSync(sessionFolder, {
            knownPid: attempt === 1 ? knownPid : null,
            waitMs: attempt === 1 ? 1500 : 2000
        });
        removeStaleChromiumLockFiles(sessionDir);

        try {
            fs.rmSync(sessionDir, {
                recursive: true,
                force: true,
                maxRetries: 3,
                retryDelay: 250
            });
            if (!fs.existsSync(sessionDir)) {
                return { ok: true, removed: true, attempts: attempt };
            }
        } catch (err) {
            lastErr = err;
            if (!isRetryableWindowsFsError(err) && attempt >= 2) {
                break;
            }
        }

        // Wait progressively for Windows kernel/antivirus/indexer to drop open handles
        await sleep(500 * attempt);
    }

    // Last-resort quarantine rename on Windows when a stubborn shell/AV indexer holds a subfile open,
    // so the user is NEVER blocked on EPERM when explicitly clicking "New QR / Reset".
    if (fs.existsSync(sessionDir)) {
        const trashName = `.stale-${sessionFolder}-${Date.now()}`;
        const trashPath = path.join(authRootDir, trashName);
        try {
            fs.renameSync(sessionDir, trashPath);
            // Best-effort deferred cleanup in background
            setTimeout(() => {
                try {
                    fs.rmSync(trashPath, { recursive: true, force: true, maxRetries: 2, retryDelay: 300 });
                } catch {}
            }, 30000).unref?.();
            return { ok: true, removed: true, quarantined: true, quarantinedPath: trashPath };
        } catch (renameErr) {
            return {
                ok: false,
                error: lastErr || renameErr,
                code: lastErr?.code || renameErr?.code || 'EPERM'
            };
        }
    }

    return { ok: true, removed: true };
}

/**
 * Clean up any previously quarantined `.stale-*` directories once handles are released.
 */
export function sweepQuarantinedSessionDirs(authRootDir) {
    try {
        if (!authRootDir || !fs.existsSync(authRootDir)) return 0;
        let cleaned = 0;
        for (const entry of fs.readdirSync(authRootDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || !entry.name.startsWith('.stale-')) continue;
            try {
                fs.rmSync(path.join(authRootDir, entry.name), { recursive: true, force: true, maxRetries: 1, retryDelay: 100 });
                cleaned++;
            } catch {}
        }
        return cleaned;
    } catch {
        return 0;
    }
}

/**
 * Atomic JSON write with transient Windows EPERM/EBUSY retry on rename.
 */
export function atomicWriteJsonSync(filePath, dataObj, { mode = 0o600 } = {}) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    const serialized = JSON.stringify(dataObj, null, 2);
    const tmpFile = `${filePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, serialized, { encoding: 'utf8', mode });

    let lastErr = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
        try {
            fs.renameSync(tmpFile, filePath);
            try { fs.chmodSync(filePath, mode); } catch {}
            return;
        } catch (err) {
            lastErr = err;
            if (!isRetryableWindowsFsError(err) || attempt === 4) {
                break;
            }
            const waitUntil = Date.now() + 80 * attempt;
            while (Date.now() < waitUntil) { /* brief sync backoff for Windows antivirus/indexer */ }
        }
    }

    // Fallback copy + unlink if atomic rename stays blocked on NTFS
    try {
        fs.writeFileSync(filePath, serialized, { encoding: 'utf8', mode });
        try { fs.unlinkSync(tmpFile); } catch {}
        return;
    } catch {
        try { fs.unlinkSync(tmpFile); } catch {}
        throw lastErr;
    }
}

/**
 * Extract the live Chrome/Chromium OS process PID from a Puppeteer Browser or wwebjs Client.
 */
export function extractBrowserPid(clientOrBrowser) {
    try {
        const proc = clientOrBrowser?.pupBrowser?.process?.() || clientOrBrowser?.process?.();
        const pid = Number(proc?.pid);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
        return null;
    }
}

/**
 * Gracefully close a Puppeteer browser / whatsapp-web.js client with a hard timeout,
 * then forcefully terminate any lingering child process tree for that exact session.
 */
export async function closeClientGracefully({ client, sessionFolder, knownPid = null, timeoutMs = 3000 } = {}) {
    const pid = knownPid || extractBrowserPid(client);
    if (client) {
        try {
            await Promise.race([
                typeof client.destroy === 'function' ? client.destroy() : client.close(),
                sleep(timeoutMs)
            ]);
        } catch {}
    }
    terminateSessionBrowsersSync(sessionFolder, { knownPid: pid, waitMs: 1200 });
}

/**
 * Extract a user-friendly Persian error when a session folder is locked on Windows.
 */
export function formatResilientBrowserError(err, label = 'مرورگر') {
    const raw = String(err?.message || err || '').slice(0, 400);
    if (isRetryableWindowsFsError(err)) {
        return `پوشه نشست ${label} موقتاً توسط یک فرآیند قدیمی یا آنتی‌ویروس ویندوز قفل شده بود (${raw}). لطفاً چند ثانیه صبر کرده و دوباره روی «راه‌اندازی مجدد» بزنید (اطلاعات لاگین شما حفظ شده است).`;
    }
    if (isBrowserAlreadyRunningError(err)) {
        return `یک پنجره پس‌زمینه قدیمی از ${label} هنوز بسته نشده بود. سیستم در حال آزادسازی خودکار قفل و اتصال مجدد با نشست ذخیره‌شده است.`;
    }
    return raw;
}
