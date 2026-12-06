import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => {
  class ApiCallError extends Error {
    constructor(readonly status: number) {
      super('refused');
    }
  }
  return { callApi: vi.fn(), ApiCallError };
});
vi.mock('@/shared/api/api-server', () => server);

const cookie = vi.hoisted(() => ({ value: null as string | null, cleared: 0 }));
vi.mock('@/shared/api/session-cookie', () => ({
  readRefreshToken: async () => cookie.value,
  clearRefreshToken: async () => {
    cookie.cleared += 1;
  },
}));

import { POST as logout } from './route';

/** As the app calls it: from this origin, as JSON. */
const POST = () =>
  logout(new Request('http://web.test/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' } }));

let warn: { mock: { calls: unknown[][] }; mockRestore: () => void };
beforeEach(() => {
  server.callApi.mockReset();
  server.callApi.mockResolvedValue(undefined);
  cookie.value = 'refresh-rotated';
  cookie.cleared = 0;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockRestore();
});

describe('POST /api/auth/logout', () => {
  it('asks the API to end the session of the cookie’s refresh token — no access token needed', async () => {
    const answer = await POST();

    expect(answer.status).toBe(204);
    expect(server.callApi).toHaveBeenCalledTimes(1);
    const [path, init] = server.callApi.mock.calls[0]!;
    expect(path).toBe('/auth/logout/session');
    // The token of the cookie as this request has it — after any renewal's rotation.
    expect(JSON.parse(init.body)).toEqual({ refreshToken: 'refresh-rotated' });
    expect(init.headers).toBeUndefined();
    expect(cookie.cleared).toBe(1);
  });

  it('asks nothing of the API without a cookie — never the route that ends every session', async () => {
    cookie.value = null;
    await POST();
    expect(server.callApi).not.toHaveBeenCalled();
    expect(cookie.cleared).toBe(1);
  });

  it('clears the cookie whatever the API says — a refusal, a limit, no answer — and logs the status only', async () => {
    for (const failure of [new server.ApiCallError(401), new server.ApiCallError(429), new Error('network')]) {
      server.callApi.mockRejectedValueOnce(failure);
      expect((await POST()).status).toBe(204);
    }
    expect(cookie.cleared).toBe(3);
    const said = warn.mock.calls.map((call) => String(call[0])).join('\n');
    expect(said).toContain('401');
    expect(said).toContain('429');
    expect(said).toContain('no answer');
    expect(said).not.toContain('refresh-rotated');
  });
});
