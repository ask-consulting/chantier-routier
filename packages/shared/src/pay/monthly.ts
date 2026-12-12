import { AbsenceKind, AbsencePart, PayMode, SalaryChangeRule } from '../enums/plan.enums';
import type { IDayAbsence } from '../interfaces/attendance.interface';
import { roundMinor } from '../money/money';
import { HOURS_PER_DAY, SALARY_DAYS } from '../planning/pay';

/**
 * The month of a worker paid by the month (docs/21, « Le calcul du mois »).
 * Every amount is a whole number of millimes; every day `YYYY-MM-DD` on the
 * site's clock. The salary is the file's, read in its history — never the
 * rate frozen on a day, which is the assignment's.
 */

/** One line of the file's salary history: the salary, and the day it starts. Of two on one day, the later in the list. */
export interface DatedSalary {
  /** `0`: from that day, the file pays another way — or not at all. */
  rate: number;
  /** `YYYY-MM-DD`. */
  effectiveFrom: string;
}

/** A line of the roll call as the month reads it: one per worksite and date. */
export interface MonthlyDay {
  /** `YYYY-MM-DD`. */
  date: string;
  present: boolean;
  absence: IDayAbsence | null;
}

export interface MonthlyPay {
  /** The month's salary, after `salaryChangeRule`. */
  salary: number;
  /** Days withheld, halves included, at most 26. */
  withheldDays: number;
  /** What the withheld days take off, each at the salary in force that day. */
  deduction: number;
  /** `salary − deduction`, never below zero: the line's base before advances and the rest. */
  base: number;
  /** Dates absent with no reason given: nothing withheld, shown to the accountant. */
  untypedAbsences: number;
}

const WITHHELD: readonly AbsenceKind[] = [AbsenceKind.UNPAID_LEAVE, AbsenceKind.UNJUSTIFIED];

/** The salary in force on a day: the latest line whose date has come, `0` before the first. */
export function salaryOn(history: readonly DatedSalary[], day: string): number {
  let inForce: DatedSalary | null = null;
  for (const line of history) {
    if (line.effectiveFrom <= day && (inForce === null || line.effectiveFrom >= inForce.effectiveFrom)) {
      inForce = line;
    }
  }
  return inForce?.rate ?? 0;
}

/** The salary in force on a day, `0` while the file pays another way, and once the worker has left (`endsOn`, their last day paid). */
export function salaryUntil(history: readonly DatedSalary[], endsOn: string | null): (date: string) => number {
  return (date) => (endsOn !== null && date > endsOn ? 0 : salaryOn(history, date));
}

/** Every date of `YYYY-MM`, in order. */
function datesOf(month: string): string[] {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  const length = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length }, (_, at) => `${month}-${String(at + 1).padStart(2, '0')}`);
}

/** Monday to Saturday: the working days the 26 count. */
const isWorkingDay = (date: string): boolean => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0;

/**
 * What one date withholds: 1 for a whole day unpaid or unjustified, present
 * on no worksite; 0.5 for such a half day; 0 otherwise. A paid leave, an
 * absence with no reason, a date with no line at all: nothing.
 */
export function withheldOn(lines: readonly MonthlyDay[]): number {
  const present = lines.some((line) => line.present);
  let withheld = 0;
  for (const { absence } of lines) {
    if (absence && WITHHELD.includes(absence.kind)) {
      withheld = Math.max(withheld, absence.part === AbsencePart.HALF ? 0.5 : present ? 0 : 1);
    }
  }
  return withheld;
}

/**
 * The month's salary (docs/21, `salaryChangeRule`).
 *
 * - `prorata`: each salary for its share of the 26 days — the working days
 *   (Monday to Saturday) of the month before each change, at most 26:
 *   `old × j / 26 + new × (26 − j) / 26` for one change.
 * - `wholeMonth`: the salary in force on the month's last day.
 * - The month a worker is taken on or leaves, or is paid another way for some
 *   of its working days, whatever the rule: the working days the salary
 *   covers in it, each at its salary, over 26 (provisional decision of the
 *   tech lead, 2026-12-11). Taken on Monday the 29th of a
 *   month ending on Wednesday: 3 / 26. A Sunday alone not covered takes nothing
 *   off: the month is whole once its working days are. At most 26 / 26
 *   without a rule of its own: such a month misses a working day, and has
 *   27 at most.
 *
 * `endsOn`: the last day paid of a worker who leaves, `null` otherwise.
 */
