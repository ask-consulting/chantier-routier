import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANGE_PASSWORD_ERRORS } from '@chantia/shared';
import { apiClient, authClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { SessionProvider, useSession } from '../model/session-provider';
import { RequireSession } from './require-session';
import { ChangePasswordPage } from './change-password-page';
import { LoginForm } from './login-form';

const asked = { notice: null as string | null };
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace }),
  useSearchParams: () => new URLSearchParams(asked.notice === null ? '' : `notice=${asked.notice}`),
}));

const SESSION = { accessToken: 'access-1', expiresIn: 300, user: { id: 'u-1', firstName: 'Amel' }, currency: 'TND' };
const assign = vi.fn();
let api: MockAdapter;
let auth: MockAdapter;

beforeEach(() => {
  asked.notice = null;
  assign.mockClear();
  replace.mockClear();
  vi.stubGlobal('location', { ...window.location, assign });
  api = new MockAdapter(apiClient);
  auth = new MockAdapter(authClient);
  auth.onPost('refresh').reply(200, SESSION);
  auth.onPost('logout').reply(204);
});
afterEach(() => {
  api.restore();
  auth.restore();
  cleanup();
  vi.unstubAllGlobals();
});

/** The page under the real session provider and the real HTTP clients: nothing of the session is stubbed. */
async function open() {
  renderWithProviders(
    <SessionProvider>
      <ChangePasswordPage />
    </SessionProvider>,
  );
  await waitFor(() => expect(auth.history.post.filter((request) => request.url === 'refresh')).toHaveLength(1));
}

function fill(current: string, next: string, confirmation = next) {
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Confirmez le nouveau mot de passe'), { target: { value: confirmation } });
  fireEvent.click(screen.getByRole('button', { name: 'Changer le mot de passe et me déconnecter partout' }));
}

