export interface WorkerSearchSortRequest {
  records: Array<Record<string, any>>;
  query: string;
  fields: string[];
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
}

export interface WorkerSearchSortResult {
  items: Array<Record<string, any>>;
  totalMatched: number;
  durationMs: number;
  executedIn: 'worker' | 'main';
}

export interface WorkerBenchmarkResult {
  count: number;
  workerDurationMs: number;
  workerMaxFrameGapMs: number;
  workerMatches: number;
  workerTotalAmount: number;
  mainThreadDurationMs: number;
  mainThreadMaxFrameGapMs: number;
  mainThreadMatches: number;
  executedInWorker: boolean;
}

export interface WorkerReconcileResult {
  processed: number;
  matched: number;
  mismatched: number;
  totalVolume: number;
  durationMs: number;
  executedIn: 'worker' | 'main';
}

const normFa = (s: unknown): string =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[\u064A\u0649\u06CC]/g, '\u06CC')
    .replace(/[\u0643\u06A9]/g, '\u06A9')
    .replace(/[\u0622\u0623\u0625]/g, '\u0627')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const WORKER_SCRIPT = `
const normFa = (s) => String(s ?? '')
  .toLowerCase()
  .replace(/[\\u064A\\u0649\\u06CC]/g, '\\u06CC')
  .replace(/[\\u0643\\u06A9]/g, '\\u06A9')
  .replace(/[\\u0622\\u0623\\u0625]/g, '\\u0627')
  .replace(/\\u200c/g, ' ')
  .replace(/\\s+/g, ' ')
  .trim();

const CUSTOMERS = ['نساجی سپهر', 'بازرگانی البرز', 'تولیدی پارس نخ', 'گروه صنعتی کاوه', 'صنایع بافت آریا', 'بازرگانی دلکام'];
const STATUSES = ['تسویه شده', 'در انتظار تایید', 'معوق', 'پیش فاکتور'];

function runDatasetHeavyWork(count, query) {
  const t0 = performance.now();
  const q = normFa(query);
  let matches = 0;
  let totalAmount = 0;
  const rows = new Array(count);
  for (let i = 0; i < count; i++) {
    const cust = CUSTOMERS[i % CUSTOMERS.length];
    const st = STATUSES[i % STATUSES.length];
    const amt = ((i * 7919) % 4500000) + 125000;
    rows[i] = { id: i + 1, name: cust + ' - فاکتور ' + (10000 + i), status: st, amount: amt };
  }
  const filtered = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!q || normFa(r.name).includes(q) || normFa(r.status).includes(q)) {
      filtered.push(r);
      matches++;
      totalAmount += r.amount;
    }
  }
  filtered.sort((a, b) => b.amount - a.amount);
  const durationMs = Math.round((performance.now() - t0) * 10) / 10;
  return { matches, totalAmount, durationMs, topSample: filtered.slice(0, 5) };
}

self.onmessage = (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === 'SEARCH_SORT') {
      const t0 = performance.now();
      const q = normFa(payload.query);
      const fields = payload.fields || [];
      const records = payload.records || [];
      const matched = [];
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        if (!q) { matched.push(rec); continue; }
        let hit = false;
        for (let f = 0; f < fields.length; f++) {
          if (normFa(rec[fields[f]]).includes(q)) { hit = true; break; }
        }
        if (hit) matched.push(rec);
      }
      if (payload.sortBy) {
        const key = payload.sortBy;
        const dir = payload.sortDir === 'desc' ? -1 : 1;
        matched.sort((a, b) => {
          const va = a[key]; const vb = b[key];
          if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
          return String(va ?? '').localeCompare(String(vb ?? ''), 'fa') * dir;
        });
      }
      const limit = payload.limit || matched.length;
      self.postMessage({ id, ok: true, result: { items: matched.slice(0, limit), totalMatched: matched.length, durationMs: Math.round((performance.now() - t0) * 10) / 10 } });
      return;
    }
    if (type === 'BENCHMARK_DATASET') {
      self.postMessage({ id, ok: true, result: runDatasetHeavyWork(payload.count || 30000, payload.query || 'البرز') });
      return;
    }
    if (type === 'RECONCILE_SAYAN') {
      const t0 = performance.now();
      const count = payload.count || 15000;
      let matched = 0, mismatched = 0, totalVolume = 0;
      for (let i = 0; i < count; i++) {
        const localVal = ((i * 1319) % 850000) + 50000;
        const sayanVal = i % 97 === 0 ? localVal + 1500 : localVal;
        if (localVal === sayanVal) matched++; else mismatched++;
        totalVolume += localVal;
      }
      self.postMessage({ id, ok: true, result: { processed: count, matched, mismatched, totalVolume, durationMs: Math.round((performance.now() - t0) * 10) / 10 } });
      return;
    }
    self.postMessage({ id, ok: false, error: 'Unknown worker op' });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
`;

