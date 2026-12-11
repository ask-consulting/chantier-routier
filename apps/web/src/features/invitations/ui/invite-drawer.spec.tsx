import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import ar from '../../../../messages/ar.json';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { InviteDrawer } from './invite-drawer';

/** An administrator: every profile is offered. */
/** Whether the inviter is an administrator: by default yes, every profile is offered. */
let administrator = true;
vi.mock('@/features/auth', () => ({ useIsAdministrator: () => administrator }));

/**
 * Creating an invitation, and the one thing that must not be lost on the way.
 *
 * The API hands the link over **exactly once** — only its hash is stored. So the
 * dialog's second state is not a nicety: it is the only moment that link exists,
 * and closing straight after "sent" would throw away the copy an admin needs
 * when the mail bounces or lands in spam.
 */

const issued = {
  user: {
    id: 'user-9',
    email: 'karim@exemple.fr',
    firstName: 'Karim',
    lastName: 'Benali',
    role: UserRole.WORKER,
  },
  invitationPath: '/invitation/jeton-en-clair',
  expiresAt: '2026-09-09T00:00:00.000Z',
};

let mock: MockAdapter;

/** Handlers only ever add — the first one registered always wins — so a fresh reply means a fresh mock. */
const PROFILES = [
  { id: 'admin', name: 'Administrateur', isAdmin: true, baseKey: 'admin', permissions: [], description: null, userCount: 1 },
  // The old base « Ouvrier », still in a company made before #693: never offered — and first here, so the default would take it.
  { id: 'ouvrier', name: 'Ouvrier', isAdmin: false, baseKey: 'worker', permissions: ['worksite:read'], description: null, userCount: 3 },
  { id: 'chef', name: 'Chef de chantier', isAdmin: false, baseKey: 'foreman', permissions: ['worksite:read'], description: null, userCount: 2 },
  { id: 'sec', name: 'Secrétaire', isAdmin: false, baseKey: null, permissions: [], description: null, userCount: 0 },
  // The project lead's: changes the company (workers, clients…).
  { id: 'lead', name: 'Chef de projet', isAdmin: false, baseKey: 'site_manager', permissions: ['worker:manage'], description: null, userCount: 1 },
];
function mockReply(status: number, body?: unknown): void {
  mock.reset();
  mock.onGet('/access-profiles').reply(200, PROFILES);
  mock.onGet(/\/worksites/).reply(200, {
    items: [
      { id: 'rr', name: 'Route RR 117' },
      { id: 'villa', name: 'Villa R+1' },
    ],
    total: 2,
    page: 1,
    limit: 2,
  });
  mock.onAny().reply(status, body);
}

/** The form waits for the profiles: the first that is not the administrator's is chosen. */
async function fill(): Promise<void> {
  await waitFor(() => expect((screen.getByLabelText('Profil') as HTMLSelectElement).value).toBe('chef'));
  // A foreman works on worksites: one must be chosen.
  fireEvent.click(await screen.findByLabelText('Route RR 117'));
  fireEvent.change(screen.getByLabelText('Email'), {
    target: { value: 'karim@exemple.fr' },
  });
  fireEvent.change(screen.getByLabelText('Prénom'), { target: { value: 'Karim' } });
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Benali' } });
}

beforeEach(() => {
  mock = new MockAdapter(apiClient);
  mockReply(200, issued);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  mock.restore();
  cleanup();
});

