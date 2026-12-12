import { ApiError } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/** An acceptance that may have been taken: no answer, or a server error. */
export const unanswered = (error: unknown): boolean => !(error instanceof ApiError) || error.status >= 500 || error.status === 408;

/**
 * What went wrong, as a message key — never the API's own message, never what
 * was typed. The same reading as the web's invitation page.
 *
 * The API answers alike for a link unknown, expired or already used, and so
 * does this: `unsure` is only what this phone knows — an acceptance sent from
 * here had no answer.
 */
export function invitationError(error: unknown, way: 'new' | 'existing', unsure = false): string {
  if (error instanceof NetworkError) {
    return 'invitation.errors.network';
  }
  if (!(error instanceof ApiError)) {
    return 'invitation.errors.failed';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (codes.includes('invitation.errors.tooManyCodeTries')) {
    return 'invitation.errors.tooManyCodeTries';
  }
  if (codes.includes('invitation.errors.code')) {
    return 'invitation.errors.code';
  }
  if (error.status === 429) {
    return 'invitation.errors.tooMany';
  }
  if (way === 'new' && error.status === 400 && codes.length > 0) {
    return 'invitation.errors.password';
  }
  if (way === 'existing' && error.status === 403) {
    return 'invitation.errors.disabled';
  }
  if (way === 'existing') {
    return unsure ? 'invitation.errors.existingMaybeReady' : 'invitation.errors.existing';
  }
  return unsure ? 'invitation.errors.maybeReady' : 'invitation.errors.expired';
}
