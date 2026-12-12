import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MockAdapter from 'axios-mock-adapter';
import * as SecureStore from 'expo-secure-store';
import { SESSION_ATTEMPT_HEADER, isSessionAttempt } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { keep, reopen } from '@/shared/offline/device-store';
import { pendingWrites, resumeWrites, setPendingWrites, stopWrites } from '@/shared/offline/outbox';
import { AttendanceQueueProvider, useAttendanceQueue } from '@/features/attendance/offline/queue-provider';
import { readQueue } from '@/features/attendance/offline/storage';
import { SessionProvider, useSession } from './session-provider';
import { sessionEnded } from './session-ends';
import { fr } from '@/shared/i18n/messages/fr';
import RootLayout from '@/app/_layout';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { queryClient } from '@/shared/api/query-client';
import { carryOnWithoutAnswer as carryOnHere, renewSession as renewHere, replaceSession as replaceHere, retrySwitch as retryHere } from '@/shared/api/session';

jest.mock('expo-crypto', () => ({
  randomUUID: () => '00000000-0000-4000-8000-000000000001',
  getRandomBytesAsync: jest.fn(async (count: number) => Uint8Array.from({ length: count }, () => Math.floor(Math.random() * 256))),
}));
jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => true) }));
jest.mock('expo-router', () => {
  const Stack = Object.assign(() => null, { Screen: () => null, Protected: () => null });
  return { Stack, DarkTheme: { colors: {} }, DefaultTheme: { colors: {} }, ThemeProvider: ({ children }: { children: React.ReactNode }) => children, router: {} };
});

/** The phone's secure store: it outlives the app. */
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
const KEY = 'chantia.session.refresh';
const kept = () => (mockStore.has(KEY) ? (JSON.parse(mockStore.get(KEY)!) as Record<string, unknown>) : null);
const writes = () => jest.mocked(SecureStore.setItemAsync).mock.calls.filter(([key]) => key === KEY).map(([, value]) => JSON.parse(value) as Record<string, unknown>);

const session = (n: number, id = 'a') => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 300, user: { id } });
type Reply = [number, unknown?] | 'cut';

const phones: { close(): void }[] = [];
/** The app started on this phone: its memory new, the secure store as it was left. */
function startApp() {
  let http!: typeof import('@/shared/api/http-client');
  let own!: typeof import('@/shared/api/session');
  let account!: typeof import('./api');
  jest.isolateModules(() => {
    http = jest.requireActual('@/shared/api/http-client');
    own = jest.requireActual('@/shared/api/session');
    account = jest.requireActual('./api');
  });
  const bare = new MockAdapter(http.sessionClient);
  const api = new MockAdapter(http.apiClient);
  const sent: { url: string; attempt: unknown; body: unknown }[] = [];
  const replies: (Reply | Promise<Reply>)[] = [];
  bare.onPost().reply(async (config) => {
    sent.push({ url: config.url!, attempt: config.headers?.[SESSION_ATTEMPT_HEADER], body: JSON.parse(config.data as string) });
    const reply = await (replies.shift() ?? 'cut');
    if (reply === 'cut') {
      throw Object.assign(new Error('Network Error'), { isAxiosError: true, config });
    }
    return reply;
  });
  const news: string[] = [];
  const ended: string[] = [];
  own.onSwitchNews((what) => news.push(what));
  own.onSessionEnded((why) => ended.push(why));
  const phone = { ...http, ...own, switchTo: account.switchAccount, api, sent, replies, news, ended, close: () => own.signOut().catch(() => undefined) };
  phones.push(phone);
  return phone;
}
const tick = async () => {
  for (let i = 0; i < 20; i += 1) {
    await new Promise<void>((resolve) => setImmediate(() => resolve()));
  }
};
/** Minutes later: the access token has run out. */
const later = () => {
  const now = Date.now() + 10 * 60_000;
  jest.spyOn(Date, 'now').mockReturnValue(now);
};

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
});
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(phones.splice(0).map((phone) => phone.close()));
});

async function inA(n = 1) {
  const phone = startApp();
  await phone.startSession({ ...session(n), accountId: 'a' });
  jest.clearAllMocks();
  return phone;
}

