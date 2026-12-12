import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { uploadWorksitePhoto } from '@/shared/api/upload-photo';
import { discardFile, forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { HSE_READY } from '../hse-ready';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { recordSafetyTalk, reportHseEvent } from '../api';
import { bodyOf, fileRejected, isTalk, LOCAL_ERROR_TRIES, nextDue, outcomeOf, photosOf, waiting, type Queued, type QueuedReport } from './queue';
import { talkBody, type QueuedTalk } from './talk';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue, SHELF } from './storage';

export type NewReport = Omit<QueuedReport, 'key' | 'photos' | 'photoLost' | 'resent' | 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;
export type NewTalk = Omit<QueuedTalk, 'key' | 'talk' | 'queuedAt' | 'attempts' | 'nextTryAt' | 'refused'>;

interface QueueValue {
  /** The account's reports not yet taken by the API — waiting or refused. */
  reports: readonly QueuedReport[];
  /** The account's safety talks not yet taken — waiting or refused. */
  talks: readonly QueuedTalk[];
  /** Given up — past seven days — not yet acknowledged. */
  dropped: number;
  acknowledgeDropped(): void;
  /** Kept under a new `requestId`, its photos moved onto the « hse » shelf, then sent as soon as it can. */
  report(report: NewReport, photoUris?: readonly string[]): Promise<void>;
  /** A safety talk, kept the same way. */
  talk(talk: NewTalk): Promise<void>;
  /** Taken off the phone, after the person confirmed. */
  discard(key: string): void;
  /**
   * The same report again, when the person asks: under its key when a send
   * went unanswered — the API may hold it, the replay gives it back — and
   * under a new one otherwise, or when the key is another's (`requestIdTaken`).
   */
  restart(key: string): Promise<void>;
  /** The person's choice for a report held by its photos: sent without those lost or, the company's space full, not sent yet — or, refused for them, without any. */
  sendWithoutPhotos(key: string): Promise<void>;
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
  const queue = useWriteQueue<Queued>(accountId, {
    source: 'hse',
    describe: (item): PendingDescription => ({
      queuedAt: item.queuedAt,
      worksiteId: item.worksiteId,
      what: 'pending.what.hse',
      detail: { key: isTalk(item) ? 'pending.detail.hse.talk' : `pending.detail.hse.${item.kind}`, values: {} },
      ...(item.refused === undefined ? {} : { refusal: item.refused }),
      photoLost: !isTalk(item) && item.photoLost === true,
      openHref: isTalk(item) ? '/safety-talk' : '/hse',
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (item) => item.refused === undefined && (isTalk(item) || !item.photoLost) && item.attempts > 0,
    send: async (next, { owner, signal, open, find, update }) => {
      if (isTalk(next)) {
        await recordSafetyTalk(next.worksiteId, talkBody(next), signal);
        return 'sent';
      }
      // Each photo first, as an `hse_photo`, its id kept at once: a retry never sends it twice.
      for (const photo of next.photos ?? []) {
        if (photo.fileId) {
          continue;
        }
        if (!hasPhoto(owner, photo.id, SHELF)) {
          await update(next.key, (item) => ({ ...item, photoLost: true }));
          return 'next';
        }
        let fileId: string;
        try {
          fileId = await uploadWorksitePhoto(next.worksiteId, 'hse_photo', { uri: photoUri(owner, photo.id, SHELF), name: `${photo.id}.jpg` }, signal);
        } catch (error) {
          if (!fileRejected(error)) {
            throw error;
          }
          // Its photo refused never costs the report: the person says whether it goes without.
          // Never sent again, it leaves the phone at once.
          forgetPhoto(owner, photo.id, SHELF);
          await update(next.key, (item) => ({ ...item, photoLost: true }));
          return 'next';
        }
        await update(next.key, (item) => (isTalk(item) ? item : { ...item, photos: (item.photos ?? []).map((one) => (one.id === photo.id ? { ...one, fileId } : one)) }));
      }
      const ready = find(next.key);
      if (!open()) {
        return 'stop';
      }
      if (!ready || isTalk(ready)) {
        return 'next';
      }
      // The answer is not kept: a report read back is sensitive (docs/36 §4).
      await reportHseEvent(ready.worksiteId, bodyOf(ready, (ready.photos ?? []).flatMap((photo) => (photo.fileId ? [photo.fileId] : []))), signal);
      // Sent: off the phone at once (docs/36 §7).
      (ready.photos ?? []).forEach((photo) => forgetPhoto(owner, photo.id, SHELF));
      return 'sent';
    },
    failed: (next, error) => {
      const outcome = outcomeOf(error, next.attempts);
      if (outcome.kind === 'session') {
        return outcome;
      }
      if (outcome.kind === 'refused') {
        return { kind: 'change', change: (item) => ({ ...item, refused: outcome.reason }) };
      }
      if (outcome.kind === 'resendPhotos') {
        // The API no longer has the photos: sent again from the phone, a few times, not without end.
        return {
          kind: 'change',
          change: (item) => {
            if (isTalk(item)) {
              return tryLater(item);
            }
            const resent = (item.resent ?? 0) + 1;
            const later = { ...tryLater(item), resent, photos: (item.photos ?? []).map(({ id }) => ({ id })) };
            return resent >= LOCAL_ERROR_TRIES ? { ...later, refused: 'hse.refused.photos' } : later;
          },
        };
      }
      return { kind: 'change', change: (item) => ({ ...tryLater(item), ...(outcome.lost ? { answerLost: true as const } : {}) }) };
    },
  });
  const { items, dropped, acknowledgeDropped, owner, current, add, update, flush } = queue;

  const report = useCallback(
    async (fresh: NewReport, photoUris: readonly string[] = []) => {
      const who = owner();
      if (!who) {
        photoUris.forEach(discardFile);
        return;
      }
      const now = Date.now();
      const photos = photoUris.map(() => ({ id: randomUUID() }));
      // The photos first, moved — never copied. One that cannot be moved never
      // costs the report: kept all the same, it says so on its row at once.
      let lost = false;
      for (const [at, uri] of photoUris.entries()) {
        try {
          await keepPhoto(who, photos[at]!.id, uri, SHELF);
        } catch {
          lost = true;
          discardFile(uri);
        }
      }
      await add(who, { ...fresh, ...(photos.length > 0 ? { photos } : {}), ...(lost ? { photoLost: true as const } : {}), key: randomUUID(), queuedAt: now, attempts: 0, nextTryAt: now });
    },
    [owner, add],
  );

  const talk = useCallback(
    async (fresh: NewTalk) => {
      const who = owner();
      if (!who) {
        return;
      }
      const now = Date.now();
      await add(who, { ...fresh, talk: true, key: randomUUID(), queuedAt: now, attempts: 0, nextTryAt: now });
    },
    [owner, add],
  );

  const discard = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        // Its photos with it.
        photosOf(current().filter((one) => one.key === key)).forEach((photo) => forgetPhoto(who, photo, SHELF));
        void update(who, key, () => null);
      }
    },
    [owner, current, update],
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
      // No space for a photo: the report itself never left, its key and the photos already sent are still its own.
      const same = (answerLost && !taken) || refused === 'hse.refused.space';
      // Under a new key, its photos sent again: one sent for a report never recorded is never pointed at by another.
      // Asked by the person, its sends are counted from none again.
      const again = isTalk(old) ? {} : { ...(!same && old.photos ? { photos: old.photos.map(({ id }) => ({ id })) } : {}), resent: undefined };
      await update(who, key, () => ({ ...rest, ...again, ...(same ? { key, answerLost } : { key: randomUUID() }), attempts: 0, nextTryAt: now }));
      void flush();
    },
    [owner, current, update, flush],
  );

  const sendWithoutPhotos = useCallback(
    async (key: string) => {
      const who = owner();
      const held = current().find((one) => one.key === key);
      if (!who || !held || isTalk(held)) {
        return;
      }
      // Refused for its photos: none goes. Held by some: the others, sent or still here, stay.
      const full = held.refused === 'hse.refused.space';
      const kept = held.refused && !full ? [] : (held.photos ?? []).filter((photo) => photo.fileId || (!full && hasPhoto(who, photo.id, SHELF)));
      (held.photos ?? []).filter((photo) => !kept.includes(photo)).forEach((photo) => forgetPhoto(who, photo.id, SHELF));
      const { photos: _photos, photoLost: _lost, resent: _resent, refused: _refused, ...rest } = held;
      await update(who, key, () => ({ ...rest, ...(kept.length > 0 ? { photos: kept } : {}), attempts: 0, nextTryAt: Date.now() }));
      void flush();
    },
    [owner, current, update, flush],
  );

  const reports = useMemo(() => items.filter((item): item is QueuedReport => !isTalk(item)), [items]);
  const talks = useMemo(() => items.filter(isTalk), [items]);
  const value = useMemo<QueueValue>(
    () => ({ reports, talks, dropped, acknowledgeDropped, report, talk, discard, restart, sendWithoutPhotos }),
    [reports, talks, dropped, acknowledgeDropped, report, talk, discard, restart, sendWithoutPhotos],
  );
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useHseQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useHseQueue outside HseQueueProvider');
  }
  return value;
}
