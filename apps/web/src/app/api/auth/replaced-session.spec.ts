import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => {
  class ApiCallError extends Error {
    constructor(readonly status: number, readonly body: unknown = {}) {
      super('refused');
    }
  }
  return { callApi: vi.fn(), ApiCallError, REFRESH_MAX_AGE: 60 };
});
vi.mock('@/shared/api/api-server', () => server);

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));

const cookie = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('@/shared/api/session-cookie', () => ({
  readRefreshToken: async () => cookie.value,
  setRefreshToken: async (token: string) => {
    cookie.value = token;
  },
}));

import { SIGN_OUT_TIMEOUT_MS, endSession } from '@/shared/api/end-session';
import { SESSION_CALL_TIMEOUT_MS } from '@/shared/api/session-call';
import { POST as acceptInvitation } from './accept-invitation/route';
import { POST as acceptWithAccount } from './accept-invitation/existing-account/route';
import { POST as demo } from './demo/route';
import { POST as login } from './login/route';

const SESSION = { accessToken: 'a', refreshToken: 'the-new-one', expiresIn: 300, user: { id: 'u' }, currency: 'TND' };
const END = '/auth/logout/session';
const open = (route: (request: Request) => Promise<Response>, signal?: AbortSignal) =>
  route(
    new Request('http://web.test/api/auth/x', {
      method: 'POST',
      signal,
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.tn', password: 'x', token: 't', code: '123456', firstName: 'A', lastName: 'B' }),
    }),
  );
const ended = () => server.callApi.mock.calls.filter(([path]) => path === END).map(([, init]) => JSON.parse(init.body));
let warn: { mock: { calls: unknown[][] }; mockRestore: () => void };

beforeEach(() => {
  server.callApi.mockReset();
  server.callApi.mockImplementation(async (path: string) => (path === END ? undefined : SESSION));
  cookie.value = 'the-old-one';
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  warn.mockRestore();
  vi.useRealTimers();
});

describe.each([
  ['login', login],
  ['accept-invitation', acceptInvitation],
  ['accept-invitation/existing-account', acceptWithAccount],
])('%s over a session still open', (_name, route) => {
  it('ends the one it replaces, once the new one is in place — never the new one', async () => {
    expect((await open(route)).status).toBe(200);
    expect(server.callApi.mock.calls.map(([path]) => path).at(-1)).toBe(END);
    expect(ended()).toEqual([{ refreshToken: 'the-old-one' }]);
    expect(cookie.value).toBe('the-new-one');
  });

  it('opens all the same when that end is refused, or gets no answer — logged without a token', async () => {
    for (const failure of [new server.ApiCallError(429), new Error('the-old-one unreachable')]) {
      cookie.value = 'the-old-one';
      server.callApi.mockImplementation(async (path: string) => (path === END ? Promise.reject(failure) : SESSION));
      const answer = await open(route);
      expect(answer.status).toBe(200);
      expect(await answer.json()).toMatchObject({ accessToken: 'a' });
      expect(cookie.value).toBe('the-new-one');
    }
    expect(warn.mock.calls).toHaveLength(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('the-old-one');
  });

  it('refused: the session already open stays', async () => {
    server.callApi.mockRejectedValue(new server.ApiCallError(401));
    expect((await open(route)).status).toBe(401);
    expect(ended()).toEqual([]);
    expect(cookie.value).toBe('the-old-one');
  });

  it('with no session before: nothing to end', async () => {
    cookie.value = null;
    await open(route);
    expect(ended()).toEqual([]);
  });
});

describe.each([
  ['login', login, 'the-old-one'],
  ['accept-invitation', acceptInvitation, 'the-old-one'],
  ['accept-invitation/existing-account', acceptWithAccount, 'the-old-one'],
  ['demo', demo, null],
])('%s, when the page stopped waiting', (_name, route, before) => {
  it.each(['the connection closed', 'the time of the page gone'])('%s: the new session is ended, the browser keeps what it had', async (how) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    cookie.value = before;
    const page = new AbortController();
    server.callApi.mockImplementation(async (path: string) => {
      if (path === END) {
        return undefined;
      }
      if (how === 'the connection closed') {
        page.abort();
      } else {
        vi.setSystemTime(Date.now() + SESSION_CALL_TIMEOUT_MS);
      }
      return SESSION;
    });
    const answer = await open(route, page.signal);
    expect(answer.status).toBe(408);
    expect(await answer.json()).not.toHaveProperty('accessToken');
    expect(ended()).toEqual([{ refreshToken: 'the-new-one' }]);
    expect(cookie.value).toBe(before);
    expect(answer.headers.get('set-cookie')).toBeNull();
  });

  it('an answer just in time is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    cookie.value = before;
    server.callApi.mockImplementation(async (path: string) => {
      if (path !== END) {
        vi.setSystemTime(Date.now() + SESSION_CALL_TIMEOUT_MS - 1);
      }
      return SESSION;
    });
    expect((await open(route)).status).toBe(200);
    expect(cookie.value).toBe('the-new-one');
  });
});

it('gives a sign-out more time than the end of a session replaced', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  await endSession('x', SIGN_OUT_TIMEOUT_MS);
  await open(login);
  expect(timeout.mock.calls).toEqual([[10_000], [3_000]]);
});
