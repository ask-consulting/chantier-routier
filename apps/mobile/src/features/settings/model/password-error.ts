import { ApiError } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/** What went wrong, as a message key — never the API's own words, never what was typed. */
export function passwordError(error: unknown): string {
  if (error instanceof NetworkError) {
    return 'settings.password.errors.network';
  }
  if (!(error instanceof ApiError)) {
    return 'settings.password.errors.failed';
  }
  if (error.status === 429) {
    return 'settings.password.errors.tooMany';
  }
  // The route never renews on a 401: here it is the answer, « not your password ».
  if (error.status === 401) {
    return 'settings.password.errors.current';
  }
  if (error.status === 400 && (error.fields ?? []).length > 0) {
    return 'settings.password.errors.weak';
  }
  return 'settings.password.errors.failed';
}
