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

/**
 * A quantity as recorded: a real day, no later than tomorrow on the site's
 * clock; a stretch with both ends, in order, or none. The amount's own limits
 * (above zero, three decimals) are the request's.
 */
export function quantityEntry(data: IRecordQuantity, now: Date = new Date()): QuantityEntryData {
  if (!DAY.test(data.doneOn) || Number.isNaN(Date.parse(`${data.doneOn}T00:00:00Z`))) {
    throw new InvalidQuantityEntryException('doneOn', 'form.errors.invalid', 'Not a day');
  }
  if (data.doneOn > latestEntryDay(now)) {
    throw new InvalidQuantityEntryException('doneOn', 'form.errors.dayInFuture', 'Not done yet: tomorrow at the latest');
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
