import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { useSession } from '@/features/session/session-provider';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { cancelConsumption, recordConsumption, replaceConsumption } from '../api';
import { bodyOf, nextDue, outcomeOf, waiting, type QueuedConsumption } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

export type NewConsumption = Omit<QueuedConsumption, 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  entries: readonly QueuedConsumption[];
  dropped: number;
  acknowledgeDropped(): void;
  record(entry: NewConsumption): Promise<void>;
  discard(key: string): void;
}

const QueueContext = createContext<QueueValue | null>(null);

/**
 * The consumptions entered, kept on the phone until the API has them (docs/25
 * §6) — the quantities' rules: every entry goes through here, sent in order
 * under its key, tried again later when unanswered, kept for the same account
 * after a 401, said and kept when refused; leaving the account stops the sends.
 */
export function ConsumptionQueueProvider({ children }: { children: ReactNode }) {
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
  const queue = useWriteQueue<QueuedConsumption>(accountId, {
    source: 'consumptions',
    describe: (entry): PendingDescription => ({
      queuedAt: entry.queuedAt,
      worksiteId: entry.worksiteId,
      what: entry.cancels ? 'pending.what.consumptionCancel' : entry.replaces ? 'pending.what.consumptionReplace' : 'pending.what.consumption',
      detail: { key: 'pending.detail.consumption', values: { material: entry.materialName, quantity: formatQuantity(entry.quantity), count: entry.quantity, unit: entry.unit, task: entry.taskLabel, day: entry.usedOn } },
      ...(entry.refused === undefined ? {} : { refusal: `consumptions.errors.${entry.refused}` }),
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (entry) => entry.refused === undefined && entry.attempts > 0,
    send: async (entry, { signal }) => {
      if (entry.cancels) {
        await cancelConsumption(entry.cancels, signal);
      } else if (entry.replaces) {
        await replaceConsumption(entry.replaces, bodyOf(entry), signal);
      } else {
        await recordConsumption(entry.worksiteId, bodyOf(entry), signal);
      }
      return 'sent';
    },
    afterSent: (owner) => void queryClient.invalidateQueries({ queryKey: ['consumptions', owner] }),
    failed: (failing, error) => {
      const outcome = outcomeOf(error, failing);
      if (outcome.kind === 'session') {
        return outcome;
      }
      if (outcome.kind === 'done') {
        // Off the phone, as sent; the lines read again.
        void queryClient.invalidateQueries({ queryKey: ['consumptions', accountId] });
        return { kind: 'change', change: () => null };
      }
      return { kind: 'change', change: (entry) => (outcome.kind === 'refused' ? { ...entry, refused: outcome.reason } : tryLater(entry)) };
    },
  });
  const { items: entries, dropped, acknowledgeDropped, owner, add, update } = queue;

  const record = useCallback(
    async (entry: NewConsumption) => {
      const who = owner();
      if (who) {
        const now = Date.now();
        await add(who, { ...entry, queuedAt: now, attempts: 0, nextTryAt: now });
      }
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

export function useConsumptionQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useConsumptionQueue outside ConsumptionQueueProvider');
  }
  return value;
}
