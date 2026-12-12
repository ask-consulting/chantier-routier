import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor , act } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { Text } from 'react-native';
import { ChangePasswordScreen } from './ui/change-password-screen';
import { SignInScreen } from '@/features/session/ui/sign-in-screen';

/**
 * The password changed, through the real session: the API ended every session,
 * and the phone ends its own as a sign-out the person chose — everything of
 * the account leaves, never as an « expired » session that keeps what it had.
 */
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300, user: ME });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

function SignedIn() {
  const { status } = useSession();
  return status === 'signed-in' ? <ChangePasswordScreen /> : null;
}

async function change(onLeaving: jest.Mock, onEnded: jest.Mock, onStayed?: jest.Mock) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  await render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider onLeaving={onLeaving} onEnded={onEnded} onStayed={onStayed}>
        <I18nProvider accountLocale="fr" known>
          <SignedIn />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await fireEvent.changeText(await screen.findByLabelText('Mot de passe actuel'), 'Ancien#2026x');
  await fireEvent.changeText(screen.getByLabelText('Nouveau mot de passe'), 'Nouveau#2026x');
  await fireEvent.changeText(screen.getByLabelText('Confirmez le nouveau mot de passe'), 'Nouveau#2026x');
  await fireEvent.press(screen.getByText('Changer le mot de passe'));
}

it('once changed, ends the session here as a sign-out: everything of the account leaves', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(204);
  // Every session is revoked at the API: whatever this phone asks next is refused.
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
  const calls: string[] = [];
  const onLeaving = jest.fn((what: string) => void calls.push(`leaving:${what}`));
  const onEnded = jest.fn((reason: string) => void calls.push(`ended:${reason}`));

  await change(onLeaving, onEnded);

  await waitFor(() => expect(onEnded).toHaveBeenCalled());
  expect(calls).toEqual(['leaving:sign-out', 'ended:signed-out']);
  expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1');
  expect(mockStore.has('chantia.session.refresh')).toBe(false);
});

it('a wrong current password leaves the session as it was', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(400, { message: 'x', errors: [{ field: 'currentPassword', code: 'form.errors.currentPasswordWrong' }] });
  const onStayed = jest.fn();
  const onEnded = jest.fn();

  await change(jest.fn(), onEnded, onStayed);

  expect(await screen.findByText('Le mot de passe actuel n’est pas le bon. S’il est déjà changé, essayez de vous connecter avec le nouveau.')).toBeTruthy();
  // Left before the request, given back on its refusal.
  expect(onStayed).toHaveBeenCalledTimes(1);
  expect(onEnded).not.toHaveBeenCalled();
  expect(renewals.history.post.filter((request) => request.url?.endsWith('/auth/refresh'))).toHaveLength(1);
  expect(JSON.parse(mockStore.get('chantia.session.refresh')!)).toEqual({ refreshToken: 'refresh-1', accountId: 'u1' });
});

it('a 401 is the session, not the password: renewed and sent again, then — renewal refused — the session ends, nothing kept', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(401, {});
  renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  const onStayed = jest.fn();
  const onEnded = jest.fn();

  await change(jest.fn(), onEnded, onStayed);

  await waitFor(() => expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1'));
  expect(onStayed).not.toHaveBeenCalled();
  expect(renewals.history.post.filter((request) => request.url?.endsWith('/auth/refresh'))).toHaveLength(2);
  expect(screen.queryByText('Le mot de passe actuel n’est pas le bon. S’il est déjà changé, essayez de vous connecter avec le nouveau.')).toBeNull();
});

it('a 401 again after a renewal: the session is over at the API, ended here — the account never given back', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(401, {});
  renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, { accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 300, user: ME });
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  const onStayed = jest.fn();
  const onEnded = jest.fn();

  await change(jest.fn(), onEnded, onStayed);

  await waitFor(() => expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1'));
  expect(onStayed).not.toHaveBeenCalled();
});

it('a 401 on an access gone stale: renewed, the change sent again, and it goes through', async () => {
  api.onPost(`${BASE}/auth/change-password`).replyOnce(401, {}).onPost(`${BASE}/auth/change-password`).reply(204);
  renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, { accessToken: 'access-2', refreshToken: 'refresh-2', expiresIn: 300, user: ME });
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  const onEnded = jest.fn();

  await change(jest.fn(), onEnded);

  await waitFor(() => expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1'));
  expect(api.history.post.filter((request) => request.url?.endsWith('/auth/change-password'))).toHaveLength(2);
});