describe('changing one’s password', () => {
  it('says before that every device will be signed out — this one too', async () => {
    await open();
    expect(screen.getByText(/déconnecte tous vos appareils, celui-ci compris/)).toBeTruthy();
  });

  it('after the 204, signs out the ordinary way — and the sign-in screen says why', async () => {
    api.onPost('/auth/change-password').reply(204);
    await open();
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');

    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
    expect(JSON.parse(api.history.post[0]!.data)).toEqual({ currentPassword: 'Ancien-mot-2026', newPassword: 'Nouveau-mot-2027!' });
    // The ordinary sign-out: the refresh cookie names the session, no access token goes.
    const logout = auth.history.post.find((request) => request.url === 'logout');
    expect(logout?.headers?.Authorization).toBeUndefined();
    // Change first, then the sign-out: never the other way round.
    expect(auth.history.post.map((request) => request.url)).toEqual(['refresh', 'logout']);
  });

  it('says a wrong current password as such — no renewal, no sign-out', async () => {
    api.onPost('/auth/change-password').reply(400, { statusCode: 400, message: 'x', errors: [{ field: 'currentPassword', code: CHANGE_PASSWORD_ERRORS.currentPasswordWrong, message: 'x' }] });
    await open();
    fill('faux', 'Nouveau-mot-2027!');

    expect(await screen.findByText('Mot de passe actuel incorrect.')).toBeTruthy();
    expect(auth.history.post.map((request) => request.url)).toEqual(['refresh']);
    expect(assign).not.toHaveBeenCalled();
  });

  it('takes a 401 for what it is — the session over — and ends it here, with nothing said of a password', async () => {
    api.onPost('/auth/change-password').reply(401, { statusCode: 401, message: 'x' });
    await open();
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');

    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText('Mot de passe actuel incorrect.')).toBeNull();
  });

  it('is sent as a POST form: should the script not run, nothing typed goes into the address', async () => {
    await open();
    const form = screen.getByRole('button', { name: 'Changer le mot de passe et me déconnecter partout' }).closest('form')!;
    expect(form.getAttribute('method')).toBe('post');
  });

  it('back from a sleep, renews the token first — then changes the password, never meeting a 401', async () => {
    const order: string[] = [];
    auth.reset();
    auth.onPost('refresh').reply(() => {
      order.push('refresh');
      return [200, SESSION];
    });
    auth.onPost('logout').reply(204);
    api.onPost('/auth/change-password').reply(() => {
      order.push('change-password');
      return [204];
    });
    await open();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // Six minutes asleep: the five-minute access token is gone, no timer fired.
      vi.setSystemTime(Date.now() + 6 * 60_000);
      fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
    } finally {
      vi.useRealTimers();
    }
    expect(order).toEqual(['refresh', 'refresh', 'change-password']);
  });

  it('has its own words for too many tries, for a rule the API names, and for two different new passwords', async () => {
    api
      .onPost('/auth/change-password')
      .replyOnce(429, { statusCode: 429, message: 'x' })
      .onPost('/auth/change-password')
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'newPassword', code: 'form.errors.password.common', message: 'x' }] });
    await open();

    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    expect(await screen.findByText('Trop de tentatives. Réessayez dans un quart d’heure.')).toBeTruthy();

    fill('Ancien-mot-2026', 'Motdepasse1!');
    expect(await screen.findByText(/trop courant/)).toBeTruthy();

    fill('Ancien-mot-2026', 'Nouveau-mot-2027!', 'Nouveau-mot-2028!');
    expect(await screen.findByText('Les deux nouveaux mots de passe ne sont pas identiques.')).toBeTruthy();
    expect(api.history.post).toHaveLength(2);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('leaving, while the API ends every session', () => {
  /** The page behind the guard every page has: a session ended here sends to /login at once. */
  async function openGuarded() {
    renderWithProviders(
      <SessionProvider>
        <RequireSession>
          <ChangePasswordPage />
        </RequireSession>
      </SessionProvider>,
    );
    await screen.findByLabelText('Mot de passe actuel');
  }
  /** Another request of the page, after the API ended the session: 401, and the renewal refused. */
  const concurrent401 = async () => {
    api.onGet('/me/access').reply(401, { statusCode: 401, message: 'x' });
    // The first handler registered wins: the renewal's answer is replaced, not added.
    auth.reset();
    auth.onPost('refresh').reply(401, { statusCode: 401, message: 'x' });
    auth.onPost('logout').reply(204);
    await apiClient.get('/me/access').catch(() => undefined);
    // Whatever the session does next is rendered, and the guard has had its say.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  it('a request refused while the 204 is on its way does not end the session as expired — the sign-out says the password changed', async () => {
    let answer: (value: [number]) => void = () => undefined;
    api.onPost('/auth/change-password').reply(() => new Promise((resolve) => (answer = resolve)));
    await openGuarded();
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    await waitFor(() => expect(api.history.post).toHaveLength(1));

    await concurrent401();
    expect(auth.history.post.filter((request) => request.url === 'refresh')).toHaveLength(1);
    // Still the page: the guard did not send to /login as for an expired session.
    expect(screen.getByLabelText('Mot de passe actuel')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();

    answer([204]);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
    expect(assign).toHaveBeenCalledTimes(1);
    // The way out with its notice came first: anything the guard does after is the page leaving.
    for (const order of replace.mock.invocationCallOrder) {
      expect(order).toBeGreaterThan(assign.mock.invocationCallOrder[0]!);
    }
  });

  it.each([
    ['no answer at all', null],
    ['a fault on the way', 502],
    ['an answer too late', 408],
  ])('with %s, signs out all the same — and says the change could not be confirmed', async (_, status) => {
    const asked = api.onPost('/auth/change-password');
    if (status === null) {
      asked.networkError();
    } else {
      asked.reply(status, {});
    }
    await open();
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordUnsure'));
  });

  it.each([
    ['no network', null],
    ['the server down', 503],
  ])('the token run out and %s: nothing is sent, the person stays signed in and is told why', async (_, status) => {
    await open();
    const renewal = auth.onPost('refresh');
    if (status === null) {
      renewal.networkError();
    } else {
      renewal.reply(status, {});
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 6 * 60_000);
      fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
      expect(await screen.findByText('Le serveur ne répond pas. Réessayez dans un moment.')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
    expect(api.history.post).toHaveLength(0);
    expect(auth.history.post.some((request) => request.url === 'logout')).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('after a refusal, the session is the ordinary one again: a renewal refused later ends it as usual', async () => {
    api.onPost('/auth/change-password').reply(400, { statusCode: 400, message: 'x', errors: [{ field: 'currentPassword', code: CHANGE_PASSWORD_ERRORS.currentPasswordWrong, message: 'x' }] });
    await openGuarded();
    fill('faux', 'Nouveau-mot-2027!');
    await screen.findByText('Mot de passe actuel incorrect.');

    await concurrent401();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
  });
});

describe('one change at a time', () => {
  let probe: ReturnType<typeof useSession> | null = null;
  function Probe() {
    probe = useSession();
    return null;
  }

  it('sends one change for two submits in the same instant — never a second one meeting a revoked session', async () => {
    let answer: (value: [number]) => void = () => undefined;
    api.onPost('/auth/change-password').reply(() => new Promise((resolve) => (answer = resolve)));
    await open();
    fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'Ancien-mot-2026' } });
    fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'Nouveau-mot-2027!' } });
    fireEvent.change(screen.getByLabelText('Confirmez le nouveau mot de passe'), { target: { value: 'Nouveau-mot-2027!' } });
    const form = screen.getByRole('button', { name: 'Changer le mot de passe et me déconnecter partout' }).closest('form')!;
    // Two submits before any render.
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => expect(api.history.post).toHaveLength(1));
    answer([204]);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
    expect(api.history.post).toHaveLength(1);
  });

  it('opens no other company while leaving — and the change still ends as a sign-out', async () => {
    let answer: (value: [number]) => void = () => undefined;
    api.onPost('/auth/change-password').reply(() => new Promise((resolve) => (answer = resolve)));
    renderWithProviders(
      <SessionProvider>
        <Probe />
        <ChangePasswordPage />
      </SessionProvider>,
    );
    await screen.findByLabelText('Mot de passe actuel');
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    await waitFor(() => expect(api.history.post).toHaveLength(1));

    await act(() => probe!.switchAccount('account-b'));
    expect(auth.history.post.some((request) => request.url === 'switch')).toBe(false);

    answer([204]);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('changes nothing while the company is being switched — the request would land under the next account', async () => {
    let switched: (value: [number, object]) => void = () => undefined;
    auth.onPost('switch').reply(() => new Promise((resolve) => (switched = resolve)));
    api.onPost('/auth/change-password').reply(204);
    renderWithProviders(
      <SessionProvider>
        <Probe />
        <ChangePasswordPage />
      </SessionProvider>,
    );
    await screen.findByLabelText('Mot de passe actuel');
    void probe!.switchAccount('account-b');
    await waitFor(() => expect(auth.history.post.some((request) => request.url === 'switch')).toBe(true));

    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.post.filter((request) => request.url === '/auth/change-password')).toHaveLength(0);

    await act(async () => switched([200, { accessToken: 'b', expiresIn: 300, user: { id: 'b' }, currency: 'TND' }]));
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('a switch refused lets a password change through again', async () => {
    auth.onPost('switch').reply(404, { statusCode: 404, message: 'x' });
    api.onPost('/auth/change-password').reply(204);
    renderWithProviders(
      <SessionProvider>
        <Probe />
        <ChangePasswordPage />
      </SessionProvider>,
    );
    await screen.findByLabelText('Mot de passe actuel');
    await act(() => probe!.switchAccount('account-b').catch(() => undefined));

    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
  });

  it('takes back only its own leave: a refusal of an old change does not lift a leave started since', async () => {
    renderWithProviders(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(probe).not.toBeNull());
    const first = probe!.leave()!;
    expect(probe!.leave()).toBeNull();
    probe!.stay(first);
    const second = probe!.leave()!;
    probe!.stay(first);
    // The second leave stands: a switch still opens nothing.
    await act(() => probe!.switchAccount('account-b'));
    expect(auth.history.post.some((request) => request.url === 'switch')).toBe(false);
    probe!.stay(second);
  });
});

describe('the sign-in screen after a sign-out', () => {
  it('says the password changed — and nothing for a word it does not know', async () => {
    asked.notice = 'passwordChanged';
    renderWithProviders(
      <SessionProvider>
        <LoginForm />
      </SessionProvider>,
    );
    expect(await screen.findByText('Mot de passe changé. Connectez-vous avec le nouveau.')).toBeTruthy();
    cleanup();

    asked.notice = '<b>autre</b>';
    renderWithProviders(
      <SessionProvider>
        <LoginForm />
      </SessionProvider>,
    );
    await screen.findByRole('heading');
    // Nothing said: the application's confirmation region, empty, is the only one there.
    expect(screen.queryAllByRole('status').map((region) => region.textContent).join('')).toBe('');
  });
});
