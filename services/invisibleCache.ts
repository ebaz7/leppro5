export type CacheFreshness = 'fresh' | 'stale' | 'expired' | 'miss';

export interface CacheEntry<T = any> {
  key: string;
  data: T;
  createdAt: number;
  updatedAt: number;
  staleAt: number;
  expiresAt: number;
  tags: string[];
  etag?: string;
  sizeBytes: number;
}

export interface CacheLookupResult<T = any> {
  status: CacheFreshness;
  layer: 'l1' | 'l2' | 'none';
  value?: T;
  entry?: CacheEntry<T>;
}

export interface CacheStats {
  l1Count: number;
  l1Bytes: number;
  l1MaxEntries: number;
  l1MaxBytes: number;
  l1Hits: number;
  l2Hits: number;
  misses: number;
  staleHits: number;
  evictions: number;
  dedupCoalesced: number;
  inFlightCount: number;
  hitRatePercent: number;
  l2Available: boolean;
}

const DB_NAME = 'delkam_invisible_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const L1_MAX_ENTRIES = 220;
const L1_MAX_BYTES = 18 * 1024 * 1024;
const DEFAULT_STALE_MS = 30_000;
const DEFAULT_TTL_MS = 10 * 60_000;

const estimateBytes = (value: unknown): number => {
  try {
    if (value === undefined || value === null) return 16;
    if (typeof value === 'string') return value.length * 2;
    return JSON.stringify(value).length * 2;
  } catch {
    return 1024;
  }
};

export function deriveTagsFromEndpoint(endpoint: string): string[] {
  const clean = String(endpoint || '')
    .replace(/^GET:/i, '')
    .split('?')[0]
    .replace(/^\/+/, '');
  if (!clean) return ['general'];
  const first = clean.split('/')[0].toLowerCase();
  const tags = new Set<string>([first]);
  if (first.includes('order') || first === 'payments') tags.add('orders');
  if (first.includes('sales') || first.includes('crm') || first.includes('contact')) tags.add('crm');
  if (first.includes('sayan')) tags.add('sayan');
  if (first.includes('warehouse') || first.includes('product')) tags.add('warehouse');
  if (first.includes('setting')) {
    tags.add('settings');
    tags.add('shared-public');
  }
  if (first === 'bio-link' || first === 'announcements') tags.add('shared-public');
  if (first.includes('user')) tags.add('users');
  if (first.includes('task') || first.includes('group')) tags.add('tasks');
  if (first.includes('industrial') || first.includes('erp')) tags.add('erp');
  return Array.from(tags);
}

class InvisibleMultiLayerCache {
  private l1 = new Map<string, CacheEntry<any>>();
  private l1Bytes = 0;
  private inFlight = new Map<string, Promise<any>>();
  private listeners = new Set<() => void>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private l2Available = typeof indexedDB !== 'undefined';