it('leaves first: a request refused while the answer is on its way ends it as a sign-out, not as « expired »', async () => {
  // The API revokes everything before it answers; the answer is slow.
  let answer: (value: [number]) => void = () => undefined;
  let revoked = false;
  api.onPost(`${BASE}/auth/change-password`).reply(() => {
    revoked = true;
    return new Promise((resolve) => (answer = resolve));
  });
  api.onGet(`${BASE}/auth/me`).reply(() => (revoked ? [401, {}] : [200, ME]));
  renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  const calls: string[] = [];
  const onLeaving = jest.fn((what: string) => void calls.push(`leaving:${what}`));
  const onEnded = jest.fn((reason: string) => void calls.push(`ended:${reason}`));

  await change(onLeaving, onEnded);
  // Another request meanwhile — the roll call's queue, a screen reading — refused.
  await act(async () => {
    await apiClient.get('/auth/me').catch(() => undefined);
  });
  await act(async () => answer([204]));

  await waitFor(() => expect(onEnded).toHaveBeenCalled());
  expect(calls[0]).toBe('leaving:sign-out');
  expect(onEnded).toHaveBeenCalledTimes(1);
  expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1');
});

it('signs out all the same when the answer is lost: the change may have been made', async () => {
  api.onPost(`${BASE}/auth/change-password`).networkError();
  renewals.onPost(`${BASE}/auth/logout/session`).networkError();
  const onEnded = jest.fn();

  await change(jest.fn(), onEnded);

  await waitFor(() => expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1'));
});

it('a refusal gives the account back: what was stopped goes on', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(429, {});
  const onStayed = jest.fn();
  const onEnded = jest.fn();

  await change(jest.fn(), onEnded, onStayed);

  expect(await screen.findByText('Trop de tentatives. Réessayez dans une minute.')).toBeTruthy();
  expect(onStayed).toHaveBeenCalledTimes(1);
  expect(onEnded).not.toHaveBeenCalled();
});

function Language({ late }: { late: { id: string } }) {
  const { user, meChanged } = useSession();
  return (
    <>
      <Text testID="who">{user?.firstName ?? ''}</Text>
      <Text onPress={() => void meChanged({ ...ME, ...late, firstName: 'Ancien' })}>late</Text>
    </>
  );
}

it('ignores a late answer about another account than the one now shown', async () => {
  const queryClient = new QueryClient();
  await render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <Language late={{ id: 'u-other' }} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByTestId('who').props.children).toBe('Amel'));
  await fireEvent.press(screen.getByText('late'));
  expect(screen.getByTestId('who').props.children).toBe('Amel');
  expect(mockStore.get('chantia.session.me') ?? '').not.toContain('Ancien');
});

it('shows a changed account at once, without waiting for the phone to keep it', async () => {
  const store = jest.requireMock('expo-secure-store') as { setItemAsync: jest.Mock };
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider>
        <Language late={{ id: ME.id }} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(mockStore.get('chantia.session.me')).toContain('Amel'));
  let keep: () => void = () => undefined;
  store.setItemAsync.mockImplementationOnce(() => new Promise<void>((resolve) => (keep = resolve)));
  await fireEvent.press(screen.getByText('late'));
  await waitFor(() => expect(screen.getByTestId('who').props.children).toBe('Ancien'));
  keep();
});

/** The provider alone, as a screen would call it — without the screen's own guard. */
function Twice({ then }: { then?: (session: ReturnType<typeof useSession>) => void }) {
  const session = useSession();
  const post = () => apiClient.post('/auth/change-password', {}).then(() => undefined);
  return (
    <Text
      onPress={() => {
        void session.signOutAfter(post).catch(() => undefined);
        if (then) {
          then(session);
        } else {
          void session.signOutAfter(post).catch(() => undefined);
        }
      }}
    >
      go
    </Text>
  );
}

async function probe(then: ((session: ReturnType<typeof useSession>) => void) | undefined, onEnded: jest.Mock, onStayed: jest.Mock) {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider onEnded={onEnded} onStayed={onStayed}>
        <Twice then={then} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(renewals.history.post.length).toBeGreaterThan(0));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it('sends one change for two presses: a second request, refused, would give back a revoked account', async () => {
  let answer: (value: [number]) => void = () => undefined;
  api
    .onPost(`${BASE}/auth/change-password`)
    .replyOnce(() => new Promise((resolve) => (answer = resolve)))
    .onPost(`${BASE}/auth/change-password`)
    .reply(401, {});
  renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  const onEnded = jest.fn();
  const onStayed = jest.fn();
  await probe(undefined, onEnded, onStayed);

  await fireEvent.press(screen.getByText('go'));
  await act(async () => answer([204]));

  await waitFor(() => expect(onEnded).toHaveBeenCalled());
  expect(api.history.post.filter((request) => request.url?.endsWith('/auth/change-password'))).toHaveLength(1);
  expect(onStayed).not.toHaveBeenCalled();
  expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1');
});

