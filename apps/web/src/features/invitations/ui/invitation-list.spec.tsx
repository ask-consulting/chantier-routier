import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvitationStatus, type IInvitationListItem } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { manyOf, replyByPage } from '@/test/pages';
import { renderWithProviders } from '@/test/render';
import { InvitationListPage } from './invitation-list-page';
import { InvitationList } from './invitation-table';

/**
 * The invitations screen, driven through its own components.
 *
 * Three properties are worth the setup, and none of them is visible in a class
 * name:
 *
 *   1. **Only a pending invitation gets buttons.** The API answers 409 on
 *      anything else, and the rule is the same shared function on both sides —
 *      but nothing enforces that the *screen* calls it, except this.
 *   2. **Cancelling asks first.** A destructive action one click deep, in a
 *      table of twenty rows, is a support ticket waiting to happen.
 *   3. **"No invitation" and "no result" are different sentences.** Under an
 *      active search, the first one is a lie the reader can act on.
 */

/**
 * The screen asks `auth` what the reader may do, to hide the actions a role
 * cannot perform. Here the answer is always yes: what is under test is the list,
 * not the permission matrix — which has its own tests in `@chantia/shared`.
 */
const reader = vi.hoisted(() => ({ administrator: true }));
vi.mock('@/features/auth', () => ({
  Can: ({ children }: { children: React.ReactNode }) => children,
  usePermission: () => true,
  // An administrator: every profile is offered.
  useIsAdministrator: () => reader.administrator,
}));

const pending: IInvitationListItem = {
  id: 'inv-1',
  userId: 'user-1',
  email: 'karim@exemple.fr',
  firstName: 'Karim',
  lastName: 'Benali',
  status: InvitationStatus.PENDING,
  expiresAt: '2099-01-15T00:00:00.000Z',
  acceptedAt: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  invitedById: 'admin-1',
  invitedByName: 'Abdellatif Ellouze',
};

const accepted: IInvitationListItem = {
  ...pending,
  id: 'inv-2',
  email: 'amina@exemple.fr',
  firstName: 'Amina',
  lastName: 'Cherif',
  status: InvitationStatus.ACCEPTED,
  acceptedAt: '2026-09-02T00:00:00.000Z',
};

let mock: MockAdapter;

function listBody(items: IInvitationListItem[]) {
  return { items, total: items.length, page: 1, limit: 20 };
}

/** Handlers only ever add — the first one registered always wins — so a fresh reply means a fresh mock. */
function mockReply(status: number, body?: unknown): void {
  mock.reset();
  mock.onAny().reply(status, body);
}

beforeEach(() => {
  reader.administrator = true;
  mock = new MockAdapter(apiClient);
  mockReply(200, listBody([pending, accepted]));
  // jsdom 30 ships no <dialog> behaviour; the confirmation needs one to open.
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

describe('InvitationList', () => {
  it('offers the actions on a pending invitation only', () => {
    renderWithProviders(<InvitationList invitations={[pending, accepted]} />);

    // Both shapes are in the DOM — one is hidden by CSS — so each row appears
    // twice. What matters is that Amina, who has accepted, has none.
    expect(screen.getAllByRole('button', { name: /Karim Benali/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Amina Cherif/ })).toBeNull();
  });

  it('shows every invitation, whatever its status', () => {
    renderWithProviders(<InvitationList invitations={[pending, accepted]} />);

    expect(screen.getAllByText('karim@exemple.fr').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Acceptée').length).toBeGreaterThan(0);
    expect(screen.getAllByText('En attente').length).toBeGreaterThan(0);
  });

  it('says who sent each invitation', () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);

    // Once in the table cell, once in the phone card.
    expect(screen.getAllByText(/Abdellatif Ellouze/).length).toBe(2);
  });

  it('falls back to a dash when the admin who invited has left', () => {
    renderWithProviders(
      <InvitationList invitations={[{ ...pending, invitedByName: null }]} />,
    );

    // An empty cell reads as a bug; an invitation outliving its sender does not.
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('resends without asking — a second mail is harmless', async () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);
    mockReply(200, { invitationPath: '/invitation/x', expiresAt: 'x' });

    fireEvent.click(screen.getAllByRole('button', { name: /Renvoyer/ })[0]);

    await waitFor(() => {
      expect(mock.history.post[0]?.url).toMatch(/\/invitations\/inv-1\/resend$/);
    });
  });

  it('asks before cancelling, and says what will happen', async () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer l’invitation/ })[0]);

    // The question names the person and says the account survives — not "are
    // you sure?", which asks nothing. Both card and table render a dialog, so
    // the assertions count rather than expect one.
    expect((await screen.findAllByText(/Karim Benali/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Le compte, lui, reste/).length).toBeGreaterThan(0);
    // Nothing has been sent while the question is on screen.
    expect(mock.history).toHaveLength(0);
  });

  it('cancels only once confirmed', async () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);
    mockReply(204);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer l’invitation/ })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer l’invitation' })[0]);

    await waitFor(() => {
      expect(mock.history.delete[0]?.url).toMatch(/\/invitations\/inv-1$/);
    });
  });

  it('sends nothing when the question is dismissed', async () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer l’invitation de/ })[0]);
    // The dialog element is always in the tree; `open` is what says whether it
    // is on screen. Asserting on its text would pass while it is still showing.
    await waitFor(() =>
      expect([...document.querySelectorAll('dialog')].some((d) => d.open)).toBe(true),
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Annuler' })[0]);

    await waitFor(() =>
      expect([...document.querySelectorAll('dialog')].every((d) => !d.open)).toBe(true),
    );
    expect(mock.history).toHaveLength(0);
  });
});

