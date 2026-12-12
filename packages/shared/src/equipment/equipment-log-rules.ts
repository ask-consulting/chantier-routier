import { siteToday } from '../costs/figures';
import { EQUIPMENT_LOG_ERRORS, EQUIPMENT_LOG_LIMITS, type EquipmentLogError, type IEquipmentLog, type IMeterReading } from '../interfaces/equipment-log.interface';
import { saysSomething } from '../text/says-something';

/**
 * The bounds of a machine's day log (docs/30 §3), pure: the API refuses with
 * them, and the phone checks them before sending, with the same words — the
 * site manager corrects on the spot, not the next day.
 */

export interface IEquipmentLogProblem {
  field: 'date' | 'meterReading' | 'runningHours' | 'breakdownHours' | 'tankLiters' | 'stationLiters' | 'note' | 'reason';
  code: EquipmentLogError;
  params?: Record<string, string | number>;
}

const { hoursPerDay, hoursPerUnit, meterDecimals, meterMax, fuelMax, fuelDecimals, daysBack, noteMax, reasonMax } = EQUIPMENT_LOG_LIMITS;

/** `value` carries no more than `decimals` decimals — read as a person typed it, not as a float stores it. */
function hasDecimals(value: number, decimals: number): boolean {
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/** The meter in whole tenths — its one decimal — so a difference is compared exactly: 32.2 − 8.2 is 24, not 24.000000000000004. */
const tenths = (reading: number): number => Math.round(reading * 10);

/** A real day written `YYYY-MM-DD`: « 2026-02-30 » is none, never carried over to March. */
export function isDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return false;
  }
  const [year = NaN, month = NaN, date = NaN] = day.split('-').map(Number);
  const time = Date.UTC(year, month - 1, date);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day;
}

