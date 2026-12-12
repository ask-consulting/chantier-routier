import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { heldAccount } from '@/shared/offline/device-store';
import * as SecureStore from 'expo-secure-store';
import MockAdapter from 'axios-mock-adapter';
import { AppState, Text } from 'react-native';
import { apiClient, sessionClient , NetworkError } from '@/shared/api/http-client';
import { currentAccessToken } from '@/shared/api/session';
import * as SplashScreen from 'expo-splash-screen';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider, useSession, type SessionStatus } from './session-provider';
import { CompanySwitcher } from './ui/company-switcher';
import { useSplashUntilKnown } from './use-splash-until-known';
import { signInError , SignInScreen } from './ui/sign-in-screen';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { ApiError } from '@chantia/shared';
import { goOffline, goOnline } from '@/test/network';

jest.mock('expo-splash-screen', () => ({ hideAsync: jest.fn(async () => undefined), preventAutoHideAsync: jest.fn(async () => true) }));

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const opened = (n: number) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresIn: 300, user: ME, currency: 'TND' });

// The app's own clients, created when their module loaded: each is mocked,
// with one set of answers for both.
let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

/** What the session says, on screen. */
function Probe() {
  const { status, user, ended } = useSession();
  return <Text testID="probe">{`${status}|${user?.firstName ?? ''}|${ended ?? ''}`}</Text>;
}

const probe = () => screen.getByTestId('probe').props.children as string;

/** Tells whoever listens from here on that the app is back in the foreground. */
function backInForeground(): () => void {
  const listening = jest.mocked(AppState.addEventListener).mock.calls;
  const before = listening.length;
  return () => listening.slice(before).forEach(([, listener]) => listener('active'));
}

