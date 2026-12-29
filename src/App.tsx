import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  flushOfflineQueue,
  syncDocWithStatus,
  type SyncableRecord,
} from './firebase';
import {
  ManagementViews,
  type ManagementFinishedItem,
  type ManagementIngredient,
  type MenuPortHandlers,
} from './ManagementViews';

export interface Transaction extends SyncableRecord {
  id: string;
  total: number;
  status: 'paid' | 'void_requested' | 'voided';
  voidReason?: string;
  voidRequestedAt?: string;
  items: Array<{
    itemId: string;
    qty: number;
    ingredientDeductions?: Array<{ ingredientId: string; qty: number }>;
  }>;
}

export interface BundleItem extends SyncableRecord {
  id: string;
  name: string;
  price: number;
}

export interface AppState {
  updatedAt: string;
  ingredients: ManagementIngredient[];
  items: ManagementFinishedItem[];
  bundles: BundleItem[];
  transactions: Transaction[];
}

const INITIAL_STATE: AppState = {
  updatedAt: new Date().toISOString(),
  ingredients: [
    { id: 'ing-1', name: 'Kopi Bubuk', stock: 100, initial_stock: 100, unit: 'gr' },
  ],
  items: [{ id: 'item-1', name: 'Kopi Susu', price: 15000, stock: 20 }],
  bundles: [],
  transactions: [],
};

