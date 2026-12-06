import { NextResponse } from 'next/server';
import { ApiCallError, callApi } from '@/shared/api/api-server';
import { clearRefreshToken, readRefreshToken } from '@/shared/api/session-cookie';

/** A bearer as it should come, and nothing else passed on. */
const BEARER = /^Bearer [\w.~+/-]+=*$/;

/**
 * Ends the session on both sides.
 *
 * The API ends exactly this session: the refresh token from the cookie — the
 * one this request carries, so the one any renewal just before has rotated
 * into — and the access token the browser sent, which names who asks. Without
 * both, nothing is asked of the API: a sign-out without a token would end
 * every session of the person, which is another request altogether.
 *
 * The cookie is cleared whatever the API answers: a browser that has decided
 * to sign out ends up signed out, even offline. A refusal is logged here, by
 * its status only — never a token.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const refreshToken = await readRefreshToken();
  const authorization = request.headers.get('authorization');
  const bearer = authorization && BEARER.test(authorization) ? authorization : null;

  if (refreshToken && bearer) {
    try {
      await callApi('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
        headers: { Authorization: bearer },
      });
    } catch (error) {
      console.warn(`Sign-out not confirmed by the API: ${error instanceof ApiCallError ? error.status : 'no answer'}`);
    }
  } else if (refreshToken) {
    console.warn('Sign-out without an access token: the API was not asked');
  }

  await clearRefreshToken();
  return new NextResponse(null, { status: 204 });
}
