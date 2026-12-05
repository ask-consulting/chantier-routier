import { create, isAxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { ApiError, type FieldError } from '@chantia/shared';
import { REQUEST_TIMEOUT_MS, resolveApiUrl } from './config';
import { configureSession, freshAccessToken, renewSession, type SessionTokens } from './session';

/**
 * No answer from the API — offline, or past the timeout. Not an `ApiError`:
 * the API said nothing, and the session is not over. Like `ApiError`, it
 * keeps nothing of the request.
 */
export class NetworkError extends Error {
  constructor(readonly timedOut: boolean) {
    super(timedOut ? 'The API did not answer in time' : 'No connection to the API');
    this.name = 'NetworkError';
  }
}

/**
 * The calls that open a session or need none — signing in, the demo, an
 * invitation: no token sent, and a 401 there is the answer (a wrong
 * password, a dead link), never a reason to renew or to end a session.
 */
const PUBLIC_AUTH = /^\/auth\/(login|demo|accept-invitation|invitation\/)/;

/** Marks a request that already went through one renew-and-retry. */
interface RetriableConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

/**
 * An axios failure as the app reads it, and nothing more: the status, the
 * message, the refused fields. The request — its `Authorization` header, its
 * body with a password or a code — is dropped here, so that no error logged
 * or reported carries it.
 */
export function toAppError(error: unknown): ApiError | NetworkError | Error {
  if (isAxiosError(error)) {
    if (error.response) {
      const body = error.response.data as { message?: unknown; errors?: FieldError[] } | undefined;
      const message = typeof body?.message === 'string' ? body.message : 'Erreur inattendue';
      return new ApiError(error.response.status, message, Array.isArray(body?.errors) ? body.errors : undefined);
    }
    return new NetworkError(error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT');
  }
  return error instanceof Error ? new Error(error.message) : new Error('Erreur inattendue');
}

/** The API's session answer, reduced to the tokens. */
function tokensOf(data: unknown): SessionTokens {
  const { accessToken, refreshToken, expiresIn } = data as SessionTokens;
  return { accessToken, refreshToken, expiresIn };
}

/**
 * The client every screen uses, and the bare one the session renews with —
 * returned as `session` so that tests can answer for it too. Built from a
 * base URL so that tests give their own.
 */
export function createApiClients(baseURL: string): { client: AxiosInstance; session: AxiosInstance } {
  // The session's own calls: no token, no retry — they are the retry.
  const bare = create({ baseURL, timeout: REQUEST_TIMEOUT_MS });
  configureSession({
    async refresh(refreshToken) {
      try {
        return tokensOf((await bare.post('/auth/refresh', { refreshToken })).data);
      } catch (error) {
        if (isAxiosError(error) && (error.response?.status === 401 || error.response?.status === 403)) {
          return 'refused';
        }
        throw toAppError(error);
      }
    },
    async logout(refreshToken) {
      await bare.post('/auth/logout', { refreshToken });
    },
  });

  const client = create({ baseURL, timeout: REQUEST_TIMEOUT_MS });

  client.interceptors.request.use(async (config) => {
    // As on the web: Fastify refuses a request that announces JSON and
    // carries nothing.
    if (config.data === undefined && !config.headers.has('Content-Type')) {
      config.headers.setContentType(null);
    }
    const token = PUBLIC_AUTH.test(config.url ?? '') ? null : await freshAccessToken();
    if (token) {
      config.headers.set('Authorization', `Bearer ${token}`);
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
      if (!original || original._retried || PUBLIC_AUTH.test(original.url ?? '')) {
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
