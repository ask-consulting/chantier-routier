/**
 * The browser's API client.
 *
 * Two destinations, and the split matters:
 *
 *   - `/api/auth/*` — Next's own handlers, which hold the refresh token in an
 *     httpOnly cookie the page cannot read.
 *   - the Nest API — everything else, carrying the short-lived access token.
 *
 * The access token lives in memory only. It dies with the tab, and is rebuilt
 * from the cookie on the next load. Nothing worth stealing survives in
 * `localStorage`.
 */

import axios, { type InternalAxiosRequestConfig } from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

/** Set by the session provider. Module-level so every call sees it without prop drilling. */
let accessToken: string | null = null;
/**
 * Lets the client refresh once and retry, instead of bouncing the user to the login page.
 * `null`: no session; throws `SessionUnreachableError` when nobody could tell.
 */
let refreshSession: (() => Promise<string | null>) | null = null;

/** When the access token runs out; null when unknown or none. */
let accessTokenExpiresAt: number | null = null;

/** Whose token it is; null when unknown or none. */
let accessTokenAccount: string | null = null;

/** Renewed before a call once it has less than this left — back from a laptop's sleep, typically. */
export const RENEW_BEFORE_MS = 60_000;

export function setAccessToken(token: string | null, expiresIn?: number, account?: string): void {
  accessToken = token;
  accessTokenAccount = token === null ? null : (account ?? null);
  accessTokenExpiresAt = token && expiresIn !== undefined ? Date.now() + expiresIn * 1000 : null;
}

/** An access token about to run out, or run out: the provider's timer did not fire (a sleep). */
function accessTokenStale(): boolean {
  return accessToken !== null && accessTokenExpiresAt !== null && accessTokenExpiresAt - Date.now() < RENEW_BEFORE_MS;
}

export function setSessionRefresher(refresher: (() => Promise<string | null>) | null): void {
  refreshSession = refresher;
}

// One definition for the web and the mobile app (packages/shared).
import { ApiError, SEND_ERRORS, SEND_ID_HEADER, type FieldError } from '@chantia/shared';

export { ApiError };
export type { FieldError };

/**
 * The account in place is no longer the one the call was made under: it was
 * not sent. Answered as a 401 — nothing was saved, and the session it belonged
 * to is not here any more.
 */
export class AccountChangedError extends ApiError {
  constructor() {
    super(401, 'The account changed before this call was sent');
    this.name = 'AccountChangedError';
  }
}

/**
 * The access token ran out and could not be renewed: no answer, or one that
 * says nothing of the session. The session is kept and nothing was saved — the
 * call was not sent, or was refused for its token alone. A 503, never a 401,
 * which reads « the session is over ».
 */
export class SessionUnreachableError extends ApiError {
  constructor() {
    super(503, 'The session could not be renewed for now');
    this.name = 'SessionUnreachableError';
  }
}

/**
 * Where a 401 is the answer itself — a dead invitation, a wrong password —
 * never a session to renew (#171). The sign-in and the acceptances go
 * through Next's handlers; these are the ones that reach the API from here.
 */
const NEVER_RENEW = /^\/auth\/(login|demo|change-password|accept-invitation|invitation\/)/;

/**
 * The API's public routes, served without a session: an invitation's preview
 * and its code, a sign-in. They carry no access token, and no renewal is
 * asked before them — a dead session must not stand between a person and the
 * invitation they opened.
 */
// Anchored at both ends where a route is whole: a later `/auth/login-…` is not public by chance.
const NO_BEARER = /^\/auth\/(?:(?:login|demo|register)$|accept-invitation(?:\/existing-account)?$|invitation\/)/;

interface RetriableConfig extends InternalAxiosRequestConfig {
  /** Marks a request that already went through one refresh-and-retry cycle. */
  _retried?: boolean;
  /** The account it was first made under, kept through the retry: it never goes under another one. */
  _account?: string | null;
}

/**
 * The Nest API instance.
 *
 * No default `Content-Type`: axios only sets it when `data` is a plain object,
 * which is exactly the behaviour Fastify needs. It refuses a request that
 * announces JSON and carries nothing — `400 Body cannot be empty when
 * content-type is set to 'application/json'`. Both invitation actions answered
 * 400 in production while the list beside them worked, because a hand-set
 * header went out on every request, body or no body.
 */
export const apiClient = axios.create({ baseURL: API_URL });

apiClient.interceptors.request.use(async (config: RetriableConfig) => {
  // Axios defaults every POST/PUT/PATCH to `application/x-www-form-urlencoded`
  // when nothing else claims the header first — data or not. Fastify rejects
  // exactly that combination when there is no body, so a request with no
  // `data` explicitly claims the header itself, the same way axios' own XHR
  // adapter does in a real browser.
  if (config.data === undefined && !config.headers.has('Content-Type')) {
    config.headers.setContentType(null);
  }
  // Renewed first when it ran out unseen — the page woke from a sleep, the
  // renewal timer never fired: the call goes with a live token rather than
  // meeting a 401 (on a password change, the end of the session). The same
  // single renewal as everywhere, under the session lock.
  if (NO_BEARER.test(config.url ?? '')) {
    return config;
  }
  // Read before any renewal, which may find another account in the browser's cookie.
  if (config._account === undefined) {
    config._account = accessTokenAccount;
  }
  if (accessTokenStale() && refreshSession && !(await refreshSession())) {
    // Not renewed: the session is over. The call does not go with a dead token — it is answered as
    // the API would, a 401. Out of reach for now, the renewal itself throws (SessionUnreachableError).
    throw new ApiError(401, 'Session expired');
  }
  if (config._account !== accessTokenAccount) {
    throw new AccountChangedError();
  }
  if (accessToken) {
    config.headers.set('Authorization', `Bearer ${accessToken}`);
  }
  return config;
});

