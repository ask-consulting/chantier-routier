import type { IAttendanceEntry, IAttendanceState, IAttendanceTask, IDayAbsence } from '@chantia/shared';

/**
 * The roll call's rules on the screen side. What a day is, which task it is
 * costed on and when it locks are the API's (`@chantia/shared/attendance`);
 * these only decide what a tap does and which day comes next.
 */

/** The day `delta` days away, as `YYYY-MM-DD`. */
export function shiftDay(day: string, delta: number): string {
  const date = new Date(`${day}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** A tap flips present and absent; somebody not yet tapped becomes present. */
export function nextPresence(entry: Pick<IAttendanceEntry, 'present'>): boolean {
  return entry.present !== true;
}

/** Where the day of a present worker is costed: a task, or the worksite itself. */
export type Placement = { kind: 'task'; label: string } | { kind: 'worksite' } | { kind: 'pick' };

export function placementOf(entry: Pick<IAttendanceEntry, 'present' | 'taskId' | 'tasks'>): Placement {
  if (entry.taskId) {
    const task = entry.tasks.find((candidate) => candidate.id === entry.taskId);
    return { kind: 'task', label: task?.label ?? '' };
  }
  // Present on no task while there are several to choose from: not chosen yet.
  if (entry.present === true && entry.tasks.length > 1) {
    return { kind: 'pick' };
  }
  return { kind: 'worksite' };
}

/**
 * A day as a few words, for a correction's before and after: absent, or the
 * task it was costed on, or the worksite itself.
 */
export function describeState(
  state: Pick<IAttendanceState, 'present' | 'taskId' | 'absence'>,
  tasks: readonly IAttendanceTask[],
  words: { absent: string; onWorksite: string; removedTask: string; absence?: (absence: IDayAbsence) => string },
): string {
  // Why, and for how much of the day: a leave changed into another one is a change too.
  if (state.absence && words.absence) {
    return `${describeState({ ...state, absence: null }, tasks, words)} · ${words.absence(state.absence)}`;
  }
  if (!state.present) {
    return words.absent;
  }
  if (state.taskId === null) {
    return words.onWorksite;
  }
  return tasks.find((task) => task.id === state.taskId)?.label ?? words.removedTask;
}

/** A real day of the calendar, `YYYY-MM-DD` — 2026-02-31 is not one. */
export function isCalendarDay(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