it('goes to no other company while the password is being changed: the change ends those sessions too', async () => {
  let answer: (value: [number]) => void = () => undefined;
  api.onPost(`${BASE}/auth/change-password`).reply(() => new Promise((resolve) => (answer = resolve)));
  renewals.onPost(`${BASE}/auth/switch`).reply(200, { accessToken: 'access-b', refreshToken: 'refresh-b', expiresIn: 300, user: { ...ME, id: 'u1-b' } });
  renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  const onEnded = jest.fn();
  const onStayed = jest.fn();
  await probe((session) => void session.switchAccount('acc-b').catch(() => undefined), onEnded, onStayed);

  await fireEvent.press(screen.getByText('go'));
  await act(async () => answer([204]));

  await waitFor(() => expect(onEnded).toHaveBeenCalled());
  expect(renewals.history.post.filter((request) => request.url?.endsWith('/auth/switch'))).toHaveLength(0);
  expect(onStayed).not.toHaveBeenCalled();
  expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1');
});

function Notice() {
  const { status, notice } = useSession();
  return status === 'signed-in' ? <ChangePasswordScreen /> : notice ? <SignInScreen /> : <Text>none</Text>;
}

async function changeThenRead() {
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          <Notice />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await fireEvent.changeText(await screen.findByLabelText('Mot de passe actuel'), 'Ancien#2026x');
  await fireEvent.changeText(screen.getByLabelText('Nouveau mot de passe'), 'Nouveau#2026x');
  await fireEvent.changeText(screen.getByLabelText('Confirmez le nouveau mot de passe'), 'Nouveau#2026x');
  await fireEvent.press(screen.getByText('Changer le mot de passe'));
}

it('tells the sign-in screen the password changed — or, the answer lost, to try the new one first', async () => {
  api.onPost(`${BASE}/auth/change-password`).replyOnce(204);
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  await changeThenRead();
  expect(await screen.findByText('Mot de passe changé. Connectez-vous avec le nouveau.')).toBeTruthy();
});

it('says « unsure » when the answer is lost', async () => {
  api.onPost(`${BASE}/auth/change-password`).networkError();
  renewals.onPost(`${BASE}/auth/logout/session`).networkError();
  await changeThenRead();
  expect(await screen.findByText('Le changement n’a pas pu être confirmé. Essayez d’abord le nouveau mot de passe, puis l’ancien.')).toBeTruthy();
});

it('a switch refused while leaving says so: whoever asked stops waiting', async () => {
  let answer: (value: [number]) => void = () => undefined;
  api.onPost(`${BASE}/auth/change-password`).reply(() => new Promise((resolve) => (answer = resolve)));
  renewals.onPost(`${BASE}/auth/logout/session`).reply(401, {});
  let switched: boolean | undefined;
  await probe((session) => void session.switchAccount('acc-b').then((done) => (switched = done)), jest.fn(), jest.fn());
  await fireEvent.press(screen.getByText('go'));
  await waitFor(() => expect(switched).toBe(false));
  await act(async () => answer([204]));
});

it('changes nothing while the company is being switched: the request would go under the next account', async () => {
  let answer: (value: [number, object]) => void = () => undefined;
  renewals.onPost(`${BASE}/auth/switch`).reply(() => new Promise((resolve) => (answer = resolve)));
  api.onPost(`${BASE}/auth/change-password`).reply(204);
  let refused = false;
  function SwitchThenChange() {
    const session = useSession();
    return (
      <Text
        onPress={() => {
          void session.switchAccount('acc-b').catch(() => undefined);
          void session.signOutAfter(() => apiClient.post('/auth/change-password', {}).then(() => undefined)).catch(() => (refused = true));
        }}
      >
        go
      </Text>
    );
  }
  const onStayed = jest.fn();
  const onLeaving = jest.fn();
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionProvider onStayed={onStayed} onLeaving={onLeaving}>
        <SwitchThenChange />
      </SessionProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(renewals.history.post.length).toBeGreaterThan(0));
  await fireEvent.press(screen.getByText('go'));

  await waitFor(() => expect(refused).toBe(true));
  expect(api.history.post.filter((request) => request.url?.endsWith('/auth/change-password'))).toHaveLength(0);
  expect(onLeaving).toHaveBeenCalledTimes(1);
  expect(onLeaving).toHaveBeenCalledWith('switch');
  await act(async () => answer([200, { accessToken: 'access-b', refreshToken: 'refresh-b', expiresIn: 300, user: { ...ME, id: 'u1-b' } }]));
});
