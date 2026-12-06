import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { givenUpList } from '@/shared/offline/given-up';
import { forgetPhoto, forgetPhotosExcept } from '@/shared/offline/photo-store';
import { isQueuedNote, KEY, splitByAge, type QueuedNote } from './queue';

const QUEUE = 'journal.queue';
export const SHELF = 'journal';
/** The keys of the notes given up, until the person has read so: one never counted twice. */
const dropped = givenUpList('journal.dropped', KEY);
/** A refused one was already said on its row: only what never got its answer is lost unknowingly. */
const unanswered = (notes: readonly QueuedNote[]) => notes.filter((note) => note.refused === undefined).map((note) => note.key);
const photosOf = (notes: readonly QueuedNote[]) => notes.flatMap((note) => note.photos.map((photo) => photo.id));

// The whole queue gone for age — the app not opened for a week: counted as given up, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? unanswered(value.filter(isQueuedNote)) : []);
});

/**
 * The account's notes waiting on the phone. Past seven days they go, their
 * photos with them, and are counted so the person is told; a photo no note
 * waits for goes too.
 */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedNote[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedNote) : [];
  const { fresh, dropped: old } = splitByAge(valid, now);
  for (const photo of photosOf(old)) {
    forgetPhoto(accountId, photo, SHELF);
  }
  forgetPhotosExcept(accountId, new Set(photosOf(fresh)), SHELF);
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, unanswered(old)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);
export const keepQueue = (accountId: string, queue: readonly QueuedNote[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
