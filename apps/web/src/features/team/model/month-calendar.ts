import { monthBounds, type IWorkerAttendanceDay } from '@chantia/shared';

/**
 * What a day of a worker's month says, on the calendar.
 *
 * - `present`, `absent`: what the roll call kept.
 * - `unrecorded`: a working day gone by with nothing kept — worth asking about.
 * - `nonWorking`: Sunday, the weekly rest in Tunisia (provisional: no public
 *   holidays from the API yet, nothing invented here).
 * - `upcoming`: still to come.
 *
 * A day kept on a Sunday says what it kept: somebody did come.
 */
export type DayStatus = 'present' | 'absent' | 'unrecorded' | 'nonWorking' | 'upcoming';

export interface CalendarDay {
  /** `YYYY-MM-DD`. */
  date: string;
  /** Its number in the month. */
  day: number;
  status: DayStatus;
  /** What the roll call kept that day, if anything. */
  record: IWorkerAttendanceDay | null;
}

/** 0 for Monday … 6 for Sunday: the Tunisian week starts on Monday. */
export function weekdayIndex(date: string): number {
  return (new Date(`${date}T12:00:00.000Z`).getUTCDay() + 6) % 7;
}

function statusOf(date: string, record: IWorkerAttendanceDay | undefined, today: string): DayStatus {
  if (record) {
    return record.present ? 'present' : 'absent';
  }
  if (date > today) {
    return 'upcoming';
  }
  return weekdayIndex(date) === 6 ? 'nonWorking' : 'unrecorded';
}

/**
 * The month as weeks of seven, Monday to Sunday — `null` for the days of the
 * months around it. `today` is the worksite's day, `YYYY-MM-DD`.
 */
export function monthWeeks(month: string, days: readonly IWorkerAttendanceDay[], today: string): (CalendarDay | null)[][] {
  const { first, last } = monthBounds(month);
  const byDate = new Map(days.map((record) => [record.date, record]));
  const count = Number(last.slice(8, 10));
  const cells: (CalendarDay | null)[] = Array.from({ length: weekdayIndex(first) }, () => null);
  for (let day = 1; day <= count; day += 1) {
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const record = byDate.get(date);
    cells.push({ date, day, status: statusOf(date, record, today), record: record ?? null });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

/** The month in a few numbers: what the header says. */
export function monthSummary(weeks: readonly (CalendarDay | null)[][]): Record<'present' | 'absent' | 'unrecorded' | 'validated' | 'recorded', number> {
  const days = weeks.flat().filter((cell): cell is CalendarDay => cell !== null);
  const recorded = days.filter((cell) => cell.record !== null);
  return {
    present: days.filter((cell) => cell.status === 'present').length,
    absent: days.filter((cell) => cell.status === 'absent').length,
    unrecorded: days.filter((cell) => cell.status === 'unrecorded').length,
    recorded: recorded.length,
    validated: recorded.filter((cell) => cell.record!.validated).length,
  };
}

/** `YYYY-MM-DD` of today on the worksite's clock — not the browser's. */
export function siteToday(now: Date = new Date(), timeZone = 'Africa/Tunis'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(now);
}
