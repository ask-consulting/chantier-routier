import { onlineManager } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { SessionChangedError } from '@/shared/api/http-client';
import { useOnline } from '@/shared/api/online';
import type { Kept } from './device-store';
import { forgetNotKept, told } from './not-kept';
import { onWritesResumed, setPendingWrites, stillOpen, writeTicket } from './outbox';
import { setPendingRows, type PendingDescription, type PendingRow, type PendingState } from './pending-rows';
import { MAX_RETRY_DELAY_MS, retryDelay } from './retry';

/** What every queued write carries: its key, its tries, and a refusal once the API said no. */
export interface QueuedWrite {
  key: string;
  attempts: number;
  nextTryAt: number;
  refused?: unknown;
}

/** One send under way: who it is for, how to cancel it, and the queue as it is now. */
export interface SendRun<T extends QueuedWrite> {
  owner: string;
  signal: AbortSignal;
  /** Whether the send may go on: the account still the same, writes not stopped. */
  open(): boolean;
  /** The write as it is in the queue now — `undefined` once given up. */
  find(key: string): T | undefined;
  update(key: string, change: (item: T) => T | null): Promise<void>;
}

/**
 * What a send ended with:
 * - `sent`: the API has it — it leaves the queue;
 * - `next`: held or given up meanwhile — the next one goes;
 * - `stop`: the account was left or writes stopped — nothing more now.
 */
export type SendResult = 'sent' | 'next' | 'stop';

/**
 * A failed send: `session` keeps it for the same account and stops; otherwise
 * how the write changes — tried later, or refused. A refused one lets the next
 * go; `goOn` lets it go whatever the change (the same write under a new key).
 */
export type Failure<T> = { kind: 'session' } | { kind: 'change'; change: (item: T) => T | null; goOn?: boolean };

/** What makes one queue unlike another; the rest is the same for all. */
export interface WriteQueueSpec<T extends QueuedWrite> {
  /** The name its count goes under in `setPendingWrites`. */
  source: string;
  read(accountId: string): Promise<{ queue: T[]; dropped: number }>;
  keep(accountId: string, queue: readonly T[]): Promise<Kept>;
  /** The person has read that some were given up; without it, only the count on screen goes. */
  forgetDropped?(accountId: string): Promise<void>;
  nextDue(queue: readonly T[], now: number): T | undefined;
  /** Those still to leave — the count told to signing out. */
  waiting(queue: readonly T[]): readonly T[];
  /** Waiting on its own timer: tried before, neither refused nor held. */
  timed(item: T): boolean;
  send(item: T, run: SendRun<T>): Promise<SendResult>;
  /** Once a write is off the queue, the account still the same: what follows it — screens read again. */
  afterSent?(owner: string, item: T): void;
  failed(item: T, error: unknown): Failure<T>;
  /** What « Envois en attente » shows of a write (docs/23); without it, the queue shows nothing there. */
  describe?(item: T): PendingDescription;
  /** Gives a write up, its photos with it: offered there once the person confirms. */
  discard?(owner: string, key: string): void;
}

/** The usual change after a failure: tried again later, waiting longer each time. */
export const tryLater = <T extends QueuedWrite>(item: T): T => ({ ...item, attempts: item.attempts + 1, nextTryAt: Date.now() + retryDelay(item.attempts + 1) });

export interface WriteQueue<T extends QueuedWrite> {
  items: readonly T[];
  dropped: number;
  acknowledgeDropped(): void;
  /** The account the queue is for now; `null` once left. */
  owner(): string | null;
  /** The queue as it is now, not as last rendered. */
  current(): readonly T[];
  /** Adds a write — or replaces the one under its key — then sends as soon as it can. */
  add(owner: string, item: T): Promise<void>;
  update(owner: string, key: string, change: (item: T) => T | null): Promise<void>;
  flush(): Promise<void>;
  /** Sends a write waiting on its timer now, under the same key: only online, and while the queue sends nothing. */
  retryNow(key: string): Promise<void>;
}

