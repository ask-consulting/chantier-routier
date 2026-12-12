import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import MockAdapter from 'axios-mock-adapter';
import * as SecureStore from 'expo-secure-store';
import { SESSION_ATTEMPT_HEADER, isSessionAttempt } from '@chantia/shared';
import { keep, reopen } from '@/shared/offline/device-store';
import RootLayout from '@/app/_layout';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { replaceSession as replaceHere } from '@/shared/api/session';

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

  it('asks again by itself', async () => {
    const phone = await inA();
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask', 'Date'] });
    phone.replies.push('cut', [200, session(5, 'b')]);
    const switching = phone.switchTo('b');
    await tick();
    jest.advanceTimersByTime(phone.SWITCH_RETRY_MS);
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

describe('a switch without an answer, its access token gone', () => {
  /** The app stopped with the switch unanswered: what the phone keeps then. */
  async function stopped() {
    const phone = await inA();
    phone.replies.push('cut');
    void phone.switchTo('b').catch(() => undefined);
    await tick();
    phones.splice(0);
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

describe('what the person sees', () => {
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
    await fireEvent.press(screen.getByText('Se déconnecter'));
    await waitFor(() => expect(mockStore.has(KEY)).toBe(false));
    expect(screen.queryByText('Pas de réponse : on réessaie.')).toBeNull();
    expect(bare.history.post.map((call) => call.url)).toEqual(['/auth/refresh', '/auth/logout/session']);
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
