import type { AppState, OfflineQueueEntry } from './types';

const DB_NAME = 'TakeItLabPOS';
const DB_VERSION = 1;
const STORE_STATE = 'state';
const STORE_QUEUE = 'offlineQueue';

const LEGACY_STATE_KEY = 'outlet_state_v1';
const LEGACY_FALLBACK_STATE_KEY = 'takeitlab_fallback_state_v1';
const FALLBACK_QUEUE_KEY = 'takeitlab_fallback_queue_v1';
const LAST_TENANT_KEY = 'kasir_in_last_tenant_id_v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function sanitizeTenantId(tenantId?: string): string {
  const cleaned = (tenantId || '').trim().toLowerCase();
  if (!cleaned) return 'default';
  return cleaned.replace(/[^a-z0-9_-]/g, '_');
}

function getStateKey(tenantId?: string): string {
  const key = sanitizeTenantId(tenantId);
  return key === 'default' ? LEGACY_STATE_KEY : `outlet_state_v1:${key}`;
}

function getFallbackStateKey(tenantId?: string): string {
  const key = sanitizeTenantId(tenantId);
  return key === 'default' ? LEGACY_FALLBACK_STATE_KEY : `kasir_in_state_v1:${key}`;
}

function readLastTenantId(): string | undefined {
  try {
    const raw = localStorage.getItem(LAST_TENANT_KEY);
    return raw ? raw : undefined;
  } catch {
    return undefined;
  }
}

function writeLastTenantId(tenantId: string): void {
  try {
    localStorage.setItem(LAST_TENANT_KEY, sanitizeTenantId(tenantId));
  } catch {
    // ignore storage errors
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_STATE)) {
            db.createObjectStore(STORE_STATE);
          }
          if (!db.objectStoreNames.contains(STORE_QUEUE)) {
            const store = db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
            store.createIndex('synced', 'synced', { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function getFromStore<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function putToStore<T>(db: IDBDatabase, storeName: string, value: T, key?: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      if (typeof key === 'string') {
        store.put(value, key);
      } else {
        store.put(value);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function loadAppState(tenantId?: string): Promise<AppState | null> {
  const targetTenant = tenantId || readLastTenantId();
  const stateKey = getStateKey(targetTenant);
  const db = await openDatabase();

  if (db) {
    const tenantState = await getFromStore<AppState>(db, STORE_STATE, stateKey);
    if (tenantState) return tenantState;

    // Fallback migrasi hanya jika meminta tenant spesifik dan belum pernah tersimpan
    if (!targetTenant) {
      const legacyState = await getFromStore<AppState>(db, STORE_STATE, LEGACY_STATE_KEY);
      if (legacyState) return legacyState;
    }
  }

  const fallback = loadFallbackState(targetTenant);
  if (fallback) return fallback;

  if (!targetTenant) {
    return loadFallbackState();
  }
  return null;
}

export async function saveAppState(state: AppState): Promise<void> {
  const tenantId = state.settings?.tenantId;
  const stateKey = getStateKey(tenantId);
  if (tenantId) {
    writeLastTenantId(tenantId);
  }

  const db = await openDatabase();
  if (db) {
    const ok = await putToStore(db, STORE_STATE, state, stateKey);
    if (ok) return;
  }
  saveFallbackState(state, tenantId);
}

export async function clearTenantAppState(tenantId: string): Promise<void> {
  const stateKey = getStateKey(tenantId);
  const db = await openDatabase();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_STATE, 'readwrite');
        tx.objectStore(STORE_STATE).delete(stateKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  try {
    localStorage.removeItem(getFallbackStateKey(tenantId));
  } catch {
    // ignore storage errors
  }
}

export async function enqueueOfflineOp(entry: OfflineQueueEntry): Promise<void> {
  const db = await openDatabase();
  if (db) {
    const ok = await putToStore(db, STORE_QUEUE, entry);
    if (ok) return;
  }
  saveFallbackQueue([...loadFallbackQueue(), entry]);
}

export async function getOfflineQueue(): Promise<OfflineQueueEntry[]> {
  const db = await openDatabase();
  if (db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_QUEUE, 'readonly');
        const req = tx.objectStore(STORE_QUEUE).getAll();
        req.onsuccess = () => {
          const all = (req.result as OfflineQueueEntry[]) ?? [];
          all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          resolve(all);
        };
        req.onerror = () => resolve(loadFallbackQueue());
      } catch {
        resolve(loadFallbackQueue());
      }
    });
  }
  return loadFallbackQueue();
}

export async function markQueueSynced(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  const db = await openDatabase();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        const store = tx.objectStore(STORE_QUEUE);
        ids.forEach((id) => {
          const getReq = store.get(id);
          getReq.onsuccess = () => {
            const record = getReq.result as OfflineQueueEntry | undefined;
            if (record) {
              store.put({ ...record, synced: true });
            }
          };
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  const updated = loadFallbackQueue().map((item) =>
    idSet.has(item.id) ? { ...item, synced: true } : item
  );
  saveFallbackQueue(updated);
}

export const markOfflineQueueSynced = markQueueSynced;

export async function clearSyncedQueue(): Promise<void> {
  const db = await openDatabase();
  if (db) {
    const all = await getOfflineQueue();
    const syncedIds = all.filter((e) => e.synced).map((e) => e.id);
    if (syncedIds.length === 0) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        const store = tx.objectStore(STORE_QUEUE);
        syncedIds.forEach((id) => store.delete(id));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  saveFallbackQueue(loadFallbackQueue().filter((e) => !e.synced));
}

export async function clearOfflineQueue(): Promise<void> {
  const db = await openDatabase();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_QUEUE, 'readwrite');
        tx.objectStore(STORE_QUEUE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  try {
    localStorage.removeItem(FALLBACK_QUEUE_KEY);
  } catch {
    // ignore storage errors
  }
}

function loadFallbackState(tenantId?: string): AppState | null {
  try {
    const raw = localStorage.getItem(getFallbackStateKey(tenantId));
    return raw ? (JSON.parse(raw) as AppState) : null;
  } catch {
    return null;
  }
}

function saveFallbackState(state: AppState, tenantId?: string): void {
  try {
    localStorage.setItem(getFallbackStateKey(tenantId), JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

function loadFallbackQueue(): OfflineQueueEntry[] {
  try {
    const raw = localStorage.getItem(FALLBACK_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineQueueEntry[]) : [];
  } catch {
    return [];
  }
}

function saveFallbackQueue(queue: OfflineQueueEntry[]): void {
  try {
    localStorage.setItem(FALLBACK_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore quota errors
  }
}
