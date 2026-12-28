import { useEffect, useState } from 'react';
import { Delete, X } from 'lucide-react';
import { verifyOwnerPin } from '../lib/security';

interface PinModalProps {
  open: boolean;
  title: string;
  description: string;
  onSuccess: () => void;
  onCancel: () => void;
  onFailedAttempt?: (attemptsLeft: number) => void;
  onLocked?: (seconds: number) => void;
}

export function PinModal({
  open,
  title,
  description,
  onSuccess,
  onCancel,
  onFailedAttempt,
}: PinModalProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!open) {
      setPin('');
      setError('');
      setChecking(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const submitPin = async (value: string) => {
      if (value.length < 4 || checking) return;
      setChecking(true);
      try {
        const result = await verifyOwnerPin(value);
        if (result.ok) {
          setPin('');
          setError('');
          onSuccess();
          return;
        }
        setPin('');
        setError('PIN salah. Silakan coba lagi.');
        onFailedAttempt?.(0);
      } finally {
        setChecking(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
        return;
      }
      if (checking) return;
      if (/^\d$/.test(e.key)) {
        setPin((prev) => (prev.length < 8 ? prev + e.key : prev));
        setError('');
      } else if (e.key === 'Backspace') {
        setPin((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && pin.length >= 4) {
        void submitPin(pin);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, checking, pin, onCancel, onSuccess, onFailedAttempt]);

  if (!open) return null;

  const appendDigit = (digit: string) => {
    if (checking) return;
    setError('');
    setPin((prev) => (prev.length < 8 ? prev + digit : prev));
  };

  const removeDigit = () => {
    if (checking) return;
    setPin((prev) => prev.slice(0, -1));
  };

  const submit = async (value: string) => {
    if (value.length < 4 || checking) return;
    setChecking(true);
    try {
      const result = await verifyOwnerPin(value);
      if (result.ok) {
        setPin('');
        setError('');
        onSuccess();
        return;
      }
      setPin('');
      setError('PIN salah. Silakan coba lagi.');
      onFailedAttempt?.(0);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4 touch-manipulation"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-modal-title"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="w-full max-w-xs rounded-t-2xl border border-[#E4E6E2] bg-white p-5 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="pin-modal-title" className="text-base font-semibold text-[#141715]">
              {title}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#565E59]">{description}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Tutup modal PIN"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#565E59] hover:bg-[#F2F4F1] cursor-pointer touch-manipulation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* PIN display */}
        <div className="mt-5 flex h-12 items-center justify-center gap-2.5 rounded-xl border border-[#D8DCD6] bg-[#F6F7F5]">
          {pin.length === 0 ? (
            <span className="text-xs text-[#737C76]">Masukkan PIN Owner</span>
          ) : (
            Array.from({ length: pin.length }).map((_, idx) => (
              <span
                key={idx}
                className="h-2.5 w-2.5 rounded-full bg-[#1B4332]"
                aria-hidden="true"
              />
            ))
          )}
        </div>

        {error && (
          <p className="mt-2.5 text-center text-xs font-medium text-[#991B1B]" role="alert">
            {error}
          </p>
        )}

        {/* Keypad */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={checking}
              onClick={() => appendDigit(digit)}
              className="flex h-12 items-center justify-center rounded-xl border border-[#E4E6E2] bg-white font-mono text-lg font-medium text-[#141715] transition-colors hover:bg-[#F2F4F1] active:scale-[0.98] disabled:opacity-45 cursor-pointer touch-manipulation"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            disabled={checking}
            onClick={() => {
              setPin('');
              setError('');
            }}
            className="flex h-12 items-center justify-center rounded-xl border border-[#E4E6E2] bg-[#F6F7F5] text-xs font-medium text-[#565E59] hover:bg-[#EBEEEA] disabled:opacity-45 cursor-pointer touch-manipulation"
          >
            Hapus
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={() => appendDigit('0')}
            className="flex h-12 items-center justify-center rounded-xl border border-[#E4E6E2] bg-white font-mono text-lg font-medium text-[#141715] transition-colors hover:bg-[#F2F4F1] active:scale-[0.98] disabled:opacity-45 cursor-pointer touch-manipulation"
          >
            0
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={removeDigit}
            aria-label="Hapus satu digit"
            className="flex h-12 items-center justify-center rounded-xl border border-[#E4E6E2] bg-[#F6F7F5] text-[#141715] hover:bg-[#EBEEEA] disabled:opacity-45 cursor-pointer touch-manipulation"
          >
            <Delete className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          disabled={checking || pin.length < 4}
          onClick={() => void submit(pin)}
          className="mt-4 h-12 w-full rounded-xl bg-[#1B4332] text-sm font-semibold text-white transition-colors hover:bg-[#153527] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer touch-manipulation"
        >
          {checking ? 'Memverifikasi...' : 'Verifikasi PIN'}
        </button>

        <p className="mt-3 text-center text-[11px] text-[#737C76]">
          Hash SHA-256 + salt · Percobaan salah dicatat di audit log
        </p>
      </div>
    </div>
  );
}