describe('InviteDrawer', () => {
  it('cannot be sent while a required field is empty', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);

    const submit = screen.getByRole('button', { name: 'Envoyer l’invitation' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    await fill();
    expect(submit.disabled).toBe(false);
  });

  it('creates the account through POST /users, trimmed', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: '  karim@exemple.fr  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));

    await waitFor(() => {
      const request = mock.history.post[0];
      expect(request?.url).toMatch(/\/users$/);
      expect(JSON.parse(request?.data as string)).toEqual({
        email: 'karim@exemple.fr',
        firstName: 'Karim',
        lastName: 'Benali',
        // The first profile that is not the administrator's, on no worksite yet;
        // the role is the one it was made from.
        role: UserRole.FOREMAN,
        locale: 'fr',
        accesses: [{ profileId: 'chef', allWorksites: false, worksiteIds: ['rr'] }],
      });
    });
  });

  it('gives the person a profile on the worksites chosen, or on all', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.change(screen.getByLabelText('Profil'), { target: { value: 'sec' } });
    fireEvent.click(await screen.findByLabelText('Villa R+1'));
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toMatchObject({
      role: UserRole.WORKER,
      accesses: [{ profileId: 'sec', allWorksites: false, worksiteIds: ['rr', 'villa'] }],
    });

    mock.resetHistory();
    fireEvent.click(screen.getByRole('button', { name: 'Terminé' }));
  });

  it('makes an administrator only when the administrator’s profile is chosen, on every worksite', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.change(screen.getByLabelText('Profil'), { target: { value: 'admin' } });
    fireEvent.click(screen.getByLabelText('Tous les chantiers, y compris ceux à venir'));
    expect(screen.queryByLabelText('Villa R+1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toMatchObject({
      role: UserRole.ADMIN,
      accesses: [{ profileId: 'admin', allWorksites: true, worksiteIds: [] }],
    });
  });

  it('offers a non-administrator neither the administrator’s profile nor one that changes the company', async () => {
    administrator = false;
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();

    const offered = Array.from((screen.getByLabelText('Profil') as HTMLSelectElement).options).map((option) => option.value);
    expect(offered).toEqual(['chef', 'sec']);
    administrator = true;
  });

  it('the invitation’s language follows the screen’s by default — Arabic on an Arabic screen — and stays changeable', async () => {
    render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <InviteDrawer open onClose={() => {}} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    const language = (await screen.findByLabelText(ar.invitations.locale)) as HTMLSelectElement;
    expect(language.value).toBe('ar');
    fireEvent.change(language, { target: { value: 'fr' } });
    expect(language.value).toBe('fr');
  });

  it('on a French screen, French', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    expect(((await screen.findByLabelText('Langue')) as HTMLSelectElement).value).toBe('fr');
  });

  it('a profile chosen and no longer offered — the inviter no longer an administrator — goes back to the first offered', async () => {
    const view = renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.change(screen.getByLabelText('Profil'), { target: { value: 'admin' } });
    expect((screen.getByLabelText('Profil') as HTMLSelectElement).value).toBe('admin');
    administrator = false;
    view.rerender(<InviteDrawer open onClose={() => {}} />);
    // What is sent, not what the select shows: a select draws its first option for a value it lacks.
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string)).toMatchObject({ role: UserRole.FOREMAN, accesses: [{ profileId: 'chef' }] });
    administrator = true;
  });

  it('never offers the old base « Ouvrier », to an administrator or anybody else', async () => {
    for (const asAdministrator of [true, false]) {
      administrator = asAdministrator;
      renderWithProviders(<InviteDrawer open onClose={() => {}} />);
      await fill();
      const offered = Array.from((screen.getByLabelText('Profil') as HTMLSelectElement).options).map((option) => option.value);
      expect(offered).not.toContain('ouvrier');
      cleanup();
    }
    administrator = true;
  });

  it('a role with no base profile refused (400 roleWithoutProfile): « choose a profile », never « a field is wrong »', async () => {
    mockReply(400, {
      statusCode: 400,
      message: 'This role has no base profile: give the account a profile',
      errors: [{ field: 'accesses', code: 'access.errors.roleWithoutProfile', message: 'x' }],
    });
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));
    expect(await screen.findByText('Choisissez un profil pour ce compte.')).toBeTruthy();
    expect(screen.queryByText('Vérifiez les champs : l’un d’eux n’est pas accepté.')).toBeNull();
  });

  it('will not invite somebody to work on worksites without one', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.click(screen.getByLabelText('Route RR 117'));
    const send = screen.getByRole('button', { name: 'Envoyer l’invitation' }) as HTMLButtonElement;

    expect(send.disabled).toBe(true);
    expect(screen.getByText(/cochez-en au moins un/)).toBeTruthy();
    // A profile about the company alone needs none.
    fireEvent.change(screen.getByLabelText('Profil'), { target: { value: 'sec' } });
    expect(send.disabled).toBe(false);
  });

  it('shows the link afterwards, because the API hands it over only once', async () => {
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));

    expect(await screen.findByText(/jeton-en-clair/)).toBeTruthy();
    expect(screen.getByText(/Affiché une seule fois/)).toBeTruthy();
    // The form is gone: there is nothing left to fill in.
    expect(screen.queryByLabelText('Prénom')).toBeNull();
  });

  it('copies the link to the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));
    await screen.findByText(/jeton-en-clair/);

    fireEvent.click(screen.getByRole('button', { name: 'Copier le lien' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/invitation/jeton-en-clair')));
    expect(await screen.findByRole('button', { name: 'Copié' })).toBeTruthy();
  });

  it('says the address is taken rather than "something went wrong"', async () => {
    mockReply(409, { message: 'Email already used' });
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();

    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));

    expect(await screen.findByText('Cette adresse est déjà utilisée par un compte.')).toBeTruthy();
    // The form is still there, filled in: the address is one edit away.
    expect((screen.getByLabelText('Prénom') as HTMLInputElement).value).toBe('Karim');
  });

  it('clears the refusal as soon as a field changes', async () => {
    mockReply(409, { message: 'Email already used' });
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));
    await screen.findByText('Cette adresse est déjà utilisée par un compte.');

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'autre@exemple.fr' } });

    await waitFor(() =>
      expect(screen.queryByText('Cette adresse est déjà utilisée par un compte.')).toBeNull(),
    );
  });

  it('reports an unexpected failure without pretending it was the address', async () => {
    mockReply(500, { message: 'boom' });
    renderWithProviders(<InviteDrawer open onClose={() => {}} />);
    await fill();

    fireEvent.click(screen.getByRole('button', { name: 'Envoyer l’invitation' }));

    expect(await screen.findByText('L’invitation n’a pas pu être créée.')).toBeTruthy();
  });
});
