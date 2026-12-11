import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { givenUpList } from '@/shared/offline/given-up';
import { isQueuedReport, splitByAge, type QueuedReport } from './queue';

const QUEUE = 'hse.queue';
/** The keys of the reports given up, until the person has read so. */
const dropped = givenUpList('hse.dropped', /^[0-9a-f-]{36}$/i);

// The whole queue gone for age — the app not opened for a week: counted as given up, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? value.filter(isQueuedReport).map((report) => report.key) : []);
});

/** The account's reports on the phone: past seven days they go, and are counted so the person is told. */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedReport[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedReport) : [];
  const { fresh, dropped: old } = splitByAge(valid, now);
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, old.map((report) => report.key)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);

export const keepQueue = (accountId: string, queue: readonly QueuedReport[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
