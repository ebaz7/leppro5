import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * Non-Blocking Asynchronous Background Job Queue for Heavy ERP Exports & Trial Balances.
 * Prevents heavy Excel/CSV/Trial-Balance exports from stalling the Express event loop.
 */
const MAX_CONCURRENT_JOBS = 2;
const JOB_TTL_MS = 30 * 60 * 1000;

let storageDir = path.join(process.cwd(), 'erp_report_jobs');
const jobsById = new Map();
const pendingQueue = [];
let activeCount = 0;

export function initReportJobsStorage(dataRootDir) {
  storageDir = path.join(dataRootDir || process.cwd(), 'erp_report_jobs');
  try {
    if (!fs.existsSync(storageDir)) {
      fs.mkdirSync(storageDir, { recursive: true });
    }
  } catch {}
}

function escapeCsvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildUtf8CsvBuffer(headers, rows) {
  const safeHeaders = Array.isArray(headers) ? headers : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const lines = [safeHeaders.map(escapeCsvCell).join(',')];
  for (const r of safeRows) {
    if (Array.isArray(r)) {
      lines.push(r.map(escapeCsvCell).join(','));
    } else if (r && typeof r === 'object') {
      lines.push(safeHeaders.map((h) => escapeCsvCell(r[h])).join(','));
    }
  }
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

function cleanupExpiredJobs() {
  const now = Date.now();
  for (const [id, job] of jobsById.entries()) {
    if (job.finishedAt && now - job.finishedAt > JOB_TTL_MS) {
      if (job.filePath) {
        try {
          fs.unlinkSync(job.filePath);
        } catch {}
      }
      jobsById.delete(id);
    }
  }
}

function summarizeJob(job) {
  return {
    jobId: job.id,
    id: job.id,
    companyId: job.companyId,
    type: job.type,
    status: job.status,
    progress: job.progress,
    rowCount: job.rowCount,
    fileName: job.fileName,
    error: job.error,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

function pumpQueue() {
  cleanupExpiredJobs();
  while (activeCount < MAX_CONCURRENT_JOBS && pendingQueue.length > 0) {
    const job = pendingQueue.shift();
    if (!job || job.status !== 'QUEUED') continue;
    activeCount += 1;
    setImmediate(async () => {
      job.status = 'RUNNING';
      job.startedAt = Date.now();
      job.progress = 10;
      try {
        if (!fs.existsSync(storageDir)) {
          fs.mkdirSync(storageDir, { recursive: true });
        }
        const reportProgress = (pct) => {
          job.progress = Math.max(0, Math.min(99, Number(pct) || job.progress));
        };
        const out = await job.executor(reportProgress);
        if (!out || !Buffer.isBuffer(out.buffer)) {
          throw new Error('خروجی گزارش تولید نشد.');
        }
        const safeName = String(out.fileName || `report_${job.id}.csv`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const fullPath = path.join(storageDir, `${job.id}_${safeName}`);
        await fs.promises.writeFile(fullPath, out.buffer);
        job.fileName = safeName;
        job.filePath = fullPath;
        job.mimeType = out.mimeType || 'text/csv; charset=utf-8';
        job.rowCount = Number(out.rowCount || 0);
        job.progress = 100;
        job.status = 'COMPLETED';
        job.finishedAt = Date.now();
      } catch (err) {
        job.status = 'FAILED';
        job.error = err?.message || 'خطا در تولید گزارش';
        job.finishedAt = Date.now();
      } finally {
        job.executor = null;
        activeCount = Math.max(0, activeCount - 1);
        pumpQueue();
      }
    });
  }
}

export function enqueueReportJob({ companyId, ownerUserId, type, params = {}, executor }) {
  cleanupExpiredJobs();
  const id = crypto.randomBytes(12).toString('hex');
  const job = {
    id,
    companyId: String(companyId || ''),
    ownerUserId: String(ownerUserId || ''),
    type: String(type || 'report'),
    params,
    executor,
    status: 'QUEUED',
    progress: 0,
    rowCount: 0,
    fileName: null,
    filePath: null,
    mimeType: null,
    error: null,
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
  };
  jobsById.set(id, job);
  pendingQueue.push(job);
  pumpQueue();
  return summarizeJob(job);
}

export function getReportJobStatus(jobId, ownerUserId, isAdmin = false) {
  cleanupExpiredJobs();
  const job = jobsById.get(String(jobId || ''));
  if (!job) return null;
  if (!isAdmin && String(ownerUserId || '') !== job.ownerUserId) {
    return { forbidden: true };
  }
  return summarizeJob(job);
}

export function getReportJobDownloadInfo(jobId, ownerUserId, isAdmin = false) {
  cleanupExpiredJobs();
  const job = jobsById.get(String(jobId || ''));
  if (!job) return null;
  if (!isAdmin && String(ownerUserId || '') !== job.ownerUserId) {
    return { forbidden: true };
  }
  if (job.status !== 'COMPLETED' || !job.filePath || !fs.existsSync(job.filePath)) {
    return { notReady: true, status: job.status };
  }
  return {
    filePath: job.filePath,
    fileName: job.fileName,
    mimeType: job.mimeType || 'application/octet-stream',
  };
}
