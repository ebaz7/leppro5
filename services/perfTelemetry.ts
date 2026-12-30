export interface LatencyPercentiles {
  count: number;
  avg: number;
  min: number;
  max: number;
  p50: number;
  p95: number;
  p99: number;
}

export interface EndpointMetric {
  endpoint: string;
  method: string;
  count: number;
  cacheHits: number;
  dedupHits: number;
  errors: number;
  percentiles: LatencyPercentiles;
  lastDurationMs: number;
  lastSource: 'network' | 'l1' | 'l2' | 'dedup';
  lastAt: number;
}

export interface ApiSample {
  endpoint: string;
  method: string;
  durationMs: number;
  status: number;
  source: 'network' | 'l1' | 'l2' | 'dedup';
  bytes: number;
  at: number;
}

export interface NavigationTimingRecord {
  tab: string;
  durationMs: number;
  at: number;
}

export interface WebVitalsSnapshot {
  lcpMs: number | null;
  fcpMs: number | null;
  cls: number;
  inpMs: number | null;
  lastVisualResponseMs: number | null;
  visualResponseP95Ms: number;
  fpsCurrent: number;
  fpsMin: number;
  fpsHistory: Array<{ time: string; fps: number }>;
  longTaskCount: number;
  longTaskTotalMs: number;
  networkRequests: number;
  networkBytes: number;
  cacheHits: number;
  dedupHits: number;
  apiPercentiles: LatencyPercentiles;
  endpointMetrics: EndpointMetric[];
  navigations: NavigationTimingRecord[];
  memoryUsedMB: number | null;
  memoryLimitMB: number | null;
}

export function computePercentiles(values: number[]): LatencyPercentiles {
  if (!values || values.length === 0) {
    return { count: 0, avg: 0, min: 0, max: 0, p50: 0, p95: 0, p99: 0 };
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const pick = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    count: sorted.length,
    avg: round(sum / sorted.length),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
    p50: round(pick(50)),
    p95: round(pick(95)),
    p99: round(pick(99))
  };
}

class PerfTelemetryService {
  private initialized = false;
  private listeners = new Set<() => void>();
  private notifyTimer: number | null = null;

  private lcpMs: number | null = null;
  private fcpMs: number | null = null;
  private cls = 0;
  private inpMs: number | null = null;
  private longTaskCount = 0;
  private longTaskTotalMs = 0;

  private visualResponses: number[] = [];
  private lastVisualResponseMs: number | null = null;

  private fpsCurrent = 60;
  private fpsMin = 60;
  private fpsHistory: Array<{ time: string; fps: number }> = [];
  private fpsActiveMonitors = 0;
  private fpsRafId: number | null = null;

  private networkRequests = 0;
  private networkBytes = 0;
  private cacheHits = 0;
  private dedupHits = 0;

  private apiDurations: number[] = [];
  private endpointSamples = new Map<string, number[]>();
  private endpointMeta = new Map<string, {
    endpoint: string;
    method: string;
    cacheHits: number;
    dedupHits: number;
    errors: number;
    lastDurationMs: number;
    lastSource: 'network' | 'l1' | 'l2' | 'dedup';
    lastAt: number;
  }>();

  private navigations: NavigationTimingRecord[] = [];

  public init() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    try {
      const paintEntries = performance.getEntriesByType?.('paint') || [];
      paintEntries.forEach((entry) => {
        if (entry.name === 'first-contentful-paint') this.fcpMs = Math.round(entry.startTime);
      });
    } catch {}

    if (typeof PerformanceObserver !== 'undefined') {
      const safeObserve = (type: string, cb: (list: PerformanceObserverEntryList) => void, extra?: Record<string, any>) => {
        try {
          const observer = new PerformanceObserver(cb);
          observer.observe({ type, buffered: true, ...(extra || {}) } as PerformanceObserverInit);
        } catch {}
      };

      safeObserve('largest-contentful-paint', (list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) {
          this.lcpMs = Math.round(last.startTime);
          this.emitChange();
        }
      });

