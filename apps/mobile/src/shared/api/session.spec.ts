import axios from 'axios';
import MockAdapter from 'axios-mock-adapter';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { ApiError } from '@chantia/shared';
import { resolveApiUrl } from './config';
import { createApiClient, NetworkError, SessionChangedError, toAppError } from './http-client';
import { queryClient } from './query-client';
import {
  currentAccessToken,
  freshAccessToken,
  onSessionEnded,
  renewOnForeground,
  renewSession,
  replaceSession,
  restoreSession,
  signOut,
  startSession,
  storedAccount,
  type SessionEnd,
} from './session';

jest.mock('expo-crypto', () => ({ getRandomBytesAsync: async (count: number) => Uint8Array.from({ length: count }, () => Math.floor(Math.random() * 256)) }));

/** The device's secure store, in memory — and every call it got, with its options. */
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
/** The refresh token kept, whatever stands beside it. */
const keptToken = () => (/^\{/.test(mockStore.get('chantia.session.refresh') ?? '') ? (JSON.parse(mockStore.get('chantia.session.refresh')!) as { refreshToken: string }).refreshToken : mockStore.get('chantia.session.refresh'));
const tokens = (n: number, expiresIn = 300) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn });

let api: MockAdapter;
let ended: SessionEnd[];
let stopListening: () => void;

beforeEach(async () => {
  // Every client shares axios' default adapter: one mock covers the bare
  // client the session renews with and the one the screens use.
  api = new MockAdapter(axios);
  ended = [];
  stopListening = onSessionEnded((reason) => ended.push(reason));
  mockStore.clear();
  jest.clearAllMocks();
  jest.useRealTimers();
});

afterEach(async () => {
  api.restore();
  stopListening();
});

async function signedIn(client = createApiClient(BASE), n = 1, expiresIn = 300) {
  await startSession(tokens(n, expiresIn));
  return client;
}

describe('where the API is', () => {
  it('takes https, and http on a developer’s machine only', () => {
    expect(resolveApiUrl('https://chantia-api.onrender.com/', false)).toBe('https://chantia-api.onrender.com');
    expect(resolveApiUrl('http://localhost:8080', true)).toBe('http://localhost:8080');
    expect(() => resolveApiUrl('http://chantia-api.onrender.com', false)).toThrow(/https outside development/);
    expect(() => resolveApiUrl(undefined, true)).toThrow(/not set/);
    expect(() => resolveApiUrl('ftp://x', true)).toThrow(/http\(s\)/);
  });
});

describe('the session’s tokens', () => {
  it('keeps the refresh token in the secure store — this device only, unlocked — and the access token in memory', async () => {
    await signedIn();

    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('chantia.session.refresh', 'refresh-1', {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    expect(currentAccessToken()).toBe('access-1');
    // Nothing else written anywhere: the access token never touches the mockStore.
    expect([...mockStore.values()]).toEqual(['refresh-1']);
  });

  it('keeps nothing when the secure store refuses the refresh token', async () => {
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error('keychain locked'));

    await expect(startSession(tokens(1))).rejects.toThrow('keychain locked');
    expect(currentAccessToken()).toBeNull();
    expect(ended).toEqual(['expired']);
  });

  it('restores a session at start-up from the stored refresh token, rotated', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    createApiClient(BASE);
    api.onPost(`${BASE}/auth/refresh`, { refreshToken: 'refresh-0' }).reply(200, tokens(1));

    await expect(restoreSession()).resolves.toBe(true);
    expect(currentAccessToken()).toBe('access-1');
    expect(mockStore.get('chantia.session.refresh')).toBe('refresh-1');
  });

  it('keeps whose session it is in the same write, and through a renewal that does not say it', async () => {
    createApiClient(BASE);
    await startSession({ ...tokens(1), accountId: 'u1' });
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(await storedAccount()).toBe('u1');
    api.onPost(`${BASE}/auth/refresh`, { refreshToken: 'refresh-1' }).reply(200, tokens(2));
    await expect(renewSession()).resolves.toBe('access-2');
    expect(JSON.parse(mockStore.get('chantia.session.refresh')!)).toEqual({ refreshToken: 'refresh-2', accountId: 'u1' });
  });

  it('a phone that kept the token alone: renewed all the same, and it learns whose it is', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    createApiClient(BASE);
    expect(await storedAccount()).toBeNull();
    api.onPost(`${BASE}/auth/refresh`, { refreshToken: 'refresh-0' }).reply(200, { ...tokens(1), user: { id: 'u1' } });
    await expect(restoreSession()).resolves.toBe(true);
    expect(await storedAccount()).toBe('u1');
  });

  it.each(['12345', '{"refreshToken":7}', '{"accountId":"u1"}', 'null'])('anything else in the store is a token, never a crash: %s', async (raw) => {
    mockStore.set('chantia.session.refresh', raw);
    createApiClient(BASE);
    api.onPost(`${BASE}/auth/refresh`, { refreshToken: raw }).reply(200, tokens(1));
    expect(await storedAccount()).toBeNull();
    await expect(restoreSession()).resolves.toBe(true);
  });

  it('has no session to restore without a stored token, and asks the API nothing', async () => {
    createApiClient(BASE);
    await expect(restoreSession()).resolves.toBe(false);
    expect(api.history.post).toHaveLength(0);
  });
});

