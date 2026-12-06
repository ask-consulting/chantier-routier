import { NextResponse } from 'next/server';

/**
 * The session routes (`/api/auth/refresh`, `/switch`, `/logout`) act on the
 * refresh cookie, which the browser sends with any request to this origin —
 * a navigation or a form of another site included. They answer only to this
 * app's own calls, which come from this origin as JSON:
 *
 * - `Sec-Fetch-Site`, when the browser says it, must be `same-origin`;
 * - the body must be announced as `application/json` — what a plain form or
 *   a navigation cannot send without the browser asking this origin first.
 *
 * Anything else gets a 403, and the cookie is left as it is.
 */
export function refuseCrossSite(request: Request): NextResponse | null {
  const site = request.headers.get('sec-fetch-site');
  const type = request.headers.get('content-type') ?? '';
  const json = /^application\/json\s*(;|$)/i.test(type);
  if ((site !== null && site !== 'same-origin') || !json) {
    return NextResponse.json({ message: 'Forbidden', statusCode: 403 }, { status: 403 });
  }
  return null;
}
