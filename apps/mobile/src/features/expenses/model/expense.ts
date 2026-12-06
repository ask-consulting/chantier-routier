import { ApiError, EXPENSE_ERRORS, isExpenseAmount } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/**
 * The amount typed, in whole millimes — or null. As written in Tunisia: a comma
 * or a point before at most three decimals (« 12,500 » is 12.5 TND), nothing
 * else: no thousands separator, no sign. Counted on the digits, never through a
 * float, then held to what the API takes.
 */
export function expenseAmountOf(input: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,3}))?$/.exec(input.trim());
  if (!match) {
    return null;
  }
  const [, whole = '', decimals = ''] = match;
  if (whole.length > 10) {
    return null;
  }
  const millimes = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
  return isExpenseAmount(millimes) ? millimes : null;
}

/** `YYYY-MM-DD` on the site's clock, `daysBack` days ago: the expense is paid there, not where the phone thinks it is. */
export function dayOf(now: Date, daysBack: number, timeZone = 'Africa/Tunis'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now.getTime() - daysBack * 24 * 3600 * 1000));
}

/** Every refusal a row may carry: a value read from the phone is checked against it. */
export const EXPENSE_REFUSALS: ReadonlySet<string> = new Set(
  ['network', 'failed', 'app', 'clientIdTaken', 'maybeRecorded', 'notYours', 'tooMany', 'amount', 'spentOn', 'receiptFileId', 'invalid'].map((key) => `expense.errors.${key}`),
);

/** What went wrong, as a message key — never the API's own words. */
export function expenseError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'expense.errors.network';
  }
  if (!(error instanceof ApiError)) {
    return 'expense.errors.failed';
  }
  const fields = error.fields ?? [];
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.clientIdTaken)) {
    return 'expense.errors.clientIdTaken';
  }
  // Its receipt is already an expense's: that expense looks recorded already.
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.receiptTaken)) {
    return 'expense.errors.maybeRecorded';
  }
  if (error.status === 403 || error.status === 404) {
    return 'expense.errors.notYours';
  }
  if (error.status === 429) {
    return 'expense.errors.tooMany';
  }
  if (error.status === 400) {
    const field = fields[0]?.field;
    return field === 'amount' || field === 'spentOn' || field === 'receiptFileId' ? `expense.errors.${field}` : 'expense.errors.invalid';
  }
  return 'expense.errors.failed';
}
