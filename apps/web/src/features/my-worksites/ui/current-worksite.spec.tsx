import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IMyWorksite } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import {
  chooseWorksite,
  matchesWorksite,
  rememberWorksite,
  storedWorksiteId,
  WORKSITE_COOKIE,
} from '../model/current-worksite';
import { CurrentWorksiteProvider, useCurrentWorksite } from '../model/current-worksite-provider';
import { CurrentWorksite, OpenWorksite } from './current-worksite';
import { WorksiteSwitcher } from './worksite-switcher';

let signedIn = true;
let loading = false;
let unreachable = false;
let granted = new Set<Permission>();
vi.mock('@/features/auth', () => ({
  useSession: () => ({ user: signedIn ? { id: 'me' } : null, loading, silence: unreachable ? 'failed' : null }),
  // Granted means granted on every worksite, here.
  usePermissionEverywhere: (permission: Permission) => granted.has(permission),
}));
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const site = (id: string, name: string, over: Partial<IMyWorksite> = {}): IMyWorksite => ({
  id,
  code: `C-${name.slice(0, 3)}`,
  name,
  client: null,
  plannedStartDate: null,
  plannedEndDate: null,
  health: 'ok',
  progress: 0,
  plannedProgress: 0,
  delayDays: 0,
  phases: [],
  nextSteps: [],
  memberCount: 1,
  ...over,
});

/** What a page of the current worksite shows: its name. */
function Page() {
  return <CurrentWorksite>{(worksite) => <h1>{worksite.name}</h1>}</CurrentWorksite>;
}
function Chosen() {
  return <output>{useCurrentWorksite().id ?? 'none'}</output>;
}
const mount = (initialId: string | null = null, ui = <Page />) =>
  renderWithProviders(
    <CurrentWorksiteProvider initialId={initialId}>
      <WorksiteSwitcher variant="bar" />
      {ui}
    </CurrentWorksiteProvider>,
  );

let mock: MockAdapter;
beforeEach(() => {
  signedIn = true;
  loading = false;
  unreachable = false;
  granted = new Set();
  replace.mockReset();
  document.cookie = `${WORKSITE_COOKIE}=; path=/; max-age=0`;
  mock = new MockAdapter(apiClient);
  mock.onGet('/my-worksites').reply(200, [
    site(A, 'Route RR 117', { health: 'late', client: 'Batimed' }),
    site(B, 'Villa R+1'),
  ]);
  mock.onGet(`/my-worksites/${A}`).reply(200, site(A, 'Route RR 117'));
  mock.onGet(`/my-worksites/${B}`).reply(200, site(B, 'Villa R+1'));
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  mock.restore();
  cleanup();
});