describe('renewing', () => {
  it('renews once for ten requests that find the token expired together, then sends them all with the new one', async () => {
    const client = await signedIn(undefined, 1, 0);
    let refreshes = 0;
    api.onPost(`${BASE}/auth/refresh`).reply(() => {
      refreshes += 1;
      return [200, tokens(2)];
    });
    api.onGet(`${BASE}/worksites`).reply((config) => [200, { auth: config.headers?.Authorization }]);

    const answers = await Promise.all(Array.from({ length: 10 }, () => client.get('/worksites')));

    expect(refreshes).toBe(1);
    expect(answers.map((answer) => answer.data.auth)).toEqual(Array(10).fill('Bearer access-2'));
  });

  it('renews once for ten requests refused with a 401 together, and retries each once', async () => {
    const client = await signedIn();
    let refreshes = 0;
    api.onPost(`${BASE}/auth/refresh`).reply(() => {
      refreshes += 1;
      return [200, tokens(2)];
    });
    api.onGet(`${BASE}/worksites`).reply((config) => (config.headers?.Authorization === 'Bearer access-2' ? [200, []] : [401, {}]));

    await Promise.all(Array.from({ length: 10 }, () => client.get('/worksites')));

    expect(refreshes).toBe(1);
  });

  it('writes the rotated refresh token before any request goes out with the new session', async () => {
    const client = await signedIn(undefined, 1, 0);
    const order: string[] = [];
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (key: string, value: string) => {
      order.push(`stored ${value}`);
      mockStore.set(key, value);
    });
    api.onPost(`${BASE}/auth/refresh`).reply(200, tokens(2));
    api.onGet(`${BASE}/worksites`).reply(() => {
      order.push('request');
      return [200, []];
    });

    await client.get('/worksites');

    expect(order.slice(1)).toEqual(['stored refresh-2', 'request']);
  });

  it('renews less than a minute before the token ends — and not before', async () => {
    await signedIn(undefined, 1, 120);
    api.onPost(`${BASE}/auth/refresh`).reply(200, tokens(2));

    await expect(freshAccessToken()).resolves.toBe('access-1');
    jest.useFakeTimers({ now: Date.now() + 61_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout'] });
    await expect(freshAccessToken()).resolves.toBe('access-2');
  });

  it('renews on the way back to the foreground, once, if the token ran out meanwhile', async () => {
    let onChange: ((state: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener as (state: string) => void;
      return { remove: jest.fn() } as never;
    });
    await signedIn(undefined, 1, 0);
    let refreshes = 0;
    api.onPost(`${BASE}/auth/refresh`).reply(() => {
      refreshes += 1;
      return [200, tokens(2)];
    });
    const stop = renewOnForeground();

    onChange?.('background');
    expect(refreshes).toBe(0);
    onChange?.('active');
    await freshAccessToken();

    expect(refreshes).toBe(1);
    expect(currentAccessToken()).toBe('access-2');
    stop();
  });
});

describe('the end of a session', () => {
  it('ends it on the device when the API refuses to renew — expired, revoked, reused, or the account disabled', async () => {
    const client = await signedIn();
    api.onPost(`${BASE}/auth/refresh`).reply(401, { message: 'Invalid refresh token' });
    api.onGet(`${BASE}/worksites`).reply(401, {});

    await expect(client.get('/worksites')).rejects.toBeInstanceOf(ApiError);

    expect(currentAccessToken()).toBeNull();
    expect(mockStore.size).toBe(0);
    expect(ended).toEqual(['expired']);
  });

  it('keeps the session when the API does not answer — a timeout is not a sign-out', async () => {
    const client = await signedIn(undefined, 1, 0);
    api.onPost(`${BASE}/auth/refresh`).timeout();
    api.onGet(`${BASE}/worksites`).timeout();

    // It never left: « nothing is recorded » may be said of it.
    await expect(client.get('/worksites')).rejects.toMatchObject({ name: 'NetworkError', sent: false });

    expect(keptToken()).toBe('refresh-1');
    expect(ended).toEqual([]);
  });

  it('signs out: the API forgets the session, then the device does — and offline, the device still does', async () => {
    await signedIn();
    api.onPost(`${BASE}/auth/logout/session`, { refreshToken: 'refresh-1' }).reply(204);
    await signOut();
    expect(api.history.post.map((call) => [call.url, JSON.parse(call.data as string)])).toEqual([['/auth/logout/session', { refreshToken: 'refresh-1' }]]);
    expect(mockStore.size).toBe(0);
    expect(currentAccessToken()).toBeNull();

    await signedIn(undefined, 2);
    api.onPost(`${BASE}/auth/logout/session`).networkError();
    await signOut();
    expect(mockStore.size).toBe(0);
    expect(ended).toEqual(['signed-out', 'signed-out']);
  });
});

describe('what the expert asked of the session (#170)', () => {
  it('ends the session at the API with the refresh token alone — nothing renewed first when the access token ran out', async () => {
    await signedIn(undefined, 1, 0);
    api.onPost(`${BASE}/auth/logout/session`).reply(204);

    await signOut();

    expect(api.history.post.map((call) => [call.url, call.headers?.Authorization, JSON.parse(call.data as string)])).toEqual([['/auth/logout/session', undefined, { refreshToken: 'refresh-1' }]]);
    expect(mockStore.size).toBe(0);
  });

  it('sends the bearer to the API alone — an absolute address is refused before it leaves', async () => {
    const client = await signedIn();
    api.onGet('https://elsewhere.example/steal').reply(401, {});

    await expect(client.get('https://elsewhere.example/steal')).rejects.toThrow();

    expect(api.history.get).toHaveLength(0);
    expect(api.history.post.filter((call) => call.url === '/auth/refresh')).toHaveLength(0);
  });

  it('never renews on a 401 that is the answer itself — a wrong password, a dead invitation', async () => {
    const client = await signedIn();
    // Not change-password since #223: a wrong current password is a 400 there.
    for (const path of ['/auth/login', '/auth/accept-invitation', '/auth/invitation/code']) {
      api.onPost(`${BASE}${path}`).reply(401, {});
      await expect(client.post(path, { password: 'x' })).rejects.toBeInstanceOf(ApiError);
    }

    expect(api.history.post.filter((call) => call.url === '/auth/refresh')).toHaveLength(0);
    expect(api.history.post.filter((call) => call.url === '/auth/login')).toHaveLength(1);
    expect(currentAccessToken()).toBe('access-1');
  });

  it('sends the bearer to change one’s password — which only never renews', async () => {
    const client = await signedIn();
    api.onPost(`${BASE}/auth/change-password`).reply((config) => (config.headers?.Authorization === 'Bearer access-1' ? [204] : [401, {}]));

    await expect(client.post('/auth/change-password', { currentPassword: 'a', newPassword: 'b' })).resolves.toMatchObject({ status: 204 });
  });

  it('sends no bearer with the calls that open a session or need none', async () => {
    const client = await signedIn();
    for (const path of ['/auth/login', '/auth/demo', '/auth/accept-invitation', '/auth/invitation/preview']) {
      api.onPost(`${BASE}${path}`).reply(200, {});
      await client.post(path, {});
    }
    expect(api.history.post.map((call) => call.headers?.Authorization)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('never renews a request that carried no bearer', async () => {
    const client = createApiClient(BASE);
    api.onGet(`${BASE}/worksites`).reply(401, {});

    await expect(client.get('/worksites')).rejects.toBeInstanceOf(ApiError);

    expect(api.history.post).toHaveLength(0);
  });

  it('ends the session on any refusal of the refresh, not only a 401', async () => {
    await signedIn(undefined, 1, 0);
    api.onPost(`${BASE}/auth/refresh`).reply(400, { message: 'Bad request' });
    await expect(freshAccessToken()).resolves.toBeNull();
    expect(mockStore.size).toBe(0);
    expect(ended).toEqual(['expired']);
  });

  it('starts without a session when the secure store cannot be read — and clears it', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValueOnce(new Error('Keystore invalidated')).mockRejectedValueOnce(new Error('Keystore invalidated'));
    createApiClient(BASE);

    await expect(restoreSession()).resolves.toBe(false);

    expect(mockStore.size).toBe(0);
    expect(api.history.post).toHaveLength(0);
  });
});

describe('the expert’s second pass (#170)', () => {
  it.each([408, 429])('keeps the session when the refresh answers %i — no answer, not a refusal', async (status) => {
    await signedIn(undefined, 1, 0);
    api.onPost(`${BASE}/auth/refresh`).reply(status, {});

    await expect(freshAccessToken()).resolves.toBeNull();

    expect(keptToken()).toBe('refresh-1');
    expect(ended).toEqual([]);
  });

  it('refuses a request that names another base address — the bearer stays on the API', async () => {
    const client = await signedIn();
    api.onGet(/.*/).reply(200, {});

    await expect(client.get('/worksites', { baseURL: 'https://elsewhere.example' })).rejects.toThrow();

    expect(api.history.get).toHaveLength(0);
  });

  it('waits for a renewal in flight before signing out, and revokes the token it brought', async () => {
    // A fresh token, and yet a renewal — set off by a 401 — under way.
    const client = await signedIn();
    let answer: () => void = () => undefined;
    api.onPost(`${BASE}/auth/refresh`).reply(() => new Promise((resolve) => (answer = () => resolve([200, tokens(2)]))));
    api.onGet(`${BASE}/worksites`).replyOnce(401, {}).onGet(`${BASE}/worksites`).reply(200, []);
    api.onPost(`${BASE}/auth/logout/session`).reply(204);

    const request = client.get('/worksites');
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const leaving = signOut();
    answer();
    await Promise.all([request, leaving]);

    const logout = api.history.post.find((call) => call.url === '/auth/logout/session');
    expect(JSON.parse(logout?.data as string)).toEqual({ refreshToken: 'refresh-2' });
    expect(mockStore.size).toBe(0);
  });
});

describe('a renewal still in flight', () => {
  /** A refresh the test answers when it chooses. */
  function heldRefresh() {
    let answer: (tokens: unknown) => void = () => undefined;
    api.onPost(`${BASE}/auth/refresh`).reply(() => new Promise((resolve) => (answer = (body) => resolve([200, body]))));
    return (tokens: unknown) => answer(tokens);
  }

  it('reopens nothing when the person signs out meanwhile — the newest token is the one revoked', async () => {
    await signedIn(undefined, 1, 0);
    const answer = heldRefresh();
    api.onPost(`${BASE}/auth/logout/session`).reply(204);

    const renewing = freshAccessToken();
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    // Signing out waits for the renewal in flight, then revokes what it gave.
    const leaving = signOut();
    answer(tokens(2));
    await Promise.all([renewing, leaving]);

    expect(mockStore.size).toBe(0);
    expect(currentAccessToken()).toBeNull();
    const logout = api.history.post.find((call) => call.url === '/auth/logout/session');
    expect(JSON.parse(logout?.data as string)).toEqual({ refreshToken: 'refresh-2' });
  });

  it('keeps no session whose token was being written when it ended — point 4', async () => {
    let written: () => void = () => undefined;
    (SecureStore.setItemAsync as jest.Mock).mockImplementationOnce(
      (key: string, value: string) =>
        new Promise<void>((resolve) => {
          written = () => {
            mockStore.set(key, value);
            resolve();
          };
        }),
    );
    createApiClient(BASE);

    const starting = startSession(tokens(1));
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    await signOut();
    written();
    await starting;

    expect(mockStore.size).toBe(0);
    expect(currentAccessToken()).toBeNull();
  });

  it('overwrites nothing when another account’s session started meanwhile', async () => {
    await signedIn(undefined, 1, 0);
    const answer = heldRefresh();

    const renewing = freshAccessToken();
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    await startSession(tokens(9));
    answer(tokens(2));
    await renewing;

    expect(mockStore.get('chantia.session.refresh')).toBe('refresh-9');
    expect(currentAccessToken()).toBe('access-9');
  });
});

describe('switching to another account (PR3)', () => {
  it('replaces both tokens — the secure store first — with what the API opened', async () => {
    await signedIn();
    const open = jest.fn(async (refreshToken: string, bearer: string) => {
      expect([refreshToken, bearer]).toEqual(['refresh-1', 'access-1']);
      return tokens(7);
    });

    await replaceSession('acc-b', open);

    expect(mockStore.get('chantia.session.refresh')).toBe('refresh-7');
    expect(currentAccessToken()).toBe('access-7');
  });

  it('waits for a renewal in flight, and switches with the token it brought', async () => {
    await signedIn(undefined, 1, 0);
    let answer: () => void = () => undefined;
    api.onPost(`${BASE}/auth/refresh`).reply(() => new Promise((resolve) => (answer = () => resolve([200, tokens(2)]))));
    const open = jest.fn(async () => tokens(7));

    const renewing = freshAccessToken();
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const switching = replaceSession('acc-b', open);
    answer();
    await Promise.all([renewing, switching]);

    expect(open).toHaveBeenCalledWith('refresh-2', 'access-2', expect.any(String), expect.anything());
    expect(currentAccessToken()).toBe('access-7');
  });

  it('makes a renewal asked during the switch wait for it — never present the revoked token', async () => {
    await signedIn();
    let opened: () => void = () => undefined;
    const open = jest.fn(() => new Promise<ReturnType<typeof tokens>>((resolve) => (opened = () => resolve(tokens(7)))));
    api.onPost(`${BASE}/auth/refresh`).reply(200, tokens(2));

    const switching = replaceSession('acc-b', open);
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const asked = renewSession();
    opened();

    await expect(asked).resolves.toBe('access-7');
    await switching;
    expect(api.history.post.filter((call) => call.url === '/auth/refresh')).toHaveLength(0);
  });
});

describe('the switch’s place among renewals (#180, second pass)', () => {
  it('takes its place at once: a renewal asked while the switch reads the store waits, and never presents the same token', async () => {
    await signedIn();
    let readable: () => void = () => undefined;
    (SecureStore.getItemAsync as jest.Mock).mockImplementationOnce(
      (key: string) => new Promise((resolve) => (readable = () => resolve(mockStore.get(key) ?? null))),
    );
    api.onPost(`${BASE}/auth/refresh`).reply(200, tokens(2));
    const open = jest.fn(async () => tokens(7));

    const switching = replaceSession('acc-b', open);
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const asked = renewSession();
    readable();
    await switching;

    await expect(asked).resolves.toBe('access-7');
    expect(open).toHaveBeenCalledWith('refresh-1', 'access-1', expect.any(String), expect.anything());
    expect(api.history.post.filter((call) => call.url === '/auth/refresh')).toHaveLength(0);
  });

  it('hands back the previous token to what waited when the switch fails — never a request without a bearer', async () => {
    await signedIn();
    let fail: () => void = () => undefined;
    const open = jest.fn(() => new Promise<ReturnType<typeof tokens>>((_resolve, reject) => (fail = () => reject(new ApiError(404, 'refused')))));

    const switching = replaceSession('acc-b', open).catch(() => 'failed');
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const asked = renewSession();
    fail();

    await expect(switching).resolves.toBe('failed');
    await expect(asked).resolves.toBe('access-1');
    expect(currentAccessToken()).toBe('access-1');
  });
});

describe('a request stays with the account that made it', () => {
  const NOTE = `${BASE}/journal-entries/e1/withdraw`;
  /** The bearer of each sending, noted as it leaves: a retry writes over the same headers. */
  const sent: unknown[] = [];
  beforeEach(() => sent.splice(0));
  const answers = (...replies: (() => Promise<[number, unknown]> | [number, unknown])[]) =>
    api.onPost(NOTE).reply((request) => {
      sent.push(request.headers?.Authorization);
      return (replies.shift() ?? (() => [200, {}] as [number, unknown]))();
    });
  /** Answers when the test says. */
  const held = () => {
    let answer: (reply: [number, unknown]) => void = () => undefined;
    const reply = new Promise<[number, unknown]>((resolve) => (answer = resolve));
    return { reply, answer };
  };

  it('refused with a 401 while the company changes: never sent again under the next account', async () => {
    const client = await signedIn();
    const first = held();
    answers(() => first.reply);
    const withdrawn = client.post('/journal-entries/e1/withdraw', { reason: 'x' });
    const refused = expect(withdrawn).rejects.toBeInstanceOf(SessionChangedError);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const opening = held();
    const switched = replaceSession('acc-b', async () => (await opening.reply)[1] as ReturnType<typeof tokens>);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The old token revoked by the switch: the 401 comes before the new one is there.
    first.answer([401, {}]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    opening.answer([200, tokens(2)]);
    await switched;
    await refused;
    expect(sent).toEqual(['Bearer access-1']);
    // What the next account asks goes.
    await client.post('/journal-entries/e1/withdraw', { reason: 'y' });
    expect(sent).toEqual(['Bearer access-1', 'Bearer access-2']);
  });

  it('made during the switch, waiting for a token: not sent at all', async () => {
    // Its token about to run out: the request waits for a renewal, which waits for the switch.
    const client = await signedIn(undefined, 1, 300);
    answers();
    const opening = held();
    const switched = replaceSession('acc-b', async () => (await opening.reply)[1] as ReturnType<typeof tokens>);
    await new Promise((resolve) => setTimeout(resolve, 0));
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'], now: Date.now() + 290_000 });
    const refused = expect(client.post('/journal-entries/e1/withdraw', {})).rejects.toBeInstanceOf(SessionChangedError);
    await new Promise((resolve) => setTimeout(resolve, 0));
    opening.answer([200, tokens(2)]);
    await switched;
    await refused;
    expect(sent).toEqual([]);
  });

  it('the same account, its token renewed: sent again once, with the new one', async () => {
    const client = await signedIn();
    api.onPost(`${BASE}/auth/refresh`).reply(200, tokens(2));
    answers(() => [401, {}]);
    await client.post('/journal-entries/e1/withdraw', {});
    expect(sent).toEqual(['Bearer access-1', 'Bearer access-2']);
  });

  it('a switch that failed: the account is the same, its request goes on', async () => {
    const client = await signedIn();
    answers(() => [401, {}]);
    const opening = held();
    const switched = replaceSession('acc-b', async () => {
      await opening.reply;
      throw new ApiError(404, 'refused');
    });
    const failed = expect(switched).rejects.toBeInstanceOf(ApiError);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const going = client.post('/journal-entries/e1/withdraw', {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    opening.answer([200, null]);
    await failed;
    await going;
    expect(sent).toEqual(['Bearer access-1', 'Bearer access-1']);
  });

  it('signed out, then another person in, before the 401 came: not sent again', async () => {
    const client = await signedIn();
    api.onPost(`${BASE}/auth/logout/session`).reply(204);
    const first = held();
    answers(() => first.reply);
    const refused = expect(client.post('/journal-entries/e1/withdraw', {})).rejects.toBeInstanceOf(SessionChangedError);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await signOut();
    await startSession(tokens(3));
    api.onPost(`${BASE}/auth/refresh`).reply(200, tokens(4));
    first.answer([401, {}]);
    await refused;
    expect(sent).toEqual(['Bearer access-1']);
  });

  it('the session refused while the request waited for a token: not sent, not even without one', async () => {
    const client = await signedIn(undefined, 1, 0);
    api.onPost(`${BASE}/auth/refresh`).reply(401);
    answers();
    await expect(client.post('/journal-entries/e1/withdraw', {})).rejects.toBeInstanceOf(SessionChangedError);
    expect(sent).toEqual([]);
    expect(ended).toEqual(['expired']);
  });

  it('a reading cut so is not asked again by the cache', () => {
    const retry = queryClient.getDefaultOptions().queries!.retry as (failed: number, error: Error) => boolean;
    expect(retry(0, new SessionChangedError())).toBe(false);
    expect([retry(0, new NetworkError(false)), retry(1, new NetworkError(false))]).toEqual([true, false]);
  });
});

describe('a switch whose new token the secure store refuses', () => {
  it('ends the session, and hands nothing of the old one to what waited', async () => {
    await signedIn();
    let fail: () => void = () => undefined;
    // The attempt is written; the next token is refused.
    const open = async () => {
      (SecureStore.setItemAsync as jest.Mock).mockImplementationOnce(
        () => new Promise<void>((_resolve, reject) => (fail = () => reject(new Error('keychain locked')))),
      );
      return tokens(7);
    };

    const switching = replaceSession('acc-b', open).catch(() => 'failed');
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
    const asked = renewSession();
    fail();

    await expect(switching).resolves.toBe('failed');
    await expect(asked).resolves.toBeNull();
    expect(currentAccessToken()).toBeNull();
    expect(ended).toEqual(['expired']);
  });
});

describe('errors', () => {
  it('keep nothing of the request: no token, no password, no code', async () => {
    const client = await signedIn();
    api.onPost(`${BASE}/auth/invitation/code`).reply(400, {
      message: 'Bad request',
      errors: [{ field: 'code', code: 'invitation.errors.code', message: '' }],
    });

    const caught = await client
      .post('/auth/invitation/code', { token: 'secret-link', code: '042517', password: 'Mot-De-Passe-42!' })
      .catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ status: 400, fields: [{ field: 'code' }] });
    const everything = JSON.stringify(caught, Object.getOwnPropertyNames(caught));
    for (const secret of ['secret-link', '042517', 'Mot-De-Passe-42!', 'access-1', 'Authorization']) {
      expect(everything).not.toContain(secret);
    }
    expect(Object.keys(caught as object).sort()).toEqual(['fields', 'name', 'status']);
  });

  it('keep nothing of the request when the API does not answer either', async () => {
    const client = await signedIn();
    api.onPost(`${BASE}/auth/login`).networkError();

    const caught = await client.post('/auth/login', { email: 'a@b.tn', password: 'Mot-De-Passe-42!' }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(NetworkError);
    expect(JSON.stringify(caught, Object.getOwnPropertyNames(caught))).not.toContain('Mot-De-Passe-42!');
    expect(toAppError('plain')).toBeInstanceOf(Error);
  });
});
