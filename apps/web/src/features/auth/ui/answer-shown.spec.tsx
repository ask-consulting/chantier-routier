import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiClient } from '@/shared/api/http-client';
import { SLOW_AFTER_MS } from '@/shared/api/session-call';
import { renderWithProviders } from '@/test/render';

const session = vi.hoisted(() => ({
  user: null,
  loading: false,
  signIn: vi.fn(),
  acceptInvitation: vi.fn(),
  acceptInvitationWithExistingAccount: vi.fn(),
  leave: () => 1,
  stay: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../model/session-provider', async (actual) => ({ ...(await actual<object>()), useSession: () => session }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { ChangePasswordPage } from './change-password-page';
import { InvitationForm } from './invitation-form';
import { LoginForm } from './login-form';

/** On a phone the button is below the form's first lines, where its answer is said. */
let api: MockAdapter;
let shown: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  api.onPost('/auth/invitation/preview').reply(200, { firstName: 'Amine', lastName: 'Ben', email: 'amine@example.test', organizationName: 'Essai' });
  api.onPost('/auth/change-password').reply(429);
  shown = vi.spyOn(Element.prototype, 'scrollIntoView');
});
afterEach(() => {
  vi.useRealTimers();
  shown.mockRestore();
  api.restore();
  cleanup();
});

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.submit(screen.getByRole('button', { name }).closest('form')!);

async function signIn() {
  renderWithProviders(<LoginForm />);
  press('Se connecter');
}
async function join(existing: boolean) {
  renderWithProviders(<InvitationForm token="aB3xK9-qZ_7mN2pL5rT8vW1yC4" />);
  await screen.findByText(/Amine/);
  if (existing) {
    fireEvent.click(screen.getByRole('button', { name: /déjà un compte/ }));
  }
  type('Code reçu (6 chiffres)', '123456');
  press(existing ? 'Rejoindre' : 'Activer mon compte');
}
async function changePassword() {
  renderWithProviders(<ChangePasswordPage />);
  type('Mot de passe actuel', 'un-mot');
  press('Changer le mot de passe et me déconnecter partout');
}

describe('what became of the press is brought on screen, the focus on it', () => {
  it.each([
    ['sign-in', signIn, /Le serveur ne répond pas/],
    ['invitation, a new account', () => join(false), /Pas de réponse/],
    ['invitation, with an account', () => join(true), /Pas de réponse/],
    ['password', changePassword, /Trop/],
  ] as const)('%s', async (_what, open, words) => {
    for (const call of [session.signIn, session.acceptInvitation, session.acceptInvitationWithExistingAccount]) {
      call.mockReset().mockRejectedValue(new ApiError(502, 'x'));
    }
    await open();
    await waitFor(() => {
      // With the focus on nothing, the active element is the body — which holds the words as soon as they are drawn.
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement?.textContent).toMatch(words);
    });
    expect(shown).toHaveBeenCalled();
  });

  it.each([
    ['sign-in', signIn],
    ['invitation, a new account', () => join(false)],
    ['invitation, with an account', () => join(true)],
  ] as const)('%s: a slow server is said just above the button pressed', async (_what, open) => {
    for (const call of [session.signIn, session.acceptInvitation, session.acceptInvitationWithExistingAccount]) {
      call.mockReset().mockReturnValue(new Promise(() => undefined));
    }
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();
    await vi.advanceTimersByTimeAsync(SLOW_AFTER_MS);
    const said = await screen.findByText(/Le serveur met du temps/);
    expect(said.nextElementSibling?.getAttribute('type')).toBe('submit');
  });
});