describe('the current worksite', () => {
  it('reads a stored id, and nothing else', () => {
    expect(storedWorksiteId(A)).toBe(A);
    expect(storedWorksiteId('../users')).toBeNull();
    expect(storedWorksiteId(undefined)).toBeNull();
  });

  it('is the one chosen, else the first of the list', () => {
    expect(chooseWorksite(B, [{ id: A }])).toBe(B);
    expect(chooseWorksite(null, [{ id: A }, { id: B }])).toBe(A);
    expect(chooseWorksite(null, [])).toBeNull();
    expect(chooseWorksite(null, undefined)).toBeNull();
  });

  it('is found by name, code or client, without accents or case', () => {
    const entry = { name: 'Réfection RN1', code: 'RN1-01', client: 'Direction régionale' };
    expect(matchesWorksite(entry, 'refection')).toBe(true);
    expect(matchesWorksite(entry, 'rn1-0')).toBe(true);
    expect(matchesWorksite(entry, 'REGIONALE')).toBe(true);
    expect(matchesWorksite(entry, 'villa')).toBe(false);
    expect(matchesWorksite({ ...entry, client: null }, '  ')).toBe(true);
  });

  it('is remembered in a cookie, and forgotten', () => {
    rememberWorksite(B);
    expect(document.cookie).toContain(`${WORKSITE_COOKIE}=${B}`);
    rememberWorksite(null);
    expect(document.cookie).not.toContain(B);
  });

  it('opens on the first worksite of the list when none was chosen', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: 'Route RR 117' })).toBeTruthy();
  });

  it('caps the bar\'s button to its slot, its name cut — a button is as wide as its text otherwise, and pushed a phone\'s page sideways (#604)', async () => {
    // jsdom lays nothing out: the classes are the guard here, the width was measured in a browser at 375 px.
    mount();
    const button = await screen.findByRole('button', { name: /Route RR 117 — changer de chantier/ });
    expect(button.className.split(/\s+/)).toEqual(expect.arrayContaining(['max-w-full', 'min-w-0']));
    expect(within(button).getByText('Route RR 117').className.split(/\s+/)).toContain('truncate');
  });

  it('opens on the worksite remembered', async () => {
    mount(B);
    expect(await screen.findByRole('heading', { name: 'Villa R+1' })).toBeTruthy();
  });

  it('switches to another worksite, and remembers it', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Route RR 117 — changer de chantier/ }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Mes chantiers · 2')).toBeTruthy();
    expect(within(dialog).getByText('En retard')).toBeTruthy();
    expect(within(dialog).getByText('Batimed')).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: /Route RR 117/ }).getAttribute('aria-current'),
    ).toBe('true');
    expect(within(dialog).getByRole('link', { name: "Tous les chantiers de l'entreprise" }).getAttribute('href')).toBe(
      '/settings/worksites',
    );

    fireEvent.click(within(dialog).getByRole('button', { name: /Villa R\+1/ }));
    expect(await screen.findByRole('heading', { name: 'Villa R+1' })).toBeTruthy();
    expect(document.cookie).toContain(`${WORKSITE_COOKIE}=${B}`);
  });

  it('searches the list once it is long', async () => {
    mock
      .onGet('/my-worksites')
      .reply(200, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'].map((name, index) =>
        site(index === 0 ? A : `${index}0000000-0000-4000-8000-000000000000`, name),
      ));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /changer de chantier/ }));

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fox' } });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /Foxtrot/ })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /Alpha/ })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.getByText('Aucun chantier ne correspond.')).toBeTruthy();
  });

  it('says when the worksite remembered is gone, and goes back to the list', async () => {
    const gone = '33333333-3333-4333-8333-333333333333';
    mock.onGet(`/my-worksites/${gone}`).reply(404);
    mount(gone);

    fireEvent.click(await screen.findByRole('button', { name: 'Revenir à mes chantiers' }));
    expect(await screen.findByRole('heading', { name: 'Route RR 117' })).toBeTruthy();
  });

  it('a right taken away (403): the same way back as a worksite gone — the choice forgotten, never a dead end', async () => {
    const lost = '44444444-4444-4444-8444-444444444444';
    document.cookie = `chantia.worksite=${lost}; path=/`;
    mock.onGet(`/my-worksites/${lost}`).reply(403);
    mount(lost);

    expect(await screen.findByText("Ce chantier n'est plus accessible")).toBeTruthy();
    expect(screen.queryByText('Impossible de charger le chantier.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Revenir à mes chantiers' }));
    expect(await screen.findByRole('heading', { name: 'Route RR 117' })).toBeTruthy();
    expect(document.cookie).not.toContain(lost);
  });

  it('the list refused too (403, worksite:read nowhere): back from the worksite, the empty list — never a dead end', async () => {
    const lost = '55555555-5555-4555-8555-555555555555';
    mock.onGet(`/my-worksites/${lost}`).reply(403);
    mock.onGet('/my-worksites').reply(403);
    mount(lost);

    fireEvent.click(await screen.findByRole('button', { name: 'Revenir à mes chantiers' }));
    expect(await screen.findByText("Aucun chantier pour l'instant")).toBeTruthy();
    expect(screen.queryByText('Impossible de charger le chantier.')).toBeNull();
  });

  it('the list failing otherwise (500): still said as a failure, not as an empty list', async () => {
    mock.onGet('/my-worksites').reply(500);
    mount();
    expect(await screen.findByText('Impossible de charger le chantier.')).toBeTruthy();
    expect(screen.queryByText("Aucun chantier pour l'instant")).toBeNull();
  });

  it('explains a reader with no worksite, and offers to create one to whoever may', async () => {
    mock.onGet('/my-worksites').reply(200, []);
    granted = new Set([Permission.WORKSITE_MANAGE]);
    mount();

    expect(await screen.findByText("Aucun chantier pour l'instant")).toBeTruthy();
    // Straight to the form (#313), and told what comes after.
    expect(screen.getByRole('link', { name: 'Créer un chantier' }).getAttribute('href')).toBe(
      '/settings/worksites#new',
    );
    expect(screen.getByText(/Créez votre premier chantier/)).toBeTruthy();
    cleanup();

    // A reader is told to wait, and offered nothing.
    granted = new Set();
    mount();
    expect(await screen.findByText(/Dès qu'un responsable vous ajoute/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Créer un chantier' })).toBeNull();
  });

  it('says so when the worksite cannot be read', async () => {
    mock.onGet(`/my-worksites/${A}`).reply(500);
    mount();
    expect(await screen.findByText('Impossible de charger le chantier.')).toBeTruthy();
  });

  it('loaded while the server is silent: opens on the worksite remembered, once it answers', async () => {
    signedIn = false;
    unreachable = true;
    const tree = () => (
      <CurrentWorksiteProvider initialId={B}>
        <Page />
      </CurrentWorksiteProvider>
    );
    const view = renderWithProviders(tree());
    signedIn = true;
    unreachable = false;
    view.rerender(tree());
    expect(await screen.findByRole('heading', { name: 'Villa R+1' })).toBeTruthy();
  });

  it('asks nothing of the API when signed out', () => {
    signedIn = false;
    mount(null, <Chosen />);
    expect(screen.getByText('none')).toBeTruthy();
    expect(mock.history.get).toHaveLength(0);
  });

  it.each([
    ['once nobody is signed in, the worksite of the one before is not kept for the next', false, A],
    ['while the session is still being read, it is', true, B],
  ])('%s', async (_, reading, shown) => {
    signedIn = false;
    loading = reading;
    const tree = () => (
      <CurrentWorksiteProvider initialId={B}>
        <Chosen />
      </CurrentWorksiteProvider>
    );
    const { rerender } = renderWithProviders(tree());
    signedIn = true;
    loading = false;
    rerender(tree());
    expect(await screen.findByText(shown)).toBeTruthy();
  });

  it('makes the worksite of a link the current one, then opens its home', async () => {
    mount(null, <><OpenWorksite id={B} /><Chosen /></>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(screen.getByText(B)).toBeTruthy();
  });

  it('ignores a link to something that is not a worksite', async () => {
    mount(null, <><OpenWorksite id="nope" /><Chosen /></>);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(document.cookie).not.toContain(`${WORKSITE_COOKIE}=nope`);
  });
});