/**
 * On 401 it refreshes **once** and retries. Once, deliberately: if the second
 * attempt also fails the session is genuinely over, and looping would turn an
 * expired session into a burst of requests.
 */
apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || error.response?.status !== 401) {
      return Promise.reject(toApiError(error));
    }

    const original = error.config as RetriableConfig | undefined;
    // Renewed only for a request that carried a bearer, and never where the
    // 401 is the answer itself (#171).
    const carriedBearer = Boolean(original?.headers?.get?.('Authorization'));
    if (!refreshSession || !original || original._retried || !carriedBearer || NEVER_RENEW.test(original.url ?? '')) {
      return Promise.reject(toApiError(error));
    }

    const renewed = await refreshSession();
    if (!renewed) {
      return Promise.reject(toApiError(error));
    }
    // Sent again, it goes through the request's own check: under the account it was made under, or not at all.

    original._retried = true;
    return apiClient(original);
  },
);

function toApiError(error: unknown): unknown {
  if (axios.isAxiosError(error) && error.response) {
    const body = error.response.data as { message?: string; errors?: FieldError[] } | undefined;
    return new ApiError(error.response.status, body?.message ?? 'Erreur inattendue', body?.errors);
  }
  // No response at all — a network failure, not an API answer. Nothing useful
  // to translate; let the caller see what actually happened.
  return error;
}

export interface ApiRequestConfig {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  data?: unknown;
  headers?: Record<string, string>;
  /** Stops the call — a session ending here, say. */
  signal?: AbortSignal;
}

let writes = 0;
/** Something is being sent: a page that goes now takes the answer with it. */
export const writesUnderWay = (): boolean => writes > 0;

/** A call to the Nest API, carrying the access token. */
export async function apiFetch<T>(path: string, config: ApiRequestConfig = {}): Promise<T> {
  const method = config.method ?? 'GET';
  const write = method === 'GET' ? 0 : 1;
  writes += write;
  try {
    const response = await apiClient.request<T>({
      url: path,
      method,
      data: config.data,
      headers: config.headers,
      signal: config.signal,
    });
    return response.data;
  } finally {
    writes -= write;
  }
}

/**
 * A creation the API keeps no key of, sent so that it runs once: a browser
 * whose connection is cut sends a POST again on its own, under this same id —
 * kept too when the call goes again after a 401. Only on the API's routes
 * marked for it (docs/06 §8 quater).
 *
 * `null`: recorded, but the answer was lost on the way. A success, with
 * nothing to show of it: the caller reads its list again.
 *
 * `sendId`: kept by a form that sends the same content again (`useCreation`).
 */
export async function createOnce<T>(path: string, data: unknown, sendId: string = crypto.randomUUID()): Promise<T | null> {
  try {
    return await apiFetch<T>(path, { method: 'POST', data, headers: { [SEND_ID_HEADER]: sendId } });
  } catch (error) {
    if (error instanceof ApiError && error.fields?.[0]?.code === SEND_ERRORS.alreadyRecorded) {
      return null;
    }
    throw error;
  }
}

/**
 * Next's own auth handlers. The cookie travels on its own — same origin, but
 * `withCredentials` keeps that explicit rather than relying on the default.
 */
export const authClient = axios.create({ baseURL: '/api/auth', withCredentials: true });

authClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => Promise.reject(toApiError(error)),
);

/** A call to one of Next's own auth handlers. */
export async function authFetch<T>(
  path: string,
  body?: unknown,
  options: { withAccess?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await authClient.request<T>({
    url: path,
    method: 'POST',
    // Always a JSON body, if only `{}`: without one the browser's XHR drops
    // the Content-Type, and the session routes answer only JSON calls.
    data: body ?? {},
    signal: options.signal,
    // Always announced, unlike `apiFetch`: these are our own Next route
    // handlers, not Fastify, and they don't reject an empty JSON body.
    headers: {
      'Content-Type': 'application/json',
      // A handler that acts as the signed-in account (a switch) is handed the
      // access token too; the refresh token stays in its cookie.
      ...(options.withAccess && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
  });
  return response.data;
}

/**
 * The envelope every list endpoint answers with.
 *
 * Generic on purpose: this module must not learn the name of a single business
 * resource. `fetchWorksites` used to live here, and that is exactly the drift
 * this layout is meant to stop — transport belongs to `shared`, endpoints belong
 * to the feature that owns them.
 */
export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
