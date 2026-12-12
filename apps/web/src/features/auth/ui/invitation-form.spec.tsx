import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ar from '../../../../messages/ar.json';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

vi.mock('../model/session-provider', () => ({ useSession: () => ({ acceptInvitation: vi.fn(), acceptInvitationWithExistingAccount: vi.fn() }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
import { InvitationForm } from './invitation-form';

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  api.onPost('/auth/invitation/preview').reply(200, { firstName: 'Amine', lastName: 'Ben', email: 'amine@example.test', organizationName: 'Essai' });
  api.onPost('/auth/invitation/code').reply(202);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('asking for the code of an invitation', () => {
  it('says the limit, the same words every time: the API never says whether one left, nor does the page', async () => {
    renderWithProviders(<InvitationForm token="aB3xK9-qZ_7mN2pL5rT8vW1yC4" />);
    const SAID = /^Si cette invitation est valide, un code arrive par email, 3 fois par heure au plus\./;
    fireEvent.click(await screen.findByRole('button', { name: 'M’envoyer le code' }));
    const words = (await screen.findByText(SAID)).textContent;
    for (let asked = 2; asked <= 4; asked += 1) {
      fireEvent.click(await screen.findByRole('button', { name: 'Renvoyer un code' }));
      await waitFor(() => expect(api.history.post.filter((call) => call.url === '/auth/invitation/code')).toHaveLength(asked));
      expect((await screen.findByText(SAID)).textContent).toBe(words);
    }
  });

  it('no network: says so, never that a code arrives; asked again, the usual words', async () => {
    api.onPost('/auth/invitation/code').networkError();
    renderWithProviders(<InvitationForm token="aB3xK9-qZ_7mN2pL5rT8vW1yC4" />);
    fireEvent.click(await screen.findByRole('button', { name: 'M’envoyer le code' }));
    expect(await screen.findByText('Pas de connexion. Vérifiez le réseau.')).toBeTruthy();
    expect(screen.queryByText(/un code arrive par email/)).toBeNull();

    api.onPost('/auth/invitation/code').reply(202);
    fireEvent.click(screen.getByRole('button', { name: 'M’envoyer le code' }));
    expect(await screen.findByText(/un code arrive par email/)).toBeTruthy();
    expect(screen.queryByText('Pas de connexion. Vérifiez le réseau.')).toBeNull();
  });

  it('says it in Arabic too', () => {
    expect(ar.invitation.codeSent).toContain('3 مرّات في الساعة على الأكثر');
  });
});
