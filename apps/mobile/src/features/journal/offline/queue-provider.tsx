import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useSession } from '@/features/session/session-provider';
import { useOnline } from '@/shared/api/online';
import { onWritesResumed, setPendingWrites, stillOpen, writeTicket } from '@/shared/offline/outbox';
import { forgetPhoto, hasPhoto, keepPhoto, photoUri } from '@/shared/offline/photo-store';
import { retryDelay } from '@/shared/offline/retry';
import { recordJournalEntry, uploadJournalPhoto } from '../api';
import { bodyOf, held, heldPhoto, isQueuedNote, LOCAL_ERROR_TRIES, nextDue, outcomeOf, waiting, type QueuedNote, type QueuedPhoto } from './queue';
import { acknowledgeDropped as forgetDropped, keepQueue, readQueue, SHELF } from './storage';

export type NewNote = Pick<QueuedNote, 'key' | 'worksiteId' | 'date' | 'kind' | 'text' | 'taskId' | 'notedAt'>;

interface QueueValue {
  /** The account's notes not yet taken by the API: waiting, held, or refused. */
  notes: readonly QueuedNote[];
  /** Given up past seven days, not yet acknowledged. */
  dropped: number;
  acknowledgeDropped(): void;
  /**
   * Keeps the note and its photos (prepared, EXIF gone), then sends it as soon
   * as it can. A note this app would not read back is refused at once — thrown,
   * nothing kept — never dropped silently later.
   */
  record(note: NewNote, photos: readonly string[]): Promise<void>;
  /** Gives it up: the note and its photos leave the phone, nothing is sent. */
  discard(key: string): void;
  /** Its key named another note at the API: sent again as a new one, under a new key. Only then: nothing otherwise. */
  restart(key: string): void;
  /** Sends one held for its photos — gone from the phone, or never taken by the API — without them, as the person chose. */
  sendWithoutHeldPhotos(key: string): void;
  /** Notes taken by the API without their task — no longer the worksite's (`taskDropped`) — not yet acknowledged. */
  tasksDropped: number;
  acknowledgeTasksDropped(): void;
}

/** A note this app would not read back: refused before anything of it is kept. */
export class InvalidNote extends Error {
  constructor() {
    super('journal: a note this app cannot keep');
  }
}

const QueueContext = createContext<QueueValue | null>(null);

/** One of a note's photos, changed. */
const setPhoto = (photoId: string, change: Partial<QueuedPhoto>) => (note: QueuedNote) => ({
  ...note,
  photos: note.photos.map((photo) => (photo.id === photoId ? { ...photo, ...change } : photo)),
});
const SOURCE = 'journal';

/**
 * The site journal's notes, kept on the phone until the API has them, on the
 * receptions' rules (see DeliveryQueueProvider): each photo first, its
 * `fileId` kept at once, then the note under its key — sent again, the same
 * note comes back. A photo gone from the phone holds the note until the
 * person says; a photo gone from the API is sent again from the phone.
 */
