import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  doc,
  getFirestore,
  onSnapshot,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';

export type SyncCollectionName =
  | 'transactions'
  | 'ingredients'
  | 'items'
  | 'bundles';

export interface SyncableRecord {
  id: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface OfflineQueueEntry {
  id: string;
  collectionName: SyncCollectionName;
  payload: SyncableRecord;
  createdAt: string;
  synced: boolean;
}

export interface FlushQueueResult {
  syncedIds: string[];
  failedIds: string[];
  remainingCount: number;
}

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID ?? '',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID ?? '',
};

const QUEUE_STORAGE_KEY = 'kasirin_offline_queue_v1';

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (appInstance) return appInstance;
  appInstance = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  return appInstance;
}

export function getDb(): Firestore {
  if (dbInstance) return dbInstance;
  dbInstance = getFirestore(getFirebaseApp());
  return dbInstance;
}

export function readOfflineQueue(): OfflineQueueEntry[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineQueueEntry[]) : [];
  } catch {
    return [];
  }
}

export function writeOfflineQueue(entries: OfflineQueueEntry[]): void {
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Abaikan jika storage penuh / diblokir
  }
}

export function enqueueOfflineDoc(
  collectionName: SyncCollectionName,
  payload: SyncableRecord
): OfflineQueueEntry[] {
  const nowIso = new Date().toISOString();
  const current = readOfflineQueue();
  const entryId = `${collectionName}:${payload.id}`;
  const filtered = current.filter((item) => item.id !== entryId);
  const next: OfflineQueueEntry[] = [
    ...filtered,
    {
      id: entryId,
      collectionName,
      payload: { ...payload, updatedAt: payload.updatedAt ?? nowIso },
      createdAt: nowIso,
      synced: false,
    },
  ];
  writeOfflineQueue(next);
  return next;
}

export function markQueueSynced(syncedIds: string[]): OfflineQueueEntry[] {
  const syncedSet = new Set(syncedIds);
  const current = readOfflineQueue();
  const remaining = current.filter((item) => !syncedSet.has(item.id));
  writeOfflineQueue(remaining);
  return remaining;
}

export async function syncDocWithStatus(
  collectionName: SyncCollectionName,
  payload: SyncableRecord,
  tenantId = 'default'
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const record: SyncableRecord = { ...payload, updatedAt: payload.updatedAt ?? nowIso };
  const entryId = `${collectionName}:${record.id}`;

  try {
    const db = getDb();
    const ref = doc(db, 'tenants', tenantId, collectionName, record.id);
    await setDoc(ref, record, { merge: true });
    markQueueSynced([entryId]);
    return true;
  } catch {
    enqueueOfflineDoc(collectionName, record);
    return false;
  }
}

export async function flushOfflineQueue(tenantId = 'default'): Promise<FlushQueueResult> {
  const queue = readOfflineQueue().filter((item) => !item.synced);
  if (queue.length === 0) {
    return { syncedIds: [], failedIds: [], remainingCount: 0 };
  }

  const db = getDb();
  const syncedIds: string[] = [];
  const failedIds: string[] = [];

  for (const entry of queue) {
    try {
      const ref = doc(
        db,
        'tenants',
        tenantId,
        entry.collectionName,
        entry.payload.id
      );
      await setDoc(ref, entry.payload, { merge: true });
      syncedIds.push(entry.id);
    } catch {
      failedIds.push(entry.id);
    }
  }

  const remaining = markQueueSynced(syncedIds);
  return {
    syncedIds,
    failedIds,
    remainingCount: remaining.length,
  };
}

export function subscribeTenantCollection<T extends SyncableRecord>(
  collectionName: SyncCollectionName,
  tenantId: string,
  onData: (rows: T[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const db = getDb();
  const colRef = collection(db, 'tenants', tenantId, collectionName);
  return onSnapshot(
    colRef,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
      onData(rows);
    },
    (err) => {
      onError?.(err);
    }
  );
}