  private stats = {
    l1Hits: 0,
    l2Hits: 0,
    misses: 0,
    staleHits: 0,
    evictions: 0,
    dedupCoalesced: 0
  };

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notifyTimer: number | null = null;
  private emitChange() {
    if (this.notifyTimer !== null || typeof window === 'undefined') return;
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = null;
      this.listeners.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
    }, 120);
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      this.l2Available = false;
      return Promise.resolve(null);
    }
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          this.l2Available = true;
          resolve(req.result);
        };
        req.onerror = () => {
          this.l2Available = false;
          resolve(null);
        };
      } catch {
        this.l2Available = false;
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  private getFreshness(entry: CacheEntry<any>): CacheFreshness {
    const now = Date.now();
    if (now <= entry.staleAt) return 'fresh';
    if (now <= entry.expiresAt) return 'stale';
    return 'expired';
  }

  private promoteL1(entry: CacheEntry<any>) {
    const existing = this.l1.get(entry.key);
    if (existing) {
      this.l1Bytes = Math.max(0, this.l1Bytes - existing.sizeBytes);
      this.l1.delete(entry.key);
    }
    this.l1.set(entry.key, entry);
    this.l1Bytes += entry.sizeBytes;
    this.evictIfNeeded();
  }

  private evictIfNeeded() {
    while (this.l1.size > L1_MAX_ENTRIES || this.l1Bytes > L1_MAX_BYTES) {
      const oldestKey = this.l1.keys().next().value;
      if (!oldestKey) break;
      const oldEntry = this.l1.get(oldestKey);
      this.l1.delete(oldestKey);
      if (oldEntry) {
        this.l1Bytes = Math.max(0, this.l1Bytes - oldEntry.sizeBytes);
      }
      this.stats.evictions += 1;
    }
  }

  public getSync<T = any>(key: string): CacheLookupResult<T> {
    const entry = this.l1.get(key) as CacheEntry<T> | undefined;
    if (!entry) {
      return { status: 'miss', layer: 'none' };
    }
    const status = this.getFreshness(entry);
    this.l1.delete(key);
    this.l1.set(key, entry);
    if (status === 'fresh') {
      this.stats.l1Hits += 1;
      this.emitChange();
      return { status: 'fresh', layer: 'l1', value: entry.data, entry };
    }
    if (status === 'stale') {
      this.stats.l1Hits += 1;
      this.stats.staleHits += 1;
      this.emitChange();
      return { status: 'stale', layer: 'l1', value: entry.data, entry };
    }
    this.stats.misses += 1;
    this.emitChange();
    return { status: 'expired', layer: 'l1', value: entry.data, entry };
  }

  public async get<T = any>(key: string): Promise<CacheLookupResult<T>> {
    const syncRes = this.getSync<T>(key);
    if (syncRes.status === 'fresh' || syncRes.status === 'stale') {
      return syncRes;
    }
    const db = await this.openDb();
    if (!db) {
      this.stats.misses += 1;
      return { status: 'miss', layer: 'none' };
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (res: CacheLookupResult<T>) => {
        if (settled) return;
        settled = true;
        resolve(res);
      };
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const entry = req.result as CacheEntry<T> | undefined;
          if (!entry) {
            this.stats.misses += 1;
            this.emitChange();
            finish({ status: 'miss', layer: 'none' });
            return;
          }
          const status = this.getFreshness(entry);
          this.promoteL1(entry);
          if (status === 'fresh' || status === 'stale') {
            this.stats.l2Hits += 1;
            if (status === 'stale') this.stats.staleHits += 1;
          } else {
            this.stats.misses += 1;
          }
          this.emitChange();
          finish({ status, layer: 'l2', value: entry.data, entry });
        };
        req.onerror = () => finish({ status: 'miss', layer: 'none' });
      } catch {
        finish({ status: 'miss', layer: 'none' });
      }
    });
  }

  public set<T = any>(
    key: string,
    data: T,
    options?: { staleMs?: number; ttlMs?: number; tags?: string[]; etag?: string; persistL2?: boolean }
  ): CacheEntry<T> {
    const now = Date.now();
    const staleMs = Math.max(1_000, options?.staleMs ?? DEFAULT_STALE_MS);
    const ttlMs = Math.max(staleMs, options?.ttlMs ?? DEFAULT_TTL_MS);
    const sizeBytes = estimateBytes(data);
    const entry: CacheEntry<T> = {
      key,
      data,
      createdAt: now,
      updatedAt: now,
      staleAt: now + staleMs,
      expiresAt: now + ttlMs,
      tags: options?.tags && options.tags.length > 0 ? options.tags : deriveTagsFromEndpoint(key),
      etag: options?.etag,
      sizeBytes
    };

    if (sizeBytes <= L1_MAX_BYTES * 0.35) {
      this.promoteL1(entry);
    }

    if (options?.persistL2 !== false && sizeBytes <= 4 * 1024 * 1024) {
      const persistTask = () => {
        void this.openDb().then((db) => {
          if (!db) return;
          try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(entry);
          } catch {}
        });
      };
      if (typeof window !== 'undefined') window.setTimeout(persistTask, 20);
      else persistTask();
    }
    this.emitChange();
    return entry;
  }

  public invalidateByTag(tag: string): number {
    const normalized = String(tag || '').toLowerCase();
    let removed = 0;
    if (normalized === 'all' || normalized === '*') {
      removed = this.l1.size;
      this.clearAll();
      return removed;
    }
    const keysToDelete: string[] = [];
    this.l1.forEach((entry, key) => {
      if (entry.tags.some((t) => t.toLowerCase() === normalized)) keysToDelete.push(key);
    });
    keysToDelete.forEach((k) => {
      const old = this.l1.get(k);
      if (old) this.l1Bytes = Math.max(0, this.l1Bytes - old.sizeBytes);
      this.l1.delete(k);
      removed += 1;
    });
    void this.openDb().then((db) => {
      if (!db || keysToDelete.length === 0) return;
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        keysToDelete.forEach((k) => store.delete(k));
      } catch {}
    });
    this.emitChange();
    return removed;
  }

  public clearPrivate(): number {
    let removed = 0;
    const keysToDelete: string[] = [];
    this.l1.forEach((entry, key) => {
      if (!entry.tags.includes('shared-public')) {
        keysToDelete.push(key);
      }
    });
    keysToDelete.forEach((k) => {
      const old = this.l1.get(k);
      if (old) this.l1Bytes = Math.max(0, this.l1Bytes - old.sizeBytes);
      this.l1.delete(k);
      removed += 1;
    });
    void this.openDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const entry = cursor.value as CacheEntry<any> | undefined;
          if (!entry || !Array.isArray(entry.tags) || !entry.tags.includes('shared-public')) {
            cursor.delete();
          }
          cursor.continue();
        };
      } catch {}
    });
    this.emitChange();
    return removed;
  }

  public clearAll(): void {
    this.l1.clear();
    this.l1Bytes = 0;
    void this.openDb().then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
      } catch {}
    });
    this.emitChange();
  }

  public dedup<T = any>(key: string, fetcher: () => Promise<T>): { promise: Promise<T>; coalesced: boolean } {
    const existing = this.inFlight.get(key);
    if (existing) {
      this.stats.dedupCoalesced += 1;
      this.emitChange();
      return { promise: existing as Promise<T>, coalesced: true };
    }
    const promise = Promise.resolve()
      .then(fetcher)
      .finally(() => {
        this.inFlight.delete(key);
        this.emitChange();
      });
    this.inFlight.set(key, promise);
    this.emitChange();
    return { promise, coalesced: false };
  }

  public async fetchSWR<T = any>(
    key: string,
    fetcher: () => Promise<T>,
    options?: { staleMs?: number; ttlMs?: number; tags?: string[]; onBackgroundUpdate?: (data: T) => void }
  ): Promise<{ data: T; source: 'l1' | 'l2' | 'network' }> {
    const cached = await this.get<T>(key);
    if (cached.status === 'fresh' && cached.value !== undefined) {
      return { data: cached.value, source: cached.layer === 'l1' ? 'l1' : 'l2' };
    }
    if (cached.status === 'stale' && cached.value !== undefined) {
      const { promise } = this.dedup(key, async () => {
        const fresh = await fetcher();
        this.set(key, fresh, options);
        options?.onBackgroundUpdate?.(fresh);
        return fresh;
      });
      void promise.catch(() => {});
      return { data: cached.value, source: cached.layer === 'l1' ? 'l1' : 'l2' };
    }
    const { promise } = this.dedup(key, async () => {
      const fresh = await fetcher();
      this.set(key, fresh, options);
      return fresh;
    });
    const data = await promise;
    return { data, source: 'network' };
  }

  public async fetchIncremental<T extends { id?: string | number; updatedAt?: number | string }>(
    cacheKey: string,
    fetcher: (sinceCursor: number | string | null) => Promise<{ items: T[]; cursor?: number | string }>,
    options?: { staleMs?: number; ttlMs?: number; tags?: string[] }
  ): Promise<{ items: T[]; deltaCount: number; source: 'l1' | 'l2' | 'network' }> {
    const cached = await this.get<{ items: T[]; cursor: number | string | null }>(cacheKey);
    const existingItems = cached.value?.items || [];
    const cursor = cached.value?.cursor ?? null;
    const res = await fetcher(cursor);
    const incoming = Array.isArray(res.items) ? res.items : [];
    const map = new Map<string, T>();
    existingItems.forEach((it, idx) => map.set(String(it.id ?? `old_${idx}`), it));
    incoming.forEach((it, idx) => map.set(String(it.id ?? `new_${idx}`), it));
    const merged = Array.from(map.values());
    const nextCursor = res.cursor ?? Date.now();
    this.set(cacheKey, { items: merged, cursor: nextCursor }, options);
    return {
      items: merged,
      deltaCount: incoming.length,
      source: existingItems.length > 0 ? (cached.layer === 'l1' ? 'l1' : 'l2') : 'network'
    };
  }

  public listEntries(): Array<{
    key: string;
    freshness: CacheFreshness;
    sizeBytes: number;
    tags: string[];
    ageSec: number;
    ttlLeftSec: number;
  }> {
    const now = Date.now();
    return Array.from(this.l1.values())
      .map((e) => ({
        key: e.key,
        freshness: this.getFreshness(e),
        sizeBytes: e.sizeBytes,
        tags: e.tags,
        ageSec: Math.max(0, Math.round((now - e.updatedAt) / 1000)),
        ttlLeftSec: Math.max(0, Math.round((e.expiresAt - now) / 1000))
      }))
      .sort((a, b) => a.ageSec - b.ageSec);
  }

  public getStats(): CacheStats {
    const totalHits = this.stats.l1Hits + this.stats.l2Hits;
    const totalLookups = totalHits + this.stats.misses;
    return {
      l1Count: this.l1.size,
      l1Bytes: this.l1Bytes,
      l1MaxEntries: L1_MAX_ENTRIES,
      l1MaxBytes: L1_MAX_BYTES,
      l1Hits: this.stats.l1Hits,
      l2Hits: this.stats.l2Hits,
      misses: this.stats.misses,
      staleHits: this.stats.staleHits,
      evictions: this.stats.evictions,
      dedupCoalesced: this.stats.dedupCoalesced,
      inFlightCount: this.inFlight.size,
      hitRatePercent: totalLookups > 0 ? Math.round((totalHits / totalLookups) * 1000) / 10 : 0,
      l2Available: this.l2Available
    };
  }
}

export const invisibleCache = new InvisibleMultiLayerCache();
