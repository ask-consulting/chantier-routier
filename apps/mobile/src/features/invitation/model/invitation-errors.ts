import { ApiError } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';

/**
 * What went wrong, as a message key — never the API's own message, never what
 * was typed. The same reading as the web's invitation page.
 */
export function invitationError(error: unknown, way: 'new' | 'existing'): string {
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
    return 'invitation.errors.existing';
  }
  return 'invitation.errors.expired';
}
