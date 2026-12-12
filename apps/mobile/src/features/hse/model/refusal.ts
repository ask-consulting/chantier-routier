import { ApiError, HSE_ERRORS } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/**
 * The API's codes said by their own words, as the web says them (#717). A
 * correction is checked again against the report's own clock: a victim gone
 * from the team since, or a rule the API holds, is said as such.
 */
const BY_CODE: Record<string, string> = {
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
};

/**
 * A cancel's or a correction's refusal as a message key: offline and any
 * refusal this screen does not know have the form's own words, never a raw code.
 */
export function refusalKey(error: unknown, form: 'cancelForm' | 'correctForm'): string {
  if (error instanceof NetworkError) return `hse.${form}.offline`;
  if (error instanceof ApiError) {
    const known = (error.fields ?? []).map((one) => BY_CODE[one.code]).find((key) => key !== undefined);
    if (known) return known;
    // Every 409 — `form.errors.stale`, none, or a code this phone does not know — is a change in between: read again.
    if (error.status === 409) return 'hse.stale';
    // A refusal of a field this screen has no words for: said as such, as the web — never « n’a pas abouti ».
    if (error.status === 400) return 'hse.invalid';
    // Unknown, of another worksite or company: the API answers alike, and so does the phone — never which.
  }
  return `hse.${form}.failed`;
}
