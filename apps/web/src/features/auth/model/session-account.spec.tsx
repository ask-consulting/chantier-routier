import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, SessionUnreachableError, apiClient, apiFetch, setAccessToken } from '@/shared/api/http-client';
import { SessionProvider, useSession } from './session-provider';

/**
 * A tab keeps to the account it opened with. The tabs share one cookie: when
 * another one changes the account, this one starts again rather than go on.
 */
const authApi = vi.hoisted(() => ({
  refreshSession: vi.fn(),
  switchAccount: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  acceptInvitation: vi.fn(),
  acceptInvitationWithExistingAccount: vi.fn(),
  enterDemo: vi.fn(),
}));
vi.mock('../api/auth.api', () => authApi);
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const of = (id: string, expiresIn = 300) => ({ accessToken: `token-${id}`, expiresIn, user: { id }, currency: 'TND' });
const KEY = ['my-worksites'];
const AGAIN = '/?notice=otherAccount';
/** Something was being sent. */
const UNSURE = '/?notice=otherAccountUnsure';
const assign = vi.fn();
const reload = vi.fn();
let queryClient: QueryClient;
let api: MockAdapter;
let session: ReturnType<typeof useSession>;

/** The other tabs: what they were told, and what they say. */
const channels = new Set<FakeChannel>();
const posted: unknown[] = [];
class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    channels.add(this);
  }
  postMessage(data: unknown) {
    posted.push(data);
  }
  close() {
    channels.delete(this);
  }
}
const otherTabSays = (data: unknown) => act(async () => channels.forEach((channel) => channel.onmessage?.({ data })));

function Probe() {
  session = useSession();
  return null;
}
async function open(first: unknown = of('a')) {
  if (first) {
    authApi.refreshSession.mockResolvedValueOnce(first);
  } else {
    authApi.refreshSession.mockRejectedValueOnce(new ApiError(401, 'none'));
  }
  const view = render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <Probe />
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(session.loading).toBe(false));
  queryClient.setQueryData(KEY, ['read under a']);
  return view;
}
const bearers = () => Object.values(api.history).flat().map((call) => call.headers?.Authorization as string | undefined);
/** Nothing of the first account is left, and the page waits for the next one. */
const startedAgain = (url: string) => {
  expect(assign.mock.calls).toEqual([[url]]);
  expect([session.user, session.loading]).toEqual([null, true]);
  expect(queryClient.getQueryData(KEY)).toBeUndefined();
};

beforeEach(() => {
  vi.resetAllMocks();
  posted.length = 0;
  queryClient = new QueryClient();
  api = new MockAdapter(apiClient);
  vi.stubGlobal('location', { ...window.location, pathname: '/', assign, reload });
  vi.stubGlobal('BroadcastChannel', FakeChannel);
});
afterEach(() => {
  cleanup();
  expect(channels.size).toBe(0);
  api.restore();
  setAccessToken(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each([
  ['told by the other tabs', true],
  ['without BroadcastChannel', false],
])('a renewal that brings another account, %s', (_, told) => {
  beforeEach(() => {
    if (!told) {
      vi.stubGlobal('BroadcastChannel', undefined);
    }
  });

  it('by the timer: the tab starts again, on nothing of either account', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    const signal = session.sessionSignal();
    authApi.refreshSession.mockResolvedValue(of('b'));
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));

    startedAgain(AGAIN);
    expect(signal.aborted).toBe(true);
    // Until the page goes: no second departure, and no token of the next one.
    await act(() => vi.advanceTimersByTimeAsync(8 * 60_000));
    expect(assign).toHaveBeenCalledTimes(1);
    api.onGet('/worksites').reply(200, []);
    await apiFetch('/worksites');
    expect(bearers()).toEqual([undefined]);
  });

  it('after a 401: the call is not made again', async () => {
    await open();
    authApi.refreshSession.mockResolvedValue(of('b'));
    api.onPost('/suppliers').replyOnce(401).onPost('/suppliers').reply(201, {});
    await act(async () => {
      await expect(apiFetch('/suppliers', { method: 'POST', data: { name: 'x' } })).rejects.toMatchObject({ status: 401 });
    });
    expect(bearers()).toEqual(['Bearer token-a']);
    startedAgain(UNSURE);
  });

  it('before a call whose token runs out: the supplier is not sent at all', async () => {
    await open(of('a', 30));
    authApi.refreshSession.mockResolvedValue(of('b'));
    api.onPost('/suppliers').reply(201, {});
    await act(async () => {
      await expect(apiFetch('/suppliers', { method: 'POST', data: { name: 'x' } })).rejects.toMatchObject({ status: 401 });
    });
    expect(bearers()).toEqual([]);
    startedAgain(UNSURE);
  });

  it('between a photo and its expense: the expense does not go', async () => {
    await open(of('a', 30));
    const signal = session.sessionSignal();
    authApi.refreshSession.mockResolvedValueOnce(of('a', 30)).mockResolvedValue(of('b'));
    api.onPost('/files').reply(201, { id: 'f' }).onPost('/expenses').reply(201, {});
    await act(async () => {
      await apiFetch('/files', { method: 'POST', data: {}, signal });
      await expect(apiFetch('/expenses', { method: 'POST', data: {}, signal })).rejects.toBeTruthy();
    });
    expect(api.history.post.map((call) => call.url)).toEqual(['/files']);
    expect(signal.aborted).toBe(true);
  });
});