const measureMaxFrameGap = async <T>(work: () => Promise<T>): Promise<{ value: T; maxGapMs: number }> => {
  if (typeof requestAnimationFrame !== 'function') return { value: await work(), maxGapMs: 0 };
  let running = true;
  let last = performance.now();
  let maxGap = 0;
  const tick = (now: number) => {
    const gap = now - last;
    if (gap > maxGap) maxGap = gap;
    last = now;
    if (running) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try {
    const value = await work();
    await new Promise((r) => setTimeout(r, 40));
    running = false;
    return { value, maxGapMs: Math.round(maxGap * 10) / 10 };
  } catch (err) {
    running = false;
    throw err;
  }
};

class PerfWorkerEngine {
  private worker: Worker | null = null;
  private workerFailed = false;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  private ensureWorker(): Worker | null {
    if (this.workerFailed || typeof Worker === 'undefined' || typeof Blob === 'undefined') return null;
    if (this.worker) return this.worker;
    try {
      const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
      const w = new Worker(URL.createObjectURL(blob));
      w.onmessage = (event) => {
        const { id, ok, result, error } = event.data || {};
        const task = this.pending.get(id);
        if (!task) return;
        this.pending.delete(id);
        if (ok) task.resolve(result);
        else task.reject(new Error(error || 'Worker error'));
      };
      w.onerror = () => {
        this.workerFailed = true;
        this.pending.forEach((p) => p.reject(new Error('Worker failed')));
        this.pending.clear();
        this.worker = null;
      };
      this.worker = w;
      return w;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private dispatch<T>(type: string, payload: any): Promise<{ data: T; executedIn: 'worker' | 'main' }> {
    const w = this.ensureWorker();
    if (!w) return Promise.resolve({ data: this.fallbackSync(type, payload) as T, executedIn: 'main' });
    return new Promise((resolve) => {
      const id = this.nextId++;
      this.pending.set(id, {
        resolve: (data: T) => resolve({ data, executedIn: 'worker' }),
        reject: () => resolve({ data: this.fallbackSync(type, payload) as T, executedIn: 'main' })
      });
      w.postMessage({ id, type, payload });
    });
  }

  private fallbackSync(type: string, payload: any): any {
    const t0 = performance.now();
    if (type === 'SEARCH_SORT') {
      const q = normFa(payload.query);
      const fields: string[] = payload.fields || [];
      const records: Array<Record<string, any>> = payload.records || [];
      const matched = records.filter((rec) => !q || fields.some((f) => normFa(rec[f]).includes(q)));
      return { items: matched.slice(0, payload.limit || matched.length), totalMatched: matched.length, durationMs: Math.round((performance.now() - t0) * 10) / 10 };
    }
    if (type === 'RECONCILE_SAYAN') {
      const count = payload.count || 15000;
      let matched = 0, mismatched = 0, totalVolume = 0;
      for (let i = 0; i < count; i++) {
        const localVal = ((i * 1319) % 850000) + 50000;
        const sayanVal = i % 97 === 0 ? localVal + 1500 : localVal;
        if (localVal === sayanVal) matched += 1; else mismatched += 1;
        totalVolume += localVal;
      }
      return { processed: count, matched, mismatched, totalVolume, durationMs: Math.round((performance.now() - t0) * 10) / 10 };
    }
    const count = payload.count || 30000;
    const customers = ['نساجی سپهر', 'بازرگانی البرز', 'تولیدی پارس نخ', 'گروه صنعتی کاوه', 'صنایع بافت آریا', 'بازرگانی دلکام'];
    const statuses = ['تسویه شده', 'در انتظار تایید', 'معوق', 'پیش فاکتور'];
    const q = normFa(payload.query || 'البرز');
    let matches = 0, totalAmount = 0;
    const rows = new Array(count);
    for (let i = 0; i < count; i++) {
      rows[i] = { id: i + 1, name: `${customers[i % customers.length]} - فاکتور ${10000 + i}`, status: statuses[i % statuses.length], amount: ((i * 7919) % 4500000) + 125000 };
    }
    const filtered = rows.filter((r) => !q || normFa(r.name).includes(q) || normFa(r.status).includes(q));
    filtered.forEach((r) => { matches += 1; totalAmount += r.amount; });
    filtered.sort((a, b) => b.amount - a.amount);
    return { matches, totalAmount, durationMs: Math.round((performance.now() - t0) * 10) / 10 };
  }

  public async searchAndSort(req: WorkerSearchSortRequest): Promise<WorkerSearchSortResult> {
    const res = await this.dispatch<{ items: any[]; totalMatched: number; durationMs: number }>('SEARCH_SORT', req);
    return { ...res.data, executedIn: res.executedIn };
  }

  public async reconcileSayan(count = 15000): Promise<WorkerReconcileResult> {
    const res = await this.dispatch<{ processed: number; matched: number; mismatched: number; totalVolume: number; durationMs: number }>('RECONCILE_SAYAN', { count });
    return { ...res.data, executedIn: res.executedIn };
  }

  public async runComparativeBenchmark(count = 30000, query = 'البرز'): Promise<WorkerBenchmarkResult> {
    const workerRun = await measureMaxFrameGap(() =>
      this.dispatch<{ matches: number; totalAmount: number; durationMs: number }>('BENCHMARK_DATASET', { count, query })
    );
    const mainRun = await measureMaxFrameGap(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return this.fallbackSync('BENCHMARK_DATASET', { count, query });
    });

    return {
      count,
      workerDurationMs: workerRun.value.data.durationMs,
      workerMaxFrameGapMs: workerRun.maxGapMs,
      workerMatches: workerRun.value.data.matches,
      workerTotalAmount: workerRun.value.data.totalAmount,
      mainThreadDurationMs: mainRun.value.durationMs,
      mainThreadMaxFrameGapMs: mainRun.maxGapMs,
      mainThreadMatches: mainRun.value.matches,
      executedInWorker: workerRun.value.executedIn === 'worker'
    };
  }
}

export const perfWorker = new PerfWorkerEngine();
