import { initializeApp, getApp, getApps, type FirebaseApp } from 'firebase/app';
import { getFirestore, type Firestore } from 'firebase/firestore';

const env = import.meta.env as Record<string, string | undefined>;

function pickConfig(prefix: 'VITE_FIREBASE_' | 'VITE_TIL_') {
  return {
    apiKey: env[`${prefix}API_KEY`]?.trim() || '',
    authDomain: env[`${prefix}AUTH_DOMAIN`]?.trim() || '',
    projectId: env[`${prefix}PROJECT_ID`]?.trim() || '',
    appId: env[`${prefix}APP_ID`]?.trim() || '',
  };
}

function isValidConfig(cfg: {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}): boolean {
  return Boolean(cfg.apiKey && cfg.projectId && cfg.appId);
}

const primaryConfig = pickConfig('VITE_FIREBASE_');
const tilConfig = pickConfig('VITE_TIL_');

// Fallback ke konfigurasi TIL jika default VITE_FIREBASE_* kosong saat build
const defaultConfig = isValidConfig(primaryConfig) ? primaryConfig : tilConfig;

export const isFirebaseConfigured = isValidConfig(defaultConfig);

let defaultApp: FirebaseApp | null = null;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured) return null;

  if (defaultApp) return defaultApp;

  if (getApps().length > 0) {
    defaultApp = getApp();
    return defaultApp;
  }

  defaultApp = initializeApp(defaultConfig);
  return defaultApp;
}

let defaultDb: Firestore | null = null;

export function getFirestoreDb(): Firestore | null {
  const app = getFirebaseApp();
  if (!app) return null;

  if (!defaultDb) {
    defaultDb = getFirestore(app);
  }
  return defaultDb;
}

// Instance terpisah khusus Take It Lab (jika VITE_TIL_* terisi & berbeda project)
let tilApp: FirebaseApp | null = null;
let tilDb: Firestore | null = null;

export function getTakeItLabFirestoreDb(): Firestore | null {
  if (!isValidConfig(tilConfig)) {
    return getFirestoreDb();
  }

  const mainApp = getFirebaseApp();
  if (mainApp && mainApp.options.projectId === tilConfig.projectId && mainApp.options.appId === tilConfig.appId) {
    return getFirestoreDb();
  }

  if (!tilApp) {
    const existing = getApps().find((a) => a.name === 'take-it-lab');
    tilApp = existing ?? initializeApp(tilConfig, 'take-it-lab');
  }

  if (!tilDb) {
    tilDb = getFirestore(tilApp);
  }
  return tilDb;
}
