import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, isLocale } from '@/shared/i18n/config';
import { ApiCallError, callApi, type AuthSession } from '@/shared/api/api-server';
import { putInPlace } from '@/shared/api/open-session';
import { WORKSITE_COOKIE } from '@/features/my-worksites';

/**
 * Sets a password from an invitation link and opens the session.
 *
 * Same shape as login, because the API answers the same way: somebody who has
 * just chosen a password is signed in rather than sent to a form to type it
 * again.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const startedAt = Date.now();
  // Another site's form must not sign this browser in to an account of its choosing.
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  const payload = (await request.json()) as { token: string; password: string };

  try {
    const session = await callApi<AuthSession>('/auth/accept-invitation', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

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

    // The invitation carried a language chosen by whoever sent it; honour it
    // from the first screen the invitee sees.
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
