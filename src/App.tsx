import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Menu, Lock, LockOpen, RefreshCw, ShieldCheck } from 'lucide-react';
import type {
  AppState,
  AuditLog,
  BundleDeductionSnapshot,
  CartItem,
  ChannelPricingMap,
  HeldBill,
  ItemModifiers,
  MenuItem,
  OutletSettings,
  PrintStation,
  SalesChannel,
  ShiftReimbursement,
  SidebarRoute,
  StaffMember,
  StockLogEntry,
  TaxMode,
  Transaction,
  TransactionItem,
  UserMode,
} from './lib/types';
import { createInitialState, normalizeLoadedState } from './lib/seed';
import {
  clearOfflineQueue,
  getOfflineQueue,
  loadAppState,
  markQueueSynced,
  saveAppState,
} from './lib/db';
import {
  deleteTenantDocument,
  flushOfflineQueue,
  pullTenantCollection,
  queueTenantMutation,
  subscribeTenantCollection,
  type TenantCollectionName,
} from './lib/firebase';
import {
  subscribeTakeItLabOrders,
  confirmTakeItLabOrderAndStamp,
  type TakeItLabOrder,
} from './lib/takeItLabBridge';
import {
  applyImportedFileToState,
  downloadMenuTemplateCsv,
  exportMenuCsv,
  exportMenuJson,
  type ImportSummary,
  type PortMenuKey,
} from './lib/menuPortHandlers';
import { updateOwnerPin } from './lib/security';
import {
  buildOrderNumber,
  calculateCartTax,
  calculateItemHpp,
  classifyStock,
  formatRupiah,
  resolveEffectivePrice,
} from './lib/format';
import { applyStockPurchase } from './lib/stock';
import { SidebarNav } from './components/SidebarNav';
import { StaffLoginGate } from './components/StaffLoginGate';
import { RoleSwitchModal } from './components/RoleSwitchModal';
import { CashierView, type CashierTab } from './components/CashierView';
import { ManagementViews, type IngredientUpdatePatch } from './components/ManagementViews';
import { OperationsViews } from './components/OperationsViews';
import { ReportsView } from './components/ReportsView';
import { ConsignmentView } from './components/ConsignmentView';
import { StaffManagementView } from './components/StaffManagementView';
import { PriceEditorModal } from './components/PriceEditorModal';
import { PinModal } from './components/PinModal';
import { ThermalPrintModal } from './components/ThermalPrintModal';

const OWNER_ROUTES = new Set<SidebarRoute>([
  'purchases',
  'mgmt_items',
  'mgmt_categories',
  'mgmt_stock',
  'mgmt_opname',
  'mgmt_recipes',
  'mgmt_bundles',
  'mgmt_promos',
  'mgmt_staff',
  'reports',
  'settings',
]);

const ROUTE_TITLES: Record<SidebarRoute, string> = {
  pos: 'Beranda · Kasir',
  purchases: 'Pembelian Supplier',
  consignment: 'Titip Barang (Konsinyasi)',
  mgmt_items: 'Barang / Jasa',
  mgmt_categories: 'Kategori Menu',
  mgmt_stock: 'Stok Bahan Baku',
  mgmt_opname: 'Stok Opname',
  mgmt_recipes: 'Resep',
  mgmt_bundles: 'Bundling Menu',
  mgmt_promos: 'Promo Persentase',
  mgmt_staff: 'Staf & Hak Akses',
  finance: 'Cash Drawer & Mutasi',
  shift: 'Shift & Rekonsiliasi',
  reports: 'Laporan Lengkap',
  settings: 'Outlet, Printer & Sync',
};

type BrandOverride = 'kasir-in' | 'takeitlab' | 'irama-kopi' | null;

const BRAND_TENANTS = {
  'kasir-in': {
    tenantId: 'kasir-in-main',
    outletName: 'Kasir-In',
    receiptFooter: 'Terima kasih telah berkunjung.',
  },
  takeitlab: {
    tenantId: 'take-it-lab-main',
    outletName: 'Take It Lab',
    receiptFooter: 'Terima kasih telah berkunjung ke Take It Lab.',
  },
  'irama-kopi': {
    tenantId: 'irama-kopi-7f9a2c',
    outletName: 'Irama Kopi',
    receiptFooter: 'Terima kasih telah berkunjung ke Irama Kopi.',
  },
} as const;

function getUrlBrandOverride(): BrandOverride {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const raw =
      url.searchParams.get('brand') ||
      (import.meta.env.VITE_DEFAULT_BRAND as string | undefined) ||
      '';
    const brand = raw.trim().toLowerCase();
    if (brand === 'kasir-in') return 'kasir-in';
    if (brand === 'takeitlab' || brand === 'take-it-lab' || brand === 'til') return 'takeitlab';
    if (brand === 'irama-kopi' || brand === 'irama' || brand === 'iramakopi') return 'irama-kopi';
    return null;
  } catch {
    return null;
  }
}

function applyBrandToState(base: AppState, urlBrand: BrandOverride): AppState {
  if (!urlBrand) return base;
  const spec = BRAND_TENANTS[urlBrand];
  return {
    ...base,
    settings: {
      ...base.settings,
      tenantId: spec.tenantId,
      outletName: spec.outletName,
      receiptFooter:
        urlBrand === 'irama-kopi' ||
        base.settings.receiptFooter === BRAND_TENANTS.takeitlab.receiptFooter ||
        !base.settings.receiptFooter
          ? spec.receiptFooter
          : base.settings.receiptFooter,
    },
  };
}

function makeCartKey(itemId: string, modifiers: ItemModifiers): string {
  return [
    itemId,
    modifiers.size || '',
    modifiers.ice || '',
    modifiers.sugar || '',
    (modifiers.note || '').trim().toLowerCase(),
  ].join('|');
}

function mergeByUpdatedAt<T extends { id: string; updatedAt?: string }>(
  localRows: T[],
  remoteRows: T[]
): T[] {
  const map = new Map<string, T>();
  for (const row of localRows) map.set(row.id, row);
  for (const remote of remoteRows) {
    const local = map.get(remote.id);
    if (!local) {
      map.set(remote.id, remote);
      continue;
    }
    const localTs = Date.parse(local.updatedAt || '0') || 0;
    const remoteTs = Date.parse(remote.updatedAt || '0') || 0;
    if (remoteTs >= localTs) {
      map.set(remote.id, { ...local, ...remote });
    }
  }
  return Array.from(map.values());
}

function isPendingDeleteQueueEntry(
  entry: { synced?: boolean; collection?: string; payload?: Record<string, unknown> },
  collectionName: 'items' | 'ingredients'
): boolean {
  if (entry.synced || entry.collection !== collectionName) return false;
  const p = entry.payload;
  if (!p) return false;
  return p.__op === 'delete' || p.deleted === true;
}

