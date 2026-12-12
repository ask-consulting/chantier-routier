import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { discardFile, forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { recordDelivery, uploadNotePhoto } from '../api';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { bodyOf, nextDue, outcomeOf, refusalKey, waiting, type QueuedReception } from './queue';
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
  /** One held because the company's space was full, sent again as it is, under its key. */
  retry(key: string): void;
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
  const queryClient = useQueryClient();
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const queue = useWriteQueue<QueuedReception>(accountId, {
    source: SOURCE,
    describe: (reception): PendingDescription => ({
      queuedAt: reception.queuedAt,
      worksiteId: reception.worksiteId,
      what: 'pending.what.reception',
      detail: { key: 'pending.detail.reception', values: { order: reception.orderReference, supplier: reception.supplierName, count: reception.lines.length } },
      ...(reception.refused === undefined ? {} : { refusal: refusalKey(reception.refused) }),
      photoLost: reception.photoLost === true,
      openHref: '/delivery',
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (reception) => reception.refused === undefined && !reception.photoLost && reception.attempts > 0,
    send: async (next, { owner, signal, open, find, update }) => {
      let fileId = next.fileId;
      if (next.withPhoto && !fileId) {
        if (!hasPhoto(owner, next.key)) {
          await update(next.key, (reception) => ({ ...reception, photoLost: true }));
          return 'next';
        }
        fileId = await uploadNotePhoto(next.worksiteId, { uri: photoUri(owner, next.key), name: `${next.key}.jpg` }, signal);
        await update(next.key, (reception) => ({ ...reception, fileId }));
      }
      // The photo took its time: the account may have been left, or the
      // reception given up meanwhile. Neither is recorded.
      // Kept though the cancelled signal stops the send too: a second fence, should that one ever go.
      if (!open()) {
        return 'stop';
      }
      if (!find(next.key)) {
        return 'next';
      }
      await recordDelivery(next.orderId, bodyOf({ ...next, fileId }), signal);
      forgetPhoto(owner, next.key);
      return 'sent';
    },
    afterSent: (owner, reception) => {
      setSent((keys) => new Set(keys).add(reception.key));
      void queryClient.invalidateQueries({ queryKey: ['deliveries', owner] });
    },
    failed: (_next, error) => {
      const outcome = outcomeOf(error);
      if (outcome.kind === 'session') {
        return outcome;
      }
      return { kind: 'change', change: (reception) => (outcome.kind === 'refused' ? { ...reception, refused: outcome.reason } : tryLater(reception)) };
    },
  });
  const { items: receptions, dropped, acknowledgeDropped, owner, add, update, flush } = queue;

  const receive = useCallback(
    async (reception: NewReception, photo: string | null) => {
      const who = owner();
      if (!who) {
        if (photo) discardFile(photo);
        return;
      }
      // The photo first: a reception is never kept pointing at a photo that is not there.
      if (photo) {
        await keepPhoto(who, reception.key, photo);
      }
      const now = Date.now();
      await add(who, { ...reception, withPhoto: photo !== null, queuedAt: now, attempts: 0, nextTryAt: now });
    },
    [owner, add],
  );

  const discard = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        forgetPhoto(who, key);
        void update(who, key, () => null);
      }
    },
    [owner, update],
  );

  const retakePhoto = useCallback(
    async (key: string, uri: string) => {
      const who = owner();
      if (!who) {
        // The session ended meanwhile: the photo just taken is no one's.
        discardFile(uri);
        return;
      }
      await keepPhoto(who, key, uri);
      const now = Date.now();
      await update(who, key, ({ fileId: _gone, photoLost: _lost, ...reception }) => ({ ...reception, withPhoto: true, attempts: 0, nextTryAt: now }));
      void flush();
    },
    [owner, flush, update],
  );

  const retry = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        const now = Date.now();
        void update(who, key, (reception) => {
          if (reception.refused !== 'space') {
            return reception;
          }
          const { refused: _refused, ...rest } = reception;
          return { ...rest, attempts: 0, nextTryAt: now };
        }).then(() => flush());
      }
    },
    [owner, flush, update],
  );

  const sendWithoutPhoto = useCallback(
    (key: string) => {
      const who = owner();
      if (!who) {
        return;
      }
      const now = Date.now();
      void update(who, key, (reception) => {
        // Nothing recorded under its key: its photo never left, or was refused. After a send without an answer, never changed.
        if (!reception.photoLost && reception.refused !== 'space') {
          return reception;
        }
        const { fileId: _gone, photoLost: _lost, refused: _refused, ...rest } = reception;
        return { ...rest, withPhoto: false, attempts: 0, nextTryAt: now };
      }).then(() => flush());
    },
    [owner, flush, update],
  );

  const value = useMemo<QueueValue>(
    () => ({ receptions, sent, dropped, acknowledgeDropped, receive, discard, retry, retakePhoto, sendWithoutPhoto }),
    [receptions, sent, dropped, acknowledgeDropped, receive, discard, retry, retakePhoto, sendWithoutPhoto],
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
