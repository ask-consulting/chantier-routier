import { IRecordQuantity, latestEntryDay, PK_MAX_METRES } from '@chantia/shared';
import { InvalidQuantityEntryException } from './contract.exceptions';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface QuantityEntryData {
  doneOn: string;
  quantity: number;
  pkStartM: number | null;
  pkEndM: number | null;
  note: string | null;
}

/** No worksite of this application started earlier: year zero is a typing slip, not a day. */
const FIRST_DAY = '2000-01-01';

/** A day of the calendar: « 2026-02-30 » is not one, whatever `Date` makes of it. */
function isRealDay(day: string): boolean {
  if (!DAY.test(day) || day < FIRST_DAY) {
    return false;
  }
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

/**
 * A year back — or further, to the worksite's planned start when that is
 * older: the earlier of the two, so that a worksite begun ahead of its plan
 * records its first quantities. (No actual start is stored yet; it will join
 * this choice when it is.)
 */
function earliestEntryDay(worksiteStartsOn: string | null, now: Date): string {
  const yearAgo = new Date(now);
  yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
  const floor = yearAgo.toISOString().slice(0, 10);
  return worksiteStartsOn && worksiteStartsOn < floor ? worksiteStartsOn : floor;
}

/**
 * A quantity as recorded: a real day, no later than tomorrow on the site's
 * clock and no earlier than a year back, or the worksite's planned start when older;
 * a stretch with both ends, in order, or none. The amount's own limits (above
 * zero, three decimals) are the request's.
 */
export function quantityEntry(
  data: IRecordQuantity,
  worksiteStartsOn: string | null,
  now: Date = new Date(),
): QuantityEntryData {
  if (!isRealDay(data.doneOn)) {
    throw new InvalidQuantityEntryException('doneOn', 'form.errors.invalid', 'Not a day');
  }
  if (data.doneOn > latestEntryDay(now)) {
    throw new InvalidQuantityEntryException('doneOn', 'form.errors.dayInFuture', 'Not done yet: tomorrow at the latest');
  }
  if (data.doneOn < earliestEntryDay(worksiteStartsOn, now)) {
    throw new InvalidQuantityEntryException('doneOn', 'form.errors.dayTooEarly', 'Before the worksite started');
  }
  const start = data.pkStartM ?? null;
  const end = data.pkEndM ?? null;
  if ((start === null) !== (end === null)) {
    throw new InvalidQuantityEntryException(
      start === null ? 'pkStartM' : 'pkEndM',
      'form.errors.pkBothEnds',
      'A stretch has both ends, or none',
    );
  }
  if (start !== null && end !== null && (end < start || end > PK_MAX_METRES)) {
    throw new InvalidQuantityEntryException('pkEndM', 'form.errors.pkOrder', 'The stretch ends after it starts');
  }
  const note = data.note?.trim() || null;
  return { doneOn: data.doneOn, quantity: data.quantity, pkStartM: start, pkEndM: end, note };
}
