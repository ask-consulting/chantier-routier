import { NextResponse } from 'next/server';
import { refuseCrossSite } from '@/shared/api/same-origin';
import { ApiCallError, callApi, type AuthSession } from '@/shared/api/api-server';
import { putInPlace } from '@/shared/api/open-session';
import { WORKSITE_COOKIE } from '@/features/my-worksites';

/**
 * Joins a company from its invitation with the password the person already
 * has (PR 2b), and opens the session — as accepting with a new one does. The
 * language stays the person's own: their account elsewhere already set it.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const startedAt = Date.now();
  // Another site's form must not sign this browser in to an account of its choosing.
  const refused = refuseCrossSite(request);
  if (refused) {
    return refused;
  }
  const payload = (await request.json()) as { token: string; email: string; password: string };

  try {
    const session = await callApi<AuthSession>('/auth/accept-invitation/existing-account', {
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
    return response;
  } catch (error) {
    if (error instanceof ApiCallError) {
      return NextResponse.json(error.body, { status: error.status });
    }
    throw error;
  }
}
