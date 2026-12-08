import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { markTaskDone } from '../api';
import { bodyOf, nextDue, outcomeOf, waiting, type QueuedDone } from './done-queue';
import { acknowledgeDoneDropped, keepDoneQueue, readDoneQueue } from './done-storage';

export type NewDone = Pick<QueuedDone, 'key' | 'worksiteId' | 'taskId' | 'taskLabel' | 'basedOn'>;

interface DoneQueueValue {
  entries: readonly QueuedDone[];
  dropped: number;
  acknowledgeDropped(): void;
  mark(entry: NewDone): Promise<void>;
  discard(key: string): void;
}

const DoneContext = createContext<DoneQueueValue | null>(null);

/**
 * Tasks marked done, kept on the phone until the API has them (docs/27) — the
 * rules of the other queues: in order, under their key, later when
 * unanswered, kept for the same account after a 401, said and kept when
 * refused. Reopening is never here: online only, on the web.
 */
export function DoneQueueProvider({ children }: { children: ReactNode }) {
  const { user, status } = useSession();
  const accountId = status === 'signed-in' ? (user?.id ?? null) : null;
  return (
    <AccountDoneQueue key={accountId ?? 'nobody'} accountId={accountId}>
      {children}
    </AccountDoneQueue>
  );
}

function AccountDoneQueue({ accountId, children }: { accountId: string | null; children: ReactNode }) {
  const queryClient = useQueryClient();
  const queue = useWriteQueue<QueuedDone>(accountId, {
    source: 'done',
    describe: (entry): PendingDescription => ({
      queuedAt: entry.queuedAt,
      worksiteId: entry.worksiteId,
      what: 'pending.what.done',
      detail: { key: 'pending.detail.done', values: { task: entry.taskLabel } },
      ...(entry.refused === undefined ? {} : { refusal: `done.errors.${entry.refused}` }),
    }),
    discard: (_owner, key) => discard(key),
    read: readDoneQueue,
    keep: keepDoneQueue,
    forgetDropped: acknowledgeDoneDropped,
    nextDue,
    waiting,
    timed: (entry) => entry.refused === undefined && entry.attempts > 0,
    send: async (entry, { signal }) => {
      await markTaskDone(entry.taskId, bodyOf(entry), signal);
      return 'sent';
    },
    // The planning read again: the box shows what the API now says.
    afterSent: () => void queryClient.invalidateQueries({ queryKey: ['worksites', 'planning'] }),
    failed: (_entry, error) => {
      const outcome = outcomeOf(error);
      if (outcome.kind === 'session') {
        return outcome;
      }
      if (outcome.kind === 'refused') {
        void queryClient.invalidateQueries({ queryKey: ['worksites', 'planning'] });
      }
      return { kind: 'change', change: (entry) => (outcome.kind === 'refused' ? { ...entry, refused: outcome.reason } : tryLater(entry)) };
    },
  });
  const { items: entries, dropped, acknowledgeDropped, owner, add, update } = queue;

  const mark = useCallback(
    async (entry: NewDone) => {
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
  const value = useMemo<DoneQueueValue>(() => ({ entries, dropped, acknowledgeDropped, mark, discard }), [entries, dropped, acknowledgeDropped, mark, discard]);
  return <DoneContext.Provider value={value}>{children}</DoneContext.Provider>;
}

export function useDoneQueue(): DoneQueueValue {
  const value = useContext(DoneContext);
  if (!value) {
    throw new Error('useDoneQueue outside DoneQueueProvider');
  }
  return value;
}
