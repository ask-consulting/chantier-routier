import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, isLocale } from '@/shared/i18n/config';
import { ApiCallError, callApi, type AuthSession } from '@/shared/api/api-server';
import { putInPlace } from '@/shared/api/open-session';
import { readRefreshToken } from '@/shared/api/session-cookie';
import { WORKSITE_COOKIE } from '@/features/my-worksites';

/**
 * « Essayer la démo »: opens a session on the public demonstration's account,
 * as a sign-in does — the refresh token to the httpOnly cookie, the access
 * token and the profile to the page, which goes on without a reload.
 *
 * No password travels: the API opens the session itself, and only for that
 * account. A browser with a session already keeps it: 409, the API not asked,
 * the cookie not replaced — a link, from any site, never swaps someone's
 * session for the demonstration's.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const startedAt = Date.now();
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  if (await readRefreshToken()) {
    return NextResponse.json({ message: 'Une session est déjà ouverte', statusCode: 409 }, { status: 409 });
  }
  try {
    // An empty JSON body, not none: `callApi` sends a JSON content type, and the
    // API refuses that header on an empty request.
    const session = await callApi<AuthSession>('/auth/demo', { method: 'POST', body: '{}' });
    const tooLate = await putInPlace(request, startedAt, session);
    if (tooLate) {
      return tooLate;
    }
    const response = NextResponse.json({
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
      currency: session.currency,
    });
    // The last worksite may be another company's: the new session starts without one.
    response.cookies.delete(WORKSITE_COOKIE);
    // The visitor's own language stays; the account's is only for one who never chose.
    const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
    if (!isLocale(chosen) && isLocale(session.user.locale)) {
      response.cookies.set(LOCALE_COOKIE, session.user.locale, { maxAge: LOCALE_COOKIE_MAX_AGE, path: '/', sameSite: 'lax' });
    }
    return response;
  } catch (error) {
    if (error instanceof ApiCallError) {
      return NextResponse.json(error.body, { status: error.status });
    }
    throw error;
  }
}
