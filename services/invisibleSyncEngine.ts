import { perfWorker } from './perfWorker';
import { getEffectiveApiUrl } from './apiService';

export type SyncLane = 'sayan' | 'crm' | 'accounting' | 'general';
export type SyncItemState = 'optimistic' | 'syncing' | 'confirmed' | 'queued_offline' | 'needs_action';

export interface SyncTaskItem {
  id: string;
  lane: SyncLane;
  label: string;
  state: SyncItemState;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  confirmedAt?: number;
  errorMessage?: string;
  payload?: Record<string, any>;
}

export interface SyncEngineSnapshot {
  isOnline: boolean;
  simulatedOffline: boolean;
  sayanSyncing: boolean;
  lastSayanSyncAt: number | null;
  lastSayanSummary: { processed: number; matched: number; mismatched: number; durationMs: number; executedIn: string } | null;
  pendingCount: number;
  confirmedCount: number;
  needsActionCount: number;
  lanes: Record<SyncLane, { pending: number; syncing: number; confirmed: number; needsAction: number }>;
  items: SyncTaskItem[];
}

const OUTBOX_STORAGE_KEY = 'delkam_invisible_sync_outbox_v1';
const MAX_STORED_ITEMS = 60;

class InvisibleSyncEngine {
  private initialized = false;
  private items: SyncTaskItem[] = [];
  private listeners = new Set<() => void>();
  private simulatedOffline = false;
  private browserOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  private sayanSyncing = false;
  private lastSayanSyncAt: number | null = null;
  private lastSayanSummary: SyncEngineSnapshot['lastSayanSummary'] = null;
  private executors = new Map<string, () => Promise<void>>();

  public init() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;
    this.loadOutbox();
    window.addEventListener('online', () => { this.browserOnline = true; this.emit(); void this.flushOutbox(); });
    window.addEventListener('offline', () => { this.browserOnline = false; this.emit(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void this.flushOutbox(); });
    window.setInterval(() => { if (this.isOnline()) void this.flushOutbox(); }, 5000);
  }

  private isOnline(): boolean { return this.browserOnline && !this.simulatedOffline; }

  private loadOutbox() {
    try {
      const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.items = parsed.slice(0, MAX_STORED_ITEMS).map((item: SyncTaskItem) => ({
          ...item,
          state: item.state === 'syncing' || item.state === 'optimistic' ? 'queued_offline' : item.state
        }));
      }
    } catch {}
  }

  private persistOutbox() {
    try { localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(this.items.slice(0, MAX_STORED_ITEMS))); } catch {}
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit() {
    this.persistOutbox();
    this.listeners.forEach((fn) => { try { fn(); } catch {} });
  }

  public setSimulatedOffline(offline: boolean) {
    this.simulatedOffline = offline;
    this.emit();
    if (!offline && this.browserOnline) void this.flushOutbox();
  }

  public enqueue(lane: SyncLane, label: string, payload?: Record<string, any>, executor?: () => Promise<void>): SyncTaskItem {
    const id = `${lane}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();
    const item: SyncTaskItem = { id, lane, label, state: 'optimistic', attempts: 0, createdAt: now, updatedAt: now, payload };
    if (executor) this.executors.set(id, executor);
    this.items.unshift(item);
    if (this.items.length > MAX_STORED_ITEMS) this.items.pop();
    this.emit();
    if (!this.isOnline()) {
      item.state = 'queued_offline';
      item.updatedAt = Date.now();
      this.emit();
      return item;
    }
    void this.processItem(item.id);
    return item;
  }

  private async processItem(id: string) {
    const item = this.items.find((x) => x.id === id);
    if (!item || item.state === 'confirmed' || item.state === 'syncing') return;
    if (!this.isOnline()) {
      item.state = 'queued_offline';
      item.updatedAt = Date.now();
      this.emit();
      return;
    }
    item.state = 'syncing';
    item.attempts += 1;
    item.updatedAt = Date.now();
    item.errorMessage = undefined;
    this.emit();
    try {
      const executor = this.executors.get(id);
      if (executor) await executor();
      else {
        const res = await fetch(getEffectiveApiUrl('/ping'), { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
      item.state = 'confirmed';
      item.confirmedAt = Date.now();
      item.updatedAt = Date.now();
      this.executors.delete(id);
    } catch (err: any) {
      if (!this.isOnline() || item.attempts < 2) {
        item.state = 'queued_offline';
        item.errorMessage = err?.message || 'اختلال موقت ارتباط - آماده بازیابی';
      } else {
        item.state = 'needs_action';
        item.errorMessage = err?.message || 'نیاز به بررسی دستی کاربر';
      }
      item.updatedAt = Date.now();
    }
    this.emit();
  }

  public async flushOutbox() {
    if (!this.isOnline()) return;
    const queued = this.items.filter((x) => x.state === 'queued_offline' || x.state === 'optimistic');
    await Promise.allSettled(queued.map((item) => this.processItem(item.id)));
  }

  public async triggerBackgroundSayanSync(recordCount = 15000) {
    if (this.sayanSyncing) return;
    this.sayanSyncing = true;
    this.emit();
    try {
      this.lastSayanSummary = await perfWorker.reconcileSayan(recordCount);
      this.lastSayanSyncAt = Date.now();
    } finally {
      this.sayanSyncing = false;
      this.emit();
    }
  }

  public retryItem(id: string) {
    const item = this.items.find((x) => x.id === id);
    if (!item) return;
    item.state = 'queued_offline';
    item.errorMessage = undefined;
    item.updatedAt = Date.now();
    this.emit();
    void this.processItem(id);
  }

  public dismissItem(id: string) {
    this.items = this.items.filter((x) => x.id !== id);
    this.executors.delete(id);
    this.emit();
  }

  public clearCompleted() {
    this.items = this.items.filter((x) => x.state !== 'confirmed');
    this.emit();
  }

  public getSnapshot(): SyncEngineSnapshot {
    const lanes: SyncEngineSnapshot['lanes'] = {
      sayan: { pending: 0, syncing: 0, confirmed: 0, needsAction: 0 },
      crm: { pending: 0, syncing: 0, confirmed: 0, needsAction: 0 },
      accounting: { pending: 0, syncing: 0, confirmed: 0, needsAction: 0 },
      general: { pending: 0, syncing: 0, confirmed: 0, needsAction: 0 }
    };
    let pendingCount = 0, confirmedCount = 0, needsActionCount = 0;
    this.items.forEach((it) => {
      const l = lanes[it.lane];
      if (it.state === 'confirmed') { confirmedCount += 1; l.confirmed += 1; }
      else if (it.state === 'needs_action') { needsActionCount += 1; l.needsAction += 1; }
      else if (it.state === 'syncing') { pendingCount += 1; l.syncing += 1; }
      else { pendingCount += 1; l.pending += 1; }
    });
    return {
      isOnline: this.isOnline(),
      simulatedOffline: this.simulatedOffline,
      sayanSyncing: this.sayanSyncing,
      lastSayanSyncAt: this.lastSayanSyncAt,
      lastSayanSummary: this.lastSayanSummary,
      pendingCount,
      confirmedCount,
      needsActionCount,
      lanes,
      items: this.items.slice()
    };
  }
}

export const invisibleSyncEngine = new InvisibleSyncEngine();
