import type {
  AppState,
  Category,
  MenuItem,
  PromoRule,
  StaffMember,
  SupplierPurchase,
  Transaction,
} from './types';
import {
  downloadCsv,
  downloadJson,
  parseBoolean,
  parseCsvRecords,
  parseNumber,
  pickField,
  upsertByKeys,
  type CsvColumnDef,
} from './csvPort';

export type PortMenuKey =
  | 'items'
  | 'categories'
  | 'ingredients'
  | 'recipes'
  | 'bundles'
  | 'promos'
  | 'staff'
  | 'purchases'
  | 'transactions';

export interface ImportSummary {
  menu: PortMenuKey;
  added: number;
  updated: number;
  skipped: number;
  syncedDocs: Array<{
    collectionName: 'items' | 'ingredients';
    docId: string;
    payload: Record<string, unknown>;
    label: string;
  }>;
}

function safeJsonParse<T>(raw: string, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'kategori';
}

const INGREDIENT_COLS: CsvColumnDef<AppState['ingredients'][number]>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'sku', label: 'sku', getValue: (r) => r.sku },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'unit', label: 'unit', getValue: (r) => r.unit },
  { key: 'stock', label: 'stock', getValue: (r) => r.stock },
  { key: 'min_stock', label: 'min_stock', getValue: (r) => r.min_stock },
  { key: 'avg_cost_per_unit', label: 'avg_cost_per_unit', getValue: (r) => r.avg_cost_per_unit },
  { key: 'updatedAt', label: 'updatedAt', getValue: (r) => r.updatedAt || '' },
];

const ITEM_COLS: CsvColumnDef<MenuItem>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'sku', label: 'sku', getValue: (r) => r.sku },
  { key: 'barcode', label: 'barcode', getValue: (r) => r.barcode || '' },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'category', label: 'category', getValue: (r) => r.category },
  { key: 'station', label: 'station', getValue: (r) => r.station },
  { key: 'unit', label: 'unit', getValue: (r) => r.unit },
  { key: 'sell_price', label: 'sell_price', getValue: (r) => r.sell_price },
  { key: 'taxMode', label: 'taxMode', getValue: (r) => r.taxMode || '' },
  { key: 'stock', label: 'stock', getValue: (r) => r.stock },
  { key: 'min_stock', label: 'min_stock', getValue: (r) => r.min_stock },
  { key: 'avg_cost_per_unit', label: 'avg_cost_per_unit', getValue: (r) => r.avg_cost_per_unit },
  { key: 'has_drink_modifiers', label: 'has_drink_modifiers', getValue: (r) => Boolean(r.has_drink_modifiers) },
  { key: 'imageUrl', label: 'imageUrl', getValue: (r) => r.imageUrl || '' },
  { key: 'updatedAt', label: 'updatedAt', getValue: (r) => r.updatedAt || '' },
];

const CATEGORY_COLS: CsvColumnDef<Category>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'slug', label: 'slug', getValue: (r) => r.slug },
];

const RECIPE_COLS: CsvColumnDef<MenuItem>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'sku', label: 'sku', getValue: (r) => r.sku },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'category', label: 'category', getValue: (r) => r.category },
  { key: 'station', label: 'station', getValue: (r) => r.station },
  { key: 'unit', label: 'unit', getValue: (r) => r.unit },
  { key: 'sell_price', label: 'sell_price', getValue: (r) => r.sell_price },
  { key: 'batch_stock', label: 'batch_stock', getValue: (r) => r.batch_stock },
  { key: 'has_drink_modifiers', label: 'has_drink_modifiers', getValue: (r) => Boolean(r.has_drink_modifiers) },
  { key: 'recipe_json', label: 'recipe_json', getValue: (r) => JSON.stringify(r.recipe || []) },
  { key: 'updatedAt', label: 'updatedAt', getValue: (r) => r.updatedAt || '' },
];

