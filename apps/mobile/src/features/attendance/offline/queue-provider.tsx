import type { IRecordAttendance } from '@chantia/shared';
import { onlineManager } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { reopen } from '@/shared/offline/device-store';
import { forgetNotKept, told } from '@/shared/offline/not-kept';
import { onWritesResumed, resumeWrites, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { setPendingRows, type PendingRow } from '@/shared/offline/pending-rows';
import { MAX_RETRY_DELAY_MS } from '@/shared/offline/retry';
import { recordAttendance } from '../api';
import { isStale } from '../model/attendance';
import { useRereadDay, useShowDay } from '../queries';
import { after, merged, nextDue, outcomeOf, retryDelay, sameTap, versionOf, type QueuedTap } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readDay, readQueue } from './storage';

type NewTap = Pick<QueuedTap, 'worksiteId' | 'date' | 'workerId' | 'present'> & Partial<Pick<QueuedTap, 'taskId' | 'absence' | 'read'>>;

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
  /** A send is on its way, or the queue is being drained: done once it is false. */
  sending: boolean;
  acknowledgeDropped(): void;
}

const QueueContext = createContext<QueueValue | null>(null);

const bodyOf = (tap: QueuedTap): IRecordAttendance => ({
  present: tap.present,
  ...(tap.taskId === undefined ? {} : { taskId: tap.taskId }),
  ...(tap.absence === undefined ? {} : { absence: tap.absence }),
  ...versionOf(tap),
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
 * - Any other refusal stays on the row, said in words, and is not sent again;
 *   the day changed since it was read, it is read again and shown as it is.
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
  const reread = useRereadDay();
  const [taps, setTaps] = useState<QueuedTap[]>([]);
  // Keyed on the account above: another account's count starts afresh at 0.
  const [dropped, setDropped] = useState(0);
  // The queue as it is now, and whose: the sends read it between awaits.
  const current = useRef<{ accountId: string | null; taps: QueuedTap[] }>({ accountId, taps: [] });
  const flushing = useRef(false);
  const again = useRef(false);
  // `flushing` as « Envois en attente » sees it: no « Réessayer maintenant » while a tap is on its way.
  const [busy, setBusy] = useState(false);

  const commit = useCallback(async (owner: string, next: QueuedTap[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.taps = next;
    setTaps(next);
    setPendingWrites('attendance', next.filter((queued) => queued.refused === undefined).length);
    const outcome = await keepQueue(owner, next);
    // The last write asked speaks, not the last one answered.
    if (current.current.accountId === owner && current.current.taps === next) {
      told('attendance', outcome, next.length);
    }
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
    setBusy(true);
    try {
      for (;;) {
        const next = nextDue(current.current.taps, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          const day = await recordAttendance(next.worksiteId, next.date, next.workerId, bodyOf(next), ticket.signal);
          // Shown before the tap leaves the queue: the row never goes back to what it said before.
          if (current.current.accountId === owner) {
            show(day);
          }
          // A newer tap on the same person, made while this one was on its
          // way, stays: it is sent next, from what this one wrote.
          await commit(
            owner,
            current.current.taps.filter((queued) => queued !== next).map((queued) => (sameTap(queued, next) ? after(queued, day) : queued)),
          );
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
          if (isStale(error) && current.current.accountId === owner) {
            reread(next.worksiteId, next.date);
          }
          if (outcome.kind === 'retry') {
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
  }, [commit, show, reread]);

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
      setPendingRows('attendance', []);
      forgetNotKept('attendance');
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

  const retryNow = useCallback(
    async (tapped: QueuedTap) => {
      const owner = current.current.accountId;
      if (!owner || flushing.current || !onlineManager.isOnline() || tapped.refused !== undefined || tapped.attempts === 0) {
        return;
      }
      // Its wait cut short, its tries kept: the same tap, sent again.
      await commit(owner, current.current.taps.map((queued) => (sameTap(queued, tapped) ? { ...queued, nextTryAt: Date.now() } : queued)));
      await flush();
    },
    [commit, flush],
  );

  // « Envois en attente » (docs/23): who, present or not, which day — the worker's name from the day kept on the phone.
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!accountId) {
      return;
    }
    let live = true;
    const days = [...new Set(taps.map((one) => `${one.worksiteId}/${one.date}`))];
    void Promise.all(days.map((day) => readDay(accountId, day.split('/')[0]!, day.split('/')[1]!))).then((read) => {
      if (live) {
        setNames(new Map(read.flatMap((day) => (day?.value.entries ?? []).map((entry) => [`${day!.value.worksiteId}/${day!.value.date}/${entry.workerId}`, entry.workerName] as const))));
      }
    });
    return () => {
      live = false;
    };
  }, [accountId, taps]);
  useEffect(() => {
    if (!accountId || current.current.accountId !== accountId) {
      setPendingRows('attendance', []);
      return;
    }
    const now = Date.now();
    const rows = current.current.taps.map((one): PendingRow => {
      const key = `${one.worksiteId}/${one.date}/${one.workerId}`;
      const timed = one.refused === undefined && one.attempts > 0;
      return {
        source: 'attendance',
        key,
        queuedAt: one.queuedAt,
        worksiteId: one.worksiteId,
        what: 'pending.what.tap',
        detail: { key: names.has(key) ? 'pending.detail.tap' : 'pending.detail.tapSomeone', values: { worker: names.get(key) ?? '', presence: one.present ? 'present' : 'absent', day: one.date } },
        state:
          one.refused !== undefined
            ? { kind: 'refused', reason: one.refused }
            : online && timed && one.nextTryAt > now
              ? { kind: 'later', at: Math.min(one.nextTryAt, now + MAX_RETRY_DELAY_MS) }
              : { kind: 'waiting' },
        ...(online && !busy && timed ? { retryNow: () => void retryNow(one) } : {}),
        // A tap still on its way is corrected by tapping again on the roll call; only a refused one is given up here.
        ...(one.refused === undefined
          ? {}
          : { discard: () => void commit(accountId, current.current.taps.filter((queued) => !sameTap(queued, one))) }),
      };
    });
    setPendingRows('attendance', rows);
  }, [accountId, taps, names, online, busy, retryNow, commit]);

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

  const value = useMemo<QueueValue>(
    () => ({ taps, tap, fillIn, dropped, acknowledgeDropped, sending: busy }),
    [taps, tap, fillIn, dropped, acknowledgeDropped, busy],
  );
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useAttendanceQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useAttendanceQueue outside AttendanceQueueProvider');
  }
  return value;
}
