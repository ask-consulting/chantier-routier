import { MATERIAL_UNITS } from '@chantia/shared';
import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { givenUpList } from '@/shared/offline/given-up';
import type { MaterialChoice } from '../model/consumption';
import { isQueuedConsumption, splitByAge, type QueuedConsumption } from './queue';

const QUEUE = 'consumptions.queue';
const choicesName = (worksiteId: string, taskId: string) => `${SHELVES.consumptionChoices}${worksiteId}.${taskId}`;

const dropped = givenUpList('consumptions.dropped', /^[A-Za-z0-9-]{1,64}$/);

// The whole queue gone for age: its entries are counted as given up, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? value.filter(isQueuedConsumption).map((entry) => entry.key) : []);
});

export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedConsumption[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const { fresh, dropped: old } = splitByAge(Array.isArray(stored?.value) ? stored.value.filter(isQueuedConsumption) : [], now);
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, old.map((entry) => entry.key)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);

export const keepQueue = (accountId: string, queue: readonly QueuedConsumption[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);

/** The materials a task's entry offers, as read: names, units, planned quantities — never a price. */
export const keepChoices = (accountId: string, worksiteId: string, taskId: string, choices: readonly MaterialChoice[]) => keep(accountId, choicesName(worksiteId, taskId), choices);

export async function readChoices(accountId: string, worksiteId: string, taskId: string): Promise<{ value: MaterialChoice[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, choicesName(worksiteId, taskId));
  return stored && Array.isArray(stored.value) && stored.value.every(isKeptChoice) ? { value: stored.value, savedAt: stored.savedAt } : null;
}

const CHOICE_FIELDS = 'label,labels,materialId,planned,unit';

/** A kept choice as this app writes it — exactly its fields: a price, should one ever slip in, rejects the whole list. */
export function isKeptChoice(value: unknown): value is MaterialChoice {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const choice = value as Record<string, unknown>;
  const labels = choice.labels;
  return (
    Object.keys(choice).sort().join(',') === CHOICE_FIELDS &&
    typeof choice.materialId === 'string' &&
    (choice.label === null || typeof choice.label === 'string') &&
    typeof labels === 'object' &&
    labels !== null &&
    Object.values(labels).every((label) => typeof label === 'string') &&
    (MATERIAL_UNITS as readonly unknown[]).includes(choice.unit) &&
    (choice.planned === null || (typeof choice.planned === 'number' && Number.isFinite(choice.planned)))
  );
}
