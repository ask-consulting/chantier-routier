import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AccountChangedError,
  ApiError,
  apiClient,
  apiFetch,
  authClient,
  authFetch,
  SessionUnreachableError,
  setAccessToken,
  setSessionRefresher,
} from './http-client';
import { savedNothing } from '@/shared/lib/request-id';

/**
 * The one file every call goes through, and the one that had almost no tests.
 *
 * That gap has a name now: `Content-Type: application/json` went out on every
 * request, body or no body, and Fastify refuses a request that announces JSON
 * and carries nothing. Both invitation actions answered 400 in production while
 * the list beside them worked — and the suite stayed green, because a mocked
 * `fetch` has no opinion about headers.
 *
 * The rest is the behaviour the session depends on: the token travels, a 401
 * refreshes **once**, and a failed refresh does not loop.
 */

let apiMock: MockAdapter;
let authMock: MockAdapter;

beforeEach(() => {
  apiMock = new MockAdapter(apiClient);
  authMock = new MockAdapter(authClient);
  setAccessToken(null);
  setSessionRefresher(null);
});

afterEach(() => {
  apiMock.restore();
  authMock.restore();
});

describe('apiFetch headers', () => {
  it('announces JSON only when it sends JSON', async () => {
    apiMock.onPost('/worksites').reply((config) => {
      expect(config.headers?.['Content-Type']).toBe('application/json');
      return [200, { ok: true }];
    });

    await apiFetch('/worksites', { method: 'POST', data: { code: 'A7' } });
  });

  it('sends no content type on a request with no body', async () => {
    apiMock.onPost('/invitations/inv-1/resend').reply((config) => {
      expect(config.headers?.['Content-Type']).toBeFalsy();
      return [200, { ok: true }];
    });
    apiMock.onDelete('/invitations/inv-1').reply((config) => {
      expect(config.headers?.['Content-Type']).toBeFalsy();
      return [200, { ok: true }];
    });
    apiMock.onGet('/invitations').reply((config) => {
      // Fastify: `400 Body cannot be empty when content-type is set to
      // 'application/json'`. This is the assertion the production bug was missing.
      expect(config.headers?.['Content-Type']).toBeFalsy();
      return [200, { ok: true }];
    });

    await apiFetch('/invitations/inv-1/resend', { method: 'POST' });
    await apiFetch('/invitations/inv-1', { method: 'DELETE' });
    await apiFetch('/invitations');
  });

  it('carries the access token when there is one, and nothing when there is not', async () => {
    apiMock.onGet('/worksites').reply((config) => {
      expect(config.headers?.Authorization).toBeUndefined();
      return [200, { ok: true }];
    });
    await apiFetch('/worksites');

    setAccessToken('jeton-abc');
    apiMock.onGet('/worksites').reply((config) => {
      expect(config.headers?.Authorization).toBe('Bearer jeton-abc');
      return [200, { ok: true }];
    });
    await apiFetch('/worksites');
  });

  it('lets a caller override a header it set', async () => {
    apiMock.onGet('/worksites').reply((config) => {
      expect(config.headers?.['Content-Type']).toBe('text/plain');
      return [200, { ok: true }];
    });

    await apiFetch('/worksites', { headers: { 'Content-Type': 'text/plain' } });
  });
});

describe('apiFetch failures', () => {
  it('raises an ApiError carrying the status and the API’s message', async () => {
    apiMock.onGet('/worksites/x').reply(404, { message: 'Chantier introuvable' });

    await expect(apiFetch('/worksites/x')).rejects.toMatchObject({
      status: 404,
      message: 'Chantier introuvable',
    });
  });

  it('keeps the per-field errors, so a form can mark every unmet rule at once', async () => {
    apiMock.onPost('/auth/register').reply(400, {
      message: 'Invalide',
      errors: [{ field: 'password', code: 'minLength', message: 'trop court' }],
    });

    const caught = await apiFetch('/auth/register', { method: 'POST', data: {} }).catch(
      (e: unknown) => e,
    );

    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).fields).toHaveLength(1);
  });

  it('survives a body that is not JSON at all', async () => {
    apiMock.onGet('/worksites').reply(502, '<html>502</html>');

    await expect(apiFetch('/worksites')).rejects.toMatchObject({ status: 502 });
  });
});

