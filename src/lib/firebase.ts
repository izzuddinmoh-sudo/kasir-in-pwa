import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { enqueueOfflineOp, getOfflineQueue, markQueueSynced } from './db';
import type { OfflineQueueEntry, UserMode } from './types';

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId,
);

const OWNER_ONLY_COLLECTIONS = new Set([
  'pricing_changes',
  'recipes',
  'min_stock_changes',
  'void_actions',
  'settings',
]);

let dbInstance: Firestore | null = null;

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export function getFirestoreDb(): Firestore | null {
  if (!isFirebaseConfigured || typeof window === 'undefined') return null;
  if (!dbInstance) {
    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    dbInstance = getFirestore(app);
  }
  return dbInstance;
}

export function tenantCollectionPath(tenantId: string, collectionName: string): string {
  return `tenants/${tenantId}/${collectionName}`;
}

export function assertRolePermission(role: UserMode, collectionName: string): void {
  if (OWNER_ONLY_COLLECTIONS.has(collectionName) && role !== 'owner') {
    throw new Error(`Akses ditolak: koleksi "${collectionName}" hanya untuk role Owner.`);
  }
}

export interface TenantDocRecord<T = Record<string, unknown>> {
  id: string;
  data: T;
  deleted: boolean;
}

/**
 * Listener real-time satu koleksi tenant di Firestore.
 * Mengembalikan fungsi unsubscribe untuk dibersihkan saat unmount / ganti tenant.
 */
export function subscribeTenantCollection<T = Record<string, unknown>>(
  tenantId: string,
  collectionName: string,
  onData: (records: TenantDocRecord<T>[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const db = getFirestoreDb();
  if (!db || !tenantId) {
    return () => {};
  }

  const colRef = collection(db, tenantCollectionPath(tenantId, collectionName));

  return onSnapshot(
    colRef,
    (snapshot) => {
      const records: TenantDocRecord<T>[] = snapshot.docs.map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          data: raw as T,
          deleted: Boolean(raw._deleted),
        };
      });
      onData(records);
    },
    (err) => {
      if (onError) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    },
  );
}

/**
 * Listener real-time beberapa koleksi sekaligus untuk tenant aktif.
 */
export function subscribeTenantCollections(
  tenantId: string,
  collections: string[],
  onCollectionUpdate: (collectionName: string, records: TenantDocRecord[]) => void,
  onError?: (collectionName: string, error: Error) => void,
): Unsubscribe {
  const unsubs = collections.map((colName) =>
    subscribeTenantCollection(
      tenantId,
      colName,
      (records) => onCollectionUpdate(colName, records),
      (err) => onError?.(colName, err),
    ),
  );

  return () => {
    unsubs.forEach((fn) => fn());
  };
}

export async function queueTenantMutation(params: {
  tenantId: string;
  collection: string;
  operation: 'create' | 'update' | 'delete';
  role: UserMode;
  docId: string;
  payload: unknown;
}): Promise<OfflineQueueEntry> {
  assertRolePermission(params.role, params.collection);

  const entry: OfflineQueueEntry = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    tenantId: params.tenantId,
    collection: params.collection,
    operation: params.operation,
    role: params.role,
    docId: params.docId,
    payload: stripUndefined(params.payload),
    createdAt: new Date().toISOString(),
    synced: false,
    retries: 0,
  };

  await enqueueOfflineOp(entry);
  return entry;
}

export interface SyncResult {
  syncedCount: number;
  pendingCount: number;
  mode: 'stub-local' | 'firestore';
  message: string;
  lastError?: string;
}

export async function flushOfflineQueue(): Promise<SyncResult> {
  const queue = await getOfflineQueue();
  const pending = queue.filter((q) => !q.synced);
  const db = getFirestoreDb();
  const mode: SyncResult['mode'] = db ? 'firestore' : 'stub-local';

  if (pending.length === 0) {
    return {
      syncedCount: 0,
      pendingCount: 0,
      mode,
      message: 'Semua data sudah tersinkron.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      syncedCount: 0,
      pendingCount: pending.length,
      mode,
      message: `Sedang offline. ${pending.length} mutasi tetap aman di antrean IndexedDB.`,
    };
  }

  if (!db) {
    return {
      syncedCount: 0,
      pendingCount: pending.length,
      mode: 'stub-local',
      message: `Firebase belum terkonfigurasi. ${pending.length} mutasi tetap aman di antrean lokal.`,
    };
  }

  const syncedIds: string[] = [];
  let lastError: string | undefined;

  for (const item of pending) {
    try {
      const colPath = tenantCollectionPath(item.tenantId, item.collection);
      const ref = doc(db, colPath, item.docId);

      if (item.operation === 'delete') {
        await deleteDoc(ref);
      } else {
        const rawPayload =
          item.payload && typeof item.payload === 'object'
            ? stripUndefined(item.payload as Record<string, unknown>)
            : { value: stripUndefined(item.payload) };

        await setDoc(
          ref,
          {
            ...rawPayload,
            _tenantId: item.tenantId,
            _role: item.role,
            _updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      }

      syncedIds.push(item.id);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.warn('[firebase-sync] gagal kirim item:', item.id, item.tenantId, item.collection, err);
    }
  }

  if (syncedIds.length > 0) {
    await markQueueSynced(syncedIds);
  }

  const remaining = pending.length - syncedIds.length;
  return {
    syncedCount: syncedIds.length,
    pendingCount: remaining,
    mode: 'firestore',
    lastError,
    message:
      remaining === 0
        ? `${syncedIds.length} mutasi berhasil dikirim ke Firestore.`
        : `${syncedIds.length} mutasi terkirim, ${remaining} masih menunggu di antrean.${lastError ? ` (${lastError})` : ''}`,
  };
}