      safeObserve('paint', (list) => {
        list.getEntries().forEach((entry) => {
          if (entry.name === 'first-contentful-paint') {
            this.fcpMs = Math.round(entry.startTime);
            this.emitChange();
          }
        });
      });

      safeObserve('layout-shift', (list) => {
        list.getEntries().forEach((entry: any) => {
          if (!entry.hadRecentInput && typeof entry.value === 'number') {
            this.cls = Math.round((this.cls + entry.value) * 1000) / 1000;
          }
        });
        this.emitChange();
      });

      safeObserve('longtask', (list) => {
        list.getEntries().forEach((entry) => {
          this.longTaskCount += 1;
          this.longTaskTotalMs += Math.round(entry.duration);
        });
        this.emitChange();
      });

      safeObserve('event', (list) => {
        list.getEntries().forEach((entry: any) => {
          if (typeof entry.duration === 'number' && entry.duration > 0) {
            if (this.inpMs === null || entry.duration > this.inpMs) this.inpMs = Math.round(entry.duration);
          }
        });
        this.emitChange();
      }, { durationThreshold: 16 });
    }

    const measureVisualResponse = () => {
      const start = performance.now();
      requestAnimationFrame(() => {
        const delta = Math.round((performance.now() - start) * 10) / 10;
        this.lastVisualResponseMs = delta;
        this.visualResponses.push(delta);
        if (this.visualResponses.length > 120) this.visualResponses.shift();
        this.emitChange();
      });
    };

    window.addEventListener('pointerdown', measureVisualResponse, { passive: true });
    window.addEventListener('keydown', measureVisualResponse, { passive: true });
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emitChange() {
    if (this.notifyTimer !== null || typeof window === 'undefined') return;
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = null;
      this.listeners.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
    }, 180);
  }

  public startFpsMonitor(): () => void {
    if (typeof window === 'undefined' || typeof requestAnimationFrame === 'undefined') return () => {};
    this.fpsActiveMonitors += 1;
    if (this.fpsRafId === null) {
      let frameCount = 0;
      let lastTick = performance.now();
      const loop = (now: number) => {
        frameCount += 1;
        const elapsed = now - lastTick;
        if (elapsed >= 500) {
          const fps = Math.min(120, Math.round((frameCount * 1000) / elapsed));
          this.fpsCurrent = fps;
          if (fps > 0 && fps < this.fpsMin) this.fpsMin = fps;
          const label = new Date().toLocaleTimeString('fa-IR-u-nu-latn', { minute: '2-digit', second: '2-digit' });
          this.fpsHistory.push({ time: label, fps });
          if (this.fpsHistory.length > 40) this.fpsHistory.shift();
          frameCount = 0;
          lastTick = now;
          this.emitChange();
        }
        if (this.fpsActiveMonitors > 0) this.fpsRafId = requestAnimationFrame(loop);
        else this.fpsRafId = null;
      };
      this.fpsRafId = requestAnimationFrame(loop);
    }
    return () => {
      this.fpsActiveMonitors = Math.max(0, this.fpsActiveMonitors - 1);
      if (this.fpsActiveMonitors === 0 && this.fpsRafId !== null) {
        cancelAnimationFrame(this.fpsRafId);
        this.fpsRafId = null;
      }
    };
  }

  public sampleFpsBurst(durationMs = 1200) {
    const stop = this.startFpsMonitor();
    if (typeof window !== 'undefined') window.setTimeout(stop, durationMs);
  }

  public recordApiSample(sample: Omit<ApiSample, 'at'>) {
    const cleanEndpoint = String(sample.endpoint || '/').split('?')[0];
    const key = `${sample.method.toUpperCase()} ${cleanEndpoint}`;
    const meta = this.endpointMeta.get(key) || {
      endpoint: cleanEndpoint,
      method: sample.method.toUpperCase(),
      cacheHits: 0,
      dedupHits: 0,
      errors: 0,
      lastDurationMs: 0,
      lastSource: sample.source,
      lastAt: Date.now()
    };

    if (sample.source === 'network') {
      this.networkRequests += 1;
      this.networkBytes += Math.max(0, sample.bytes || 0);
      this.apiDurations.push(sample.durationMs);
      if (this.apiDurations.length > 600) this.apiDurations.shift();
      const arr = this.endpointSamples.get(key) || [];
      arr.push(sample.durationMs);
      if (arr.length > 150) arr.shift();
      this.endpointSamples.set(key, arr);
      if (sample.status >= 400 || sample.status === 0) meta.errors += 1;
    } else if (sample.source === 'l1' || sample.source === 'l2') {
      this.cacheHits += 1;
      meta.cacheHits += 1;
    } else if (sample.source === 'dedup') {
      this.dedupHits += 1;
      meta.dedupHits += 1;
    }

    meta.lastDurationMs = Math.round(sample.durationMs * 10) / 10;
    meta.lastSource = sample.source;
    meta.lastAt = Date.now();
    this.endpointMeta.set(key, meta);
    this.emitChange();
  }

  public recordNavigation(tab: string, durationMs: number) {
    const rounded = Math.round(durationMs * 10) / 10;
    this.navigations.unshift({ tab, durationMs: rounded, at: Date.now() });
    if (this.navigations.length > 25) this.navigations.pop();
    this.emitChange();
  }

  public getMemoryUsage(): { usedMB: number | null; limitMB: number | null } {
    try {
      const mem = (performance as any)?.memory;
      if (mem && typeof mem.usedJSHeapSize === 'number') {
        return {
          usedMB: Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10,
          limitMB: Math.round((mem.jsHeapSizeLimit / (1024 * 1024)) * 10) / 10
        };
      }
    } catch {}
    return { usedMB: null, limitMB: null };
  }

  public getSnapshot(): WebVitalsSnapshot {
    const mem = this.getMemoryUsage();
    const endpointMetrics: EndpointMetric[] = [];
    this.endpointMeta.forEach((meta, key) => {
      const samples = this.endpointSamples.get(key) || [];
      endpointMetrics.push({
        endpoint: meta.endpoint,
        method: meta.method,
        count: samples.length + meta.cacheHits + meta.dedupHits,
        cacheHits: meta.cacheHits,
        dedupHits: meta.dedupHits,
        errors: meta.errors,
        percentiles: computePercentiles(samples),
        lastDurationMs: meta.lastDurationMs,
        lastSource: meta.lastSource,
        lastAt: meta.lastAt
      });
    });
    endpointMetrics.sort((a, b) => b.lastAt - a.lastAt);

    const visualP = computePercentiles(this.visualResponses);
    return {
      lcpMs: this.lcpMs,
      fcpMs: this.fcpMs,
      cls: this.cls,
      inpMs: this.inpMs,
      lastVisualResponseMs: this.lastVisualResponseMs,
      visualResponseP95Ms: visualP.p95,
      fpsCurrent: this.fpsCurrent,
      fpsMin: this.fpsMin,
      fpsHistory: this.fpsHistory.slice(),
      longTaskCount: this.longTaskCount,
      longTaskTotalMs: this.longTaskTotalMs,
      networkRequests: this.networkRequests,
      networkBytes: this.networkBytes,
      cacheHits: this.cacheHits,
      dedupHits: this.dedupHits,
      apiPercentiles: computePercentiles(this.apiDurations),
      endpointMetrics: endpointMetrics.slice(0, 30),
      navigations: this.navigations.slice(),
      memoryUsedMB: mem.usedMB,
      memoryLimitMB: mem.limitMB
    };
  }

  public resetMetrics() {
    this.apiDurations = [];
    this.endpointSamples.clear();
    this.endpointMeta.clear();
    this.navigations = [];
    this.longTaskCount = 0;
    this.longTaskTotalMs = 0;
    this.networkRequests = 0;
    this.networkBytes = 0;
    this.cacheHits = 0;
    this.dedupHits = 0;
    this.fpsMin = this.fpsCurrent || 60;
    this.visualResponses = [];
    this.lastVisualResponseMs = null;
    this.emitChange();
  }
}

export const perfTelemetry = new PerfTelemetryService();
