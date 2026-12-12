import { AlertCircle, Check, Copy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface CopyButtonProps {
  text: string;
  label?: string;
  shortLabel?: string;
  copiedLabel?: string;
  errorLabel?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  className?: string;
}

type CopyState = 'idle' | 'copied' | 'error';

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label = 'Copy',
  shortLabel,
  copiedLabel = 'Copied',
  errorLabel = 'Copy failed',
  variant = 'secondary',
  className = '',
}: CopyButtonProps) {
  const [status, setStatus] = useState<CopyState>('idle');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }

    const success = await copyTextToClipboard(text);
    if (success) {
      setStatus('copied');
      timerRef.current = window.setTimeout(() => setStatus('idle'), 1800);
    } else {
      setStatus('error');
      timerRef.current = window.setTimeout(() => setStatus('idle'), 3200);
    }
  }, [text]);

  const baseStyles =
    'inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 min-h-[44px] sm:min-h-[40px] px-3.5 sm:px-4 py-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500';

  const variantStyles = {
    primary:
      status === 'copied'
        ? 'bg-emerald-600 text-white'
        : status === 'error'
          ? 'bg-rose-700 text-white'
          : 'bg-indigo-600 text-white hover:bg-indigo-500',
    secondary:
      status === 'copied'
        ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-700/60'
        : status === 'error'
          ? 'bg-rose-950/60 text-rose-200 border border-rose-500/60'
          : 'bg-[#161F31] text-slate-200 border border-slate-700/80 hover:bg-[#1C273D] hover:text-white',
    ghost:
      status === 'copied'
        ? 'text-emerald-300 bg-emerald-950/40'
        : status === 'error'
          ? 'text-rose-300 bg-rose-950/40'
          : 'text-slate-300 hover:text-white hover:bg-slate-800/70',
  }[variant];

  return (
    <div className="inline-flex flex-col items-end gap-1 max-w-full">
      <button
        type="button"
        onClick={handleCopy}
        className={`${baseStyles} ${variantStyles} ${className}`}
        aria-live="polite"
      >
        {status === 'copied' ? (
          <Check className="w-4 h-4 shrink-0" />
        ) : status === 'error' ? (
          <AlertCircle className="w-4 h-4 shrink-0" />
        ) : (
          <Copy className="w-4 h-4 shrink-0" />
        )}
        {status === 'copied' ? (
          <span>{copiedLabel}</span>
        ) : status === 'error' ? (
          <span>{errorLabel}</span>
        ) : shortLabel ? (
          <>
            <span className="sm:hidden">{shortLabel}</span>
            <span className="hidden sm:inline">{label}</span>
          </>
        ) : (
          <span>{label}</span>
        )}
      </button>
      {status === 'error' && (
        <span role="alert" className="text-[11px] text-rose-300 text-right">
          Clipboard blocked — select text and press Ctrl/Cmd+C.
        </span>
      )}
    </div>
  );
}
