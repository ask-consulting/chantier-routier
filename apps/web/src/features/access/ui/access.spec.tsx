import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IAccessProfile } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { filterUsers, NO_FILTERS, scopeSummary, togglePermission } from '../model/access';
import { ProfileEditor } from './profile-editor';
import { ProfilesPage } from './profiles-page';
import { UsersPage } from './users-page';

let granted = new Set<Permission>([Permission.USER_READ, Permission.USER_MANAGE]);
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
  useSession: () => ({ user: { id: 'me' } }),
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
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
const ADMIN = profile({
  id: 'admin',
  name: 'Administrateur',
  isAdmin: true,
  baseKey: 'admin' as IAccessProfile['baseKey'],
  permissions: Object.values(Permission),
  userCount: 1,
});
const SECRETARY = profile({
  id: 'sec',
  name: 'Secrétaire',
  description: 'Les ouvriers et les clients',
  permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE, Permission.CLIENT_READ, Permission.CLIENT_MANAGE],
});
const LEAD = profile({
  id: 'lead',
  name: 'Chef de projet',
  baseKey: 'site_manager' as IAccessProfile['baseKey'],
  permissions: [Permission.WORKSITE_READ],
  userCount: 2,
});

let api: MockAdapter;
beforeEach(() => {
  granted = new Set([Permission.USER_READ, Permission.USER_MANAGE]);
  push.mockReset();
  api = new MockAdapter(apiClient);
  api.onGet('/access-profiles').reply(200, [ADMIN, LEAD, SECRETARY]);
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

describe('helpers', () => {
  it('toggles a permission, and sums a scope up in a line', () => {
    expect([...togglePermission(new Set([Permission.CLIENT_READ]), Permission.CLIENT_READ)]).toEqual([]);
    expect([...togglePermission(new Set(), Permission.CLIENT_READ)]).toEqual([Permission.CLIENT_READ]);
    expect([...togglePermission(new Set([Permission.HSE_READ, Permission.HSE_MANAGE]), Permission.HSE_MANAGE)]).toEqual([Permission.HSE_READ]);
    expect([...togglePermission(new Set([Permission.HSE_REPORT]), Permission.HSE_READ)]).toEqual([Permission.HSE_REPORT, Permission.HSE_READ]);
    const names = new Map([
      ['a', 'Route RR 117'],
      ['b', 'Villa R+1'],
      ['c', 'Hangar'],
    ]);
    expect(scopeSummary(['a', 'b'], names, (n) => `${n} chantiers`)).toBe('Route RR 117, Villa R+1');
    expect(scopeSummary(['a', 'b', 'c'], names, (n) => `${n} chantiers`)).toBe('3 chantiers');
    expect(scopeSummary(['gone'], names, (n) => `${n}`)).toBe('');
  });
});

describe('filterUsers', () => {
  const people = [
    { id: 'a', firstName: 'Hédi', lastName: 'Ben Salah', email: 'hedi@b.tn', active: true },
    { id: 'b', firstName: 'Mouna', lastName: 'Jaziri', email: 'mouna@b.tn', active: false },
  ];
  const accesses = (id: string) =>
    id === 'a' ? [{ profileId: 'lead', allWorksites: false, worksiteIds: ['rr'] }] : [];

  it('keeps active accounts by default, and reads names without accents nor case', () => {
    expect(filterUsers(people, accesses, NO_FILTERS).map((u) => u.id)).toEqual(['a']);
    expect(filterUsers(people, accesses, { ...NO_FILTERS, search: 'HEDI ben' }).map((u) => u.id)).toEqual(['a']);
    expect(filterUsers(people, accesses, { ...NO_FILTERS, state: 'inactive' }).map((u) => u.id)).toEqual(['b']);
    expect(filterUsers(people, accesses, { ...NO_FILTERS, state: 'all', search: 'b.tn' })).toHaveLength(2);
  });

  it('keeps who holds a profile, and who may act on a worksite', () => {
    expect(filterUsers(people, accesses, { ...NO_FILTERS, profileId: 'lead' })).toHaveLength(1);
    expect(filterUsers(people, accesses, { ...NO_FILTERS, worksiteId: 'villa' })).toHaveLength(0);
    expect(filterUsers(people, accesses, { ...NO_FILTERS, worksiteId: 'rr' })).toHaveLength(1);
  });
});

describe('ProfilesPage', () => {
  it('lists the profiles: base or the company’s, what each grants, who holds it', async () => {
    renderWithProviders(<ProfilesPage />);

    expect(await screen.findByRole('heading', { name: 'Secrétaire' })).toBeTruthy();
    expect(screen.getAllByText('Profil de base')).toHaveLength(2);
    expect(screen.getByText("Créé par l'entreprise")).toBeTruthy();
    expect(screen.getByText('Tout, partout')).toBeTruthy();
    expect(screen.getByText('Gérer les ouvriers et leurs tarifs')).toBeTruthy();
    expect(screen.getByText('+ 1 autres')).toBeTruthy();
    // The administrator's is read, not edited, duplicated or deleted.
    expect(screen.getByRole('link', { name: 'Voir' }).getAttribute('href')).toBe('/settings/profiles/admin');
    expect(screen.queryByRole('button', { name: 'Supprimer Administrateur' })).toBeNull();
    expect(
      screen.getAllByRole('link', { name: 'Dupliquer' }).map((link) => link.getAttribute('href')),
    ).toEqual(['/settings/profiles/new?from=lead', '/settings/profiles/new?from=sec']);
  });

  it('deletes a profile nobody holds, after asking', async () => {
    api.onDelete('/access-profiles/sec').reply(204);
    renderWithProviders(<ProfilesPage />);

    expect(((await screen.findByRole('button', { name: 'Supprimer Chef de projet' })) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer Secrétaire' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }));

    await waitFor(() => expect(api.history.delete).toHaveLength(1));
  });

  it('only shows the profiles to whoever may not manage them', async () => {
    granted = new Set([Permission.USER_READ]);
    renderWithProviders(<ProfilesPage />);

    await screen.findByRole('heading', { name: 'Secrétaire' });
    expect(screen.queryByRole('link', { name: 'Nouveau profil' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Dupliquer' })).toBeNull();
  });

  it('says so when the profiles cannot be read', async () => {
    api.onGet('/access-profiles').reply(500);
    renderWithProviders(<ProfilesPage />);
    expect(await screen.findByText('Impossible de charger les accès.')).toBeTruthy();
  });
});

describe('ProfileEditor', () => {
  it('creates a profile from ticked permissions, then goes back to the list', async () => {
    api.onPost('/access-profiles').reply(201, SECRETARY);
    renderWithProviders(<ProfileEditor />);

    expect(screen.getByText("Sur les chantiers qu'on lui confie")).toBeTruthy();
    expect(screen.getByText("Sur toute l'entreprise")).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Nom du profil'), { target: { value: ' Secrétaire ' } });
    fireEvent.click(screen.getByLabelText('Voir les clients'));
    fireEvent.click(screen.getByLabelText('Gérer les clients'));
    fireEvent.click(screen.getByLabelText('Gérer les clients'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/settings/profiles'));
    expect(JSON.parse(api.history.post[0]?.data as string)).toEqual({
      name: 'Secrétaire',
      description: null,
      permissions: [Permission.CLIENT_READ],
    });
  });

  it('changes a profile, and says when its name is taken', async () => {
    api.onGet('/access-profiles/sec').reply(200, SECRETARY);
    api.onPatch('/access-profiles/sec').replyOnce(409, { message: 'taken' }).onPatch('/access-profiles/sec').reply(200, SECRETARY);
    renderWithProviders(<ProfileEditor id="sec" />);

    expect(((await screen.findByLabelText('Gérer les clients')) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('4 permissions · personne n’a ce profil')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Gérer les clients'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    expect(await screen.findByText('Un autre profil porte déjà ce nom.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(JSON.parse(api.history.patch[1]?.data as string).permissions).toEqual([
      Permission.WORKER_READ,
      Permission.WORKER_MANAGE,
      Permission.CLIENT_READ,
    ]);
  });

  const READ = 'Voir les accidents du chantier, avec le nom des blessés et les photos';
  const MANAGE = 'Corriger ou annuler une déclaration, décider et suivre ses suites';
  const ticked = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).checked;

  it('ticks seeing the accidents with managing them, both ways, and says what it shows', () => {
    renderWithProviders(<ProfileEditor />);
    const hint = screen.getByText(/la personne verra le nom des blessés et les photos/);
    expect(screen.getByLabelText(MANAGE).getAttribute('aria-describedby')).toBe(hint.id);

    fireEvent.click(screen.getByLabelText(MANAGE));
    expect([ticked(READ), ticked(MANAGE)]).toEqual([true, true]);
    expect(screen.getByText(/^2 permissions/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(READ));
    expect([ticked(READ), ticked(MANAGE)]).toEqual([false, false]);
    expect(screen.queryByText(/sans pouvoir voir les accidents/)).toBeNull();
  });

  it('says a profile saved before manages without seeing, adds nothing by itself, and explains the refusal', async () => {
    const old = profile({ id: 'old', name: 'Sécurité', permissions: [Permission.HSE_MANAGE] });
    api.onGet('/access-profiles/old').reply(200, old);
    api.onPatch('/access-profiles/old').replyOnce(400, { message: 'invalid', errors: [{ field: 'description', code: 'form.errors.invalid' }] }).onPatch('/access-profiles/old').replyOnce(400, { message: 'invalid', errors: [{ field: 'permissions', code: 'access.errors.manageNeedsRead' }] }).onPatch('/access-profiles/old').reply(200, old);
    renderWithProviders(<ProfileEditor id="old" />);

    expect(await screen.findByText(/sans pouvoir voir les accidents/)).toBeTruthy();
    expect([ticked(READ), ticked(MANAGE)]).toEqual([false, true]);
    // Another refusal keeps its own words.
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    expect(await screen.findByText(/Réessayez/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    await waitFor(() => expect(screen.getAllByText(/sans pouvoir voir les accidents/)).toHaveLength(2));
    expect(screen.queryByText(/Réessayez/)).toBeNull();

    fireEvent.click(screen.getByLabelText(READ));
    expect([ticked(READ), ticked(MANAGE)]).toEqual([true, true]);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le profil' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(JSON.parse(api.history.patch[2]?.data as string).permissions).toEqual([Permission.HSE_MANAGE, Permission.HSE_READ]);
  });

  it('starts a duplicate from another profile, under a new name', async () => {
    api.onGet('/access-profiles/sec').reply(200, SECRETARY);
    renderWithProviders(<ProfileEditor from="sec" />);

    expect(((await screen.findByLabelText('Nom du profil')) as HTMLInputElement).value).toBe('Secrétaire (copie)');
    expect(screen.getByRole('heading', { name: 'Nouveau profil' })).toBeTruthy();
  });

  it('shows the administrator’s profile, locked', async () => {
    api.onGet('/access-profiles/admin').reply(200, ADMIN);
    renderWithProviders(<ProfileEditor id="admin" />);

    expect(await screen.findByText(/ne se modifie pas/)).toBeTruthy();
    const box = screen.getByLabelText('Gérer les comptes et les profils') as HTMLInputElement;
    expect(box.checked && box.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Enregistrer le profil' })).toBeNull();
  });

  it('says a profile does not exist', async () => {
    api.onGet('/access-profiles/x').reply(404);
    renderWithProviders(<ProfileEditor id="x" />);
    expect(await screen.findByText('Profil introuvable')).toBeTruthy();
  });
});

describe('UsersPage', () => {
  beforeEach(() => {
    api.onGet(/\/users\?/).reply(200, {
      items: [
        { id: 'me', firstName: 'Abdellatif', lastName: 'E.', email: 'me@b.tn', role: 'admin', active: true },
        { id: 'leila', firstName: 'Leila', lastName: 'Trabelsi', email: 'leila@b.tn', role: 'foreman', active: true },
        { id: 'sami', firstName: 'Sami', lastName: 'Gharbi', email: 'sami@b.tn', role: 'worker', active: true },
        { id: 'old', firstName: 'Ancien', lastName: 'Compte', email: 'old@b.tn', role: 'worker', active: false },
      ],
      total: 4,
      page: 1,
      limit: 4,
    });
    api.onGet(/\/worksites\?/).reply(200, {
      items: [
        { id: 'rr', name: 'Route RR 117', code: 'RR' },
        { id: 'villa', name: 'Villa R+1', code: 'V' },
      ],
      total: 2,
      page: 1,
      limit: 2,
    });
    api.onGet('/user-accesses').reply(200, [
      { userId: 'me', accesses: [{ profileId: 'admin', allWorksites: true, worksiteIds: [] }] },
      { userId: 'leila', accesses: [{ profileId: 'sec', allWorksites: false, worksiteIds: ['rr', 'villa'] }] },
    ]);
  });

  it('lists everybody with their accesses — never offering to edit one’s own', async () => {
    renderWithProviders(<UsersPage />);

    expect(await screen.findByText('Leila Trabelsi')).toBeTruthy();
    // The span of her access, not the option of the profile filter.
    expect(screen.getByText('Secrétaire', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText(/Route RR 117, Villa R\+1/)).toBeTruthy();
    expect(screen.getByText(/Tous les chantiers/)).toBeTruthy();
    expect(screen.getByText('Aucun accès')).toBeTruthy();
    expect(screen.getByText("C'est vous")).toBeTruthy();
    // Leila and Sami: not me, and the inactive account is hidden until asked for.
    expect(screen.getAllByRole('button', { name: 'Modifier les accès' })).toHaveLength(2);
    expect(screen.queryByText('Ancien Compte')).toBeNull();

    fireEvent.change(screen.getByLabelText('État'), { target: { value: 'all' } });
    expect(screen.getByText('Ancien Compte')).toBeTruthy();
    expect(screen.getByText('Désactivé')).toBeTruthy();
    // Never on one's own account: deactivate Leila and Sami, reactivate the old one.
    expect(screen.getAllByRole('button', { name: 'Désactiver' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Réactiver' })).toHaveLength(1);
  });

  it('draws every filter’s label, so the four boxes line up', async () => {
    renderWithProviders(<UsersPage />);
    const bar = await screen.findByRole('search');
    for (const name of ['Rechercher', 'État', 'Profil', 'Chantier']) {
      const label = within(bar).getByText(name, { selector: 'label' });
      expect(label.className).not.toMatch(/sr-only/);
    }
    expect(bar.className).toMatch(/items-end/);
  });

  it('filters by name, profile and worksite — an access to every worksite covers each one', async () => {
    renderWithProviders(<UsersPage />);
    await screen.findByText('Leila Trabelsi');

    fireEvent.change(screen.getByLabelText('Rechercher'), { target: { value: 'trab' } });
    expect(screen.queryByText('Sami Gharbi')).toBeNull();
    expect(screen.getByText('Leila Trabelsi')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Rechercher'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Chantier'), { target: { value: 'villa' } });
    expect(screen.getByText('Leila Trabelsi')).toBeTruthy();
    expect(screen.getByText('Abdellatif E.')).toBeTruthy();
    expect(screen.queryByText('Sami Gharbi')).toBeNull();

    fireEvent.change(screen.getByLabelText('Profil'), { target: { value: 'admin' } });
    expect(screen.queryByText('Leila Trabelsi')).toBeNull();

    fireEvent.change(screen.getByLabelText('Profil'), { target: { value: 'lead' } });
    expect(screen.getByText(/Aucun compte ne correspond/)).toBeTruthy();
  });

  it('deactivates an account after saying what it does, then reloads the list', async () => {
    api.onPatch('/users/sami').reply(200, {});
    renderWithProviders(<UsersPage />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Désactiver' }))[1]!);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/perd l'accès tout de suite/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Désactiver' }));

    await waitFor(() => expect(api.history.patch).toHaveLength(1));
    expect(JSON.parse(api.history.patch[0]?.data as string)).toEqual({ active: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.history.get.filter((call) => call.url?.startsWith('/users?')).length).toBeGreaterThan(1);
  });

  it('reactivates an account, and says when the last administrator cannot go', async () => {
    api.onPatch('/users/old').reply(200, {});
    api.onPatch('/users/leila').reply(409, { message: 'last admin' });
    renderWithProviders(<UsersPage />);
    await screen.findByText('Leila Trabelsi');

    fireEvent.change(screen.getByLabelText('État'), { target: { value: 'inactive' } });
    fireEvent.click(screen.getByRole('button', { name: 'Réactiver' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Réactiver' }));
    await waitFor(() => expect(api.history.patch).toHaveLength(1));
    expect(JSON.parse(api.history.patch[0]?.data as string)).toEqual({ active: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.change(screen.getByLabelText('État'), { target: { value: 'active' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Désactiver' })[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désactiver' }));
    expect(await screen.findByText(/dernier administrateur actif/)).toBeTruthy();
  });

  it('says when only an administrator may do it', async () => {
    api.onPatch('/users/leila').reply(403, { message: 'administrators only' });
    renderWithProviders(<UsersPage />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Désactiver' }))[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Désactiver' }));
    expect(await screen.findByText(/Seul un administrateur/)).toBeTruthy();
  });

  it('sets someone’s accesses: a profile on a list of worksites, another on all', async () => {
    api.onPut('/users/leila/accesses').reply(204);
    renderWithProviders(<UsersPage />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Modifier les accès' }))[0]!);
    const dialog = screen.getByRole('dialog');
    expect((within(dialog).getByLabelText('Villa R+1') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByLabelText('Villa R+1'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ajouter un autre accès' }));
    const second = within(dialog).getByRole('group', { name: 'Accès 2' });
    fireEvent.change(within(second).getByLabelText('Profil'), { target: { value: 'lead' } });
    fireEvent.click(within(second).getByLabelText('Tous les chantiers, y compris ceux à venir'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]?.data as string)).toEqual({
      accesses: [
        { profileId: 'sec', allWorksites: false, worksiteIds: ['rr'] },
        { profileId: 'lead', allWorksites: true, worksiteIds: [] },
      ],
    });
  });

  it('says why a company profile cannot go on a list of worksites (400 companyWideProfile)', async () => {
    api.onPut('/users/leila/accesses').reply(400, {
      statusCode: 400,
      message: 'x',
      errors: [{ field: 'accesses', code: 'access.errors.companyWideProfile', message: 'x' }],
    });
    renderWithProviders(<UsersPage />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Modifier les accès' }))[0]!);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText(/il se donne sur tous les chantiers, pas sur une liste/)).toBeTruthy();
    expect(screen.queryByText(/n’ont pas pu être enregistrés|n'ont pas pu être enregistrés/)).toBeNull();
  });

  it('will not save an access that works on worksites but covers none', async () => {
    renderWithProviders(<UsersPage />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Modifier les accès' }))[0]!);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ajouter un autre accès' }));
    const second = within(dialog).getByRole('group', { name: 'Accès 2' });
    fireEvent.change(within(second).getByLabelText('Profil'), { target: { value: 'lead' } });

    expect(within(second).getByText(/cochez-en au moins un/)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('warns about an account left with no access, and the last administrator', async () => {
    api.onPut('/users/leila/accesses').reply(409, { message: 'last admin' });
    renderWithProviders(<UsersPage />);

    fireEvent.click((await screen.findAllByRole('button', { name: 'Modifier les accès' }))[0]!);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: "Retirer l'accès 1" }));
    expect(within(dialog).getByText(/ne voit rien/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));

    expect(await within(dialog).findByText(/au moins un administrateur/)).toBeTruthy();
  });
});
