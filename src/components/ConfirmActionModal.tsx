import { AlertTriangle, RotateCcw, X } from 'lucide-react';
import { useEffect } from 'react';

interface ConfirmActionModalProps {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  isBusy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmActionModal({
  title,
  description,
  details,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  isBusy = false,
  onConfirm,
  onCancel,
}: ConfirmActionModalProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isBusy, onCancel]);

  const isDanger = tone === 'danger';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={() => {
        if (!isBusy) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-700/90 bg-[#111827] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span
              className={`mt-0.5 w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                isDanger
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                  : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400'
              }`}
            >
              {isDanger ? (
                <AlertTriangle className="w-4 h-4" />
              ) : (
                <RotateCcw className="w-4 h-4" />
              )}
            </span>
            <h2 id="confirm-modal-title" className="text-base font-semibold text-slate-100 leading-snug">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isBusy}
            aria-label="Close confirmation dialog"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/80 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-slate-300 leading-relaxed">{description}</p>
          {details && details.length > 0 && (
            <ul className="rounded-lg border border-slate-800 bg-[#0D1422] px-3.5 py-3 space-y-1.5 text-xs text-slate-300">
              {details.map((line, index) => (
                <li key={index} className="leading-relaxed">
                  • {line}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#0D1422] flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={isBusy}
            className="inline-flex items-center justify-center rounded-lg text-sm font-medium text-slate-300 border border-slate-700/80 hover:bg-slate-800/80 hover:text-white transition-colors min-h-[42px] sm:min-h-[38px] px-4 cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isBusy}
            className={`inline-flex items-center justify-center rounded-lg text-sm font-semibold text-white transition-colors min-h-[42px] sm:min-h-[38px] px-4 cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 ${
              isDanger
                ? 'bg-rose-600 hover:bg-rose-500 focus-visible:outline-rose-500'
                : 'bg-indigo-600 hover:bg-indigo-500 focus-visible:outline-indigo-500'
            }`}
          >
            {isBusy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
