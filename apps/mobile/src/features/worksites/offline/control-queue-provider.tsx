import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { onWritesResumed, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { retryDelay } from '@/shared/offline/retry';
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
  const online = useOnline();
  const queryClient = useQueryClient();
  const [checks, setChecks] = useState<QueuedCheck[]>([]);
  const [dropped, setDropped] = useState(0);
  const current = useRef<{ accountId: string | null; checks: QueuedCheck[] }>({ accountId, checks: [] });
  const flushing = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (owner: string, next: QueuedCheck[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.checks = next;
    setChecks(next);
    setPendingWrites(SOURCE, waiting(next).length);
    await keepChecks(owner, next);
  }, []);

  const update = useCallback(
    (owner: string, key: string, change: (check: QueuedCheck) => QueuedCheck | null) =>
      commit(
        owner,
        current.current.checks.flatMap((check) => {
          if (check.key !== key) {
            return [check];
          }
          const changed = change(check);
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
      checks: for (;;) {
        const next = nextDue(current.current.checks, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          for (const photo of next.photos) {
            if (photo.fileId) {
              continue;
            }
            if (!hasPhoto(owner, photo.id, SHELF)) {
              await update(owner, next.key, (check) => ({ ...check, photoLost: true }));
              continue checks;
            }
            const fileId = await uploadControlPhoto(next.worksiteId, { uri: photoUri(owner, photo.id, SHELF), name: `${photo.id}.jpg` }, ticket.signal);
            await update(owner, next.key, (check) => ({ ...check, photos: check.photos.map((one) => (one.id === photo.id ? { ...one, fileId } : one)) }));
          }
          // The photos took their time: the account may have been left, or the check given up meanwhile.
          const ready = current.current.checks.find((check) => check.key === next.key);
          if (current.current.accountId !== owner || !stillOpen(ticket)) {
            break;
          }
          if (!ready) {
            continue;
          }
          await recordControlCheck(ready.taskId, bodyOf(ready, ready.photos.flatMap((photo) => (photo.fileId ? [photo.fileId] : []))), ticket.signal);
          ready.photos.forEach((photo) => forgetPhoto(owner, photo.id, SHELF));
          await update(owner, next.key, () => null);
          if (current.current.accountId === owner) {
            void queryClient.invalidateQueries({ queryKey: ['worksites'] });
          }
        } catch (error) {
          if (!stillOpen(ticket)) {
            break;
          }
          const outcome = outcomeOf(error, next.attempts);
          if (outcome.kind === 'session') {
            break;
          }
          await update(owner, next.key, (check) => {
            if (outcome.kind === 'refused') {
              return { ...check, refused: outcome.reason };
            }
            const later = { ...check, attempts: check.attempts + 1, nextTryAt: Date.now() + retryDelay(check.attempts + 1) };
            if (outcome.kind === 'restart') {
              // Nothing recorded under the key: the same check, under a new one, its photos as they are.
              return { ...check, key: randomUUID(), attempts: 0, nextTryAt: Date.now() };
            }
            if (outcome.kind === 'retry') {
              return later;
            }
            // The API no longer has the photos: sent again from the phone, a few times, not without end.
            const resent = (check.resent ?? 0) + 1;
            const photos = later.photos.map(({ id }) => ({ id }));
            return resent >= LOCAL_ERROR_TRIES ? { ...later, resent, photos, refused: 'controls.errors.photos' } : { ...later, resent, photos };
          });
          if (outcome.kind !== 'restart' && current.current.checks.find((check) => check.key === next.key)?.refused === undefined) {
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
    void readChecks(accountId).then(({ queue, dropped: given }) => {
      if (!live || current.current.accountId !== accountId) {
        return;
      }
      setDropped(given);
      const made = current.current.checks.filter((check) => !queue.some((kept) => kept.key === check.key));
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
    const listener = AppState.addEventListener('change', (state) => state === 'active' && void flush());
    return () => listener.remove();
  }, [flush]);
  useEffect(() => {
    const waits = checks.filter((check) => check.refused === undefined && !check.photoLost && check.attempts > 0).map((check) => check.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    const timer = setTimeout(() => void flush(), Math.max(0, Math.min(...waits) - Date.now()));
    return () => clearTimeout(timer);
  }, [checks, flush]);

  const record = useCallback(
    async (check: NewCheck, uris: readonly string[]) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      const now = Date.now();
      const queued: QueuedCheck = { ...check, photos: uris.map(() => ({ id: randomUUID() })), queuedAt: now, attempts: 0, nextTryAt: now };
      // Checked as it will be read back: refused now, said, rather than dropped unseen later.
      if (!isQueuedCheck(queued)) {
        throw new InvalidCheck();
      }
      // The photos first, moved — never copied: a check never points at a photo not there.
      for (const [at, uri] of uris.entries()) {
        await keepPhoto(owner, queued.photos[at]!.id, uri, SHELF);
      }
      await commit(owner, [...current.current.checks.filter((kept) => kept.key !== check.key), queued]);
      void flush();
    },
    [commit, flush],
  );

  const discard = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      const check = current.current.checks.find((one) => one.key === key);
      if (owner && check) {
        check.photos.forEach((photo) => forgetPhoto(owner, photo.id, SHELF));
        void update(owner, key, () => null);
      }
    },
    [update],
  );

  const acknowledgeDropped = useCallback(() => setDropped(0), []);

  const value = useMemo<QueueValue>(() => ({ checks, dropped, acknowledgeDropped, record, discard }), [checks, dropped, acknowledgeDropped, record, discard]);
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useControlQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useControlQueue outside ControlQueueProvider');
  }
  return value;
}
