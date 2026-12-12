import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => {
  class ApiCallError extends Error {
    constructor(
      readonly status: number,
      readonly body: unknown,
    ) {
      super('api');
    }
  }
  return { callApi: vi.fn(), REFRESH_MAX_AGE: 60, ApiCallError };
});
vi.mock('@/shared/api/api-server', () => server);

const visitor = vi.hoisted(() => ({ locale: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'chantia.locale' && visitor.locale ? { name, value: visitor.locale } : undefined) }),
}));

const cookie = vi.hoisted(() => ({ value: null as string | null, set: [] as string[] }));
vi.mock('@/shared/api/session-cookie', () => ({
  readRefreshToken: async () => cookie.value,
  setRefreshToken: async (token: string) => {
    cookie.set.push(token);
  },
}));

import { POST } from './route';

const SESSION = { refreshToken: 'demo-refresh', accessToken: 'demo-access', expiresIn: 300, user: { id: 'demo', locale: 'fr' }, currency: 'TND' };

function ask(headers: Record<string, string> = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }): Request {
  return new Request('http://localhost/api/auth/demo', { method: 'POST', headers, body: '{}' });
}

beforeEach(() => {
  server.callApi.mockReset();
  server.callApi.mockResolvedValue(SESSION);
  visitor.locale = undefined;
  cookie.value = null;
  cookie.set = [];
});

describe('POST /api/auth/demo', () => {
  it('opens the demonstration as a sign-in does: the refresh token to the cookie, the access token to the page', async () => {
    const answer = await POST(ask());
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ accessToken: 'demo-access', expiresIn: 300, user: SESSION.user, currency: 'TND' });
    expect(server.callApi).toHaveBeenCalledWith('/auth/demo', expect.objectContaining({ method: 'POST' }));
    expect(cookie.set).toEqual(['demo-refresh']);
    // The last worksite of whoever was here before is forgotten.
    expect(answer.headers.get('set-cookie')).toMatch(/chantia\.worksite=;/);
  });

  it('keeps the session of someone signed in: 409, the cookie not replaced, the API not asked', async () => {
    cookie.value = 'their-refresh';
    const answer = await POST(ask());
    expect(answer.status).toBe(409);
    expect(server.callApi).not.toHaveBeenCalled();
    expect(cookie.set).toEqual([]);
  });

  it.each([
    ['ar', null],
    [undefined, 'chantia.locale=fr'],
    ['xx', 'chantia.locale=fr'],
  ])('the visitor’s language %s stays; the account’s only for one who chose none', async (locale, set) => {
    visitor.locale = locale;
    const answer = await POST(ask());
    const sent = answer.headers.get('set-cookie') ?? '';
    if (set) {
      expect(sent).toContain(set);
    } else {
      expect(sent).not.toContain('chantia.locale');
    }
  });

  it('answers as the API does when this deployment has no demonstration', async () => {
    server.callApi.mockRejectedValue(new server.ApiCallError(404, { message: 'Not found' }));
    const answer = await POST(ask());
    expect(answer.status).toBe(404);
    expect(cookie.set).toEqual([]);
  });

  it('refuses another site', async () => {
    const answer = await POST(ask({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }));
    expect(answer.status).toBe(403);
    expect(server.callApi).not.toHaveBeenCalled();
  });
});