describe('apiFetch and the expired session', () => {
  it('refreshes once on a 401, then retries', async () => {
    const refresh = vi.fn(async () => 'jeton-neuf');
    setAccessToken('jeton-vieux');
    setSessionRefresher(refresh);
    apiMock
      .onGet('/worksites')
      .replyOnce(401, { message: 'expiré' })
      .onGet('/worksites')
      .replyOnce(200, { ok: true });

    await expect(apiFetch('/worksites')).resolves.toEqual({ ok: true });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(apiMock.history.get).toHaveLength(2);
  });

  it('gives up after the second 401 instead of looping', async () => {
    const refresh = vi.fn(async () => 'jeton-neuf');
    setAccessToken('jeton-vieux');
    setSessionRefresher(refresh);
    apiMock.onGet('/worksites').reply(401, { message: 'expiré' });

    await expect(apiFetch('/worksites')).rejects.toMatchObject({ status: 401 });

    // Twice, never more: an expired session must not become a burst of requests.
    expect(apiMock.history.get).toHaveLength(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('a renewal without an answer is not a 401: the call was refused for its token, and nothing was saved', async () => {
    setAccessToken('jeton-vieux');
    setSessionRefresher(vi.fn(async () => Promise.reject(new SessionUnreachableError())));
    apiMock.onPost('/worksites').reply(401, { message: 'expiré' });

    const refusal = await apiFetch('/worksites', { method: 'POST', data: {} }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(SessionUnreachableError);
    expect(refusal).toMatchObject({ status: 503 });
    expect(savedNothing(refusal)).toBe(true);
    expect(savedNothing(new ApiError(503, 'x'))).toBe(false);
    expect(apiMock.history.post).toHaveLength(1);
  });

  it('does not retry when the refresh itself comes back empty', async () => {
    setAccessToken('jeton-vieux');
    setSessionRefresher(vi.fn(async () => null));
    apiMock.onGet('/worksites').reply(401, { message: 'expiré' });

    await expect(apiFetch('/worksites')).rejects.toMatchObject({ status: 401 });
    expect(apiMock.history.get).toHaveLength(1);
  });

  it('does not refresh a request that carried no bearer (#171)', async () => {
    const refresh = vi.fn(async () => 'jeton-neuf');
    setSessionRefresher(refresh);
    apiMock.onGet('/worksites').reply(401, { message: 'expiré' });

    await expect(apiFetch('/worksites')).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled();
    expect(apiMock.history.get).toHaveLength(1);
  });

  it('does not refresh where the 401 is the answer itself — a dead invitation (#171)', async () => {
    const refresh = vi.fn(async () => 'jeton-neuf');
    setSessionRefresher(refresh);
    setAccessToken('jeton-vieux');
    apiMock.onPost('/auth/invitation/preview').reply(401, { message: 'Invalid invitation' });
    apiMock.onPost('/auth/invitation/code').reply(401, {});

    await expect(apiFetch('/auth/invitation/preview', { method: 'POST', data: { token: 't' } })).rejects.toMatchObject({ status: 401 });
    await expect(apiFetch('/auth/invitation/code', { method: 'POST', data: { token: 't' } })).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled();
    expect(apiMock.history.post).toHaveLength(2);
  });

  it('does not try to refresh when nothing can refresh', async () => {
    apiMock.onGet('/worksites').reply(401, { message: 'expiré' });

    await expect(apiFetch('/worksites')).rejects.toMatchObject({ status: 401 });
    expect(apiMock.history.get).toHaveLength(1);
  });
});

describe('authFetch', () => {
  it('posts to Next’s own handlers and sends the cookie', async () => {
    authMock.onPost('/login').reply((config) => {
      expect(config.withCredentials).toBe(true);
      expect(JSON.parse(config.data as string)).toEqual({ email: 'a@b.fr', password: 'x' });
      return [200, { ok: true }];
    });

    await authFetch('login', { email: 'a@b.fr', password: 'x' });

    expect(authMock.history.post).toHaveLength(1);
  });

  it('sends an empty JSON object when there is nothing to send — a body keeps the Content-Type the session routes ask for', async () => {
    authMock.onPost('/refresh').reply((config) => {
      expect(config.data).toBe('{}');
      return [200, { ok: true }];
    });

    await authFetch('refresh');
  });
});

describe('apiFetch after a sleep', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renews first a token that ran out unseen — the call goes with the new one, never meets the 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const refresh = vi.fn(async () => {
      setAccessToken('jeton-neuf', 300);
      return 'jeton-neuf';
    });
    setAccessToken('jeton-vieux', 300);
    setSessionRefresher(refresh);
    apiMock.onGet('/worksites').reply(200, { ok: true });

    // The laptop slept six minutes: the five-minute token is gone, no timer fired.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await expect(apiFetch('/worksites')).resolves.toEqual({ ok: true });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(apiMock.history.get).toHaveLength(1);
    expect(apiMock.history.get[0]!.headers?.Authorization).toBe('Bearer jeton-neuf');
  });

  it('renews nothing while the token has more than a minute left', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const refresh = vi.fn(async () => 'jeton-neuf');
    setAccessToken('jeton-frais', 300);
    setSessionRefresher(refresh);
    apiMock.onGet('/worksites').reply(200, { ok: true });

    vi.setSystemTime(Date.now() + 3 * 60_000);
    await apiFetch('/worksites');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('sends nothing when the session could not be renewed — answered as the API would, a 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    setAccessToken('jeton-vieux', 300);
    setSessionRefresher(vi.fn(async () => null));
    apiMock.onPost('/auth/change-password').reply(204);

    vi.setSystemTime(Date.now() + 6 * 60_000);
    await expect(apiFetch('/auth/change-password', { method: 'POST', data: {} })).rejects.toMatchObject({ status: 401 });
    expect(apiMock.history.post).toHaveLength(0);
  });

  it('asks no renewal before a public route, nor sends a token: a dead session never stands before an invitation', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const refresh = vi.fn(async () => null);
    setAccessToken('jeton-vieux', 300);
    setSessionRefresher(refresh);
    apiMock.onPost('/auth/invitation/preview').reply(200, { organizationName: 'Sotrapi' });
    apiMock.onPost('/auth/invitation/code').reply(204);

    vi.setSystemTime(Date.now() + 6 * 60_000);
    await expect(apiFetch('/auth/invitation/preview', { method: 'POST', data: { token: 't' } })).resolves.toEqual({ organizationName: 'Sotrapi' });
    await apiFetch('/auth/invitation/code', { method: 'POST', data: { token: 't' } });

    expect(refresh).not.toHaveBeenCalled();
    for (const request of apiMock.history.post) {
      expect(request.headers?.Authorization).toBeUndefined();
    }
  });

  it('names its public routes whole: a route that merely starts like one carries the token', async () => {
    setAccessToken('jeton', 300);
    for (const path of ['/auth/login-history', '/auth/demonstration', '/auth/accept-invitation-log', '/auth/invitations']) {
      apiMock.onGet(path).reply(200, {});
      await apiFetch(path);
    }
    for (const path of ['/auth/login', '/auth/accept-invitation/existing-account', '/auth/invitation/preview']) {
      apiMock.onPost(path).reply(200, {});
      await apiFetch(path, { method: 'POST', data: {} });
    }
    expect(apiMock.history.get.map((request) => request.headers?.Authorization)).toEqual(Array(4).fill('Bearer jeton'));
    expect(apiMock.history.post.map((request) => request.headers?.Authorization)).toEqual([undefined, undefined, undefined]);
  });
});

