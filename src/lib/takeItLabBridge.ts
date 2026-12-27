import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';

export interface TakeItLabOrderItem {
  menuId: string;
  namaMenu: string;
  hargaSatuan: number;
  jumlah: number;
  catatan?: string;
}

export interface TakeItLabOrder {
  id: string;
  kodePesanan: string;
  namaPelanggan: string;
  nomorHp: string;
  nomorMeja: string;
  tipe: string;
  metodePembayaran: string;
  namaKasir: string;
  totalBayar: number;
  status: string;
  stampDiberikan: boolean;
  catatanUmum: string;
  dibuatPada: string;
  diselesaikanPada: string | null;
  items: TakeItLabOrderItem[];
}

export interface BridgeFirebaseConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  appId?: string;
}

const BRIDGE_APP_NAME = 'take-it-lab-bridge';
let bridgeDb: Firestore | null = null;

export function getTakeItLabDb(config: BridgeFirebaseConfig): Firestore | null {
  if (typeof window === 'undefined' || !config.apiKey || !config.projectId) {
    return null;
  }
  if (!bridgeDb) {
    const existing = getApps().find((a) => a.name === BRIDGE_APP_NAME);
    const app: FirebaseApp = existing
      ? getApp(BRIDGE_APP_NAME)
      : initializeApp(config, BRIDGE_APP_NAME);
    bridgeDb = getFirestore(app);
  }
  return bridgeDb;
}

export function mapTakeItLabOrder(docId: string, raw: Record<string, unknown>): TakeItLabOrder {
  return {
    id: String(raw.id || docId),
    kodePesanan: String(raw.kodePesanan || ''),
    namaPelanggan: String(raw.namaPelanggan || 'Pelanggan'),
    nomorHp: String(raw.nomorHp || ''),
    nomorMeja: String(raw.nomorMeja || ''),
    tipe: String(raw.tipe || 'meja'),
    metodePembayaran: String(raw.metodePembayaran || 'kasir'),
    namaKasir: String(raw.namaKasir || ''),
    totalBayar: Number(raw.totalBayar || 0),
    status: String(raw.status || 'menunggu'),
    stampDiberikan: Boolean(raw.stampDiberikan),
    catatanUmum: String(raw.catatanUmum || ''),
    dibuatPada: String(raw.dibuatPada || ''),
    diselesaikanPada: raw.diselesaikanPada ? String(raw.diselesaikanPada) : null,
    items: Array.isArray(raw.items) ? (raw.items as TakeItLabOrderItem[]) : [],
  };
}

export function subscribeTakeItLabOrders(
  config: BridgeFirebaseConfig,
  onOrders: (orders: TakeItLabOrder[]) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const db = getTakeItLabDb(config);
  if (!db) return () => {};

  const colRef = collection(db, 'orders');
  return onSnapshot(
    colRef,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapTakeItLabOrder(d.id, d.data() as Record<string, unknown>),
      );
      list.sort((a, b) => b.dibuatPada.localeCompare(a.dibuatPada));
      onOrders(list);
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    },
  );
}

export async function confirmTakeItLabOrderAndStamp(
  config: BridgeFirebaseConfig,
  orderId: string,
  cashierName: string,
  stampDelta = 1,
): Promise<{ stampedNow: boolean }> {
  const db = getTakeItLabDb(config);
  if (!db) throw new Error('Koneksi Firestore TAKE IT LAB belum siap.');

  const orderRef = doc(db, 'orders', orderId);
  const stampLogRef = doc(db, 'stamp_logs', orderId);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) {
      throw new Error(`Order ${orderId} tidak ditemukan.`);
    }

    const current = snap.data() as Record<string, unknown>;
    const alreadyStamped = Boolean(current.stampDiberikan);
    const nowIso = new Date().toISOString();

    tx.update(orderRef, {
      status: 'selesai',
      namaKasir: cashierName || String(current.namaKasir || 'Kasir'),
      diselesaikanPada: current.diselesaikanPada || nowIso,
      stampDiberikan: true,
    });

    if (!alreadyStamped) {
      tx.set(
        stampLogRef,
        {
          orderId,
          kodePesanan: String(current.kodePesanan || ''),
          namaPelanggan: String(current.namaPelanggan || ''),
          nomorHp: String(current.nomorHp || ''),
          stampDelta,
          cashierName: cashierName || 'Kasir',
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    return { stampedNow: !alreadyStamped };
  });
}