const BUNDLE_COLS: CsvColumnDef<MenuItem>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'sku', label: 'sku', getValue: (r) => r.sku },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'category', label: 'category', getValue: (r) => r.category },
  { key: 'station', label: 'station', getValue: (r) => r.station },
  { key: 'sell_price', label: 'sell_price', getValue: (r) => r.sell_price },
  {
    key: 'bundle_pricing_mode',
    label: 'bundle_pricing_mode',
    getValue: (r) => r.bundle_pricing_mode || 'fixed',
  },
  {
    key: 'bundle_discount_pct',
    label: 'bundle_discount_pct',
    getValue: (r) => r.bundle_discount_pct ?? 0,
  },
  {
    key: 'bundle_items_json',
    label: 'bundle_items_json',
    getValue: (r) => JSON.stringify(r.bundle_items || []),
  },
  { key: 'updatedAt', label: 'updatedAt', getValue: (r) => r.updatedAt || '' },
];

const PROMO_COLS: CsvColumnDef<PromoRule>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'code', label: 'code', getValue: (r) => r.code },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'discountPct', label: 'discountPct', getValue: (r) => r.discountPct },
  { key: 'active', label: 'active', getValue: (r) => r.active },
  { key: 'channels', label: 'channels', getValue: (r) => (r.channels || []).join('|') },
];

const STAFF_COLS: CsvColumnDef<StaffMember>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'name', label: 'name', getValue: (r) => r.name },
  { key: 'role', label: 'role', getValue: (r) => r.role },
  { key: 'commissionPct', label: 'commissionPct', getValue: (r) => r.commissionPct },
  { key: 'active', label: 'active', getValue: (r) => r.active },
  { key: 'allowedRoutes', label: 'allowedRoutes', getValue: (r) => (r.allowedRoutes || []).join('|') },
];

const PURCHASE_COLS: CsvColumnDef<SupplierPurchase>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'supplierName', label: 'supplierName', getValue: (r) => r.supplierName },
  { key: 'targetType', label: 'targetType', getValue: (r) => r.targetType },
  { key: 'targetId', label: 'targetId', getValue: (r) => r.targetId },
  { key: 'targetName', label: 'targetName', getValue: (r) => r.targetName },
  { key: 'unit', label: 'unit', getValue: (r) => r.unit },
  { key: 'qty', label: 'qty', getValue: (r) => r.qty },
  { key: 'unitPrice', label: 'unitPrice', getValue: (r) => r.unitPrice },
  { key: 'totalCost', label: 'totalCost', getValue: (r) => r.totalCost },
  { key: 'note', label: 'note', getValue: (r) => r.note || '' },
  { key: 'createdAt', label: 'createdAt', getValue: (r) => r.createdAt },
];

const TRANSACTION_COLS: CsvColumnDef<Transaction>[] = [
  { key: 'id', label: 'id', getValue: (r) => r.id },
  { key: 'orderNo', label: 'orderNo', getValue: (r) => r.orderNo },
  { key: 'channel', label: 'channel', getValue: (r) => r.channel },
  { key: 'cashierName', label: 'cashierName', getValue: (r) => r.cashierName },
  { key: 'subtotal', label: 'subtotal', getValue: (r) => r.subtotal },
  { key: 'discount', label: 'discount', getValue: (r) => r.discount },
  { key: 'taxAmount', label: 'taxAmount', getValue: (r) => r.taxAmount ?? 0 },
  { key: 'total', label: 'total', getValue: (r) => r.total },
  { key: 'paymentMethod', label: 'paymentMethod', getValue: (r) => r.paymentMethod },
  { key: 'status', label: 'status', getValue: (r) => r.status },
  { key: 'createdAt', label: 'createdAt', getValue: (r) => r.createdAt },
];

