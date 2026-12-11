import type { IAttendanceDay, IDayAbsence, IMyWorksite } from '@chantia/shared';
import { keep, read, whenExpired } from '@/shared/offline/device-store';
import { LISTS, SHELVES } from '@/shared/offline/kept-under-rights';
import { givenUpList } from '@/shared/offline/given-up';
import { fresh, isQueuedTap, type QueuedTap } from './queue';

/**
 * What the roll call keeps on the phone, reduced to the least: for a
 * worksite its id, code and name; for a worker their id, name,
 * qualification, state, task and why absent — a kind. No amount, no wage, no phone, no history of
 * corrections.
 */
export type KeptWorksite = Pick<IMyWorksite, 'id' | 'code' | 'name'>;
export type KeptDay = Pick<IAttendanceDay, 'worksiteId' | 'date' | 'validatedAt'> & {
  entries: {
    workerId: string;
    workerName: string;
    qualification: string | null;
    present: boolean | null;
    taskId: string | null;
    tasks: { id: string; label: string }[];
    /** Left out until the API sends it, and in a day kept before it did. */
    absence?: IDayAbsence | null;
    /** The day's last change, as read: sent back to replace a leave. */
    updatedAt?: string | null;
  }[];
};

const WORKSITES = LISTS.attendanceWorksites;
const QUEUE = 'attendance.queue';
const dayName = (worksiteId: string, date: string) => `${SHELVES.attendanceDay}${worksiteId}.${date}`;

/** A tap given up, by what makes it one: the worksite, the day, the worker. */
const tapKey = (tap: QueuedTap) => `${tap.worksiteId}_${tap.date}_${tap.workerId}`;
/** The keys of the taps given up, until the person has read so. */
const dropped = givenUpList('attendance.dropped', /^[0-9a-f-]{36}_\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}$/i);
/**
 * A tap the API refused is not counted: its refusal was already said on its
 * row. Only what never got its answer is lost unknowingly.
 */
const unanswered = (taps: readonly QueuedTap[]) => taps.filter((tap) => tap.refused === undefined).map(tapKey);

// The whole queue gone for age — the app not opened for a week: its taps are
// counted as given up before it goes, so the person is told.
whenExpired(QUEUE, async (accountId, value) => {
  await dropped.add(accountId, Array.isArray(value) ? unanswered(value.filter(isQueuedTap)) : []);
});

export const keptWorksites = (worksites: readonly IMyWorksite[]): KeptWorksite[] =>
  worksites.map(({ id, code, name }) => ({ id, code, name }));

export const keptDay = (day: IAttendanceDay): KeptDay => ({
  worksiteId: day.worksiteId,
  date: day.date,
  validatedAt: day.validatedAt,
  entries: day.entries.map(({ workerId, workerName, qualification, present, taskId, tasks, absence, updatedAt }) => ({
    workerId,
    workerName,
    qualification,
    present,
    taskId,
    tasks: tasks.map(({ id, label }) => ({ id, label })),
    ...(absence ? { absence: { kind: absence.kind, part: absence.part } } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  })),
});

export const keepWorksites = (accountId: string, worksites: readonly IMyWorksite[]) => keep(accountId, WORKSITES, keptWorksites(worksites));
export const readWorksites = (accountId: string) => read<KeptWorksite[]>(accountId, WORKSITES);

export const keepDay = (accountId: string, day: IAttendanceDay) => keep(accountId, dayName(day.worksiteId, day.date), keptDay(day));
export const readDay = (accountId: string, worksiteId: string, date: string) => read<KeptDay>(accountId, dayName(worksiteId, date));

export interface ReadQueue {
  queue: QueuedTap[];
  /** Taps given up — past seven days, never answered — not yet acknowledged. */
  dropped: number;
}

/**
 * The account's taps waiting on the phone. What is past seven days (or dated
 * to come) is not sent: it goes, and is counted so the person is told.
 */
export async function readQueue(accountId: string, now: number = Date.now()): Promise<ReadQueue> {
  const stored = await read<unknown[]>(accountId, QUEUE, now);
  const valid = Array.isArray(stored?.value) ? stored.value.filter(isQueuedTap) : [];
  const queue = fresh(valid, now);
  const old = valid.filter((tap) => !queue.includes(tap));
  if (old.length > 0) {
    await keepQueue(accountId, queue, now);
  }
  return { queue, dropped: await dropped.add(accountId, unanswered(old)) };
}

/** The person has read that their taps were given up. */
export const acknowledgeDropped = (accountId: string) => dropped.acknowledge(accountId);

export const keepQueue = (accountId: string, queue: readonly QueuedTap[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