describe('a renewal without an answer', () => {
  it('is sent again as it was — after a cut, a 503, a restart — until the write that keeps the next token', async () => {
    const phone = await inA();
    phone.replies.push('cut', [503, {}]);
    expect(await phone.renewSession()).toBeNull();
    expect(await phone.renewSession()).toBeNull();
    const again = startApp();
    again.replies.push([200, session(2)]);
    expect(await again.restoreSession()).toBe(true);

    const all = [...phone.sent, ...again.sent];
    expect(all.map((request) => request.url)).toEqual(['/auth/refresh', '/auth/refresh', '/auth/refresh']);
    expect(isSessionAttempt(all[0]!.attempt)).toBe(true);
    expect(new Set(all.map((request) => request.attempt)).size).toBe(1);
    // Two writes in all: the attempt, then the next token without it.
    expect(writes()).toEqual([{ refreshToken: 'refresh-1', accountId: 'a', attempt: all[0]!.attempt }, { refreshToken: 'refresh-2', accountId: 'a' }]);
    // The next one has its own.
    again.replies.push([200, session(3)]);
    await again.renewSession();
    expect(again.sent[1]!.attempt).not.toBe(all[0]!.attempt);
    expect(isSessionAttempt(again.sent[1]!.attempt)).toBe(true);
  });

  it('its attempt is in the secure store before it leaves', async () => {
    const phone = await inA();
    let found: unknown;
    phone.replies.push([200, session(2)]);
    const renewing = phone.renewSession();
    while (phone.sent.length === 0) {
      found = kept()?.attempt;
      await new Promise<void>((resolve) => setImmediate(() => resolve()));
    }
    expect(found ?? writes()[0]!.attempt).toBe(phone.sent[0]!.attempt);
    expect(writes()[0]!.attempt).toBe(phone.sent[0]!.attempt);
    await renewing;
  });

  it('the attempt refused by the secure store: sent without one, again without one, and the session stays', async () => {
    const phone = await inA();
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
    phone.replies.push('cut', [200, session(2)]);
    expect(await phone.renewSession()).toBeNull();
    expect(phone.ended).toEqual([]);
    expect(await phone.renewSession()).toBe('access-2');
    expect(phone.sent.map((request) => request.attempt)).toEqual([undefined, undefined]);
  });

  it('refused: the session is over', async () => {
    const phone = await inA();
    phone.replies.push('cut', [401, {}]);
    await phone.renewSession();
    await phone.renewSession();
    expect([phone.ended, mockStore.size]).toEqual([['expired'], 0]);
  });

  it('signed out while the attempt was being written: the token does not come back', async () => {
    const phone = await inA();
    let write: () => void = () => undefined;
    jest.mocked(SecureStore.setItemAsync).mockImplementationOnce((key, value) => new Promise((resolve) => {
      write = () => {
        mockStore.set(key, value);
        resolve();
      };
    }));
    const renewing = phone.renewSession();
    await tick();
    await phone.startSession({ ...session(9, 'z'), accountId: 'z' });
    mockStore.delete(KEY);
    write();
    expect(await renewing).toBeNull();
    expect([mockStore.size, phone.sent]).toEqual([0, []]);
  });
});

