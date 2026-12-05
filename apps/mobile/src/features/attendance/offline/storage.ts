import type { IAttendanceDay, IMyWorksite } from '@chantia/shared';
import { keep, read } from '@/shared/offline/device-store';
import { fresh, isQueuedTap, type QueuedTap } from './queue';

/**
 * What the roll call keeps on the phone, reduced to the least: for a
 * worksite its id, code and name; for a worker their id, name,
 * qualification, state and task. No amount, no wage, no phone, no history of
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
  }[];
};

const WORKSITES = 'attendance.worksites';
const QUEUE = 'attendance.queue';
const dayName = (worksiteId: string, date: string) => `attendance.day.${worksiteId}.${date}`;

export const keptWorksites = (worksites: readonly IMyWorksite[]): KeptWorksite[] =>
  worksites.map(({ id, code, name }) => ({ id, code, name }));

export const keptDay = (day: IAttendanceDay): KeptDay => ({
  worksiteId: day.worksiteId,
  date: day.date,
  validatedAt: day.validatedAt,
  entries: day.entries.map(({ workerId, workerName, qualification, present, taskId, tasks }) => ({
    workerId,
    workerName,
    qualification,
    present,
    taskId,
    tasks: tasks.map(({ id, label }) => ({ id, label })),
  })),
});

export const keepWorksites = (accountId: string, worksites: readonly IMyWorksite[]) => keep(accountId, WORKSITES, keptWorksites(worksites));
export const readWorksites = (accountId: string) => read<KeptWorksite[]>(accountId, WORKSITES);

export const keepDay = (accountId: string, day: IAttendanceDay) => keep(accountId, dayName(day.worksiteId, day.date), keptDay(day));
export const readDay = (accountId: string, worksiteId: string, date: string) => read<KeptDay>(accountId, dayName(worksiteId, date));

export async function readQueue(accountId: string, now: number = Date.now()): Promise<QueuedTap[]> {
  const stored = await read<QueuedTap[]>(accountId, QUEUE, now);
  return Array.isArray(stored?.value) ? fresh(stored.value.filter(isQueuedTap), now) : [];
}

export const keepQueue = (accountId: string, queue: readonly QueuedTap[], now: number = Date.now()) => keep(accountId, QUEUE, queue, now);
