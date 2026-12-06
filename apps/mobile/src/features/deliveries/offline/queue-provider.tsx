import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { onWritesResumed, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { recordDelivery, uploadNotePhoto } from '../api';
import { retryDelay } from '@/shared/offline/retry';
import { bodyOf, nextDue, outcomeOf, waiting, type QueuedReception } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue } from './storage';

export type NewReception = Omit<QueuedReception, 'withPhoto' | 'fileId' | 'photoLost' | 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  /** The account's receptions not yet taken by the API — waiting, held for their photo, or refused. */
  receptions: readonly QueuedReception[];
  /** Keys of the receptions the API took since the app opened. */
  sent: ReadonlySet<string>;
  /** Receptions given up — past seven days — not yet acknowledged by the person. */
  dropped: number;
  acknowledgeDropped(): void;
  /** Keeps the reception, and its photo when there is one, then sends it as soon as it can. */
  receive(reception: NewReception, photo: string | null): Promise<void>;
  /** Gives it up: the reception and its photo leave the phone. */
  discard(key: string): void;
  /** A new photo for one whose photo was lost. */
  retakePhoto(key: string, uri: string): Promise<void>;
  /** Sends one whose photo was lost without it, as the person chose. */
  sendWithoutPhoto(key: string): void;
}

const QueueContext = createContext<QueueValue | null>(null);
const SOURCE = 'deliveries';

/**
 * The receptions, kept on the phone until the API has them — the same rules as
 * the roll call's taps:
 * - every reception goes through here, online or not: sent at once when there
 *   is network, in the order they were made, one at a time;
 * - no answer, a timeout, a server error: sent again after 5 s, then twice as
 *   long, 5 min at most — and when the network or the app comes back;
 * - a 401 keeps them for the same account; another account never sees them;
 * - any other refusal stays on the row and is not sent again;
 * - leaving the account stops the sends before the session changes.
 *
 * Each carries its key: sent twice — an answer lost on the way — the API keeps
 * one. Its photo goes up first, once; its file is kept with it, so a retry
 * points at the same one. A photo no longer on the phone holds the reception:
 * the note is the proof of the delivery, so it leaves only with a new photo,
 * or without one when the person says so.
 */
export function DeliveryQueueProvider({ children }: { children: ReactNode }) {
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
  const [receptions, setReceptions] = useState<QueuedReception[]>([]);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const [dropped, setDropped] = useState(0);
  const current = useRef<{ accountId: string | null; receptions: QueuedReception[] }>({ accountId, receptions: [] });
  const flushing = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (owner: string, next: QueuedReception[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.receptions = next;
    setReceptions(next);
    setPendingWrites(SOURCE, waiting(next).length);
    await keepQueue(owner, next);
  }, []);

  const update = useCallback(
    (owner: string, key: string, change: (reception: QueuedReception) => QueuedReception | null) =>
      commit(
        owner,
        current.current.receptions.flatMap((reception) => {
          if (reception.key !== key) {
            return [reception];
          }
          const changed = change(reception);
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
        const next = nextDue(current.current.receptions, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          let fileId = next.fileId;
          if (next.withPhoto && !fileId) {
            if (!hasPhoto(owner, next.key)) {
              await update(owner, next.key, (reception) => ({ ...reception, photoLost: true }));
              continue;
            }
            fileId = await uploadNotePhoto(next.worksiteId, { uri: photoUri(owner, next.key), name: `${next.key}.jpg` }, ticket.signal);
            await update(owner, next.key, (reception) => ({ ...reception, fileId }));
          }
          // The photo took its time: the account may have been left, or the
          // reception given up meanwhile. Neither is recorded.
          if (current.current.accountId !== owner || !stillOpen(ticket)) {
            break;
          }
          if (!current.current.receptions.some((reception) => reception.key === next.key)) {
            continue;
          }
          await recordDelivery(next.orderId, bodyOf({ ...next, fileId }), ticket.signal);
          forgetPhoto(owner, next.key);
          await update(owner, next.key, () => null);
          if (current.current.accountId === owner) {
            setSent((keys) => new Set(keys).add(next.key));
            void queryClient.invalidateQueries({ queryKey: ['deliveries', owner] });
          }
        } catch (error) {
          if (!stillOpen(ticket)) {
            break;
          }
          const outcome = outcomeOf(error);
          if (outcome.kind === 'session') {
            break;
          }
          await update(owner, next.key, (reception) =>
            outcome.kind === 'refused'
              ? { ...reception, refused: outcome.reason }
              : { ...reception, attempts: reception.attempts + 1, nextTryAt: Date.now() + retryDelay(reception.attempts + 1) },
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
      // Receptions made while the phone was being read come after what was kept.
      const made = current.current.receptions.filter((reception) => !queue.some((kept) => kept.key === reception.key));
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
    const waits = receptions.filter((reception) => reception.refused === undefined && !reception.photoLost && reception.attempts > 0).map((reception) => reception.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    const timer = setTimeout(() => void flush(), Math.max(0, Math.min(...waits) - Date.now()));
    return () => clearTimeout(timer);
  }, [receptions, flush]);

  const receive = useCallback(
    async (reception: NewReception, photo: string | null) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      // The photo first: a reception is never kept pointing at a photo that is not there.
      if (photo) {
        await keepPhoto(owner, reception.key, photo);
      }
      const now = Date.now();
      const queued: QueuedReception = { ...reception, withPhoto: photo !== null, queuedAt: now, attempts: 0, nextTryAt: now };
      await commit(owner, [...current.current.receptions.filter((kept) => kept.key !== reception.key), queued]);
      void flush();
    },
    [commit, flush],
  );

  const discard = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      if (owner) {
        forgetPhoto(owner, key);
        void update(owner, key, () => null);
      }
    },
    [update],
  );

  const retakePhoto = useCallback(
    async (key: string, uri: string) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      await keepPhoto(owner, key, uri);
      const now = Date.now();
      await update(owner, key, ({ fileId: _gone, photoLost: _lost, ...reception }) => ({ ...reception, withPhoto: true, attempts: 0, nextTryAt: now }));
      void flush();
    },
    [flush, update],
  );

  const sendWithoutPhoto = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      const now = Date.now();
      void update(owner, key, ({ fileId: _gone, photoLost: _lost, ...reception }) => ({ ...reception, withPhoto: false, attempts: 0, nextTryAt: now })).then(() => flush());
    },
    [flush, update],
  );

  const acknowledgeDropped = useCallback(() => {
    setDropped(0);
    if (current.current.accountId) {
      void forgetDropped(current.current.accountId);
    }
  }, []);

  const value = useMemo<QueueValue>(
    () => ({ receptions, sent, dropped, acknowledgeDropped, receive, discard, retakePhoto, sendWithoutPhoto }),
    [receptions, sent, dropped, acknowledgeDropped, receive, discard, retakePhoto, sendWithoutPhoto],
  );
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useDeliveryQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useDeliveryQueue outside DeliveryQueueProvider');
  }
  return value;
}
