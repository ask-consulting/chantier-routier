import { ApiError, EXPENSE_ERRORS } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { isStorageFull, STORAGE_FULL_NOTE } from '@/shared/api/storage-full';

/** Every refusal a row may carry: a value read from the phone is checked against it. */
export const EXPENSE_REFUSALS: ReadonlySet<string> = new Set([
  STORAGE_FULL_NOTE,
  ...['network', 'failed', 'app', 'clientIdTaken', 'notYours', 'tooMany', 'amount', 'spentOn', 'receiptFileId', 'workerId', 'workerRequired', 'equipmentId', 'subcontractId', 'invalid'].map((key) => `expense.errors.${key}`),
]);

/** What went wrong, as a message key — never the API's own words. `onContract`: the expense named the contract it pays. */
export function expenseError(error: unknown, onContract = false): string {
  if (error instanceof NetworkError) {
    return 'expense.errors.network';
  }
  if (!(error instanceof ApiError)) {
    return 'expense.errors.failed';
  }
  if (isStorageFull(error)) {
    return STORAGE_FULL_NOTE;
  }
  const fields = error.fields ?? [];
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.clientIdTaken)) {
    return 'expense.errors.clientIdTaken';
  }
  // The contract or the worksite, the API does not say which. Never said as « nothing recorded »: the worksite is checked before the key, so an earlier send whose answer was lost may be there.
  if (error.status === 404 && onContract) {
    return 'expense.errors.subcontractId';
  }
  if (error.status === 403 || error.status === 404) {
    return 'expense.errors.notYours';
  }
  if (error.status === 429) {
    return 'expense.errors.tooMany';
  }
  if (error.status === 400) {
    // None named, once the API asks one: not « this worker », there is none.
    if (fields.some((field) => field.code === EXPENSE_ERRORS.workerRequired)) {
      return 'expense.errors.workerRequired';
    }
    const field = fields[0]?.field;
    // `workerId`: not one of this worksite's — or, once asked, none named (`workerRequired`).
    // `equipmentId`: not assigned to this worksite on that day, whatever the reason.
    return field === 'amount' || field === 'spentOn' || field === 'receiptFileId' || field === 'workerId' || field === 'equipmentId' ? `expense.errors.${field}` : 'expense.errors.invalid';
  }
  return 'expense.errors.failed';
}
