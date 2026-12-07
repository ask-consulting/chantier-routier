import { ApiError, JOURNAL_ERRORS } from '@chantia/shared';

const codesOf = (error: ApiError) => (error.fields ?? []).map((field) => field.code);

/** Why the weather was refused, as a key under `journal.dayErrors` — never the API's own words. */
export function weatherError(error: unknown): 'weatherChanged' | 'dayClosed' | 'notYours' | 'invalid' | 'failed' {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = codesOf(error);
  if (codes.includes(JOURNAL_ERRORS.weatherChanged)) {
    return 'weatherChanged';
  }
  if (codes.includes(JOURNAL_ERRORS.dayClosed)) {
    return 'dayClosed';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  return error.status === 400 ? 'invalid' : 'failed';
}

/**
 * Why a withdrawal was refused, as a key under `journal.dayErrors`; null when
 * it was not: a withdrawal has no key, and sent again after a lost answer it
 * meets `alreadyWithdrawn` — what was asked is done.
 */
export function withdrawError(error: unknown): 'dayClosed' | 'notYours' | 'invalid' | 'failed' | null {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = codesOf(error);
  if (codes.includes(JOURNAL_ERRORS.alreadyWithdrawn)) {
    return null;
  }
  if (codes.includes(JOURNAL_ERRORS.dayClosed)) {
    return 'dayClosed';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  return error.status === 400 ? 'invalid' : 'failed';
}