describe('a switch without an answer', () => {
  it('is sent again as it was, before anything else: a request meanwhile waits, and is not sent under the next account', async () => {
    const phone = await inA();
    phone.api.onGet('/worksites').reply(200, []);
    phone.replies.push('cut');
    const switching = phone.switchTo('b');
    await tick();
    expect(phone.news).toEqual(['waiting']);
    const attempt = phone.sent[0]!.attempt;
    expect(isSessionAttempt(attempt)).toBe(true);
    expect(kept()).toEqual({ refreshToken: 'refresh-1', accountId: 'a', attempt, target: 'b' });

    const renewed = phone.renewSession();
    const asked = phone.apiClient.get('/worksites').catch((error: Error) => error.name);
    await tick();
    expect([phone.sent.length, phone.api.history.get.length]).toEqual([1, 0]);

    for (const reply of [[408, {}], [429, {}], [503, {}], [200, session(5, 'b')]] as Reply[]) {
      phone.replies.push(reply);
      phone.retrySwitch();
      await tick();
    }
    expect(await switching).toEqual({ id: 'b' });
    expect(await renewed).toBe('access-5');
    expect(await asked).toBe('SessionChangedError');
    expect(phone.sent).toEqual(Array.from({ length: 5 }, () => ({ url: '/auth/switch', attempt, body: { refreshToken: 'refresh-1', accountId: 'b' } })));
    expect(kept()).toEqual({ refreshToken: 'refresh-5', accountId: 'b' });
    expect(phone.news).toEqual(['waiting', 'waiting', 'waiting', 'waiting', 'settled']);
    // On those two requests, nowhere else.
    await phone.apiClient.get('/worksites');
    expect(phone.api.history.get[0]!.headers?.[SESSION_ATTEMPT_HEADER]).toBeUndefined();
  });

  it('asks again by itself, less and less often', async () => {
    const phone = await inA();
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] });
    phone.replies.push('cut', 'cut', [200, session(5, 'b')]);
    const switching = phone.switchTo('b');
    await tick();
    jest.advanceTimersByTime(10_000);
    await tick();
    jest.advanceTimersByTime(19_999);
    await tick();
    expect(phone.sent).toHaveLength(2);
    expect([0, 1, 2, 3, 9].map(phone.switchRetryDelay)).toEqual([10_000, 20_000, 40_000, 60_000, 60_000]);
    jest.advanceTimersByTime(1);
    expect(await switching).toEqual({ id: 'b' });
    jest.useRealTimers();
  });

  it('waits for a renewal without an answer: that one goes first, and alone until answered', async () => {
    const phone = await inA();
    phone.replies.push('cut', 'cut');
    await phone.renewSession();
    await expect(phone.switchTo('b')).rejects.toThrow();
    phone.replies.push([200, session(2)], [200, session(5, 'b')]);
    expect(await phone.switchTo('b')).toEqual({ id: 'b' });
    expect(phone.sent.map((request) => request.url)).toEqual(['/auth/refresh', '/auth/refresh', '/auth/refresh', '/auth/switch']);
    const [first, second, third, switched] = phone.sent;
    expect([second!.attempt, third!.attempt]).toEqual([first!.attempt, first!.attempt]);
    expect(switched!.attempt).not.toBe(first!.attempt);
    expect(switched!.body).toEqual({ refreshToken: 'refresh-2', accountId: 'b' });
  });

  it.each([400, 403, 404])('then refused with a %s: the account stays, its token alone is kept, and it is said', async (status) => {
    const phone = await inA();
    phone.replies.push('cut', [status, {}]);
    const switching = phone.switchTo('b').catch((error: { status: number }) => error.status);
    await tick();
    phone.retrySwitch();
    expect(await switching).toBe(status);
    expect(kept()).toEqual({ refreshToken: 'refresh-1', accountId: 'a' });
    expect([phone.currentAccessToken(), phone.ended, phone.news]).toEqual(['access-1', [], ['waiting', 'undone', 'settled']]);
  });

  it('then refused with a 401: the session is over, as one that expired', async () => {
    const phone = await inA();
    phone.replies.push('cut', [401, {}]);
    const switching = phone.switchTo('b').catch(() => 'refused');
    await tick();
    phone.retrySwitch();
    expect(await switching).toBe('refused');
    expect([phone.ended, mockStore.size]).toEqual([['expired'], 0]);
  });

  it('its attempt refused by the secure store: sent without one each time', async () => {
    const phone = await inA();
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
    phone.replies.push('cut', [200, session(5, 'b')]);
    const switching = phone.switchTo('b');
    await tick();
    phone.retrySwitch();
    expect(await switching).toEqual({ id: 'b' });
    expect(phone.sent.map((request) => request.attempt)).toEqual([undefined, undefined]);
  });

  it('signed out meanwhile: the session is ended with the token kept, nothing is sent again, a late answer opens nothing', async () => {
    const phone = await inA();
    let late: (reply: Reply) => void = () => undefined;
    phone.replies.push('cut', new Promise<Reply>((resolve) => (late = resolve)), [204]);
    const switching = phone.switchTo('b').catch(() => 'left');
    await tick();
    phone.retrySwitch();
    await tick();
    await phone.signOut();
    expect(await switching).toBe('left');
    late([200, session(5, 'b')]);
    await tick();
    expect(phone.sent.slice(2)).toEqual([{ url: '/auth/logout/session', attempt: undefined, body: { refreshToken: 'refresh-1' } }]);
    expect([phone.currentAccessToken(), mockStore.size, phone.ended]).toEqual([null, 0, ['signed-out']]);
  });

  it('signed out while its attempt was being written: the switch is not sent', async () => {
    const phone = await inA();
    let write: () => void = () => undefined;
    jest.mocked(SecureStore.setItemAsync).mockImplementationOnce((key, value) => new Promise((resolve) => {
      write = () => {
        mockStore.set(key, value);
        resolve();
      };
    }));
    phone.replies.push([204]);
    const switching = phone.switchTo('b').catch(() => 'left');
    await tick();
    const leaving = phone.signOut();
    write();
    await leaving;
    expect(await switching).toBe('left');
    expect(phone.sent.map((request) => request.url)).toEqual(['/auth/logout/session']);
    expect(mockStore.size).toBe(0);
  });
});

describe('a switch whose answer comes once the session changed', () => {
  it('opens nothing when another session started meanwhile', async () => {
    const phone = await inA();
    let late: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (late = resolve)));
    const switching = phone.switchTo('b').catch(() => 'over');
    await tick();
    await phone.startSession({ ...session(9, 'z'), accountId: 'z' });
    late([200, session(5, 'b')]);
    expect(await switching).toBe('over');
    expect([kept(), phone.currentAccessToken()]).toEqual([{ refreshToken: 'refresh-9', accountId: 'z' }, 'access-9']);
  });

  it('signed out while it still waits for an access token: the switch is never sent', async () => {
    const phone = await inA();
    later();
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)), [204]);
    const switching = phone.switchTo('b').catch(() => 'left');
    await tick();
    const leaving = phone.signOut();
    answer([200, session(2)]);
    await leaving;
    expect(await switching).toBe('left');
    expect(phone.sent.map((request) => request.url)).toEqual(['/auth/refresh', '/auth/logout/session']);
    expect([phone.currentAccessToken(), mockStore.size]).toEqual([null, 0]);
  });
});

