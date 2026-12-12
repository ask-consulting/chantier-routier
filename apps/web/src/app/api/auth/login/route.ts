import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, isLocale } from '@/shared/i18n/config';
import { ApiCallError, REFRESH_MAX_AGE, callApi, type AuthSession } from '@/shared/api/api-server';
import { endSession } from '@/shared/api/end-session';
import { readRefreshToken, setRefreshToken } from '@/shared/api/session-cookie';
import { WORKSITE_COOKIE } from '@/features/my-worksites';

/**
 * Signs in, and keeps the refresh token where the page cannot reach it.
 *
 * The browser gets the access token — five minutes, held in memory — and the
 * profile. The refresh token stays in an httpOnly cookie, so an injected script
 * could steal a session for five minutes rather than thirty days.
 */
export async function POST(request: Request): Promise<NextResponse> {
  // Another site's form must not sign this browser in to an account of its choosing.
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  const credentials = (await request.json()) as { email: string; password: string };

  try {
    const session = await callApi<AuthSession>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });

    // Signed in over a session still open: that one would live on, with no browser to hold it.
    const replaced = await readRefreshToken();
    await setRefreshToken(session.refreshToken, REFRESH_MAX_AGE);
    await endSession(replaced);

    const response = NextResponse.json({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
      currency: session.currency,
    });
    // The last worksite may be another company's: the new session starts without one.
    response.cookies.delete(WORKSITE_COOKIE);

    // The interface follows the account, not the browser: somebody who set their
    // language on a desktop finds it again on a phone. Written here so the very
    // first render after signing in is already in the right language.
    if (isLocale(session.user.locale)) {
      response.cookies.set(LOCALE_COOKIE, session.user.locale, {
        maxAge: LOCALE_COOKIE_MAX_AGE,
        path: '/',
        sameSite: 'lax',
      });
    }

    return response;
  } catch (error) {
    if (error instanceof ApiCallError) {
      return NextResponse.json(error.body, { status: error.status });
    }
    throw error;
  }
}
