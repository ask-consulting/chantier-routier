import { useSyncExternalStore } from 'react';

/**
 * Where a write on the phone stands, as « Envois en attente » says it
 * (docs/23): offline, nothing leaves at the time it would — waiting it is.
 */
export type PendingState = { kind: 'waiting' } | { kind: 'later'; at: number } | { kind: 'refused'; reason: string } | { kind: 'photoLost' };

/** What a queue says of one of its writes — never an amount, a note's text or a technical id. */
export interface PendingDescription {
  queuedAt: number;
  worksiteId: string;
  /** The i18n key of the kind of write: « Dépense », « Contrôle »… */
  what: string;
  detail: { key: string; values: Record<string, string | number> };
  /** The refusal, as the i18n key the queue already keeps. */
  refusal?: string;
  /** Held until the person retakes its photo, or says to send without. */
  photoLost?: boolean;
  /** The feature's screen, where a lost photo is retaken or a refused key started again. */
  openHref?: string;
}

export interface PendingRow extends Omit<PendingDescription, 'refusal' | 'photoLost'> {
  source: string;
  /** Stable inside its queue. */
  key: string;
  state: PendingState;
  /** Offered only when it waits on its own timer, the network is there and its queue sends nothing now. */
  retryNow?(): void;
  /** Given up — after the person confirmed it. */
  discard?(): void;
}

/**
 * The rows of every queue of the account signed in, in memory only: each queue
 * publishes its own under its source and takes them back when its account is
 * left; stopping the writes empties them all.
 */
const bySource = new Map<string, readonly PendingRow[]>();
const listeners = new Set<() => void>();
let rows: readonly PendingRow[] = [];

function changed(): void {
  rows = [...bySource.values()].flat().sort((a, b) => a.queuedAt - b.queuedAt);
  listeners.forEach((listener) => listener());
}

export function setPendingRows(source: string, next: readonly PendingRow[]): void {
  if (next.length === 0 && !bySource.has(source)) {
    return;
  }
  if (next.length === 0) {
    bySource.delete(source);
  } else {
    bySource.set(source, next);
  }
  changed();
}

export function clearPendingRows(): void {
  if (bySource.size > 0) {
    bySource.clear();
    changed();
  }
}

/** The oldest first: the order they were entered. */
export function pendingRows(): readonly PendingRow[] {
  return rows;
}

export function usePendingRows(): readonly PendingRow[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => rows,
  );
}