it('signed out while the renewal before a switch has no answer: it is not asked again', async () => {
  const phone = await inA();
  later();
  let answer: (reply: Reply) => void = () => undefined;
  phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)), [204]);
  const switching = phone.switchTo('b').catch(() => 'left');
  await tick();
  const leaving = phone.signOut();
  answer('cut');
  await leaving;
  expect(await switching).toBe('left');
  expect(phone.sent.map((request) => request.url)).toEqual(['/auth/refresh', '/auth/logout/session']);
});

describe('the phone locked', () => {
  const before = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
  let state: AppStateStatus;
  let listeners: Set<(next: AppStateStatus) => void>;
  const appIs = (next: AppStateStatus) => {
    state = next;
    [...listeners].forEach((listener) => listener(next));
  };
  beforeEach(() => {
    state = 'active';
    listeners = new Set();
    Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => state });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.add(listener as never);
      return { remove: () => listeners.delete(listener as never) } as never;
    });
  });
  afterEach(() => Object.defineProperty(AppState, 'currentState', before));

  it('during the wait: nothing is tried, read or written until the app is back — then the same switch', async () => {
    const phone = await inA();
    phone.replies.push('cut');
    const switching = phone.switchTo('b');
    await tick();
    appIs('background');
    phone.retrySwitch();
    jest.clearAllMocks();
    await tick();
    expect(phone.sent).toHaveLength(1);
    expect([SecureStore.getItemAsync, SecureStore.setItemAsync, SecureStore.deleteItemAsync].map((call) => jest.mocked(call).mock.calls.length)).toEqual([0, 0, 0]);

    // Back, then locked again before the answer: it is put away once back.
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)));
    appIs('active');
    await tick();
    expect(phone.sent).toHaveLength(2);
    expect(phone.sent[1]).toEqual(phone.sent[0]);
    appIs('background');
    answer([200, session(5, 'b')]);
    await tick();
    expect(kept()).toMatchObject({ refreshToken: 'refresh-1', target: 'b' });
    appIs('active');
    expect(await switching).toEqual({ id: 'b' });
    expect(kept()).toEqual({ refreshToken: 'refresh-5', accountId: 'b' });
  });

  it('a secure store that cannot be read then: the session is not dropped', async () => {
    const phone = await inA();
    later();
    appIs('background');
    jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
    expect(await phone.renewSession()).toBeNull();
    expect([kept(), phone.ended, phone.sent]).toEqual([{ refreshToken: 'refresh-1', accountId: 'a' }, [], []]);
  });

  it('a reading begun then, refused once the app is back: read again, the session stays', async () => {
    const phone = await inA();
    let refuse: () => void = () => undefined;
    appIs('background');
    jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = () => reject(new Error('locked')))));
    const reading = phone.hasStoredSession();
    appIs('active');
    refuse();
    expect(await reading).toBe(true);
    expect([phone.ended, kept()]).toEqual([[], { refreshToken: 'refresh-1', accountId: 'a' }]);
  });

  it('a renewal answered then: its token is written once the app is back, the session stays', async () => {
    const phone = await inA();
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)));
    const renewing = phone.renewSession();
    await tick();
    appIs('background');
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
    answer([200, session(2)]);
    await tick();
    // Not yet: what the store keeps can still be sent again as it was.
    expect([phone.ended, kept()]).toEqual([[], { refreshToken: 'refresh-1', accountId: 'a', attempt: phone.sent[0]!.attempt }]);
    appIs('active');
    expect(await renewing).toBe('access-2');
    expect([phone.ended, kept()]).toEqual([[], { refreshToken: 'refresh-2', accountId: 'a' }]);
  });

  it('a renewal answered then, the write refused just as the app comes back: written again', async () => {
    const phone = await inA();
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)));
    const renewing = phone.renewSession();
    await tick();
    appIs('background');
    jest.mocked(SecureStore.setItemAsync).mockImplementationOnce(async () => {
      appIs('active');
      throw new Error('locked');
    });
    answer([200, session(2)]);
    expect(await renewing).toBe('access-2');
    expect([phone.ended, kept()]).toEqual([[], { refreshToken: 'refresh-2', accountId: 'a' }]);
  });

  it('a renewal answered then, signed out before its token is written: it does not come back', async () => {
    const phone = await inA();
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)));
    const renewing = phone.renewSession();
    await tick();
    appIs('background');
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
    answer([200, session(2)]);
    await tick();
    const leaving = phone.signOut();
    appIs('active');
    await Promise.all([renewing, leaving]);
    expect([mockStore.size, phone.currentAccessToken()]).toEqual([0, null]);
  });

  it('a renewal answered then, another session opened before its token is written: that one stays', async () => {
    const phone = await inA();
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push(new Promise<Reply>((resolve) => (answer = resolve)));
    const renewing = phone.renewSession();
    await tick();
    appIs('background');
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('locked'));
    answer([200, session(2)]);
    await tick();
    await phone.startSession({ ...session(7, 'b'), accountId: 'b' });
    appIs('active');
    await renewing;
    expect([phone.currentAccessToken(), phone.ended, kept()]).toEqual(['access-7', [], { refreshToken: 'refresh-7', accountId: 'b' }]);
  });

  it('a renewal whose token the store refuses, the app in front: the session is over', async () => {
    const phone = await inA();
    phone.replies.push([200, session(2)]);
    const write = jest.mocked(SecureStore.setItemAsync);
    const asWritten = write.getMockImplementation()!;
    write.mockImplementationOnce(asWritten).mockRejectedValueOnce(new Error('full'));
    expect(await phone.renewSession()).toBeNull();
    expect([mockStore.size, phone.ended]).toEqual([0, ['expired']]);
  });
});

