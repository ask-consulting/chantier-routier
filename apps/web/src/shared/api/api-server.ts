import 'server-only';
import { headers } from 'next/headers';
import type { IAuthSession } from '@chantia/shared';

/**
 * Calls to the API made from Next's server, for the `/api/auth` handlers.
 *
 * Separate from the browser client: this one never carries a bearer token, and
 * it is the only place that ever sees a refresh token.
 */

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

/** Thirty days, matching `JWT_REFRESH_TTL`. Kept as the cookie's own lifetime. */
export const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

export interface ApiError {
  message: string;
  /** Field-level failures, e.g. every unmet password rule at once. */
  errors?: { field: string; code: string; message: string }[];
  statusCode: number;
}

export class ApiCallError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError,
  ) {
    super(body.message);
  }
}

/**
 * Sent with every call, for the API's per-address limits: the shared secret
 * that proves the call comes from this server, and the browser's address. Set
 * here, after anything a caller passed, and never taken from a caller: a route
 * cannot change them, nor forward the browser's own `x-chantia-*` headers.
 */
const RELAY_PREFIX = 'x-chantia-';

/**
 * The browser's address, as Vercel's edge wrote it — `x-real-ip`, which Vercel
 * overwrites whatever the browser sent. Only on Vercel: elsewhere nothing
 * vouches for that header, and no address is sent at all.
 */
async function browserAddress(): Promise<string | null> {
  if (process.env.VERCEL !== '1') {
    return null;
  }
  try {
    return (await headers()).get('x-real-ip');
  } catch {
    // Outside a request (a build step): no browser to speak of.
    return null;
  }
}

async function relayHeaders(): Promise<Record<string, string>> {
  const secret = process.env.BFF_SHARED_SECRET;
  const address = secret ? await browserAddress() : null;
  return secret && address ? { 'x-chantia-bff': secret, 'x-chantia-client-ip': address } : {};
}

/** The API's own origin, and a path on it: nothing else is ever called. */
function apiUrl(path: string): URL {
  if (!path.startsWith('/') || path.startsWith('//')) {
    throw new Error('An API path starts with a single /');
  }
  const base = new URL(API_URL);
  const url = new URL(path, base);
  // Not redundant with the test above: the URL parser reads « \ » as « / »
  // and drops tabs and line breaks, so `/\host`, `/\t/host` and `/\n/host`
  // pass it and would leave for another host.
  if (url.origin !== base.origin) {
    throw new Error('Not the API');
  }
  return url;
}

export async function callApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  // One set of headers, names folded: a route's own Content-Type replaces the
  // default instead of being sent beside it.
  const sent = new Headers({ 'Content-Type': 'application/json' });
  new Headers(init.headers).forEach((value, name) => {
    if (!name.startsWith(RELAY_PREFIX)) {
      sent.set(name, value);
    }
  });
  for (const [name, value] of Object.entries(await relayHeaders())) {
    sent.set(name, value);
  }
  const url = apiUrl(path);
  const response = await fetch(url, {
    ...init,
    headers: sent,
    // Auth calls must never be served from a cache.
    cache: 'no-store',
    // A redirect would carry the secret to wherever it points.
    redirect: 'error',
  });

  const body = (await response.json().catch(() => ({}))) as unknown;

  if (!response.ok) {
    const error = body as ApiError;
    throw new ApiCallError(response.status, {
      message: error.message ?? 'Erreur inattendue',
      errors: error.errors,
      statusCode: response.status,
    });
  }

  return body as T;
}

export type AuthSession = IAuthSession;
