import React from 'react';

export interface MenuPortHandlers {
  onExportMenu?: () => void;
  onImportMenu?: (file: File) => void;
  onResetMenuTemplate?: () => void;
}

export interface ManagementIngredient {
  id: string;
  name: string;
  stock: number;
  initial_stock?: number;
  unit: string;
  updatedAt?: string;
}

export interface ManagementFinishedItem {
  id: string;
  name: string;
  price: number;
  stock: number;
  updatedAt?: string;
}

export interface ManagementViewsProps {
  activeTab: 'menu' | 'ingredients' | 'production' | 'bundles';
  ingredients: ManagementIngredient[];
  items: ManagementFinishedItem[];
  portHandlers?: MenuPortHandlers;
  onRestockIngredient: (ingredientId: string, addedQty: number) => void;
  onRestockFinishedItem: (itemId: string, addedQty: number) => void;
  onProduceBatch: (itemId: string, qty: number) => void;
  onSaveBundleItem: (bundleId: string, name: string, price: number) => void;
}

export const ManagementViews: React.FC<ManagementViewsProps> = ({
  activeTab,
  ingredients,
  items,
  portHandlers,
  onRestockIngredient,
  onRestockFinishedItem,
  onProduceBatch,
  onSaveBundleItem,
}) => {
  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && portHandlers?.onImportMenu) {
      portHandlers.onImportMenu(file);
    }
    event.target.value = '';
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Manajemen ({activeTab})</h2>
        <div className="flex items-center gap-2">
          {portHandlers?.onExportMenu && (
            <button
              type="button"
              onClick={portHandlers.onExportMenu}
              className="rounded border px-3 py-1.5 text-sm"
            >
              Export Menu
            </button>
          )}
          {portHandlers?.onImportMenu && (
            <label className="cursor-pointer rounded border px-3 py-1.5 text-sm">
              Import Menu
              <input
                type="file"
                accept=".json,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          )}
        </div>
      </div>

      {activeTab === 'ingredients' && (
        <ul className="space-y-2">
          {ingredients.map((ing) => (
            <li
              key={ing.id}
              className="flex items-center justify-between rounded border p-3"
            >
              <span>
                {ing.name} — {ing.stock} {ing.unit}
              </span>
              <button
                type="button"
                onClick={() => onRestockIngredient(ing.id, 10)}
                className="rounded bg-slate-900 px-3 py-1 text-sm text-white"
              >
                +10 Restok
              </button>
            </li>
          ))}
        </ul>
      )}

      {activeTab === 'menu' && (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between rounded border p-3"
            >
              <span>
                {item.name} — Stok {item.stock}
              </span>
              <button
                type="button"
                onClick={() => onRestockFinishedItem(item.id, 5)}
                className="rounded bg-slate-900 px-3 py-1 text-sm text-white"
              >
                +5 Stok
              </button>
            </li>
          ))}
        </ul>
      )}

      {activeTab === 'production' && (
        <div className="space-y-2">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between rounded border p-3"
            >
              <span>Produksi {item.name}</span>
              <button
                type="button"
                onClick={() => onProduceBatch(item.id, 1)}
                className="rounded bg-emerald-700 px-3 py-1 text-sm text-white"
              >
                Batch +1
              </button>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'bundles' && (
        <div className="rounded border p-3">
          <button
            type="button"
            onClick={() => onSaveBundleItem('bundle-hemat', 'Paket Hemat', 25000)}
            className="rounded bg-indigo-700 px-3 py-1.5 text-sm text-white"
          >
            Simpan Bundling Contoh
          </button>
        </div>
      )}
    </section>
  );
};
