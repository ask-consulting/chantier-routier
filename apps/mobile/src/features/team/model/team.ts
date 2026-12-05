import { MEMBER_DEFAULTS, MEMBER_DETAILS, type DemoMember, type MemberDetails } from '@/preview';

/** Everyone, or no one: the two shortcuts a roll call needs. */
export function markAll(team: readonly DemoMember[], present: boolean): Set<string> {
  return new Set(present ? team.map((member) => member.id) : []);
}

export function detailsOf(id: string): MemberDetails {
  return { ...MEMBER_DEFAULTS, ...MEMBER_DETAILS[id] };
}

export type DayState = 'present' | 'absent' | 'rest' | 'blank';

export interface DayCell {
  day: number | null;
  state: DayState;
}

/**
 * A month as a calendar grid from Monday: blanks before the 1st, then each day
 * present, absent, or rest (Sunday). Days after `today` are blank — not worked yet.
 */
export function monthGrid(
  year: number,
  month: number,
  absentDays: readonly number[],
  today: number = Number.POSITIVE_INFINITY,
): DayCell[] {
  const leading = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const absent = new Set(absentDays);
  const cells: DayCell[] = Array.from({ length: leading }, () => ({ day: null, state: 'blank' }));
  for (let day = 1; day <= length; day += 1) {
    const sunday = new Date(Date.UTC(year, month, day)).getUTCDay() === 0;
    cells.push({
      day,
      state: sunday ? 'rest' : day > today ? 'blank' : absent.has(day) ? 'absent' : 'present',
    });
  }
  return cells;
}

export function daysWorked(cells: readonly DayCell[]): number {
  return cells.filter((cell) => cell.state === 'present').length;
}

/** Days × rate, less what was advanced. Never below zero. */
export function amountDue(days: number, dailyRate: number, advance: number): number {
  return Math.max(0, days * dailyRate - advance);
}