describe('the secure store unreadable, the app in front', () => {
  const invalidated = new Error('Keystore invalidated');
  const broken = () => jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(invalidated).mockRejectedValueOnce(invalidated);

  it.each([
    ['a request asks for a token', (phone: Awaited<ReturnType<typeof inA>>) => phone.freshAccessToken()],
    ['the app comes back and asks whether a session is kept', (phone: Awaited<ReturnType<typeof inA>>) => phone.hasStoredSession()],
    ['the app starts', (phone: Awaited<ReturnType<typeof inA>>) => phone.restoreSession()],
  ])('%s: the session is over, said once — never signed in without one', async (_when, read) => {
    await inA();
    // Started without network: signed in, no access token in memory.
    const phone = startApp();
    broken();
    expect(await read(phone)).toBeFalsy();
    expect([phone.ended, mockStore.size, phone.sent]).toEqual([['expired'], 0, []]);
  });

  it('a renewal: said once too', async () => {
    const phone = await inA();
    broken();
    expect(await phone.renewSession()).toBeNull();
    expect([phone.ended, mockStore.size, phone.sent]).toEqual([['expired'], 0, []]);
  });

  it('another session opened while a token was being written, the write refused: that one stays', async () => {
    const phone = await inA();
    const write = jest.mocked(SecureStore.setItemAsync);
    let refuse: () => void = () => undefined;
    write.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = () => reject(new Error('full')))));
    const first = phone.startSession({ ...session(6), accountId: 'a' });
    await phone.startSession({ ...session(7, 'b'), accountId: 'b' });
    refuse();
    await expect(first).rejects.toThrow('full');
    expect([phone.ended, phone.currentAccessToken(), kept()]).toEqual([[], 'access-7', { refreshToken: 'refresh-7', accountId: 'b' }]);
  });

  it('another session opened while it was being read: that one stays', async () => {
    await inA();
    const phone = startApp();
    let fail: () => void = () => undefined;
    jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = () => reject(new Error('Keystore invalidated')))));
    const reading = phone.hasStoredSession();
    await phone.startSession({ ...session(7, 'b'), accountId: 'b' });
    fail();
    expect(await reading).toBe(false);
    expect([phone.ended, kept()]).toEqual([[], { refreshToken: 'refresh-7', accountId: 'b' }]);
  });
});

