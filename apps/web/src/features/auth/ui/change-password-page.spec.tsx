import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, authClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { SessionProvider } from '../model/session-provider';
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

  it('after the 204, signs out the ordinary way — the session named — and the sign-in screen says why', async () => {
    api.onPost('/auth/change-password').reply(204);
    await open();
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');

    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordChanged'));
    expect(JSON.parse(api.history.post[0]!.data)).toEqual({ currentPassword: 'Ancien-mot-2026', newPassword: 'Nouveau-mot-2027!' });
    const logout = auth.history.post.find((request) => request.url === 'logout');
    expect(logout?.headers?.Authorization).toBe('Bearer access-1');
    // Change first, then the sign-out: never the other way round.
    expect(auth.history.post.map((request) => request.url)).toEqual(['refresh', 'logout']);
  });

  it('says a wrong current password as such — no renewal, no sign-out', async () => {
    api.onPost('/auth/change-password').reply(401, { statusCode: 401, message: 'x' });
    await open();
    fill('faux', 'Nouveau-mot-2027!');

    expect(await screen.findByText('Mot de passe actuel incorrect.')).toBeTruthy();
    expect(auth.history.post.map((request) => request.url)).toEqual(['refresh']);
    expect(assign).not.toHaveBeenCalled();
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

  it('with no answer at all, signs out all the same — and says the change could not be confirmed', async () => {
    api.onPost('/auth/change-password').networkError();
    await open();
    fill('Ancien-mot-2026', 'Nouveau-mot-2027!');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/login?notice=passwordUnsure'));
  });

  it('after a refusal, the session is the ordinary one again: a renewal refused later ends it as usual', async () => {
    api.onPost('/auth/change-password').reply(401, { statusCode: 401, message: 'x' });
    await openGuarded();
    fill('faux', 'Nouveau-mot-2027!');
    await screen.findByText('Mot de passe actuel incorrect.');

    await concurrent401();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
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
    expect(screen.queryByRole('status')).toBeNull();
  });
});
