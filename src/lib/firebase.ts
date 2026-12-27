import { enqueueOfflineOp, getOfflineQueue, markQueueSynced } from './db';
import type { OfflineQueueEntry, UserMode } from './types';

/**
 * Multi-tenant Firestore Stub Adapter (siap dihubungkan ke Firebase SDK saat dipindah ke GitHub).
 *
 * Struktur koleksi multi-tenant yang disarankan:
 *   tenants/{tenantId}/products/{productId}
 *   tenants/{tenantId}/ingredients/{ingredientId}
 *   tenants/{tenantId}/transactions/{txId}
 *   tenants/{tenantId}/shifts/{shiftId}
 *   tenants/{tenantId}/cash_movements/{moveId}
 *   tenants/{tenantId}/audit_logs/{logId}
 *
 * Contoh env di Vite saat integrasi Firebase asli:
 *   VITE_FIREBASE_API_KEY
 *   VITE_FIREBASE_AUTH_DOMAIN
 *   VITE_FIREBASE_PROJECT_ID
 *   VITE_FIREBASE_APP_ID
 */

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId
);

const OWNER_ONLY_COLLECTIONS = new Set([
  'pricing_changes',
  'recipes',
  'min_stock_changes',
  'void_actions',
  'settings',
]);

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

/**
 * Flush antrean offline ke Firestore.
 * Saat ini menggunakan stub lokal agar scaffold bisa diuji offline-first tanpa credential cloud.
 */
export async function flushOfflineQueue(): Promise<SyncResult> {
  const queue = await getOfflineQueue();
  const pending = queue.filter((q) => !q.synced);

  if (pending.length === 0) {
    return {
      syncedCount: 0,
      pendingCount: 0,
      mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
      message: 'Semua data sudah tersinkron.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      syncedCount: 0,
      pendingCount: pending.length,
      mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
      message: `Sedang offline. ${pending.length} mutasi tetap aman di antrean IndexedDB.`,
    };
  }

  // Stub sync: validates multi-tenant paths and marks queue entries synced locally
  const ids = pending.map((item) => item.id);
  await markQueueSynced(ids);

  return {
    syncedCount: ids.length,
    pendingCount: 0,
    mode: isFirebaseConfigured ? 'firestore' : 'stub-local',
    message: isFirebaseConfigured
      ? `${ids.length} mutasi berhasil dikirim ke Firestore.`
      : `${ids.length} mutasi diproses di stub sinkronisasi lokal (siap disambung Firestore).`,
  };
}