describe('a switch without an answer, its access token gone', () => {
  /** The app stopped with the switch unanswered: what the phone keeps then. */
  async function stopped() {
    const phone = await inA();
    phone.replies.push('cut');
    void phone.switchTo('b').catch(() => undefined);
    await tick();
    jest.clearAllMocks();
    return phone.sent[0]!.attempt;
  }

  it('started again: one renewal, under an attempt of its own written first in place of the switch’s — the same after another stop, never the switch', async () => {
    const lost = await stopped();
    const phone = startApp();
    expect(await phone.restoreSession()).toBe(false);
    const attempt = phone.sent[0]!.attempt;
    expect(isSessionAttempt(attempt)).toBe(true);
    expect(attempt).not.toBe(lost);
    // One write, before the request: the token and the new attempt, the account to reach gone.
    expect(writes()).toEqual([{ refreshToken: 'refresh-1', accountId: 'a', attempt, undone: true }]);

    const again = startApp();
    again.replies.push([200, session(2)]);
    expect(await again.restoreSession()).toBe(true);
    const request = { url: '/auth/refresh', attempt, body: { refreshToken: 'refresh-1' } };
    expect([...phone.sent, ...again.sent]).toEqual([request, request]);
    expect(kept()).toEqual({ refreshToken: 'refresh-2', accountId: 'a' });
    // The account stayed: said, even after the second stop.
    expect(again.news).toEqual(['undone']);
  });

  it('started again, its token replaced since: the session is over', async () => {
    await stopped();
    const phone = startApp();
    phone.replies.push([401, {}]);
    expect(await phone.restoreSession()).toBe(false);
    expect([phone.ended, mockStore.size, phone.news]).toEqual([['expired'], 0, []]);
  });

  it('not started again: renewed only once the switch is given up, then that renewal alone — and a late answer of the switch changes nothing', async () => {
    const phone = await inA();
    let late: (opened: ReturnType<typeof session>) => void = () => undefined;
    let giveUp: () => void = () => undefined;
    const open = jest.fn(() => Promise.race([
      new Promise<ReturnType<typeof session>>((resolve) => (late = resolve)),
      new Promise<never>((_resolve, reject) => (giveUp = () => reject(new Error('timeout')))),
    ]));
    const switching = phone.replaceSession('b', open);
    await tick();
    later();
    await tick();
    // Still on its way: nothing else leaves.
    expect(phone.sent).toEqual([]);
    giveUp();
    await tick();
    phone.retrySwitch();
    await tick();
    const attempt = phone.sent[0]!.attempt;
    expect(kept()).toEqual({ refreshToken: 'refresh-1', accountId: 'a', attempt, undone: true });
    phone.replies.push([200, session(2)]);
    phone.retrySwitch();
    expect(await switching).toBe(false);
    late(session(5, 'b'));
    await tick();
    expect(open).toHaveBeenCalledTimes(1);
    expect(phone.sent).toEqual([1, 2].map(() => ({ url: '/auth/refresh', attempt, body: { refreshToken: 'refresh-1' } })));
    expect(kept()).toEqual({ refreshToken: 'refresh-2', accountId: 'a' });
    expect([phone.currentAccessToken(), phone.ended, phone.news]).toEqual(['access-2', [], ['waiting', 'waiting', 'undone', 'settled']]);
  });

  it('that renewal refused: the session is over, the switch stops waiting', async () => {
    const phone = await inA();
    phone.replies.push('cut', [401, {}]);
    const switching = phone.switchTo('b').catch(() => 'over');
    await tick();
    later();
    phone.retrySwitch();
    expect(await switching).toBe('over');
    expect([phone.ended, mockStore.size, phone.news.at(-1)]).toEqual([['expired'], 0, 'settled']);
  });
});

describe('going on without the answer of a switch', () => {
  it('as after a restart: the switch cancelled, the account the same, one renewal under an attempt of its own', async () => {
    const phone = await inA();
    let late: (reply: Reply) => void = () => undefined;
    phone.replies.push('cut', new Promise<Reply>((resolve) => (late = resolve)));
    phone.api.onGet('/worksites').reply(200, []);
    const switching = phone.switchTo('b');
    await tick();
    const lost = phone.sent[0]!.attempt;
    phone.retrySwitch();
    await tick();
    phone.carryOnWithoutAnswer();
    expect(await switching).toBeNull();
    expect([phone.currentAccessToken(), phone.ended, phone.news.at(-1)]).toEqual([null, [], 'settled']);

    // No answer yet: nothing leaves, not even without a bearer.
    phone.replies.push('cut');
    await expect(phone.apiClient.get('/worksites')).rejects.toMatchObject({ name: 'NetworkError' });
    expect(phone.api.history.get).toHaveLength(0);
    const attempt = phone.sent[2]!.attempt;
    expect(attempt).not.toBe(lost);
    expect(kept()).toEqual({ refreshToken: 'refresh-1', accountId: 'a', attempt, undone: true });

    late([200, session(5, 'b')]);
    await tick();
    phone.replies.push([200, session(2)]);
    await phone.apiClient.get('/worksites');
    expect(phone.sent.slice(2)).toEqual([1, 2].map(() => ({ url: '/auth/refresh', attempt, body: { refreshToken: 'refresh-1' } })));
    expect([kept(), phone.news.at(-1)]).toEqual([{ refreshToken: 'refresh-2', accountId: 'a' }, 'undone']);
  });

  it('cancels the request on its way', async () => {
    const phone = await inA();
    const signals: AbortSignal[] = [];
    const switching = phone.replaceSession('b', (_token, _bearer, _attempt, signal) => {
      signals.push(signal);
      return signals.length === 1 ? Promise.reject(new Error('cut')) : new Promise(() => undefined);
    });
    await tick();
    phone.retrySwitch();
    await tick();
    expect(signals.map((signal) => signal.aborted)).toEqual([false, false]);
    phone.carryOnWithoutAnswer();
    expect(signals[1]!.aborted).toBe(true);
    expect(await switching).toBe(false);
  });

  it('a renewal already asked in place of the switch is waited for, not asked twice', async () => {
    const phone = await inA();
    let answer: (reply: Reply) => void = () => undefined;
    phone.replies.push('cut', new Promise<Reply>((resolve) => (answer = resolve)));
    const switching = phone.switchTo('b');
    await tick();
    later();
    phone.retrySwitch();
    await tick();
    phone.carryOnWithoutAnswer();
    expect(await switching).toBeNull();
    const token = phone.freshAccessToken();
    await tick();
    answer([200, session(2)]);
    expect(await token).toBe('access-2');
    expect(phone.sent.map((request) => request.url)).toEqual(['/auth/switch', '/auth/refresh']);
    expect(phone.news.at(-1)).toBe('undone');
  });
});

