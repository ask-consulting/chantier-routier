import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { SHELVES } from '@/shared/offline/kept-under-rights';
import { givenUpList } from '@/shared/offline/given-up';
import type { DayLog, DayMachine } from '../model/log';
import { isQueuedLog, splitByAge, type QueuedLog } from './queue';

const QUEUE = 'equipmentDay.queue';
const dayName = (worksiteId: string, date: string) => `${SHELVES.equipmentDay}${worksiteId}.${date}`;

const dropped = givenUpList('equipmentDay.dropped', /^[A-Za-z0-9-]{1,64}$/);

// The whole queue gone for age: its entries are counted as given up, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? value.filter(isQueuedLog).map((entry) => entry.key) : []);
});

export async function readQueue(accountId: string, now: number = Date.now()): Promise<{ queue: QueuedLog[]; dropped: number }> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const { fresh, dropped: old } = splitByAge(Array.isArray(stored?.value) ? stored.value.filter(isQueuedLog) : [], now);
  if (old.length > 0) {
    await keepQueue(accountId, fresh, now);
  }
  return { queue: fresh, dropped: await dropped.add(accountId, old.map((entry) => entry.key)) };
}

export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);

export const keepQueue = (accountId: string, queue: readonly QueuedLog[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);

/** A worksite's machines of a day, as read: names, meters, logs — never a price, nor who logged. */
export const keepDay = (accountId: string, worksiteId: string, date: string, machines: readonly DayMachine[]) => keep(accountId, dayName(worksiteId, date), machines);

export async function readDay(accountId: string, worksiteId: string, date: string): Promise<{ value: DayMachine[]; savedAt: number } | null> {
  const stored = await read<unknown>(accountId, dayName(worksiteId, date));
  return stored && Array.isArray(stored.value) && stored.value.every(isKeptMachine) ? { value: stored.value, savedAt: stored.savedAt } : null;
}

const exactly = (value: unknown, fields: string): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.keys(value).sort().join(',') === fields;
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const text = (value: unknown) => typeof value === 'string';
const orNull = (value: unknown, check: (value: unknown) => boolean) => value === null || check(value);
const isMeter = (value: unknown) => exactly(value, 'on,reading') && number(value.reading) && text(value.on);

function isKeptLog(value: unknown): value is DayLog {
  return (
    exactly(value, 'breakdownHours,id,meterReading,note,runningHours,stationLiters,tankLiters,updatedAt') &&
    text(value.id) &&
    orNull(value.meterReading, number) &&
    number(value.runningHours) &&
    number(value.breakdownHours) &&
    orNull(value.tankLiters, number) &&
    orNull(value.stationLiters, number) &&
    orNull(value.note, text) &&
    text(value.updatedAt)
  );
}

/** A kept machine as this app writes it — exactly its fields: a price, should one ever slip in, rejects the whole day. */
export function isKeptMachine(value: unknown): value is DayMachine {
  return (
    exactly(value, 'designation,equipmentId,fleetNumber,log,nextMeter,previousMeter') &&
    text(value.equipmentId) &&
    text(value.designation) &&
    orNull(value.fleetNumber, text) &&
    orNull(value.previousMeter, isMeter) &&
    orNull(value.nextMeter, isMeter) &&
    orNull(value.log, isKeptLog)
  );
}
