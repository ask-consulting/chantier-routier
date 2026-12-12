import { ApiError, EXPENSE_DAYS_AHEAD_MAX, EXPENSE_ERRORS } from '@chantia/shared';
import { isStorageFull } from '@/shared/api/storage-full';

/** `YYYY-MM-DD` on the site's clock, `daysBack` days ago (negative: ahead). */
export function siteDay(now: Date, daysBack = 0, timeZone = 'Africa/Tunis'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now.getTime() - daysBack * 24 * 3600 * 1000));
}

/** The latest day an expense may be paid on: what the API takes, ahead of today on the site. */
export function latestExpenseDay(now: Date): string {
  return siteDay(now, -EXPENSE_DAYS_AHEAD_MAX);
}

/**
 * Refusals that say nothing was recorded, and why: the content must change, so
 * the entry starts again under a new key (« Recommencer »). Never a lost
 * answer — `network`, `failed`, `tooMany` — after which the expense may be
 * there already: only the same content, under the same key, goes again.
 */
export const RESTART_AFTER: ReadonlySet<string> = new Set(['clientIdTaken', 'amount', 'spentOn', 'invalid', 'notYours', 'workerId', 'equipmentId', 'subcontractId']);

/**
 * What went wrong, as a message key under `expenseEntry.errors` — never the API's own words.
 * `onContract`: the payment names a contract — a 404 is then that contract's, or the worksite's.
 */
export function entryError(error: unknown, onContract = false): string {
  if (!(error instanceof ApiError)) {
    return 'network';
  }
  // Refused on a photo, before what cites it is sent: nothing is recorded under this key.
  if (isStorageFull(error)) {
    return 'storageFull';
  }
  const fields = error.fields ?? [];
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.clientIdTaken)) {
    return 'clientIdTaken';
  }
  // A receipt already attached to another expense (#226): the contract's code.
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.receiptTaken)) {
    return 'receiptTaken';
  }
  if (error.status === 404 && onContract) {
    return 'subcontractId';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  if (error.status === 429) {
    return 'tooMany';
  }
  if (error.status === 400) {
    const field = fields[0]?.field;
    // `workerId`: not one of this worksite's — or, later, none named (`workerRequired`): the same advice.
    // `equipmentId`: no longer assigned to this worksite on that day, whatever the reason.
    return field === 'amount' || field === 'spentOn' || field === 'receiptFileId' || field === 'workerId' || field === 'equipmentId' ? field : 'invalid';
  }
  return 'failed';
}

