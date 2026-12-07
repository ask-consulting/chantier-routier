import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { ApiCallError, REFRESH_MAX_AGE, callApi, type AuthSession } from '@/shared/api/api-server';
import { clearRefreshToken, readRefreshToken, setRefreshToken } from '@/shared/api/session-cookie';

/**
 * Trades the stored refresh token for a new access token.
 *
 * Called on page load — the access token lives in memory and does not survive a
 * reload — and whenever an API call comes back 401.
 *
 * The API rotates on every refresh, so the new token replaces the old in the
 * cookie. The cookie is cleared only when the API refuses the token (401): a
 * token it has rejected is only going to fail again. Anything else — a limit
 * reached, the API out of reach, the browser giving up on the call (its timeout,
 * a page closed) — says nothing of the token: it is kept, and the next try
 * presents it again.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  const refreshToken = await readRefreshToken();
  if (!refreshToken) {
    return NextResponse.json({ message: 'Aucune session', statusCode: 401 }, { status: 401 });
  }

  try {
    const session = await callApi<AuthSession>('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    });

    await setRefreshToken(session.refreshToken, REFRESH_MAX_AGE);

    return NextResponse.json({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
      currency: session.currency,
    });
  } catch (error) {
    if (error instanceof ApiCallError) {
      if (error.status === 401) {
        await clearRefreshToken();
      }
      return NextResponse.json(error.body, { status: error.status });
    }
    throw error;
  }
}
