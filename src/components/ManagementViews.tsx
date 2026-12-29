import { useMemo, useState } from 'react';
import { Pencil, Plus, Search, X } from 'lucide-react';
import type { AppState, SidebarRoute } from '../lib/types';

export interface IngredientUpdatePatch {
  name?: string;
  unit?: string;
  min_stock?: number;
  sku?: string;
}

export interface ManagementHandlers {
  onAddIngredient: (input: {
    name: string;
    unit: string;
    stock: number;
    min_stock: number;
    sku?: string;
  }) => void;
  onUpdateIngredient: (id: string, patch: IngredientUpdatePatch) => void;
  onAdjustIngredientStock: (id: string, delta: number, note?: string) => void;
}

interface ManagementViewsProps {
  route: SidebarRoute;
  state: AppState;
  handlers: ManagementHandlers;
}

interface EditingIngredientState {
  id: string;
  name: string;
  unit: string;
  minStock: string;
  sku: string;
}

export function ManagementViews({ route, state, handlers }: ManagementViewsProps) {
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [newUnit, setNewUnit] = useState('gram');
  const [newStock, setNewStock] = useState('0');
  const [newMinStock, setNewMinStock] = useState('0');
  const [newSku, setNewSku] = useState('');
  const [editing, setEditing] = useState<EditingIngredientState | null>(null);

  const ingredients = state.ingredients ?? [];

  const filteredIngredients = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ingredients;
    return ingredients.filter(
      (ing) =>
        ing.name.toLowerCase().includes(q) ||
        (ing.sku ?? '').toLowerCase().includes(q) ||
        (ing.unit ?? '').toLowerCase().includes(q)
    );
  }, [ingredients, query]);

  const handleCreateIngredient = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;

    handlers.onAddIngredient({
      name: trimmed,
      unit: newUnit.trim() || 'unit',
      stock: Number(newStock) || 0,
      min_stock: Number(newMinStock) || 0,
      sku: newSku.trim() || undefined,
    });

    setNewName('');
    setNewStock('0');
    setNewMinStock('0');
    setNewSku('');
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const trimmedName = editing.name.trim();
    if (!trimmedName) return;

    handlers.onUpdateIngredient(editing.id, {
      name: trimmedName,
      unit: editing.unit.trim() || 'unit',
      min_stock: Math.max(0, Number(editing.minStock) || 0),
      sku: editing.sku.trim() || undefined,
    });

    setEditing(null);
  };

  if (route !== 'mgmt_stock') {
    return (
      <div className="p-4 sm:p-6 text-sm text-[#565E59]">
        Gunakan tab <strong>Stok Bahan Baku</strong> untuk mengelola dan mengedit nama bahan.
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#141715]">Stok Bahan Baku</h2>
          <p className="text-xs text-[#565E59]">
            Tambah, edit nama/satuan, dan sesuaikan stok tersinkron ke Firestore.
          </p>
        </div>

        <label className="relative block w-full sm:w-64">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama / SKU..."
            className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#D4D8D1] bg-white text-sm text-[#141715]"
          />
        </label>
      </div>

      {/* Form Tambah Bahan Baku */}
      <form
        onSubmit={handleCreateIngredient}
        className="p-4 rounded-2xl bg-white border border-[#E4E6E2] grid grid-cols-1 sm:grid-cols-6 gap-2.5"
      >
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Nama bahan baku *"
          className="sm:col-span-2 h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
          required
        />
        <input
          type="text"
          value={newUnit}
          onChange={(e) => setNewUnit(e.target.value)}
          placeholder="Satuan (gr/ml/pcs)"
          className="h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
        />
        <input
          type="number"
          value={newStock}
          onChange={(e) => setNewStock(e.target.value)}
          placeholder="Stok awal"
          className="h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
        />
        <input
          type="number"
          value={newMinStock}
          onChange={(e) => setNewMinStock(e.target.value)}
          placeholder="Min stok"
          className="h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
        />
        <button
          type="submit"
          className="h-10 px-3 rounded-xl bg-[#1B4332] text-white text-sm font-semibold flex items-center justify-center gap-1.5 hover:bg-[#143326] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tambah</span>
        </button>
      </form>

      {/* Daftar Bahan Baku */}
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
                    Stok: <strong>{ing.stock}</strong> {ing.unit} · Min: {ing.min_stock ?? 0}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setEditing({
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
                  <button
                    type="button"
                    onClick={() => handlers.onAdjustIngredientStock(ing.id, -1, 'koreksi -1')}
                    className="h-9 w-9 rounded-xl border border-[#E4E6E2] text-sm font-bold hover:bg-[#F9FAFB] cursor-pointer"
                  >
                    -
                  </button>
                  <button
                    type="button"
                    onClick={() => handlers.onAdjustIngredientStock(ing.id, 1, 'koreksi +1')}
                    className="h-9 w-9 rounded-xl border border-[#E4E6E2] text-sm font-bold hover:bg-[#F9FAFB] cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Modal Edit Nama & Detail Bahan Baku */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#141715]">Edit Bahan Baku</h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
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
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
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
                  value={editing.unit}
                  onChange={(e) => setEditing({ ...editing, unit: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#374151]">Stok Minimum</label>
                <input
                  type="number"
                  value={editing.minStock}
                  onChange={(e) => setEditing({ ...editing, minStock: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[#374151]">SKU (Opsional)</label>
              <input
                type="text"
                value={editing.sku}
                onChange={(e) => setEditing({ ...editing, sku: e.target.value })}
                className="w-full h-10 px-3 rounded-xl border border-[#D4D8D1] text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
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
    </div>
  );
}
