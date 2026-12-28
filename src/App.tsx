import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Menu, Lock, LockOpen } from 'lucide-react';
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
import { clearOfflineQueue, getOfflineQueue, loadAppState, saveAppState } from './lib/db';
import { flushOfflineQueue, queueTenantMutation } from './lib/firebase';
import {
  subscribeTakeItLabOrders,
  confirmTakeItLabOrderAndStamp,
  type TakeItLabOrder,
} from './lib/takeItLabBridge';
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
import { ManagementViews } from './components/ManagementViews';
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
  pos: 'Transaksi Penjualan',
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
  finance: 'Keuangan & Cash Drawer',
  shift: 'Shift & Rekonsiliasi',
  reports: 'Laporan Lengkap',
  settings: 'Pengaturan',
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
  const [toastMsg, setToastMsg] = useState('');
  const [autoLockSecondsLeft, setAutoLockSecondsLeft] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;

  const effectiveTenantId = useMemo(() => {
    if (urlBrand) return BRAND_TENANTS[urlBrand].tenantId;
    return state.settings.tenantId || BRAND_TENANTS['kasir-in'].tenantId;
  }, [urlBrand, state.settings.tenantId]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 2600);
  }, []);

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

  const isPreviewLocked = !sessionStaff && mode !== 'owner';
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
        toast(
          res.stampedNow
            ? `Order ${order.kodePesanan || order.id} selesai & stamp dicatat.`
            : `Order ${order.kodePesanan || order.id} selesai.`
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Gagal konfirmasi order TAKE IT LAB.');
      } finally {
        setTilConfirmingId(null);
      }
    },
    [tilConfirmingId, sessionStaff?.name, activeStaff?.name, state.settings.cashierName, tilConfig, toast]
  );

  const refreshQueueCount = useCallback(async () => {
    const q = await getOfflineQueue();
    setPendingSyncCount(q.filter((e) => !e.synced).length);
  }, []);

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

  const handleNavigate = useCallback(
    (route: SidebarRoute) => {
      if (isPreviewLocked) return;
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
    [isPreviewLocked, mode, sessionStaff, activeStaff, toast]
  );

  const handleLockOrUnlockOwner = useCallback(() => {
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
        auditLogs: appendAudit(prev, 'owner_lock', 'Owner', 'Mengunci sesi Owner secara manual.'),
      }));
      toast('Mode Owner dikunci.');
    } else {
      requestOwnerUnlock('mgmt_items');
    }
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
      collection: 'transactions',
      operation: 'create',
      role: mode,
      docId: tx.id,
      payload: tx,
    }).then(() => refreshQueueCount());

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

          return {
            ...prev,
            items: nextItems,
            ingredients: nextIngredients,
            stockLogs: [...logs, ...prev.stockLogs].slice(0, 500),
            transactions: prev.transactions.map((t) =>
              t.id === tx.id
                ? { ...t, status: 'voided', voidReason: reason, voidedAt: nowIso }
                : t
            ),
            auditLogs: appendAudit(
              prev,
              'void_transaction',
              'Owner',
              `Void ${tx.orderNo} (${formatRupiah(tx.total)}). Alasan: ${reason}`
            ),
          };
        });
        toast(`Transaksi ${tx.orderNo} di-void.`);
      },
    });
  };

  return (
    <div className="min-h-screen flex bg-[#F6F7F5] text-[#141715]">
      {!isPreviewLocked && (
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
          onLockOrUnlockOwner={handleLockOrUnlockOwner}
          onStaffLogout={handleStaffLogout}
        />
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur border-b border-[#E4E6E2] px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {!isPreviewLocked && (
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Buka menu navigasi"
                className="lg:hidden w-10 h-10 rounded-xl border border-[#E4E6E2] flex items-center justify-center text-[#141715] cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-bold text-[#141715] truncate">
                  {ROUTE_TITLES[activeRoute]}
                </h1>
                {isPreviewLocked && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F2F4F1] text-[#565E59] border border-[#E4E6E2]">
                    PREVIEW
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#565E59] truncate">
                {state.settings.outletName} ·{' '}
                {isPreviewLocked
                  ? 'Read-Only Preview Terkunci'
                  : activeShift
                    ? `Shift aktif: ${activeShift.cashierName}`
                    : 'Belum ada shift aktif'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {mode === 'owner' && autoLockSecondsLeft !== null && (
              <span className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-[#FEF3C7] text-[#92400E] text-[11px] font-mono font-bold tabular-nums">
                Auto-lock {formatCountdown(autoLockSecondsLeft)}
              </span>
            )}
            <button
              type="button"
              onClick={handleLockOrUnlockOwner}
              className={`h-9 px-3 rounded-xl text-[12px] font-bold flex items-center gap-1.5 border cursor-pointer ${
                mode === 'owner'
                  ? 'bg-[#141715] text-white border-[#141715]'
                  : 'bg-white text-[#141715] border-[#D4D8D1] hover:bg-[#F2F4F1]'
              }`}
            >
              {mode === 'owner' ? (
                <>
                  <LockOpen className="w-3.5 h-3.5" />
                  <span>Owner</span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Owner</span>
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
              mode={mode}
              activeTab={cashierTab}
              onTabChange={setCashierTab}
              channel={channel}
              onChannelChange={handleChannelChange}
              cart={cart}
              tableLabel={tableLabel}
              onTableLabelChange={setTableLabel}
              discount={discount}
              onDiscountChange={setDiscount}
              activeShift={activeShift}
              activeStaff={activeStaff}
              onAddToCart={handleAddToCart}
              onUpdateCartQty={handleUpdateCartQty}
              onReplaceCartItem={handleReplaceCartItem}
              onClearCart={() => {
                setCart([]);
                setDiscount(0);
              }}
              onHoldBill={handleHoldBill}
              onRecallBill={handleRecallBill}
              onDeleteHeldBill={(id) =>
                setState((prev) => ({
                  ...prev,
                  heldBills: prev.heldBills.filter((b) => b.id !== id),
                }))
              }
              onCheckout={handleCheckout}
              onRequestVoid={handleRequestVoid}
              onOpenPrint={(tx, station) => {
                setPrintTx(tx);
                setPrintStation(station);
              }}
              onOpenPriceEditor={(itemId) => {
                if (mode === 'owner') {
                  setPriceEditorItemId(itemId);
                } else {
                  requestOwnerUnlock('pos');
                }
              }}
              onOpenShift={() => handleNavigate('shift')}
              onToast={toast}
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
                setState(() => ({
                  ...res.nextState,
                  supplierPurchases: [
                    {
                      id: `pur_${Date.now()}`,
                      supplierName: payload.supplierName,
                      targetType: payload.targetType,
                      targetId: target.id,
                      targetName: target.name,
                      unit: target.unit,
                      inputQty: payload.qty,
                      inputUnit: payload.inputUnit || target.unit,
                      qty: baseQty,
                      unitPrice: unitPricePerBase,
                      totalCost: payload.qty * payload.unitPrice,
                      receiptImage: payload.receiptImage,
                      staffName: payload.staffName,
                      note: payload.note,
                      actor: activeShift?.cashierName || state.settings.cashierName,
                      createdAt: nowIso,
                    },
                    ...res.nextState.supplierPurchases,
                  ],
                  financeEntries: payload.recordFinance
                    ? [
                        {
                          id: `fin_${Date.now()}`,
                          type: 'expense',
                          amount: payload.qty * payload.unitPrice,
                          category: 'Pembelian Supplier',
                          note: `${payload.supplierName} · ${target.name}`,
                          receiptImage: payload.receiptImage,
                          staffName: payload.staffName,
                          includeInCashDrawer: Boolean(activeShift && payload.includeInCashDrawer),
                          shiftId: activeShift?.id,
                          actor: activeShift?.cashierName || state.settings.cashierName,
                          createdAt: nowIso,
                        },
                        ...res.nextState.financeEntries,
                      ]
                    : res.nextState.financeEntries,
                }));
              }}
              onAddFinanceEntry={(payload) => {
                const nowIso = new Date().toISOString();
                const entryId = `fin_${Date.now()}`;
                setState((prev) => ({
                  ...prev,
                  financeEntries: [
                    {
                      id: entryId,
                      type: payload.type,
                      amount: payload.amount,
                      category: payload.category,
                      note: payload.note,
                      receiptImage: payload.receiptImage,
                      staffName: payload.staffName,
                      includeInCashDrawer: payload.includeInCashDrawer,
                      shiftId: activeShift?.id,
                      actor: activeShift?.cashierName || state.settings.cashierName,
                      createdAt: nowIso,
                    },
                    ...prev.financeEntries,
                  ],
                  cashMovements:
                    payload.includeInCashDrawer && activeShift
                      ? [
                          {
                            id: `cm_${Date.now()}`,
                            shiftId: activeShift.id,
                            type: payload.type === 'income' ? 'in' : 'out',
                            amount: payload.amount,
                            reason: payload.category,
                            note: payload.note,
                            actor: activeShift.cashierName,
                            createdAt: nowIso,
                          },
                          ...prev.cashMovements,
                        ]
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
                const res = await flushOfflineQueue();
                await refreshQueueCount();
                return res.flushed;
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
              onOpenPrint={(tx, station) => {
                setPrintTx(tx);
                setPrintStation(station);
              }}
              onToast={toast}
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
                handlers={{
                  onOpenPriceEditor: (itemId) => setPriceEditorItemId(itemId),
                  onAddIngredient: (payload) => {
                    const nowIso = new Date().toISOString();
                    setState((prev) => ({
                      ...prev,
                      ingredients: [
                        {
                          id: `ing_${Date.now()}`,
                          sku: `BHN-${prev.ingredients.length + 1}`,
                          ...payload,
                          updatedAt: nowIso,
                        },
                        ...prev.ingredients,
                      ],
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
                    if (res.ok) setState(res.nextState);
                  },
                  onUpdateIngredientMinStock: (id, minStock) => {
                    setState((prev) => ({
                      ...prev,
                      ingredients: prev.ingredients.map((i) =>
                        i.id === id ? { ...i, min_stock: minStock } : i
                      ),
                    }));
                  },
                  onDeleteIngredient: (id) => {
                    setState((prev) => ({
                      ...prev,
                      ingredients: prev.ingredients.filter((i) => i.id !== id),
                    }));
                  },
                  onSaveFinishedItem: (payload) => {
                    const nowIso = new Date().toISOString();
                    setState((prev) => {
                      if (payload.id) {
                        return {
                          ...prev,
                          items: prev.items.map((it) =>
                            it.id === payload.id
                              ? { ...it, ...payload, updatedAt: nowIso }
                              : it
                          ),
                        };
                      }
                      const newItem: MenuItem = {
                        id: `item_${Date.now()}`,
                        name: payload.name,
                        sku: payload.sku,
                        barcode: payload.barcode,
                        category: payload.category,
                        station: payload.station,
                        stock_type: 'finished',
                        unit: payload.unit,
                        sell_price: payload.sell_price,
                        taxMode: payload.taxMode,
                        stock: payload.stock,
                        min_stock: payload.min_stock,
                        batch_stock: 0,
                        avg_cost_per_unit: payload.avg_cost_per_unit,
                        recipe: [],
                        has_drink_modifiers: payload.has_drink_modifiers,
                        imageUrl: payload.imageUrl,
                        updatedAt: nowIso,
                      };
                      return { ...prev, items: [newItem, ...prev.items] };
                    });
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
                    if (res.ok) setState(res.nextState);
                  },
                  onUpdateItemMinStock: (id, minStock) => {
                    setState((prev) => ({
                      ...prev,
                      items: prev.items.map((i) =>
                        i.id === id ? { ...i, min_stock: minStock } : i
                      ),
                    }));
                  },
                  onDeleteItem: (id) => {
                    setState((prev) => ({
                      ...prev,
                      items: prev.items.filter((i) => i.id !== id),
                    }));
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
                    setState((prev) => {
                      if (payload.id) {
                        return {
                          ...prev,
                          items: prev.items.map((it) =>
                            it.id === payload.id ? { ...it, ...payload, updatedAt: nowIso } : it
                          ),
                        };
                      }
                      const newItem: MenuItem = {
                        id: `rec_${Date.now()}`,
                        name: payload.name,
                        sku: `RCP-${prev.items.length + 1}`,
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
                        has_drink_modifiers: payload.has_drink_modifiers,
                        imageUrl: payload.imageUrl,
                        updatedAt: nowIso,
                      };
                      return { ...prev, items: [newItem, ...prev.items] };
                    });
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
                    setState((prev) => ({
                      ...prev,
                      ingredients: nextIngredients,
                      items: prev.items.map((it) =>
                        it.id === itemId
                          ? { ...it, batch_stock: (it.batch_stock || 0) + qty, updatedAt: nowIso }
                          : it
                      ),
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

                    setState((prev) => {
                      if (payload.id) {
                        return {
                          ...prev,
                          items: prev.items.map((it) =>
                            it.id === payload.id
                              ? {
                                  ...it,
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
                              : it
                          ),
                        };
                      }
                      const newBundle: MenuItem = {
                        id: `bnd_${Date.now()}`,
                        name: payload.name,
                        sku: `BND-${prev.items.length + 1}`,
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
                        imageUrl: payload.imageUrl,
                        updatedAt: nowIso,
                      };
                      return { ...prev, items: [newBundle, ...prev.items] };
                    });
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
                  },
                }}
              />
            )}
        </main>
      </div>

      {isPreviewLocked && (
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
      )}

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
            setState((prev) => ({
              ...prev,
              items: prev.items.map((i) =>
                i.id === itemId
                  ? {
                      ...i,
                      sell_price: updates.sell_price,
                      channel_pricing: updates.channel_pricing,
                      taxMode: updates.taxMode,
                      updatedAt: new Date().toISOString(),
                    }
                  : i
              ),
            }));
            setPriceEditorItemId(null);
            toast('Harga menu diperbarui.');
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
```[cite: 9]

---

## File 2: `.github/workflows/build-apk.yml`

```yaml
name: Build Android APK (WebView Direct)

on:
  workflow_dispatch:
    inputs:
      app_name:
        description: 'Nama aplikasi di layar HP'
        required: true
        default: 'Kasir-In'
      package_id:
        description: 'Package ID Android'
        required: true
        default: 'io.github.izzuddinmoh_sudo.kasir_in_pwa'
      brand:
        description: 'Brand/tenant awal (irama-kopi, takeitlab, kasir-in, atau kosong)'
        required: false
        default: 'irama-kopi'

permissions:
  contents: read

concurrency:
  group: build-apk-${{ github.ref }}
  cancel-in-progress: true

jobs:
  build-apk:
    runs-on: ubuntu-latest
    timeout-minutes: 35
    env:
      KEYSTORE_PASS: kasir123
      KEY_ALIAS: kasir
      ANDROID_SDK_ROOT: /home/runner/android-sdk
      ANDROID_HOME: /home/runner/android-sdk
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup Java 17
        uses: actions/setup-java@v5
        with:
          distribution: temurin
          java-version: 17

      - name: Cache SDK & Gradle
        uses: actions/cache@v4
        with:
          path: |
            ~/.gradle/caches
            ~/.gradle/wrapper
            /home/runner/android-sdk
          key: webview-gradle-v6-${{ runner.os }}-${{ hashFiles('.github/workflows/build-apk.yml') }}

      - name: Install Android SDK (35)
        run: |
          set -euo pipefail
          mkdir -p "$ANDROID_SDK_ROOT/cmdline-tools"
          if [ ! -x "$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" ]; then
            curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -o /tmp/cmdtools.zip
            unzip -q /tmp/cmdtools.zip -d /tmp/cmdtools
            rm -rf "$ANDROID_SDK_ROOT/cmdline-tools/latest"
            mv /tmp/cmdtools/cmdline-tools "$ANDROID_SDK_ROOT/cmdline-tools/latest"
          fi
          yes | "$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_SDK_ROOT" --licenses >/dev/null 2>&1 || true
          "$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_SDK_ROOT" \
            "platform-tools" "platforms;android-35" "build-tools;35.0.0"

      - name: Build signed release APK
        run: |
          set -euo pipefail
          APP_NAME="${{ github.event.inputs.app_name || 'Kasir-In' }}"
          PKG_ID="${{ github.event.inputs.package_id || 'io.github.izzuddinmoh_sudo.kasir_in_pwa' }}"
          BRAND="${{ github.event.inputs.brand || '' }}"
          BASE_URL="https://izzuddinmoh-sudo.github.io/kasir-in-pwa/"
          if [ -n "$BRAND" ]; then
            URL="${BASE_URL}?brand=${BRAND}"
          else
            URL="$BASE_URL"
          fi
          PKG_PATH="$(echo "$PKG_ID" | tr '.' '/')"

          rm -rf twa-app apk-out
          mkdir -p "twa-app/app/src/main/java/$PKG_PATH" "twa-app/app/src/main/res/values"
          cd twa-app

          cat <<EOF > settings.gradle
          rootProject.name = 'KasirInApp'
          include ':app'
          EOF

          cat <<EOF > build.gradle
          buildscript {
            repositories { google(); mavenCentral() }
            dependencies { classpath 'com.android.tools.build:gradle:8.5.2' }
          }
          allprojects {
            repositories { google(); mavenCentral() }
          }
          EOF

          cat <<EOF > gradle.properties
          org.gradle.jvmargs=-Xmx2048m
          android.useAndroidX=true
          EOF

          cat <<EOF > local.properties
          sdk.dir=$ANDROID_SDK_ROOT
          EOF

          cat <<EOF > app/build.gradle
          plugins { id 'com.android.application' }
          android {
            namespace '$PKG_ID'
            compileSdk 35
            defaultConfig {
              applicationId '$PKG_ID'
              minSdk 21
              targetSdk 35
              versionCode 7
              versionName '1.0.6'
            }
            signingConfigs {
              release {
                storeFile file('../android.keystore')
                storePassword '$KEYSTORE_PASS'
                keyAlias '$KEY_ALIAS'
                keyPassword '$KEYSTORE_PASS'
              }
            }
            buildTypes {
              release {
                signingConfig signingConfigs.release
                minifyEnabled false
              }
            }
          }
          EOF

          cat <<EOF > app/src/main/res/values/strings.xml
          <resources>
            <string name="app_name">$APP_NAME</string>
          </resources>
          EOF

          ICON_SRC=""
          for f in ../public/pwa-512x512.png ../public/pwa-192x192.png ../public/android-chrome-512x512.png ../src/assets/pwa-512x512.png; do
            if [ -f "$f" ]; then
              ICON_SRC="$f"
              break
            fi
          done

          if [ -z "$ICON_SRC" ]; then
            curl -fsSL "https://izzuddinmoh-sudo.github.io/kasir-in-pwa/pwa-512x512.png" -o /tmp/icon-src.png || true
            if [ -s /tmp/icon-src.png ]; then
              ICON_SRC="/tmp/icon-src.png"
            fi
          fi

          for d in mipmap-mdpi mipmap-hdpi mipmap-xhdpi mipmap-xxhdpi mipmap-xxxhdpi; do
            mkdir -p "app/src/main/res/$d"
            if [ -n "$ICON_SRC" ] && [ -f "$ICON_SRC" ]; then
              cp -f "$ICON_SRC" "app/src/main/res/$d/ic_launcher.png"
              cp -f "$ICON_SRC" "app/src/main/res/$d/ic_launcher_round.png"
            fi
          done

          cat <<'EOF' > "app/src/main/java/$PKG_PATH/MainActivity.java"
          package __PKG_ID__;

          import android.app.Activity;
          import android.content.Intent;
          import android.graphics.Color;
          import android.net.Uri;
          import android.os.Bundle;
          import android.view.Gravity;
          import android.view.View;
          import android.view.ViewGroup;
          import android.webkit.CookieManager;
          import android.webkit.ValueCallback;
          import android.webkit.WebChromeClient;
          import android.webkit.WebResourceError;
          import android.webkit.WebResourceRequest;
          import android.webkit.WebSettings;
          import android.webkit.WebView;
          import android.webkit.WebViewClient;
          import android.widget.FrameLayout;
          import android.widget.ProgressBar;

          public class MainActivity extends Activity {
            private static final String TARGET_URL = "__TARGET_URL__";
            private static final int FILE_CHOOSER_REQUEST = 1001;

            private WebView webView;
            private ProgressBar progressBar;
            private ValueCallback<Uri[]> filePathCallback;
            private boolean hadError = false;

            @Override
            protected void onCreate(Bundle savedInstanceState) {
              super.onCreate(savedInstanceState);

              FrameLayout root = new FrameLayout(this);
              root.setBackgroundColor(Color.parseColor("#0f172a"));

              webView = new WebView(this);
              webView.setBackgroundColor(Color.parseColor("#0f172a"));
              root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
              ));

              progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
              progressBar.setMax(100);
              FrameLayout.LayoutParams pbParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                12,
                Gravity.TOP
              );
              root.addView(progressBar, pbParams);

              setContentView(root);

              CookieManager cm = CookieManager.getInstance();
              cm.setAcceptCookie(true);
              cm.setAcceptThirdPartyCookies(webView, true);

              WebSettings s = webView.getSettings();
              s.setJavaScriptEnabled(true);
              s.setDomStorageEnabled(true);
              s.setDatabaseEnabled(true);
              s.setAllowFileAccess(true);
              s.setAllowContentAccess(true);
              s.setLoadWithOverviewMode(true);
              s.setUseWideViewPort(true);
              s.setMediaPlaybackRequiresUserGesture(false);
              s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

              webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                  Uri uri = request != null ? request.getUrl() : null;
                  if (uri == null) return false;

                  String scheme = uri.getScheme();
                  if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    return false;
                  }

                  try {
                    Intent intent;
                    if ("intent".equalsIgnoreCase(scheme)) {
                      intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                    } else {
                      intent = new Intent(Intent.ACTION_VIEW, uri);
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                  } catch (Exception ignored) {
                  }
                  return true;
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                  super.onPageFinished(view, url);
                  if (!hadError) {
                    progressBar.setVisibility(View.GONE);
                  }
                }

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                  if (request == null || !request.isForMainFrame()) return;
                  if (error != null && error.getErrorCode() == WebViewClient.ERROR_UNSUPPORTED_SCHEME) {
                    return;
                  }
                  hadError = true;
                  progressBar.setVisibility(View.GONE);
                  String desc = error != null && error.getDescription() != null
                    ? error.getDescription().toString()
                    : "Koneksi terputus";
                  String errHtml = "<html><body style='background:#0f172a;color:#f8fafc;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;padding:24px;text-align:center;'>"
                    + "<h3>Gagal memuat aplikasi</h3>"
                    + "<p style='color:#94a3b8;font-size:14px;'>" + desc + "</p>"
                    + "<button onclick=\"location.href='" + TARGET_URL + "'\" style='margin-top:16px;padding:12px 24px;border:0;border-radius:8px;background:#38bdf8;color:#0f172a;font-weight:bold;'>Coba Lagi</button>"
                    + "</body></html>";
                  view.loadDataWithBaseURL(TARGET_URL, errHtml, "text/html", "UTF-8", null);
                }
              });

              webView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onProgressChanged(WebView view, int newProgress) {
                  progressBar.setVisibility(newProgress < 100 ? View.VISIBLE : View.GONE);
                  progressBar.setProgress(newProgress);
                }

                @Override
                public boolean onShowFileChooser(
                  WebView webView,
                  ValueCallback<Uri[]> filePathCallback,
                  FileChooserParams fileChooserParams
                ) {
                  if (MainActivity.this.filePathCallback != null) {
                    MainActivity.this.filePathCallback.onReceiveValue(null);
                  }
                  MainActivity.this.filePathCallback = filePathCallback;

                  Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                  intent.addCategory(Intent.CATEGORY_OPENABLE);
                  intent.setType("image/*");

                  if (fileChooserParams != null && fileChooserParams.getAcceptTypes() != null && fileChooserParams.getAcceptTypes().length > 0) {
                    String firstAccept = fileChooserParams.getAcceptTypes()[0];
                    if (firstAccept != null && !firstAccept.isEmpty() && !firstAccept.equals("*/*")) {
                      intent.setType(firstAccept);
                    }
                  }

                  Intent chooser = Intent.createChooser(intent, "Pilih Logo");
                  try {
                    startActivityForResult(chooser, FILE_CHOOSER_REQUEST);
                  } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                  }
                  return true;
                }
              });

              hadError = false;
              webView.loadUrl(TARGET_URL);
            }

            @Override
            protected void onActivityResult(int requestCode, int resultCode, Intent data) {
              super.onActivityResult(requestCode, resultCode, data);
              if (requestCode != FILE_CHOOSER_REQUEST) return;

              if (filePathCallback == null) return;
              Uri[] results = null;
              if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                  int count = data.getClipData().getItemCount();
                  results = new Uri[count];
                  for (int i = 0; i < count; i++) {
                    results[i] = data.getClipData().getItemAt(i).getUri();
                  }
                } else if (data.getData() != null) {
                  results = new Uri[] { data.getData() };
                }
              }
              filePathCallback.onReceiveValue(results);
              filePathCallback = null;
            }

            @Override
            public void onBackPressed() {
              if (webView != null && webView.canGoBack()) {
                webView.goBack();
              } else {
                super.onBackPressed();
              }
            }
          }
          EOF

          sed -i "s|__PKG_ID__|$PKG_ID|g; s|__TARGET_URL__|$URL|g" "app/src/main/java/$PKG_PATH/MainActivity.java"

          cat <<EOF > app/src/main/AndroidManifest.xml
          <manifest xmlns:android="http://schemas.android.com/apk/res/android">
            <uses-permission android:name="android.permission.INTERNET"/>
            <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>
            <application
              android:label="@string/app_name"
              android:icon="@mipmap/ic_launcher"
              android:roundIcon="@mipmap/ic_launcher_round"
              android:usesCleartextTraffic="true"
              android:theme="@android:style/Theme.DeviceDefault.NoActionBar">
              <activity
                android:name=".MainActivity"
                android:exported="true"
                android:configChanges="orientation|screenSize|keyboardHidden">
                <intent-filter>
                  <action android:name="android.intent.action.MAIN"/>
                  <category android:name="android.intent.category.LAUNCHER"/>
                </intent-filter>
              </activity>
            </application>
          </manifest>
          EOF

          keytool -genkeypair -v \
            -keystore ./android.keystore \
            -alias "$KEY_ALIAS" \
            -keyalg RSA -keysize 2048 -validity 10000 \
            -storepass "$KEYSTORE_PASS" -keypass "$KEYSTORE_PASS" \
            -dname "CN=DinAbi, OU=Dev, O=KasirIn, L=Pamekasan, S=EastJava, C=ID"

          curl -fsSL https://services.gradle.org/distributions/gradle-8.7-bin.zip -o /tmp/gradle.zip
          unzip -q /tmp/gradle.zip -d /tmp/gradle-bin
          /tmp/gradle-bin/gradle-8.7/bin/gradle assembleRelease --no-daemon

          mkdir -p ../apk-out
          find app/build/outputs/apk -name "*.apk" -exec cp -v {} ../apk-out/ \;
          ls -la ../apk-out/

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: kasir-in-pwa-apk
          path: apk-out/*.apk
          if-no-files-found: error
          
