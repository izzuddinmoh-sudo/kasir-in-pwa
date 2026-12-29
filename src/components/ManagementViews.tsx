import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, X } from 'lucide-react';
import type {
  AppState,
  CategoryItem,
  MenuItem,
  PromoItem,
  RecipeComponent,
  SalesChannel,
  SidebarRoute,
  StockStation,
  TaxMode,
} from '../lib/types';
import { formatRupiah } from '../lib/format';

export interface IngredientUpdatePatch {
  name?: string;
  sku?: string;
  unit?: string;
  min_stock?: number;
  avg_cost_per_unit?: number;
}

export interface ManagementPortHandlers {
  onExportCsv?: (menu: 'items' | 'ingredients' | 'categories' | 'promos' | 'staff') => void;
  onExportJson?: (menu: 'items' | 'ingredients' | 'categories' | 'promos' | 'staff') => void;
  onDownloadTemplate?: (menu: 'items' | 'ingredients' | 'categories' | 'promos' | 'staff') => void;
  onImportFile?: (
    menu: 'items' | 'ingredients' | 'categories' | 'promos' | 'staff',
    file: File
  ) => void | Promise<void>;
}

export interface ManagementHandlers {
  onOpenPriceEditor?: (itemId: string) => void;
  onAddIngredient?: (payload: {
    name: string;
    unit: string;
    stock: number;
    min_stock: number;
    avg_cost_per_unit: number;
  }) => void;
  onUpdateIngredient?: (id: string, patch: IngredientUpdatePatch) => void;
  onAdjustIngredientStock?: (id: string, delta: number, note?: string) => void;
  onRestockIngredient?: (
    id: string,
    addQty: number,
    unitCost: number,
    note?: string,
    costMethod?: AppState['settings']['costMethod'],
    inputUnit?: string,
    conv?: number
  ) => void;
  onUpdateIngredientMinStock?: (id: string, minStock: number) => void;
  onDeleteIngredient?: (id: string) => void;
  onSaveFinishedItem?: (payload: {
    id?: string;
    name: string;
    sku?: string;
    barcode?: string;
    category: string;
    station: StockStation;
    unit: string;
    sell_price: number;
    taxMode?: TaxMode;
    stock: number;
    min_stock: number;
    avg_cost_per_unit: number;
    has_drink_modifiers?: boolean;
    imageUrl?: string;
  }) => void;
  onRestockFinishedItem?: (
    id: string,
    addQty: number,
    unitCost: number,
    note?: string,
    costMethod?: AppState['settings']['costMethod'],
    inputUnit?: string,
    conv?: number
  ) => void;
  onUpdateItemMinStock?: (id: string, minStock: number) => void;
  onDeleteItem?: (id: string) => void;
  onSaveCategory?: (payload: { id?: string; name: string; slug: string }) => void;
  onDeleteCategory?: (id: string) => void;
  onSaveRecipeItem?: (payload: {
    id?: string;
    name: string;
    category: string;
    station: StockStation;
    unit: string;
    sell_price: number;
    recipe: RecipeComponent[];
    has_drink_modifiers?: boolean;
    imageUrl?: string;
  }) => void;
  onProduceBatch?: (
    itemId: string,
    qty: number,
    note?: string
  ) => { ok: boolean; error?: string } | void;
  onSaveBundleItem?: (payload: {
    id?: string;
    name: string;
    category: string;
    station: StockStation;
    pricingMode: 'fixed' | 'discount';
    fixedPrice: number;
    discountPct: number;
    bundle_items: Array<{ itemId: string; qty: number }>;
    imageUrl?: string;
  }) => void;
  onSavePromo?: (payload: {
    id?: string;
    code: string;
    name: string;
    discountPct: number;
    channels?: SalesChannel[];
    active: boolean;
  }) => void;
  onTogglePromo?: (id: string) => void;
  onDeletePromo?: (id: string) => void;
  onSubmitOpname?: (
    entries: Array<{
      targetType: 'ingredient' | 'finished';
      targetId: string;
      physicalStock: number;
      note: string;
    }>
  ) => void;
}