/**
 * The writes of one account kept on the phone until the API has them — the
 * same rules for every queue:
 * - every write goes through it, online or not: sent at once when there is
 *   network, in the order they were made, one at a time;
 * - no answer, a timeout, a server error: tried again later, and when the
 *   network or the app comes back;
 * - a 401, or a session over before the send, keeps them for the same account; another account never sees them;
 * - a refusal stays on its row, and the next one goes;
 * - leaving the account stops the sends before the session changes.
 * Mounted under a key per account: a new account starts a new queue.
 */
export function useWriteQueue<T extends QueuedWrite>(accountId: string | null, spec: WriteQueueSpec<T>): WriteQueue<T> {
  const online = useOnline();
  const [items, setItems] = useState<T[]>([]);
  const [dropped, setDropped] = useState(0);
  const current = useRef<{ accountId: string | null; items: T[] }>({ accountId, items: [] });
  const flushing = useRef(false);
  const again = useRef(false);
  // `flushing` as the screens see it: no « Réessayer maintenant » while a send is under way.
  const [busy, setBusy] = useState(false);
  // The spec of the last render: its closures read the provider's latest state.
  const rules = useRef(spec);
  useEffect(() => {
    rules.current = spec;
  });

  const commit = useCallback(async (owner: string, next: T[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.items = next;
    setItems(next);
    setPendingWrites(rules.current.source, rules.current.waiting(next).length);
    const outcome = await rules.current.keep(owner, next);
    // The last write asked speaks, not the last one answered: an earlier one, late, says nothing of the queue now.
    if (current.current.accountId === owner && current.current.items === next) {
      told(rules.current.source, outcome, next.length);
    }
  }, []);

  const update = useCallback(
    (owner: string, key: string, change: (item: T) => T | null) =>
      commit(
        owner,
        current.current.items.flatMap((item) => {
          if (item.key !== key) {
            return [item];
          }
          const changed = change(item);
          return changed ? [changed] : [];
        }),
      ),
    [commit],
  );

  const flush = useCallback(async () => {
    if (flushing.current) {
      again.current = true;
      return;
    }
    const owner = current.current.accountId;
    const ticket = writeTicket();
    if (!owner || !ticket || !onlineManager.isOnline()) {
      return;
    }
    flushing.current = true;
    setBusy(true);
    const open = () => current.current.accountId === owner && stillOpen(ticket);
    const run: SendRun<T> = {
      owner,
      signal: ticket.signal,
      open,
      find: (key) => current.current.items.find((item) => item.key === key),
      update: (key, change) => update(owner, key, change),
    };
    try {
      for (;;) {
        const next = rules.current.nextDue(current.current.items, Date.now());
        if (!next || !open()) {
          break;
        }
        try {
          const result = await rules.current.send(next, run);
          if (result === 'stop') {
            break;
          }
          if (result === 'sent') {
            await update(owner, next.key, () => null);
            if (current.current.accountId === owner) {
              rules.current.afterSent?.(owner, next);
            }
          }
        } catch (error) {
          // Not sent, its session over: no try of its own — it waits for its account as it was.
          if (!stillOpen(ticket) || error instanceof SessionChangedError) {
            break;
          }
          const failure = rules.current.failed(next, error);
          if (failure.kind === 'session') {
            break;
          }
          await update(owner, next.key, failure.change);
          // Tried later: nothing more now. Refused, or given up while on its way: the next one goes.
          const after = run.find(next.key);
          if (!failure.goOn && after !== undefined && after.refused === undefined) {
            break;
          }
        }
      }
    } finally {
      flushing.current = false;
      setBusy(false);
      if (again.current) {
        again.current = false;
        void flush();
      }
    }
  }, [update]);

  useEffect(() => {
    const mine = current.current;
    // Another account's writes never stay in memory, remounted or not: they are on its phone storage, under its id.
    if (mine.accountId !== accountId) {
      mine.items = [];
      setItems([]);
    }
    mine.accountId = accountId;
    setPendingWrites(rules.current.source, 0);
    if (!accountId) {
      return;
    }
    let live = true;
    void rules.current.read(accountId).then(({ queue, dropped: given }) => {
      if (!live || current.current.accountId !== accountId) {
        return;
      }
      setDropped(given);
      // Writes made while the phone was being read come after what was kept.
      const made = current.current.items.filter((item) => !queue.some((kept) => kept.key === item.key));
      void commit(accountId, [...queue, ...made]).then(() => flush());
    });
    return () => {
      live = false;
      mine.accountId = null;
      // Nothing of a queue left for another account to see.
      setPendingRows(rules.current.source, []);
      forgetNotKept(rules.current.source);
    };
  }, [accountId, commit, flush]);

  useEffect(() => onWritesResumed(() => void flush()), [flush]);
  useEffect(() => {
    if (online) {
      void flush();
    }
  }, [online, flush]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void flush();
      }
    });
    return () => listener.remove();
  }, [flush]);
  useEffect(() => {
    const waits = items.filter((item) => rules.current.timed(item)).map((item) => item.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    // Never longer than any wait can be: the clock set back while the app is open, a wait read
    // ahead of it is over within that much (`isDue`), and nothing else would call for it.
    const timer = setTimeout(() => void flush(), Math.min(MAX_RETRY_DELAY_MS, Math.max(0, Math.min(...waits) - Date.now())));
    return () => clearTimeout(timer);
  }, [items, flush]);

  const add = useCallback(
    async (owner: string, item: T) => {
      await commit(owner, [...current.current.items.filter((kept) => kept.key !== item.key), item]);
      void flush();
    },
    [commit, flush],
  );

  const acknowledgeDropped = useCallback(() => {
    setDropped(0);
    const owner = current.current.accountId;
    if (owner) {
      void rules.current.forgetDropped?.(owner);
    }
  }, []);

  const retryNow = useCallback(
    async (key: string) => {
      const owner = current.current.accountId;
      const item = current.current.items.find((one) => one.key === key);
      if (!owner || !item || flushing.current || !onlineManager.isOnline() || !rules.current.timed(item)) {
        return;
      }
      // Its wait cut short, its tries kept: the same write, sent again under its key.
      await update(owner, key, (one) => ({ ...one, nextTryAt: Date.now() }));
      await flush();
    },
    [update, flush],
  );

  useEffect(() => {
    const { describe, discard, source } = rules.current;
    if (!accountId || !describe || current.current.accountId !== accountId) {
      setPendingRows(source, []);
      return;
    }
    const now = Date.now();
    // From the queue as it is now, not the last render's: right after an account switch, that one is still the old account's.
    const rows = current.current.items.map((item): PendingRow => {
      const { refusal, photoLost, ...shown } = describe(item);
      const timed = rules.current.timed(item);
      const state: PendingState =
        refusal !== undefined
          ? { kind: 'refused', reason: refusal }
          : photoLost
            ? { kind: 'photoLost' }
            : online && timed && item.nextTryAt > now
              ? // Never later than any wait can be (`isDue`): a clock set back says no hour it will not keep.
                { kind: 'later', at: Math.min(item.nextTryAt, now + MAX_RETRY_DELAY_MS) }
              : { kind: 'waiting' };
      return {
        ...shown,
        source,
        key: item.key,
        state,
        ...(online && !busy && timed && refusal === undefined && !photoLost ? { retryNow: () => void retryNow(item.key) } : {}),
        ...(discard ? { discard: () => discard(accountId, item.key) } : {}),
      };
    });
    setPendingRows(source, rows);
  }, [items, online, busy, accountId, retryNow]);

  const owner = useCallback(() => current.current.accountId, []);
  const currentItems = useCallback(() => current.current.items, []);

  return { items, dropped, acknowledgeDropped, owner, current: currentItems, add, update, flush, retryNow };
}
