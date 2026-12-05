import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { Text } from 'react-native';
import { apiClient, sessionClient , NetworkError } from '@/shared/api/http-client';
import { currentAccessToken } from '@/shared/api/session';
import { SessionProvider, useSession } from './session-provider';
import { signInError , SignInScreen } from './ui/sign-in-screen';
import { ApiError } from '@chantia/shared';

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
    expect(ended).toHaveBeenCalledWith('expired');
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
    expect(ended).toHaveBeenCalledWith('expired');
  });
});

describe('signing in', () => {
  async function onSignIn() {
    await render(
      <SessionProvider>
        <SignInScreen />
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
    expect(mockStore.get('chantia.session.refresh')).toBe('refresh-1');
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
    expect(signInError(new ApiError(429, 'x'))).toMatch(/Trop d’essais/);
    expect(signInError(new ApiError(404, 'x'))).toMatch(/démonstration/);
    expect(signInError(new NetworkError(true))).toMatch(/ne répond pas/);
    expect(signInError(new NetworkError(false))).toMatch(/Pas de connexion/);
    expect(signInError(new Error('Mot-De-Passe-42!'))).toBe('La connexion a échoué. Réessayez.');
  });
});
