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

import { POST } from './route';

const ACCESS = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhIn0.c2lnbmF0dXJl';
const signOut = (authorization?: string) =>
  POST(new Request('http://web.test/api/auth/logout', { method: 'POST', headers: authorization ? { authorization } : {} }));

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
  it('asks the API to end this session: the bearer passed on, the refresh token the request carries', async () => {
    const answer = await signOut(`Bearer ${ACCESS}`);

    expect(answer.status).toBe(204);
    expect(server.callApi).toHaveBeenCalledTimes(1);
    const [path, init] = server.callApi.mock.calls[0]!;
    expect(path).toBe('/auth/logout');
    expect(init.headers).toEqual({ Authorization: `Bearer ${ACCESS}` });
    // The token of the cookie as this request has it — after any renewal's rotation.
    expect(JSON.parse(init.body)).toEqual({ refreshToken: 'refresh-rotated' });
    expect(cookie.cleared).toBe(1);
  });

  it('asks nothing of the API without an access token, nor without a cookie — and still signs the browser out', async () => {
    await signOut();
    await signOut('Basic dXNlcjpwYXNz');
    await signOut('Bearer bad token');
    cookie.value = null;
    await signOut(`Bearer ${ACCESS}`);

    expect(server.callApi).not.toHaveBeenCalled();
    expect(cookie.cleared).toBe(4);
  });

  it('says a refusal of the API by its status, never a token — and clears the cookie all the same', async () => {
    server.callApi.mockRejectedValue(new server.ApiCallError(401));
    const answer = await signOut(`Bearer ${ACCESS}`);

    expect(answer.status).toBe(204);
    expect(cookie.cleared).toBe(1);
    const said = warn.mock.calls.map((call: unknown[]) => String(call[0])).join('\n');
    expect(said).toContain('401');
    expect(said).not.toContain(ACCESS);
    expect(said).not.toContain('refresh-rotated');
  });
});
