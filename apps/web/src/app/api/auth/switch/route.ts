import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { ApiCallError, REFRESH_MAX_AGE, callApi, type AuthSession } from '@/shared/api/api-server';
import { readRefreshToken, setRefreshToken } from '@/shared/api/session-cookie';
import { WORKSITE_COOKIE } from '@/features/my-worksites';

/**
 * Moves this browser's session to another of the person's accounts (PR 2b).
 *
 * The refresh token never left the httpOnly cookie: it is read here and sent
 * with the access token the page holds. The API revokes it as it makes the
 * new one, which replaces it in the cookie. The current worksite belonged to
 * the other company: it is forgotten.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  const refreshToken = await readRefreshToken();
  const authorization = request.headers.get('authorization');
  if (!refreshToken || !authorization) {
    return NextResponse.json({ message: 'Aucune session', statusCode: 401 }, { status: 401 });
  }
  const { accountId } = (await request.json()) as { accountId: string };

  try {
    const session = await callApi<AuthSession>('/auth/switch', {
      method: 'POST',
      headers: { Authorization: authorization },
      body: JSON.stringify({ accountId, refreshToken }),
    });
    await setRefreshToken(session.refreshToken, REFRESH_MAX_AGE);
    const response = NextResponse.json({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
      currency: session.currency,
    });
    response.cookies.delete(WORKSITE_COOKIE);
    return response;
  } catch (error) {
    if (error instanceof ApiCallError) {
      // The session stays as it was: nothing was replaced.
      return NextResponse.json(error.body, { status: error.status });
    }
    throw error;
  }
}
