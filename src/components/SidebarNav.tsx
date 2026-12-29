import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Coins,
  FileBarChart2,
  Handshake,
  Layers,
  Lock,
  LogOut,
  Package,
  Percent,
  Settings,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Tags,
  UserCheck,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import type { SidebarRoute, UserMode } from '../lib/types';

interface SidebarNavProps {
  activeRoute: SidebarRoute;
  mode: UserMode;
  outletName: string;
  logoDataUrl?: string;
  cashierName: string;
  staffRoleLabel?: string;
  allowedRoutes?: SidebarRoute[];
  autoLockLabel?: string | null;
  criticalStockCount?: number;
  shiftReviewCount?: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (route: SidebarRoute) => void;
  onBlockedNavigate?: (label: string) => void;
  onLockOrUnlockOwner: () => void;
  onStaffLogout: () => void;
  onExitApp?: () => void;
}

const OWNER_ONLY_ROUTES = new Set<SidebarRoute>([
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

interface NavItemDef {
  route: SidebarRoute;
  label: string;
  icon: typeof ShoppingCart;
  badge?: number;
}

const MANAGEMENT_ITEMS: NavItemDef[] = [
  { route: 'mgmt_items', label: 'Barang / Jasa', icon: Package },
  { route: 'mgmt_categories', label: 'Kategori Menu', icon: Tags },
  { route: 'mgmt_stock', label: 'Stok Bahan Baku', icon: Layers },
  { route: 'mgmt_opname', label: 'Stok Opname', icon: ClipboardCheck },
  { route: 'mgmt_recipes', label: 'Resep', icon: UtensilsCrossed },
  { route: 'mgmt_bundles', label: 'Bundling Menu', icon: ShoppingBag },
  { route: 'mgmt_promos', label: 'Promo Persentase', icon: Percent },
];

type GroupKey = 'management' | 'finance' | 'settings';

export function SidebarNav({
  activeRoute,
  mode,
  outletName,
  logoDataUrl,
  cashierName,
  staffRoleLabel,
  allowedRoutes,
  autoLockLabel,
  criticalStockCount = 0,
  shiftReviewCount = 0,
  mobileOpen,
  onCloseMobile,
  onNavigate,
  onBlockedNavigate,
  onLockOrUnlockOwner,
  onStaffLogout,
  onExitApp,
}: SidebarNavProps) {
  const [openGroups, setOpenGroups] = useState<Record<GroupKey, boolean>>({
    management: false,
    finance: false,
    settings: false,
  });

  const activeGroup = useMemo<GroupKey | null>(() => {
    if (MANAGEMENT_ITEMS.some((i) => i.route === activeRoute)) return 'management';
    if (activeRoute === 'finance' || activeRoute === 'shift' || activeRoute === 'reports') {
      return 'finance';
    }
    if (activeRoute === 'settings' || activeRoute === 'mgmt_staff') return 'settings';
    return null;
  }, [activeRoute]);

  useEffect(() => {
    if (!activeGroup) return;
    setOpenGroups({
      management: activeGroup === 'management',
      finance: activeGroup === 'finance',
      settings: activeGroup === 'settings',
    });
  }, [activeGroup]);

  const toggleGroup = (key: GroupKey) => {
    setOpenGroups((prev) => ({
      management: key === 'management' ? !prev.management : false,
      finance: key === 'finance' ? !prev.finance : false,
      settings: key === 'settings' ? !prev.settings : false,
    }));
  };

  const isRouteAllowed = (route: SidebarRoute) => {
    if (mode === 'owner') return true;
    if (allowedRoutes && allowedRoutes.length > 0) {
      return allowedRoutes.includes(route);
    }
    return !OWNER_ONLY_ROUTES.has(route);
  };

  const renderItem = (def: NavItemDef, indent = false) => {
    const Icon = def.icon;
    const active = activeRoute === def.route;
    const allowed = isRouteAllowed(def.route);
    const badge =
      def.route === 'mgmt_stock'
        ? criticalStockCount
        : def.route === 'shift'
          ? shiftReviewCount
          : def.badge || 0;

    return (
      <button
        key={def.route}
        type="button"
        onClick={() => {
          if (!allowed) {
            onBlockedNavigate?.(def.label);
            return;
          }
          onNavigate(def.route);
        }}
        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-semibold transition cursor-pointer ${
          indent ? 'pl-9' : ''
        } ${
          active
            ? 'bg-[#1B4332] text-white shadow-sm'
            : allowed
              ? 'text-[#1F2937] hover:bg-[#F2F4F1]'
              : 'text-[#9CA3AF] hover:bg-[#F9FAFB]'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Icon className="w-4 h-4 shrink-0" />
          <span className="truncate">{def.label}</span>
        </span>
        {badge > 0 && (
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
              active ? 'bg-white/20 text-white' : 'bg-[#FEE2E2] text-[#991B1B]'
            }`}
          >
            {badge}
          </span>
        )}
      </button>
    );
  };

  const renderGroupHeader = (
    key: GroupKey,
    label: string,
    Icon: typeof Layers,
    groupBadge = 0
  ) => {
    const expanded = openGroups[key];
    return (
      <button
        type="button"
        onClick={() => toggleGroup(key)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[12px] font-bold uppercase tracking-wider text-[#565E59] hover:bg-[#F2F4F1] cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Icon className="w-4 h-4 shrink-0" />
          <span className="truncate">{label}</span>
          {!expanded && groupBadge > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums bg-[#FEE2E2] text-[#991B1B]">
              {groupBadge}
            </span>
          )}
        </span>
        {expanded ? (
          <ChevronDown className="w-4 h-4 shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 shrink-0" />
        )}
      </button>
    );
  };

  const initials = (outletName || 'KI')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  const content = (
    <aside className="w-64 sm:w-72 max-w-[82vw] h-full bg-white border-r border-[#E4E6E2] flex flex-col">
      {/* Header Brand */}
      <div className="p-4 border-b border-[#E4E6E2] flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          {logoDataUrl ? (
            <img
              src={logoDataUrl}
              alt={outletName}
              className="w-10 h-10 rounded-xl object-cover border border-[#E4E6E2] shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-[#1B4332] text-white font-bold text-sm flex items-center justify-center shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-[14px] font-bold text-[#141715] truncate">{outletName}</div>
            <div className="text-[11px] text-[#565E59] truncate">
              {mode === 'owner'
                ? `Mode Owner${autoLockLabel ? ` · ${autoLockLabel}` : ''}`
                : `${staffRoleLabel || 'Kasir'} · ${cashierName}`}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Tutup menu"
          className="lg:hidden w-9 h-9 rounded-xl border border-[#E4E6E2] flex items-center justify-center text-[#374151] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigasi Utama & Submenu */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-1.5">
        {renderItem({ route: 'pos', label: 'Beranda · Kasir', icon: ShoppingCart })}
        {renderItem({ route: 'purchases', label: 'Pembelian Supplier', icon: Coins })}
        {renderItem({ route: 'consignment', label: 'Titip Barang', icon: Handshake })}

        {/* Grup Manajemen */}
        <div className="pt-2 space-y-1">
          {renderGroupHeader('management', 'Manajemen', Layers, criticalStockCount)}
          {openGroups.management && (
            <div className="space-y-0.5">
              {MANAGEMENT_ITEMS.map((item) => renderItem(item, true))}
            </div>
          )}
        </div>

        {/* Grup Keuangan */}
        <div className="pt-2 space-y-1">
          {renderGroupHeader('finance', 'Keuangan', Wallet, shiftReviewCount)}
          {openGroups.finance && (
            <div className="space-y-0.5">
              {renderItem({ route: 'finance', label: 'Cash Drawer & Mutasi', icon: Wallet }, true)}
              {renderItem({ route: 'shift', label: 'Shift & Rekonsiliasi', icon: Clock }, true)}
              {renderItem({ route: 'reports', label: 'Laporan Lengkap', icon: FileBarChart2 }, true)}
            </div>
          )}
        </div>

        {/* Grup Pengaturan */}
        <div className="pt-2 space-y-1">
          {renderGroupHeader('settings', 'Pengaturan', Settings)}
          {openGroups.settings && (
            <div className="space-y-0.5">
              {renderItem(
                { route: 'settings', label: 'Outlet, Printer & Sync', icon: Settings },
                true
              )}
              {renderItem({ route: 'mgmt_staff', label: 'Staf & Hak Akses', icon: Shield }, true)}
            </div>
          )}
        </div>
      </nav>

      {/* Footer Sesi & Keluar */}
      <div className="p-3 border-t border-[#E4E6E2] space-y-2 bg-[#FAFAFA]">
        {mode === 'owner' ? (
          <button
            type="button"
            onClick={onLockOrUnlockOwner}
            className="w-full h-9 rounded-xl border border-[#D4D8D1] bg-white text-[#141715] text-[12px] font-semibold flex items-center justify-center gap-2 hover:bg-[#F2F4F1] cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            <span>Kunci Mode Owner</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStaffLogout}
            className="w-full h-9 rounded-xl border border-[#D4D8D1] bg-white text-[#141715] text-[12px] font-semibold flex items-center justify-center gap-2 hover:bg-[#F2F4F1] cursor-pointer"
          >
            <UserCheck className="w-4 h-4" />
            <span>Ganti Peran / Login Staf</span>
          </button>
        )}
        <button
          type="button"
          onClick={onExitApp || onStaffLogout}
          className="w-full h-9 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] text-[12px] font-bold flex items-center justify-center gap-2 hover:bg-[#FEE2E2] cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Keluar</span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block shrink-0 h-screen sticky top-0">{content}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <button
            type="button"
            aria-label="Tutup backdrop menu"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/40 cursor-pointer"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
