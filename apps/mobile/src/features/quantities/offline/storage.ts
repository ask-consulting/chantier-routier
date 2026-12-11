import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { givenUpList } from '@/shared/offline/given-up';
import type { TaskItem } from '../api';
import { isQueuedQuantity, splitByAge, type QueuedQuantity } from './queue';

const QUEUE = 'quantities.queue';
/** Under its worksite, so a right lost there purges it; a copy kept under the task alone, before, is never read again. */
const itemsName = (worksiteId: string, taskId: string) => `${SHELVES.taskItems}${worksiteId}.${taskId}`;

/** The keys of the entries given up, until the person has read so. */
const dropped = givenUpList('quantities.dropped', /^[A-Za-z0-9-]{1,64}$/);

// The whole queue gone for age — the app not opened for a week: its entries
// are counted as given up before it goes, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  const keys = Array.isArray(value) ? value.filter(isQueuedQuantity).map((entry) => entry.key) : [];
  await dropped.add(accountId, keys);
});

/** The account's entries waiting on the phone; what is past seven days goes, counted so the person is told. */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedQuantity[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedQuantity) : [];
  const { fresh, dropped: old } = splitByAge(valid, now);
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, old.map((entry) => entry.key)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);

export const keepQueue = (accountId: string, queue: readonly QueuedQuantity[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);

/** A task's items as the entry reads them — numbers, names, units, quantities; never a price. */
export const keepItems = (accountId: string, worksiteId: string, taskId: string, items: readonly TaskItem[]) => keep(accountId, itemsName(worksiteId, taskId), items);

export async function readItems(accountId: string, worksiteId: string, taskId: string): Promise<{ value: TaskItem[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, itemsName(worksiteId, taskId));
  return stored && Array.isArray(stored.value) && stored.value.every(isKeptItem) ? { value: stored.value, savedAt: stored.savedAt } : null;
}

const ITEM_FIELDS = 'contractItemId,dailyRate,done,id,label,number,plannedPkEndM,plannedPkStartM,plannedQuantity,taskId,unit';
/**
 * Added since, each checked when there: the chapter (docs/28), the task's own
 * quantity (docs/27). A copy kept before them is still read, so an update does
 * not lose the items kept for offline.
 */
const LATER_FIELDS = new Set(['section', 'ownMeasure']);
const SECTION_FIELDS = 'id,label,number,position';
const string = (value: unknown) => typeof value === 'string';
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const numberOrNull = (value: unknown) => value === null || number(value);

const isKeptSection = (value: unknown) => {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'object' || value === undefined) {
    return false;
  }
  const section = value as Record<string, unknown>;
  return Object.keys(section).sort().join(',') === SECTION_FIELDS && string(section.id) && (section.number === null || string(section.number)) && string(section.label) && number(section.position);
};

/** A kept item as this app writes it — and nothing of a price, should one ever have slipped in. */
export function isKeptItem(value: unknown): value is TaskItem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    Object.keys(item).filter((key) => !LATER_FIELDS.has(key)).sort().join(',') === ITEM_FIELDS &&
    (!('section' in item) || isKeptSection(item.section)) &&
    (!('ownMeasure' in item) || typeof item.ownMeasure === 'boolean') &&
    string(item.id) &&
    string(item.taskId) &&
    string(item.contractItemId) &&
    string(item.number) &&
    string(item.label) &&
    string(item.unit) &&
    number(item.plannedQuantity) &&
    number(item.done) &&
    numberOrNull(item.plannedPkStartM) &&
    numberOrNull(item.plannedPkEndM) &&
    numberOrNull(item.dailyRate)
  );
}