export function JournalQueueProvider({ children }: { children: ReactNode }) {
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
  const [notes, setNotes] = useState<QueuedNote[]>([]);
  const [dropped, setDropped] = useState(0);
  const [tasksDropped, setTasksDropped] = useState(0);
  const current = useRef<{ accountId: string | null; notes: QueuedNote[] }>({ accountId, notes: [] });
  const flushing = useRef(false);
  const again = useRef(false);

  const commit = useCallback(async (owner: string, next: QueuedNote[]) => {
    if (current.current.accountId !== owner) {
      return;
    }
    current.current.notes = next;
    setNotes(next);
    setPendingWrites(SOURCE, waiting(next).length);
    await keepQueue(owner, next);
  }, []);

  const update = useCallback(
    (owner: string, key: string, change: (note: QueuedNote) => QueuedNote | null) =>
      commit(
        owner,
        current.current.notes.flatMap((note) => {
          if (note.key !== key) {
            return [note];
          }
          const changed = change(note);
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
      notes: for (;;) {
        const next = nextDue(current.current.notes, Date.now());
        if (!next || current.current.accountId !== owner || !stillOpen(ticket)) {
          break;
        }
        try {
          for (const photo of next.photos) {
            if (photo.fileId) {
              continue;
            }
            // Never sent without one of its photos unless the person said so.
            if (!hasPhoto(owner, photo.id, SHELF)) {
              await update(owner, next.key, setPhoto(photo.id, { lost: true }));
              continue notes;
            }
            const fileId = await uploadJournalPhoto(next.worksiteId, { uri: photoUri(owner, photo.id, SHELF), name: `${photo.id}.jpg` }, ticket.signal);
            await update(owner, next.key, setPhoto(photo.id, { fileId }));
          }
          // The photos took their time: the account may have been left, or the
          // note given up meanwhile. Neither is recorded.
          if (current.current.accountId !== owner || !stillOpen(ticket)) {
            break;
          }
          const ready = current.current.notes.find((note) => note.key === next.key);
          if (!ready) {
            continue;
          }
          const taken = await recordJournalEntry(ready.worksiteId, ready.date, bodyOf(ready, ready.photos.flatMap((photo) => (photo.fileId ? [photo.fileId] : []))), ticket.signal);
          // Kept, but without its task: said, so the person knows where it went.
          if (taken.taskDropped && current.current.accountId === owner) {
            setTasksDropped((count) => count + 1);
          }
          for (const photo of ready.photos) {
            forgetPhoto(owner, photo.id, SHELF);
          }
          await update(owner, next.key, () => null);
          if (current.current.accountId === owner) {
            void queryClient.invalidateQueries({ queryKey: ['journal', owner] });
          }
        } catch (error) {
          if (!stillOpen(ticket)) {
            break;
          }
          const outcome = outcomeOf(error, next.attempts);
          if (outcome.kind === 'session') {
            break;
          }
          await update(owner, next.key, (note) => {
            if (outcome.kind === 'refused') {
              return { ...note, refused: outcome.reason };
            }
            const later = { ...note, attempts: note.attempts + 1, nextTryAt: Date.now() + retryDelay(note.attempts + 1) };
            if (outcome.kind !== 'resendPhotos') {
              return later;
            }
            // A photo the API no longer has, or holds as another note's: each is sent again from the phone,
            // on the next send — its ticket, its checks — a few times, not without end.
            // Past that, held for the person, as for a lost photo: sent without them, or given up.
            const resent = (note.resent ?? 0) + 1;
            const photos = later.photos.map(({ fileId: _gone, ...photo }) => (resent >= LOCAL_ERROR_TRIES ? { ...photo, rejected: true as const } : photo));
            return { ...later, resent, photos };
          });
          if (current.current.notes.find((note) => note.key === next.key)?.refused === undefined) {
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
      const made = current.current.notes.filter((note) => !queue.some((kept) => kept.key === note.key));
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
    const waits = notes.filter((note) => note.refused === undefined && !held(note) && note.attempts > 0).map((note) => note.nextTryAt);
    if (waits.length === 0) {
      return;
    }
    const timer = setTimeout(() => void flush(), Math.max(0, Math.min(...waits) - Date.now()));
    return () => clearTimeout(timer);
  }, [notes, flush]);

  const record = useCallback(
    async (note: NewNote, uris: readonly string[]) => {
      const owner = current.current.accountId;
      if (!owner) {
        return;
      }
      const now = Date.now();
      const photos: QueuedPhoto[] = uris.map(() => ({ id: randomUUID() }));
      const queued: QueuedNote = { ...note, photos, queuedAt: now, attempts: 0, nextTryAt: now };
      // Checked as it will be read back: refused now, said, rather than dropped unseen later.
      if (!isQueuedNote(queued)) {
        throw new InvalidNote();
      }
      // The photos first, moved — never copied: a note never points at a photo not there.
      for (const [at, uri] of uris.entries()) {
        await keepPhoto(owner, photos[at]!.id, uri, SHELF);
      }
      await commit(owner, [...current.current.notes.filter((kept) => kept.key !== note.key), queued]);
      void flush();
    },
    [commit, flush],
  );

  const discard = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      const note = current.current.notes.find((one) => one.key === key);
      if (owner && note) {
        for (const photo of note.photos) {
          forgetPhoto(owner, photo.id, SHELF);
        }
        void update(owner, key, () => null);
      }
    },
    [update],
  );

  const restart = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      // Only a key refused as another note's: any other refusal stays as it is.
      if (owner && current.current.notes.find((note) => note.key === key)?.refused === 'journal.errors.clientIdTaken') {
        const now = Date.now();
        // Its photos stay: refused for its key, the first send attached them to nothing.
        void update(owner, key, ({ refused: _refused, ...note }) => ({ ...note, key: randomUUID(), attempts: 0, nextTryAt: now })).then(() => flush());
      }
    },
    [flush, update],
  );

  const sendWithoutHeldPhotos = useCallback(
    (key: string) => {
      const owner = current.current.accountId;
      const note = current.current.notes.find((one) => one.key === key);
      if (owner && note) {
        // Those the API would not take are still on the phone: they go from it too.
        for (const photo of note.photos.filter(heldPhoto)) {
          forgetPhoto(owner, photo.id, SHELF);
        }
        const now = Date.now();
        void update(owner, key, (kept) => ({ ...kept, photos: kept.photos.filter((photo) => !heldPhoto(photo)), attempts: 0, nextTryAt: now })).then(() => flush());
      }
    },
    [flush, update],
  );

  const acknowledgeDropped = useCallback(() => {
    setDropped(0);
    if (current.current.accountId) {
      void forgetDropped(current.current.accountId);
    }
  }, []);

  const acknowledgeTasksDropped = useCallback(() => setTasksDropped(0), []);

  const value = useMemo<QueueValue>(
    () => ({ notes, dropped, acknowledgeDropped, record, discard, restart, sendWithoutHeldPhotos, tasksDropped, acknowledgeTasksDropped }),
    [notes, dropped, acknowledgeDropped, record, discard, restart, sendWithoutHeldPhotos, tasksDropped, acknowledgeTasksDropped],
  );
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>;
}

export function useJournalQueue(): QueueValue {
  const value = useContext(QueueContext);
  if (!value) {
    throw new Error('useJournalQueue outside JournalQueueProvider');
  }
  return value;
}
