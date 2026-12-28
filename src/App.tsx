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
