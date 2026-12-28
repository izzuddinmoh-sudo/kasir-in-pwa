import { useEffect, useMemo, useState } from 'react';
import { Bluetooth, Check, Copy, Printer, Send, X } from 'lucide-react';
import type {
  MenuItem,
  OutletSettings,
  PaperWidth,
  PrintStation,
  ThermalTicket,
  Transaction,
} from '../lib/types';
import {
  buildAllStationTickets,
  getPairedBluetoothPrinters,
  isNativePrinterBridgeAvailable,
  printTicketsSequentially,
  type PairedBluetoothPrinter,
  type StationMacMap,
} from '../lib/printer';

interface ThermalPrintModalProps {
  open: boolean;
  transaction: Transaction | null;
  settings: OutletSettings;
  allItems: MenuItem[];
  onClose: () => void;
  initialStation?: PrintStation;
}

const MAC_STORAGE_KEY = 'til_printer_macs_v1';

function loadSavedMacs(settings: OutletSettings): Record<PrintStation, string> {
  const printers = settings.printers as
    | Partial<Record<PrintStation, { mac?: string }>>
    | undefined;

  const defaults: Record<PrintStation, string> = {
    customer: (printers?.customer?.mac || '').trim().toUpperCase(),
    kitchen: (printers?.kitchen?.mac || '').trim().toUpperCase(),
    bar: (printers?.bar?.mac || '').trim().toUpperCase(),
  };

  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(MAC_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<PrintStation, string>>;
    return {
      customer: (parsed.customer || defaults.customer || '').trim().toUpperCase(),
      kitchen: (parsed.kitchen || defaults.kitchen || '').trim().toUpperCase(),
      bar: (parsed.bar || defaults.bar || '').trim().toUpperCase(),
    };
  } catch {
    return defaults;
  }
}

