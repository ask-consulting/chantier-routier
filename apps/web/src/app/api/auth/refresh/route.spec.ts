import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => {
  class ApiCallError extends Error {
    constructor(
      readonly status: number,
      readonly body: { message: string; statusCode: number } = { message: 'refused', statusCode: status },
    ) {
      super('refused');
    }
  }
  return { callApi: vi.fn(), ApiCallError, REFRESH_MAX_AGE: 60 };
});
vi.mock('@/shared/api/api-server', () => server);

const cookie = vi.hoisted(() => ({ value: null as string | null, cleared: 0 }));
vi.mock('@/shared/api/session-cookie', () => ({
  readRefreshToken: async () => cookie.value,
  setRefreshToken: async (token: string) => {
    cookie.value = token;
  },
  clearRefreshToken: async () => {
    cookie.cleared += 1;
    cookie.value = null;
  },
}));

import { POST as refresh } from './route';

/** As the app calls it: from this origin. `signal` stands for the browser giving up on the call. */
const POST = (signal?: AbortSignal) =>
  refresh(new Request('http://web.test/api/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, signal }));

beforeEach(() => {
  server.callApi.mockReset();
  cookie.value = 'refresh-1';
  cookie.cleared = 0;
});

describe('POST /api/auth/refresh', () => {
  it('keeps the token the API gives in its place', async () => {
    server.callApi.mockResolvedValue({ accessToken: 'a', expiresIn: 300, user: {}, currency: 'TND', refreshToken: 'refresh-2' });
    const answer = await POST();
    expect(answer.status).toBe(200);
    expect(JSON.parse(server.callApi.mock.calls[0]![1].body)).toEqual({ refreshToken: 'refresh-1' });
    expect(cookie.value).toBe('refresh-2');
  });

  it('clears the cookie when the API refuses the token — 401, and that only', async () => {
    server.callApi.mockRejectedValue(new server.ApiCallError(401));
    const answer = await POST();
    expect(answer.status).toBe(401);
    expect([cookie.cleared, cookie.value]).toEqual([1, null]);
  });

  it('keeps the cookie for anything else the API answers — a limit, a fault: they say nothing of the token', async () => {
    for (const status of [429, 500, 502, 503]) {
      server.callApi.mockRejectedValueOnce(new server.ApiCallError(status));
      const answer = await POST();
      expect(answer.status).toBe(status);
    }
    expect([cookie.cleared, cookie.value]).toEqual([0, 'refresh-1']);
  });

  it('keeps the cookie when the API is out of reach', async () => {
    server.callApi.mockRejectedValue(new TypeError('fetch failed'));
    await expect(POST()).rejects.toThrow('fetch failed');
    expect([cookie.cleared, cookie.value]).toEqual([0, 'refresh-1']);
  });

  it('keeps the cookie when the browser gave up on the call — its timeout, a page closed', async () => {
    const browser = new AbortController();
    browser.abort();
    server.callApi.mockRejectedValue(new DOMException('The operation was aborted.', 'AbortError'));
    await expect(POST(browser.signal)).rejects.toThrow(/aborted/);
    expect([cookie.cleared, cookie.value]).toEqual([0, 'refresh-1']);
  });
});
