import { ApiError } from '@/shared/api/http-client';

/** Why a code was not unlocked, as a key of `invitations.unlockRefused`. */
export type UnlockRefusal = 'today' | 'forbidden' | 'notPending' | 'gone' | 'failed';

const BY_STATUS: Record<number, UnlockRefusal> = { 403: 'forbidden', 404: 'gone', 409: 'notPending' };

/** The refusal in our own words, never the server's sentence. A 429 without its code is the general limit on requests: « try again ». */
export function unlockRefusal(error: unknown): UnlockRefusal {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  if (error.fields?.some((field) => field.code === 'invitations.errors.codeTriesResetToday')) {
    return 'today';
  }
  return BY_STATUS[error.status] ?? 'failed';
}
