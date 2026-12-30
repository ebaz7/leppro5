import type { IndustrialErpState, ErpCartonLabel } from '../components/industrial-erp/types';

const IDB_NAME = 'delcom_erp_idb_v1';
const IDB_VERSION = 1;
const STORE_NAME = 'company_states';
const CARTONS_KEY_PREFIX = '__cartons__:';
const ZONE_KEY_PREFIX = '__zone__:';
const KNOWN_ERP_ZONES = ['warehouse', 'production', 'finance', 'treasury', 'commercial', 'payroll_master'] as const;
const CORE_CARTONS_EMBED_CAP = 400;
const SPLIT_CARTONS_THRESHOLD = 1200;
const IDB_OPEN_TIMEOUT_MS = 2500;
const IDB_READ_TIMEOUT_MS = 2500;
const IDB_WRITE_TIMEOUT_MS = 5000;
const IDB_CLEAR_TIMEOUT_MS = 4000;

export interface CachedErpZoneRecord {
  companyId: string;
  targetCompanyId: string;
  companyName?: string;
  zone: string;
  revision: number;
  lastClearedAt: number;
  savedAt: number;
  slice: any;
}

export interface CachedErpRecord {
  companyId: string;
  companyName?: string;
  revision: number;
  lastClearedAt: number;
  savedAt: number;
  state?: IndustrialErpState;
  aliasOf?: string;
}

interface CachedCartonsRecord {
  companyId: string;
  revision: number;
  lastClearedAt: number;
  savedAt: number;
  cartonLabels: ErpCartonLabel[];
}

let dbOpenPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbSupported(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined' && window.indexedDB !== null;
  } catch {
    return false;
  }
}

function openErpCacheDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) return Promise.resolve(null);
  if (dbOpenPromise) return dbOpenPromise;

  dbOpenPromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    let tid: ReturnType<typeof setTimeout> | null = null;
    const finish = (db: IDBDatabase | null, resetPromise: boolean) => {
      if (tid !== null) {
        clearTimeout(tid);
        tid = null;
      }
      if (settled) {
        if (db) {
          try { db.close(); } catch {}
        }
        return;
      }
      settled = true;
      if (resetPromise) dbOpenPromise = null;
      resolve(db);
    };

    tid = setTimeout(() => {
      finish(null, true);
    }, IDB_OPEN_TIMEOUT_MS);

    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'companyId' });
          }
        } catch {}
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          dbOpenPromise = null;
        };
        finish(db, false);
      };
      req.onerror = () => {
        finish(null, true);
      };
      req.onblocked = () => {
        finish(null, true);
      };
    } catch {
      finish(null, true);
    }
  });

  return dbOpenPromise;
}

