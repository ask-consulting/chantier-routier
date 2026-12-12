import { useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { discardFile, forgetPhoto, hasPhoto, keepPhotos, photoUri } from '@/shared/offline/photo-store';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { recordControlCheck, uploadControlPhoto } from '../api';
import { bodyOf, isQueuedCheck, LOCAL_ERROR_TRIES, nextDue, outcomeOf, waiting, type QueuedCheck } from './control-queue';
import { keepChecks, readChecks, SHELF } from './control-storage';

export type NewCheck = Pick<QueuedCheck, 'key' | 'worksiteId' | 'taskId' | 'taskLabel' | 'result' | 'comment' | 'checkedAt'>;

interface QueueValue {
  /** The account's checks not yet taken by the API: waiting, held, or refused. */
  checks: readonly QueuedCheck[];
  /** Given up past seven days, not yet acknowledged. */
  dropped: number;
  acknowledgeDropped(): void;
  /** Keeps the check and its photos (prepared, EXIF gone), then sends it as soon as it can. Throws, keeping nothing, on a check this app would not read back. */
  record(check: NewCheck, photos: readonly string[]): Promise<void>;
  /** Gives it up: the check and its photos leave the phone, nothing is sent. */
  discard(key: string): void;
  /** One held because the company's space was full, sent again as it is, under its key. */
  retry(key: string): void;
}

export class InvalidCheck extends Error {
  constructor() {
    super('controls: a check this app cannot keep');
  }
}

const QueueContext = createContext<QueueValue | null>(null);
const SOURCE = 'controls';

/**
 * The controls made on the site, kept on the phone until the API has them, on
 * the journal's rules: each photo first, its `fileId` kept at once, then the
 * check under its key — sent again, the same check comes back. A photo gone
 * from the phone holds the check: it is its proof, never sent without it.
 */
export function ControlQueueProvider({ children }: { children: ReactNode }) {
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
  const queue = useWriteQueue<QueuedCheck>(accountId, {
    source: SOURCE,
    describe: (check): PendingDescription => ({
      queuedAt: check.queuedAt,
      worksiteId: check.worksiteId,
      what: 'pending.what.check',
      detail: { key: 'pending.detail.check', values: { task: check.taskLabel, result: check.result } },
      refusal: check.refused,
      photoLost: check.photoLost === true,
      openHref: `/progress?worksite=${encodeURIComponent(check.worksiteId)}`,
    }),
    discard: (_owner, key) => discard(key),
    read: readChecks,
    keep: keepChecks,
    nextDue,
    waiting,
    timed: (check) => check.refused === undefined && !check.photoLost && check.attempts > 0,
    send: async (next, { owner, signal, open, find, update }) => {
      for (const photo of next.photos) {
        if (photo.fileId) {
          continue;
        }
        if (!hasPhoto(owner, photo.id, SHELF)) {
          await update(next.key, (check) => ({ ...check, photoLost: true }));
          return 'next';
        }
        const fileId = await uploadControlPhoto(next.worksiteId, { uri: photoUri(owner, photo.id, SHELF), name: `${photo.id}.jpg` }, signal);
        await update(next.key, (check) => ({ ...check, photos: check.photos.map((one) => (one.id === photo.id ? { ...one, fileId } : one)) }));
      }
      // The photos took their time: the account may have been left, or the check given up meanwhile.
      const ready = find(next.key);
      // Kept though the cancelled signal stops the send too: a second fence, should that one ever go.
      if (!open()) {
        return 'stop';
      }
      if (!ready) {
        return 'next';
      }
      await recordControlCheck(ready.taskId, bodyOf(ready, ready.photos.flatMap((photo) => (photo.fileId ? [photo.fileId] : []))), signal);
      ready.photos.forEach((photo) => forgetPhoto(owner, photo.id, SHELF));
      return 'sent';
    },
    afterSent: () => void queryClient.invalidateQueries({ queryKey: ['worksites'] }),
    failed: (next, error) => {
      const outcome = outcomeOf(error, next.attempts);
      if (outcome.kind === 'session') {
        return outcome;
      }
      if (outcome.kind === 'restart') {
        // Nothing recorded under the key: the same check, under a new one, its photos as they are.
        return { kind: 'change', goOn: true, change: (check) => ({ ...check, key: randomUUID(), attempts: 0, nextTryAt: Date.now() }) };
      }
      return {
        kind: 'change',
        change: (check) => {
          if (outcome.kind === 'refused') {
            return { ...check, refused: outcome.reason };
          }
          const later = tryLater(check);
          if (outcome.kind === 'retry') {
            return later;
          }
          // The API no longer has the photos: sent again from the phone, a few times, not without end.
          const resent = (check.resent ?? 0) + 1;
          const photos = later.photos.map(({ id }) => ({ id }));
          return resent >= LOCAL_ERROR_TRIES ? { ...later, resent, photos, refused: 'controls.errors.photos' } : { ...later, resent, photos };
        },
      };
    },
  });
  const { items: checks, dropped, owner, current, add, update, flush } = queue;

  const record = useCallback(
    async (check: NewCheck, uris: readonly string[]) => {
      const who = owner();
      if (!who) {
        uris.forEach(discardFile);
        return;
      }
      const now = Date.now();
      const queued: QueuedCheck = { ...check, photos: uris.map(() => ({ id: randomUUID() })), queuedAt: now, attempts: 0, nextTryAt: now };
      // Checked as it will be read back: refused now, said, rather than dropped unseen later.
      if (!isQueuedCheck(queued)) {
        throw new InvalidCheck();
      }
      // The photos first, moved — never copied. One that cannot be moved: the check is
      // kept, and says on its row that it is to be made again — the photo is its proof.
      const lost = await keepPhotos(who, queued.photos, uris, SHELF);
      await add(who, lost.size > 0 ? { ...queued, photoLost: true } : queued);
    },
    [owner, add],
  );

  const discard = useCallback(
    (key: string) => {
      const who = owner();
      const check = current().find((one) => one.key === key);
      if (who && check) {
        check.photos.forEach((photo) => forgetPhoto(who, photo.id, SHELF));
        void update(who, key, () => null);
      }
    },
    [owner, current, update],
  );

  const retry = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        const now = Date.now();
        void update(who, key, (check) => {
          if (check.refused !== STORAGE_FULL_NOTE) {
            return check;
          }
          const { refused: _refused, ...rest } = check;
          return { ...rest, attempts: 0, nextTryAt: now };
        }).then(() => flush());
      }
    },
    [owner, flush, update],
  );

  const { acknowledgeDropped } = queue;

  const value = useMemo<QueueValue>(() => ({ checks, dropped, acknowledgeDropped, record, discard, retry }), [checks, dropped, acknowledgeDropped, record, discard, retry]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useControlQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useControlQueue outside ControlQueueProvider');
  }
  return value;
}
