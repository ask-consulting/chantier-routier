import { ApiError, EXPENSE_DAYS_AHEAD_MAX, EXPENSE_ERRORS, type IWorksiteTask } from '@chantia/shared';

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
export const RESTART_AFTER: ReadonlySet<string> = new Set(['clientIdTaken', 'amount', 'spentOn', 'invalid', 'notYours']);

/** What went wrong, as a message key under `expenseEntry.errors` — never the API's own words. */
export function entryError(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return 'network';
  }
  const fields = error.fields ?? [];
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.clientIdTaken)) {
    return 'clientIdTaken';
  }
  // A receipt already attached to another expense (#226): the contract's code.
  if (error.status === 409 && fields.some((field) => field.code === EXPENSE_ERRORS.receiptTaken)) {
    return 'receiptTaken';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  if (error.status === 429) {
    return 'tooMany';
  }
  if (error.status === 400) {
    const field = fields[0]?.field;
    return field === 'amount' || field === 'spentOn' || field === 'receiptFileId' ? field : 'invalid';
  }
  return 'failed';
}

/** A task an expense may be booked on: its label with the lines above it, « Terrassement › Déblai ». */
export interface TaskOption {
  id: string;
  label: string;
}

/** Every task of the plan, in its order, each named with its path. */
export function taskOptions(tasks: readonly IWorksiteTask[], above: readonly string[] = []): TaskOption[] {
  return tasks.flatMap((task) => {
    const path = [...above, task.label];
    return [{ id: task.id, label: path.join(' › ') }, ...taskOptions(task.children, path)];
  });
}
