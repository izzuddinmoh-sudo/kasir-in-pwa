import React, { useMemo, useState } from 'react';
import { Pencil, X, Check } from 'lucide-react';
import type { Ingredient, MenuItem } from '../lib/types';
import { formatRupiah } from '../lib/format';

export interface IngredientEditPayload {
  id: string;
  name: string;
  unit: string;
  stock: number;
  min_stock: number;
  avg_cost_per_unit: number;
}

interface StockModalSummaryAndEditorProps {
  ingredients: Ingredient[];
  finishedItems: MenuItem[];
  onSaveIngredientEdit: (payload: IngredientEditPayload) => void;
}

export const StockModalSummaryAndEditor: React.FC<StockModalSummaryAndEditorProps> = ({
  ingredients,
  finishedItems,
  onSaveIngredientEdit,
}) => {
  const [editing, setEditing] = useState<IngredientEditPayload | null>(null);

  const valuation = useMemo(() => {
    const ingredientCapital = ingredients.reduce(
      (sum, ing) => sum + Math.max(0, ing.stock) * Math.max(0, ing.avg_cost_per_unit || 0),
      0
    );
    const finishedCapital = finishedItems.reduce(
      (sum, it) => sum + Math.max(0, it.stock) * Math.max(0, it.avg_cost_per_unit || 0),
      0
    );
    const finishedProjectedRevenue = finishedItems.reduce(
      (sum, it) => sum + Math.max(0, it.stock) * Math.max(0, it.sell_price || 0),
      0
    );
    const totalCapital = ingredientCapital + finishedCapital;
    return {
      ingredientCapital,
      finishedCapital,
      finishedProjectedRevenue,
      totalCapital,
    };
  }, [ingredients, finishedItems]);

  const openEditor = (ing: Ingredient) => {
    setEditing({
      id: ing.id,
      name: ing.name,
      unit: ing.unit,
      stock: ing.stock,
      min_stock: ing.min_stock,
      avg_cost_per_unit: ing.avg_cost_per_unit || 0,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    onSaveIngredientEdit({
      ...editing,
      name: editing.name.trim() || 'Bahan',
      stock: Math.max(0, Number(editing.stock) || 0),
      min_stock: Math.max(0, Number(editing.min_stock) || 0),
      avg_cost_per_unit: Math.max(0, Number(editing.avg_cost_per_unit) || 0),
    });
    setEditing(null);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="text-[12px] text-[#565E59]">Modal Bahan Baku</div>
          <div className="text-[18px] font-bold text-[#141715] tabular-nums mt-1">
            {formatRupiah(valuation.ingredientCapital)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="text-[12px] text-[#565E59]">Modal Barang Jadi</div>
          <div className="text-[18px] font-bold text-[#141715] tabular-nums mt-1">
            {formatRupiah(valuation.finishedCapital)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="text-[12px] text-[#565E59]">Total Modal Stok Cafe</div>
          <div className="text-[18px] font-bold text-accent tabular-nums mt-1">
            {formatRupiah(valuation.totalCapital)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E4E6E2] p-4">
          <div className="text-[12px] text-[#565E59]">Proyeksi Omzet Barang Jadi</div>
          <div className="text-[18px] font-bold text-[#166534] tabular-nums mt-1">
            {formatRupiah(valuation.finishedProjectedRevenue)}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-[#E4E6E2] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E4E6E2] font-bold text-[14px]">
          Daftar Bahan Baku &amp; Edit Cepat
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px] text-[13px]">
            <thead>
              <tr className="border-b border-[#E4E6E2] bg-[#FAFBFA] text-[11px] font-bold uppercase tracking-wider text-[#565E59]">
                <th className="py-2.5 px-4">Bahan</th>
                <th className="py-2.5 px-3 text-right">Stok</th>
                <th className="py-2.5 px-3 text-right">Min Stok</th>
                <th className="py-2.5 px-3 text-right">HPP / Satuan</th>
                <th className="py-2.5 px-3 text-right">Nilai Modal</th>
                <th className="py-2.5 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E6E2]/80">
              {ingredients.map((ing) => {
                const modal = Math.max(0, ing.stock) * Math.max(0, ing.avg_cost_per_unit || 0);
                return (
                  <tr key={ing.id}>
                    <td className="py-2.5 px-4 font-semibold">{ing.name}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {ing.stock} {ing.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-[#565E59]">
                      {ing.min_stock} {ing.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatRupiah(ing.avg_cost_per_unit || 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-bold text-accent">
                      {formatRupiah(modal)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditor(ing)}
                        className="h-8 px-2.5 rounded-lg border border-[#D4D8D1] bg-white hover:bg-[#F2F4F1] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6E2] p-5 space-y-3 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-bold">Edit Stok &amp; HPP Bahan</h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#F2F4F1] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-[13px]">
              <label className="block">
                <span className="text-[#565E59] font-medium">Nama Bahan</span>
                <input
                  type="text"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="mt-1 w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                  required
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[#565E59] font-medium">Stok Fisik</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={editing.stock}
                    onChange={(e) =>
                      setEditing({ ...editing, stock: Number(e.target.value) })
                    }
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                    required
                  />
                </label>
                <label className="block">
                  <span className="text-[#565E59] font-medium">Satuan</span>
                  <input
                    type="text"
                    value={editing.unit}
                    onChange={(e) => setEditing({ ...editing, unit: e.target.value })}
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-[#D4D8D1]"
                    required
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[#565E59] font-medium">Min Stok</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={editing.min_stock}
                    onChange={(e) =>
                      setEditing({ ...editing, min_stock: Number(e.target.value) })
                    }
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-[#565E59] font-medium">HPP / Satuan (Rp)</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={editing.avg_cost_per_unit}
                    onChange={(e) =>
                      setEditing({ ...editing, avg_cost_per_unit: Number(e.target.value) })
                    }
                    className="mt-1 w-full h-10 px-3 rounded-xl border border-[#D4D8D1] tabular-nums"
                  />
                </label>
              </div>

              <div className="rounded-xl bg-[#F6F7F5] px-3 py-2 flex items-center justify-between text-[12px]">
                <span className="text-[#565E59]">Nilai Modal Setelah Edit</span>
                <span className="font-bold text-accent tabular-nums">
                  {formatRupiah(
                    Math.max(0, editing.stock) * Math.max(0, editing.avg_cost_per_unit)
                  )}
                </span>
              </div>
            </div>

            <div className="pt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-10 px-4 rounded-xl border border-[#D4D8D1] text-[13px] font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="h-10 px-4 rounded-xl bg-accent text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Simpan &amp; Sync</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
