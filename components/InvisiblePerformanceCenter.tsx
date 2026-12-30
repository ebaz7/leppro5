import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  Gauge,
  Play,
  RefreshCw,
  Server,
  Trash2,
  Wifi,
  WifiOff,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Clock
} from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { perfTelemetry, WebVitalsSnapshot, computePercentiles } from '../services/perfTelemetry';
import { invisibleCache, CacheStats } from '../services/invisibleCache';
import { invisibleSyncEngine, SyncEngineSnapshot } from '../services/invisibleSyncEngine';
import { perfWorker, WorkerBenchmarkResult } from '../services/perfWorker';
import { getPrefetchStats, prefetchRoute } from '../services/routePrefetcher';
import { getAuthToken, getEffectiveApiUrl } from '../services/apiService';

type PerfTab = 'overview' | 'loadtest' | 'worker' | 'sync' | 'cache';

interface ServerMetrics {
  uptimeSec: number;
  activeRequests: number;
  peakConcurrency: number;
  totalRequests: number;
  rps60s: number;
  cpuPercent: number;
  eventLoopLagMs: number;
  memory: { rssMB: number; heapUsedMB: number; heapTotalMB: number };
  percentiles: { count: number; avg: number; min: number; max: number; p50: number; p95: number; p99: number };
}

interface LoadTestResult {
  users: number;
  waves: number;
  payloadBytes: number;
  totalRequests: number;
  succeeded: number;
  failed: number;
  durationMs: number;
  rps: number;
  p50: number;
  p95: number;
  p99: number;
  avgServerProcMs: number;
  peakServerConcurrency: number;
  memoryDeltaMB: number | null;
  minFpsDuringLoad: number;
  longTasksDuringLoad: number;
}

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatNum = (val: number | null | undefined, suffix = ''): string =>
  val === null || val === undefined || Number.isNaN(val) ? '—' : `${val}${suffix}`;