export interface ManagementViewsProps {
  route?: Extract<
    SidebarRoute,
    | 'mgmt_items'
    | 'mgmt_categories'
    | 'mgmt_stock'
    | 'mgmt_opname'
    | 'mgmt_recipes'
    | 'mgmt_bundles'
    | 'mgmt_promos'
  >;
  state?: AppState;
  portHandlers?: ManagementPortHandlers;
  handlers?: ManagementHandlers;
}

interface EditingIngredientState {
  id: string;
  name: string;
  unit: string;
  minStock: string;
  sku: string;
}

const ROUTE_LABELS: Record<NonNullable<ManagementViewsProps['route']>, string> = {
  mgmt_items: 'Barang / Jasa',
  mgmt_categories: 'Kategori Menu',
  mgmt_stock: 'Stok Bahan Baku',
  mgmt_opname: 'Stok Opname',
  mgmt_recipes: 'Resep & Batch',
  mgmt_bundles: 'Bundling Menu',
  mgmt_promos: 'Promo Persentase',
};

const PORT_MENU_MAP: Record<
  NonNullable<ManagementViewsProps['route']>,
  'items' | 'ingredients' | 'categories' | 'promos'
> = {
  mgmt_items: 'items',
  mgmt_categories: 'categories',
  mgmt_stock: 'ingredients',
  mgmt_opname: 'ingredients',
  mgmt_recipes: 'items',
  mgmt_bundles: 'items',
  mgmt_promos: 'promos',
};