describe('the session on this phone', () => {
  it('starts signed out when nothing is stored, and asks the API nothing', async () => {
    await render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-out||'));
    expect(api.history.post).toHaveLength(0);
    expect(renewals.history.post).toHaveLength(0);
  });

  it('restores a stored session at start-up: renewed, then who it is', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`, { refreshToken: 'refresh-0' }).reply(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply((config) => (config.headers?.Authorization === 'Bearer access-1' ? [200, ME] : [401, {}]));

    await render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );

    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
  });

  it('goes back to signing in when the API ends the session — and says so, once', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).replyOnce(200, ME);
    const ended = jest.fn();
    await render(
      <SessionProvider onEnded={ended}>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));

    // Revoked meanwhile: the next request gets a 401, and the renewal is refused.
    api.onGet(`${BASE}/worksites`).reply(401, {});
    renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
    await expect(apiClient.get('/worksites')).rejects.toBeInstanceOf(ApiError);

    await waitFor(() => expect(probe()).toBe('signed-out||expired'));
    expect(ended).toHaveBeenCalledWith('expired', 'u1');
    expect(mockStore.size).toBe(0);
  });
});

describe('one end per session', () => {
  it('tells the end once — « expired » kept — when a refused session is then signed out', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).replyOnce(200, ME);
    const ended = jest.fn();
    function Leaver() {
      const { signOut } = useSession();
      return <Text onPress={() => void signOut()}>Partir</Text>;
    }
    await render(
      <SessionProvider onEnded={ended}>
        <Probe />
        <Leaver />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));

    api.onGet(`${BASE}/worksites`).reply(401, {});
    renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
    await expect(apiClient.get('/worksites')).rejects.toBeInstanceOf(ApiError);
    await fireEvent.press(screen.getByText('Partir'));

    await waitFor(() => expect(probe()).toBe('signed-out||expired'));
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith('expired', 'u1');
  });
});

describe('a phone that starts offline (#173)', () => {
  it('stays signed in under the last known name, and asks who it is again back in the foreground', async () => {
    let onChange: ((state: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener as (state: string) => void;
      return { remove: jest.fn() } as never;
    });
    mockStore.set('chantia.session.refresh', 'refresh-0');
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    renewals.onPost(`${BASE}/auth/refresh`).networkErrorOnce();
    await render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
    // Nothing of the session was dropped.
    expect(JSON.parse(mockStore.get('chantia.session.refresh')!)).toMatchObject({ refreshToken: 'refresh-0' });

    // Back online, back in the foreground: renewed, and asked again.
    renewals.onPost(`${BASE}/auth/refresh`).reply(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, { ...ME, firstName: 'Amal' });
    onChange?.('active');
    await waitFor(() => expect(probe()).toBe('signed-in|Amal|'));
  });

  it('the session found unreadable by the last reading of the start: signed out, and it stays so', async () => {
    mockStore.set('chantia.session.refresh', JSON.stringify({ refreshToken: 'refresh-0', accountId: 'u1' }));
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    renewals.onPost(`${BASE}/auth/refresh`).networkError();
    const read = jest.mocked(SecureStore.getItemAsync);
    const stored = read.getMockImplementation()!;
    // Readable until the renewal got no answer and the session was found kept.
    let readings = 0;
    read.mockImplementation(async (key) => {
      if (key === 'chantia.session.refresh' && ++readings > 3) {
        throw new Error('Keystore invalidated');
      }
      return stored(key);
    });
    try {
      await render(
        <SessionProvider>
          <Probe />
        </SessionProvider>,
      );
      await waitFor(() => expect(readings).toBe(5));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(probe()).toBe('signed-out||expired');
      expect(heldAccount()).toBeNull();
    } finally {
      read.mockImplementation(stored);
    }
  });

  it('keeps the person signed in when who-am-I gets no answer after a renewal that worked', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    renewals.onPost(`${BASE}/auth/refresh`).reply(200, opened(1));
    api.onGet(`${BASE}/auth/me`).networkError();
    await render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
  });
});

describe('whose session the phone keeps', () => {
  const SFAX = { ...ME, id: 'u2', firstName: 'Amel (Sfax)' };
  const start = () =>
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );

  it('killed in the middle of a switch, started again offline: nothing of the account before is opened', async () => {
    mockStore.set('chantia.session.refresh', JSON.stringify({ refreshToken: 'refresh-5', accountId: 'u2' }));
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    renewals.onPost(`${BASE}/auth/refresh`).networkError();
    await start();
    await waitFor(() => expect(probe()).toBe('signed-in||'));
    expect(heldAccount()).toBeNull();
  });

  it('the same, online: never the account before, even while who-am-I is out — then the next one', async () => {
    mockStore.set('chantia.session.refresh', JSON.stringify({ refreshToken: 'refresh-5', accountId: 'u2' }));
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    renewals.onPost(`${BASE}/auth/refresh`, { refreshToken: 'refresh-5' }).reply(200, { ...opened(6), user: SFAX });
    let answer: () => void = () => undefined;
    api.onGet(`${BASE}/auth/me`).reply(() => new Promise((resolve) => (answer = () => resolve([200, SFAX]))));
    await start();
    await waitFor(() => expect(probe()).toBe('signed-in||'));
    expect(heldAccount()).toBeNull();
    await act(async () => answer());
    await waitFor(() => expect(probe()).toBe('signed-in|Amel (Sfax)|'));
    expect(heldAccount()).toBe('u2');
  });

  it('its own name kept: shown offline, as before', async () => {
    mockStore.set('chantia.session.refresh', JSON.stringify({ refreshToken: 'refresh-5', accountId: 'u1' }));
    mockStore.set('chantia.session.me', JSON.stringify(ME));
    renewals.onPost(`${BASE}/auth/refresh`).networkError();
    await start();
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
    expect(heldAccount()).toBe('u1');
  });
});

describe('a sign-out the person chose', () => {
  it('is said as such — never « your session ended » — even when the API refused the session meanwhile', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    function Leaver() {
      const { signOut } = useSession();
      return <Text onPress={() => void signOut()}>Partir</Text>;
    }
    await render(
      <SessionProvider>
        <Probe />
        <Leaver />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));

    // The token ran out; signing out renews first — and the API refuses.
    jest.useFakeTimers({ now: Date.now() + 600_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval'] });
    renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
    await fireEvent.press(screen.getByText('Partir'));

    await waitFor(() => expect(probe()).toBe('signed-out||'));
    jest.useRealTimers();
  });
});

describe('signing in', () => {
  async function onSignIn() {
    await render(
      <SessionProvider>
        <I18nProvider accountLocale={null} known>
          <SignInScreen />
        </I18nProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-out||'));
  }

  it('opens the session with the account’s address and password', async () => {
    api.onPost(`${BASE}/auth/login`, { email: 'amel@b.tn', password: 'Mot-De-Passe-42!' }).reply(200, opened(1));
    await onSignIn();

    await fireEvent.changeText(screen.getByLabelText('Adresse e-mail'), '  amel@b.tn ');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'Mot-De-Passe-42!');
    await fireEvent.press(screen.getByText('Se connecter'));

    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
    expect(currentAccessToken()).toBe('access-1');
    expect(JSON.parse(mockStore.get('chantia.session.refresh')!)).toEqual({ refreshToken: 'refresh-1', accountId: 'u1' });
    // No token sent with the sign-in itself.
    expect(api.history.post[0]?.headers?.Authorization).toBeUndefined();
  });

  it('says a wrong password plainly, clears it, and ends no session', async () => {
    api.onPost(`${BASE}/auth/login`).reply(401, { message: 'Invalid credentials' });
    await onSignIn();

    await fireEvent.changeText(screen.getByLabelText('Adresse e-mail'), 'amel@b.tn');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'faux');
    await fireEvent.press(screen.getByText('Se connecter'));

    expect(await screen.findByText('Adresse ou mot de passe incorrect.')).toBeTruthy();
    expect(screen.getByLabelText('Mot de passe').props.value).toBe('');
    // A 401 on signing in is an answer, not a session to renew or to end.
    expect(renewals.history.post).toHaveLength(0);
    expect(probe()).toBe('signed-out||');
  });

  it('opens the public demonstration through the API', async () => {
    api.onPost(`${BASE}/auth/demo`).reply(200, opened(2));
    await onSignIn();

    await fireEvent.press(screen.getByText('Découvrir la démonstration'));

    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
    expect(currentAccessToken()).toBe('access-2');
  });

  it('words every failure, never with what was typed', () => {
    expect(signInError(new ApiError(429, 'x'))).toBe('apiErrors.tooMany');
    expect(signInError(new ApiError(404, 'x'))).toBe('signIn.demoUnavailable');
    expect(signInError(new NetworkError(true))).toBe('apiErrors.timeout');
    expect(signInError(new NetworkError(false))).toBe('apiErrors.network');
    expect(signInError(new Error('Mot-De-Passe-42!'))).toBe('signIn.failed');
  });
});

describe('the splash screen', () => {
  it('stays while the stored session is being known, and goes once it is', async () => {
    const hide = SplashScreen.hideAsync as jest.Mock;
    hide.mockClear();
    function Splash({ status }: { status: SessionStatus }) {
      useSplashUntilKnown(status);
      return null;
    }
    const view = await render(<Splash status="loading" />);
    expect(hide).not.toHaveBeenCalled();

    await view.rerender(<Splash status="signed-in" />);
    expect(hide).toHaveBeenCalledTimes(1);
  });
});

describe('my companies and the switch (PR3)', () => {
  const ACCOUNTS = [
    { accountId: 'a1', organizationId: 'o1', organizationName: 'Ellouze Construction', role: 'foreman', externalRole: null, current: true },
    { accountId: 'a2', organizationId: 'o2', organizationName: 'Sfax Travaux', role: 'site_manager', externalRole: null, current: false },
  ];

  async function signedInWith(queries: QueryClient, accounts: unknown[] = ACCOUNTS) {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    api.onGet(`${BASE}/auth/accounts`).reply(200, accounts);
    const clear = () => queries.clear();
    await render(
      <QueryClientProvider client={queries}>
        <SessionProvider onEnded={clear} onSwitched={clear}>
          <Probe />
          <I18nProvider accountLocale={null} known>
            <CompanySwitcher />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
  }

  it('lists the companies, the current one marked — and switches: new tokens, the cache emptied', async () => {
    const queries = new QueryClient();
    await signedInWith(queries);
    expect(await screen.findByLabelText('Ellouze Construction, entreprise actuelle')).toBeTruthy();
    queries.setQueryData(['worksites'], [{ id: 'w-of-o1' }]);
    renewals.onPost(`${BASE}/auth/switch`, { refreshToken: 'refresh-1', accountId: 'a2' }).reply((config) =>
      config.headers?.Authorization === 'Bearer access-1' ? [200, { ...opened(5), user: { ...ME, firstName: 'Amel (Sfax)' } }] : [401, {}],
    );

    await fireEvent.press(screen.getByLabelText('Passer à Sfax Travaux'));

    await waitFor(() => expect(probe()).toBe('signed-in|Amel (Sfax)|'));
    expect(JSON.parse(mockStore.get('chantia.session.refresh')!)).toEqual({ refreshToken: 'refresh-5', accountId: 'u1' });
    expect(currentAccessToken()).toBe('access-5');
    // Nothing of the first company is left in the cache.
    expect(queries.getQueryData(['worksites'])).toBeUndefined();
  });

  it('no account held while the switch is out: an answer then is kept for no one', async () => {
    const queries = new QueryClient();
    await signedInWith(queries);
    await waitFor(() => expect(heldAccount()).toBe(ME.id));
    let answer: (value: [number, unknown]) => void = () => undefined;
    renewals.onPost(`${BASE}/auth/switch`).reply(() => new Promise((resolve) => (answer = resolve)));
    await fireEvent.press(await screen.findByLabelText('Passer à Sfax Travaux'));
    expect(heldAccount()).toBeNull();
    await act(async () => answer([200, { ...opened(5), user: { ...ME, id: 'u2', firstName: 'Amel (Sfax)' } }]));
    await waitFor(() => expect(heldAccount()).toBe('u2'));
  });

  const NEXT = { ...ME, id: 'u2', firstName: 'Amel (Sfax)' };

  it('the next company on screen at once, the old name still being erased — which never takes the new one away', async () => {
    const store = jest.requireMock('expo-secure-store') as { deleteItemAsync: jest.Mock; setItemAsync: jest.Mock };
    await signedInWith(new QueryClient());
    await waitFor(() => expect(mockStore.get('chantia.session.me')).toContain('Ben Salah'));
    renewals.onPost(`${BASE}/auth/switch`).reply(200, { ...opened(5), user: NEXT });
    let erase: () => void = () => undefined;
    store.deleteItemAsync.mockImplementationOnce(
      (key: string) =>
        new Promise<void>((resolve) => {
          erase = () => {
            mockStore.delete(key);
            resolve();
          };
        }),
    );

    await fireEvent.press(await screen.findByLabelText('Passer à Sfax Travaux'));
    await waitFor(() => expect(probe()).toBe('signed-in|Amel (Sfax)|'));
    await act(async () => erase());
    await waitFor(() => expect(mockStore.get('chantia.session.me')).toContain('u2'));
  });

  it.each(['answered after it', 'answered while it is out'])('who-am-I asked before the switch, %s: the account left never comes back', async (when) => {
    const foreground = backInForeground();
    await signedInWith(new QueryClient());
    await screen.findByLabelText('Passer à Sfax Travaux');
    let answer: () => void = () => undefined;
    api.onGet(`${BASE}/auth/me`).reply(() => new Promise((resolve) => (answer = () => resolve([200, ME]))));
    const asked = api.history.get.filter((call) => call.url === '/auth/me').length;
    await act(async () => foreground());
    await waitFor(() => expect(api.history.get.filter((call) => call.url === '/auth/me')).toHaveLength(asked + 1));
    let move: () => void = () => undefined;
    renewals.onPost(`${BASE}/auth/switch`).reply(() => new Promise((resolve) => (move = () => resolve([200, { ...opened(5), user: NEXT }]))));
    await fireEvent.press(screen.getByLabelText('Passer à Sfax Travaux'));
    await waitFor(() => expect(renewals.history.post.some((call) => call.url === '/auth/switch')).toBe(true));
    const late = () =>
      act(async () => {
        answer();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    if (when === 'answered while it is out') {
      await late();
      expect(heldAccount()).toBeNull();
    }
    await act(async () => move());
    await waitFor(() => expect(probe()).toBe('signed-in|Amel (Sfax)|'));
    await late();
    expect(probe()).toBe('signed-in|Amel (Sfax)|');
    expect(heldAccount()).toBe('u2');
    expect(mockStore.get('chantia.session.me')).toContain('u2');
  });

  it('shows nothing to choose for a person with one company', async () => {
    const queries = new QueryClient();
    await signedInWith(queries, [ACCOUNTS[0]]);
    await waitFor(() => expect(api.history.get.some((call) => call.url === '/auth/accounts')).toBe(true));
    expect(screen.queryByText('Mes entreprises')).toBeNull();
  });

  it('stops waiting when the switch is refused because the account is being left', async () => {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    api.onGet(`${BASE}/auth/accounts`).reply(200, ACCOUNTS);
    let answer: () => void = () => undefined;
    function Leave() {
      const { signOutAfter } = useSession();
      return <Text onPress={() => void signOutAfter(() => new Promise<void>((resolve) => (answer = resolve)))}>leave</Text>;
    }
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider>
          <Leave />
          <I18nProvider accountLocale={null} known>
            <CompanySwitcher />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    const other = await screen.findByLabelText('Passer à Sfax Travaux');
    await fireEvent.press(screen.getByText('leave'));
    await fireEvent.press(other);

    await waitFor(() => expect(screen.getByLabelText('Passer à Sfax Travaux').props.accessibilityState.busy).toBe(false));
    expect(renewals.history.post.filter((call) => call.url?.endsWith('/auth/switch'))).toHaveLength(0);
    renewals.onPost(`${BASE}/auth/logout/session`).reply(204);
    answer();
  });

  it('known to be offline: says the switch needs the network — nothing asked, nothing written, the sends go on', async () => {
    const events: string[] = [];
    await signedInLeaving(events);
    const before = mockStore.get('chantia.session.refresh');
    const target = await screen.findByLabelText('Passer à Sfax Travaux');
    await act(async () => goOffline());
    await fireEvent.press(target);
    expect(await screen.findByText('Pas de réseau : le changement d’entreprise se fait en ligne.')).toBeTruthy();
    expect([events, mockStore.get('chantia.session.refresh')]).toEqual([[], before]);
    expect(renewals.history.post.filter((call) => call.url === '/auth/switch')).toHaveLength(0);
    await act(async () => goOnline());
    expect(screen.queryByText(/^Pas de réseau/)).toBeNull();
  });

  it('says a failed switch, and keeps the session as it was', async () => {
    const queries = new QueryClient();
    await signedInWith(queries);
    await screen.findByLabelText('Passer à Sfax Travaux');
    renewals.onPost(`${BASE}/auth/switch`).reply(404, {});

    await fireEvent.press(screen.getByLabelText('Passer à Sfax Travaux'));

    expect(await screen.findByText('Le changement d’entreprise a échoué. Réessayez.')).toBeTruthy();
    expect(currentAccessToken()).toBe('access-1');
    expect(JSON.parse(mockStore.get('chantia.session.refresh')!)).toEqual({ refreshToken: 'refresh-1', accountId: 'u1' });
  });

  it('switches with a token about to run out — renewed first, never waiting on itself (real clients)', async () => {
    const queries = new QueryClient();
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    api.onGet(`${BASE}/auth/accounts`).reply(200, ACCOUNTS);
    await render(
      <QueryClientProvider client={queries}>
        <SessionProvider>
          <Probe />
          <I18nProvider accountLocale={null} known>
            <CompanySwitcher />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await screen.findByLabelText('Passer à Sfax Travaux');
    // Four minutes and a half later: the token has less than a minute left.
    jest.useFakeTimers({ now: Date.now() + 270_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'setInterval'] });
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(2));
    renewals.onPost(`${BASE}/auth/switch`).reply((config) =>
      config.headers?.Authorization === 'Bearer access-2' ? [200, opened(5)] : [401, {}],
    );
    api.onGet(`${BASE}/worksites`).reply((config) => [200, { auth: config.headers?.Authorization }]);

    await fireEvent.press(screen.getByLabelText('Passer à Sfax Travaux'));

    await waitFor(() => expect(currentAccessToken()).toBe('access-5'));
    // Nothing left waiting: the next request goes, with the new session.
    await expect(apiClient.get('/worksites')).resolves.toMatchObject({ data: { auth: 'Bearer access-5' } });
    jest.useRealTimers();
  });

  it('a switch refused with a 401: its token was replaced already, the session is over (real clients)', async () => {
    const queries = new QueryClient();
    await signedInWith(queries);
    await screen.findByLabelText('Passer à Sfax Travaux');
    renewals.onPost(`${BASE}/auth/switch`).reply(401, {});
    await fireEvent.press(screen.getByLabelText('Passer à Sfax Travaux'));

    await waitFor(() => expect(probe()).toBe('signed-out||expired'));
    expect(mockStore.size).toBe(0);
    expect(renewals.history.post.filter((call) => call.url === '/auth/refresh')).toHaveLength(1);
  });

  it('says a switch is under way, so that signing out waits for it', async () => {
    const queries = new QueryClient();
    function Switching() {
      return <Text testID="switching">{String(useSession().switching)}</Text>;
    }
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    api.onGet(`${BASE}/auth/accounts`).reply(200, ACCOUNTS);
    let answer: () => void = () => undefined;
    renewals.onPost(`${BASE}/auth/switch`).reply(() => new Promise((resolve) => (answer = () => resolve([200, opened(5)]))));
    await render(
      <QueryClientProvider client={queries}>
        <SessionProvider>
          <Switching />
          <I18nProvider accountLocale={null} known>
            <CompanySwitcher />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await fireEvent.press(await screen.findByLabelText('Passer à Sfax Travaux'));

    await waitFor(() => expect(screen.getByTestId('switching').props.children).toBe('true'));
    answer();
    await waitFor(() => expect(screen.getByTestId('switching').props.children).toBe('false'));
  });

  async function signedInLeaving(events: string[]) {
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    api.onGet(`${BASE}/auth/accounts`).reply(200, ACCOUNTS);
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider onLeaving={(what) => events.push(`leaving:${what}`)} onStayed={() => events.push('stayed')}>
          <Probe />
          <I18nProvider accountLocale={null} known>
            <CompanySwitcher />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
  }

  it('says the account is being left before the switch is asked of the API', async () => {
    const events: string[] = [];
    await signedInLeaving(events);
    renewals.onPost(`${BASE}/auth/switch`).reply(() => {
      events.push('POST /auth/switch');
      return [200, opened(5)];
    });

    await fireEvent.press(await screen.findByLabelText('Passer à Sfax Travaux'));

    await waitFor(() => expect(currentAccessToken()).toBe('access-5'));
    expect(events).toEqual(['leaving:switch', 'POST /auth/switch']);
  });

  it('says the account stays when the switch fails', async () => {
    const events: string[] = [];
    await signedInLeaving(events);
    renewals.onPost(`${BASE}/auth/switch`).reply(() => {
      events.push('POST /auth/switch');
      return [404, {}];
    });

    await fireEvent.press(await screen.findByLabelText('Passer à Sfax Travaux'));

    expect(await screen.findByText('Le changement d’entreprise a échoué. Réessayez.')).toBeTruthy();
    expect(events).toEqual(['leaving:switch', 'POST /auth/switch', 'stayed']);
  });

  it('signing out of a switch without an answer: the account left is held for no one, its sends stay stopped', async () => {
    const onStayed = jest.fn();
    function Leaver() {
      const { signOut, switchAccount, switchWaiting } = useSession();
      return (
        <>
          <Text testID="waiting">{String(switchWaiting)}</Text>
          <Text onPress={() => void switchAccount('a2').catch(() => undefined)}>Changer</Text>
          <Text onPress={() => void signOut()}>Sortir</Text>
        </>
      );
    }
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    renewals.onPost(`${BASE}/auth/switch`).networkError();
    let answer: () => void = () => undefined;
    renewals.onPost(`${BASE}/auth/logout/session`).reply(() => new Promise((resolve) => (answer = () => resolve([204]))));
    await render(
      <SessionProvider onStayed={onStayed}>
        <Probe />
        <Leaver />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
    await fireEvent.press(screen.getByText('Changer'));
    await waitFor(() => expect(screen.getByTestId('waiting').props.children).toBe('true'));
    await fireEvent.press(screen.getByText('Sortir'));
    await waitFor(() => expect(renewals.history.post.some((call) => call.url === '/auth/logout/session')).toBe(true));
    expect([heldAccount(), onStayed.mock.calls.length]).toEqual([null, 0]);
    await act(async () => answer());
    await waitFor(() => expect(probe()).toBe('signed-out||'));
  });

  it('who-am-I answered while signing out: the account left is held for no one', async () => {
    const foreground = backInForeground();
    function SignOut() {
      const { signOut } = useSession();
      return <Text onPress={() => void signOut()}>Sortir</Text>;
    }
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).replyOnce(200, ME);
    let out: () => void = () => undefined;
    renewals.onPost(`${BASE}/auth/logout/session`).reply(() => new Promise((resolve) => (out = () => resolve([204]))));
    await render(
      <SessionProvider>
        <Probe />
        <SignOut />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));
    let answer: () => void = () => undefined;
    api.onGet(`${BASE}/auth/me`).reply(() => new Promise((resolve) => (answer = () => resolve([200, ME]))));
    await act(async () => foreground());
    await waitFor(() => expect(api.history.get).toHaveLength(2));
    await fireEvent.press(screen.getByText('Sortir'));
    await waitFor(() => expect(renewals.history.post.some((call) => call.url === '/auth/logout/session')).toBe(true));
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(heldAccount()).toBeNull();
    await act(async () => out());
    await waitFor(() => expect(probe()).toBe('signed-out||'));
    expect(mockStore.has('chantia.session.me')).toBe(false);
  });

  it('says the account is being left before signing out', async () => {
    const events: string[] = [];
    function SignOut() {
      const { signOut } = useSession();
      return <Text onPress={() => void signOut()}>Sortir</Text>;
    }
    mockStore.set('chantia.session.refresh', 'refresh-0');
    renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, opened(1));
    api.onGet(`${BASE}/auth/me`).reply(200, ME);
    renewals.onPost(`${BASE}/auth/logout/session`).reply(() => {
      events.push('POST /auth/logout/session');
      return [204];
    });
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider onLeaving={(what) => events.push(`leaving:${what}`)} onStayed={() => events.push('stayed')}>
          <Probe />
          <SignOut />
        </SessionProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(probe()).toBe('signed-in|Amel|'));

    await fireEvent.press(screen.getByText('Sortir'));

    await waitFor(() => expect(probe()).toBe('signed-out||'));
    expect(events).toEqual(['leaving:sign-out', 'POST /auth/logout/session']);
  });

  it('empties the cache when the session ends', async () => {
    const queries = new QueryClient();
    await signedInWith(queries);
    queries.setQueryData(['worksites'], [{ id: 'w-of-o1' }]);
    api.onGet(`${BASE}/worksites`).reply(401, {});
    renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});

    await expect(apiClient.get('/worksites')).rejects.toBeInstanceOf(ApiError);

    await waitFor(() => expect(probe()).toBe('signed-out||expired'));
    expect(queries.getQueryData(['worksites'])).toBeUndefined();
    // No account held once it is over: a late answer is kept for no one.
    expect(heldAccount()).toBeNull();
  });
});

