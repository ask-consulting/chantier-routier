'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { SuccessIcon, WarningIcon } from '@/shared/lib/icons';

/** How long a confirmation stays in sight. Long enough to read a name; a screen reader has already said it. */
export const TOAST_MS = 5000;

/**
 * `success`, a thing done; `warning`, a thing not done that stops nothing —
 * the language not kept on the account, say.
 */
export type ToastTone = 'success' | 'warning';

/**
 * What a toast says: words, or an element that reads its own — rendered here,
 * it is worded in the language shown now, not the one when it was asked
 * (a language just changed, say).
 */
export type ToastMessage = ReactNode;

type Show = (message: ToastMessage, tone?: ToastTone) => void;

const ToastContext = createContext<Show | null>(null);

const TONES: Record<ToastTone, string> = {
  success: 'border-success bg-success-subtle text-success-on-subtle',
  warning: 'border-signal bg-signal-subtle text-signal-on-subtle',
};

/**
 * Where confirmations are said: a live region mounted once, empty, for the
 * whole application. A region that appears with its text already in it is
 * often not announced (VoiceOver above all); one that is there from the start
 * and receives the text is.
 *
 * A second confirmation, the same words or not, replaces the first and starts
 * its time again.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: ToastMessage; tone: ToastTone } | null>(null);
  const last = useRef(0);
  const show = useCallback<Show>((message, tone = 'success') => {
    last.current += 1;
    setToast({ id: last.current, message, tone });
  }, []);

  useEffect(() => {
    if (!toast) {
      return undefined;
    }
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 md:bottom-6"
      >
        {toast && (
          <p
            key={toast.id}
            className={cn('flex max-w-[90vw] items-center gap-2 rounded-control border px-4 py-3 text-sm shadow-overlay', TONES[toast.tone])}
            data-tone={toast.tone}
          >
            {toast.tone === 'warning' ? <WarningIcon className="size-4 shrink-0" aria-hidden /> : <SuccessIcon className="size-4 shrink-0" aria-hidden />}
            <span>{toast.message}</span>
          </p>
        )}
      </div>
    </ToastContext.Provider>
  );
}

/**
 * Says that something was done — after a window closes on success, say — or,
 * as a `warning`, that something on the side was not, and stops nothing.
 * Not for a refusal: that stays in the window, beside what to correct (`Alert`).
 */
export function useToast(): Show {
  const show = useContext(ToastContext);
  if (!show) {
    throw new Error('useToast needs a ToastProvider above it');
  }
  return show;
}
