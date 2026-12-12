import 'server-only';
import type { IEndSessionRequest } from '@chantia/shared';
import { ApiCallError, callApi } from './api-server';

/** The longest one waits for a session to end. Signing out, that end is the whole point; opening another, it must not delay it. */
export const SIGN_OUT_TIMEOUT_MS = 10_000;
export const REPLACED_TIMEOUT_MS = 3_000;

/**
 * Ends a session at the API by its refresh token — the credential: no access
 * token is needed, and the answer is the same whatever the token. Never
 * throws: what it goes with, a sign-out or the opening of another session,
 * goes on whatever the API says. A refusal is logged by its status only,
 * never a token.
 */
export async function endSession(refreshToken: string | null, timeoutMs: number): Promise<void> {
  if (!refreshToken) {
    return;
  }
  const body: IEndSessionRequest = { refreshToken };
  try {
    await callApi('/auth/logout/session', { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    console.warn(`End of a session not confirmed by the API: ${error instanceof ApiCallError ? error.status : 'no answer'}`);
  }
}