export const ManagementViews: React.FC<ManagementViewsProps> = ({
  route = 'mgmt_items',
  state,
  portHandlers,
  handlers,
}) => {
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState('');
  const [editingIng, setEditingIng] = useState<EditingIngredientState | null>(null);

  // Form Barang / Jasa
  const [itemName, setItemName] = useState('');
  const [itemCategory, setItemCategory] = useState('Minuman');
  const [itemPrice, setItemPrice] = useState('15000');
  const [itemCost, setItemCost] = useState('8000');
  const [itemStock, setItemStock] = useState('10');
  const [itemMinStock, setItemMinStock] = useState('2');
  const [itemUnit, setItemUnit] = useState('pcs');
  const [itemStation, setItemStation] = useState<StockStation>('bar');

  // Form Kategori
  const [catName, setCatName] = useState('');

  // Form Bahan Baku
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState('gram');
  const [ingStock, setIngStock] = useState('0');
  const [ingMinStock, setIngMinStock] = useState('0');
  const [ingCost, setIngCost] = useState('0');

  // Opname
  const [opnameValues, setOpnameValues] = useState<Record<string, string>>({});
  const [opnameNote, setOpnameNote] = useState('Opname harian');

  // Resep & Batch
  const [recipeName, setRecipeName] = useState('');
  const [recipePrice, setRecipePrice] = useState('18000');
  const [selectedIngId, setSelectedIngId] = useState('');
  const [recipeQty, setRecipeQty] = useState('15');
  const [batchQty, setBatchQty] = useState('5');

  // Bundling
  const [bundleName, setBundleName] = useState('Paket Hemat');
  const [bundlePrice, setBundlePrice] = useState('25000');
  const [bundleItemId, setBundleItemId] = useState('');

  // Promo
  const [promoCode, setPromoCode] = useState('');
  const [promoName, setPromoName] = useState('');
  const [promoPct, setPromoPct] = useState('10');

  const items: MenuItem[] = state?.items ?? [];
  const ingredients = state?.ingredients ?? [];
  const categories: CategoryItem[] = state?.categories ?? [];
  const promos: PromoItem[] = state?.promos ?? [];

  const portMenu = PORT_MENU_MAP[route];

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        (i.category || '').toLowerCase().includes(q) ||
        (i.sku || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const filteredIngredients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ingredients;
    return ingredients.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        (i.sku || '').toLowerCase().includes(q) ||
        (i.unit || '').toLowerCase().includes(q)
    );
  }, [ingredients, search]);

  const handleImportChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && portHandlers?.onImportFile) {
      void portHandlers.onImportFile(portMenu, file);
    }
    e.target.value = '';
  };

  const handleAdjustStock = (id: string, delta: number, note: string) => {
    if (handlers?.onAdjustIngredientStock) {
      handlers.onAdjustIngredientStock(id, delta, note);
      return;
    }
    const target = ingredients.find((i) => i.id === id);
    if (!target || !handlers?.onRestockIngredient) return;
    handlers.onRestockIngredient(id, delta, target.avg_cost_per_unit || 0, note);
  };

  const handleSaveEditIngredient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingIng || !handlers?.onUpdateIngredient) return;
    const trimmed = editingIng.name.trim();
    if (!trimmed) return;
    handlers.onUpdateIngredient(editingIng.id, {
      name: trimmed,
      unit: editingIng.unit.trim() || 'unit',
      min_stock: Math.max(0, Number(editingIng.minStock) || 0),
      sku: editingIng.sku.trim() || undefined,
    });
    setEditingIng(null);
    setFeedback('Perubahan bahan baku disimpan.');
  };

  const handleAddItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim() || !handlers?.onSaveFinishedItem) return;
    handlers.onSaveFinishedItem({
      name: itemName.trim(),
      category: itemCategory.trim() || 'Umum',
      station: itemStation,
      unit: itemUnit.trim() || 'pcs',
      sell_price: Math.max(0, Number(itemPrice) || 0),
      avg_cost_per_unit: Math.max(0, Number(itemCost) || 0),
      stock: Math.max(0, Number(itemStock) || 0),
      min_stock: Math.max(0, Number(itemMinStock) || 0),
    });
    setItemName('');
    setFeedback('Barang / jasa ditambahkan.');
  };

  const handleAddCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = catName.trim();
    if (!trimmed || !handlers?.onSaveCategory) return;
    const slug = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    handlers.onSaveCategory({ name: trimmed, slug: slug || `cat-${Date.now()}` });
    setCatName('');
    setFeedback('Kategori disimpan.');
  };

  const handleAddIngredientSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingName.trim() || !handlers?.onAddIngredient) return;
    handlers.onAddIngredient({
      name: ingName.trim(),
      unit: ingUnit.trim() || 'unit',
      stock: Math.max(0, Number(ingStock) || 0),
      min_stock: Math.max(0, Number(ingMinStock) || 0),
      avg_cost_per_unit: Math.max(0, Number(ingCost) || 0),
    });
    setIngName('');
    setIngStock('0');
    setIngMinStock('0');
    setFeedback('Bahan baku ditambahkan.');
  };

  const handleOpnameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!handlers?.onSubmitOpname) return;
    const entries: Array<{
      targetType: 'ingredient' | 'finished';
      targetId: string;
      physicalStock: number;
      note: string;
    }> = [];

    for (const ing of ingredients) {
      const raw = opnameValues[`ing_${ing.id}`];
      if (raw !== undefined && raw !== '') {
        entries.push({
          targetType: 'ingredient',
          targetId: ing.id,
          physicalStock: Math.max(0, Number(raw) || 0),
          note: opnameNote,
        });
      }
    }

    if (entries.length === 0) {
      setFeedback('Isi minimal 1 stok fisik bahan sebelum simpan opname.');
      return;
    }

    handlers.onSubmitOpname(entries);
    setOpnameValues({});
    setFeedback(`Opname ${entries.length} bahan dikirim.`);
  };

  const handleAddRecipeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetIngId = selectedIngId || ingredients[0]?.id;
    if (!recipeName.trim() || !targetIngId || !handlers?.onSaveRecipeItem) return;
    handlers.onSaveRecipeItem({
      name: recipeName.trim(),
      category: categories[0]?.name || 'Racikan',
      station: 'bar',
      unit: 'cup',
      sell_price: Math.max(0, Number(recipePrice) || 0),
      recipe: [{ ingredientId: targetIngId, qty: Math.max(0.1, Number(recipeQty) || 1) }],
    });
    setRecipeName('');
    setFeedback('Resep tersimpan.');
  };

  const handleSaveBundleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = bundleItemId || items[0]?.id;
    if (!bundleName.trim() || !targetId || !handlers?.onSaveBundleItem) return;
    handlers.onSaveBundleItem({
      name: bundleName.trim(),
      category: categories[0]?.name || 'Bundling',
      station: 'bar',
      pricingMode: 'fixed',
      fixedPrice: Math.max(0, Number(bundlePrice) || 0),
      discountPct: 0,
      bundle_items: [{ itemId: targetId, qty: 1 }],
    });
    setFeedback('Bundling tersimpan.');
  };

  const handleSavePromoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoCode.trim() || !handlers?.onSavePromo) return;
    handlers.onSavePromo({
      code: promoCode.trim().toUpperCase(),
      name: promoName.trim() || promoCode.trim().toUpperCase(),
      discountPct: Math.min(100, Math.max(1, Number(promoPct) || 10)),
      active: true,
    });
    setPromoCode('');
    setPromoName('');
    setFeedback('Promo ditambahkan.');
  };

  return (
    <section className="space-y-4 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E4E6E2] bg-white p-3.5">
        <div>
          <h2 className="text-[16px] font-bold text-[#141715]">{ROUTE_LABELS[route]}</h2>
          <p className="text-[11px] text-[#565E59]">
            {items.length} barang/menu · {ingredients.length} bahan · {categories.length} kategori
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {portHandlers?.onExportCsv && (
            <button
              type="button"
              onClick={() => portHandlers.onExportCsv?.(portMenu)}
              className="rounded-xl border border-[#D4D8D1] px-3 py-1.5 text-xs font-semibold hover:bg-[#F2F4F1] cursor-pointer"
            >
              Export CSV
            </button>
          )}
          {portHandlers?.onExportJson && (
            <button
              type="button"
              onClick={() => portHandlers.onExportJson?.(portMenu)}
              className="rounded-xl border border-[#D4D8D1] px-3 py-1.5 text-xs font-semibold hover:bg-[#F2F4F1] cursor-pointer"
            >
              JSON
            </button>
          )}
          {portHandlers?.onDownloadTemplate && (
            <button
              type="button"
              onClick={() => portHandlers.onDownloadTemplate?.(portMenu)}
              className="rounded-xl border border-[#D4D8D1] px-3 py-1.5 text-xs font-semibold hover:bg-[#F2F4F1] cursor-pointer"
            >
              Template
            </button>
          )}
          {portHandlers?.onImportFile && (
            <label className="cursor-pointer rounded-xl bg-[#1B4332] px-3 py-1.5 text-xs font-semibold text-white">
              Import
              <input
                type="file"
                accept=".csv,.json"
                onChange={handleImportChange}
                className="hidden"
              />
            </label>
          )}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2 text-xs font-semibold text-[#065F46]">
          {feedback}
        </div>
      )}

      {(route === 'mgmt_items' || route === 'mgmt_stock') && (
        <label className="relative block rounded-2xl border border-[#E4E6E2] bg-white p-3">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-6 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Cari ${route === 'mgmt_items' ? 'barang / menu' : 'nama / SKU / satuan'}...`}
            className="w-full rounded-xl border border-[#D4D8D1] pl-9 pr-3 py-2 text-sm"
          />
        </label>
      )}

      {route === 'mgmt_items' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddItemSubmit}
            className="space-y-3 rounded-2xl border border-[#E4E6E2] bg-white p-4"
          >
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
              <input
                type="text"
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="Nama barang / menu *"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-5"
                required
              />
              <input
                type="text"
                value={itemCategory}
                onChange={(e) => setItemCategory(e.target.value)}
                placeholder="Kategori"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-4"
              />
              <select
                value={itemStation}
                onChange={(e) => setItemStation(e.target.value as StockStation)}
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-3"
              >
                <option value="bar">Bar</option>
                <option value="kitchen">Kitchen</option>
                <option value="retail">Retail</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-12">
              <input
                type="number"
                value={itemPrice}
                onChange={(e) => setItemPrice(e.target.value)}
                placeholder="Harga jual"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm lg:col-span-3"
              />
              <input
                type="number"
                value={itemCost}
                onChange={(e) => setItemCost(e.target.value)}
                placeholder="HPP / modal"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm lg:col-span-3"
              />
              <input
                type="number"
                value={itemStock}
                onChange={(e) => setItemStock(e.target.value)}
                placeholder="Stok awal"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm lg:col-span-2"
              />
              <input
                type="text"
                value={itemUnit}
                onChange={(e) => setItemUnit(e.target.value)}
                placeholder="Satuan"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm lg:col-span-2"
              />
              <button
                type="submit"
                className="col-span-2 rounded-xl bg-[#1B4332] px-3 py-2 text-sm font-bold text-white hover:bg-[#143326] sm:col-span-4 lg:col-span-2 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah</span>
              </button>
            </div>
            <input
              type="hidden"
              value={itemMinStock}
              onChange={(e) => setItemMinStock(e.target.value)}
            />
          </form>

          <div className="space-y-2">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E4E6E2] bg-white p-3.5"
              >
                <div>
                  <div className="text-sm font-bold text-[#141715]">{item.name}</div>
                  <div className="text-xs text-[#565E59]">
                    {item.category} · {formatRupiah(item.sell_price)} · Stok {item.stock}{' '}
                    {item.unit} ({item.stock_type})
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {handlers?.onOpenPriceEditor && (
                    <button
                      type="button"
                      onClick={() => handlers.onOpenPriceEditor?.(item.id)}
                      className="rounded-lg border border-[#D4D8D1] px-2.5 py-1 text-xs font-semibold cursor-pointer"
                    >
                      Harga
                    </button>
                  )}
                  {handlers?.onRestockFinishedItem && (
                    <button
                      type="button"
                      onClick={() =>
                        handlers.onRestockFinishedItem?.(
                          item.id,
                          5,
                          item.avg_cost_per_unit || 0,
                          'Restok cepat'
                        )
                      }
                      className="rounded-lg bg-[#1B4332] px-2.5 py-1 text-xs font-semibold text-white cursor-pointer"
                    >
                      +5 Stok
                    </button>
                  )}
                  {handlers?.onDeleteItem && (
                    <button
                      type="button"
                      onClick={() => handlers.onDeleteItem?.(item.id)}
                      className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#991B1B] cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            ))}
            {filteredItems.length === 0 && (
              <div className="rounded-2xl border border-dashed border-[#D4D8D1] bg-white p-6 text-center text-sm text-[#565E59]">
                Belum ada barang / menu.
              </div>
            )}
          </div>
        </div>
      )}

      {route === 'mgmt_categories' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddCategorySubmit}
            className="flex flex-col gap-2.5 rounded-2xl border border-[#E4E6E2] bg-white p-4 sm:flex-row"
          >
            <input
              type="text"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="Nama kategori baru"
              className="flex-1 rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
              required
            />
            <button
              type="submit"
              className="rounded-xl bg-[#1B4332] px-4 py-2 text-sm font-bold text-white cursor-pointer"
            >
              Simpan
            </button>
          </form>

          <div className="grid gap-2 sm:grid-cols-2">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between rounded-2xl border border-[#E4E6E2] bg-white p-3.5"
              >
                <div>
                  <div className="text-sm font-bold text-[#141715]">{cat.name}</div>
                  <div className="text-xs text-[#565E59]">{cat.slug}</div>
                </div>
                {handlers?.onDeleteCategory && (
                  <button
                    type="button"
                    onClick={() => handlers.onDeleteCategory?.(cat.id)}
                    className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#991B1B] cursor-pointer"
                  >
                    Hapus
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {route === 'mgmt_stock' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddIngredientSubmit}
            className="space-y-3 rounded-2xl border border-[#E4E6E2] bg-white p-4"
          >
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
              <input
                type="text"
                value={ingName}
                onChange={(e) => setIngName(e.target.value)}
                placeholder="Nama bahan baku *"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-5"
                required
              />
              <input
                type="text"
                value={ingUnit}
                onChange={(e) => setIngUnit(e.target.value)}
                placeholder="Satuan (gram/ml/pcs)"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-3"
              />
              <input
                type="number"
                value={ingStock}
                onChange={(e) => setIngStock(e.target.value)}
                placeholder="Stok awal"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-2"
              />
              <input
                type="number"
                value={ingMinStock}
                onChange={(e) => setIngMinStock(e.target.value)}
                placeholder="Min stok"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm md:col-span-2"
              />
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                type="number"
                value={ingCost}
                onChange={(e) => setIngCost(e.target.value)}
                placeholder="Harga / satuan (opsional)"
                className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm sm:col-span-2"
              />
              <button
                type="submit"
                className="rounded-xl bg-[#1B4332] px-3 py-2 text-sm font-bold text-white hover:bg-[#143326] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah</span>
              </button>
            </div>
          </form>

          <div className="bg-white border border-[#E4E6E2] rounded-2xl divide-y divide-[#EEF0EC]">
            {filteredIngredients.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#6B7280]">
                Belum ada bahan baku yang cocok.
              </div>
            ) : (
              filteredIngredients.map((ing) => {
                const isCritical = ing.stock <= (ing.min_stock ?? 0);
                return (
                  <div
                    key={ing.id}
                    className="p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-[#141715]">{ing.name}</span>
                        {ing.sku && (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#F2F4F1] text-[#4B5563]">
                            {ing.sku}
                          </span>
                        )}
                        {isCritical && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FEE2E2] text-[#991B1B] font-semibold">
                            Stok kritis
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#565E59] mt-0.5 tabular-nums">
                        Stok: <strong>{ing.stock}</strong> {ing.unit} · Min: {ing.min_stock ?? 0} ·{' '}
                        {formatRupiah(ing.avg_cost_per_unit || 0)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {handlers?.onUpdateIngredient && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditingIng({
                              id: ing.id,
                              name: ing.name,
                              unit: ing.unit || 'unit',
                              minStock: String(ing.min_stock ?? 0),
                              sku: ing.sku ?? '',
                            })
                          }
                          className="h-9 px-3 rounded-xl border border-[#D4D8D1] text-xs font-semibold text-[#141715] flex items-center gap-1.5 hover:bg-[#F2F4F1] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleAdjustStock(ing.id, -1, 'koreksi -1')}
                        className="h-9 w-9 rounded-xl border border-[#E4E6E2] text-sm font-bold hover:bg-[#F9FAFB] cursor-pointer"
                      >
                        -
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAdjustStock(ing.id, 1, 'koreksi +1')}
                        className="h-9 w-9 rounded-xl border border-[#E4E6E2] text-sm font-bold hover:bg-[#F9FAFB] cursor-pointer"
                      >
                        +
                      </button>
                      {handlers?.onDeleteIngredient && (
                        <button
                          type="button"
                          onClick={() => handlers.onDeleteIngredient?.(ing.id)}
                          className="h-9 px-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#991B1B] cursor-pointer"
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {route === 'mgmt_opname' && (
        <form
          onSubmit={handleOpnameSubmit}
          className="space-y-3 rounded-2xl border border-[#E4E6E2] bg-white p-4"
        >
          <input
            type="text"
            value={opnameNote}
            onChange={(e) => setOpnameNote(e.target.value)}
            placeholder="Catatan opname"
            className="w-full rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
          />
          <div className="space-y-2">
            {ingredients.map((ing) => (
              <div
                key={ing.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E4E6E2] p-3"
              >
                <div className="text-sm">
                  <div className="font-semibold">{ing.name}</div>
                  <div className="text-xs text-[#565E59]">
                    Sistem: {ing.stock} {ing.unit}
                  </div>
                </div>
                <input
                  type="number"
                  value={opnameValues[`ing_${ing.id}`] ?? ''}
                  onChange={(e) =>
                    setOpnameValues((prev) => ({
                      ...prev,
                      [`ing_${ing.id}`]: e.target.value,
                    }))
                  }
                  placeholder="Stok fisik"
                  className="w-32 rounded-xl border border-[#D4D8D1] px-3 py-1.5 text-sm"
                />
              </div>
            ))}
          </div>
          <button
            type="submit"
            className="rounded-xl bg-[#1B4332] px-4 py-2 text-sm font-bold text-white cursor-pointer"
          >
            Simpan Opname
          </button>
        </form>
      )}

      {route === 'mgmt_recipes' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddRecipeSubmit}
            className="grid grid-cols-1 gap-2.5 rounded-2xl border border-[#E4E6E2] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <input
              type="text"
              value={recipeName}
              onChange={(e) => setRecipeName(e.target.value)}
              placeholder="Nama menu racikan"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
              required
            />
            <select
              value={selectedIngId || ingredients[0]?.id || ''}
              onChange={(e) => setSelectedIngId(e.target.value)}
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
            >
              {ingredients.map((ing) => (
                <option key={ing.id} value={ing.id}>
                  {ing.name} ({ing.unit})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={recipeQty}
              onChange={(e) => setRecipeQty(e.target.value)}
              placeholder="Takaran"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              <input
                type="number"
                value={recipePrice}
                onChange={(e) => setRecipePrice(e.target.value)}
                placeholder="Harga"
                className="w-28 rounded-xl border border-[#D4D8D1] px-2 py-2 text-sm"
              />
              <button
                type="submit"
                className="flex-1 rounded-xl bg-[#1B4332] px-3 py-2 text-sm font-bold text-white cursor-pointer"
              >
                Simpan
              </button>
            </div>
          </form>

          <div className="flex items-center gap-2 rounded-2xl border border-[#E4E6E2] bg-white p-3">
            <span className="text-xs font-semibold text-[#565E59]">Qty Produksi Batch:</span>
            <input
              type="number"
              value={batchQty}
              onChange={(e) => setBatchQty(e.target.value)}
              className="w-24 rounded-xl border border-[#D4D8D1] px-2.5 py-1 text-sm"
            />
          </div>

          <div className="space-y-2">
            {items
              .filter((it) => it.stock_type === 'recipe')
              .map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-center justify-between rounded-2xl border border-[#E4E6E2] bg-white p-3.5"
                >
                  <div>
                    <div className="text-sm font-bold">{rec.name}</div>
                    <div className="text-xs text-[#565E59]">
                      Batch siap: {rec.batch_stock || 0} {rec.unit}
                    </div>
                  </div>
                  {handlers?.onProduceBatch && (
                    <button
                      type="button"
                      onClick={() => {
                        const res = handlers.onProduceBatch?.(
                          rec.id,
                          Math.max(1, Number(batchQty) || 1),
                          'Produksi batch'
                        );
                        if (res && !res.ok && res.error) {
                          setFeedback(res.error);
                        } else {
                          setFeedback(`Batch ${rec.name} diproduksi.`);
                        }
                      }}
                      className="rounded-xl bg-[#1B4332] px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                    >
                      Produksi Batch
                    </button>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      {route === 'mgmt_bundles' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveBundleSubmit}
            className="grid grid-cols-1 gap-2.5 rounded-2xl border border-[#E4E6E2] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <input
              type="text"
              value={bundleName}
              onChange={(e) => setBundleName(e.target.value)}
              placeholder="Nama bundling"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
              required
            />
            <select
              value={bundleItemId || items[0]?.id || ''}
              onChange={(e) => setBundleItemId(e.target.value)}
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
            >
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name}
                </option>
              ))}
            </select>
            <input
              type="number"
              value={bundlePrice}
              onChange={(e) => setBundlePrice(e.target.value)}
              placeholder="Harga paket"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#1B4332] px-3 py-2 text-sm font-bold text-white cursor-pointer"
            >
              Simpan Bundling
            </button>
          </form>

          <div className="space-y-2">
            {items
              .filter((it) => it.stock_type === 'bundle')
              .map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between rounded-2xl border border-[#E4E6E2] bg-white p-3.5"
                >
                  <div className="text-sm font-bold">{b.name}</div>
                  <div className="text-xs font-semibold text-[#1B4332]">
                    {formatRupiah(b.sell_price)}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {route === 'mgmt_promos' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSavePromoSubmit}
            className="grid grid-cols-1 gap-2.5 rounded-2xl border border-[#E4E6E2] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <input
              type="text"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              placeholder="Kode (mis. HEMAT10)"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
              required
            />
            <input
              type="text"
              value={promoName}
              onChange={(e) => setPromoName(e.target.value)}
              placeholder="Nama promo"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
            />
            <input
              type="number"
              value={promoPct}
              onChange={(e) => setPromoPct(e.target.value)}
              placeholder="Diskon %"
              className="rounded-xl border border-[#D4D8D1] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#1B4332] px-3 py-2 text-sm font-bold text-white cursor-pointer"
            >
              + Promo
            </button>
          </form>

          <div className="space-y-2">
            {promos.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-2xl border border-[#E4E6E2] bg-white p-3.5"
              >
                <div>
                  <div className="text-sm font-bold">
                    {p.code} · {p.discountPct}%
                  </div>
                  <div className="text-xs text-[#565E59]">{p.name}</div>
                </div>
                <div className="flex gap-2">
                  {handlers?.onTogglePromo && (
                    <button
                      type="button"
                      onClick={() => handlers.onTogglePromo?.(p.id)}
                      className="rounded-lg border border-[#D4D8D1] px-2.5 py-1 text-xs font-semibold cursor-pointer"
                    >
                      {p.active ? 'Aktif' : 'Nonaktif'}
                    </button>
                  )}
                  {handlers?.onDeletePromo && (
                    <button
                      type="button"
                      onClick={() => handlers.onDeletePromo?.(p.id)}
                      className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#991B1B] cursor-pointer"
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {editingIng && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditIngredient}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#141715]">Edit Bahan Baku</h3>
              <button
                type="button"
                onClick={() => setEditingIng(null)}
                aria-label="Tutup modal edit"
                className="w-8 h-8 rounded-lg border border-[#E4E6E2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[#374151]">Nama Bahan Baku</label>
              <input
                type="text"
                value={editingIng.name}
                onChange={(e) => setEditingIng({ ...editingIng, name: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
                required
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#374151]">Satuan</label>
                <input
                  type="text"
                  value={editingIng.unit}
                  onChange={(e) => setEditingIng({ ...editingIng, unit: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#374151]">Stok Minimum</label>
                <input
                  type="number"
                  value={editingIng.minStock}
                  onChange={(e) => setEditingIng({ ...editingIng, minStock: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[#374151]">SKU (Opsional)</label>
              <input
                type="text"
                value={editingIng.sku}
                onChange={(e) => setEditingIng({ ...editingIng, sku: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingIng(null)}
                className="h-10 px-4 rounded-xl border border-[#D4D8D1] text-sm font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="h-10 px-4 rounded-xl bg-[#1B4332] text-white text-sm font-semibold hover:bg-[#143326] cursor-pointer"
              >
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
