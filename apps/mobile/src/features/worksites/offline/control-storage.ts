import { keep, read } from '@/shared/offline/device-store';
import { forgetPhoto, forgetPhotosExcept } from '@/shared/offline/photo-store';
import { isQueuedCheck, splitByAge, type QueuedCheck } from './control-queue';

const QUEUE = 'controls.queue';
export const SHELF = 'controls';
const photosOf = (checks: readonly QueuedCheck[]) => checks.flatMap((check) => check.photos.map((photo) => photo.id));

/**
 * The account's checks waiting on the phone. Past seven days they go, their
 * photos with them, and are counted so the person is told; a photo no check
 * waits for goes too.
 */
export async function readChecks(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedCheck[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedCheck) : [];
  const { fresh, dropped } = splitByAge(valid, now);
  for (const photo of photosOf(dropped)) {
    forgetPhoto(accountId, photo, SHELF);
  }
  forgetPhotosExcept(accountId, new Set(photosOf(fresh)), SHELF);
  if (dropped.length > 0) {
    await keepChecks(accountId, fresh, now);
  }
  return { queue: fresh, dropped: dropped.filter((check) => check.refused === undefined).length };
}

export const keepChecks = (accountId: string, queue: readonly QueuedCheck[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
