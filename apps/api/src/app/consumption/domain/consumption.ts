import { CONSUMPTION_DAYS_BACK, CONSUMPTION_ERRORS, IMaterialConsumption } from '@chantia/shared';
import { DomainErrorKind, DomainException } from '@shared/domain/domain.exception';
import { digestOf } from '@shared/digest/request-digest';
import { addDays, isCalendarDay } from '../../journal/domain/journal-rules';

/**
 * A line of consumption as the phone sends it (docs/25), its worksite in the
 * address. The digest is taken of this: the same line sent again after a cut
 * gives the same digest, whatever the order of its keys.
 */
export interface AskedConsumption {
  worksiteId: string;
  taskId: string;
  materialId: string;
  quantity: number;
  usedOn: string;
}

export const consumptionDigest = (asked: AskedConsumption): string => digestOf(asked);

/** `usedOn` within the period: today in Tunis, or one of the `CONSUMPTION_DAYS_BACK` days before. */
export function usedOnInRange(usedOn: string, today: string): boolean {
  return isCalendarDay(usedOn) && usedOn <= today && usedOn >= addDays(today, -CONSUMPTION_DAYS_BACK);
}

class ConsumptionException extends DomainException {
  constructor(
    readonly kind: DomainErrorKind,
    field: string,
    code: string,
    message: string,
  ) {
    super(message, [{ field, code, message }]);
  }
}

/** 404 — the task is not one of this worksite's, or the line not one of the caller's company: its existence unsaid. */
export const notYours = (field: string) => new ConsumptionException('not-found', field, CONSUMPTION_ERRORS.notYours, 'Not found');
export const taskHasChildren = () => new ConsumptionException('conflict', 'taskId', CONSUMPTION_ERRORS.taskHasChildren, 'The line has lines under it now');
export const worksiteCompleted = () => new ConsumptionException('conflict', 'taskId', CONSUMPTION_ERRORS.worksiteCompleted, 'The worksite is completed');
export const materialUnknown = () =>
  new ConsumptionException('invalid-input', 'materialId', CONSUMPTION_ERRORS.materialUnknown, 'Unknown material, or one of the company’s own that is archived');
export const usedOnOutOfRange = () =>
  new ConsumptionException('invalid-input', 'usedOn', CONSUMPTION_ERRORS.usedOnOutOfRange, `A day from ${CONSUMPTION_DAYS_BACK} days back to today, on the site’s clock`);
export const alreadyCancelled = () => new ConsumptionException('conflict', 'id', CONSUMPTION_ERRORS.alreadyCancelled, 'Cancelled or replaced already');
export const clientIdTaken = () => new ConsumptionException('conflict', 'clientId', CONSUMPTION_ERRORS.clientIdTaken, 'This key already names another line');
export const invalidPeriod = () => new ConsumptionException('invalid-input', 'from', 'form.errors.invalid', 'A period of real days, from before to, of 31 days at most');

/** A line found under a key: the line, who sent it and what was sent. */
export interface KeyedConsumption {
  line: IMaterialConsumption;
  worksiteId: string;
  authorId: string;
  requestDigest: string;
  /** The line it replaced, if it was written by `/replace`. */
  replacesId: string | null;
}