describe('the same account renewed', () => {
  it('nothing is emptied nor stopped, and a 401 is followed by one more try', async () => {
    await open();
    const signal = session.sessionSignal();
    authApi.refreshSession.mockResolvedValue({ ...of('a'), accessToken: 'token-a2' });
    api.onPost('/suppliers').replyOnce(401).onPost('/suppliers').reply(201, {});
    await act(async () => {
      await apiFetch('/suppliers', { method: 'POST', data: { name: 'x' } });
    });
    expect(bearers()).toEqual(['Bearer token-a', 'Bearer token-a2']);
    expect(queryClient.getQueryData(KEY)).toEqual(['read under a']);
    expect(signal.aborted).toBe(false);
    expect(session.user).toEqual({ id: 'a' });
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('a session run out', () => {
  const runOut = async () => {
    api.onGet('/me').reply(401);
    authApi.refreshSession.mockRejectedValueOnce(new ApiError(401, 'over'));
    await act(async () => {
      await apiFetch('/me').catch(() => undefined);
    });
    expect([session.user, session.loading]).toEqual([null, false]);
  };

  it('leaves nothing it read, and the tab still knows whose it was: another account found later starts it again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await runOut();
    expect(queryClient.getQueryData(KEY)).toBeUndefined();
    authApi.refreshSession.mockResolvedValue(of('b'));
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    startedAgain(AGAIN);
  });

  it('someone else signs in here: a full load, with no work of the first one left to go on', async () => {
    await open();
    const signal = session.sessionSignal();
    await runOut();
    authApi.signIn.mockResolvedValue(of('b'));
    await act(() => session.signIn('b@b.tn', 'x'));
    startedAgain('/');
    expect(signal.aborted).toBe(true);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('the same one signs in again: no load', async () => {
    await open();
    await runOut();
    authApi.signIn.mockResolvedValue(of('a'));
    await act(() => session.signIn('a@b.tn', 'x'));
    expect(assign).not.toHaveBeenCalled();
    expect(session.user).toEqual({ id: 'a' });
  });
});

describe('a renewal that says nothing of the session', () => {
  it.each([
    ['the network cut', new Error('Network Error')],
    ['the API down', new ApiError(503, 'down')],
    ['too long', new ApiError(408, 'late')],
    ['a limit', new ApiError(429, 'later')],
  ])('%s: the screen and what it read stay, and the next call tries again', async (_, failure) => {
    await open(of('a', 30));
    const signal = session.sessionSignal();
    authApi.refreshSession.mockRejectedValueOnce(failure).mockResolvedValue({ ...of('a'), accessToken: 'token-a2' });
    api.onPost('/suppliers').reply(201, {});
    const supplier = () => apiFetch('/suppliers', { method: 'POST', data: {} });
    await act(async () => {
      // Never the 401 of a session over: the call did not go.
      await expect(supplier()).rejects.toBeInstanceOf(SessionUnreachableError);
    });
    expect([session.user, session.loading, signal.aborted]).toEqual([{ id: 'a' }, false, false]);
    expect(queryClient.getQueryData(KEY)).toEqual(['read under a']);
    await act(async () => {
      await supplier();
    });
    expect(bearers()).toEqual(['Bearer token-a2']);
  });

  it.each([401, 403])('refused (%i): the session ends here', async (status) => {
    await open(of('a', 30));
    authApi.refreshSession.mockRejectedValueOnce(new ApiError(status, 'no'));
    await act(async () => {
      await apiFetch('/me').catch(() => undefined);
    });
    expect(session.user).toBeNull();
    expect(queryClient.getQueryData(KEY)).toBeUndefined();
  });
});

describe('something was being sent when the account changed', () => {
  it('a mutation, sent or held for want of network: said', async () => {
    await open();
    queryClient.getMutationCache().build(queryClient, { mutationFn: () => new Promise(() => {}) }).execute(undefined).catch(() => undefined);
    await otherTabSays({ account: 'b' });
    startedAgain(UNSURE);
  });

  it('a send that does not go through react-query: said', async () => {
    await open();
    let answer!: (given: [number]) => void;
    api.onPost('/expenses').reply(() => new Promise((done) => (answer = done)));
    const sending = apiFetch('/expenses', { method: 'POST', data: {} });
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    await otherTabSays({ account: 'b' });
    startedAgain(UNSURE);
    answer([201]);
    await sending;
  });

  it('a page being read, or a send already over: nothing to say', async () => {
    await open();
    api.onPost('/expenses').reply(201, {}).onPost('/suppliers').reply(400).onGet('/feed').reply(() => new Promise(() => {}));
    await apiFetch('/expenses', { method: 'POST', data: {} });
    await apiFetch('/suppliers', { method: 'POST', data: {} }).catch(() => undefined);
    void apiFetch('/feed');
    await otherTabSays({ account: 'b' });
    startedAgain(AGAIN);
  });
});

it('signed out while the tab starts again: the other account’s session is not ended', async () => {
  await open();
  await otherTabSays({ account: 'b' });
  await act(() => session.signOut());
  expect(authApi.signOut).not.toHaveBeenCalled();
  startedAgain(AGAIN);
});

it('this tab’s own switch of company, found by a renewal before its answer: nothing is said of another account', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  authApi.switchAccount.mockImplementation(() => new Promise(() => {}));
  void session.switchAccount('b');
  authApi.refreshSession.mockResolvedValue(of('b'));
  await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
  startedAgain('/');
});

it.each([
  ['signs out', null],
  ['opens another account', 'b'],
])('an invitation being read stays when another tab %s — and is accepted without a load', async (_, account) => {
  vi.stubGlobal('location', { ...window.location, pathname: '/invitation', assign, reload });
  await open();
  const signal = session.sessionSignal();
  await otherTabSays({ account });
  expect(assign).not.toHaveBeenCalled();
  expect([session.user, session.loading, signal.aborted]).toEqual([null, false, true]);
  expect(queryClient.getQueryData(KEY)).toBeUndefined();
  authApi.acceptInvitation.mockResolvedValue(of('c'));
  await act(() => session.acceptInvitation('t', 'c', 'secret', { firstName: 'A', lastName: 'B' }));
  expect(session.user).toEqual({ id: 'c' });
  expect(assign).not.toHaveBeenCalled();
});

it('an invitation being read: a renewal already on its way does not bring the account back', async () => {
  vi.stubGlobal('location', { ...window.location, pathname: '/invitation', assign, reload });
  await open(of('a', 30));
  let answer!: (value: unknown) => void;
  authApi.refreshSession.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  api.onGet('/me').reply(200, {});
  const call = apiFetch('/me').catch((error: unknown) => error);
  await waitFor(() => expect(answer).toBeTypeOf('function'));
  await otherTabSays({ account: 'b' });
  expect(session.user).toBeNull();
  await act(async () => {
    answer(of('a'));
    await call;
  });
  expect(session.user).toBeNull();
  expect(bearers()).toEqual([]);
  expect(assign).not.toHaveBeenCalled();
});

it('a renewal on its way while a session opens gives no token: the call it was for does not go again', async () => {
  await open();
  let answer!: (value: unknown) => void;
  authApi.refreshSession.mockImplementationOnce(() => new Promise((done) => (answer = done)));
  api.onPost('/suppliers').reply(401);
  const call = apiFetch('/suppliers', { method: 'POST', data: {} }).catch((error: unknown) => error);
  await waitFor(() => expect(authApi.refreshSession).toHaveBeenCalledTimes(2));
  authApi.signIn.mockResolvedValue({ ...of('a'), accessToken: 'token-opened' });
  await act(() => session.signIn('a@b.tn', 'x'));
  await act(async () => answer(of('a')));
  expect(await call).toMatchObject({ status: 401 });
  expect(bearers()).toEqual(['Bearer token-a']);
  api.onGet('/worksites').reply(200, []);
  await apiFetch('/worksites');
  expect(bearers().sort()).toEqual(['Bearer token-a', 'Bearer token-opened']);
});

it('a switch of company: nothing is asked from this page under the next account, and a renewal changes nothing more', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open();
  authApi.switchAccount.mockResolvedValue(of('b'));
  await act(() => session.switchAccount('b'));
  startedAgain('/');
  authApi.refreshSession.mockResolvedValue(of('b'));
  await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
  expect(assign).toHaveBeenCalledTimes(1);
  api.onGet('/worksites').reply(200, []);
  await apiFetch('/worksites');
  expect(bearers()).toEqual([undefined]);
});

describe('what the tabs tell each other', () => {
  it.each([
    ['a sign-in', 'signIn', () => session.signIn('a@b.tn', 'secret')],
    ['an invitation accepted', 'acceptInvitation', () => session.acceptInvitation('t', 'c', 'secret', { firstName: 'A', lastName: 'B' })],
    ['one accepted with an account', 'acceptInvitationWithExistingAccount', () => session.acceptInvitationWithExistingAccount('t', 'c', 'a@b.tn', 'secret')],
    ['the demonstration', 'enterDemo', () => session.enterDemo()],
    ['a switch of company', 'switchAccount', () => session.switchAccount('b')],
  ] as const)('%s: the account’s id, and nothing else', async (_, call, act_) => {
    await open(null);
    authApi[call].mockResolvedValue(of('b'));
    await act(act_);
    expect(posted).toEqual([{ account: 'b' }]);
  });

  it('a sign-out: no account', async () => {
    await open();
    authApi.signOut.mockResolvedValue(undefined);
    await act(() => session.signOut());
    expect(posted).toEqual([{ account: null }]);
    expect(assign.mock.calls).toEqual([['/login']]);
  });

  it('another account opened there: this tab starts again at once', async () => {
    await open();
    await otherTabSays({ account: 'b' });
    startedAgain(AGAIN);
  });

  it('signed out there: to the sign-in page, without ending anything more at the API', async () => {
    await open();
    await otherTabSays({ account: null });
    startedAgain('/login');
    expect(authApi.signOut).not.toHaveBeenCalled();
  });

  it('told again on its way out: one departure, and no renewal asked from a page that is leaving', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await otherTabSays({ account: 'b' });
    await otherTabSays({ account: null });
    const renewals = authApi.refreshSession.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
    expect(authApi.refreshSession).toHaveBeenCalledTimes(renewals);
    startedAgain(AGAIN);
  });

  it('the same account, or anything else: nothing', async () => {
    await open();
    for (const data of [{ account: 'a' }, null, 'b', {}, { account: 3 }]) {
      await otherTabSays(data);
    }
    expect(assign).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(KEY)).toEqual(['read under a']);
  });

  it('a tab that held no account — an invitation being read — is left as it is', async () => {
    await open(null);
    await otherTabSays({ account: 'b' });
    expect(assign).not.toHaveBeenCalled();
  });
});

it.each([
  [true, 1],
  [false, 0],
])('a page shown again by the browser (kept whole: %s) is loaded again %i time', async (persisted, times) => {
  await open();
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
  expect(reload).toHaveBeenCalledTimes(times);
});
