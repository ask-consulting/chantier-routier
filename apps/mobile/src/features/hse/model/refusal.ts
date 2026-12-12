import { ApiError, HSE_ERRORS } from '@chantia/shared';

/**
 * The API's codes said by their own words, as the web says them (#717). A
 * correction is checked again against the report's own clock: a victim gone
 * from the team since, or a rule the API holds, is said as such.
 */
export const BY_CODE: Record<string, string> = {
  [HSE_ERRORS.cancelNeedsReason]: 'hse.reasonRequired',
  [HSE_ERRORS.reasonRequired]: 'hse.reasonRequired',
  [HSE_ERRORS.reasonTooLong]: 'hse.reasonTooLong',
  [HSE_ERRORS.photoRemoved]: 'hse.photoRemoved',
  [HSE_ERRORS.victimNotOnWorksite]: 'hse.victimNotOnWorksite',
  [HSE_ERRORS.victimsRequired]: 'hse.form.problem.victimsRequired',
  [HSE_ERRORS.severityRequired]: 'hse.form.problem.severityRequired',
  [HSE_ERRORS.occurredInFuture]: 'hse.form.problem.occurredInFuture',
  [HSE_ERRORS.occurredTooLongAgo]: 'hse.tooOld',
  [HSE_ERRORS.tooManyPhotos]: 'hse.form.problem.tooManyPhotos',
  [HSE_ERRORS.actionTextRequired]: 'hse.actionRefused.textRequired',
  [HSE_ERRORS.dueInPast]: 'hse.actionRefused.dueInPast',
  [HSE_ERRORS.ownerNotOnWorksite]: 'hse.actionRefused.ownerNotOnWorksite',
  [HSE_ERRORS.tooManyActions]: 'hse.actionRefused.tooMany',
  [HSE_ERRORS.actionAlreadyDone]: 'hse.actionRefused.alreadyDone',
  [HSE_ERRORS.actionWithdrawn]: 'hse.actionRefused.withdrawn',
  [HSE_ERRORS.notClosable]: 'hse.actionRefused.notClosable',
};

/** The forms that change a report: each its own words (`hse.<form>.*`). */
export type HseForm = 'cancelForm' | 'correctForm' | 'actionForm' | 'doneForm' | 'withdrawForm' | 'closeForm';

/** Refused: not recorded. No answer, or a server that failed, says nothing of it — it may be. */
export const refused = (error: unknown): error is ApiError => error instanceof ApiError && error.status < 500 && error.status !== 408;

/** The field a refusal names first, if any. */
export const refusedField = (error: unknown): string | null => (error instanceof ApiError ? (error.fields?.[0]?.field ?? null) : null);

/**
 * A cancel's or a correction's refusal as a message key. No answer, or a
 * server error: it may have been done, and the list is read again. A refusal
 * this screen does not know has the form's own words, never a raw code.
 */
export function refusalKey(error: unknown, form: HseForm): string {
  if (!refused(error)) return 'hse.noAnswer';
  const known = (error.fields ?? []).map((one) => BY_CODE[one.code]).find((key) => key !== undefined);
  if (known) return known;
  // Every 409 — `form.errors.stale`, none, or a code this phone does not know — is a change in between: read again.
  if (error.status === 409) return 'hse.stale';
  // A refusal of a field this screen has no words for: said as such, as the web — never « n’a pas abouti ».
  if (error.status === 400) return 'hse.invalid';
  // Unknown, of another worksite or company: the API answers alike, and so does the phone — never which.
  return `hse.${form}.failed`;
}