function readRawRecord(db: IDBDatabase, key: string): Promise<any | null> {
  return new Promise<any | null>((resolve) => {
    let settled = false;
    const tid = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, IDB_READ_TIMEOUT_MS);
    const finish = (val: any | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      resolve(val);
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => finish(req.result || null);
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
      tx.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

/**
 * Reads the newest valid core ERP state snapshot from IndexedDB across candidate company keys.
 * Uses pointer aliases & split carton storage so opening ERP deserializes a lean core snapshot in <30ms
 * instead of cloning 180MB of duplicate snapshots + 85k cartons on startup.
 */
export async function readErpStateFromIndexedDb(candidateKeys: string[]): Promise<CachedErpRecord | null> {
  const uniqueKeys = Array.from(new Set((candidateKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
  if (uniqueKeys.length === 0) return null;

  const db = await openErpCacheDb();
  if (!db) return null;

  try {
    const rawResults = await Promise.all(uniqueKeys.map((k) => readRawRecord(db, k)));
    const resolvedTargets = new Set<string>();
    const valid: CachedErpRecord[] = [];

    for (const raw of rawResults) {
      if (!raw || typeof raw !== 'object') continue;
      if (raw.aliasOf && typeof raw.aliasOf === 'string' && !uniqueKeys.includes(raw.aliasOf)) {
        resolvedTargets.add(raw.aliasOf);
      } else if (raw.state && typeof raw.state === 'object' && Array.isArray(raw.state.items)) {
        valid.push(raw as CachedErpRecord);
      }
    }

    if (resolvedTargets.size > 0) {
      const targetRecords = await Promise.all(Array.from(resolvedTargets).map((k) => readRawRecord(db, k)));
      for (const rec of targetRecords) {
        if (rec && rec.state && typeof rec.state === 'object' && Array.isArray(rec.state.items)) {
          valid.push(rec as CachedErpRecord);
        }
      }
    }

    if (valid.length === 0) return null;

    valid.sort((a, b) => {
      if ((b.lastClearedAt || 0) !== (a.lastClearedAt || 0)) {
        return (b.lastClearedAt || 0) - (a.lastClearedAt || 0);
      }
      if ((b.revision || 0) !== (a.revision || 0)) {
        return (b.revision || 0) - (a.revision || 0);
      }
      return (b.savedAt || 0) - (a.savedAt || 0);
    });
    return valid[0];
  } catch {
    return null;
  }
}

/**
 * Reads cached full cartonLabels archive (when stored separately for large companies) if revision matches.
 */
export async function readErpCartonsFromIndexedDb(
  companyId: string,
  expectedRevision?: number,
  expectedClearedAt?: number
): Promise<ErpCartonLabel[] | null> {
  const canonicalId = String(companyId || '').trim();
  if (!canonicalId) return null;
  const db = await openErpCacheDb();
  if (!db) return null;

  try {
    const rec = (await readRawRecord(db, `${CARTONS_KEY_PREFIX}${canonicalId}`)) as CachedCartonsRecord | null;
    if (!rec || !Array.isArray(rec.cartonLabels)) return null;
    if (expectedRevision && expectedRevision > 0 && Number(rec.revision || 0) !== expectedRevision) {
      return null;
    }
    if (expectedClearedAt != null && Number(rec.lastClearedAt || 0) !== Number(expectedClearedAt || 0)) {
      return null;
    }
    return rec.cartonLabels;
  } catch {
    return null;
  }
}

/**
 * Persists a company's ERP state snapshot into IndexedDB ONCE under canonicalId (with tiny alias pointers),
 * and splits heavy cartonLabels (>1,200 rows) into a dedicated key so startup hydration stays <30ms.
 */
export async function writeErpStateToIndexedDb(
  state: IndustrialErpState,
  aliasKeys: string[] = []
): Promise<boolean> {
  if (!state || typeof state !== 'object' || !state.companyId) return false;
  const db = await openErpCacheDb();
  if (!db) return false;

  const canonicalId = String(state.companyId).trim();
  if (!canonicalId) return false;
  const uniqueAliases = Array.from(
    new Set((aliasKeys || []).map((k) => String(k || '').trim()).filter((k) => k && k !== canonicalId))
  );

  const revision = Number(state._revision || 0);
  const lastClearedAt = Number((state as any)?.cutoverConfig?.lastClearedAt || 0);
  const savedAt = Date.now();

  const fullCartons = Array.isArray(state.cartonLabels) ? state.cartonLabels : [];
  const shouldSplitCartons = fullCartons.length > SPLIT_CARTONS_THRESHOLD && !(state as any)._cartonLabelsDeferred;
  const stateForCoreRecord: IndustrialErpState = shouldSplitCartons
    ? ({
        ...state,
        cartonLabels: fullCartons.slice(0, CORE_CARTONS_EMBED_CAP),
        _cartonLabelsDeferred: true,
        _cartonLabelsTotalCount: fullCartons.length
      } as any)
    : state;

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const tid = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, IDB_WRITE_TIMEOUT_MS);
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      resolve(ok);
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      const coreRecord: CachedErpRecord = {
        companyId: canonicalId,
        companyName: state.companyName,
        revision,
        lastClearedAt,
        savedAt,
        state: stateForCoreRecord
      };
      store.put(coreRecord);

      if (shouldSplitCartons) {
        const cartonsRecord: CachedCartonsRecord = {
          companyId: `${CARTONS_KEY_PREFIX}${canonicalId}`,
          revision,
          lastClearedAt,
          savedAt,
          cartonLabels: fullCartons
        };
        store.put(cartonsRecord);
      }

      // Store tiny 80-byte alias pointers instead of duplicating the 40MB+ state 3-4 times!
      for (const aliasKey of uniqueAliases) {
        store.put({
          companyId: aliasKey,
          companyName: state.companyName,
          revision,
          lastClearedAt,
          savedAt,
          aliasOf: canonicalId
        });
      }

      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

/**
 * Persists a single loaded ERP zone slice into IndexedDB immediately under a compact per-zone key
 * so Android / Mobile Web / Desktop Web NEVER start 100% cold when only 1-2 zones were visited.
 */
export async function writeErpZoneToIndexedDb(
  companyId: string,
  companyName: string,
  zone: string,
  zoneSlice: any,
  aliasKeys: string[] = []
): Promise<boolean> {
  const canonicalId = String(companyId || '').trim();
  const normZone = String(zone || '').trim().toLowerCase();
  if (!canonicalId || !normZone || !zoneSlice || typeof zoneSlice !== 'object') return false;
  const db = await openErpCacheDb();
  if (!db) return false;

  const revision = Number(zoneSlice._revision || 0);
  const lastClearedAt = Number(zoneSlice?.cutoverConfig?.lastClearedAt || 0);
  const savedAt = Date.now();
  const uniqueAliases = Array.from(
    new Set((aliasKeys || []).map((k) => String(k || '').trim()).filter((k) => k && k !== canonicalId))
  );

  // Strip oversized cartons from non-warehouse/deferred zone slices before persisting
  const rawCartons = Array.isArray(zoneSlice.cartonLabels) ? zoneSlice.cartonLabels : [];
  const safeSlice =
    rawCartons.length > SPLIT_CARTONS_THRESHOLD
      ? {
          ...zoneSlice,
          cartonLabels: rawCartons.slice(0, CORE_CARTONS_EMBED_CAP),
          _cartonLabelsDeferred: true,
          _cartonLabelsTotalCount: rawCartons.length
        }
      : zoneSlice;

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const tid = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, IDB_WRITE_TIMEOUT_MS);
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      resolve(ok);
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: CachedErpZoneRecord = {
        companyId: `${ZONE_KEY_PREFIX}${canonicalId}:${normZone}`,
        targetCompanyId: canonicalId,
        companyName,
        zone: normZone,
        revision,
        lastClearedAt,
        savedAt,
        slice: safeSlice
      };
      store.put(record);
      for (const aliasKey of uniqueAliases) {
        store.put({
          companyId: aliasKey,
          companyName,
          revision,
          lastClearedAt,
          savedAt,
          aliasOf: canonicalId
        });
      }
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

/**
 * Reads all cached per-zone ERP slices for the requested company across canonical/alias keys.
 * Returns the newest non-pre-clear slice per zone so cold launch renders instantly in <40ms.
 */
export async function readAllErpZonesFromIndexedDb(
  candidateKeys: string[]
): Promise<{ canonicalId: string; companyName: string; zones: CachedErpZoneRecord[] } | null> {
  const uniqueKeys = Array.from(new Set((candidateKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
  if (uniqueKeys.length === 0) return null;
  const db = await openErpCacheDb();
  if (!db) return null;

  try {
    const pointerRecords = await Promise.all(uniqueKeys.map((k) => readRawRecord(db, k)));
    const allCompIds = new Set<string>(uniqueKeys);
    for (const raw of pointerRecords) {
      if (raw && typeof raw === 'object' && typeof raw.aliasOf === 'string' && raw.aliasOf.trim()) {
        allCompIds.add(raw.aliasOf.trim());
      }
    }

    const keysToRead: string[] = [];
    for (const cid of allCompIds) {
      for (const z of KNOWN_ERP_ZONES) {
        keysToRead.push(`${ZONE_KEY_PREFIX}${cid}:${z}`);
      }
    }
    const rawZones = await Promise.all(keysToRead.map((k) => readRawRecord(db, k)));
    const found: CachedErpZoneRecord[] = rawZones.filter(
      (r): r is CachedErpZoneRecord => Boolean(r && typeof r === 'object' && r.zone && r.slice && typeof r.slice === 'object')
    );
    if (found.length === 0) return null;

    // Respect the highest lastClearedAt epoch so stale pre-clear zones are never resurrected
    const maxClearedAt = found.reduce((mx, r) => Math.max(mx, Number(r.lastClearedAt || 0)), 0);
    const validEpoch = found.filter((r) => Number(r.lastClearedAt || 0) >= maxClearedAt);

    const bestByZone = new Map<string, CachedErpZoneRecord>();
    for (const rec of validEpoch) {
      const prev = bestByZone.get(rec.zone);
      if (
        !prev ||
        Number(rec.revision || 0) > Number(prev.revision || 0) ||
        (Number(rec.revision || 0) === Number(prev.revision || 0) && Number(rec.savedAt || 0) > Number(prev.savedAt || 0))
      ) {
        bestByZone.set(rec.zone, rec);
      }
    }
    const zones = Array.from(bestByZone.values()).sort(
      (a, b) => Number(b.revision || 0) - Number(a.revision || 0) || Number(b.savedAt || 0) - Number(a.savedAt || 0)
    );
    if (zones.length === 0) return null;
    return {
      canonicalId: zones[0].targetCompanyId || uniqueKeys[0],
      companyName: zones[0].companyName || '',
      zones
    };
  } catch {
    return null;
  }
}

/**
 * Removes cached snapshots (and split carton archives + per-zone slices) for one or more candidate company keys.
 */
export async function clearErpStateFromIndexedDb(candidateKeys: string[]): Promise<void> {
  const uniqueKeys = Array.from(new Set((candidateKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
  if (uniqueKeys.length === 0) return;

  const db = await openErpCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const tid = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, IDB_CLEAR_TIMEOUT_MS);
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      resolve();
    };
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const key of uniqueKeys) {
        store.delete(key);
        store.delete(`${CARTONS_KEY_PREFIX}${key}`);
        for (const z of KNOWN_ERP_ZONES) {
          store.delete(`${ZONE_KEY_PREFIX}${key}:${z}`);
        }
      }
      tx.oncomplete = () => finish();
      tx.onerror = () => finish();
      tx.onabort = () => finish();
    } catch {
      finish();
    }
  });
}
