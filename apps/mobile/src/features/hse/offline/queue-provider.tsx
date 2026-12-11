import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { HSE_READY } from '../hse-ready';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { reportHseEvent } from '../api';
import { bodyOf, nextDue, outcomeOf, waiting, type QueuedReport } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

export type NewReport = Omit<QueuedReport, 'key' | 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  /** The account's reports not yet taken by the API — waiting or refused. */
  reports: readonly QueuedReport[];
  /** Given up — past seven days — not yet acknowledged. */
  dropped: number;
  acknowledgeDropped(): void;
  /** Kept under a new `requestId`, then sent as soon as it can. */
  report(report: NewReport): Promise<void>;
  /** Taken off the phone, after the person confirmed. */
  discard(key: string): void;
  /**
   * The same report again, when the person asks: under its key when a send
   * went unanswered — the API may hold it, the replay gives it back — and
   * under a new one otherwise, or when the key is another's (`requestIdTaken`).
   */
  restart(key: string): Promise<void>;
}

const QueueContext = createContext<QueueValue | null>(null);

/**
 * The safety reports, kept on the phone until the API has them — the
 * receptions' rules (see DeliveryQueueProvider), per account, seven days at
 * most, refused ones included. A cut, a timeout, a 5xx: sent again under the
 * same `requestId`, so the API keeps one report. A refusal stays on its row,
 * readable until the person takes it off; a new key only on their « start
 * again ». Nothing read back is kept: the API's answer is dropped once sent.
 */
export function HseQueueProvider({ children }: { children: ReactNode }) {
  // Closed: no queue at all — nothing read from the phone, nothing sent, even a queue kept before.
  if (!HSE_READY) {
    return children;
  }
  return <OpenQueue>{children}</OpenQueue>;
}

function OpenQueue({ children }: { children: ReactNode }) {
  const { user, status } = useSession();
  const accountId = status === 'signed-in' ? (user?.id ?? null) : null;
  return (
    <AccountQueue key={accountId ?? 'nobody'} accountId={accountId}>
      {children}
    </AccountQueue>
  );
}

function AccountQueue({ accountId, children }: { accountId: string | null; children: ReactNode }) {
  const queue = useWriteQueue<QueuedReport>(accountId, {
    source: 'hse',
    describe: (report): PendingDescription => ({
      queuedAt: report.queuedAt,
      worksiteId: report.worksiteId,
      what: 'pending.what.hse',
      detail: { key: `pending.detail.hse.${report.kind}`, values: {} },
      ...(report.refused === undefined ? {} : { refusal: report.refused }),
      openHref: '/hse',
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (report) => report.refused === undefined && report.attempts > 0,
    send: async (next, { signal }) => {
      // The answer is not kept: a report read back is sensitive (docs/36 §4).
      await reportHseEvent(next.worksiteId, bodyOf(next), signal);
      return 'sent';
    },
    failed: (next, error) => {
      const outcome = outcomeOf(error, next.attempts);
      if (outcome.kind === 'session') {
        return outcome;
      }
      if (outcome.kind === 'refused') {
        return { kind: 'change', change: (report) => ({ ...report, refused: outcome.reason }) };
      }
      return { kind: 'change', change: (report) => ({ ...tryLater(report), ...(outcome.lost ? { answerLost: true as const } : {}) }) };
    },
  });
  const { items: reports, dropped, acknowledgeDropped, owner, current, add, update, flush } = queue;

  const report = useCallback(
    async (fresh: NewReport) => {
      const who = owner();
      if (!who) {
        return;
      }
      const now = Date.now();
      await add(who, { ...fresh, key: randomUUID(), queuedAt: now, attempts: 0, nextTryAt: now });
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

  const restart = useCallback(
    async (key: string) => {
      const who = owner();
      const old = current().find((one) => one.key === key);
      if (!who || !old) {
        return;
      }
      const { refused, answerLost, ...rest } = old;
      const taken = refused === 'hse.refused.requestIdTaken';
      const now = Date.now();
      await update(who, key, () => ({ ...rest, ...(answerLost && !taken ? { key, answerLost } : { key: randomUUID() }), attempts: 0, nextTryAt: now }));
      void flush();
    },
    [owner, current, update, flush],
  );

  const value = useMemo<QueueValue>(() => ({ reports, dropped, acknowledgeDropped, report, discard, restart }), [reports, dropped, acknowledgeDropped, report, discard, restart]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useHseQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useHseQueue outside HseQueueProvider');
  }
  return value;
}