export function App() {
  const [state, setState] = useState<AppState>(INITIAL_STATE);
  const [activeTab, setActiveTab] = useState<
    'menu' | 'ingredients' | 'production' | 'bundles'
  >('ingredients');
  const [toast, setToast] = useState<string | null>(null);

  const stateRef = useRef<AppState>(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      void flushOfflineQueue().then((res) => {
        if (res.syncedIds.length > 0) {
          showToast(`Sinkron ${res.syncedIds.length} data antrean.`);
        }
      });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [showToast]);

  const handleCheckout = useCallback(
    (cartItems: Transaction['items'], total: number) => {
      const nowIso = new Date().toISOString();
      const current = stateRef.current;

      const itemDeductions = new Map<string, number>();
      const ingredientDeductions = new Map<string, number>();

      for (const line of cartItems) {
        itemDeductions.set(
          line.itemId,
          (itemDeductions.get(line.itemId) ?? 0) + line.qty
        );
        for (const ded of line.ingredientDeductions ?? []) {
          ingredientDeductions.set(
            ded.ingredientId,
            (ingredientDeductions.get(ded.ingredientId) ?? 0) + ded.qty * line.qty
          );
        }
      }

      const nextItems = current.items.map((item) => {
        const delta = itemDeductions.get(item.id);
        if (!delta) return item;
        return {
          ...item,
          stock: Math.max(0, item.stock - delta),
          updatedAt: nowIso,
        };
      });

      const nextIngredients = current.ingredients.map((ing) => {
        const delta = ingredientDeductions.get(ing.id);
        if (!delta) return ing;
        return {
          ...ing,
          stock: Math.max(0, ing.stock - delta),
          updatedAt: nowIso,
        };
      });

      const newTx: Transaction = {
        id: `tx-${Date.now()}`,
        total,
        status: 'paid',
        items: cartItems,
        updatedAt: nowIso,
      };

      setState((prev) => ({
        ...prev,
        items: nextItems,
        ingredients: nextIngredients,
        transactions: [newTx, ...prev.transactions],
        updatedAt: nowIso,
      }));

      void syncDocWithStatus('transactions', newTx);
      for (const item of nextItems) {
        if (itemDeductions.has(item.id)) {
          void syncDocWithStatus('items', item);
        }
      }
      for (const ing of nextIngredients) {
        if (ingredientDeductions.has(ing.id)) {
          void syncDocWithStatus('ingredients', ing);
        }
      }
      showToast('Transaksi tersimpan.');
    },
    [showToast]
  );

  const handleRequestVoid = useCallback(
    (txId: string, reason: string) => {
      const nowIso = new Date().toISOString();
      let targetTx: Transaction | null = null;

      setState((prev) => {
        const nextTransactions = prev.transactions.map((tx) => {
          if (tx.id !== txId) return tx;
          const updated: Transaction = {
            ...tx,
            status: 'void_requested',
            voidReason: reason,
            voidRequestedAt: nowIso,
            updatedAt: nowIso,
          };
          targetTx = updated;
          return updated;
        });

        return {
          ...prev,
          transactions: nextTransactions,
          updatedAt: nowIso,
        };
      });

      if (targetTx) {
        void syncDocWithStatus('transactions', targetTx);
        showToast('Pengajuan void dikirim.');
      }
    },
    [showToast]
  );

  const handleRestockIngredient = useCallback(
    (ingredientId: string, addedQty: number) => {
      const nowIso = new Date().toISOString();
      const target = stateRef.current.ingredients.find(
        (ing) => ing.id === ingredientId
      );
      if (!target) return;

      const updated: ManagementIngredient = {
        ...target,
        stock: target.stock + addedQty,
        updatedAt: nowIso,
      };

      setState((prev) => ({
        ...prev,
        ingredients: prev.ingredients.map((ing) =>
          ing.id === ingredientId ? updated : ing
        ),
        updatedAt: nowIso,
      }));

      void syncDocWithStatus('ingredients', updated);
      showToast('Stok bahan diperbarui.');
    },
    [showToast]
  );

  const handleRestockFinishedItem = useCallback(
    (itemId: string, addedQty: number) => {
      const nowIso = new Date().toISOString();
      const target = stateRef.current.items.find((item) => item.id === itemId);
      if (!target) return;

      const updated: ManagementFinishedItem = {
        ...target,
        stock: target.stock + addedQty,
        updatedAt: nowIso,
      };

      setState((prev) => ({
        ...prev,
        items: prev.items.map((item) => (item.id === itemId ? updated : item)),
        updatedAt: nowIso,
      }));

      void syncDocWithStatus('items', updated);
      showToast('Stok produk diperbarui.');
    },
    [showToast]
  );

  const handleProduceBatch = useCallback(
    (itemId: string, qty: number) => {
      handleRestockFinishedItem(itemId, qty);
      showToast(`Batch produksi +${qty} dicatat.`);
    },
    [handleRestockFinishedItem, showToast]
  );

  const handleSaveBundleItem = useCallback(
    (bundleId: string, name: string, price: number) => {
      const nowIso = new Date().toISOString();
      const bundle: BundleItem = { id: bundleId, name, price, updatedAt: nowIso };

      setState((prev) => {
        const exists = prev.bundles.some((b) => b.id === bundleId);
        const nextBundles = exists
          ? prev.bundles.map((b) => (b.id === bundleId ? bundle : b))
          : [bundle, ...prev.bundles];
        return { ...prev, bundles: nextBundles, updatedAt: nowIso };
      });

      void syncDocWithStatus('bundles', bundle);
      showToast('Bundling tersimpan.');
    },
    [showToast]
  );

  const menuPortProps: MenuPortHandlers = {
    onExportMenu: () => showToast('Export menu siap.'),
    onImportMenu: (file) => showToast(`Import ${file.name} diproses.`),
  };

  return (
    <main className="mx-auto max-w-4xl space-y-4 p-4">
      <div className="flex flex-wrap gap-2">
        {(['ingredients', 'menu', 'production', 'bundles'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`rounded px-3 py-1.5 text-sm ${
              activeTab === tab ? 'bg-slate-900 text-white' : 'border'
            }`}
          >
            {tab}
          </button>
        ))}
        <button
          type="button"
          onClick={() => handleCheckout([{ itemId: 'item-1', qty: 1 }], 15000)}
          className="rounded bg-emerald-700 px-3 py-1.5 text-sm text-white"
        >
          Test Checkout
        </button>
        {state.transactions[0] && (
          <button
            type="button"
            onClick={() => handleRequestVoid(state.transactions[0].id, 'Salah input')}
            className="rounded bg-amber-700 px-3 py-1.5 text-sm text-white"
          >
            Test Void
          </button>
        )}
      </div>

      <ManagementViews
        activeTab={activeTab}
        ingredients={state.ingredients}
        items={state.items}
        portHandlers={menuPortProps}
        onRestockIngredient={handleRestockIngredient}
        onRestockFinishedItem={handleRestockFinishedItem}
        onProduceBatch={handleProduceBatch}
        onSaveBundleItem={handleSaveBundleItem}
      />

      {toast && (
        <div className="fixed bottom-4 right-4 rounded bg-slate-900 px-4 py-2 text-sm text-white">
          {toast}
        </div>
      )}
    </main>
  );
}

export default App;
