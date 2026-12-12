import { useSyncExternalStore } from 'react';
import type { Kept } from './device-store';

/**
 * The queues whose last write the phone refused — its storage full, say: what
 * was entered is in memory only, and lost if the app closes before it is sent.
 * Each queue writes itself whole at every change, so the next change tries
 * again, and its success clears it.
 */
const notKept = new Set<string>();
const listeners = new Set<() => void>();

function mark(source: string, on: boolean): void {
  if (notKept.has(source) === on) {
    return;
  }
  if (on) {
    notKept.add(source);
  } else {
    notKept.delete(source);
  }
  listeners.forEach((listener) => listener());
}

/** What became of a queue's write. `closed`: the account was left, nothing is to be kept for it. An empty queue has nothing to lose. */
export const told = (source: string, outcome: Kept, waiting: number): void => mark(source, outcome === 'failed' && waiting > 0);

/** The account left: nothing said of its queue to the next one. */
export const forgetNotKept = (source: string): void => mark(source, false);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useAnyNotKept = (): boolean => useSyncExternalStore(subscribe, () => notKept.size > 0);

/** Whether that queue is in memory only: its screens then never say « kept on the phone ». */
export const useNotKept = (source: string): boolean => useSyncExternalStore(subscribe, () => notKept.has(source));

/** Words that say an entry is kept on the phone — or, when it is not, the words that say so. */
export function useKeptWords(source: string): (key: string) => string {
  const missing = useNotKept(source);
  return (key) => (missing ? 'notKept.entry' : key);
}