export function exportMenuCsv(menu: PortMenuKey, state: AppState, prefix: string): void {
  switch (menu) {
    case 'ingredients':
      downloadCsv(`${prefix}_bahan_baku`, INGREDIENT_COLS, state.ingredients);
      return;
    case 'items':
      downloadCsv(
        `${prefix}_barang_jasa`,
        ITEM_COLS,
        state.items.filter((i) => i.stock_type === 'finished')
      );
      return;
    case 'categories':
      downloadCsv(`${prefix}_kategori`, CATEGORY_COLS, state.categories);
      return;
    case 'recipes':
      downloadCsv(
        `${prefix}_resep`,
        RECIPE_COLS,
        state.items.filter((i) => i.stock_type === 'recipe')
      );
      return;
    case 'bundles':
      downloadCsv(
        `${prefix}_bundling`,
        BUNDLE_COLS,
        state.items.filter((i) => i.stock_type === 'bundle')
      );
      return;
    case 'promos':
      downloadCsv(`${prefix}_promo`, PROMO_COLS, state.promos);
      return;
    case 'staff':
      downloadCsv(`${prefix}_staf`, STAFF_COLS, state.staff);
      return;
    case 'purchases':
      downloadCsv(`${prefix}_pembelian_supplier`, PURCHASE_COLS, state.supplierPurchases);
      return;
    case 'transactions':
      downloadCsv(`${prefix}_transaksi`, TRANSACTION_COLS, state.transactions);
      return;
  }
}

export function exportMenuJson(menu: PortMenuKey, state: AppState, prefix: string): void {
  switch (menu) {
    case 'ingredients':
      downloadJson(`${prefix}_bahan_baku.json`, state.ingredients);
      return;
    case 'items':
      downloadJson(
        `${prefix}_barang_jasa.json`,
        state.items.filter((i) => i.stock_type === 'finished')
      );
      return;
    case 'categories':
      downloadJson(`${prefix}_kategori.json`, state.categories);
      return;
    case 'recipes':
      downloadJson(
        `${prefix}_resep.json`,
        state.items.filter((i) => i.stock_type === 'recipe')
      );
      return;
    case 'bundles':
      downloadJson(
        `${prefix}_bundling.json`,
        state.items.filter((i) => i.stock_type === 'bundle')
      );
      return;
    case 'promos':
      downloadJson(`${prefix}_promo.json`, state.promos);
      return;
    case 'staff':
      downloadJson(`${prefix}_staf.json`, state.staff);
      return;
    case 'purchases':
      downloadJson(`${prefix}_pembelian_supplier.json`, state.supplierPurchases);
      return;
    case 'transactions':
      downloadJson(`${prefix}_transaksi.json`, state.transactions);
      return;
  }
}

export function downloadMenuTemplateCsv(menu: PortMenuKey): void {
  switch (menu) {
    case 'ingredients':
      downloadCsv('template_bahan_baku', INGREDIENT_COLS, [
        {
          id: '',
          sku: 'BHN-01',
          name: 'Susu UHT Full Cream',
          unit: 'ml',
          stock: 5000,
          min_stock: 1000,
          avg_cost_per_unit: 18,
          updatedAt: '',
        },
      ]);
      return;
    case 'items':
      downloadCsv('template_barang_jasa', ITEM_COLS, [
        {
          id: '',
          sku: 'BRG-01',
          barcode: '',
          name: 'Air Mineral 600ml',
          category: 'Minuman',
          station: 'bar',
          stock_type: 'finished',
          unit: 'btl',
          sell_price: 5000,
          stock: 24,
          min_stock: 6,
          batch_stock: 0,
          avg_cost_per_unit: 3000,
          recipe: [],
          has_drink_modifiers: false,
          updatedAt: '',
        },
      ]);
      return;
    case 'categories':
      downloadCsv('template_kategori', CATEGORY_COLS, [
        { id: '', name: 'Signature Coffee', slug: 'signature-coffee' },
      ]);
      return;
    case 'recipes':
      downloadCsv('template_resep', RECIPE_COLS, [
        {
          id: '',
          sku: 'RCP-01',
          name: 'Kopi Susu Gula Aren',
          category: 'Kopi',
          station: 'bar',
          stock_type: 'recipe',
          unit: 'cup',
          sell_price: 18000,
          stock: 0,
          min_stock: 0,
          batch_stock: 0,
          avg_cost_per_unit: 0,
          recipe: [],
          has_drink_modifiers: true,
          updatedAt: '',
        },
      ]);
      return;
    case 'bundles':
      downloadCsv('template_bundling', BUNDLE_COLS, [
        {
          id: '',
          sku: 'BND-01',
          name: 'Paket Sarapan Hemat',
          category: 'Paket',
          station: 'kitchen',
          stock_type: 'bundle',
          unit: 'paket',
          sell_price: 25000,
          stock: 0,
          min_stock: 0,
          batch_stock: 0,
          avg_cost_per_unit: 0,
          recipe: [],
          bundle_pricing_mode: 'fixed',
          bundle_discount_pct: 0,
          bundle_items: [],
          updatedAt: '',
        },
      ]);
      return;
    case 'promos':
      downloadCsv('template_promo', PROMO_COLS, [
        {
          id: '',
          code: 'HEMAT10',
          name: 'Diskon 10%',
          discountPct: 10,
          active: true,
          channels: ['offline'],
        },
      ]);
      return;
    case 'staff':
      downloadCsv('template_staf', STAFF_COLS, [
        {
          id: '',
          name: 'Kasir Baru',
          role: 'Kasir',
          commissionPct: 0,
          active: true,
          allowedRoutes: ['pos', 'finance', 'shift'],
        },
      ]);
      return;
    case 'purchases':
      downloadCsv('template_pembelian_supplier', PURCHASE_COLS, []);
      return;
    case 'transactions':
      return;
  }
}

