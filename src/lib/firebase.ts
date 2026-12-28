import { initializeApp, getApp, getApps, type FirebaseApp } from 'firebase/app';
import { getFirestore, doc, setDoc, type Firestore } from 'firebase/firestore';

const env = import.meta.env as Record<string, string | undefined>;

export interface FirebaseConfigInput {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  appId: string;
}

function pickConfig(prefix: 'VITE_FIREBASE_' | 'VITE_TIL_'): FirebaseConfigInput {
  return {
    apiKey: env[`${prefix}API_KEY`]?.trim() || '',
    authDomain: env[`${prefix}AUTH_DOMAIN`]?.trim() || '',
    projectId: env[`${prefix}PROJECT_ID`]?.trim() || '',
    appId: env[`${prefix}APP_ID`]?.trim() || '',
  };
}

function isValidConfig(cfg?: Partial<FirebaseConfigInput> | null): cfg is FirebaseConfigInput {
  return Boolean(cfg?.apiKey && cfg?.projectId && cfg?.appId);
}

const primaryConfig = pickConfig('VITE_FIREBASE_');
const tilConfig = pickConfig('VITE_TIL_');

const defaultConfig = isValidConfig(primaryConfig) ? primaryConfig : tilConfig;

export const isFirebaseConfigured = isValidConfig(defaultConfig);

export function getFirebaseInitDiagnostics() {
  return {
    hasPrimaryEnv: isValidConfig(primaryConfig),
    primaryProjectId: primaryConfig.projectId || '(empty)',
    hasTilEnv: isValidConfig(tilConfig),
    tilProjectId: tilConfig.projectId || '(empty)',
    appNames: getApps().map((a) => a.name),
  };
}

let defaultApp: FirebaseApp | null = null;
let defaultDb: Firestore | null = null;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isValidConfig(defaultConfig)) return null;

  if (defaultApp) return defaultApp;

  try {
    defaultApp = getApp();
    return defaultApp;
  } catch {
    // Belum ada [DEFAULT] app
  }

  defaultApp = initializeApp(defaultConfig);
  return defaultApp;
}

export function getFirestoreDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;

  if (!defaultDb) {
    defaultDb = getFirestore(app);
  }
  return defaultDb;
}

let tilApp: FirebaseApp | null = null;
let tilDb: Firestore | null = null;

export function getTakeItLabFirestoreDb(
  overrideConfig?: Partial<FirebaseConfigInput>
): Firestore | null {
  const cfg = isValidConfig(overrideConfig) ? overrideConfig : tilConfig;

  if (!isValidConfig(cfg)) {
    return getFirestoreDb();
  }

  const mainApp = getFirebaseApp();
  if (
    mainApp &&
    mainApp.options.projectId === cfg.projectId &&
    mainApp.options.appId === cfg.appId
  ) {
    return getFirestoreDb();
  }

  if (!tilApp) {
    const existing = getApps().find((a) => a.name === 'take-it-lab');
    tilApp =
      existing ??
      initializeApp(
        {
          apiKey: cfg.apiKey,
          authDomain: cfg.authDomain || `${cfg.projectId}.firebaseapp.com`,
          projectId: cfg.projectId,
          appId: cfg.appId,
        },
        'take-it-lab'
      );
  }

  if (!tilDb) {
    tilDb = getFirestore(tilApp);
  }
  return tilDb;
}

export interface OfflineMutationItem {
  id: string;
  tenantId: string;
  collectionName: string;
  docId: string;
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface FlushOfflineQueueResult {
  syncedCount: number;
  remainingCount: number;
  lastError?: string;
  message?: string;
}

const QUEUE_STORAGE_KEY = 'kasir_in_offline_mutation_queue_v1';

function readQueue(): OfflineMutationItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: OfflineMutationItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Abaikan error storage penuh
  }
}

export function getOfflineQueueCount(tenantId?: string): number {
  const queue = readQueue();
  if (!tenantId) return queue.length;
  return queue.filter((item) => item.tenantId === tenantId).length;
}

export async function queueTenantMutation(input: {
  tenantId: string;
  collectionName: string;
  docId: string;
  payload: Record<string, unknown>;
}): Promise<OfflineMutationItem> {
  const item: OfflineMutationItem = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    tenantId: input.tenantId,
    collectionName: input.collectionName,
    docId: input.docId,
    payload: input.payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };

  const queue = readQueue();
  queue.push(item);
  writeQueue(queue);
  return item;
}

function resolveDbForTenant(tenantId: string): Firestore | null {
  if (tenantId.includes('take-it-lab')) {
    return getTakeItLabFirestoreDb();
  }
  return getFirestoreDb();
}

export async function flushOfflineQueue(
  tenantId?: string
): Promise<FlushOfflineQueueResult> {
  const queue = readQueue();
  if (queue.length === 0) {
    return {
      syncedCount: 0,
      remainingCount: 0,
      message: 'Tidak ada antrean offline.',
    };
  }

  let syncedCount = 0;
  let lastError: string | undefined;
  const remaining: OfflineMutationItem[] = [];

  for (const item of queue) {
    if (tenantId && item.tenantId !== tenantId) {
      remaining.push(item);
      continue;
    }

    const db = resolveDbForTenant(item.tenantId);
    if (!db) {
      const diag = getFirebaseInitDiagnostics();
      lastError = `Firebase belum terkonfigurasi untuk tenant ${item.tenantId} (primary=${diag.primaryProjectId}, til=${diag.tilProjectId}).`;
      remaining.push({
        ...item,
        attempts: item.attempts + 1,
        lastError,
      });
      continue;
    }

    try {
      const ref = doc(db, 'tenants', item.tenantId, item.collectionName, item.docId);
      await setDoc(ref, item.payload, { merge: true });
      syncedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Gagal sync');
      lastError = msg;
      remaining.push({
        ...item,
        attempts: item.attempts + 1,
        lastError: msg,
      });
    }
  }

  writeQueue(remaining);

  const remainingCount = tenantId
    ? remaining.filter((i) => i.tenantId === tenantId).length
    : remaining.length;

  return {
    syncedCount,
    remainingCount,
    lastError,
    message:
      lastError && syncedCount === 0
        ? `Sinkronisasi gagal: ${lastError}`
        : `Tersinkron ${syncedCount} data, sisa ${remainingCount} antrean.`,
  };
}
