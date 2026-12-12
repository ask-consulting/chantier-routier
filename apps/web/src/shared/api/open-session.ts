import 'server-only';
import { NextResponse } from 'next/server';
import { REFRESH_MAX_AGE, type AuthSession } from './api-server';
import { REPLACED_TIMEOUT_MS, SIGN_OUT_TIMEOUT_MS, endSession } from './end-session';
import { SESSION_CALL_TIMEOUT_MS } from './session-call';
import { readRefreshToken, setRefreshToken } from './session-cookie';

/**
 * Puts a session the API has just opened in place of this browser's: its
 * cookie set, the one before ended — one session per browser.
 *
 * Unless the page stopped waiting meanwhile: nobody is there to use the new
 * one. It is ended, and the browser keeps what it had; the answer to give is
 * returned. Known by the connection closed, or by the time gone — the page's
 * own limit, counted here from later than it did.
 */
export async function putInPlace(request: Request, startedAt: number, session: AuthSession): Promise<NextResponse | null> {
  if (request.signal.aborted || Date.now() - startedAt >= SESSION_CALL_TIMEOUT_MS) {
    await endSession(session.refreshToken, SIGN_OUT_TIMEOUT_MS);
    return NextResponse.json({ message: 'Trop tard', statusCode: 408 }, { status: 408 });
  }
  const replaced = await readRefreshToken();
  await setRefreshToken(session.refreshToken, REFRESH_MAX_AGE);
  await endSession(replaced, REPLACED_TIMEOUT_MS);
  return null;
}