export const InvisiblePerformanceCenter: React.FC = () => {
  const [activeTab, setActiveTab] = useState<PerfTab>('overview');
  const [vitals, setVitals] = useState<WebVitalsSnapshot>(() => perfTelemetry.getSnapshot());
  const [cacheStats, setCacheStats] = useState<CacheStats>(() => invisibleCache.getStats());
  const [syncState, setSyncState] = useState<SyncEngineSnapshot>(() => invisibleSyncEngine.getSnapshot());
  const [serverMetrics, setServerMetrics] = useState<ServerMetrics | null>(null);
  const [cacheFilter, setCacheFilter] = useState('');

  const [loadUsers, setLoadUsers] = useState<number>(100);
  const [loadWaves, setLoadWaves] = useState<number>(2);
  const [payloadBytes, setPayloadBytes] = useState<number>(512);
  const [loadRunning, setLoadRunning] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadResult, setLoadResult] = useState<LoadTestResult | null>(null);

  const [benchSize, setBenchSize] = useState<number>(50000);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchResult, setBenchResult] = useState<WorkerBenchmarkResult | null>(null);

  useEffect(() => {
    perfTelemetry.init();
    invisibleSyncEngine.init();
    const stopFps = perfTelemetry.startFpsMonitor();
    const unsubTelemetry = perfTelemetry.subscribe(() => setVitals(perfTelemetry.getSnapshot()));
    const unsubCache = invisibleCache.subscribe(() => setCacheStats(invisibleCache.getStats()));
    const unsubSync = invisibleSyncEngine.subscribe(setSyncState);

    const buildPerfHeaders = (): Record<string, string> => {
      const token = getAuthToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    };
    const fetchServer = async () => {
      try {
        const res = await fetch(getEffectiveApiUrl('/perf/server-metrics'), {
          cache: 'no-store',
          headers: buildPerfHeaders()
        });
        if (res.ok) setServerMetrics(await res.json());
      } catch {}
    };
    void fetchServer();
    const timer = window.setInterval(fetchServer, 2500);
    return () => { stopFps(); unsubTelemetry(); unsubCache(); unsubSync(); window.clearInterval(timer); };
  }, []);

  const cacheEntries = useMemo(() => {
    const q = cacheFilter.trim().toLowerCase();
    return invisibleCache.listEntries().filter((e) => !q || e.key.toLowerCase().includes(q));
  }, [cacheStats, cacheFilter]);

  const prefetchStats = useMemo(() => getPrefetchStats(), [activeTab, cacheStats]);

  const runRealLoadTest = async () => {
    if (loadRunning) return;
    setLoadRunning(true);
    setLoadProgress(0);
    setLoadResult(null);

    const beforeMem = perfTelemetry.getMemoryUsage().usedMB;
    const beforeLongTasks = perfTelemetry.getSnapshot().longTaskCount;
    const stopBurst = perfTelemetry.startFpsMonitor();
    const startAt = performance.now();
    const durations: number[] = [];
    const serverProcs: number[] = [];
    let succeeded = 0, failed = 0, done = 0;
    const total = loadUsers * loadWaves;
    let minFps = perfTelemetry.getSnapshot().fpsCurrent || 60;

    for (let wave = 0; wave < loadWaves; wave++) {
      await Promise.all(
        Array.from({ length: loadUsers }, async (_, idx) => {
          const reqStart = performance.now();
          try {
            const token = getAuthToken();
            const res = await fetch(getEffectiveApiUrl(`/perf/echo?size=${payloadBytes}&seq=${wave * loadUsers + idx}`), {
              cache: 'no-store',
              headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            const json = await res.json();
            durations.push(performance.now() - reqStart);
            if (res.ok && json?.ok) {
              succeeded += 1;
              if (typeof json.serverProcMs === 'number') serverProcs.push(json.serverProcMs);
            } else failed += 1;
          } catch {
            failed += 1;
            durations.push(performance.now() - reqStart);
          } finally {
            done += 1;
            if (done % 10 === 0 || done === total) {
              setLoadProgress(Math.round((done / total) * 100));
              const currFps = perfTelemetry.getSnapshot().fpsCurrent;
              if (currFps > 0 && currFps < minFps) minFps = currFps;
            }
          }
        })
      );
    }

    const totalDurationMs = Math.max(1, Math.round(performance.now() - startAt));
    stopBurst();
    const afterMem = perfTelemetry.getMemoryUsage().usedMB;
    const afterLongTasks = perfTelemetry.getSnapshot().longTaskCount;
    const p = computePercentiles(durations);
    const avgProc = serverProcs.length ? Math.round((serverProcs.reduce((a, b) => a + b, 0) / serverProcs.length) * 100) / 100 : 0;

    let peakServerConcurrency = serverMetrics?.peakConcurrency || loadUsers;
    try {
      const token = getAuthToken();
      const res = await fetch(getEffectiveApiUrl('/perf/server-metrics'), {
        cache: 'no-store',
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (res.ok) {
        const fresh = await res.json();
        setServerMetrics(fresh);
        peakServerConcurrency = fresh.peakConcurrency || peakServerConcurrency;
      }
    } catch {}

    setLoadResult({
      users: loadUsers, waves: loadWaves, payloadBytes, totalRequests: total, succeeded, failed,
      durationMs: totalDurationMs, rps: Math.round((total / (totalDurationMs / 1000)) * 10) / 10,
      p50: p.p50, p95: p.p95, p99: p.p99, avgServerProcMs: avgProc, peakServerConcurrency,
      memoryDeltaMB: beforeMem !== null && afterMem !== null ? Math.round((afterMem - beforeMem) * 10) / 10 : null,
      minFpsDuringLoad: minFps, longTasksDuringLoad: Math.max(0, afterLongTasks - beforeLongTasks)
    });
    setLoadRunning(false);
  };

  const runWorkerBenchmark = async () => {
    if (benchRunning) return;
    setBenchRunning(true);
    try { setBenchResult(await perfWorker.runComparativeBenchmark(benchSize, 'البرز')); }
    finally { setBenchRunning(false); }
  };

  const cardClass = 'bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-xl p-4';
  const statusTone = (ok: boolean) => ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400';

  const tabs: Array<{ id: PerfTab; label: string; icon: React.ComponentType<{ size?: number }> }> = [
    { id: 'overview', label: 'نمای کلی و Web Vitals', icon: Gauge },
    { id: 'loadtest', label: 'تست بار ۱۰۰ کاربر', icon: Zap },
    { id: 'worker', label: 'مقایسه Worker', icon: Cpu },
    { id: 'sync', label: 'همگام‌سازی و آفلاین', icon: RefreshCw },
    { id: 'cache', label: 'کش چندلایه و Prefetch', icon: Database }
  ];

  const benchmarkChartData = benchResult ? [
    { metric: 'مدت پردازش (ms)', Worker: benchResult.workerDurationMs, MainThread: benchResult.mainThreadDurationMs },
    { metric: 'حداکثر وقفه فریم (ms)', Worker: benchResult.workerMaxFrameGapMs, MainThread: benchResult.mainThreadMaxFrameGapMs }
  ] : [];

  return (
    <div dir="rtl" className="w-full max-w-7xl mx-auto p-3 sm:p-5 space-y-5 text-zinc-900 dark:text-zinc-100">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
        <div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight flex items-center gap-2">
            <Gauge size={20} className="text-blue-600 dark:text-blue-400" />
            مرکز تجربه کاربری فوق‌سریع و سنجش واقعی عملکرد
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            تمام اعداد از APIهای واقعی مرورگر، Web Worker و سرور زنده محاسبه می‌شوند (بدون شبیه‌سازی ظاهری).
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border ${syncState.isOnline ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300' : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'}`}>
            {syncState.isOnline ? <Wifi size={14} /> : <WifiOff size={14} />}
            {syncState.isOnline ? 'متصل' : 'حالت آفلاین'}
          </span>
          <button type="button" onClick={() => perfTelemetry.resetMetrics()} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors">
            <Trash2 size={14} /> بازنشانی سنجه‌ها
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors ${active ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:border-zinc-100' : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/70'}`}>
              <Icon size={14} /> {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className={cardClass}>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">واکنش بصری (هدف &lt; 100ms)</div>
              <div className={`text-2xl font-bold tabular-nums mt-1 ${statusTone((vitals.lastVisualResponseMs ?? 0) <= 100)}`}>{formatNum(vitals.lastVisualResponseMs, ' ms')}</div>
              <div className="text-[11px] text-zinc-500 tabular-nums mt-1">صدک ۹۵: {formatNum(vitals.visualResponseP95Ms, ' ms')}</div>
            </div>
            <div className={cardClass}>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">نرخ فریم (هدف ~60 FPS)</div>
              <div className={`text-2xl font-bold tabular-nums mt-1 ${statusTone(vitals.fpsCurrent >= 50)}`}>{vitals.fpsCurrent} FPS</div>
              <div className="text-[11px] text-zinc-500 tabular-nums mt-1">کمینه: {vitals.fpsMin} · وظایف طولانی: {vitals.longTaskCount}</div>
            </div>
            <div className={cardClass}>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">LCP / INP / CLS</div>
              <div className="text-xl font-bold tabular-nums mt-1">{formatNum(vitals.lcpMs, 'ms')} / {formatNum(vitals.inpMs, 'ms')}</div>
              <div className="text-[11px] text-zinc-500 tabular-nums mt-1">CLS: {vitals.cls} · هدف: &lt;2500 / &lt;200</div>
            </div>
            <div className={cardClass}>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">پاسخ API (p50 / p95 / p99)</div>
              <div className="text-xl font-bold tabular-nums mt-1">{vitals.apiPercentiles.p50} / {vitals.apiPercentiles.p95} / {vitals.apiPercentiles.p99}<span className="text-xs font-normal text-zinc-500 mr-1">ms</span></div>
              <div className="text-[11px] text-zinc-500 tabular-nums mt-1">حافظه JS: {formatNum(vitals.memoryUsedMB, ' MB')}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className={`${cardClass} lg:col-span-2`}>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold flex items-center gap-1.5"><Activity size={16} className="text-blue-600 dark:text-blue-400" /> روند زنده FPS مرورگر</h2>
                <span className="text-[11px] text-zinc-500 tabular-nums">درخواست‌های شبکه: {vitals.networkRequests} ({formatBytes(vitals.networkBytes)})</span>
              </div>
              <div className="h-56 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={vitals.fpsHistory}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                    <YAxis domain={[0, 75]} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="fps" stroke="#2563eb" fill="#3b82f6" fillOpacity={0.18} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className={cardClass}>
              <h2 className="text-sm font-bold flex items-center gap-1.5 mb-3"><Server size={16} className="text-emerald-600 dark:text-emerald-400" /> وضعیت زنده سرور Node.js</h2>
              {serverMetrics ? (
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">CPU سرور</span><span className="font-bold tabular-nums">{serverMetrics.cpuPercent}%</span></div>
                  <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">تأخیر Event Loop</span><span className="font-bold tabular-nums">{serverMetrics.eventLoopLagMs} ms</span></div>
                  <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">حافظه RSS / Heap</span><span className="font-bold tabular-nums">{serverMetrics.memory.rssMB} / {serverMetrics.memory.heapUsedMB} MB</span></div>
                  <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">درخواست فعال / اوج هم‌زمان</span><span className="font-bold tabular-nums">{serverMetrics.activeRequests} / {serverMetrics.peakConcurrency}</span></div>
                  <div className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">نرخ ۶۰ ثانیه اخیر (RPS)</span><span className="font-bold tabular-nums">{serverMetrics.rps60s}</span></div>
                  <div className="flex justify-between py-1"><span className="text-zinc-500">p50 / p95 / p99 سرور</span><span className="font-bold tabular-nums">{serverMetrics.percentiles.p50} / {serverMetrics.percentiles.p95} / {serverMetrics.percentiles.p99} ms</span></div>
                </div>
              ) : (
                <div className="text-xs text-zinc-500 py-8 text-center">در حال دریافت سنجه‌های زنده سرور...</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className={`${cardClass} lg:col-span-2 overflow-x-auto`}>
              <h2 className="text-sm font-bold mb-3">صدک زمان پاسخ API به تفکیک مسیر</h2>
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                    <th className="py-2 font-semibold">مسیر</th><th className="py-2 font-semibold">تعداد</th><th className="py-2 font-semibold">کش / Dedup</th><th className="py-2 font-semibold">p50</th><th className="py-2 font-semibold">p95</th><th className="py-2 font-semibold">p99</th>
                  </tr>
                </thead>
                <tbody>
                  {vitals.endpointMetrics.length === 0 ? (
                    <tr><td colSpan={6} className="py-6 text-center text-zinc-500">هنوز درخواستی ثبت نشده است. با جابه‌جایی بین ماژول‌ها سنجه‌ها ثبت می‌شوند.</td></tr>
                  ) : vitals.endpointMetrics.map((m) => (
                    <tr key={`${m.method}-${m.endpoint}`} className="border-b border-zinc-100 dark:border-zinc-800/60">
                      <td className="py-2 font-mono text-[11px]" dir="ltr">{m.method} {m.endpoint}</td>
                      <td className="py-2 tabular-nums">{m.count}</td>
                      <td className="py-2 tabular-nums">{m.cacheHits} / {m.dedupHits}</td>
                      <td className="py-2 tabular-nums">{m.percentiles.p50} ms</td>
                      <td className="py-2 tabular-nums">{m.percentiles.p95} ms</td>
                      <td className="py-2 tabular-nums">{m.percentiles.p99} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={cardClass}>
              <h2 className="text-sm font-bold mb-3 flex items-center gap-1.5"><Clock size={15} className="text-blue-600 dark:text-blue-400" /> آخرین زمان باز شدن صفحات</h2>
              {vitals.navigations.length === 0 ? (
                <div className="text-xs text-zinc-500 py-6 text-center">با جابه‌جایی بین صفحات ثبت می‌شود.</div>
              ) : (
                <div className="space-y-2 text-xs max-h-60 overflow-y-auto">
                  {vitals.navigations.slice(0, 12).map((n, i) => (
                    <div key={`${n.tab}-${n.at}-${i}`} className="flex justify-between py-1 border-b border-zinc-100 dark:border-zinc-800/60">
                      <span className="font-mono text-[11px]">{n.tab}</span>
                      <span className={`font-bold tabular-nums ${statusTone(n.durationMs <= 100)}`}>{n.durationMs} ms</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'loadtest' && (
        <div className="space-y-4">
          <div className={cardClass}>
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="grid grid-cols-3 gap-3 flex-1">
                <label className="text-xs space-y-1"><span className="text-zinc-500 block">کاربر هم‌زمان</span>
                  <select value={loadUsers} onChange={(e) => setLoadUsers(Number(e.target.value))} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-2 text-xs font-bold tabular-nums">
                    <option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option>
                  </select>
                </label>
                <label className="text-xs space-y-1"><span className="text-zinc-500 block">تعداد موج (Waves)</span>
                  <select value={loadWaves} onChange={(e) => setLoadWaves(Number(e.target.value))} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-2 text-xs font-bold tabular-nums">
                    <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value={5}>5</option>
                  </select>
                </label>
                <label className="text-xs space-y-1"><span className="text-zinc-500 block">حجم پاسخ (Byte)</span>
                  <select value={payloadBytes} onChange={(e) => setPayloadBytes(Number(e.target.value))} className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 py-2 text-xs font-bold tabular-nums">
                    <option value={256}>256 B</option><option value={512}>512 B</option><option value={1024}>1024 B</option><option value={4096}>4096 B</option>
                  </select>
                </label>
              </div>
              <button type="button" disabled={loadRunning} onClick={runRealLoadTest} className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold transition-colors">
                {loadRunning ? <RefreshCw size={15} className="animate-spin" /> : <Play size={15} />}
                {loadRunning ? `در حال اجرا (${loadProgress}%)` : 'اجرای تست واقعی بار'}
              </button>
            </div>
            {loadRunning && <div className="w-full h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full mt-4 overflow-hidden"><div className="h-full bg-blue-600 transition-all" style={{ width: `${loadProgress}%` }} /></div>}
          </div>

          {loadResult && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className={cardClass}><div className="text-[11px] text-zinc-500">درخواست‌های موفق / کل</div><div className="text-2xl font-bold tabular-nums mt-1">{loadResult.succeeded} / {loadResult.totalRequests}</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">خطا: {loadResult.failed}</div></div>
              <div className={cardClass}><div className="text-[11px] text-zinc-500">توان پردازش (RPS)</div><div className="text-2xl font-bold tabular-nums mt-1 text-blue-600 dark:text-blue-400">{loadResult.rps}</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">کل زمان: {loadResult.durationMs} ms</div></div>
              <div className={cardClass}><div className="text-[11px] text-zinc-500">صدک p50 / p95 / p99</div><div className="text-xl font-bold tabular-nums mt-1">{loadResult.p50} / {loadResult.p95} / {loadResult.p99} ms</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">میانگین پردازش سرور: {loadResult.avgServerProcMs} ms</div></div>
              <div className={cardClass}><div className="text-[11px] text-zinc-500">کمینه FPS / وظایف طولانی</div><div className="text-2xl font-bold tabular-nums mt-1">{loadResult.minFpsDuringLoad} / {loadResult.longTasksDuringLoad}</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">اوج هم‌زمان سرور: {loadResult.peakServerConcurrency} · حافظه: {formatNum(loadResult.memoryDeltaMB, ' MB')}</div></div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'worker' && (
        <div className="space-y-4">
          <div className={cardClass}>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <label className="text-xs space-y-1"><span className="text-zinc-500 block">تعداد رکوردهای مالی و CRM فارسی</span>
                <select value={benchSize} onChange={(e) => setBenchSize(Number(e.target.value))} className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs font-bold tabular-nums">
                  <option value={20000}>20,000 رکورد</option><option value={50000}>50,000 رکورد</option><option value={80000}>80,000 رکورد</option>
                </select>
              </label>
              <button type="button" disabled={benchRunning} onClick={runWorkerBenchmark} className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-bold disabled:opacity-60">
                {benchRunning ? <RefreshCw size={15} className="animate-spin" /> : <Cpu size={15} />}
                {benchRunning ? 'در حال مقایسه...' : 'اجرای مقایسه Worker و Main Thread'}
              </button>
            </div>
          </div>
          {benchResult && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className={cardClass}>
                <h2 className="text-sm font-bold mb-3">نمودار مقایسه وقفه فریم و مدت پردازش</h2>
                <div className="h-60 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={benchmarkChartData}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                      <XAxis dataKey="metric" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 10 }} /><Tooltip />
                      <Bar dataKey="Worker" fill="#10b981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="MainThread" fill="#f59e0b" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className={cardClass}>
                <h2 className="text-sm font-bold mb-3">جزئیات عددی واقعی</h2>
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">محیط اجرا</span><span className="font-bold">{benchResult.executedInWorker ? 'Web Worker مستقل' : 'Fallback'}</span></div>
                  <div className="flex justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">مدت Worker / Main Thread</span><span className="font-bold tabular-nums">{benchResult.workerDurationMs} ms / {benchResult.mainThreadDurationMs} ms</span></div>
                  <div className="flex justify-between py-1.5 border-b border-zinc-100 dark:border-zinc-800"><span className="text-zinc-500">بیشترین قفل شدن فریم (Worker / Main)</span><span className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{benchResult.workerMaxFrameGapMs} ms / {benchResult.mainThreadMaxFrameGapMs} ms</span></div>
                  <div className="flex justify-between py-1.5"><span className="text-zinc-500">تعداد نتایج منطبق</span><span className="font-bold tabular-nums">{benchResult.workerMatches.toLocaleString('fa-IR')}</span></div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'sync' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {(['sayan', 'crm', 'accounting', 'general'] as const).map((lane) => {
              const info = syncState.lanes[lane];
              const titles = { sayan: 'مسیر سایان (مستقل)', crm: 'مسیر CRM', accounting: 'مسیر حسابداری', general: 'عملیات عمومی' };
              return (
                <div key={lane} className={cardClass}>
                  <div className="text-xs font-bold">{titles[lane]}</div>
                  <div className="text-[11px] text-zinc-500 tabular-nums mt-2 space-y-1">
                    <div>در صف / در حال اجرا: {info.pending + info.syncing}</div>
                    <div>تایید نهایی‌شده: {info.confirmed}</div>
                    <div>نیاز به اقدام: {info.needsAction}</div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className={`${cardClass} flex flex-wrap items-center gap-2`}>
            <button type="button" onClick={() => invisibleSyncEngine.setSimulatedOffline(!syncState.simulatedOffline)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors ${syncState.simulatedOffline ? 'bg-amber-600 text-white border-amber-600' : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800'}`}>
              {syncState.simulatedOffline ? <WifiOff size={14} /> : <Wifi size={14} />}
              {syncState.simulatedOffline ? 'بازگشت به آنلاین و بازیابی صف' : 'شبیه‌سازی قطعی ارتباط'}
            </button>
            <button type="button" disabled={syncState.sayanSyncing} onClick={() => void invisibleSyncEngine.triggerBackgroundSayanSync(15000)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-60">
              <RefreshCw size={14} className={syncState.sayanSyncing ? 'animate-spin' : ''} /> همگام‌سازی سایان (۱۵هزار رکورد در Worker)
            </button>
            <button type="button" onClick={() => invisibleSyncEngine.enqueue('crm', 'ثبت پیگیری مشتری (Optimistic)')} className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800">تست نوشتن Optimistic در CRM</button>
            <button type="button" onClick={() => invisibleSyncEngine.enqueue('accounting', 'ثبت پیش‌نویس سند حسابداری (Optimistic)')} className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800">تست نوشتن Optimistic حسابداری</button>
            <button type="button" onClick={() => invisibleSyncEngine.clearCompleted()} className="px-3 py-2 rounded-lg text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 mr-auto">پاک‌کردن تاییدشده‌ها</button>
          </div>
          {syncState.lastSayanSummary && (
            <div className="text-xs text-zinc-600 dark:text-zinc-300 px-1 tabular-nums">
              آخرین همگام‌سازی سایان: {syncState.lastSayanSummary.processed} رکورد در {syncState.lastSayanSummary.durationMs}ms ({syncState.lastSayanSummary.executedIn}) — منطبق: {syncState.lastSayanSummary.matched} · مغایر: {syncState.lastSayanSummary.mismatched}
            </div>
          )}
          <div className={cardClass}>
            <h2 className="text-sm font-bold mb-3">صف پایدار (Outbox)</h2>
            {syncState.items.length === 0 ? (
              <div className="text-xs text-zinc-500 py-6 text-center">صف عملیات پس‌زمینه خالی است.</div>
            ) : (
              <div className="space-y-2">
                {syncState.items.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 px-3 rounded-lg border border-zinc-200/70 dark:border-zinc-800 text-xs">
                    <div className="flex items-center gap-2">
                      {item.state === 'confirmed' ? <CheckCircle2 size={15} className="text-emerald-600" /> : item.state === 'needs_action' ? <AlertTriangle size={15} className="text-red-600" /> : <RefreshCw size={15} className="text-blue-600" />}
                      <div>
                        <div className="font-bold">{item.label}</div>
                        <div className="text-[11px] text-zinc-500">مسیر: {item.lane} · وضعیت: {item.state} · تلاش: {item.attempts}{item.errorMessage ? ` · ${item.errorMessage}` : ''}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {(item.state === 'queued_offline' || item.state === 'needs_action') && (
                        <button type="button" onClick={() => invisibleSyncEngine.retryItem(item.id)} className="px-2.5 py-1 rounded border border-zinc-200 dark:border-zinc-700 font-bold">تلاش مجدد</button>
                      )}
                      <button type="button" onClick={() => invisibleSyncEngine.dismissItem(item.id)} className="px-2 py-1 text-zinc-500 hover:text-red-600">حذف</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'cache' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className={cardClass}><div className="text-[11px] text-zinc-500">نرخ اصابت کش (Hit Rate)</div><div className="text-2xl font-bold tabular-nums mt-1 text-emerald-600 dark:text-emerald-400">{cacheStats.hitRatePercent}%</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">L1: {cacheStats.l1Hits} · L2: {cacheStats.l2Hits} · Miss: {cacheStats.misses}</div></div>
            <div className={cardClass}><div className="text-[11px] text-zinc-500">حجم L1 RAM</div><div className="text-2xl font-bold tabular-nums mt-1">{formatBytes(cacheStats.l1Bytes)}</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">کلیدها: {cacheStats.l1Count} / {cacheStats.l1MaxEntries}</div></div>
            <div className={cardClass}><div className="text-[11px] text-zinc-500">درخواست‌های ادغام‌شده (Dedup)</div><div className="text-2xl font-bold tabular-nums mt-1">{cacheStats.dedupCoalesced}</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">در حال اجرا: {cacheStats.inFlightCount}</div></div>
            <div className={cardClass}><div className="text-[11px] text-zinc-500">ماژول‌های Prefetch شده</div><div className="text-2xl font-bold tabular-nums mt-1">{prefetchStats.prefetchedCount}</div><div className="text-[11px] text-zinc-500 tabular-nums mt-1">IndexedDB L2: {cacheStats.l2Available ? 'فعال' : 'غیرفعال'}</div></div>
          </div>
          <div className={`${cardClass} flex flex-wrap items-center gap-2`}>
            <input type="text" value={cacheFilter} onChange={(e) => setCacheFilter(e.target.value)} placeholder="فیلتر کلیدهای کش..." className="flex-1 min-w-[200px] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs outline-none" />
            <button type="button" onClick={() => { ['manage', 'sales', 'sayan', 'warehouse', 'settings'].forEach((id) => prefetchRoute(id)); }} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold">گرم‌سازی هوشمند صفحات پرتکرار</button>
            <button type="button" onClick={() => invisibleCache.clearAll()} className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800">پاک‌سازی کامل کش</button>
          </div>
          <div className={`${cardClass} overflow-x-auto`}>
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                  <th className="py-2 font-semibold">کلید</th><th className="py-2 font-semibold">وضعیت</th><th className="py-2 font-semibold">حجم</th><th className="py-2 font-semibold">سن</th><th className="py-2 font-semibold">اعتبار باقی‌مانده</th>
                </tr>
              </thead>
              <tbody>
                {cacheEntries.length === 0 ? (
                  <tr><td colSpan={5} className="py-6 text-center text-zinc-500">هنوز موردی در حافظه L1 ذخیره نشده است.</td></tr>
                ) : cacheEntries.slice(0, 40).map((entry) => (
                  <tr key={entry.key} className="border-b border-zinc-100 dark:border-zinc-800/60">
                    <td className="py-2 font-mono text-[11px]" dir="ltr">{entry.key}</td>
                    <td className="py-2 font-bold">{entry.freshness}</td>
                    <td className="py-2 tabular-nums">{formatBytes(entry.sizeBytes)}</td>
                    <td className="py-2 tabular-nums">{entry.ageSec}s</td>
                    <td className="py-2 tabular-nums">{entry.ttlLeftSec}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default InvisiblePerformanceCenter;
