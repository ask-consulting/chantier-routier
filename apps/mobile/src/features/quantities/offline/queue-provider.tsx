import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { onWritesResumed, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { retryDelay } from '@/shared/offline/retry';
import { recordQuantity } from '../api';
import { bodyOf, nextDue, outcomeOf, waiting, type QueuedQuantity } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

export type NewQuantity = Omit<QueuedQuantity, 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  /** The account's entries not yet taken by the API: waiting, or refused. */
  entries: readonly QueuedQuantity[];
  /** Entries given up — past seven days — not yet acknowledged by the person. */
  dropped: number;
  acknowledgeDropped(): void;
  /** Keeps the entry, then sends it as soon as it can. */
  record(entry: NewQuantity): Promise<void>;
  /** Gives it up: the entry leaves the phone. */
  discard(key: string): void;
}

const QueueContext = createContext<QueueValue | null>(null);
const SOURCE = 'quantities';

/**
 * The quantities of the day, kept on the phone until the API has them — the
 * same rules as the receptions:
 * - every entry goes through here, online or not: sent at once when there is
 *   network, in the order they were made, one at a time;
 * - no answer, a timeout, a server error: sent again after 5 s, then twice as
 *   long, 5 min at most — and when the network or the app comes back — always
 *   under its key, so the API records it once (#303);
 * - a 401 keeps them for the same account; another account never sees them;
 * - any other refusal stays on the row and is not sent again;
 * - leaving the account stops the sends before the session changes.
 */
export function QuantityQueueProvider({ children }: { children: ReactNode }) {
  const { user, status } = useSession();
  const accountId = status === 'signed-in' ? (user?.id ?? null) : null;
  return (
    <AccountQueue key={accountId ?? 'nobody'} accountId={accountId}>
      {children}
    </AccountQueue>
  );
}

function AccountQueue({ accountId, children }: { accountId: string | null; children: ReactNode }) {
  const online = useOnline();
  const queryClient = useQueryClient();
  const [entries, setEntries] = useState<QueuedQuantity[]>([]);
  const [dropped, setDropped] = useState(0);
  const current = useRef<{ accountId: string | null; entries: QueuedQuantity[] }>({ accountId, entries: [] });
  const flushing = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (owner: string, next: QueuedQuantity[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.entries = next;
    setEntries(next);
    setPendingWrites(SOURCE, waiting(next).length);
    await keepQueue(owner, next);
  }, []);

  const update = useCallback(
    (owner: string, key: string, change: (entry: QueuedQuantity) => QueuedQuantity | null) =>
      commit(
        owner,
        current.current.entries.flatMap((entry) => {
          if (entry.key !== key) {
            return [entry];
          }
          const changed = change(entry);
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
    try {
      for (;;) {
        const next = nextDue(current.current.entries, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          await recordQuantity(next.shareId, bodyOf(next), ticket.signal);
          await update(owner, next.key, () => null);
          if (current.current.accountId === owner) {
            // What is done, the task's progress, today's list: read again.
            void queryClient.invalidateQueries({ queryKey: ['quantities', owner] });
            void queryClient.invalidateQueries({ queryKey: ['worksites'] });
          }
        } catch (error) {
          if (!stillOpen(ticket)) {
            break;
          }
          const outcome = outcomeOf(error);
          if (outcome.kind === 'session') {
            break;
          }
          await update(owner, next.key, (entry) =>
            outcome.kind === 'refused'
              ? { ...entry, refused: outcome.reason }
              : { ...entry, attempts: entry.attempts + 1, nextTryAt: Date.now() + retryDelay(entry.attempts + 1) },
          );
          if (outcome.kind === 'retry') {
            break;
          }
        }
      }
    } finally {
      flushing.current = false;
      if (again.current) {
        again.current = false;
        void flush();
      }
    }
  }, [queryClient, update]);

  useEffect(() => {
    const mine = current.current;
    mine.accountId = accountId;
    setPendingWrites(SOURCE, 0);
    if (!accountId) {
      return;
    }
    let live = true;
    void readQueue(accountId).then(({ queue, dropped: given }) => {
      if (!live || current.current.accountId !== accountId) {
        return;
      }
      setDropped(given);
      // Entries made while the phone was being read come after what was kept.
      const made = current.current.entries.filter((entry) => !queue.some((kept) => kept.key === entry.key));
      void commit(accountId, [...queue, ...made]).then(() => flush());
    });
    return () => {
      live = false;
      mine.accountId = null;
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
    const waits = entries.filter((entry) => entry.refused === undefined && entry.attempts > 0).map((entry) => entry.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    const timer = setTimeout(() => void flush(), Math.max(0, Math.min(...waits) - Date.now()));
    return () => clearTimeout(timer);
  }, [entries, flush]);

  const record = useCallback(
    async (entry: NewQuantity) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      const now = Date.now();
      await commit(owner, [...current.current.entries.filter((kept) => kept.key !== entry.key), { ...entry, queuedAt: now, attempts: 0, nextTryAt: now }]);
      void flush();
    },
    [commit, flush],
  );

  const discard = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      if (owner) {
        void update(owner, key, () => null);
      }
    },
    [update],
  );

  const acknowledgeDropped = useCallback(() => {
    setDropped(0);
    if (current.current.accountId) {
      void forgetDropped(current.current.accountId);
    }
  }, []);

  const value = useMemo<QueueValue>(() => ({ entries, dropped, acknowledgeDropped, record, discard }), [entries, dropped, acknowledgeDropped, record, discard]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useQuantityQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useQuantityQueue outside QuantityQueueProvider');
  }
  return value;
}
