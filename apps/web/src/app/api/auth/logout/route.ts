import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { SIGN_OUT_TIMEOUT_MS, endSession } from '@/shared/api/end-session';
import { clearRefreshToken, readRefreshToken } from '@/shared/api/session-cookie';

/**
 * Ends the session on both sides.
 *
 * The API ends the session of the refresh token from the cookie — the one this
 * request carries, so the one any renewal just before has rotated into —
 * through `POST /auth/logout/session`: the token is the credential, no access
 * token is needed, and the answer is the same whatever the token. Without a
 * cookie there is nothing to end, and nothing is asked.
 *
 * The cookie is cleared whatever the API answers — a refusal, a limit, no
 * answer: a browser that has decided to sign out ends up signed out.
 */
export async function POST(request: Request): Promise<NextResponse> {
  // Another site's navigation or form does not sign anyone out: the cookie stays.
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  await endSession(await readRefreshToken(), SIGN_OUT_TIMEOUT_MS);
  await clearRefreshToken();
  return new NextResponse(null, { status: 204 });
}
