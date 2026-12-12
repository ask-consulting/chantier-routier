import { ICorrectQuantity, IRecordQuantity, latestEntryDay, PK_MAX_METRES, siteToday } from '@chantia/shared';
import { digestOf } from '@shared/digest/request-digest';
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
 * A year back from the site's today — or further, to the worksite's planned start when that is
 * older: the earlier of the two, so that a worksite begun ahead of its plan
 * records its first quantities. (No actual start is stored yet; it will join
 * this choice when it is.)
 */
function earliestEntryDay(worksiteStartsOn: string | null, now: Date): string {
  const yearAgo = new Date(`${siteToday(now)}T00:00:00Z`);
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
  const measured = dayAndStretch(data, worksiteStartsOn, now);
  const note = data.note?.trim() || null;
  return { ...measured, quantity: data.quantity, note };
}

export interface QuantityCorrectionData {
  doneOn: string;
  /** 0 cancels the entry. */
  quantity: number;
  pkStartM: number | null;
  pkEndM: number | null;
  reason: string;
}

/**
 * A correction: the entry as it should have been, under the same rules for
 * the day and the stretch — or 0, which cancels it — and the reason, required.
 */
export function quantityCorrection(
  data: ICorrectQuantity,
  worksiteStartsOn: string | null,
  now: Date = new Date(),
): QuantityCorrectionData {
  const reason = data.reason.trim();
  if (!reason) {
    throw new InvalidQuantityEntryException('reason', 'form.errors.required', 'A correction says why');
  }
  return { ...dayAndStretch(data, worksiteStartsOn, now), quantity: data.quantity, reason };
}

function dayAndStretch(
  data: { doneOn: string; pkStartM?: number | null; pkEndM?: number | null },
  worksiteStartsOn: string | null,
  now: Date,
): { doneOn: string; pkStartM: number | null; pkEndM: number | null } {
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
  return { doneOn: data.doneOn, pkStartM: start, pkEndM: end };
}

/**
 * What a queued entry's request said, as sent — the share of the URL with
 * it: the same key sent again on another share, or with another body, is
 * another request (409), never the first entry given back.
 */
export function quantityDigest(shareId: string, data: IRecordQuantity): string {
  return digestOf({ shareId, doneOn: data.doneOn, quantity: data.quantity, pkStartM: data.pkStartM ?? null, pkEndM: data.pkEndM ?? null, note: data.note ?? null });
}