export function ThermalPrintModal({
  open,
  transaction,
  settings,
  allItems,
  onClose,
  initialStation = 'customer',
}: ThermalPrintModalProps) {
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(settings.defaultPaperWidth);
  const [activeStation, setActiveStation] = useState<PrintStation>(initialStation);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const [isPrinting, setIsPrinting] = useState(false);
  const [pairedPrinters, setPairedPrinters] = useState<PairedBluetoothPrinter[]>([]);
  const [stationMacs, setStationMacs] = useState<Record<PrintStation, string>>(() =>
    loadSavedMacs(settings)
  );

  const hasNativeBridge = isNativePrinterBridgeAvailable();

  useEffect(() => {
    if (!open) return;
    setActiveStation(initialStation);
    const stationCfg = settings.printers?.[initialStation];
    setPaperWidth(stationCfg?.paperWidth || settings.defaultPaperWidth);
    setCopied(false);
    setNotice('');
    setStationMacs(loadSavedMacs(settings));
    setPairedPrinters(getPairedBluetoothPrinters());
  }, [open, initialStation, transaction?.id, settings]);

  const tickets = useMemo(() => {
    if (!transaction) return [];
    return buildAllStationTickets(transaction, settings, paperWidth, allItems);
  }, [transaction, settings, paperWidth, allItems]);

  if (!open || !transaction) return null;

  const currentTicket =
    tickets.find((t) => t.station === activeStation) || tickets[0];

  const handleSelectStation = (station: PrintStation) => {
    setActiveStation(station);
    const cfg = settings.printers?.[station];
    if (cfg?.paperWidth) {
      setPaperWidth(cfg.paperWidth);
    }
  };

  const handleUpdateMac = (station: PrintStation, mac: string) => {
    const cleaned = mac.trim().toUpperCase();
    setStationMacs((prev) => {
      const next: Record<PrintStation, string> = {
        ...prev,
        [station]: cleaned,
      };
      try {
        window.localStorage.setItem(MAC_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Abaikan jika storage penuh/terblokir
      }
      return next;
    });
  };

  const handleRefreshPairedPrinters = () => {
    const list = getPairedBluetoothPrinters();
    setPairedPrinters(list);
    setNotice(
      list.length > 0
        ? `Ditemukan ${list.length} printer Bluetooth ter-pair.`
        : 'Tidak ada printer Bluetooth ter-pair (atau buka di APK).'
    );
    window.setTimeout(() => setNotice(''), 2800);
  };

  const triggerRawbtAnchor = (ticket: ThermalTicket) => {
    if (!ticket.rawbtUrl) return;
    const anchor = document.createElement('a');
    anchor.href = ticket.rawbtUrl;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleCopyRawBT = async () => {
    if (!currentTicket || currentTicket.skipped) return;
    try {
      await navigator.clipboard.writeText(currentTicket.rawbtUrl);
      setCopied(true);
      setNotice('URL RawBT disalin ke clipboard.');
      window.setTimeout(() => {
        setCopied(false);
        setNotice('');
      }, 2200);
    } catch {
      setNotice('Gagal menyalin otomatis. Gunakan tombol Cetak RawBT atau Print Browser.');
    }
  };

  const handleBrowserPrint = () => {
    if (!currentTicket || currentTicket.skipped) return;
    window.print();
  };

  const handleStationPrint = async () => {
    if (!currentTicket || currentTicket.skipped || isPrinting) return;
    setIsPrinting(true);
    try {
      const macMap: StationMacMap = { [currentTicket.station]: stationMacs[currentTicket.station] };
      const [res] = await printTicketsSequentially([currentTicket], macMap, {
        delayMs: 0,
        fallbackToRawbt: triggerRawbtAnchor,
      });

      if (res?.mode === 'native-bt') {
        setNotice(
          `Dikirim langsung ke BT ${currentTicket.label} (${stationMacs[currentTicket.station]}).`
        );
      } else {
        setNotice(`Perintah RawBT dikirim untuk stasiun ${currentTicket.label}.`);
      }
      window.setTimeout(() => setNotice(''), 2800);
    } finally {
      setIsPrinting(false);
    }
  };

  const preferBrowser = currentTicket?.method === 'browser';

  const handlePrintAllStations = async () => {
    const active = tickets.filter((t) => t.enabled && !t.skipped);
    if (active.length === 0 || isPrinting) return;
    setIsPrinting(true);
    try {
      const results = await printTicketsSequentially(active, stationMacs, {
        delayMs: 450,
        fallbackToRawbt: triggerRawbtAnchor,
      });
      const btCount = results.filter((r) => r.mode === 'native-bt').length;
      const rawbtCount = results.filter((r) => r.mode === 'rawbt').length;
      setNotice(
        `Terkirim ke ${active.length} stasiun (BT Langsung: ${btCount}, RawBT: ${rawbtCount}).`
      );
      window.setTimeout(() => setNotice(''), 3200);
    } finally {
      setIsPrinting(false);
    }
  };

  const activeCount = tickets.filter((t) => t.enabled && !t.skipped).length;
  const currentMac = stationMacs[activeStation] || '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Routing Struk Thermal"
    >
      <div className="flex max-h-[92vh] w-full max-w-md flex-col rounded-t-2xl border border-[#E4E6E2] bg-white sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[#E4E6E2] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#141715]">
              Routing 3 Struk Thermal ({activeCount}/3 Aktif)
            </h2>
            <p className="mt-0.5 text-xs text-[#565E59] tabular-nums">
              {transaction.orderNo} · {transaction.tableOrQueue || 'Takeaway'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau struk"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#565E59] hover:bg-[#F2F4F1] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Station selector, paper size & Bluetooth MAC mapping */}
        <div className="space-y-3 border-b border-[#E4E6E2] px-5 py-3">
          <div className="flex items-center gap-1 rounded-xl bg-[#F2F4F1] p-1">
            {tickets.map((ticket) => {
              const active = ticket.station === activeStation;
              return (
                <button
                  key={ticket.station}
                  type="button"
                  onClick={() => handleSelectStation(ticket.station)}
                  className={`flex h-9 flex-1 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-white text-[#141715] shadow-xs'
                      : 'text-[#565E59] hover:text-[#141715]'
                  }`}
                >
                  <span>{ticket.station === 'customer' ? 'Kasir' : ticket.label}</span>
                  <span className="font-mono text-[10px] opacity-70">
                    {!ticket.enabled ? 'OFF' : ticket.skipped ? '—' : ticket.itemCount}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[#565E59]">
              Kertas ({hasNativeBridge && currentMac ? 'BT Langsung' : currentTicket.method === 'browser' ? 'Browser Print' : 'RawBT'})
            </span>
            <div className="flex items-center gap-1 rounded-lg bg-[#F2F4F1] p-0.5">
              {(['58mm', '57x40mm'] as PaperWidth[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setPaperWidth(w)}
                  className={`h-8 rounded-md px-3 font-mono text-xs font-medium transition-colors cursor-pointer ${
                    paperWidth === w
                      ? 'bg-white text-[#141715] shadow-xs'
                      : 'text-[#565E59] hover:text-[#141715]'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-[#E4E6E2] bg-[#F9FAF8] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#141715]">
                <Bluetooth className="h-3.5 w-3.5 text-[#2563EB]" />
                MAC {currentTicket.station === 'customer' ? 'Kasir' : currentTicket.label}
              </span>
              <button
                type="button"
                onClick={handleRefreshPairedPrinters}
                className="rounded-md border border-[#D4D8D2] bg-white px-2 py-0.5 text-[10px] font-medium text-[#141715] hover:bg-[#F2F4F1] cursor-pointer"
              >
                Scan Paired
              </button>
            </div>

            {pairedPrinters.length > 0 && (
              <select
                value={pairedPrinters.some((p) => p.mac === currentMac) ? currentMac : ''}
                onChange={(e) => handleUpdateMac(activeStation, e.target.value)}
                className="h-8 w-full rounded-lg border border-[#D4D8D2] bg-white px-2 font-mono text-[11px] text-[#141715]"
              >
                <option value="">-- Pilih dari perangkat Bluetooth ter-pair --</option>
                {pairedPrinters.map((p) => (
                  <option key={p.mac} value={p.mac}>
                    {p.name} ({p.mac})
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              value={currentMac}
              onChange={(e) => handleUpdateMac(activeStation, e.target.value)}
              placeholder="Contoh: 66:32:44:11:22:33"
              className="h-8 w-full rounded-lg border border-[#D4D8D2] bg-white px-2.5 font-mono text-[11px] text-[#141715] placeholder:text-[#9CA39F]"
            />
          </div>
        </div>

        {/* Receipt preview */}
        <div className="flex-1 overflow-y-auto bg-[#F6F7F5] p-5">
          {!currentTicket.enabled ? (
            <div className="rounded-xl border border-dashed border-[#D0D5CE] bg-white px-4 py-10 text-center">
              <p className="text-sm font-medium text-[#141715]">
                Printer {currentTicket.label} dinonaktifkan
              </p>
              <p className="mt-1 text-xs text-[#565E59]">
                Aktifkan kembali di menu Pengaturan bila ingin mencetak stasiun ini.
              </p>
            </div>
          ) : currentTicket.skipped ? (
            <div className="rounded-xl border border-dashed border-[#D0D5CE] bg-white px-4 py-10 text-center">
              <p className="text-sm font-medium text-[#141715]">
                Stasiun {currentTicket.label} dilewati
              </p>
              <p className="mt-1 text-xs text-[#565E59]">
                Tidak ada item untuk stasiun {currentTicket.label} pada transaksi ini.
              </p>
            </div>
          ) : (
            <div className="mx-auto w-fit max-w-full rounded-md border border-[#E0E3DD] bg-white p-4">
              <pre
                id="thermal-print-area"
                data-width={paperWidth}
                className="font-mono text-[11px] leading-[1.4] text-[#141715] whitespace-pre overflow-x-auto"
              >
                {currentTicket.text}
              </pre>
            </div>
          )}

          {!currentTicket.skipped && activeStation !== 'customer' && (
            <p className="mt-3 text-center text-[11px] text-[#565E59]">
              Struk {currentTicket.label} sengaja tidak menampilkan harga.
            </p>
          )}

          {notice && (
            <p className="mt-2.5 text-center text-xs font-medium text-accent">
              {notice}
            </p>
          )}
        </div>

        {/* Actions */}
        <div className="space-y-2 border-t border-[#E4E6E2] bg-white px-5 py-4 pb-safe">
          {activeCount > 1 && (
            <button
              type="button"
              disabled={isPrinting}
              onClick={() => void handlePrintAllStations()}
              className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {isPrinting
                ? 'Mengirim ke Printer...'
                : `Cetak Semua ${activeCount} Printer (Kasir, Dapur, Bar)`}
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={currentTicket.skipped || isPrinting}
              onClick={() => void handleStationPrint()}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer ${
                preferBrowser || activeCount > 1
                  ? 'border border-[#D4D8D2] bg-white text-[#141715] hover:bg-[#F2F4F1]'
                  : 'bg-accent text-white'
              }`}
            >
              <Send className="h-3.5 w-3.5" />
              {hasNativeBridge && currentMac ? 'BT' : 'RawBT'} (
              {currentTicket.station === 'customer' ? 'Kasir' : currentTicket.label})
            </button>
            <button
              type="button"
              disabled={currentTicket.skipped || isPrinting}
              onClick={handleBrowserPrint}
              className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer ${
                preferBrowser && activeCount <= 1
                  ? 'bg-accent text-white'
                  : 'border border-[#D4D8D2] bg-white text-[#141715] hover:bg-[#F2F4F1]'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              Print Browser
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={currentTicket.skipped}
              onClick={() => void handleCopyRawBT()}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-[#E4E6E2] bg-[#F6F7F5] px-3 text-xs font-medium text-[#3F4641] hover:bg-[#EBEEEA] disabled:opacity-40 cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Tersalin' : 'Salin rawbt:'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center justify-center rounded-xl border border-[#E4E6E2] bg-white px-3 text-xs font-medium text-[#141715] hover:bg-[#F2F4F1] cursor-pointer"
            >
              Selesai
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