export function applyImportedFileToState(
  prev: AppState,
  menu: PortMenuKey,
  fileName: string,
  rawText: string,
  tenantId: string
): { nextState: AppState; summary: ImportSummary } {
  const nowIso = new Date().toISOString();
  const isJson = fileName.toLowerCase().endsWith('.json');
  const parsedJson = isJson ? safeJsonParse<unknown>(rawText, []) : null;
  const jsonArray = Array.isArray(parsedJson)
    ? parsedJson
    : parsedJson && typeof parsedJson === 'object' && Array.isArray((parsedJson as { rows?: unknown }).rows)
      ? (parsedJson as { rows: unknown[] }).rows
      : [];
  const records: Array<Record<string, string>> = isJson
    ? jsonArray
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((obj) => {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(obj)) {
            out[k.toLowerCase()] =
              typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v);
          }
          return out;
        })
    : parseCsvRecords(rawText);

  const syncedDocs: ImportSummary['syncedDocs'] = [];
  let skipped = 0;

  if (menu === 'ingredients') {
    const incoming: AppState['ingredients'][number][] = [];
    records.forEach((rec, idx) => {
      const name = pickField(rec, ['name', 'nama', 'nama_bahan']);
      if (!name) {
        skipped += 1;
        return;
      }
      const id = pickField(rec, ['id']) || `ing_${Date.now()}_${idx}`;
      const row: AppState['ingredients'][number] = {
        id,
        sku: pickField(rec, ['sku', 'kode']) || `BHN-${prev.ingredients.length + idx + 1}`,
        name,
        unit: pickField(rec, ['unit', 'satuan']) || 'pcs',
        stock: parseNumber(pickField(rec, ['stock', 'stok', 'qty']), 0),
        min_stock: parseNumber(pickField(rec, ['min_stock', 'min', 'minimum']), 0),
        avg_cost_per_unit: parseNumber(pickField(rec, ['avg_cost_per_unit', 'hpp', 'cost']), 0),
        updatedAt: nowIso,
      };
      incoming.push(row);
      syncedDocs.push({
        collectionName: 'ingredients',
        docId: row.id,
        payload: { ...(row as unknown as Record<string, unknown>), tenantId },
        label: `Bahan "${row.name}"`,
      });
    });

    const { merged, added, updated } = upsertByKeys(prev.ingredients, incoming, [
      (r) => r.id,
      (r) => r.sku,
      (r) => r.name,
    ]);
    return {
      nextState: { ...prev, ingredients: merged },
      summary: { menu, added, updated, skipped, syncedDocs },
    };
  }

  if (menu === 'categories') {
    const incoming: Category[] = [];
    records.forEach((rec, idx) => {
      const name = pickField(rec, ['name', 'nama', 'kategori']);
      if (!name) {
        skipped += 1;
        return;
      }
      const slug = pickField(rec, ['slug']) || slugify(name);
      incoming.push({
        id: pickField(rec, ['id']) || `cat_${Date.now()}_${idx}`,
        name,
        slug,
      });
    });
    const { merged, added, updated } = upsertByKeys(prev.categories, incoming, [
      (r) => r.id,
      (r) => r.slug,
      (r) => r.name,
    ]);
    return {
      nextState: { ...prev, categories: merged },
      summary: { menu, added, updated, skipped, syncedDocs },
    };
  }

  if (menu === 'promos') {
    const incoming: PromoRule[] = [];
    records.forEach((rec, idx) => {
      const code = pickField(rec, ['code', 'kode']);
      const name = pickField(rec, ['name', 'nama']) || code;
      if (!code && !name) {
        skipped += 1;
        return;
      }
      const rawCh = pickField(rec, ['channels', 'channel']);
      const channels = rawCh
        ? (rawCh.split(/[|,]/).map((s) => s.trim()).filter(Boolean) as PromoRule['channels'])
        : (['offline'] as PromoRule['channels']);

      incoming.push({
        id: pickField(rec, ['id']) || `prm_${Date.now()}_${idx}`,
        code: (code || slugify(name)).toUpperCase(),
        name,
        discountPct: Math.max(0, Math.min(100, parseNumber(pickField(rec, ['discountpct', 'diskon']), 0))),
        active: parseBoolean(pickField(rec, ['active', 'aktif']), true),
        channels,
        createdAt: nowIso,
      });
    });
    const { merged, added, updated } = upsertByKeys(prev.promos, incoming, [
      (r) => r.id,
      (r) => r.code,
    ]);
    return {
      nextState: { ...prev, promos: merged },
      summary: { menu, added, updated, skipped, syncedDocs },
    };
  }

  if (menu === 'staff') {
    const incoming: StaffMember[] = [];
    records.forEach((rec, idx) => {
      const name = pickField(rec, ['name', 'nama']);
      if (!name) {
        skipped += 1;
        return;
      }
      const rawRoutes = pickField(rec, ['allowedroutes', 'routes']);
      const allowedRoutes = rawRoutes
        ? (rawRoutes.split(/[|,]/).map((s) => s.trim()).filter(Boolean) as StaffMember['allowedRoutes'])
        : (['pos', 'finance', 'shift'] as StaffMember['allowedRoutes']);

      incoming.push({
        id: pickField(rec, ['id']) || `stf_${Date.now()}_${idx}`,
        name,
        role: pickField(rec, ['role', 'jabatan']) || 'Kasir',
        commissionPct: Math.max(0, parseNumber(pickField(rec, ['commissionpct', 'komisi']), 0)),
        active: parseBoolean(pickField(rec, ['active', 'aktif']), true),
        allowedRoutes,
        createdAt: nowIso,
      });
    });
    const { merged, added, updated } = upsertByKeys(prev.staff, incoming, [
      (r) => r.id,
      (r) => r.name,
    ]);
    return {
      nextState: { ...prev, staff: merged },
      summary: { menu, added, updated, skipped, syncedDocs },
    };
  }

  if (menu === 'purchases') {
    const incoming: SupplierPurchase[] = [];
    records.forEach((rec, idx) => {
      const targetName = pickField(rec, ['targetname', 'name', 'nama_barang']);
      if (!targetName) {
        skipped += 1;
        return;
      }
      const qty = parseNumber(pickField(rec, ['qty', 'jumlah']), 0);
      const unitPrice = parseNumber(pickField(rec, ['unitprice', 'harga_satuan']), 0);
      incoming.push({
        id: pickField(rec, ['id']) || `pur_${Date.now()}_${idx}`,
        supplierName: pickField(rec, ['suppliername', 'supplier']) || 'Supplier',
        targetType: pickField(rec, ['targettype']) === 'ingredient' ? 'ingredient' : 'finished',
        targetId: pickField(rec, ['targetid']) || `tgt_${idx}`,
        targetName,
        unit: pickField(rec, ['unit', 'satuan']) || 'pcs',
        qty,
        unitPrice,
        totalCost: parseNumber(pickField(rec, ['totalcost', 'total']), qty * unitPrice),
        note: pickField(rec, ['note', 'catatan']) || '',
        actor: 'Import',
        createdAt: pickField(rec, ['createdat', 'tanggal']) || nowIso,
      });
    });
    const { merged, added, updated } = upsertByKeys(prev.supplierPurchases, incoming, [(r) => r.id]);
    return {
      nextState: { ...prev, supplierPurchases: merged },
      summary: { menu, added, updated, skipped, syncedDocs },
    };
  }

  // items | recipes | bundles
  const stockType: MenuItem['stock_type'] =
    menu === 'recipes' ? 'recipe' : menu === 'bundles' ? 'bundle' : 'finished';

  const incomingItems: MenuItem[] = [];
  records.forEach((rec, idx) => {
    const name = pickField(rec, ['name', 'nama', 'nama_menu']);
    if (!name) {
      skipped += 1;
      return;
    }
    const stationRaw = pickField(rec, ['station']).toLowerCase();
    const station: MenuItem['station'] =
      stationRaw === 'kitchen' || stationRaw === 'dapur' ? 'kitchen' : 'bar';
    const taxRaw = pickField(rec, ['taxmode', 'pajak']).toLowerCase();
    const taxMode: MenuItem['taxMode'] | undefined =
      taxRaw === 'inclusive' || taxRaw === 'exclusive' || taxRaw === 'exempt' ? taxRaw : undefined;
    const imageUrl = pickField(rec, ['imageurl', 'gambar']);

    const recipe = safeJsonParse<MenuItem['recipe']>(
      pickField(rec, ['recipe_json', 'recipe']),
      []
    );
    const bundleItems = safeJsonParse<MenuItem['bundle_items']>(
      pickField(rec, ['bundle_items_json', 'bundle_items']),
      []
    );
    const modeRaw = pickField(rec, ['bundle_pricing_mode']).toLowerCase();
    const bundlePricingMode: MenuItem['bundle_pricing_mode'] =
      modeRaw === 'discount' ? 'discount' : 'fixed';

    const item: MenuItem = {
      id: pickField(rec, ['id']) || `${stockType === 'finished' ? 'item' : stockType === 'recipe' ? 'rec' : 'bnd'}_${Date.now()}_${idx}`,
      sku: pickField(rec, ['sku', 'kode']) || `SKU-${prev.items.length + idx + 1}`,
      barcode: pickField(rec, ['barcode']) || '',
      name,
      category: pickField(rec, ['category', 'kategori']) || 'Umum',
      station,
      stock_type: stockType,
      unit: stockType === 'bundle' ? 'paket' : pickField(rec, ['unit', 'satuan']) || 'pcs',
      sell_price: parseNumber(pickField(rec, ['sell_price', 'harga', 'price']), 0),
      ...(taxMode ? { taxMode } : {}),
      stock: parseNumber(pickField(rec, ['stock', 'stok']), 0),
      min_stock: parseNumber(pickField(rec, ['min_stock', 'min']), 0),
      batch_stock: parseNumber(pickField(rec, ['batch_stock', 'batch']), 0),
      avg_cost_per_unit: parseNumber(pickField(rec, ['avg_cost_per_unit', 'hpp']), 0),
      recipe: Array.isArray(recipe) ? recipe : [],
      has_drink_modifiers: parseBoolean(pickField(rec, ['has_drink_modifiers', 'modifier']), false),
      ...(imageUrl ? { imageUrl } : {}),
      ...(stockType === 'bundle'
        ? {
            bundle_pricing_mode: bundlePricingMode,
            bundle_discount_pct: parseNumber(pickField(rec, ['bundle_discount_pct']), 0),
            bundle_items: Array.isArray(bundleItems) ? bundleItems : [],
          }
        : {}),
      updatedAt: nowIso,
    };

    incomingItems.push(item);
    syncedDocs.push({
      collectionName: 'items',
      docId: item.id,
      payload: { ...(item as unknown as Record<string, unknown>), tenantId },
      label: `Menu "${item.name}"`,
    });
  });

  const { merged, added, updated } = upsertByKeys(prev.items, incomingItems, [
    (r) => r.id,
    (r) => r.sku,
    (r) => r.name,
  ]);

  return {
    nextState: { ...prev, items: merged },
    summary: { menu, added, updated, skipped, syncedDocs },
  };
}
