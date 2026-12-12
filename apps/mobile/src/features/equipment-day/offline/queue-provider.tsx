import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { useSession } from '@/features/session/session-provider';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { createLog } from '../api';
import { bodyOf, nextDue, outcomeOf, supersedes, waiting, type QueuedLog } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

export type NewLog = Omit<QueuedLog, 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  entries: readonly QueuedLog[];
  dropped: number;
  acknowledgeDropped(): void;
  record(entry: NewLog): Promise<void>;
  discard(key: string): void;
}

const QueueContext = createContext<QueueValue | null>(null);

/**
 * The machines' day logs entered, kept on the phone until the API has them
 * (docs/30 §6) — the consumptions' rules: sent in order under their key, tried
 * again later when unanswered, kept for the same account after a 401, said
 * and kept when refused; leaving the account stops the sends.
 */
export function EquipmentDayQueueProvider({ children }: { children: ReactNode }) {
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
  const queue = useWriteQueue<QueuedLog>(accountId, {
    source: 'equipmentDay',
    describe: (entry): PendingDescription => ({
      queuedAt: entry.queuedAt,
      worksiteId: entry.worksiteId,
      what: 'pending.what.equipmentLog',
      detail: { key: 'pending.detail.equipmentLog', values: { machine: entry.fleetNumber ? `${entry.designation} ${entry.fleetNumber}` : entry.designation, hours: formatQuantity(entry.runningHours), day: entry.date } },
      ...(entry.refused === undefined ? {} : { refusal: `equipmentDay.errors.${entry.refused}` }),
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (entry) => entry.refused === undefined && entry.attempts > 0,
    send: async (entry, { signal }) => {
      await createLog(bodyOf(entry), signal);
      return 'sent';
    },
    afterSent: (owner) => void queryClient.invalidateQueries({ queryKey: ['equipmentDay', owner] }),
    failed: (_failing, error) => {
      const outcome = outcomeOf(error);
      if (outcome.kind === 'session') {
        return outcome;
      }
      return { kind: 'change', change: (entry) => (outcome.kind === 'refused' ? { ...entry, refused: outcome.reason } : tryLater(entry)) };
    },
  });
  const { items: entries, dropped, acknowledgeDropped, owner, add, update } = queue;

  const record = useCallback(
    async (entry: NewLog) => {
      const who = owner();
      if (who) {
        // The same machine and day, still waiting: it leaves unsent, the new entry takes its place.
        for (const earlier of entries.filter(supersedes(entry))) {
          await update(who, earlier.key, () => null);
        }
        const now = Date.now();
        await add(who, { ...entry, queuedAt: now, attempts: 0, nextTryAt: now });
      }
    },
    [owner, add, update, entries],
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

export function useEquipmentDayQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useEquipmentDayQueue outside EquipmentDayQueueProvider');
  }
  return value;
}
