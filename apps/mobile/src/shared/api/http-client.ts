import { create, isAxiosError, type AxiosInstance, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { ApiError, SESSION_ATTEMPT_HEADER, type FieldError } from '@chantia/shared';
import { REQUEST_TIMEOUT_MS, resolveApiUrl } from './config';
import { configureSession, freshAccessToken, hasStoredSession, isRefusal, renewSession, sessionHolder, type SessionTokens } from './session';

/**
 * No answer from the API — offline, or past the timeout. Not an `ApiError`:
 * the API said nothing, and the session is not over. Like `ApiError`, it
 * keeps nothing of the request.
 */
export class NetworkError extends Error {
  /** `sent`: false only where the request is known never to have left. */
  constructor(readonly timedOut: boolean, readonly sent = true) {
    super(timedOut ? 'The API did not answer in time' : 'No connection to the API');
    this.name = 'NetworkError';
  }
}

/**
 * Whether a write that failed may have been done all the same: sent, and no
 * answer to it, or a server that broke on the way. « Nothing is recorded » is
 * said of a refusal, or of a request that never left — never of these.
 */
export const perhapsDone = (error: unknown): boolean =>
  error instanceof NetworkError ? error.sent : error instanceof ApiError && (error.status >= 500 || error.status === 408);

/**
 * The request was not sent: the session it was made under gave way to another
 * since, or ended. What one account asked never goes under the next one.
 */
export class SessionChangedError extends Error {
  constructor() {
    super('The session changed before the request was sent');
    this.name = 'SessionChangedError';
  }
}

/**
 * Where a 401 is the answer itself — a wrong password, a dead invitation —
 * never a reason to renew: renewing there would only try the password twice.
 * Not `change-password`: a wrong current password is a 400 there, and a 401
 * the session's, renewed like any other.
 */
const NEVER_RENEW = /^\/auth\/(login|demo|switch|accept-invitation|invitation\/)/;

/**
 * The calls that open a session or need none: no bearer sent. Changing one's
 * password is not one of them — it needs the bearer, it only never renews.
 */
const NO_BEARER = /^\/auth\/(login|demo|accept-invitation|invitation\/)/;

/** Only paths on the API: an absolute address never gets the bearer, nor a renewal. */
function isApiPath(url: string | undefined): boolean {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//');
}

/** What a request carries from its first sending to its retry. */
interface RetriableConfig extends InternalAxiosRequestConfig {
  /** Whose session it was made under (`sessionHolder`). */
  _holder?: number;
  /** It already went through one renew-and-retry. */
  _retried?: boolean;
}

/**
 * For what takes several requests: taken once at the start and given to each,
 * none goes once the session changed (`SessionChangedError`).
 */
export function underThisSession(): AxiosRequestConfig {
  const config: Pick<RetriableConfig, '_holder'> = { _holder: sessionHolder() };
  return config as AxiosRequestConfig;
}

/**
 * An axios failure as the app reads it, and nothing more: the status, the
 * message, the refused fields. The request — its `Authorization` header, its
 * body with a password or a code — is dropped here, so that no error logged
 * or reported carries it.
 */
export function toAppError(error: unknown): ApiError | NetworkError | SessionChangedError | Error {
  if (isAxiosError(error)) {
    if (error.response) {
      const body = error.response.data as { message?: unknown; errors?: FieldError[] } | undefined;
      const message = typeof body?.message === 'string' ? body.message : 'Erreur inattendue';
      return new ApiError(error.response.status, message, Array.isArray(body?.errors) ? body.errors : undefined);
    }
    return new NetworkError(error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
  }
  if (error instanceof SessionChangedError || error instanceof NetworkError) {
    return error;
  }
  return error instanceof Error ? new Error(error.message) : new Error('Erreur inattendue');
}

/** The attempt a renewal or a switch is sent with — on those two requests, nowhere else. */
export const attemptHeader = (attempt: string | null): Record<string, string> => (attempt ? { [SESSION_ATTEMPT_HEADER]: attempt } : {});

/** The API's session answer, reduced to the tokens and whose they are. */
export function tokensOf(data: unknown): SessionTokens {
  const { accessToken, refreshToken, expiresIn, user } = data as SessionTokens & { user?: { id?: string } };
  return { accessToken, refreshToken, expiresIn, accountId: user?.id };
}

/**
 * How the app names itself to the API: « Mes appareils » shows it as
 * « Chantia mobile · Android » — read there through a closed list, so these
 * words are the ones the list knows.
 */
export function appUserAgent(os: string = Platform.OS, version: string | undefined = Constants.expoConfig?.version): string {
  const system = os === 'android' ? 'Android' : os === 'ios' ? 'ios' : 'unknown';
  return `Chantia/${version ?? '0'} (${system})`;
}

/**
 * The client every screen uses, and the bare one the session renews with —
 * returned as `session` so that tests can answer for it too. Built from a
 * base URL so that tests give their own.
 */
export function createApiClients(baseURL: string): { client: AxiosInstance; session: AxiosInstance } {
  const headers = { 'User-Agent': appUserAgent() };
  // The session's own calls: no token, no retry — they are the retry.
  const bare = create({ baseURL, timeout: REQUEST_TIMEOUT_MS, allowAbsoluteUrls: false, headers });
  configureSession({
    async refresh(refreshToken, attempt) {
      try {
        return tokensOf((await bare.post('/auth/refresh', { refreshToken }, { headers: attemptHeader(attempt) })).data);
      } catch (error) {
        // Any refusal of the API is the end of the session; only no answer is
        // not — nor a timeout or a limit: the refresh is limited by address,
        // and a whole site behind one operator's NAT must not be signed out by
        // a busy minute.
        const failure = toAppError(error);
        if (isRefusal(failure)) {
          return 'refused';
        }
        throw failure;
      }
    },
    async logout(refreshToken) {
      await bare.post('/auth/logout/session', { refreshToken });
    },
  });

  const client = create({ baseURL, timeout: REQUEST_TIMEOUT_MS, allowAbsoluteUrls: false, headers });

  client.interceptors.request.use(async (config: RetriableConfig) => {
    // Before any wait for a token — and kept for the retry, which comes back through here.
    const holder = (config._holder ??= sessionHolder());
    // As on the web: Fastify refuses a request that announces JSON and
    // carries nothing.
    if (config.data === undefined && !config.headers.has('Content-Type')) {
      config.headers.setContentType(null);
    }
    if (!isApiPath(config.url) || (config.baseURL !== undefined && config.baseURL !== baseURL)) {
      // A path of the API only: the bearer never leaves for another host.
      throw new Error('Only paths of the API are requested');
    }
    if (NO_BEARER.test(config.url ?? '')) {
      return config;
    }
    const token = await freshAccessToken();
    if (holder !== sessionHolder()) {
      throw new SessionChangedError();
    }
    if (token) {
      config.headers.set('Authorization', `Bearer ${token}`);
    } else if (await hasStoredSession()) {
      // The renewal got no answer: nothing leaves without a bearer, no more than without network.
      throw new NetworkError(false, false);
    }
    return config;
  });

  // On a 401, renewed once and retried once: a second 401 means the session
  // is truly over, and looping would only send a burst of requests.
  client.interceptors.response.use(
    (response) => response,
    async (error: unknown) => {
      if (!isAxiosError(error) || error.response?.status !== 401) {
        return Promise.reject(toAppError(error));
      }
      const original = error.config as RetriableConfig | undefined;
      // Renewed only for a request that carried a bearer, on the API, and
      // where a 401 means « your session », not « your password ».
      const carriedBearer = Boolean(original?.headers?.get?.('Authorization'));
      if (!original || original._retried || !carriedBearer || NEVER_RENEW.test(original.url ?? '')) {
        return Promise.reject(toAppError(error));
      }
      const renewed = await renewSession();
      if (!renewed) {
        return Promise.reject(toAppError(error));
      }
      original._retried = true;
      original.headers.set('Authorization', `Bearer ${renewed}`);
      return client(original);
    },
  );

  return { client, session: bare };
}

/** The screens' client, built alone (tests). */
export function createApiClient(baseURL: string): AxiosInstance {
  return createApiClients(baseURL).client;
}

/** The app's clients, on the API of this build. */
export const { client: apiClient, session: sessionClient } = createApiClients(
  resolveApiUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__),
);
