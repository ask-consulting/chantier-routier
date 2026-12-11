import { ApiError, HSE_ERRORS } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/** The API's codes said by their own words, as the web says them. Every 409 of a cancel or a correction is `stale`: a change in between. */
const BY_CODE: Record<string, string> = {
  [HSE_ERRORS.cancelNeedsReason]: 'hse.reasonRequired',
  [HSE_ERRORS.reasonRequired]: 'hse.reasonRequired',
  [HSE_ERRORS.reasonTooLong]: 'hse.reasonTooLong',
  [HSE_ERRORS.photoRemoved]: 'hse.photoRemoved',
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
    if (error.status === 409) return 'hse.stale';
    // A refusal of a field this screen has no words for: said as such, as the web — never « n’a pas abouti ».
    if (error.status === 400) return 'hse.invalid';
  }
  return `hse.${form}.failed`;
}
