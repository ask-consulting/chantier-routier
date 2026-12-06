import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { givenUpList } from '@/shared/offline/given-up';
import { forgetPhoto, forgetPhotosExcept } from '@/shared/offline/photo-store';
import { isQueuedExpense, KEY, splitByAge, type QueuedExpense } from './queue';

const QUEUE = 'expenses.queue';
/** The keys of the expenses given up, until the person has read so: one never counted twice. */
const dropped = givenUpList('expenses.dropped', KEY);
/** A refused one was already said on its row: only what never got its answer is lost unknowingly. */
const unanswered = (expenses: readonly QueuedExpense[]) => expenses.filter((expense) => expense.refused === undefined).map((expense) => expense.key);

// The whole queue gone for age — the app not opened for a week: counted as given up, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? unanswered(value.filter(isQueuedExpense)) : []);
});

/**
 * The account's expenses waiting on the phone. Past seven days they go, their
 * receipts with them, and are counted so the person is told; a receipt no
 * expense waits for goes too.
 */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedExpense[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedExpense) : [];
  const { fresh, dropped: old } = splitByAge(valid, now);
  for (const expense of old) {
    forgetPhoto(accountId, expense.key, 'expenses');
  }
  forgetPhotosExcept(accountId, new Set(fresh.filter((expense) => expense.withPhoto).map((expense) => expense.key)), 'expenses');
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, unanswered(old)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);
export const keepQueue = (accountId: string, queue: readonly QueuedExpense[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
