import type { IAttendanceEntry, IAttendanceTask } from '../interfaces/attendance.interface';

/** A full day, when nobody says otherwise. */
export const DEFAULT_WORK_HOURS = 8;

/** The most a day can hold. Twelve, not twenty-four: past that it is a typing mistake. */
export const MAX_WORK_HOURS = 12;

export interface DatedTask extends IAttendanceTask {
  /** `YYYY-MM-DD`, or `null` when the planning has no date for it. */
  plannedStart: string | null;
  plannedEnd: string | null;
}

/**
 * The tasks a worker could have worked on that day: those of their assignments
 * whose planned period covers it.
 *
 * A task with no dates covers any day. When none covers the day — the planning
 * slipped, or the worker came early — every assignment is offered rather than
 * none: the foreman knows where the worker was, the planning only guesses.
 */
export function tasksForDay(assignments: readonly DatedTask[], date: string): IAttendanceTask[] {
  const covering = assignments.filter(
    (task) =>
      (task.plannedStart === null || task.plannedStart <= date) &&
      (task.plannedEnd === null || date <= task.plannedEnd),
  );
  return (covering.length > 0 ? covering : assignments).map(({ id, label }) => ({ id, label }));
}

/** The task a day is costed on when nobody picked one: the only candidate, or none. */
export function deduceTask(candidates: readonly IAttendanceTask[]): string | null {
  return candidates.length === 1 ? candidates[0]!.id : null;
}

/** The hours recorded: what was entered, else a full day for the present and nothing for the absent. */
export function hoursFor(present: boolean, hours: number | undefined): number {
  if (!present) {
    return 0;
  }
  return hours ?? DEFAULT_WORK_HOURS;
}

/** A validated day is locked: only somebody allowed to correct it may change it. */
export function canChangeDay(validatedAt: string | null, mayCorrect: boolean): boolean {
  return validatedAt === null || mayCorrect;
}

/** « 14 / 16 » — present out of everybody on the roll call. */
export function attendanceCount(entries: readonly Pick<IAttendanceEntry, 'present'>[]): {
  present: number;
  total: number;
} {
  return { present: entries.filter((entry) => entry.present === true).length, total: entries.length };
}

/** `YYYY-MM-DD` of a date, in UTC — the worksite's day, as the database stores it. */
export function isoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** A reason worth keeping: something other than blanks. */
export function hasReason(reason: string | undefined | null): boolean {
  return (reason ?? '').trim() !== '';
}
