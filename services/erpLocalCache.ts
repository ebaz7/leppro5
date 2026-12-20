import type { IndustrialErpState } from '../components/industrial-erp/types';

const IDB_NAME = 'delcom_erp_idb_v1';
const IDB_VERSION = 1;
const STORE_NAME = 'company_states';

export interface CachedErpRecord {
  companyId: string;
  companyName?: string;
  revision: number;
  lastClearedAt: number;
  savedAt: number;
  state: IndustrialErpState;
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
        resolve(db);
      };
      req.onerror = () => {
        dbOpenPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbOpenPromise = null;
      resolve(null);
    }
  });

  return dbOpenPromise;
}

function readSingleKey(db: IDBDatabase, key: string): Promise<CachedErpRecord | null> {
  return new Promise<CachedErpRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = req.result as CachedErpRecord | undefined;
        if (val && val.state && typeof val.state === 'object' && Array.isArray(val.state.items)) {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Reads the newest valid ERP state snapshot from IndexedDB across candidate company keys.
 * Supports multi-megabyte (40MB-150MB+) snapshots that exceed localStorage's 5MB quota.
 */
export async function readErpStateFromIndexedDb(candidateKeys: string[]): Promise<CachedErpRecord | null> {
  const uniqueKeys = Array.from(new Set((candidateKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
  if (uniqueKeys.length === 0) return null;

  const db = await openErpCacheDb();
  if (!db) return null;

  try {
    const results = await Promise.all(uniqueKeys.map((k) => readSingleKey(db, k)));
    const valid = results.filter((r): r is CachedErpRecord => Boolean(r && r.state));
    if (valid.length === 0) return null;

    // Pick the freshest snapshot: highest lastClearedAt -> highest revision -> latest savedAt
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
 * Persists a company's ERP state snapshot into IndexedDB (non-blocking, structured-clone storage).
 * Optionally writes alias keys so reloads by either canonical ID or legacy slug resolve instantly.
 */
export async function writeErpStateToIndexedDb(
  state: IndustrialErpState,
  aliasKeys: string[] = []
): Promise<boolean> {
  if (!state || typeof state !== 'object' || !state.companyId) return false;
  const db = await openErpCacheDb();
  if (!db) return false;

  const canonicalId = String(state.companyId).trim();
  const keysToWrite = Array.from(
    new Set([canonicalId, ...(aliasKeys || []).map((k) => String(k || '').trim())].filter(Boolean))
  );
  if (keysToWrite.length === 0) return false;

  const revision = Number(state._revision || 0);
  const lastClearedAt = Number((state as any)?.cutoverConfig?.lastClearedAt || 0);
  const savedAt = Date.now();

  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const key of keysToWrite) {
        const record: CachedErpRecord = {
          companyId: key,
          companyName: state.companyName,
          revision,
          lastClearedAt,
          savedAt,
          state: key === canonicalId ? state : { ...state, companyId: canonicalId },
        };
        store.put(record);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Removes cached snapshots for one or more candidate company keys (used on raw reset / cache wipe).
 */
export async function clearErpStateFromIndexedDb(candidateKeys: string[]): Promise<void> {
  const uniqueKeys = Array.from(new Set((candidateKeys || []).map((k) => String(k || '').trim()).filter(Boolean)));
  if (uniqueKeys.length === 0) return;

  const db = await openErpCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const key of uniqueKeys) {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
