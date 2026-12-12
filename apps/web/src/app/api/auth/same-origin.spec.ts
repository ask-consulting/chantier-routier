import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => {
  class ApiCallError extends Error {
    constructor(readonly status: number, readonly body: unknown = {}) {
      super('refused');
    }
  }
  return {
    callApi: vi.fn(),
    ApiCallError,
    REFRESH_MAX_AGE: 60,
  };
});
vi.mock('@/shared/api/api-server', () => server);

const cookie = vi.hoisted(() => ({ value: 'refresh-1' as string | null, cleared: 0, set: 0 }));
vi.mock('@/shared/api/session-cookie', () => ({
  readRefreshToken: async () => cookie.value,
  clearRefreshToken: async () => {
    cookie.cleared += 1;
  },
  setRefreshToken: async () => {
    cookie.set += 1;
  },
}));

import { refuseCrossSite } from '@/shared/api/same-origin';
import { POST as acceptInvitation } from './accept-invitation/route';
import { POST as acceptWithAccount } from './accept-invitation/existing-account/route';
import { POST as login } from './login/route';
import { POST as logout } from './logout/route';
import { POST as refresh } from './refresh/route';
import { POST as switchAccount } from './switch/route';

const SESSION = { accessToken: 'a', refreshToken: 'refresh-2', expiresIn: 300, user: { id: 'u' }, currency: 'TND' };
const call = (route: (request: Request) => Promise<Response>, headers: Record<string, string>) =>
  route(
    new Request('http://web.test/api/auth/x', {
      method: 'POST',
      headers: { authorization: 'Bearer a.b.c', ...headers },
      body: JSON.stringify({ accountId: 'b', email: 'a@b.tn', password: 'x', token: 't', code: '123456', firstName: 'A', lastName: 'B' }),
    }),
  );
const ROUTES = { logout, refresh, switch: switchAccount, login, 'accept-invitation': acceptInvitation, 'accept-invitation/existing-account': acceptWithAccount };

beforeEach(() => {
  server.callApi.mockReset();
  server.callApi.mockResolvedValue(SESSION);
  cookie.value = 'refresh-1';
  cookie.cleared = 0;
  cookie.set = 0;
});

describe('the session routes answer this app only', () => {
  it.each(Object.entries(ROUTES))('%s: another site’s request is refused with a 403 — the API not asked, the cookie untouched', async (_name, route) => {
    for (const headers of <Record<string, string>[]>[
      // A form or a navigation of another site.
      { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      { 'sec-fetch-site': 'same-site', 'content-type': 'application/json' },
      // Not JSON: what a plain form sends, said by an old browser with no Sec-Fetch-Site.
      { 'content-type': 'application/x-www-form-urlencoded' },
      { 'content-type': 'text/plain' },
      {},
    ]) {
      expect((await call(route, headers)).status).toBe(403);
    }
    expect(server.callApi).not.toHaveBeenCalled();
    expect(cookie.cleared).toBe(0);
    expect(cookie.set).toBe(0);
  });

  it.each(Object.entries(ROUTES))('%s: this app’s own call goes through — same origin, as JSON, or JSON from an old browser', async (_name, route) => {
    const own: Record<string, string>[] = [{ 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, { 'content-type': 'application/json; charset=utf-8' }];
    for (const headers of own) {
      server.callApi.mockClear();
      expect((await call(route, headers)).status).not.toBe(403);
      expect(server.callApi).toHaveBeenCalled();
    }
  });

  it('reads JSON as JSON only — not a type that merely starts the same', () => {
    const ask = (type: string) => refuseCrossSite(new Request('http://web.test/', { method: 'POST', headers: { 'content-type': type } }));
    expect(ask('application/json')).toBeNull();
    expect(ask('APPLICATION/JSON;charset=utf-8')).toBeNull();
    expect(ask('application/jsonp')).not.toBeNull();
    expect(ask('application/json-patch+json')).not.toBeNull();
  });
});

describe('the last worksite, kept in the browser', () => {
  const own = { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
  it.each(['login', 'accept-invitation', 'accept-invitation/existing-account', 'switch'] as const)('%s: forgotten — it may be another company’s', async (name) => {
    expect((await call(ROUTES[name], own)).headers.get('set-cookie')).toMatch(/chantia\.worksite=;/);
  });

  it('a session renewed, or a sign-in refused, keeps it', async () => {
    expect((await call(refresh, own)).headers.get('set-cookie')).toBeNull();
    server.callApi.mockRejectedValue(new server.ApiCallError(401));
    expect((await call(login, own)).headers.get('set-cookie')).toBeNull();
  });
});