describe('the sends of the account', () => {
  const ME = { id: 'a', firstName: 'Amel', lastName: 'B', email: 'a@b.tn' };
  const [WS, W1] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b1'];
  let api: MockAdapter;
  let bare: MockAdapter;
  beforeEach(async () => {
    await AsyncStorage.clear();
    reopen('a');
    setPendingWrites('attendance', 0);
    resumeWrites();
    api = new MockAdapter(apiClient);
    bare = new MockAdapter(sessionClient);
    api.onGet('/auth/me').reply(200, ME);
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    mockStore.set(KEY, JSON.stringify({ refreshToken: 'refresh-1', accountId: 'a' }));
    bare.onPost('/auth/refresh').replyOnce(200, session(2));
  });
  afterEach(() => {
    api.restore();
    bare.restore();
  });
  function Account() {
    const { status, switchWaiting, switchUndone, switchAccount } = useSession();
    const { tap } = useAttendanceQueue();
    return (
      <>
        <Text testID="state">{[status, switchWaiting && 'waiting', switchUndone && 'undone'].filter(Boolean).join(' ')}</Text>
        <Text onPress={() => void switchAccount('b').catch(() => undefined)}>switch</Text>
        <Text onPress={() => tap({ worksiteId: WS, date: '2026-12-04', workerId: W1, present: true })}>present</Text>
      </>
    );
  }
  const state = () => screen.getByTestId('state').props.children as string;
  let queries: QueryClient;
  // Its answers would be kept five minutes, and Jest with them.
  afterEach(() => queries.clear());
  const start = async () => {
    queries = new QueryClient();
    const view = await render(
      <QueryClientProvider client={queries}>
        <SessionProvider onLeaving={stopWrites} onStayed={resumeWrites} onEnded={(reason, id) => sessionEnded(reason, id, () => undefined)}>
          <AttendanceQueueProvider>
            <Account />
          </AttendanceQueueProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(state()).toBe('signed-in'));
    await act(tick);
    return view;
  };

  it('a worker marked after going on: kept for the account, not sent before the answer — still there once signed out by a 401', async () => {
    bare.onPost('/auth/switch').networkError();
    api.onPut().reply(200, {});
    const view = await start();
    await fireEvent.press(screen.getByText('switch'));
    await waitFor(() => expect(state()).toBe('signed-in waiting'));
    bare.onPost('/auth/refresh').networkErrorOnce();
    await act(async () => {
      carryOnHere();
      await tick();
    });
    expect(state()).toBe('signed-in');
    await fireEvent.press(screen.getByText('present'));
    await act(tick);
    expect([pendingWrites(), api.history.put.length]).toEqual([1, 0]);

    bare.onPost('/auth/refresh').reply(401, {});
    await act(async () => void (await renewHere()));
    await waitFor(() => expect(state()).toBe('signed-out'));
    expect((await readQueue('a')).queue.map(({ workerId, present }) => [workerId, present])).toEqual([[W1, true]]);
    expect(api.history.put).toHaveLength(0);
    await view.unmount();
  });

  it('a late answer of the switch, once renewed: the sends of the account are its own, and go with its token', async () => {
    let late: () => void = () => undefined;
    bare.onPost('/auth/switch').networkErrorOnce().onPost('/auth/switch').replyOnce(() => new Promise((resolve) => (late = () => resolve([200, session(5, 'b')]))));
    const bearers: unknown[] = [];
    let refuse = true;
    api.onPut().reply((config) => {
      bearers.push(config.headers?.Authorization);
      return refuse ? [503, {}] : [200, { worksiteId: WS, date: '2026-12-04', validatedAt: null, validatedBy: null, entries: [] }];
    });
    const view = await start();
    await fireEvent.press(screen.getByText('present'));
    await waitFor(() => expect(bearers).toHaveLength(1));
    await fireEvent.press(screen.getByText('switch'));
    await waitFor(() => expect(state()).toBe('signed-in waiting'));
    await act(async () => {
      retryHere();
      await tick();
    });
    bare.onPost('/auth/refresh').reply(200, session(3));
    refuse = false;
    later();
    await act(async () => {
      carryOnHere();
      await tick();
      late();
      await tick();
    });
    await waitFor(() => expect(pendingWrites()).toBe(0));
    expect(state()).toBe('signed-in undone');
    expect(new Set(bearers)).toEqual(new Set(['Bearer access-2', 'Bearer access-3']));
    expect(kept()).toEqual({ refreshToken: 'refresh-3', accountId: 'a' });
    await view.unmount();
  });
});

