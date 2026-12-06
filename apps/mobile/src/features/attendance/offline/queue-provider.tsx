import type { IRecordAttendance } from '@chantia/shared';
import { onlineManager } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { reopen } from '@/shared/offline/device-store';
import { onWritesResumed, resumeWrites, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { recordAttendance } from '../api';
import { useShowDay } from '../queries';
import { merged, nextDue, outcomeOf, retryDelay, sameTap, type QueuedTap } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

type NewTap = Pick<QueuedTap, 'worksiteId' | 'date' | 'workerId' | 'present'> & { taskId?: string };

interface QueueValue {
  /** The account's taps not yet taken by the API — waiting, or refused. */
  taps: readonly QueuedTap[];
  tap(tap: NewTap): void;
  /**
   * Many at once — « comme hier »: in one write, and only for the workers
   * this day has nothing queued for. A second call adds nothing: a double
   * press never queues twice.
   */
  fillIn(taps: readonly NewTap[]): void;
  /** Taps given up past seven days, not yet acknowledged. */
  dropped: number;
  acknowledgeDropped(): void;
}

const QueueContext = createContext<QueueValue | null>(null);

const bodyOf = (tap: QueuedTap): IRecordAttendance => ({
  present: tap.present,
  ...(tap.taskId === undefined ? {} : { taskId: tap.taskId }),
});

/**
 * The roll call's taps, kept on the phone until the API has them.
 *
 * - Every tap goes through here, online or not: sent at once when there is
 *   network, in the order they were made, one at a time.
 * - No answer, a timeout, a server error: sent again later, after 5 s, then
 *   twice as long each time, 5 min at most — and when the network comes
 *   back, and when the app comes back to the foreground.
 * - A 401: the session is over. The taps stay for the same account, seven
 *   days at most, and leave once it signs in again; another account never
 *   sees them, nor sends them.
 * - Any other refusal stays on the row, said in words, and is not sent again.
 * - Leaving the account stops the sends before the session changes
 *   (`stopWrites`): the one on its way is cancelled, none follows. They
 *   resume with the queue of the account signed in next, or when the account
 *   stays the same.
 */
export function AttendanceQueueProvider({ children }: { children: ReactNode }) {
  const { user, status } = useSession();
  const accountId = status === 'signed-in' ? (user?.id ?? null) : null;
  // Keyed on the account: another account, or none, starts from nothing in
  // memory — what is kept for the previous one stays on the phone, under its own key.
  return (
    <AccountQueue key={accountId ?? 'nobody'} accountId={accountId}>
      {children}
    </AccountQueue>
  );
}

function AccountQueue({ accountId, children }: { accountId: string | null; children: ReactNode }) {
  const online = useOnline();
  const show = useShowDay(accountId ?? '');
  const [taps, setTaps] = useState<QueuedTap[]>([]);
  // Keyed on the account above: another account's count starts afresh at 0.
  const [dropped, setDropped] = useState(0);
  // The queue as it is now, and whose: the sends read it between awaits.
  const current = useRef<{ accountId: string | null; taps: QueuedTap[] }>({ accountId, taps: [] });
  const flushing = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (owner: string, next: QueuedTap[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.taps = next;
    setTaps(next);
    setPendingWrites('attendance', next.filter((queued) => queued.refused === undefined).length);
    await keepQueue(owner, next);
  }, []);

  /** The queue's taps due now, sent one after the other until one has to wait. */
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
        const next = nextDue(current.current.taps, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          const day = await recordAttendance(next.worksiteId, next.date, next.workerId, bodyOf(next), ticket.signal);
          // A newer tap on the same person, made while this one was on its
          // way, stays: it is sent next.
          await commit(
            owner,
            current.current.taps.filter((queued) => queued !== next),
          );
          if (current.current.accountId === owner) {
            show(day);
          }
        } catch (error) {
          // Stopped on the way: nothing is known of it, it stays as it was.
          if (!stillOpen(ticket)) {
            break;
          }
          const outcome = outcomeOf(error);
          if (outcome.kind === 'session') {
            break;
          }
          const changed: QueuedTap =
            outcome.kind === 'refused'
              ? { ...next, refused: outcome.message }
              : { ...next, attempts: next.attempts + 1, nextTryAt: Date.now() + retryDelay(next.attempts + 1) };
          await commit(
            owner,
            current.current.taps.map((queued) => (queued === next ? changed : queued)),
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
  }, [commit, show]);

  // The account's queue, read from the phone; nothing counted until then.
  useEffect(() => {
    const mine = current.current;
    mine.accountId = accountId;
    setPendingWrites('attendance', 0);
    // The session now belongs to this account: its writes may leave.
    resumeWrites();
    if (!accountId) {
      return;
    }
    reopen(accountId);
    let live = true;
    void readQueue(accountId).then(({ queue: stored, dropped: count }) => {
      if (!live || current.current.accountId !== accountId) {
        return;
      }
      setDropped(count);
      // Taps made while the phone was being read come after what was kept.
      const made = current.current.taps.filter((queued) => !stored.some((kept) => sameTap(kept, queued)));
      void commit(accountId, [...stored, ...made]).then(() => flush());
    });
    return () => {
      live = false;
      // This account is no longer the one in memory: its late sends write nothing.
      mine.accountId = null;
    };
  }, [accountId, commit, flush]);

  // Sent again when the network comes back, back in the foreground, and
  // when writes stopped for a move that did not happen resume.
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

  // After a failure, the next try when its wait is over.
  useEffect(() => {
    const waits = taps.filter((queued) => queued.refused === undefined && queued.attempts > 0).map((queued) => queued.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    const timer = setTimeout(() => void flush(), Math.max(0, Math.min(...waits) - Date.now()));
    return () => clearTimeout(timer);
  }, [taps, flush]);

  const tap = useCallback(
    (made: NewTap) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      void commit(owner, merged(current.current.taps, { ...made, queuedAt: Date.now() })).then(() => flush());
    },
    [commit, flush],
  );

  const fillIn = useCallback(
    (made: readonly NewTap[]) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      const now = Date.now();
      const next = made.reduce<QueuedTap[]>(
        (queue, one) => (queue.some((queued) => sameTap(queued, one)) ? queue : merged(queue, { ...one, queuedAt: now })),
        current.current.taps,
      );
      if (next !== current.current.taps) {
        void commit(owner, next).then(() => flush());
      }
    },
    [commit, flush],
  );

  const acknowledgeDropped = useCallback(() => {
    setDropped(0);
    const owner = current.current.accountId;
    if (owner) {
      void forgetDropped(owner);
    }
  }, []);

  const value = useMemo<QueueValue>(() => ({ taps, tap, fillIn, dropped, acknowledgeDropped }), [taps, tap, fillIn, dropped, acknowledgeDropped]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useAttendanceQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useAttendanceQueue outside AttendanceQueueProvider');
  }
  return value;
}
