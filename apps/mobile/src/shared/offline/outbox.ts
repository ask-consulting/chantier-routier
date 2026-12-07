import { useSyncExternalStore } from 'react';
import { clearPendingRows } from './pending-rows';

/**
 * How many writes are waiting on the phone to be sent — told by the features
 * that queue them, read by what would lose them: signing out, moving to
 * another company. Nothing of the writes themselves, only their count.
 */
let pending = 0;
/** Each queue's own count: the roll call's taps, the receptions. */
const bySource = new Map<string, number>();
const listeners = new Set<() => void>();

export function setPendingWrites(source: string, count: number): void {
  bySource.set(source, count);
  const total = [...bySource.values()].reduce((sum, value) => sum + value, 0);
  if (total !== pending) {
    pending = total;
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

/**
 * Whether writes may leave, and since when. Leaving an account — signing out,
 * moving to another company — stops them first, before the session changes:
 * a write made for one account must never leave with another's token. The
 * send on its way is cancelled; the next ones wait until a queue is opened
 * for the account now signed in, or until the account stays the same.
 */
let paused = false;
let epoch = 0;
let controller = new AbortController();
const resumed = new Set<() => void>();

export interface WriteTicket {
  epoch: number;
  signal: AbortSignal;
}

/** What a send holds while it runs: null when writes are stopped. */
export function writeTicket(): WriteTicket | null {
  return paused ? null : { epoch, signal: controller.signal };
}

/** Whether a send begun with this ticket may go on. */
export function stillOpen(ticket: WriteTicket): boolean {
  return !paused && ticket.epoch === epoch;
}

export function stopWrites(): void {
  paused = true;
  epoch += 1;
  controller.abort();
  controller = new AbortController();
  clearPendingRows();
}

export function resumeWrites(): void {
  if (paused) {
    paused = false;
    resumed.forEach((listener) => listener());
  }
}

export function onWritesResumed(listener: () => void): () => void {
  resumed.add(listener);
  return () => resumed.delete(listener);
}