describe('what the person sees', () => {
  afterEach(() => queryClient.clear());
  const ME = { id: 'a', firstName: 'Amel', lastName: 'B', email: 'a@b.tn' };
  let api: MockAdapter;
  let bare: MockAdapter;
  beforeEach(async () => {
    await AsyncStorage.clear();
    api = new MockAdapter(apiClient);
    bare = new MockAdapter(sessionClient);
    api.onGet('/auth/me').reply(200, ME);
    mockStore.set('chantia.session.me', JSON.stringify(ME));
  });
  afterEach(() => {
    api.restore();
    bare.restore();
  });

  it('no screen but the wait; then that the account stayed, until read', async () => {
    mockStore.set(KEY, JSON.stringify({ refreshToken: 'refresh-1', accountId: 'a' }));
    bare.onPost('/auth/refresh').reply(200, session(2));
    const view = await render(<RootLayout />);
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/auth/me')).toBe(true));
    const open = jest.fn(async () => Promise.reject(new Error('cut')));
    let switching: Promise<unknown>;
    await act(async () => {
      switching = replaceHere('b', open).catch(() => undefined);
      await tick();
    });
    expect(screen.getByText('Pas de réponse : on réessaie.')).toBeTruthy();
    expect(screen.queryByTestId('top-banners')).toBeNull();

    later();
    await fireEvent.press(screen.getByText('Réessayer'));
    await act(async () => void (await switching));
    expect(await screen.findByText(/n’a pas été fait : vous êtes toujours dans la même entreprise/)).toBeTruthy();
    expect(screen.queryByText('Pas de réponse : on réessaie.')).toBeNull();
    await fireEvent.press(screen.getByText('Compris'));
    expect(screen.queryByText(/n’a pas été fait/)).toBeNull();
    await view.unmount();
  });

  it('signs out from the wait', async () => {
    mockStore.set(KEY, JSON.stringify({ refreshToken: 'refresh-1', accountId: 'a' }));
    bare.onPost('/auth/refresh').reply(200, session(2));
    bare.onPost('/auth/logout/session').reply(204);
    const view = await render(<RootLayout />);
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/auth/me')).toBe(true));
    await act(async () => {
      void replaceHere('b', async () => Promise.reject(new Error('cut'))).catch(() => undefined);
      await tick();
    });
    // Something not sent yet: asked first, as everywhere.
    await act(async () => setPendingWrites('journal', 2));
    await fireEvent.press(screen.getByText('Se déconnecter'));
    expect(mockStore.has(KEY)).toBe(true);
    await fireEvent.press(screen.getByText(fr.unsent.signOutAnyway));
    await act(async () => setPendingWrites('journal', 0));
    await waitFor(() => expect(mockStore.has(KEY)).toBe(false));
    expect(screen.queryByText('Pas de réponse : on réessaie.')).toBeNull();
    expect(bare.history.post.map((call) => call.url)).toEqual(['/auth/refresh', '/auth/logout/session']);
    await view.unmount();
  });

  it('goes on without network from the wait', async () => {
    mockStore.set(KEY, JSON.stringify({ refreshToken: 'refresh-1', accountId: 'a' }));
    bare.onPost('/auth/refresh').reply(200, session(2));
    const view = await render(<RootLayout />);
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/auth/me')).toBe(true));
    await act(async () => {
      void replaceHere('b', async () => Promise.reject(new Error('cut'))).catch(() => undefined);
      await tick();
    });
    await fireEvent.press(screen.getByText('Continuer sans réseau'));
    await waitFor(() => expect(screen.getByTestId('top-banners')).toBeTruthy());
    await view.unmount();
  });

  it('started again and refused: signed out, what the account had not sent yet is still on the phone', async () => {
    mockStore.set(KEY, JSON.stringify({ refreshToken: 'refresh-1', accountId: 'a', attempt: 'c'.repeat(64), target: 'b' }));
    reopen('a');
    await keep('a', 'journal.queue', [{ text: 'x' }], Date.now());
    const before = await AsyncStorage.getAllKeys();
    bare.onPost('/auth/refresh').reply(401, {});
    const view = await render(<RootLayout />);
    await waitFor(() => expect(mockStore.has(KEY)).toBe(false));
    await act(tick);
    expect(bare.history.post.map((call) => call.url)).toEqual(['/auth/refresh']);
    expect(before.length).toBeGreaterThan(0);
    expect(await AsyncStorage.getAllKeys()).toEqual(expect.arrayContaining([...before]));
    await view.unmount();
  });
});
