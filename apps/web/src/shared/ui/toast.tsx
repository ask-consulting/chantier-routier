'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { SuccessIcon } from '@/shared/lib/icons';

/** How long a confirmation stays in sight. Long enough to read a name; a screen reader has already said it. */
export const TOAST_MS = 5000;

const ToastContext = createContext<((message: string) => void) | null>(null);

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
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const last = useRef(0);
  const show = useCallback((message: string) => {
    last.current += 1;
    setToast({ id: last.current, message });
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
            className="flex max-w-[90vw] items-center gap-2 rounded-control border border-success bg-success-subtle px-4 py-3 text-sm text-success-on-subtle shadow-overlay"
          >
            <SuccessIcon className="size-4 shrink-0" aria-hidden />
            <span>{toast.message}</span>
          </p>
        )}
      </div>
    </ToastContext.Provider>
  );
}

/**
 * Says that something was done — after a window closes on success, say.
 * Not for a refusal: that stays in the window, beside what to correct (`Alert`).
 */
export function useToast(): (message: string) => void {
  const show = useContext(ToastContext);
  if (!show) {
    throw new Error('useToast needs a ToastProvider above it');
  }
  return show;
}
