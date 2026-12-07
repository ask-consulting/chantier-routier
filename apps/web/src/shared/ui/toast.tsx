'use client';

import { useEffect } from 'react';
import { SuccessIcon } from '@/shared/lib/icons';

/** How long a confirmation stays: long enough to read a name, short enough not to linger. */
export const TOAST_MS = 5000;

/**
 * A short confirmation that something was done — after a window closes on
 * success, say, so the person knows it worked. Announced (`role="status"`),
 * with an icon as well as a colour, and gone by itself after `TOAST_MS`.
 *
 * Not for a refusal: that stays in the window, beside what to correct (`Alert`).
 */
export function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, TOAST_MS);
    return () => clearTimeout(timer);
  }, [message, onDone]);

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-20 z-50 mx-auto flex w-fit max-w-[90vw] items-center gap-2 rounded-control border border-success bg-success-subtle px-4 py-3 text-sm text-success-on-subtle shadow-overlay md:bottom-6"
    >
      <SuccessIcon className="size-4 shrink-0" aria-hidden />
      <span>{message}</span>
    </div>
  );
}
