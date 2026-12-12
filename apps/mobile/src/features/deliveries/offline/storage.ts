import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { givenUpList } from '@/shared/offline/given-up';
import { forgetPhoto, forgetPhotosExcept } from '@/shared/offline/photo-store';
import type { ReceivableOrder } from '../model/delivery';
import { isQueuedReception, splitByAge, type QueuedReception } from './queue';

const QUEUE = 'deliveries.queue';
const ordersName = (worksiteId: string) => `${SHELVES.deliveryOrders}${worksiteId}`;

/** The keys of the receptions given up, until the person has read so. */
const dropped = givenUpList('deliveries.dropped', /^[A-Za-z0-9-]{1,64}$/);

// The whole queue gone for age — the app not opened for a week: its
// receptions are counted as given up before it goes, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  const keys = Array.isArray(value) ? value.filter(isQueuedReception).map((reception) => reception.key) : [];
  await dropped.add(accountId, keys);
});

export interface ReadQueue {
  queue: QueuedReception[];
  /** Receptions given up — past seven days, or their record lost with only their photo left — not yet acknowledged. */
  dropped: number;
}

/**
 * The account's receptions waiting on the phone. What is past seven days goes,
 * its photo with it, and is counted so the person is told; a photo no
 * reception waits for any more goes too, and counts as one given up.
 */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<ReadQueue> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedReception) : [];
  const { fresh, dropped: old } = splitByAge(valid, now);
  for (const reception of old) {
    forgetPhoto(accountId, reception.key);
  }
  const orphans = forgetPhotosExcept(accountId, new Set(fresh.filter((reception) => reception.withPhoto).map((reception) => reception.key)));
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, [...old.map((reception) => reception.key), ...orphans]) };
}

/** The person has read that they were given up. */
export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);

export const keepQueue = (accountId: string, queue: readonly QueuedReception[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);

/** The orders as the reception reads them — names, units, quantities; never a price. */
export const keepOrders = (accountId: string, worksiteId: string, orders: readonly ReceivableOrder[]) => keep(accountId, ordersName(worksiteId), orders);

export async function readOrders(accountId: string, worksiteId: string): Promise<{ value: ReceivableOrder[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, ordersName(worksiteId));
  return stored && Array.isArray(stored.value) && stored.value.every(isKeptOrder) ? { value: stored.value, savedAt: stored.savedAt } : null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const string = (value: unknown) => typeof value === 'string';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

/** A kept order as this app writes it — and nothing of a price, should one ever have slipped in. */
export function isKeptOrder(value: unknown): value is ReceivableOrder {
  if (!isObject(value) || !Array.isArray(value.lines)) {
    return false;
  }
  const keys = Object.keys(value).sort().join(',');
  return (
    keys === 'expectedOn,id,lines,receiptStatus,reference,status,supplierName' &&
    string(value.id) &&
    string(value.reference) &&
    string(value.supplierName) &&
    string(value.status) &&
    (value.expectedOn === null || string(value.expectedOn)) &&
    value.lines.every(
      (line: unknown) =>
        isObject(line) &&
        Object.keys(line).sort().join(',') === 'id,label,labels,receipt,unit' &&
        string(line.id) &&
        (line.label === null || string(line.label)) &&
        isObject(line.labels) &&
        string(line.unit) &&
        isObject(line.receipt) &&
        number(line.receipt.ordered) &&
        number(line.receipt.delivered) &&
        number(line.receipt.remaining),
    )
  );
}