const dayNumber = (day: string): number => {
  const [year = NaN, month = NaN, date = NaN] = day.split('-').map(Number);
  return Date.UTC(year, month - 1, date) / 86_400_000;
};

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
export function daysFromTo(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

function validHours(hours: number): boolean {
  return Number.isFinite(hours) && hours >= 0 && hours <= hoursPerDay && Math.abs(hours * hoursPerUnit - Math.round(hours * hoursPerUnit)) < 1e-6;
}

/** Running and breakdown hours: each by quarters, from zero, and both within a day. */
export function hoursWithinDay(runningHours: number, breakdownHours: number): IEquipmentLogProblem | null {
  if (!validHours(runningHours)) {
    return { field: 'runningHours', code: EQUIPMENT_LOG_ERRORS.hoursInvalid };
  }
  if (!validHours(breakdownHours)) {
    return { field: 'breakdownHours', code: EQUIPMENT_LOG_ERRORS.hoursInvalid };
  }
  return runningHours + breakdownHours > hoursPerDay ? { field: 'runningHours', code: EQUIPMENT_LOG_ERRORS.hoursOverDay } : null;
}

/**
 * The hour meter never goes back, and runs no more than 24 h a day: between
 * the last reading before `date` and the first after it, of any worksite.
 * A log without a meter has no bound.
 */
export function meterWithin(
  reading: number | null,
  date: string,
  previous: IMeterReading | null,
  next: IMeterReading | null,
): IEquipmentLogProblem | null {
  if (reading === null) {
    return null;
  }
  if (!Number.isFinite(reading) || reading < 0 || reading > meterMax || !hasDecimals(reading, meterDecimals)) {
    return { field: 'meterReading', code: EQUIPMENT_LOG_ERRORS.meterInvalid };
  }
  if (previous) {
    if (reading < previous.reading) {
      return { field: 'meterReading', code: EQUIPMENT_LOG_ERRORS.meterBackwards, params: { previous: previous.reading, on: previous.on } };
    }
    if (tenths(reading) - tenths(previous.reading) > hoursPerDay * 10 * daysFromTo(previous.on, date)) {
      return { field: 'meterReading', code: EQUIPMENT_LOG_ERRORS.meterJump, params: { previous: previous.reading, on: previous.on } };
    }
  }
  if (next) {
    if (reading > next.reading) {
      return { field: 'meterReading', code: EQUIPMENT_LOG_ERRORS.meterBackwards, params: { next: next.reading, on: next.on } };
    }
    if (tenths(next.reading) - tenths(reading) > hoursPerDay * 10 * daysFromTo(date, next.on)) {
      return { field: 'meterReading', code: EQUIPMENT_LOG_ERRORS.meterJump, params: { next: next.reading, on: next.on } };
    }
  }
  return null;
}

/** Fuel from one source in a day: none, or from zero to the largest tank, one decimal. */
export function fuelWithin(liters: number | null, field: 'tankLiters' | 'stationLiters'): IEquipmentLogProblem | null {
  if (liters === null) {
    return null;
  }
  return Number.isFinite(liters) && liters >= 0 && liters <= fuelMax && hasDecimals(liters, fuelDecimals)
    ? null
    : { field, code: EQUIPMENT_LOG_ERRORS.fuelOutOfRange };
}

/**
 * The fuel of a day, each fill with its source (docs/30 §11.2): each within
 * the largest tank, then both together — compared in whole tenths, so
 * 1200.1 + 799.9 is 2000, not 2000.0000000000002.
 */
export function fuelSourcesWithin(tankLiters: number | null, stationLiters: number | null): IEquipmentLogProblem | null {
  const each = fuelWithin(tankLiters, 'tankLiters') ?? fuelWithin(stationLiters, 'stationLiters');
  if (each) {
    return each;
  }
  return tenths(tankLiters ?? 0) + tenths(stationLiters ?? 0) > tenths(fuelMax)
    ? { field: 'stationLiters', code: EQUIPMENT_LOG_ERRORS.fuelOverDay, params: { max: fuelMax } }
    : null;
}

export type SiteDay = { ok: true; date: string; clockAdjusted: boolean } | { ok: false; problem: IEquipmentLogProblem };

/**
 * The day a log is for, on Tunis's clock: today or one of the `daysBack`
 * before. One day ahead is a phone's clock run past midnight: brought back to
 * today, and said so. Further ahead, a day to come. A day that does not
 * exist — « 2026-02-30 », « demain » — is none.
 */
export function siteDayOf(date: string, now: Date): SiteDay {
  if (!isDay(date)) {
    return { ok: false, problem: { field: 'date', code: EQUIPMENT_LOG_ERRORS.dayInvalid } };
  }
  const today = siteToday(now);
  const ahead = daysFromTo(today, date);
  if (ahead > 1) {
    return { ok: false, problem: { field: 'date', code: EQUIPMENT_LOG_ERRORS.dayInFuture } };
  }
  if (ahead === 1) {
    return { ok: true, date: today, clockAdjusted: true };
  }
  return -ahead > daysBack ? { ok: false, problem: { field: 'date', code: EQUIPMENT_LOG_ERRORS.dayTooOld } } : { ok: true, date, clockAdjusted: false };
}

export interface IEquipmentLogValues {
  date: string;
  meterReading: number | null;
  runningHours: number;
  breakdownHours: number;
  tankLiters: number | null;
  stationLiters: number | null;
  note: string | null;
}

type Neighbours = { previous: IMeterReading | null; next: IMeterReading | null };

const found = (problems: (IEquipmentLogProblem | null)[]): IEquipmentLogProblem[] => problems.filter((problem): problem is IEquipmentLogProblem => problem !== null);

/** The bounds a log keeps however old it is: its meter, its hours, its fuel, its note. */
const valueProblems = (values: IEquipmentLogValues, date: string, neighbours: Neighbours): (IEquipmentLogProblem | null)[] => [
  meterWithin(values.meterReading, date, neighbours.previous, neighbours.next),
  hoursWithinDay(values.runningHours, values.breakdownHours),
  fuelSourcesWithin(values.tankLiters, values.stationLiters),
  values.note !== null && values.note.length > noteMax ? { field: 'note', code: EQUIPMENT_LOG_ERRORS.noteTooLong } : null,
];

/** Every bound of a creation at once, the day first: what the phone shows before sending, what the API refuses. */
export function equipmentLogProblems(values: IEquipmentLogValues, now: Date, neighbours: Neighbours): IEquipmentLogProblem[] {
  const day = siteDayOf(values.date, now);
  return found([day.ok ? null : day.problem, ...valueProblems(values, day.ok ? day.date : values.date, neighbours)]);
}

/** Whether correcting or deleting the log of that day says why: one older than a creation takes — a cost already read changes with it. */
export function logChangeNeedsReason(date: string, now: Date): boolean {
  return daysFromTo(date, siteToday(now)) > daysBack;
}

/** The reason of a correction or a deletion, its ends trimmed: required past `daysBack`, `reasonMax` at most. */
export function logChangeReasonProblem(date: string, reason: string | null | undefined, now: Date): IEquipmentLogProblem | null {
  const said = reason?.trim() ?? '';
  if (said.length > reasonMax) {
    return { field: 'reason', code: EQUIPMENT_LOG_ERRORS.reasonTooLong, params: { max: reasonMax } };
  }
  return logChangeNeedsReason(date, now) && !saysSomething(said) ? { field: 'reason', code: EQUIPMENT_LOG_ERRORS.reasonRequired } : null;
}

/** Every bound of a correction at once: a creation's but the day's — a log is corrected however old — and its reason. */
export function equipmentLogCorrectionProblems(
  values: IEquipmentLogValues,
  reason: string | null | undefined,
  now: Date,
  neighbours: Neighbours,
): IEquipmentLogProblem[] {
  return found([...valueProblems(values, values.date, neighbours), logChangeReasonProblem(values.date, reason, now)]);
}

/**
 * Litres an hour over these logs — the tank's and the station's together — to
 * one decimal. Null with no hour run, or no fill noted: nothing to say, never 0.
 */
export function litersPerHour(logs: readonly Pick<IEquipmentLog, 'runningHours' | 'tankLiters' | 'stationLiters'>[]): number | null {
  const filled = logs.some((log) => log.tankLiters !== null || log.stationLiters !== null);
  const liters = logs.reduce((sum, log) => sum + tenths(log.tankLiters ?? 0) + tenths(log.stationLiters ?? 0), 0);
  const quarters = logs.reduce((sum, log) => sum + Math.round(log.runningHours * hoursPerUnit), 0);
  return filled && quarters > 0 ? Math.round((liters * hoursPerUnit) / quarters) / 10 : null;
}

/**
 * What the hour meter ran beyond the hours logged — below zero: less — by the
 * day of each reading: the difference with the reading before it, less the
 * running hours of every day since, its own included. Null when one of those
 * days has no log — forgotten, or spent on another worksite — or no reading
 * comes before: a day missing would pass for a gap. Something to show, never a refusal.
 *
 * `previous`: the last reading before the first log (`IEquipmentPeriodMachine.previousMeter`).
 */
export function meterGaps(
  logs: readonly Pick<IEquipmentLog, 'date' | 'meterReading' | 'runningHours'>[],
  previous: IMeterReading | null,
): Map<string, number | null> {
  const gaps = new Map<string, number | null>();
  let last = previous;
  let days = 0;
  let quarters = 0;
  for (const log of [...logs].sort((a, b) => dayNumber(a.date) - dayNumber(b.date))) {
    days += 1;
    quarters += Math.round(log.runningHours * hoursPerUnit);
    if (log.meterReading === null) {
      continue;
    }
    // Hundredths: the meter's tenths and the hours' quarters both whole.
    const everyDay = last !== null && daysFromTo(last.on, log.date) === days;
    gaps.set(log.date, everyDay ? ((tenths(log.meterReading) - tenths(last!.reading)) * 10 - quarters * (100 / hoursPerUnit)) / 100 : null);
    last = { reading: log.meterReading, on: log.date };
    days = 0;
    quarters = 0;
  }
  return gaps;
}
