import { useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSession } from '@/features/session/session-provider';
import { discardFile, forgetPhoto, hasPhoto, keepPhotos, photoUri } from '@/shared/offline/photo-store';
import type { PendingDescription } from '@/shared/offline/pending-rows';
import { tryLater, useWriteQueue } from '@/shared/offline/use-write-queue';
import { recordJournalEntry, uploadJournalPhoto } from '../api';
import { STORAGE_FULL_NOTE } from '@/shared/api/storage-full';
import { bodyOf, held, isQueuedNote, leftBehind, LOCAL_ERROR_TRIES, nextDue, outcomeOf, waiting, type QueuedNote, type QueuedPhoto } from './queue';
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
  /** One held because the company's space was full, sent again as it is, under its key. */
  retry(key: string): void;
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
  const queryClient = useQueryClient();
  const [tasksDropped, setTasksDropped] = useState(0);
  // Notes the API took without their task, said once the send is over — for the same account only.
  const withoutTask = useRef(new Set<string>());
  const queue = useWriteQueue<QueuedNote>(accountId, {
    source: SOURCE,
    // Its kind, its day, how many photos — never its text: a note may name someone (docs/23 §3).
    describe: (note): PendingDescription => ({
      queuedAt: note.queuedAt,
      worksiteId: note.worksiteId,
      what: 'pending.what.note',
      detail: note.photos.length > 0 ? { key: 'pending.detail.note', values: { kind: note.kind, day: note.date, count: note.photos.length } } : { key: 'pending.detail.noteBare', values: { kind: note.kind, day: note.date } },
      refusal: note.refused,
      photoLost: held(note),
      openHref: '/journal',
    }),
    discard: (_owner, key) => discard(key),
    read: readQueue,
    keep: keepQueue,
    forgetDropped,
    nextDue,
    waiting,
    timed: (note) => note.refused === undefined && !held(note) && note.attempts > 0,
    send: async (next, { owner, signal, open, find, update }) => {
      for (const photo of next.photos) {
        if (photo.fileId) {
          continue;
        }
        // Never sent without one of its photos unless the person said so.
        if (!hasPhoto(owner, photo.id, SHELF)) {
          await update(next.key, setPhoto(photo.id, { lost: true }));
          return 'next';
        }
        const fileId = await uploadJournalPhoto(next.worksiteId, { uri: photoUri(owner, photo.id, SHELF), name: `${photo.id}.jpg` }, signal);
        await update(next.key, setPhoto(photo.id, { fileId }));
      }
      // The photos took their time: the account may have been left, or the
      // note given up meanwhile. Neither is recorded.
      // Kept though the cancelled signal stops the send too: a second fence, should that one ever go.
      if (!open()) {
        return 'stop';
      }
      const ready = find(next.key);
      if (!ready) {
        return 'next';
      }
      const taken = await recordJournalEntry(ready.worksiteId, ready.date, bodyOf(ready, ready.photos.flatMap((photo) => (photo.fileId ? [photo.fileId] : []))), signal);
      // Kept, but without its task: said, so the person knows where it went.
      if (taken.taskDropped) {
        withoutTask.current.add(ready.key);
      }
      for (const photo of ready.photos) {
        forgetPhoto(owner, photo.id, SHELF);
      }
      return 'sent';
    },
    afterSent: (owner, note) => {
      if (withoutTask.current.delete(note.key)) {
        setTasksDropped((count) => count + 1);
      }
      void queryClient.invalidateQueries({ queryKey: ['journal', owner] });
    },
    failed: (next, error) => {
      const outcome = outcomeOf(error, next.attempts);
      if (outcome.kind === 'session') {
        return outcome;
      }
      return {
        kind: 'change',
        change: (note) => {
          if (outcome.kind === 'refused') {
            return { ...note, refused: outcome.reason };
          }
          const later = tryLater(note);
          if (outcome.kind !== 'resendPhotos') {
            return later;
          }
          // A photo the API no longer has, or holds as another note's: each is sent again from the phone,
          // on the next send — its ticket, its checks — a few times, not without end.
          // Past that, held for the person, as for a lost photo: sent without them, or given up.
          const resent = (note.resent ?? 0) + 1;
          const photos = later.photos.map(({ fileId: _gone, ...photo }) => (resent >= LOCAL_ERROR_TRIES ? { ...photo, rejected: true as const } : photo));
          return { ...later, resent, photos };
        },
      };
    },
  });
  const { items: notes, dropped, acknowledgeDropped, owner, current, add, update, flush } = queue;

  const record = useCallback(
    async (note: NewNote, uris: readonly string[]) => {
      const who = owner();
      if (!who) {
        uris.forEach(discardFile);
        return;
      }
      const now = Date.now();
      const photos: QueuedPhoto[] = uris.map(() => ({ id: randomUUID() }));
      const queued: QueuedNote = { ...note, photos, queuedAt: now, attempts: 0, nextTryAt: now };
      // Checked as it will be read back: refused now, said, rather than dropped unseen later.
      if (!isQueuedNote(queued)) {
        throw new InvalidNote();
      }
      // The photos first, moved — never copied. One that cannot be moved never
      // costs the note: kept all the same, it says so on its row at once.
      const lost = await keepPhotos(who, photos, uris, SHELF);
      await add(who, { ...queued, photos: photos.map((photo) => (lost.has(photo.id) ? { ...photo, lost: true } : photo)) });
    },
    [owner, add],
  );

  const discard = useCallback(
    (key: string) => {
      const who = owner();
      const note = current().find((one) => one.key === key);
      if (who && note) {
        for (const photo of note.photos) {
          forgetPhoto(who, photo.id, SHELF);
        }
        void update(who, key, () => null);
      }
    },
    [owner, current, update],
  );

  const restart = useCallback(
    (key: string) => {
      const who = owner();
      // Only a key refused as another note's: any other refusal stays as it is.
      if (who && current().find((note) => note.key === key)?.refused === 'journal.errors.clientIdTaken') {
        const now = Date.now();
        // Its photos stay: refused for its key, the first send attached them to nothing.
        void update(who, key, ({ refused: _refused, ...note }) => ({ ...note, key: randomUUID(), attempts: 0, nextTryAt: now })).then(() => flush());
      }
    },
    [owner, current, flush, update],
  );

  const retry = useCallback(
    (key: string) => {
      const who = owner();
      if (who) {
        const now = Date.now();
        void update(who, key, (note) => {
          if (note.refused !== STORAGE_FULL_NOTE) {
            return note;
          }
          const { refused: _refused, ...rest } = note;
          return { ...rest, attempts: 0, nextTryAt: now };
        }).then(() => flush());
      }
    },
    [owner, flush, update],
  );

  const sendWithoutHeldPhotos = useCallback(
    (key: string) => {
      const who = owner();
      const note = current().find((one) => one.key === key);
      // Nothing recorded under its key then: after a send without an answer, never changed.
      if (who && note && (held(note) || note.refused === STORAGE_FULL_NOTE)) {
        // Those the API would not take are still on the phone: they go from it too.
        for (const photo of note.photos.filter((one) => leftBehind(note, one))) {
          forgetPhoto(who, photo.id, SHELF);
        }
        const now = Date.now();
        void update(who, key, ({ refused: _refused, ...kept }) => ({ ...kept, photos: kept.photos.filter((photo) => !leftBehind(note, photo)), attempts: 0, nextTryAt: now })).then(() => flush());
      }
    },
    [owner, current, flush, update],
  );

  const acknowledgeTasksDropped = useCallback(() => setTasksDropped(0), []);

  const value = useMemo<QueueValue>(
    () => ({ notes, dropped, acknowledgeDropped, record, discard, restart, retry, sendWithoutHeldPhotos, tasksDropped, acknowledgeTasksDropped }),
    [notes, dropped, acknowledgeDropped, record, discard, restart, retry, sendWithoutHeldPhotos, tasksDropped, acknowledgeTasksDropped],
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