function appendAudit(
  state: AppState,
  action: AuditLog['action'],
  actor: string,
  detail: string
): AuditLog[] {
  const entry: AuditLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    action,
    actor,
    detail,
    createdAt: new Date().toISOString(),
  };
  return [entry, ...state.auditLogs].slice(0, 300);
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const urlBrand = useMemo(() => getUrlBrandOverride(), []);

  const [state, setState] = useState<AppState>(() =>
    applyBrandToState(createInitialState(), urlBrand)
  );
  const [hydrated, setHydrated] = useState(false);

  const [mode, setMode] = useState<UserMode>('cashier');
  const [sessionStaffId, setSessionStaffId] = useState<string | null>(null);
  const [activeStaffId, setActiveStaffId] = useState<string>('');
  const [activeRoute, setActiveRoute] = useState<SidebarRoute>('pos');
  const [cashierTab, setCashierTab] = useState<CashierTab>('pos');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const [tilOrders, setTilOrders] = useState<TakeItLabOrder[]>([]);
  const [tilSyncStatus, setTilSyncStatus] = useState<'idle' | 'listening' | 'error'>('idle');
  const [tilError, setTilError] = useState<string | null>(null);
  const [tilConfirmingId, setTilConfirmingId] = useState<string | null>(null);

  const [channel, setChannel] = useState<SalesChannel>('offline');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [tableLabel, setTableLabel] = useState('');
  const [discount, setDiscount] = useState(0);

  const [priceEditorItemId, setPriceEditorItemId] = useState<string | null>(null);
  const [printTx, setPrintTx] = useState<Transaction | null>(null);
  const [printStation, setPrintStation] = useState<PrintStation>('customer');
  const [pinRequest, setPinRequest] = useState<{
    title: string;
    description: string;
    onAuthorized: () => void;
  } | null>(null);
  const [switchTargetStaffId, setSwitchTargetStaffId] = useState<string | null>(null);

  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [autoLockSecondsLeft, setAutoLockSecondsLeft] = useState<number | null>(null);

  const lastActivityRef = useRef<number>(Date.now());
  const toastTimerRef = useRef<number | null>(null);
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  const effectiveTenantId = useMemo(() => {
    if (urlBrand) return BRAND_TENANTS[urlBrand].tenantId;
    return state.settings.tenantId || BRAND_TENANTS['kasir-in'].tenantId;
  }, [urlBrand, state.settings.tenantId]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg('');
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const refreshQueueCount = useCallback(async () => {
    const q = await getOfflineQueue();
    setPendingSyncCount(q.filter((e) => !e.synced).length);
  }, []);

  const syncDoc = useCallback(
    (collectionName: TenantCollectionName, docId: string, payload: unknown) => {
      const base =
        payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
      const nowIso = new Date().toISOString();
      void queueTenantMutation({
        tenantId: effectiveTenantId,
        collectionName,
        docId,
        payload: {
          ...base,
          tenantId: effectiveTenantId,
          updatedAt: typeof base.updatedAt === 'string' ? base.updatedAt : nowIso,
        },
      }).then(() => refreshQueueCount());
    },
    [effectiveTenantId, refreshQueueCount]
  );

  const syncDocWithStatus = useCallback(
    async (
      collectionName: TenantCollectionName,
      docId: string,
      payload: unknown,
      label: string
    ) => {
      const base =
        payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
      const nowIso = new Date().toISOString();
      const status = await queueTenantMutation({
        tenantId: effectiveTenantId,
        collectionName,
        docId,
        payload: {
          ...base,
          tenantId: effectiveTenantId,
          updatedAt: typeof base.updatedAt === 'string' ? base.updatedAt : nowIso,
        },
      });
      await refreshQueueCount();
      if (status === 'synced') {
        toast(`${label} terkirim ke Firestore (${effectiveTenantId}).`);
      } else {
        toast(`${label} tersimpan lokal (antrean offline). Cek log Firestore.`);
      }
    },
    [effectiveTenantId, refreshQueueCount, toast]
  );

  const handleExportMenuCsv = useCallback(
    (menu: PortMenuKey) => {
      exportMenuCsv(menu, stateRef.current, effectiveTenantId);
      toast(`Ekspor CSV ${menu} diunduh.`);
    },
    [effectiveTenantId, toast]
  );

  const handleExportMenuJson = useCallback(
    (menu: PortMenuKey) => {
      exportMenuJson(menu, stateRef.current, effectiveTenantId);
      toast(`Backup JSON ${menu} diunduh.`);
    },
    [effectiveTenantId, toast]
  );

  const handleDownloadMenuTemplate = useCallback(
    (menu: PortMenuKey) => {
      downloadMenuTemplateCsv(menu);
      toast(`Template CSV ${menu} diunduh.`);
    },
    [toast]
  );

  const handleImportMenuFile = useCallback(
    async (menu: PortMenuKey, file: File) => {
      try {
        const rawText = await file.text();
        let syncedList: ImportSummary['syncedDocs'] = [];
        let summaryMsg = '';

        setState((prev) => {
          const res = applyImportedFileToState(
            prev,
            menu,
            file.name,
            rawText,
            effectiveTenantId
          );
          syncedList = res.summary.syncedDocs;
          summaryMsg = `Impor ${menu}: +${res.summary.added} baru, ~${res.summary.updated} update, ${res.summary.skipped} dilewati.`;
          return res.nextState;
        });

        if (syncedList.length > 0) {
          await Promise.all(
            syncedList.map((d) =>
              syncDocWithStatus(d.collectionName, d.docId, d.payload, d.label)
            )
          );
        }
        toast(summaryMsg || 'Impor selesai.');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Gagal mengimpor file.');
      }
    },
    [effectiveTenantId, syncDocWithStatus, toast]
  );

  const menuPortProps = useMemo(
    () => ({
      onExportCsv: handleExportMenuCsv,
      onExportJson: handleExportMenuJson,
      onDownloadTemplate: handleDownloadMenuTemplate,
      onImportFile: handleImportMenuFile,
    }),
    [
      handleExportMenuCsv,
      handleExportMenuJson,
      handleDownloadMenuTemplate,
      handleImportMenuFile,
    ]
  );

  // Sinkronisasi 2 arah master barang, bahan baku, pembelian supplier & keuangan
  useEffect(() => {
    if (!hydrated || !effectiveTenantId) return;

    let active = true;

    const applyRemoteItems = async (remoteItems: MenuItem[]) => {
      if (!active) return;
      const queue = await getOfflineQueue();
      const pendingDeleteIds = new Set(
        queue
          .filter((q) => isPendingDeleteQueueEntry(q, 'items'))
          .map((q) => q.docId)
      );
      const filteredRemote = remoteItems.filter((r) => !pendingDeleteIds.has(r.id));
      setState((prev) => ({
        ...prev,
        items: mergeByUpdatedAt(prev.items, filteredRemote),
      }));
    };

    const applyRemoteIngredients = async (
      remoteIngredients: AppState['ingredients'][number][]
    ) => {
      if (!active) return;
      const queue = await getOfflineQueue();
      const pendingDeleteIds = new Set(
        queue
          .filter((q) => isPendingDeleteQueueEntry(q, 'ingredients'))
          .map((q) => q.docId)
      );
      const filteredRemote = remoteIngredients.filter((r) => !pendingDeleteIds.has(r.id));
      setState((prev) => ({
        ...prev,
        ingredients: mergeByUpdatedAt(prev.ingredients, filteredRemote),
      }));
    };

    const applyRemotePurchases = async (
      remoteRows: AppState['supplierPurchases'][number][]
    ) => {
      if (!active) return;
      setState((prev) => ({
        ...prev,
        supplierPurchases: mergeByUpdatedAt(prev.supplierPurchases, remoteRows),
      }));
    };

    const applyRemoteFinance = async (
      remoteRows: AppState['financeEntries'][number][]
    ) => {
      if (!active) return;
      setState((prev) => ({
        ...prev,
        financeEntries: mergeByUpdatedAt(prev.financeEntries, remoteRows),
      }));
    };

    void (async () => {
      try {
        const [
          itemsFromServer,
          ingredientsFromServer,
          purchasesFromServer,
          financeFromServer,
        ] = await Promise.all([
          pullTenantCollection<MenuItem>(effectiveTenantId, 'items'),
          pullTenantCollection<AppState['ingredients'][number]>(effectiveTenantId, 'ingredients'),
          pullTenantCollection<AppState['supplierPurchases'][number]>(
            effectiveTenantId,
            'supplier_purchases'
          ),
          pullTenantCollection<AppState['financeEntries'][number]>(
            effectiveTenantId,
            'finance_entries'
          ),
        ]);
        if (!active) return;
        if (itemsFromServer.length > 0) await applyRemoteItems(itemsFromServer);
        if (ingredientsFromServer.length > 0) await applyRemoteIngredients(ingredientsFromServer);
        if (purchasesFromServer.length > 0) await applyRemotePurchases(purchasesFromServer);
        if (financeFromServer.length > 0) await applyRemoteFinance(financeFromServer);
      } catch {
        // Fallback ke listener onSnapshot
      }
    })();

    const unsubItems = subscribeTenantCollection<MenuItem>(
      effectiveTenantId,
      'items',
      (remoteItems) => {
        void applyRemoteItems(remoteItems);
      },
      (msg) => toast(`Sync barang gagal: ${msg}`)
    );

    const unsubIngredients = subscribeTenantCollection<AppState['ingredients'][number]>(
      effectiveTenantId,
      'ingredients',
      (remoteIngredients) => {
        void applyRemoteIngredients(remoteIngredients);
      },
      (msg) => toast(`Sync bahan gagal: ${msg}`)
    );

    const unsubPurchases = subscribeTenantCollection<AppState['supplierPurchases'][number]>(
      effectiveTenantId,
      'supplier_purchases',
      (rows) => {
        void applyRemotePurchases(rows);
      },
      (msg) => toast(`Sync pembelian gagal: ${msg}`)
    );

    const unsubFinance = subscribeTenantCollection<AppState['financeEntries'][number]>(
      effectiveTenantId,
      'finance_entries',
      (rows) => {
        void applyRemoteFinance(rows);
      },
      (msg) => toast(`Sync keuangan gagal: ${msg}`)
    );

    return () => {
      active = false;
      unsubItems();
      unsubIngredients();
      unsubPurchases();
      unsubFinance();
    };
  }, [hydrated, effectiveTenantId, toast]);

  const tilConfig = useMemo(
    () => ({
      apiKey: import.meta.env.VITE_TIL_API_KEY || '',
      authDomain: import.meta.env.VITE_TIL_AUTH_DOMAIN || '',
      projectId: import.meta.env.VITE_TIL_PROJECT_ID || '',
      appId: import.meta.env.VITE_TIL_APP_ID || '',
    }),
    []
  );

  const isTakeItLabBridgeActive = useMemo(() => {
    if (urlBrand === 'irama-kopi' || urlBrand === 'kasir-in') return false;
    const tid = effectiveTenantId.toLowerCase();
    const outlet = (state.settings.outletName || '').toLowerCase();
    if (
      tid === BRAND_TENANTS['irama-kopi'].tenantId ||
      tid === BRAND_TENANTS['kasir-in'].tenantId
    ) {
      return false;
    }
    if (outlet === 'irama kopi' || outlet === 'kasir-in') return false;
    return (
      urlBrand === 'takeitlab' ||
      tid === 'take-it-lab' ||
      tid === BRAND_TENANTS.takeitlab.tenantId ||
      outlet.includes('take it lab')
    );
  }, [urlBrand, effectiveTenantId, state.settings.outletName]);

  useEffect(() => {
    if (!isTakeItLabBridgeActive) {
      setTilOrders([]);
      setTilSyncStatus('idle');
      setTilError(null);
      return;
    }

    if (!tilConfig.apiKey || !tilConfig.projectId) {
      setTilSyncStatus('error');
      setTilError('Config Firebase TAKE IT LAB belum lengkap.');
      return;
    }

    setTilSyncStatus('listening');
    setTilError(null);

    const unsubscribe = subscribeTakeItLabOrders(
      tilConfig,
      (incomingOrders) => {
        setTilOrders(incomingOrders);
        setTilSyncStatus('listening');
      },
      (err) => {
        setTilSyncStatus('error');
        setTilError(err.message);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [isTakeItLabBridgeActive, tilConfig]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const initialTenantId = urlBrand ? BRAND_TENANTS[urlBrand].tenantId : undefined;
      const saved = await loadAppState(initialTenantId);
      if (mounted && saved) {
        const normalized = normalizeLoadedState(saved);
        setState(applyBrandToState(normalized, urlBrand));
      }
      const q = await getOfflineQueue();
      if (mounted) {
        setPendingSyncCount(q.filter((e) => !e.synced).length);
        setHydrated(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [urlBrand]);

  useEffect(() => {
    if (!hydrated) return;
    void saveAppState(applyBrandToState(state, urlBrand));
  }, [state, hydrated, urlBrand]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--app-accent', state.settings.themeAccent || '#1b4332');
    root.setProperty('--app-bg', state.settings.themeBg || '#f6f7f5');
  }, [state.settings.themeAccent, state.settings.themeBg]);

  const sessionStaff = useMemo(() => {
    if (!sessionStaffId) return null;
    return state.staff.find((s) => s.id === sessionStaffId && s.active) || null;
  }, [state.staff, sessionStaffId]);

  const isAuthGateVisible = !sessionStaff && mode !== 'owner';
  const switchTargetStaff = useMemo(
    () =>
      switchTargetStaffId
        ? state.staff.find((s) => s.id === switchTargetStaffId && s.active) || null
        : null,
    [state.staff, switchTargetStaffId]
  );

  const activeStaff = useMemo(() => {
    if (sessionStaff) return sessionStaff;
    const activeList = state.staff.filter((s) => s.active);
    if (activeStaffId) {
      const found = activeList.find((s) => s.id === activeStaffId);
      if (found) return found;
    }
    return (
      activeList.find((s) => s.name === state.settings.cashierName) ||
      activeList[0] ||
      null
    );
  }, [sessionStaff, state.staff, activeStaffId, state.settings.cashierName]);

  const incomingTilOrders = useMemo(
    () => tilOrders.filter((o) => o.status !== 'selesai'),
    [tilOrders]
  );

  const handleConfirmTilOrder = useCallback(
    async (order: TakeItLabOrder) => {
      if (tilConfirmingId) return;
      setTilConfirmingId(order.id);
      try {
        const cashierName =
          sessionStaff?.name || activeStaff?.name || state.settings.cashierName || 'Kasir';
        const res = await confirmTakeItLabOrderAndStamp(tilConfig, order.id, cashierName, 1);

        const orderNo = order.kodePesanan || order.id;
        const createdAt = order.dibuatPada || new Date().toISOString();
        const mappedItems: TransactionItem[] = (order.items || []).map((it, idx) => ({
          itemId: it.menuId || `til_${idx}`,
          name: it.namaMenu || 'Item Take It Lab',
          category: 'Take It Lab',
          station: 'bar',
          stock_type: 'finished',
          qty: Math.max(1, Number(it.jumlah || 1)),
          original_price_snapshot: Number(it.hargaSatuan || 0),
          sell_price_snapshot: Number(it.hargaSatuan || 0),
          hpp_snapshot: 0,
          modifiers: it.catatan ? { note: it.catatan } : undefined,
        }));

        const subtotal = mappedItems.reduce(
          (sum, it) => sum + it.sell_price_snapshot * it.qty,
          0
        );
        const total = Number(order.totalBayar || subtotal || 0);
        const txId = `til_tx_${order.id}`;

        setState((prev) => {
          const alreadyExists = prev.transactions.some(
            (t) =>
              t.id === txId ||
              t.orderNo === orderNo ||
              (order.kodePesanan && t.orderNo === order.kodePesanan)
          );
          if (alreadyExists) return prev;

          const bridgeTx: Transaction = {
            id: txId,
            orderNo,
            shiftId: 'til-bridge',
            channel: 'offline',
            tableOrQueue: order.nomorMeja || order.namaPelanggan || 'Take It Lab',
            cashierName,
            staffId: activeStaff?.id,
            staffName: cashierName,
            commissionRatePct: 0,
            commissionAmount: 0,
            visitorCount: 1,
            items: mappedItems,
            subtotal: subtotal || total,
            discount: 0,
            dppAmount: total,
            total,
            paymentMethod:
              order.metodePembayaran === 'qris' || order.metodePembayaran === 'transfer'
                ? order.metodePembayaran
                : 'cash',
            amountPaid: total,
            change: 0,
            status: 'completed',
            createdAt,
            synced: true,
          };

          return {
            ...prev,
            transactions: [bridgeTx, ...prev.transactions],
          };
        });

        const stampNote = res.stampedNow
          ? res.customerMatched
            ? 'stamp dicatat & masuk akun pelanggan.'
            : 'stamp dicatat (cek kecocokan akun di stamp_logs).'
          : 'sudah pernah di-stamp.';

        toast(`Order ${orderNo} selesai · ${stampNote}`);
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Gagal konfirmasi order TAKE IT LAB.');
      } finally {
        setTilConfirmingId(null);
      }
    },
    [
      tilConfirmingId,
      sessionStaff?.name,
      activeStaff?.id,
      activeStaff?.name,
      state.settings.cashierName,
      tilConfig,
      toast,
    ]
  );

  const syncAllQueues = useCallback(
    async (
      notifyOnEmpty = false
    ): Promise<{ syncedCount: number; remainingCount: number; error?: string }> => {
      const currentState = stateRef.current;
      const tenantId = urlBrand
        ? BRAND_TENANTS[urlBrand].tenantId
        : currentState.settings.tenantId || BRAND_TENANTS['kasir-in'].tenantId;

      const idbQueue = await getOfflineQueue();
      const pendingIdb = idbQueue.filter((e) => !e.synced);

      const unsyncedTxs = currentState.transactions.filter(
        (t) => t.status === 'completed' && !t.synced
      );
      for (const tx of unsyncedTxs) {
        const alreadyQueued = pendingIdb.some(
          (q) => q.collection === 'transactions' && q.docId === tx.id
        );
        if (!alreadyQueued) {
          await queueTenantMutation({
            tenantId,
            collectionName: 'transactions',
            docId: tx.id,
            payload: {
              ...(tx as unknown as Record<string, unknown>),
              tenantId,
              updatedAt: tx.createdAt || new Date().toISOString(),
            },
          });
        }
      }

      const flushRes = await flushOfflineQueue(tenantId);

      try {
        const freshQueue = await getOfflineQueue();
        const pendingDeleteItemIds = new Set(
          freshQueue
            .filter((q) => isPendingDeleteQueueEntry(q, 'items'))
            .map((q) => q.docId)
        );
        const pendingDeleteIngIds = new Set(
          freshQueue
            .filter((q) => isPendingDeleteQueueEntry(q, 'ingredients'))
            .map((q) => q.docId)
        );
        const pendingUpsertItemIds = new Set(
          freshQueue
            .filter(
              (q) => !q.synced && q.collection === 'items' && !isPendingDeleteQueueEntry(q, 'items')
            )
            .map((q) => q.docId)
        );
        const pendingUpsertIngIds = new Set(
          freshQueue
            .filter(
              (q) =>
                !q.synced &&
                q.collection === 'ingredients' &&
                !isPendingDeleteQueueEntry(q, 'ingredients')
            )
            .map((q) => q.docId)
        );

        const [remoteItems, remoteIngredients, remotePurchases, remoteFinance] = await Promise.all([
          pullTenantCollection<MenuItem>(tenantId, 'items'),
          pullTenantCollection<AppState['ingredients'][number]>(tenantId, 'ingredients'),
          pullTenantCollection<AppState['supplierPurchases'][number]>(
            tenantId,
            'supplier_purchases'
          ),
          pullTenantCollection<AppState['financeEntries'][number]>(tenantId, 'finance_entries'),
        ]);

        setState((prev) => {
          const serverItems = remoteItems.filter((it) => !pendingDeleteItemIds.has(it.id));
          const keptLocalItems = prev.items.filter((it) => pendingUpsertItemIds.has(it.id));
          const nextItems = mergeByUpdatedAt(serverItems, keptLocalItems);

          const serverIngs = remoteIngredients.filter((ing) => !pendingDeleteIngIds.has(ing.id));
          const keptLocalIngs = prev.ingredients.filter((ing) => pendingUpsertIngIds.has(ing.id));
          const nextIngredients =
            remoteIngredients.length > 0 || pendingDeleteIngIds.size > 0
              ? mergeByUpdatedAt(serverIngs, keptLocalIngs)
              : prev.ingredients;

          return {
            ...prev,
            items: nextItems,
            ingredients: nextIngredients,
            supplierPurchases:
              remotePurchases.length > 0
                ? mergeByUpdatedAt(prev.supplierPurchases, remotePurchases)
                : prev.supplierPurchases,
            financeEntries:
              remoteFinance.length > 0
                ? mergeByUpdatedAt(prev.financeEntries, remoteFinance)
                : prev.financeEntries,
          };
        });
      } catch {
        // Abaikan jika gagal pull saat offline
      }

      if (flushRes.remainingCount === 0 && pendingIdb.length > 0) {
        await markQueueSynced(pendingIdb.map((item) => item.id));
      } else if (flushRes.syncedCount > 0 && !flushRes.lastError) {
        await clearOfflineQueue();
      }

      if (flushRes.syncedCount > 0 && !flushRes.lastError) {
        const syncedIds = new Set(unsyncedTxs.map((t) => t.id));
        if (syncedIds.size > 0) {
          setState((prev) => ({
            ...prev,
            transactions: prev.transactions.map((t) =>
              syncedIds.has(t.id) ? { ...t, synced: true } : t
            ),
          }));
        }
      }

      await refreshQueueCount();

      if (flushRes.lastError) {
        toast(`Sync gagal: ${flushRes.lastError}`);
        return {
          syncedCount: flushRes.syncedCount,
          remainingCount: flushRes.remainingCount,
          error: flushRes.lastError,
        };
      }

      if (flushRes.syncedCount > 0) {
        toast(flushRes.message || `Tersinkron ${flushRes.syncedCount} data.`);
      } else if (notifyOnEmpty) {
        toast('Data disinkronkan ulang dari server.');
      }

      return {
        syncedCount: flushRes.syncedCount,
        remainingCount: flushRes.remainingCount,
      };
    },
    [urlBrand, refreshQueueCount, toast]
  );

  const handleManualRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await syncAllQueues(true);
    } catch {
      toast('Gagal memuat ulang data. Cek koneksi internet.');
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, syncAllQueues, toast]);

  useEffect(() => {
    if (!hydrated) return;

    const runSync = () => {
      void syncAllQueues(false);
    };

    runSync();
    window.addEventListener('online', runSync);
    return () => window.removeEventListener('online', runSync);
  }, [hydrated, syncAllQueues]);

  useEffect(() => {
    if (mode !== 'owner') {
      setAutoLockSecondsLeft(null);
      return;
    }
    const mins = state.settings.ownerAutoLockMinutes;
    if (!mins || mins <= 0) {
      setAutoLockSecondsLeft(null);
      return;
    }
    lastActivityRef.current = Date.now();
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', bump);
    window.addEventListener('keydown', bump);

    const interval = window.setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remain = mins * 60 - elapsedSec;
      if (remain <= 0) {
        setMobileDrawerOpen(false);
        setPinRequest(null);
        setSwitchTargetStaffId(null);
        setPrintTx(null);
        setMode('cashier');
        setActiveRoute((prev) => (OWNER_ROUTES.has(prev) ? 'pos' : prev));
        setPriceEditorItemId(null);
        setState((prev) => ({
          ...prev,
          auditLogs: appendAudit(
            prev,
            'session_auto_lock',
            'Sistem',
            `Sesi Owner terkunci otomatis setelah ${mins} menit tidak aktif.`
          ),
        }));
        toast('Sesi Owner terkunci otomatis.');
        setAutoLockSecondsLeft(null);
      } else {
        setAutoLockSecondsLeft(remain);
      }
    }, 1000);

    return () => {
      window.removeEventListener('pointerdown', bump);
      window.removeEventListener('keydown', bump);
      window.clearInterval(interval);
    };
  }, [mode, state.settings.ownerAutoLockMinutes, toast]);

  const recomputeCart = useCallback(
    (sourceCart: CartItem[], ch: SalesChannel, items: MenuItem[], promos: AppState['promos']) => {
      return sourceCart.map((c) => {
        const master = items.find((i) => i.id === c.itemId);
        if (!master) return c;
        const eff = resolveEffectivePrice(master, ch, promos);
        return {
          ...c,
          name: master.name,
          category: master.category,
          station: master.station,
          original_price: eff.basePrice,
          sell_price: eff.finalPrice,
          promo_discount_pct: eff.promo ? eff.discountPct : undefined,
          promo_label: eff.promo?.code,
        };
      });
    },
    []
  );

  const handleChannelChange = useCallback(
    (next: SalesChannel) => {
      setChannel(next);
      setCart((prev) => recomputeCart(prev, next, state.items, state.promos));
    },
    [recomputeCart, state.items, state.promos]
  );

  const activeShift = useMemo(
    () => state.shifts.find((s) => s.status === 'open') || null,
    [state.shifts]
  );

  const criticalStockCount = useMemo(
    () =>
      state.ingredients.filter((i) => classifyStock(i.stock, i.min_stock) === 'critical').length,
    [state.ingredients]
  );

  const shiftReviewCount = useMemo(
    () => state.shifts.filter((s) => s.status === 'closed' && s.needsReview).length,
    [state.shifts]
  );

  const requestOwnerUnlock = useCallback(
    (targetRoute: SidebarRoute = 'mgmt_items') => {
      setMobileDrawerOpen(false);
      setPinRequest({
        title: 'Masuk Mode Owner',
        description: 'Masukkan PIN Owner untuk membuka manajemen, laporan, dan pengaturan.',
        onAuthorized: () => {
          setMode('owner');
          setActiveRoute(targetRoute);
          if (targetRoute === 'pos') setCashierTab('pos');
          lastActivityRef.current = Date.now();
          setState((prev) => ({
            ...prev,
            auditLogs: appendAudit(
              prev,
              'owner_login',
              'Owner',
              `Membuka sesi Owner ke ${ROUTE_TITLES[targetRoute]}.`
            ),
          }));
          toast('Mode Owner aktif.');
        },
      });
    },
    [toast]
  );

  const handleStaffAuthenticated = useCallback(
    (staff: StaffMember) => {
      setSessionStaffId(staff.id);
      setActiveStaffId(staff.id);
      setMode('cashier');
      const fallbackRoute = staff.allowedRoutes[0] || 'pos';
      setActiveRoute(fallbackRoute);
      if (fallbackRoute === 'pos') setCashierTab('pos');
      setState((prev) => ({
        ...prev,
        auditLogs: appendAudit(
          prev,
          'staff_login',
          staff.name,
          `Login staf "${staff.name}" (${staff.role}) dengan kode khusus.`
        ),
      }));
      toast(`Selamat bertugas, ${staff.name}.`);
    },
    [toast]
  );

  const handleStaffLogout = useCallback(() => {
    const leavingName = sessionStaff?.name || 'Staf';
    setMobileDrawerOpen(false);
    setPinRequest(null);
    setSwitchTargetStaffId(null);
    setPrintTx(null);
    setSessionStaffId(null);
    setMode('cashier');
    setActiveRoute('pos');
    setPriceEditorItemId(null);
    setState((prev) => ({
      ...prev,
      auditLogs: appendAudit(prev, 'staff_logout', leavingName, `Logout staf "${leavingName}".`),
    }));
    toast('Sesi staf ditutup.');
  }, [sessionStaff, toast]);

  const handleExitApp = useCallback(() => {
    const actor = mode === 'owner' ? 'Owner' : sessionStaff?.name || 'Staf';
    setMobileDrawerOpen(false);
    setPinRequest(null);
    setSwitchTargetStaffId(null);
    setPrintTx(null);
    setPriceEditorItemId(null);
    setSessionStaffId(null);
    setMode('cashier');
    setActiveRoute('pos');
    setState((prev) => ({
      ...prev,
      auditLogs: appendAudit(prev, 'staff_logout', actor, `Keluar aplikasi/sesi (${actor}).`),
    }));

    const w = window as unknown as {
      Android?: { exitApp?: () => void };
      Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } };
    };
    try {
      w.Android?.exitApp?.();
      w.Capacitor?.Plugins?.App?.exitApp?.();
    } catch {
      // Abaikan jika bukan WebView native
    }
    toast('Sesi ditutup.');
  }, [mode, sessionStaff, toast]);

  const handleNavigate = useCallback(
    (route: SidebarRoute) => {
      if (isAuthGateVisible) return;
      setMobileDrawerOpen(false);
      if (mode !== 'owner') {
        const isStaffAllowed = sessionStaff
          ? sessionStaff.allowedRoutes.includes(route)
          : activeStaff
            ? activeStaff.allowedRoutes.includes(route)
            : !OWNER_ROUTES.has(route);
        if (!isStaffAllowed) {
          toast('Akses dibatasi oleh Owner.');
          return;
        }
      }
      setActiveRoute(route);
      if (route === 'pos') setCashierTab('pos');
    },
    [isAuthGateVisible, mode, sessionStaff, activeStaff, toast]
  );

  const handleHeaderAccessAction = useCallback(() => {
    setMobileDrawerOpen(false);
    setPinRequest(null);
    setSwitchTargetStaffId(null);
    setPrintTx(null);

    if (mode === 'owner') {
      setMode('cashier');
      setPriceEditorItemId(null);
      if (sessionStaff) {
        if (!sessionStaff.allowedRoutes.includes(activeRoute)) {
          setActiveRoute(sessionStaff.allowedRoutes[0] || 'pos');
        }
      } else {
        setSessionStaffId(null);
        setActiveRoute('pos');
      }
      setState((prev) => ({
        ...prev,
        auditLogs: appendAudit(prev, 'owner_lock', 'Owner', 'Mengunci sesi Owner dari header.'),
      }));
      toast('Mode Owner dikunci.');
      return;
    }

    requestOwnerUnlock('mgmt_items');
  }, [mode, sessionStaff, activeRoute, requestOwnerUnlock, toast]);

  const handleAddToCart = (item: MenuItem, modifiers: ItemModifiers = {}, qty = 1) => {
    const eff = resolveEffectivePrice(item, channel, state.promos);
    const key = makeCartKey(item.id, modifiers);
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.cartKey === key);
      if (idx >= 0) {
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + qty } : c));
      }
      return [
        ...prev,
        {
          cartKey: key,
          itemId: item.id,
          name: item.name,
          category: item.category,
          station: item.station,
          stock_type: item.stock_type,
          qty,
          original_price: eff.basePrice,
          sell_price: eff.finalPrice,
          promo_discount_pct: eff.promo ? eff.discountPct : undefined,
          promo_label: eff.promo?.code,
          modifiers,
        },
      ];
    });
  };

  const handleUpdateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.cartKey === cartKey ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const handleReplaceCartItem = (
    oldKey: string,
    item: MenuItem,
    modifiers: ItemModifiers,
    qty: number
  ) => {
    const eff = resolveEffectivePrice(item, channel, state.promos);
    const newKey = makeCartKey(item.id, modifiers);
    setCart((prev) => {
      const withoutOld = prev.filter((c) => c.cartKey !== oldKey);
      const dupIdx = withoutOld.findIndex((c) => c.cartKey === newKey);
      if (dupIdx >= 0) {
        return withoutOld.map((c, i) => (i === dupIdx ? { ...c, qty: c.qty + qty } : c));
      }
      return [
        ...withoutOld,
        {
          cartKey: newKey,
          itemId: item.id,
          name: item.name,
          category: item.category,
          station: item.station,
          stock_type: item.stock_type,
          qty,
          original_price: eff.basePrice,
          sell_price: eff.finalPrice,
          promo_discount_pct: eff.promo ? eff.discountPct : undefined,
          promo_label: eff.promo?.code,
          modifiers,
        },
      ];
    });
  };

  const handleHoldBill = (label: string, note: string) => {
    if (cart.length === 0) return;
    const bill: HeldBill = {
      id: `hold_${Date.now()}`,
      label,
      channel,
      items: cart,
      discount,
      note,
      createdAt: new Date().toISOString(),
      createdBy: activeShift?.cashierName || state.settings.cashierName,
    };
    setState((prev) => ({ ...prev, heldBills: [bill, ...prev.heldBills] }));
    setCart([]);
    setDiscount(0);
    setTableLabel('');
    toast(`Bill "${label}" ditahan.`);
  };

  const handleRecallBill = (bill: HeldBill) => {
    setChannel(bill.channel);
    setCart(recomputeCart(bill.items, bill.channel, state.items, state.promos));
    setDiscount(bill.discount);
    setTableLabel(bill.label);
    setState((prev) => ({
      ...prev,
      heldBills: prev.heldBills.filter((b) => b.id !== bill.id),
    }));
    toast(`Melanjutkan order "${bill.label}".`);
  };

  const handleCheckout = (payload: {
    tableOrQueue: string;
    discount: number;
    paymentMethod: 'cash' | 'qris' | 'transfer';
    amountPaid: number;
    staffId?: string;
    staffName?: string;
    visitorCount: number;
  }) => {
    if (!activeShift || cart.length === 0) return;

    const nowIso = new Date().toISOString();
    const orderNo = buildOrderNumber(state.orderSequence);
    const nextIngredients = state.ingredients.map((i) => ({ ...i }));
    const nextItems = state.items.map((i) => ({ ...i }));
    const newStockLogs: StockLogEntry[] = [];

    const pushLog = (
      targetType: StockLogEntry['targetType'],
      targetId: string,
      targetName: string,
      unit: string,
      qtyChange: number,
      balanceAfter: number,
      note: string
    ) => {
      newStockLogs.push({
        id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        targetType,
        targetId,
        targetName,
        unit,
        direction: qtyChange >= 0 ? 'in' : 'out',
        reason: 'sale',
        qtyChange,
        balanceAfter,
        note,
        actor: activeShift.cashierName,
        createdAt: nowIso,
      });
    };

    const deductChild = (
      itemId: string,
      qty: number,
      labelNote: string
    ): BundleDeductionSnapshot | null => {
      const m = nextItems.find((x) => x.id === itemId);
      if (!m || m.stock_type === 'bundle') return null;

      if (m.stock_type === 'finished') {
        m.stock = Math.max(0, m.stock - qty);
        m.updatedAt = nowIso;
        pushLog('finished', m.id, m.name, m.unit, -qty, m.stock, labelNote);
        return {
          itemId: m.id,
          name: m.name,
          stock_type: 'finished',
          qty,
        };
      }

      const batchUsed = Math.min(m.batch_stock || 0, qty);
      const rawUsed = qty - batchUsed;
      if (batchUsed > 0) {
        m.batch_stock = Math.max(0, m.batch_stock - batchUsed);
        m.updatedAt = nowIso;
        pushLog('recipe', m.id, `${m.name} (Batch)`, m.unit, -batchUsed, m.batch_stock, labelNote);
      }
      if (rawUsed > 0) {
        m.recipe.forEach((comp) => {
          const ing = nextIngredients.find((ig) => ig.id === comp.ingredientId);
          if (!ing) return;
          const totalDed = comp.qty * rawUsed;
          ing.stock = Math.max(0, ing.stock - totalDed);
          ing.updatedAt = nowIso;
          pushLog(
            'ingredient',
            ing.id,
            ing.name,
            ing.unit,
            -totalDed,
            ing.stock,
            `${labelNote} · ${m.name}`
          );
        });
      }
      return {
        itemId: m.id,
        name: m.name,
        stock_type: 'recipe',
        qty,
        batch_deducted: batchUsed,
        raw_deducted: rawUsed,
        recipe_snapshot: m.recipe.map((r) => ({ ...r })),
      };
    };

    const txItems: TransactionItem[] = cart.map((c) => {
      const master = nextItems.find((i) => i.id === c.itemId);
      const hppSnapshot = master
        ? calculateItemHpp(master, state.items, state.ingredients)
        : 0;

      if (!master) {
        return {
          itemId: c.itemId,
          name: c.name,
          category: c.category,
          station: c.station,
          stock_type: c.stock_type,
          qty: c.qty,
          original_price_snapshot: c.original_price,
          promo_discount_pct: c.promo_discount_pct,
          promo_label: c.promo_label,
          sell_price_snapshot: c.sell_price,
          hpp_snapshot: hppSnapshot,
          modifiers: c.modifiers,
        };
      }

      if (master.stock_type === 'bundle') {
        const bundleDeductions: BundleDeductionSnapshot[] = [];
        (master.bundle_items || []).forEach((comp) => {
          const snap = deductChild(
            comp.itemId,
            comp.qty * c.qty,
            `Order ${orderNo} (Bundling ${master.name})`
          );
          if (snap) bundleDeductions.push(snap);
        });
        return {
          itemId: master.id,
          name: master.name,
          category: master.category,
          station: master.station,
          stock_type: 'bundle',
          qty: c.qty,
          original_price_snapshot: c.original_price,
          promo_discount_pct: c.promo_discount_pct,
          promo_label: c.promo_label,
          sell_price_snapshot: c.sell_price,
          hpp_snapshot: hppSnapshot,
          modifiers: c.modifiers,
          bundle_deductions: bundleDeductions,
        };
      }

      const snap = deductChild(master.id, c.qty, `Order ${orderNo}`);
      return {
        itemId: master.id,
        name: master.name,
        category: master.category,
        station: master.station,
        stock_type: master.stock_type,
        qty: c.qty,
        original_price_snapshot: c.original_price,
        promo_discount_pct: c.promo_discount_pct,
        promo_label: c.promo_label,
        sell_price_snapshot: c.sell_price,
        hpp_snapshot: hppSnapshot,
        modifiers: c.modifiers,
        batch_deducted: snap?.batch_deducted,
        raw_deducted: snap?.raw_deducted,
        recipe_snapshot: snap?.recipe_snapshot,
      };
    });

    const taxSummary = calculateCartTax(cart, payload.discount, state.items, state.settings);
    const enrichedTxItems: TransactionItem[] = txItems.map((ti, idx) => {
      const lineTax = taxSummary.byIndex[idx];
      return {
        ...ti,
        tax_mode_snapshot: lineTax?.taxMode,
        tax_rate_snapshot: lineTax?.taxRatePct,
        tax_amount_snapshot: lineTax?.taxAmount,
        dpp_amount_snapshot: lineTax?.dppAmount,
      };
    });

    const subtotal = taxSummary.subtotal;
    const afterDiscount = taxSummary.afterDiscount;
    const taxEnabled = state.settings.taxEnabled;
    const taxRatePct = taxEnabled ? Math.max(0, state.settings.taxRatePct) : 0;
    const taxAmount = taxSummary.taxAmount;
    const dppAmount = taxSummary.dppAmount;
    const total = taxSummary.total;

    const assignedStaff =
      state.staff.find((s) => s.id === payload.staffId) || activeStaff || null;
    const commissionRatePct = assignedStaff?.commissionPct || 0;
    const commissionAmount = Math.round((afterDiscount * commissionRatePct) / 100);
    const visitorCount = Math.max(1, Math.round(payload.visitorCount || 1));

    const tx: Transaction = {
      id: `tx_${Date.now()}`,
      orderNo,
      shiftId: activeShift.id,
      channel,
      tableOrQueue: payload.tableOrQueue,
      cashierName: activeShift.cashierName,
      staffId: assignedStaff?.id,
      staffName: payload.staffName || assignedStaff?.name || activeShift.cashierName,
      commissionRatePct,
      commissionAmount,
      visitorCount,
      items: enrichedTxItems,
      subtotal,
      discount: taxSummary.discount,
      dppAmount,
      taxName: taxAmount > 0 ? state.settings.taxName : undefined,
      taxRatePct: taxAmount > 0 ? taxRatePct : undefined,
      taxInclusive: taxAmount > 0 ? taxSummary.hasInclusive && !taxSummary.hasExclusive : undefined,
      taxAmount: taxAmount > 0 ? taxAmount : undefined,
      total,
      paymentMethod: payload.paymentMethod,
      amountPaid: payload.amountPaid,
      change: payload.paymentMethod === 'cash' ? Math.max(0, payload.amountPaid - total) : 0,
      status: 'completed',
      createdAt: nowIso,
      synced: false,
    };

    setState((prev) => ({
      ...prev,
      ingredients: nextIngredients,
      items: nextItems,
      transactions: [tx, ...prev.transactions],
      stockLogs: [...newStockLogs, ...prev.stockLogs].slice(0, 500),
      orderSequence: prev.orderSequence + 1,
    }));

    void queueTenantMutation({
      tenantId: effectiveTenantId,
      collectionName: 'transactions',
      docId: tx.id,
      payload: {
        ...(tx as unknown as Record<string, unknown>),
        tenantId: effectiveTenantId,
        updatedAt: nowIso,
      },
    })
      .then(() => flushOfflineQueue(effectiveTenantId))
      .then(async (res) => {
        if (!res.lastError && res.syncedCount > 0) {
          setState((prev) => ({
            ...prev,
            transactions: prev.transactions.map((t) =>
              t.id === tx.id ? { ...t, synced: true } : t
            ),
          }));
          toast(`Transaksi ${orderNo} tersinkron ke Firestore.`);
        } else if (res.lastError) {
          toast(`Tersimpan lokal · Sync gagal: ${res.lastError}`);
        } else if (res.remainingCount > 0) {
          toast(`Tersimpan lokal (antrean: ${res.remainingCount}).`);
        }
        await refreshQueueCount();
      });

    setCart([]);
    setDiscount(0);
    setTableLabel('');
    setPrintStation('customer');
    setPrintTx(tx);
    toast(`Transaksi ${orderNo} selesai.`);
  };

  const handleRequestVoid = (tx: Transaction, reason: string) => {
    setPinRequest({
      title: `Otorisasi Void ${tx.orderNo}`,
      description: `Transaksi ${formatRupiah(tx.total)} akan dibatalkan & stok dikembalikan otomatis.`,
      onAuthorized: () => {
        const nowIso = new Date().toISOString();
        setState((prev) => {
          const nextItems = prev.items.map((i) => ({ ...i }));
          const nextIngredients = prev.ingredients.map((i) => ({ ...i }));
          const logs: StockLogEntry[] = [];

          const restoreChild = (
            itemId: string,
            stockType: 'finished' | 'recipe',
            qty: number,
            batchDeducted?: number,
            rawDeducted?: number,
            recipeSnap?: TransactionItem['recipe_snapshot']
          ) => {
            const m = nextItems.find((x) => x.id === itemId);
            if (!m) return;
            if (stockType === 'finished') {
              m.stock += qty;
              m.updatedAt = nowIso;
              logs.push({
                id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                targetType: 'finished',
                targetId: m.id,
                targetName: m.name,
                unit: m.unit,
                direction: 'in',
                reason: 'void',
                qtyChange: qty,
                balanceAfter: m.stock,
                note: `Void ${tx.orderNo}: ${reason}`,
                actor: 'Owner',
                createdAt: nowIso,
              });
            } else {
              if (batchDeducted && batchDeducted > 0) {
                m.batch_stock += batchDeducted;
                m.updatedAt = nowIso;
                logs.push({
                  id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  targetType: 'recipe',
                  targetId: m.id,
                  targetName: `${m.name} (Batch)`,
                  unit: m.unit,
                  direction: 'in',
                  reason: 'void',
                  qtyChange: batchDeducted,
                  balanceAfter: m.batch_stock,
                  note: `Void ${tx.orderNo}`,
                  actor: 'Owner',
                  createdAt: nowIso,
                });
              }
              const rList = recipeSnap || m.recipe;
              if (rawDeducted && rawDeducted > 0 && rList) {
                rList.forEach((comp) => {
                  const ing = nextIngredients.find((ig) => ig.id === comp.ingredientId);
                  if (!ing) return;
                  const addBack = comp.qty * rawDeducted;
                  ing.stock += addBack;
                  ing.updatedAt = nowIso;
                  logs.push({
                    id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    targetType: 'ingredient',
                    targetId: ing.id,
                    targetName: ing.name,
                    unit: ing.unit,
                    direction: 'in',
                    reason: 'void',
                    qtyChange: addBack,
                    balanceAfter: ing.stock,
                    note: `Void ${tx.orderNo}`,
                    actor: 'Owner',
                    createdAt: nowIso,
                  });
                });
              }
            }
          };

          tx.items.forEach((ti) => {
            if (ti.stock_type === 'bundle' && ti.bundle_deductions?.length) {
              ti.bundle_deductions.forEach((bd) => {
                restoreChild(
                  bd.itemId,
                  bd.stock_type,
                  bd.qty,
                  bd.batch_deducted,
                  bd.raw_deducted,
                  bd.recipe_snapshot
                );
              });
            } else if (ti.stock_type === 'finished' || ti.stock_type === 'recipe') {
              restoreChild(
                ti.itemId,
                ti.stock_type,
                ti.qty,
                ti.batch_deducted,
                ti.raw_deducted,
                ti.recipe_snapshot
              );
            }
          });

          const voidedTx: Transaction = {
            ...tx,
            status: 'voided',
            voidReason: reason,
            voidedAt: nowIso,
            synced: false,
          };
          void syncDocWithStatus(
            'transactions',
            voidedTx.id,
            { ...voidedTx, updatedAt: nowIso },
            `Void ${tx.orderNo}`
          );

          return {
            ...prev,
            items: nextItems,
            ingredients: nextIngredients,
            stockLogs: [...logs, ...prev.stockLogs].slice(0, 500),
            transactions: prev.transactions.map((t) => (t.id === tx.id ? voidedTx : t)),
            auditLogs: appendAudit(
              prev,
              'void_transaction',
              'Owner',
              `Void ${tx.orderNo} (${formatRupiah(tx.total)}). Alasan: ${reason}`
            ),
          };
        });
      },
    });
  };

  if (isAuthGateVisible) {
    return (
      <div className="min-h-screen bg-[#F6F7F5] text-[#141715] flex flex-col">
        <div className="bg-gradient-to-br from-[#1B4332] via-[#1E4D3B] to-[#0F2A1F] text-white px-4 pt-5 pb-14">
          <div className="max-w-md mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-4 h-4 text-[#A7F3D0]" />
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-bold truncate">{state.settings.outletName}</div>
                <div className="text-[11px] text-white/75 truncate">
                  Kasir-In · Portal Operasional
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-white/15 border border-white/20 text-[10px] font-bold text-[#A7F3D0] shrink-0">
              Offline Ready
            </span>
          </div>
          <div className="max-w-md mx-auto mt-5">
            <h1 className="text-[20px] font-extrabold tracking-tight leading-snug">
              Siap melayani shift hari ini.
            </h1>
            <p className="text-[12px] text-white/80 mt-1">
              Pilih posisi staf &amp; kode khusus untuk masuk ke sistem operasional.
            </p>
          </div>
        </div>

        <main className="flex-1 px-4 -mt-9 pb-6">
          <div className="w-full max-w-md mx-auto">
            <StaffLoginGate
              outletName={state.settings.outletName}
              logoDataUrl={state.settings.logoDataUrl}
              staff={state.staff}
              demoModeEnabled={state.settings.demoModeEnabled !== false}
              initialStaffId={activeStaff?.id}
              onStaffAuthenticated={handleStaffAuthenticated}
              onFailedAttempt={(staffName) => {
                setState((prev) => ({
                  ...prev,
                  auditLogs: appendAudit(
                    prev,
                    'staff_login_failed',
                    staffName,
                    `Percobaan kode staf "${staffName}" gagal.`
                  ),
                }));
              }}
              onRequestOwnerMode={() => requestOwnerUnlock('mgmt_items')}
            />
          </div>
        </main>

        {pinRequest && (
          <PinModal
            open={true}
            title={pinRequest.title}
            description={pinRequest.description}
            onCancel={() => setPinRequest(null)}
            onFailedAttempt={() => {}}
            onSuccess={() => {
              const cb = pinRequest.onAuthorized;
              setPinRequest(null);
              cb();
            }}
          />
        )}

        {toastMsg && (
          <div className="fixed bottom-4 right-4 z-50 rounded-xl bg-[#141715] text-white px-4 py-2.5 text-xs font-semibold shadow-lg">
            {toastMsg}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-[#F6F7F5] text-[#141715]">
      <SidebarNav
        activeRoute={activeRoute}
        mode={mode}
        outletName={state.settings.outletName}
        logoDataUrl={state.settings.logoDataUrl}
        cashierName={activeStaff?.name || state.settings.cashierName || 'Kasir'}
        staffRoleLabel={sessionStaff?.role}
        allowedRoutes={sessionStaff?.allowedRoutes}
        autoLockLabel={
          mode === 'owner' && autoLockSecondsLeft !== null
            ? formatCountdown(autoLockSecondsLeft)
            : null
        }
        criticalStockCount={criticalStockCount}
        shiftReviewCount={shiftReviewCount}
        mobileOpen={mobileDrawerOpen}
        onCloseMobile={() => setMobileDrawerOpen(false)}
        onNavigate={handleNavigate}
        onBlockedNavigate={(label) => toast(`Akses "${label}" dibatasi oleh Owner.`)}
        onLockOrUnlockOwner={handleHeaderAccessAction}
        onStaffLogout={handleStaffLogout}
        onExitApp={handleExitApp}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur border-b border-[#E4E6E2] px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden w-10 h-10 rounded-xl border border-[#E4E6E2] flex items-center justify-center text-[#141715] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-bold text-[#141715] truncate">
                  {ROUTE_TITLES[activeRoute]}
                </h1>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    mode === 'owner'
                      ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                      : 'bg-[#F2F4F1] text-[#374151] border-[#E4E6E2]'
                  }`}
                >
                  {mode === 'owner' ? 'OWNER' : 'KASIR'}
                </span>
              </div>
              <p className="text-[11px] text-[#565E59] truncate">
                {state.settings.outletName} ·{' '}
                {activeShift ? `Shift aktif: ${activeShift.cashierName}` : 'Belum ada shift aktif'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {mode === 'owner' && autoLockSecondsLeft !== null && (
              <span className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] text-[11px] font-mono font-bold tabular-nums">
                {formatCountdown(autoLockSecondsLeft)}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={isRefreshing}
              title="Sinkronisasi & tarik data terbaru"
              className="h-9 px-3 rounded-xl text-[12px] font-bold flex items-center gap-1.5 border border-[#D4D8D1] bg-white text-[#141715] hover:bg-[#F2F4F1] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{isRefreshing ? 'Sync...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={handleHeaderAccessAction}
              className={`h-9 px-3 rounded-xl text-[12px] font-bold flex items-center gap-1.5 border cursor-pointer ${
                mode === 'owner'
                  ? 'bg-[#1B4332] text-white border-[#1B4332]'
                  : 'bg-white text-[#141715] border-[#D4D8D1] hover:bg-[#F2F4F1]'
              }`}
            >
              {mode === 'owner' ? (
                <>
                  <LockOpen className="w-3.5 h-3.5" />
                  <span>Kunci Owner</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Mode Owner</span>
                </>
              )}
            </button>
          </div>
        </header>

        {isTakeItLabBridgeActive && (
          <div className="px-4 pt-3">
            {tilSyncStatus === 'error' ? (
              <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12px] text-[#991B1B] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Order Masuk TAKE IT LAB: {tilError || 'Koneksi bermasalah.'}</span>
              </div>
            ) : incomingTilOrders.length > 0 ? (
              <div className="rounded-xl border border-[#BBF7D0] bg-[#ECFDF5] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <div className="text-[#065F46] font-medium">
                  <strong>Order Masuk TAKE IT LAB ({incomingTilOrders.length}):</strong>{' '}
                  {incomingTilOrders
                    .slice(0, 2)
                    .map((o) => `${o.kodePesanan || o.id} (${o.namaPelanggan || 'Pelanggan'})`)
                    .join(', ')}
                </div>
                <button
                  type="button"
                  disabled={Boolean(tilConfirmingId)}
                  onClick={() => void handleConfirmTilOrder(incomingTilOrders[0])}
                  className="px-3 py-1 rounded-lg bg-[#059669] text-white font-bold text-[11px] disabled:opacity-50 cursor-pointer"
                >
                  {tilConfirmingId ? 'Memproses...' : 'Konfirmasi & Stamp'}
                </button>
              </div>
            ) : null}
          </div>
        )}

        <main className="flex-1 min-w-0 p-4">
          {activeRoute === 'pos' && (
            <CashierView
              state={state}
              activeTab={cashierTab}
              onTabChange={setCashierTab}
              activeShift={activeShift}
              channel={channel}
              onChannelChange={handleChannelChange}
              cart={cart}
              tableLabel={tableLabel}
              discount={discount}
              onTableLabelChange={setTableLabel}
              onDiscountChange={setDiscount}
              onAddToCart={handleAddToCart}
              onUpdateCartQty={handleUpdateCartQty}
              onReplaceCartItem={handleReplaceCartItem}
              onClearCart={() => {
                setCart([]);
                setDiscount(0);
                setTableLabel('');
              }}
              onHoldBill={handleHoldBill}
              onRecallBill={handleRecallBill}
              onDeleteBill={(id) =>
                setState((prev) => ({
                  ...prev,
                  heldBills: prev.heldBills.filter((b) => b.id !== id),
                }))
              }
              onCheckout={handleCheckout}
              onOpenPrintModal={(tx, station = 'customer') => {
                if (!tx) {
                  toast('Data transaksi tidak ditemukan untuk dicetak.');
                  return;
                }
                setPrintStation(station);
                setPrintTx(tx);
              }}
              onRequestVoid={handleRequestVoid}
              onAddCashMovement={(payload) => {
                if (!activeShift) {
                  toast('Buka shift terlebih dahulu sebelum mencatat mutasi kas.');
                  return;
                }
                const nowIso = new Date().toISOString();
                const stamp = Date.now();
                const cmId = `cm_${stamp}`;
                const finId = `fin_${stamp}`;
                const actor =
                  sessionStaff?.name || activeStaff?.name || activeShift.cashierName;

                const cmDoc = {
                  id: cmId,
                  shiftId: activeShift.id,
                  type: payload.type,
                  amount: payload.amount,
                  reason: payload.category,
                  note: payload.note,
                  actor,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                };
                const finDoc = {
                  id: finId,
                  type: (payload.type === 'in' ? 'income' : 'expense') as 'income' | 'expense',
                  amount: payload.amount,
                  category: payload.category,
                  note: payload.note,
                  includeInCashDrawer: true,
                  shiftId: activeShift.id,
                  actor,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                };

                void syncDocWithStatus('cash_movements', cmId, cmDoc, 'Mutasi kas laci');
                void syncDocWithStatus('finance_entries', finId, finDoc, 'Mutasi keuangan');

                setState((prev) => ({
                  ...prev,
                  cashMovements: [cmDoc, ...prev.cashMovements],
                  financeEntries: [finDoc, ...prev.financeEntries],
                }));
                toast('Mutasi kas laci tersimpan.');
              }}
              onOpenShift={(openingCash, cashierName) => {
                const newShift = {
                  id: `shift_${Date.now()}`,
                  cashierName,
                  openedAt: new Date().toISOString(),
                  openingCash,
                  status: 'open' as const,
                };
                setState((prev) => ({
                  ...prev,
                  shifts: [newShift, ...prev.shifts],
                  settings: { ...prev.settings, cashierName },
                }));
                toast(`Shift dibuka untuk ${cashierName}.`);
              }}
              onRequestCloseShift={({ actualCash, expectedCash, note, diffReason }) => {
                if (!activeShift) return;
                const diff = actualCash - expectedCash;
                const needsReview = Math.abs(diff) > state.settings.shiftDiffTolerance;
                setState((prev) => ({
                  ...prev,
                  shifts: prev.shifts.map((s) =>
                    s.id === activeShift.id
                      ? {
                          ...s,
                          status: 'closed',
                          closedAt: new Date().toISOString(),
                          closingCashActual: actualCash,
                          closingNote: note,
                          cashDiff: diff,
                          diffReason,
                          needsReview,
                        }
                      : s
                  ),
                }));
                toast(needsReview ? 'Shift ditutup dengan catatan selisih.' : 'Shift ditutup.');
              }}
              toast={toast}
            />
          )}

          {activeRoute === 'consignment' && (
            <ConsignmentView
              state={state}
              mode={mode}
              activeStaff={activeStaff}
              onAddConsignment={(rec) => {
                setState((prev) => ({
                  ...prev,
                  consignments: [rec, ...prev.consignments],
                  auditLogs: appendAudit(
                    prev,
                    'consignment_create',
                    activeStaff?.name || 'Staf',
                    `Tambah titipan ${rec.itemName} (${rec.consignorName})`
                  ),
                }));
                toast('Titipan barang tersimpan.');
              }}
              onRecordSale={() => {}}
              onSettleConsignment={() => {}}
              onToast={toast}
            />
          )}

          {(activeRoute === 'purchases' ||
            activeRoute === 'finance' ||
            activeRoute === 'shift' ||
            (activeRoute === 'settings' && mode === 'owner')) && (
            <OperationsViews
              route={activeRoute}
              state={state}
              mode={mode}
              pendingSyncCount={pendingSyncCount}
              onAddPurchase={(payload) => {
                const target =
                  payload.targetType === 'ingredient'
                    ? state.ingredients.find((x) => x.id === payload.targetId)
                    : state.items.find((x) => x.id === payload.targetId);
                if (!target) return;
                const conv = payload.conversionFactor || 1;
                const baseQty = payload.qty * conv;
                const unitPricePerBase = conv > 0 ? payload.unitPrice / conv : payload.unitPrice;
                const res = applyStockPurchase(state, {
                  supplierName: payload.supplierName,
                  targetType: payload.targetType,
                  targetId: payload.targetId,
                  qty: baseQty,
                  unitPrice: unitPricePerBase,
                  costMethod: payload.costMethod || state.settings.costMethod,
                  note: payload.note,
                  actor: payload.staffName || activeShift?.cashierName || state.settings.cashierName,
                });
                if (!res.ok) {
                  toast(res.error);
                  return;
                }

                const nowIso = new Date().toISOString();
                const stamp = Date.now();
                const purchaseId = `pur_${stamp}`;
                const financeId = `fin_${stamp}`;
                const cashMovementId = `cm_${stamp}`;
                const totalCost = payload.qty * payload.unitPrice;
                const actorName = activeShift?.cashierName || state.settings.cashierName;

                if (payload.targetType === 'ingredient') {
                  const updatedIng = res.nextState.ingredients.find(
                    (i) => i.id === payload.targetId
                  );
                  if (updatedIng) {
                    void syncDocWithStatus(
                      'ingredients',
                      updatedIng.id,
                      { ...updatedIng, updatedAt: nowIso },
                      `Pembelian bahan "${updatedIng.name}"`
                    );
                  }
                } else {
                  const updatedItem = res.nextState.items.find((i) => i.id === payload.targetId);
                  if (updatedItem) {
                    void syncDocWithStatus(
                      'items',
                      updatedItem.id,
                      { ...updatedItem, updatedAt: nowIso },
                      `Pembelian barang "${updatedItem.name}"`
                    );
                  }
                }

                const purchaseEntry = {
                  id: purchaseId,
                  supplierName: payload.supplierName,
                  targetType: payload.targetType,
                  targetId: target.id,
                  targetName: target.name,
                  unit: target.unit,
                  inputQty: payload.qty,
                  inputUnit: payload.inputUnit || target.unit,
                  qty: baseQty,
                  unitPrice: unitPricePerBase,
                  totalCost,
                  receiptImage: payload.receiptImage,
                  staffName: payload.staffName,
                  note: payload.note,
                  actor: actorName,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                };
                void syncDocWithStatus(
                  'supplier_purchases',
                  purchaseId,
                  purchaseEntry,
                  `Riwayat pembelian ${payload.supplierName}`
                );

                const shouldRecordFinance = payload.recordFinance !== false;
                const cutCashDrawer = Boolean(activeShift && payload.includeInCashDrawer);

                const financeEntry = shouldRecordFinance
                  ? {
                      id: financeId,
                      type: 'expense' as const,
                      amount: totalCost,
                      category: 'Pembelian Supplier',
                      note: `${payload.supplierName} · ${target.name}`,
                      receiptImage: payload.receiptImage,
                      staffName: payload.staffName,
                      includeInCashDrawer: cutCashDrawer,
                      shiftId: activeShift?.id,
                      actor: actorName,
                      createdAt: nowIso,
                      updatedAt: nowIso,
                    }
                  : null;

                if (financeEntry) {
                  void syncDocWithStatus(
                    'finance_entries',
                    financeId,
                    financeEntry,
                    'Pengeluaran keuangan'
                  );
                }

                const cashMovementEntry =
                  financeEntry && cutCashDrawer && activeShift
                    ? {
                        id: cashMovementId,
                        shiftId: activeShift.id,
                        type: 'out' as const,
                        amount: totalCost,
                        reason: 'Pembelian Supplier',
                        note: `${payload.supplierName} · ${target.name}`,
                        actor: actorName,
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      }
                    : null;

                if (cashMovementEntry) {
                  void syncDocWithStatus(
                    'cash_movements',
                    cashMovementId,
                    cashMovementEntry,
                    'Mutasi kas laci'
                  );
                }

                setState(() => ({
                  ...res.nextState,
                  supplierPurchases: [purchaseEntry, ...res.nextState.supplierPurchases],
                  financeEntries: financeEntry
                    ? [financeEntry, ...res.nextState.financeEntries]
                    : res.nextState.financeEntries,
                  cashMovements: cashMovementEntry
                    ? [cashMovementEntry, ...res.nextState.cashMovements]
                    : res.nextState.cashMovements,
                }));
              }}
              onAddFinanceEntry={(payload) => {
                const nowIso = new Date().toISOString();
                const stamp = Date.now();
                const entryId = `fin_${stamp}`;
                const cmId = `cm_${stamp}`;
                const actorName = activeShift?.cashierName || state.settings.cashierName;

                const financeEntry = {
                  id: entryId,
                  type: payload.type,
                  amount: payload.amount,
                  category: payload.category,
                  note: payload.note,
                  receiptImage: payload.receiptImage,
                  staffName: payload.staffName,
                  includeInCashDrawer: payload.includeInCashDrawer,
                  shiftId: activeShift?.id,
                  actor: actorName,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                };
                void syncDocWithStatus('finance_entries', entryId, financeEntry, 'Mutasi keuangan');

                const cashMovementEntry =
                  payload.includeInCashDrawer && activeShift
                    ? {
                        id: cmId,
                        shiftId: activeShift.id,
                        type: (payload.type === 'income' ? 'in' : 'out') as 'in' | 'out',
                        amount: payload.amount,
                        reason: payload.category,
                        note: payload.note,
                        actor: actorName,
                        createdAt: nowIso,
                        updatedAt: nowIso,
                      }
                    : null;

                if (cashMovementEntry) {
                  void syncDocWithStatus('cash_movements', cmId, cashMovementEntry, 'Mutasi kas laci');
                }

                setState((prev) => ({
                  ...prev,
                  financeEntries: [financeEntry, ...prev.financeEntries],
                  cashMovements: cashMovementEntry
                    ? [cashMovementEntry, ...prev.cashMovements]
                    : prev.cashMovements,
                }));
              }}
              onOpenShift={(cashierName, openingCash) => {
                const newShift = {
                  id: `shift_${Date.now()}`,
                  cashierName,
                  openedAt: new Date().toISOString(),
                  openingCash,
                  status: 'open' as const,
                };
                setState((prev) => ({
                  ...prev,
                  shifts: [newShift, ...prev.shifts],
                  settings: { ...prev.settings, cashierName },
                }));
              }}
              onRequestCloseShift={(actualCash, note, diffReason) => {
                if (!activeShift) return;
                const cashSales = state.transactions
                  .filter(
                    (t) =>
                      t.shiftId === activeShift.id &&
                      t.paymentMethod === 'cash' &&
                      t.status === 'completed'
                  )
                  .reduce((sum, t) => sum + t.total, 0);
                const cashIn = state.cashMovements
                  .filter((m) => m.shiftId === activeShift.id && m.type === 'in')
                  .reduce((sum, m) => sum + m.amount, 0);
                const cashOut = state.cashMovements
                  .filter((m) => m.shiftId === activeShift.id && m.type === 'out')
                  .reduce((sum, m) => sum + m.amount, 0);
                const expected = activeShift.openingCash + cashSales + cashIn - cashOut;
                const diff = actualCash - expected;
                const needsReview = Math.abs(diff) > state.settings.shiftDiffTolerance;

                setState((prev) => ({
                  ...prev,
                  shifts: prev.shifts.map((s) =>
                    s.id === activeShift.id
                      ? {
                          ...s,
                          status: 'closed',
                          closedAt: new Date().toISOString(),
                          closingCashActual: actualCash,
                          closingNote: note,
                          cashDiff: diff,
                          diffReason,
                          needsReview,
                        }
                      : s
                  ),
                }));
                toast(needsReview ? 'Shift ditutup dengan catatan selisih.' : 'Shift ditutup.');
              }}
              onMarkShiftReviewed={(shiftId) => {
                setState((prev) => ({
                  ...prev,
                  shifts: prev.shifts.map((s) =>
                    s.id === shiftId
                      ? {
                          ...s,
                          needsReview: false,
                          reviewedAt: new Date().toISOString(),
                          reviewedBy: 'Owner',
                        }
                      : s
                  ),
                }));
              }}
              onRecordShiftReimbursement={({ shiftId, amount, method, note, markReviewed }) => {
                const entry: ShiftReimbursement = {
                  id: `reimb_${Date.now()}`,
                  shiftId,
                  category: 'Penggantian Kasir',
                  amount,
                  method,
                  note: note || '',
                  status: 'approved',
                  requestedBy: 'Owner',
                  createdAt: new Date().toISOString(),
                  recordedAt: new Date().toISOString(),
                };
                setState((prev) => ({
                  ...prev,
                  reimbursements: [entry, ...(prev.reimbursements || [])],
                  shifts: prev.shifts.map((s) =>
                    s.id === shiftId
                      ? {
                          ...s,
                          reimbursements: [...(s.reimbursements || []), entry],
                          needsReview: markReviewed ? false : s.needsReview,
                          reviewedAt: markReviewed ? new Date().toISOString() : s.reviewedAt,
                          reviewedBy: markReviewed ? 'Owner' : s.reviewedBy,
                        }
                      : s
                  ),
                }));
                toast('Penggantian kasir tersimpan.');
              }}
              onUpdateSettings={(patch) => {
                setState((prev) => ({
                  ...prev,
                  settings: applyBrandToState(
                    { ...prev, settings: { ...prev.settings, ...patch } },
                    urlBrand
                  ).settings,
                }));
              }}
              onRecordPrinterTest={(station) => {
                const nowIso = new Date().toISOString();
                setState((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    printers: {
                      ...prev.settings.printers,
                      [station]: {
                        ...prev.settings.printers[station],
                        lastTestedAt: nowIso,
                      },
                    },
                  },
                }));
              }}
              onChangePin={async (oldPin, newPin) => {
                const res = await updateOwnerPin(oldPin, newPin);
                return res.ok ? { ok: true } : { ok: false, error: res.error };
              }}
              onSyncOfflineQueue={async () => {
                try {
                  const res = await syncAllQueues(true);
                  if (res.error) {
                    throw new Error(res.error);
                  }
                  return res.syncedCount;
                } catch (err) {
                  const msg = err instanceof Error ? err.message : 'Gagal sinkronisasi antrean.';
                  toast(`Sync gagal: ${msg}`);
                  return 0;
                }
              }}
              onClearDemoCodes={() => {
                setState((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, demoModeEnabled: false },
                }));
              }}
              onRestoreDemoCodes={() => {
                setState((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, demoModeEnabled: true },
                }));
              }}
              onResetOperationalData={(options) => {
                setPinRequest({
                  title: 'Verifikasi PIN Owner',
                  description: 'Masukkan PIN Owner untuk menghapus transaksi & riwayat shift dummy.',
                  onAuthorized: () => {
                    void clearOfflineQueue().then(() => refreshQueueCount());
                    setState((prev) => ({
                      ...prev,
                      transactions: [],
                      shifts: [],
                      cashMovements: [],
                      financeEntries: [],
                      supplierPurchases: [],
                      heldBills: [],
                      stockLogs: [],
                      reimbursements: [],
                      ingredients: options.resetIngredientStock
                        ? prev.ingredients.map((ing) => ({
                            ...ing,
                            stock: options.stockResetTarget === 'zero' ? 0 : ing.stock,
                            updatedAt: new Date().toISOString(),
                          }))
                        : prev.ingredients,
                      auditLogs: appendAudit(
                        prev,
                        'reset_transactions',
                        'Owner',
                        'Reset data operasional & transaksi dummy.'
                      ),
                    }));
                    toast('Data operasional berhasil dibersihkan.');
                  },
                });
              }}
            />
          )}

          {activeRoute === 'mgmt_staff' && mode === 'owner' && (
            <StaffManagementView
              staff={state.staff}
              onExportStaffCsv={() => handleExportMenuCsv('staff')}
              onExportStaffJson={() => handleExportMenuJson('staff')}
              onDownloadStaffTemplate={() => handleDownloadMenuTemplate('staff')}
              onImportStaffFile={(file) => void handleImportMenuFile('staff', file)}
              onSaveStaff={(payload) => {
                const nowIso = new Date().toISOString();
                setState((prev) => {
                  if (payload.id) {
                    return {
                      ...prev,
                      staff: prev.staff.map((s) =>
                        s.id === payload.id
                          ? {
                              ...s,
                              ...payload,
                              id: s.id,
                              createdAt: s.createdAt,
                            }
                          : s
                      ),
                      auditLogs: appendAudit(
                        prev,
                        'staff_update',
                        'Owner',
                        `Memperbarui data staf "${payload.name}".`
                      ),
                    };
                  }
                  const newStaff: StaffMember = {
                    id: `stf_${Date.now()}`,
                    createdAt: nowIso,
                    ...payload,
                  };
                  return {
                    ...prev,
                    staff: [newStaff, ...prev.staff],
                    auditLogs: appendAudit(
                      prev,
                      'staff_create',
                      'Owner',
                      `Menambahkan staf "${payload.name}".`
                    ),
                  };
                });
              }}
              onDeleteStaff={(id) => {
                setState((prev) => {
                  const target = prev.staff.find((s) => s.id === id);
                  return {
                    ...prev,
                    staff: prev.staff.filter((s) => s.id !== id),
                    auditLogs: appendAudit(
                      prev,
                      'staff_delete',
                      'Owner',
                      `Menghapus staf "${target?.name || id}".`
                    ),
                  };
                });
              }}
            />
          )}

          {activeRoute === 'reports' && mode === 'owner' && (
            <ReportsView
              state={state}
              mode={mode}
              onMarkShiftReviewed={(shiftId) => {
                setState((prev) => ({
                  ...prev,
                  shifts: prev.shifts.map((s) =>
                    s.id === shiftId
                      ? {
                          ...s,
                          needsReview: false,
                          reviewedAt: new Date().toISOString(),
                          reviewedBy: 'Owner',
                        }
                      : s
                  ),
                }));
              }}
            />
          )}

          {mode === 'owner' &&
            (activeRoute === 'mgmt_items' ||
              activeRoute === 'mgmt_categories' ||
              activeRoute === 'mgmt_stock' ||
              activeRoute === 'mgmt_opname' ||
              activeRoute === 'mgmt_recipes' ||
              activeRoute === 'mgmt_bundles' ||
              activeRoute === 'mgmt_promos') && (
              <ManagementViews
                route={activeRoute}
                state={state}
                portHandlers={menuPortProps}
                handlers={{
                  onOpenPriceEditor: (itemId) => setPriceEditorItemId(itemId),
                  onAddIngredient: (payload) => {
                    const nowIso = new Date().toISOString();
                    const newIng = {
                      id: `ing_${Date.now()}`,
                      sku: `BHN-${state.ingredients.length + 1}`,
                      ...payload,
                      updatedAt: nowIso,
                    };
                    void syncDocWithStatus(
                      'ingredients',
                      newIng.id,
                      newIng,
                      `Bahan "${newIng.name}"`
                    );
                    setState((prev) => ({
                      ...prev,
                      ingredients: [newIng, ...prev.ingredients],
                    }));
                  },
                  onUpdateIngredient: (id: string, patch: IngredientUpdatePatch) => {
                    const nowIso = new Date().toISOString();
                    const current = stateRef.current.ingredients.find((i) => i.id === id);
                    if (!current) return;
                    const updated = {
                      ...current,
                      ...patch,
                      name: (patch.name ?? current.name).trim() || current.name,
                      updatedAt: nowIso,
                    };
                    void syncDocWithStatus('ingredients', id, updated, `Bahan "${updated.name}"`);
                    setState((prev) => ({
                      ...prev,
                      ingredients: prev.ingredients.map((i) => (i.id === id ? updated : i)),
                    }));
                  },
                  onRestockIngredient: (id, addQty, unitCost, note, costMethod, inputUnit, conv) => {
                    const factor = conv || 1;
                    const res = applyStockPurchase(state, {
                      supplierName: 'Restok Langsung',
                      targetType: 'ingredient',
                      targetId: id,
                      qty: addQty * factor,
                      unitPrice: factor > 0 ? unitCost / factor : unitCost,
                      costMethod: costMethod || state.settings.costMethod,
                      note: note || (inputUnit ? `Satuan ${inputUnit}` : ''),
                      actor: 'Owner',
                    });
                    if (res.ok) {
                      const nowIso = new Date().toISOString();
                      const updated = res.nextState.ingredients.find((i) => i.id === id);
                      if (updated) {
                        void syncDocWithStatus(
                          'ingredients',
                          id,
                          { ...updated, updatedAt: nowIso },
                          `Restok "${updated.name}"`
                        );
                      }
                      setState({
                        ...res.nextState,
                        ingredients: res.nextState.ingredients.map((i) =>
                          i.id === id ? { ...i, updatedAt: nowIso } : i
                        ),
                      });
                    }
                  },
                  onUpdateIngredientMinStock: (id, minStock) => {
                    const nowIso = new Date().toISOString();
                    const current = stateRef.current.ingredients.find((i) => i.id === id);
                    if (current) {
                      void syncDocWithStatus(
                        'ingredients',
                        id,
                        { ...current, min_stock: minStock, updatedAt: nowIso },
                        `Min stok "${current.name}"`
                      );
                    }
                    setState((prev) => ({
                      ...prev,
                      ingredients: prev.ingredients.map((i) =>
                        i.id === id ? { ...i, min_stock: minStock, updatedAt: nowIso } : i
                      ),
                    }));
                  },
                  onDeleteIngredient: (id) => {
                    const target = stateRef.current.ingredients.find((i) => i.id === id);
                    setState((prev) => ({
                      ...prev,
                      ingredients: prev.ingredients.filter((i) => i.id !== id),
                    }));
                    void deleteTenantDocument(effectiveTenantId, 'ingredients', id)
                      .then(async (status) => {
                        await refreshQueueCount();
                        if (status === 'deleted') {
                          toast(`Bahan "${target?.name || id}" terhapus dari Firestore.`);
                        } else {
                          toast(`Penghapusan "${target?.name || id}" masuk antrean offline.`);
                        }
                      })
                      .catch(() => {
                        toast('Gagal menghapus bahan di Firestore.');
                      });
                  },
                  onSaveFinishedItem: (payload) => {
                    const nowIso = new Date().toISOString();
                    if (payload.id) {
                      const current = stateRef.current.items.find((it) => it.id === payload.id);
                      const updated = current
                        ? {
                            ...current,
                            ...payload,
                            has_drink_modifiers: Boolean(payload.has_drink_modifiers),
                            updatedAt: nowIso,
                          }
                        : null;
                      if (updated) {
                        void syncDocWithStatus(
                          'items',
                          updated.id,
                          updated,
                          `Barang "${updated.name}"`
                        );
                      }
                      setState((prev) => ({
                        ...prev,
                        items: prev.items.map((it) =>
                          it.id === payload.id
                            ? {
                                ...it,
                                ...payload,
                                has_drink_modifiers: Boolean(payload.has_drink_modifiers),
                                updatedAt: nowIso,
                              }
                            : it
                        ),
                      }));
                      return;
                    }
                    const newItem: MenuItem = {
                      id: `item_${Date.now()}`,
                      name: payload.name,
                      sku: payload.sku || '',
                      barcode: payload.barcode || '',
                      category: payload.category,
                      station: payload.station,
                      stock_type: 'finished',
                      unit: payload.unit,
                      sell_price: payload.sell_price,
                      ...(payload.taxMode ? { taxMode: payload.taxMode } : {}),
                      stock: payload.stock,
                      min_stock: payload.min_stock,
                      batch_stock: 0,
                      avg_cost_per_unit: payload.avg_cost_per_unit,
                      recipe: [],
                      has_drink_modifiers: Boolean(payload.has_drink_modifiers),
                      ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
                      updatedAt: nowIso,
                    };
                    void syncDocWithStatus('items', newItem.id, newItem, `Barang "${newItem.name}"`);
                    setState((prev) => ({ ...prev, items: [newItem, ...prev.items] }));
                  },
                  onRestockFinishedItem: (id, addQty, unitCost, note, costMethod, inputUnit, conv) => {
                    const factor = conv || 1;
                    const res = applyStockPurchase(state, {
                      supplierName: 'Restok Langsung',
                      targetType: 'finished',
                      targetId: id,
                      qty: addQty * factor,
                      unitPrice: factor > 0 ? unitCost / factor : unitCost,
                      costMethod: costMethod || state.settings.costMethod,
                      note: note || (inputUnit ? `Satuan ${inputUnit}` : ''),
                      actor: 'Owner',
                    });
                    if (res.ok) {
                      const nowIso = new Date().toISOString();
                      const updated = res.nextState.items.find((i) => i.id === id);
                      if (updated) {
                        void syncDocWithStatus(
                          'items',
                          id,
                          { ...updated, updatedAt: nowIso },
                          `Restok "${updated.name}"`
                        );
                      }
                      setState({
                        ...res.nextState,
                        items: res.nextState.items.map((i) =>
                          i.id === id ? { ...i, updatedAt: nowIso } : i
                        ),
                      });
                    }
                  },
                  onUpdateItemMinStock: (id, minStock) => {
                    const nowIso = new Date().toISOString();
                    const current = stateRef.current.items.find((i) => i.id === id);
                    if (current) {
                      void syncDocWithStatus(
                        'items',
                        id,
                        { ...current, min_stock: minStock, updatedAt: nowIso },
                        `Min stok "${current.name}"`
                      );
                    }
                    setState((prev) => ({
                      ...prev,
                      items: prev.items.map((i) =>
                        i.id === id ? { ...i, min_stock: minStock, updatedAt: nowIso } : i
                      ),
                    }));
                  },
                  onDeleteItem: (id) => {
                    const target = stateRef.current.items.find((i) => i.id === id);
                    setState((prev) => ({
                      ...prev,
                      items: prev.items.filter((i) => i.id !== id),
                    }));
                    void deleteTenantDocument(effectiveTenantId, 'items', id)
                      .then(async (status) => {
                        await refreshQueueCount();
                        if (status === 'deleted') {
                          toast(`Barang "${target?.name || id}" terhapus dari Firestore.`);
                        } else {
                          toast(`Penghapusan "${target?.name || id}" masuk antrean offline.`);
                        }
                      })
                      .catch(() => {
                        toast('Gagal menghapus barang di Firestore.');
                      });
                  },
                  onSaveCategory: (payload) => {
                    setState((prev) => {
                      if (payload.id) {
                        return {
                          ...prev,
                          categories: prev.categories.map((c) =>
                            c.id === payload.id
                              ? { ...c, name: payload.name, slug: payload.slug }
                              : c
                          ),
                        };
                      }
                      return {
                        ...prev,
                        categories: [
                          ...prev.categories,
                          { id: `cat_${Date.now()}`, name: payload.name, slug: payload.slug },
                        ],
                      };
                    });
                  },
                  onDeleteCategory: (id) => {
                    setState((prev) => ({
                      ...prev,
                      categories: prev.categories.filter((c) => c.id !== id),
                    }));
                  },
                  onSaveRecipeItem: (payload) => {
                    const nowIso = new Date().toISOString();
                    if (payload.id) {
                      const current = stateRef.current.items.find((it) => it.id === payload.id);
                      const updated = current ? { ...current, ...payload, updatedAt: nowIso } : null;
                      if (updated) {
                        void syncDocWithStatus(
                          'items',
                          updated.id,
                          updated,
                          `Resep "${updated.name}"`
                        );
                      }
                      setState((prev) => ({
                        ...prev,
                        items: prev.items.map((it) =>
                          it.id === payload.id ? { ...it, ...payload, updatedAt: nowIso } : it
                        ),
                      }));
                      return;
                    }
                    const newItem: MenuItem = {
                      id: `rec_${Date.now()}`,
                      name: payload.name,
                      sku: `RCP-${state.items.length + 1}`,
                      barcode: '',
                      category: payload.category,
                      station: payload.station,
                      stock_type: 'recipe',
                      unit: payload.unit,
                      sell_price: payload.sell_price,
                      stock: 0,
                      min_stock: 0,
                      batch_stock: 0,
                      avg_cost_per_unit: 0,
                      recipe: payload.recipe,
                      has_drink_modifiers: Boolean(payload.has_drink_modifiers),
                      ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
                      updatedAt: nowIso,
                    };
                    void syncDocWithStatus('items', newItem.id, newItem, `Resep "${newItem.name}"`);
                    setState((prev) => ({ ...prev, items: [newItem, ...prev.items] }));
                  },
                  onProduceBatch: (itemId, qty, note) => {
                    const target = state.items.find((i) => i.id === itemId);
                    if (!target || target.stock_type !== 'recipe') {
                      return { ok: false, error: 'Menu racikan tidak ditemukan.' };
                    }
                    const nextIngredients = state.ingredients.map((ig) => ({ ...ig }));
                    for (const comp of target.recipe) {
                      const ing = nextIngredients.find((x) => x.id === comp.ingredientId);
                      const need = comp.qty * qty;
                      if (!ing || ing.stock < need) {
                        return {
                          ok: false,
                          error: `Stok ${ing?.name || 'bahan'} tidak mencukupi.`,
                        };
                      }
                      ing.stock -= need;
                    }
                    const nowIso = new Date().toISOString();
                    nextIngredients.forEach((ig) =>
                      syncDoc('ingredients', ig.id, { ...ig, updatedAt: nowIso })
                    );
                    const updatedItem = {
                      ...target,
                      batch_stock: (target.batch_stock || 0) + qty,
                      updatedAt: nowIso,
                    };
                    void syncDocWithStatus(
                      'items',
                      itemId,
                      updatedItem,
                      `Produksi "${target.name}"`
                    );
                    setState((prev) => ({
                      ...prev,
                      ingredients: nextIngredients.map((ig) => ({ ...ig, updatedAt: nowIso })),
                      items: prev.items.map((it) => (it.id === itemId ? updatedItem : it)),
                      stockLogs: [
                        {
                          id: `sl_${Date.now()}`,
                          targetType: 'recipe',
                          targetId: target.id,
                          targetName: target.name,
                          unit: target.unit,
                          direction: 'in',
                          reason: 'production',
                          qtyChange: qty,
                          balanceAfter: (target.batch_stock || 0) + qty,
                          note: note || 'Produksi batch',
                          actor: 'Owner',
                          createdAt: nowIso,
                        },
                        ...prev.stockLogs,
                      ].slice(0, 500),
                    }));
                    return { ok: true };
                  },
                  onSaveBundleItem: (payload) => {
                    const nowIso = new Date().toISOString();
                    const normalTotal = payload.bundle_items.reduce((sum, b) => {
                      const child = state.items.find((x) => x.id === b.itemId);
                      return sum + (child ? child.sell_price * b.qty : 0);
                    }, 0);
                    const finalPrice =
                      payload.pricingMode === 'fixed'
                        ? payload.fixedPrice
                        : Math.round(normalTotal * (1 - payload.discountPct / 100));

                    if (payload.id) {
                      const current = stateRef.current.items.find((it) => it.id === payload.id);
                      const updated = current
                        ? {
                            ...current,
                            name: payload.name,
                            category: payload.category,
                            station: payload.station,
                            sell_price: finalPrice,
                            bundle_pricing_mode: payload.pricingMode,
                            bundle_discount_pct: payload.discountPct,
                            bundle_items: payload.bundle_items,
                            imageUrl: payload.imageUrl,
                            updatedAt: nowIso,
                          }
                        : null;
                      if (updated) {
                        void syncDocWithStatus(
                          'items',
                          updated.id,
                          updated,
                          `Bundling "${updated.name}"`
                        );
                      }
                      setState((prev) => ({
                        ...prev,
                        items: prev.items.map((it) =>
                          it.id === payload.id && updated ? updated : it
                        ),
                      }));
                      return;
                    }
                    const newBundle: MenuItem = {
                      id: `bnd_${Date.now()}`,
                      name: payload.name,
                      sku: `BND-${state.items.length + 1}`,
                      barcode: '',
                      category: payload.category,
                      station: payload.station,
                      stock_type: 'bundle',
                      unit: 'paket',
                      sell_price: finalPrice,
                      stock: 0,
                      min_stock: 0,
                      batch_stock: 0,
                      avg_cost_per_unit: 0,
                      recipe: [],
                      bundle_pricing_mode: payload.pricingMode,
                      bundle_discount_pct: payload.discountPct,
                      bundle_items: payload.bundle_items,
                      ...(payload.imageUrl ? { imageUrl: payload.imageUrl } : {}),
                      updatedAt: nowIso,
                    };
                    void syncDocWithStatus(
                      'items',
                      newBundle.id,
                      newBundle,
                      `Bundling "${newBundle.name}"`
                    );
                    setState((prev) => ({ ...prev, items: [newBundle, ...prev.items] }));
                  },
                  onSavePromo: (payload) => {
                    setState((prev) => {
                      if (payload.id) {
                        return {
                          ...prev,
                          promos: prev.promos.map((p) =>
                            p.id === payload.id ? { ...p, ...payload } : p
                          ),
                        };
                      }
                      return {
                        ...prev,
                        promos: [
                          {
                            id: `prm_${Date.now()}`,
                            createdAt: new Date().toISOString(),
                            ...payload,
                          },
                          ...prev.promos,
                        ],
                      };
                    });
                  },
                  onTogglePromo: (id) => {
                    setState((prev) => ({
                      ...prev,
                      promos: prev.promos.map((p) =>
                        p.id === id ? { ...p, active: !p.active } : p
                      ),
                    }));
                  },
                  onDeletePromo: (id) => {
                    setState((prev) => ({
                      ...prev,
                      promos: prev.promos.filter((p) => p.id !== id),
                    }));
                  },
                  onSubmitOpname: (entries) => {
                    const nowIso = new Date().toISOString();
                    setState((prev) => {
                      const nextIng = prev.ingredients.map((i) => ({ ...i }));
                      const nextItems = prev.items.map((i) => ({ ...i }));
                      const logs: StockLogEntry[] = [];

                      for (const e of entries) {
                        if (e.targetType === 'ingredient') {
                          const ing = nextIng.find((x) => x.id === e.targetId);
                          if (!ing) continue;
                          const diff = e.physicalStock - ing.stock;
                          ing.stock = e.physicalStock;
                          ing.updatedAt = nowIso;
                          syncDoc('ingredients', ing.id, ing);
                          logs.push({
                            id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            targetType: 'ingredient',
                            targetId: ing.id,
                            targetName: ing.name,
                            unit: ing.unit,
                            direction: diff >= 0 ? 'in' : 'out',
                            reason: 'opname',
                            qtyChange: diff,
                            balanceAfter: ing.stock,
                            note: e.note,
                            actor: 'Owner',
                            createdAt: nowIso,
                          });
                        } else {
                          const it = nextItems.find((x) => x.id === e.targetId);
                          if (!it) continue;
                          const diff = e.physicalStock - it.stock;
                          it.stock = e.physicalStock;
                          it.updatedAt = nowIso;
                          syncDoc('items', it.id, it);
                          logs.push({
                            id: `sl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            targetType: 'finished',
                            targetId: it.id,
                            targetName: it.name,
                            unit: it.unit,
                            direction: diff >= 0 ? 'in' : 'out',
                            reason: 'opname',
                            qtyChange: diff,
                            balanceAfter: it.stock,
                            note: e.note,
                            actor: 'Owner',
                            createdAt: nowIso,
                          });
                        }
                      }

                      return {
                        ...prev,
                        ingredients: nextIng,
                        items: nextItems,
                        stockLogs: [...logs, ...prev.stockLogs].slice(0, 500),
                      };
                    });
                    toast(`${entries.length} data opname dikirim ke Firestore.`);
                  },
                }}
              />
            )}
        </main>
      </div>

      {switchTargetStaff && (
        <RoleSwitchModal
          targetStaff={switchTargetStaff}
          onClose={() => setSwitchTargetStaffId(null)}
          onAuthenticated={(staff) => {
            setSwitchTargetStaffId(null);
            handleStaffAuthenticated(staff);
          }}
        />
      )}

      {priceEditorItemId && mode === 'owner' && (
        <PriceEditorModal
          item={state.items.find((i) => i.id === priceEditorItemId) || null}
          ingredients={state.ingredients}
          allItems={state.items}
          promos={state.promos}
          targetMarginPct={state.settings.targetMarginPct}
          onClose={() => setPriceEditorItemId(null)}
          onSave={(
            itemId,
            updates: {
              sell_price: number;
              channel_pricing: ChannelPricingMap;
              taxMode?: TaxMode;
            }
          ) => {
            const nowIso = new Date().toISOString();
            const current = stateRef.current.items.find((i) => i.id === itemId);
            if (current) {
              void syncDocWithStatus(
                'items',
                itemId,
                {
                  ...current,
                  sell_price: updates.sell_price,
                  channel_pricing: updates.channel_pricing,
                  taxMode: updates.taxMode,
                  updatedAt: nowIso,
                },
                `Harga "${current.name}"`
              );
            }
            setState((prev) => ({
              ...prev,
              items: prev.items.map((i) =>
                i.id === itemId
                  ? {
                      ...i,
                      sell_price: updates.sell_price,
                      channel_pricing: updates.channel_pricing,
                      taxMode: updates.taxMode,
                      updatedAt: nowIso,
                    }
                  : i
              ),
            }));
            setPriceEditorItemId(null);
          }}
        />
      )}

      {pinRequest && (
        <PinModal
          open={true}
          title={pinRequest.title}
          description={pinRequest.description}
          onCancel={() => setPinRequest(null)}
          onFailedAttempt={() => {}}
          onSuccess={() => {
            const cb = pinRequest.onAuthorized;
            setPinRequest(null);
            cb();
          }}
        />
      )}

      <ThermalPrintModal
        open={Boolean(printTx)}
        transaction={printTx}
        settings={state.settings as OutletSettings}
        allItems={state.items}
        initialStation={printStation}
        onClose={() => setPrintTx(null)}
      />

      {toastMsg && (
        <div className="fixed bottom-4 right-4 z-50 rounded-xl bg-[#141715] text-white px-4 py-2.5 text-xs font-semibold shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