export function monthSalary(month: string, history: readonly DatedSalary[], rule: SalaryChangeRule, endsOn: string | null = null): number {
  const dates = datesOf(month);
  const last = dates[dates.length - 1]!;
  const salaryAt = salaryUntil(history, endsOn);
  const working = dates.filter(isWorkingDay);
  const covered = working.filter((date) => salaryAt(date) > 0);
  if (covered.length < working.length) {
    return roundMinor(covered.reduce((total, date) => total + salaryAt(date), 0) / SALARY_DAYS);
  }
  // The month's last salary: its last working day's when a Sunday ends it, the worker gone the day before.
  const lastSalary = salaryAt(last) || salaryAt(working[working.length - 1]!);
  if (rule === SalaryChangeRule.WHOLE_MONTH) {
    return lastSalary;
  }
  let total = 0;
  let counted = 0;
  for (const date of dates) {
    if (isWorkingDay(date)) {
      total += salaryAt(date);
      counted += 1;
    }
  }
  // Back to 26 days at the salary of the month's last day: a month of 24 or
  // 25 working days counts it once or twice more; one of 27 once less — its
  // 27th working day is always its last day (a 31st that is a Sunday makes
  // five Sundays), so this is j at most 26.
  total += lastSalary * (SALARY_DAYS - counted);
  return roundMinor(total / SALARY_DAYS);
}

/**
 * The month of a worker paid by the month: the salary, less the days
 * withheld, each at the salary in force that day over 26, at most 26 days.
 * Only a working day (Monday to Saturday) withholds: an unpaid leave set on a
 * Sunday takes nothing (provisional, for the chartered accountant to
 * confirm). Rounded once, on the deduction.
 */
export function monthlyPay(
  month: string,
  history: readonly DatedSalary[],
  rule: SalaryChangeRule,
  days: readonly MonthlyDay[],
  endsOn: string | null = null,
): MonthlyPay {
  const byDate = new Map<string, MonthlyDay[]>();
  for (const day of days) {
    if (day.date.startsWith(`${month}-`)) {
      byDate.set(day.date, [...(byDate.get(day.date) ?? []), day]);
    }
  }
  const salaryAt = salaryUntil(history, endsOn);
  let withheldDays = 0;
  let deduction = 0;
  let untypedAbsences = 0;
  for (const [date, lines] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // A working day under contract only: a Sunday, a day before the first salary or after leaving withholds nothing.
    const withheld = isWorkingDay(date) && salaryAt(date) > 0 ? Math.min(withheldOn(lines), SALARY_DAYS - withheldDays) : 0;
    withheldDays += withheld;
    deduction += (withheld * salaryAt(date)) / SALARY_DAYS;
    if (lines.every((line) => !line.present && line.absence === null)) {
      untypedAbsences += 1;
    }
  }
  const salary = monthSalary(month, history, rule, endsOn);
  const rounded = roundMinor(deduction);
  return { salary, withheldDays, deduction: rounded, base: Math.max(0, salary - rounded), untypedAbsences };
}

/**
 * The hourly rate extra hours are paid at, whatever the way of paying
 * (docs/21): the rate by the hour, the day's over 8, the salary over 26 × 8.
 * Not rounded: the caller rounds once, on the hours times the rate.
 */
export function referenceHourlyRate(payMode: PayMode, rate: number): number | null {
  switch (payMode) {
    case PayMode.HOUR:
      return rate;
    case PayMode.DAY:
      return rate / HOURS_PER_DAY;
    case PayMode.MONTH:
      return rate / (SALARY_DAYS * HOURS_PER_DAY);
    case PayMode.TASK:
      return null;
  }
}
