import type { IWorkerAttendanceDay } from '@chantia/shared';

/** A day of the calendar: recorded present or absent, not recorded, or a blank before the first. */
export type DayState = 'present' | 'absent' | 'none' | 'blank';

export interface DayCell {
  /** The day of the month, `null` for a blank before the first. */
  day: number | null;
  state: DayState;
  /** Recorded, and not yet validated: the office may still see it change. */
  pending: boolean;
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** « décembre 2026 » for `2026-12`. */
export function monthLabel(month: string): string {
  return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/**
 * The weeks of a month, Monday first, each day as the roll call kept it:
 * nothing is guessed — a day not recorded is said so, a Sunday included.
 */
export function monthCells(month: string, days: readonly IWorkerAttendanceDay[]): DayCell[] {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  const leading = (new Date(Date.UTC(year, index, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  const byDay = new Map(days.map((day) => [Number(day.date.slice(8, 10)), day]));
  const cells: DayCell[] = Array.from({ length: leading }, () => ({ day: null, state: 'blank', pending: false }));
  for (let day = 1; day <= length; day += 1) {
    const kept = byDay.get(day);
    cells.push({
      day,
      state: kept ? (kept.present ? 'present' : 'absent') : 'none',
      pending: kept !== undefined && !kept.validated,
    });
  }
  return cells;
}

/** How many days the worker was there, and how many of them are not validated yet. */
export function presence(days: readonly IWorkerAttendanceDay[]): { present: number; pending: number } {
  const here = days.filter((day) => day.present);
  return { present: here.length, pending: here.filter((day) => !day.validated).length };
}