describe('unlocking the code of an invitation', () => {
  const openQuestion = () => fireEvent.click(screen.getAllByRole('button', { name: 'Débloquer le code de Karim Benali' })[0]);
  const confirm = () => fireEvent.click(screen.getAllByRole('button', { name: 'Débloquer' })[0]);

  it('asks first, then unlocks this invitation, and says so', async () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);
    mockReply(204);

    openQuestion();
    // The code already sent is not brought back: a new one is what they ask for.
    expect((await screen.findAllByText('Karim Benali pourra demander un nouveau code depuis le même lien. C’est possible une fois par jour.')).length).toBeGreaterThan(0);
    expect(mock.history).toHaveLength(0);

    confirm();
    expect(await screen.findByText('Code débloqué')).toBeTruthy();
    expect(mock.history.post.map((request) => request.url)).toEqual(['/invitations/inv-1/reset-code-attempts']);
    expect([...document.querySelectorAll('dialog')].every((dialog) => !dialog.open)).toBe(true);
  });

  it('lets the buttons of a phone card go below one another, each label whole', () => {
    renderWithProviders(<InvitationList invitations={[pending]} />);
    const card = screen.getByRole('listitem');
    const actions = [...card.querySelectorAll('button')].find((button) => button.textContent === 'Débloquer le code')!.parentElement!;
    expect(actions.className.split(' ')).toEqual(expect.arrayContaining(['flex-wrap', 'whitespace-nowrap']));
    // Not in the table: its column would shrink to one icon, and every row grow.
    const inTable = within(screen.getByRole('table')).getAllByRole('button')[0]!.parentElement!;
    expect(inTable.className).toBe('flex items-center gap-1');
  });

  it('is offered to an administrator only, and on a pending invitation only', () => {
    renderWithProviders(<InvitationList invitations={[pending, accepted]} />);
    expect(screen.getAllByRole('button', { name: /Débloquer le code/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Débloquer le code de Amina/ })).toBeNull();
    cleanup();

    reader.administrator = false;
    renderWithProviders(<InvitationList invitations={[pending]} />);
    expect(screen.queryByRole('button', { name: /Débloquer/ })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Renvoyer/ }).length).toBeGreaterThan(0);
  });

  it.each([
    [429, [{ field: 'invitation', code: 'invitations.errors.codeTriesResetToday', message: 'x' }], 'Déjà débloqué il y a moins d’un jour. Réessayez demain.'],
    [429, undefined, 'Le code n’a pas été débloqué. Réessayez.'],
    [403, undefined, 'Seul un administrateur peut débloquer un code.'],
    [404, undefined, 'Cette invitation n’existe plus.'],
    [409, undefined, 'Cette invitation n’est plus en attente : elle a été acceptée, ou elle a expiré.'],
    [500, undefined, 'Le code n’a pas été débloqué. Réessayez.'],
  ])('says a refusal in our words, never the server’s (%i)', async (status, errors, words) => {
    renderWithProviders(<InvitationList invitations={[pending]} />);
    mockReply(status, { statusCode: status, message: 'Server sentence', errors });

    openQuestion();
    confirm();

    expect((await screen.findByRole('alert')).textContent).toBe(words);
    expect(screen.queryByText(/Server sentence/)).toBeNull();
    expect(screen.queryByText('Code débloqué')).toBeNull();
  });
});

describe('InvitationListPage', () => {
  it('lists what the API returns, with the count', async () => {
    renderWithProviders(<InvitationListPage />);

    expect(await screen.findAllByText('karim@exemple.fr')).toHaveLength(2);
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('sends the status filter to the server rather than filtering on screen', async () => {
    renderWithProviders(<InvitationListPage />);
    await screen.findAllByText('karim@exemple.fr');

    fireEvent.change(screen.getByLabelText('Statut'), {
      target: { value: InvitationStatus.ACCEPTED },
    });

    await waitFor(() => {
      const asked = mock.history.get.map((request) => String(request.url));
      expect(asked.some((path) => path.includes(`status=${InvitationStatus.ACCEPTED}`))).toBe(true);
    });
  });

  it('says "no invitation" when there is none, and offers no way out', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(<InvitationListPage />);

    expect(await screen.findByText('Aucune invitation')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Effacer les filtres' })).toBeNull();
  });

  it('says "no result" under an active filter, and offers to clear it', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(<InvitationListPage />);
    await screen.findByText('Aucune invitation');

    fireEvent.change(screen.getByLabelText('Statut'), {
      target: { value: InvitationStatus.EXPIRED },
    });

    expect(await screen.findByText('Aucune invitation ne correspond')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Effacer les filtres' }).length).toBeGreaterThan(0);
  });

  it('reports a failed load instead of showing an empty list', async () => {
    mockReply(500, { message: 'Base injoignable' });
    renderWithProviders(<InvitationListPage />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Base injoignable/)).toBeTruthy();
  });
});

describe('past the first twenty', () => {
  it('shows the twenty-first, with the search kept', async () => {
    const rows = manyOf(21, (n) => ({ ...pending, id: `i-${n}`, email: `n${n}@exemple.fr` }));
    mock.reset();
    replyByPage(mock, '/invitations', () => rows);
    renderWithProviders(<InvitationListPage />);

    expect(await screen.findByText('20 sur 21')).toBeTruthy();
    expect(screen.queryAllByText('n21@exemple.fr')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toBe('/invitations?search=a'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Voir plus' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }));

    expect((await screen.findAllByText('n21@exemple.fr')).length).toBeGreaterThan(0);
    expect(mock.history.get.filter((request) => request.url?.startsWith('/invitations?')).at(-1)?.url).toContain('search=a');
    expect(mock.history.get.filter((request) => request.url?.includes('page=2'))).toHaveLength(1);
    expect(screen.getByText('21 sur 21')).toBeTruthy();
  });
});
