import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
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
  const queryClient = useQueryClient();
  const queue = useWriteQueue<QueuedQuantity>(accountId, {
    source: SOURCE,
    describe: (entry): PendingDescription => ({
      queuedAt: entry.queuedAt,
      worksiteId: entry.worksiteId,
      what: 'pending.what.quantity',
      detail: { key: 'pending.detail.quantity', values: { task: entry.taskLabel, quantity: formatQuantity(entry.quantity), unitAsWritten: entry.unit, day: entry.doneOn } },
      ...(entry.refused === undefined ? {} : { refusal: `quantities.errors.${entry.refused}` }),
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (entry) => entry.refused === undefined && entry.attempts > 0,
    send: async (entry, { signal }) => {
      await recordQuantity(entry.shareId, bodyOf(entry), signal);
      return 'sent';
    },
    afterSent: (owner) => {
      // What is done, the task's progress, today's list: read again.
      void queryClient.invalidateQueries({ queryKey: ['quantities', owner] });
      void queryClient.invalidateQueries({ queryKey: ['worksites'] });
    },
    failed: (_entry, error) => {
      const outcome = outcomeOf(error);
      if (outcome.kind === 'session') {
        return outcome;
      }
      return { kind: 'change', change: (entry) => (outcome.kind === 'refused' ? { ...entry, refused: outcome.reason } : tryLater(entry)) };
    },
  });
  const { items: entries, dropped, acknowledgeDropped, owner, add, update } = queue;

  const record = useCallback(
    async (entry: NewQuantity) => {
      const who = owner();
      if (!who) {
        return;
      }
      const now = Date.now();
      await add(who, { ...entry, queuedAt: now, attempts: 0, nextTryAt: now });
    },
    [owner, add],
  );

  const discard = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        void update(who, key, () => null);
      }
    },
    [owner, update],
  );

  const value = useMemo<QueueValue>(() => ({ entries, dropped, acknowledgeDropped, record, discard }), [entries, dropped, acknowledgeDropped, record, discard]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

/**
 * How many quantities of a task wait on the phone, refused ones left out —
 * those are said in « En attente » (docs/27): the planning says « en attente »
 * beside the last value the API gave, and works out nothing. 0 outside the
 * provider, as in a screen tested alone.
 */
export function useQuantitiesWaiting(): (taskId: string) => number {
  const entries = useContext(QueueContext)?.entries;
  return useCallback((taskId: string) => (entries ?? []).filter((entry) => entry.taskId === taskId && entry.refused === undefined).length, [entries]);
}

export function useQuantityQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useQuantityQueue outside QuantityQueueProvider');
  }
  return value;
}
