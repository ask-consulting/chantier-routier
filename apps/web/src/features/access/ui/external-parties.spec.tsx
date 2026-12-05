import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalRole, Permission, type IAccessProfile } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { fitsOutsideParty } from '../model/access';
import { ExternalPartiesPage } from './external-parties-page';
import { UsersPage } from './users-page';

vi.mock('@/features/auth', () => ({
  usePermission: () => true,
  useSession: () => ({ user: { id: 'me' } }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const profile = (over: Partial<IAccessProfile>): IAccessProfile => ({
  id: 'p',
  name: 'Profil',
  description: null,
  permissions: [],
  isAdmin: false,
  baseKey: null,
  userCount: 0,
  ...over,
});
const ADMIN = profile({ id: 'admin', name: 'Administrateur', isAdmin: true, permissions: Object.values(Permission) });
const LEAD = profile({ id: 'lead', name: 'Chef de projet', permissions: [Permission.WORKSITE_READ, Permission.BUDGET_READ] });
const READER = profile({ id: 'reader', name: 'Intervenant — lecture', permissions: [Permission.WORKSITE_READ] });

const staff = { id: 'leila', firstName: 'Leila', lastName: 'Trabelsi', email: 'leila@b.tn', role: 'foreman', kind: 'staff', externalRole: null, active: true, hasPassword: true };
const engineer = { id: 'sana', firstName: 'Sana', lastName: 'Mejri', email: 'sana@bet.tn', role: 'worker', kind: 'external', externalRole: 'engineer', active: true, hasPassword: false };

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  api.onGet(/\/users\?/).reply(200, { items: [staff, engineer], total: 2, page: 1, limit: 2 });
  api.onGet('/user-accesses').reply(200, [
    { userId: 'sana', accesses: [{ profileId: 'reader', allWorksites: false, worksiteIds: ['rr'] }] },
  ]);
  api.onGet(/\/worksites\?/).reply(200, {
    items: [
      { id: 'rr', name: 'Route RR 117', code: 'RR' },
      { id: 'villa', name: 'Villa R+1', code: 'V' },
    ],
    total: 2,
    page: 1,
    limit: 2,
  });
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

const ENGINEER_PROFILE = profile({
  id: 'moe',
  name: "Maître d'œuvre",
  permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN],
});

describe('fitsOutsideParty', () => {
  it('keeps the profiles within the boundary only — no role known, the strictest', () => {
    expect([ADMIN, LEAD, READER, ENGINEER_PROFILE].filter((p) => fitsOutsideParty(p)).map((p) => p.id)).toEqual(['reader']);
    expect(fitsOutsideParty(profile({ permissions: [] }))).toBe(false);
  });

  it('offers each role what it may hold (#167): the engineer the measurements, a laboratory not', () => {
    const offered = (role: ExternalRole) => [ADMIN, LEAD, READER, ENGINEER_PROFILE].filter((p) => fitsOutsideParty(p, role)).map((p) => p.id);
    expect(offered(ExternalRole.ENGINEER)).toEqual(['reader', 'moe']);
    expect(offered(ExternalRole.LABORATORY)).toEqual(['reader']);
    expect(offered(ExternalRole.OWNER)).toEqual(['reader']);
  });
});

describe('ExternalPartiesPage', () => {
  it('lists the outside parties — as what, on which worksites — and not the company’s own', async () => {
    api.onGet('/access-profiles').reply(200, [ADMIN, LEAD, READER]);
    renderWithProviders(<ExternalPartiesPage />);

    expect(await screen.findByText('Sana Mejri')).toBeTruthy();
    expect(screen.getByText("Maître d'œuvre ou bureau d'études")).toBeTruthy();
    expect(screen.getByText('Route RR 117')).toBeTruthy();
    expect(screen.getByText('Invitation en attente')).toBeTruthy();
    expect(screen.queryByText('Leila Trabelsi')).toBeNull();
  });

  it('invites one on the worksites ticked, with a profile that fits', async () => {
    api.onGet('/access-profiles').reply(200, [ADMIN, LEAD, READER]);
    api.onPost('/users').reply(201, { user: { ...engineer, firstName: 'Karim', lastName: 'Labo' }, invitationPath: '/invitation/xyz', expiresAt: '2026-12-11' });
    renderWithProviders(<ExternalPartiesPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Inviter un intervenant' }));
    const dialog = screen.getByRole('dialog');
    // Only the profile that fits is offered: not the administrator's, not one with money.
    const options = within(await within(dialog).findByLabelText('Profil')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['Intervenant — lecture']);

    fireEvent.change(within(dialog).getByLabelText('Prénom'), { target: { value: 'Karim' } });
    fireEvent.change(within(dialog).getByLabelText('Nom'), { target: { value: 'Labo' } });
    fireEvent.change(within(dialog).getByLabelText('Adresse e-mail'), { target: { value: 'labo@lab.tn' } });
    fireEvent.change(within(dialog).getByLabelText('Rôle'), { target: { value: 'laboratory' } });
    expect((within(dialog).getByRole('button', { name: 'Inviter un intervenant' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText('Villa R+1'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inviter un intervenant' }));

    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]?.data as string)).toEqual({
      email: 'labo@lab.tn',
      firstName: 'Karim',
      lastName: 'Labo',
      externalRole: 'laboratory',
      accesses: [{ profileId: 'reader', allWorksites: false, worksiteIds: ['villa'] }],
    });
    expect(await screen.findByText(/\/invitation\/xyz/)).toBeTruthy();
  });

  it('offers each role only the profiles it may hold, and drops a choice the new role cannot take (#167)', async () => {
    api.onGet('/access-profiles').reply(200, [ADMIN, LEAD, READER, ENGINEER_PROFILE]);
    renderWithProviders(<ExternalPartiesPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Inviter un intervenant' }));
    const dialog = screen.getByRole('dialog');
    const offered = () => within(within(dialog).getByLabelText('Profil')).getAllByRole('option').map((option) => option.textContent);
    const select = await within(dialog).findByLabelText('Profil');

    // The engineer: the reader's profile, and the one that signs.
    fireEvent.change(within(dialog).getByLabelText('Rôle'), { target: { value: 'engineer' } });
    expect(offered()).toEqual(['Intervenant — lecture', "Maître d'œuvre"]);
    fireEvent.change(select, { target: { value: 'moe' } });
    expect((select as HTMLSelectElement).value).toBe('moe');

    // A laboratory: the signing profile is no longer offered, nor kept as chosen.
    fireEvent.change(within(dialog).getByLabelText('Rôle'), { target: { value: 'laboratory' } });
    expect(offered()).toEqual(['Intervenant — lecture']);
    expect((within(dialog).getByLabelText('Profil') as HTMLSelectElement).value).toBe('reader');
  });

  it('offers to create the reader profile when none fits yet', async () => {
    api.onGet('/access-profiles').reply(200, [ADMIN, LEAD]);
    api.onPost('/access-profiles').reply(201, READER);
    renderWithProviders(<ExternalPartiesPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Inviter un intervenant' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Créer le profil « Intervenant — lecture »' }));

    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]?.data as string)).toMatchObject({ permissions: [Permission.WORKSITE_READ] });
  });

  it('says when the address already has an account elsewhere', async () => {
    api.onGet('/access-profiles').reply(200, [READER]);
    api.onPost('/users').reply(409, { message: 'taken' });
    renderWithProviders(<ExternalPartiesPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Inviter un intervenant' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByLabelText('Profil');
    fireEvent.change(within(dialog).getByLabelText('Prénom'), { target: { value: 'A' } });
    fireEvent.change(within(dialog).getByLabelText('Nom'), { target: { value: 'B' } });
    fireEvent.change(within(dialog).getByLabelText('Adresse e-mail'), { target: { value: 'a@b.tn' } });
    fireEvent.click(within(dialog).getByLabelText('Route RR 117'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Inviter un intervenant' }));

    expect(await within(dialog).findByText(/déjà un compte dans Chantia/)).toBeTruthy();
  });
});

describe('UsersPage', () => {
  it('lists the company’s own accounts only', async () => {
    api.onGet('/access-profiles').reply(200, [ADMIN, LEAD, READER]);
    renderWithProviders(<UsersPage />);

    expect(await screen.findByText('Leila Trabelsi')).toBeTruthy();
    expect(screen.queryByText('Sana Mejri')).toBeNull();
  });
});
