import { useSyncExternalStore } from 'react';

/**
 * How many writes are waiting on the phone to be sent — told by the features
 * that queue them, read by what would lose them: signing out, moving to
 * another company. Nothing of the writes themselves, only their count.
 */
let pending = 0;
const listeners = new Set<() => void>();

export function setPendingWrites(count: number): void {
  if (count !== pending) {
    pending = count;
    listeners.forEach((listener) => listener());
  }
}

export function pendingWrites(): number {
  return pending;
}

export function usePendingWrites(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
  );
}
