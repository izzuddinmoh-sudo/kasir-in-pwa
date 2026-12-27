import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  setDoc,
  deleteDoc,
  serverTimestamp,
  type Firestore,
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

export function getFirestoreDb(): Firestore | null {
  if (!isFirebaseConfigured || typeof window === 'undefined') return null;
  if (!dbInstance) {
    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    dbInstance = getFirestore(app);
  }
  return dbInstance;
}

export function tenantCollectionPath(tenantId: string, collection: string): string {
  return `tenants/${tenantId}/${collection}`;
}

export function assertRolePermission(role: UserMode, collection: string): void {
  if (OWNER_ONLY_COLLECTIONS.has(collection) && role !== 'owner') {
    throw new Error(`Akses ditolak: koleksi "${collection}" hanya untuk role Owner.`);
  }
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
    payload: params.payload,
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

  for (const item of pending) {
    try {
      const colPath = tenantCollectionPath(item.tenantId, item.collection);
      const ref = doc(db, colPath, item.docId);

      if (item.operation === 'delete') {
        await deleteDoc(ref);
      } else {
        const rawPayload =
          item.payload && typeof item.payload === 'object'
            ? (item.payload as Record<string, unknown>)
            : { value: item.payload };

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
    } catch {
      // Biarkan item gagal tetap pending untuk dicoba lagi pada flush berikutnya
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
    message:
      remaining === 0
        ? `${syncedIds.length} mutasi berhasil dikirim ke Firestore.`
        : `${syncedIds.length} mutasi terkirim, ${remaining} masih menunggu di antrean.`,
  };
}