describe('a call keeps to the account it was made under', () => {
  /** A renewal that puts another account in place and gives its token, whatever the provider does about it. */
  const renewsAs = (account: string) =>
    setSessionRefresher(async () => {
      setAccessToken(`token-${account}`, 300, account);
      return `token-${account}`;
    });
  const post = () => apiFetch('/suppliers', { method: 'POST', data: { name: 'x' } });
  const sent = () => apiMock.history.post.map((call) => call.headers?.Authorization as string);

  it('not sent again under another one after a 401, and nothing counts as saved', async () => {
    setAccessToken('token-a', 300, 'a');
    renewsAs('b');
    apiMock.onPost('/suppliers').replyOnce(401).onPost('/suppliers').reply(201, {});
    const error = await post().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AccountChangedError);
    expect(error).toMatchObject({ status: 401 });
    expect(sent()).toEqual(['Bearer token-a']);
  });

  it('not sent at all when the renewal before it brings another one', async () => {
    setAccessToken('token-a', 30, 'a');
    renewsAs('b');
    apiMock.onPost('/suppliers').reply(201, {});
    await expect(post()).rejects.toBeInstanceOf(AccountChangedError);
    expect(sent()).toEqual([]);
  });

  it('goes on under its own, before a call and after a 401', async () => {
    setAccessToken('old', 30, 'a');
    renewsAs('a');
    apiMock.onPost('/suppliers').replyOnce(201, {}).onPost('/suppliers').replyOnce(401).onPost('/suppliers').reply(201, {});
    await post();
    await post();
    expect(sent()).toEqual(Array(3).fill('Bearer token-a'));
  });
});
