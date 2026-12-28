import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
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
  customerId?: string;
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

function normalizePhone(phone: string): string {
  const digits = (phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

function toSortMillis(value: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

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
    customerId: raw.customerId ? String(raw.customerId) : undefined,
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
      list.sort((a, b) => {
        const diff = toSortMillis(b.dibuatPada) - toSortMillis(a.dibuatPada);
        return diff !== 0 ? diff : b.dibuatPada.localeCompare(a.dibuatPada);
      });
      onOrders(list);
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    },
  );
}

async function resolveCustomerDocId(
  db: Firestore,
  customerId: string | undefined,
  nomorHp: string,
): Promise<string | null> {
  if (customerId) return customerId;

  const normalized = normalizePhone(nomorHp);
  const rawTrimmed = (nomorHp || '').trim();
  const candidates = Array.from(
    new Set([normalized, rawTrimmed, normalized.startsWith('62') ? `0${normalized.slice(2)}` : ''].filter(Boolean)),
  );

  for (const field of ['nomorHp', 'phone', 'whatsapp']) {
    for (const val of candidates) {
      const snap = await getDocs(query(collection(db, 'customers'), where(field, '==', val)));
      if (!snap.empty) {
        return snap.docs[0].id;
      }
    }
  }
  return null;
}

export async function confirmTakeItLabOrderAndStamp(
  config: BridgeFirebaseConfig,
  orderId: string,
  cashierName: string,
  stampDelta = 1,
): Promise<{ stampedNow: boolean; customerMatched: boolean }> {
  const db = getTakeItLabDb(config);
  if (!db) throw new Error('Koneksi Firestore TAKE IT LAB belum siap.');

  const orderRef = doc(db, 'orders', orderId);
  const stampLogRef = doc(db, 'stamp_logs', orderId);

  let resolvedCustomerId: string | null = null;
  let shouldLookupCustomer = false;

  const preSnap = await getDocs(query(collection(db, 'orders'), where('__name__', '==', orderId)));
  if (!preSnap.empty) {
    const preData = preSnap.docs[0].data() as Record<string, unknown>;
    if (!preData.stampDiberikan) {
      shouldLookupCustomer = true;
      resolvedCustomerId = await resolveCustomerDocId(
        db,
        preData.customerId ? String(preData.customerId) : undefined,
        String(preData.nomorHp || ''),
      );
    }
  }

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) {
      throw new Error(`Order ${orderId} tidak ditemukan.`);
    }

    const current = snap.data() as Record<string, unknown>;
    const alreadyStamped = Boolean(current.stampDiberikan);
    const nowIso = new Date().toISOString();
    const safeDelta = Math.max(0, Math.round(stampDelta));
    let customerMatched = false;

    let customerSnap = null;
    if (!alreadyStamped && shouldLookupCustomer && resolvedCustomerId) {
      customerSnap = await tx.get(doc(db, 'customers', resolvedCustomerId));
    }

    tx.update(orderRef, {
      status: 'selesai',
      namaKasir: cashierName || String(current.namaKasir || 'Kasir'),
      diselesaikanPada: current.diselesaikanPada || nowIso,
      stampDiberikan: true,
    });

    if (!alreadyStamped && safeDelta > 0) {
      if (customerSnap && customerSnap.exists()) {
        customerMatched = true;
        const cData = customerSnap.data() as Record<string, unknown>;
        const currentStamps = Number(cData.stampCount ?? cData.stamps ?? 0);
        tx.update(customerSnap.ref, {
          stampCount: currentStamps + safeDelta,
          stamps: currentStamps + safeDelta,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        stampLogRef,
        {
          orderId,
          customerId: customerMatched ? resolvedCustomerId : null,
          needsCustomerMatch: !customerMatched,
          kodePesanan: String(current.kodePesanan || ''),
          namaPelanggan: String(current.namaPelanggan || ''),
          nomorHp: String(current.nomorHp || ''),
          stampDelta: safeDelta,
          cashierName: cashierName || 'Kasir',
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    return { stampedNow: !alreadyStamped, customerMatched };
  });
}
