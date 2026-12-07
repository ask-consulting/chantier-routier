import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { givenUpList } from '@/shared/offline/given-up';
import { isQueuedDone, splitByAge, type QueuedDone } from './done-queue';

const QUEUE = 'done.queue';
const dropped = givenUpList('done.dropped', /^[0-9a-f-]{36}$/i);

whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? value.filter(isQueuedDone).map((entry) => entry.key) : []);
});

export async function readDoneQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedDone[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const { fresh, dropped: old } = splitByAge(Array.isArray(stored?.value) ? stored.value.filter(isQueuedDone) : [], now);
  if (old.length > 0) {
    await keepDoneQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, old.map((entry) => entry.key)) };
}

export const acknowledgeDoneDropped = (accountId: string) => dropped.acknowledge(accountId);
export const keepDoneQueue = (accountId: string, queue: readonly QueuedDone[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
