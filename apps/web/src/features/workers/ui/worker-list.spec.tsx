import { PayBasis, Permission, type IAccessGrant, type IWorker, type IWorkerRate } from '@chantia/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { manyOf, replyByPage } from '@/test/pages';
import { renderWithProviders } from '@/test/render';
import { WorkerListPage } from './worker-list-page';
import { WorkerList } from './worker-table';

/** The pay read and managed by default: the rate is shown and set. */
const PAY: IAccessGrant = {
  accesses: [{ permissions: [Permission.WORKER_MANAGE, Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE], allWorksites: true, worksiteIds: [] }],
};
let grant: IAccessGrant | null = PAY;
/** The rates the pay gives (`GET /payroll/rates`): the worker no longer carries one. */
let rates: IWorkerRate[] = [];
vi.mock('@/features/auth', () => ({
  Can: ({ children }: { children: React.ReactNode }) => children,
  usePermission: (permission: Permission) => grant?.accesses.some((access) => access.permissions.includes(permission)) ?? false,
  useAccessGrant: () => grant,
}));

/**
 * The workers screen, driven through its own components.
 *
 * Two properties are worth the setup, and neither is visible in a class name:
 *
 *   1. **Every row gets both actions, active or not.** Unlike an invitation,
 *      nothing about a worker's state ever hides a button — only a
 *      soft-deleted row would, and one never reaches this list at all.
 *   2. **"Aucun ouvrier" and "aucun ouvrier ne correspond" are different
 *      sentences.** Under an active search, the first one is a lie the reader
 *      can act on.
 */


const karim: IWorker = {
  id: 'worker-1',
  organizationId: 'org-1',
  name: 'Karim Benali',
  qualification: 'Maçon',
  hourlyRate: 18.5,
  active: true,
};

const amina: IWorker = {
  id: 'worker-2',
  organizationId: 'org-1',
  name: 'Amina Cherif',
  qualification: null,
  hourlyRate: 22,
  active: false,
};

let mock: MockAdapter;

function listBody(items: IWorker[]) {
  return { items, total: items.length, page: 1, limit: 20 };
}

/** Handlers only ever add — the first one registered always wins — so a fresh reply means a fresh mock. */
function mockReply(status: number, body?: unknown): void {
  mock.reset();
  // The rates come from the pay, whatever else is answered.
  mock.onGet('/payroll/rates').reply(() => [200, rates]);
  mock.onAny().reply(status, body);
}
/** What was sent apart from reading the rates. */
const sent = () => mock.history.filter((request) => request.url !== '/payroll/rates');

beforeEach(() => {
  grant = PAY;
  mock = new MockAdapter(apiClient);
  rates = [
    { workerId: 'worker-1', hourlyRate: 18_500 },
    { workerId: 'worker-2', hourlyRate: 22_000 },
  ];
  mock.onGet('/payroll/rates').reply(() => [200, rates]);
  mockReply(200, listBody([karim, amina]));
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

describe('WorkerList', () => {
  it('shows every worker, active or not, with both actions', () => {
    renderWithProviders(<WorkerList workers={[karim, amina]} onEdit={() => {}} />);

    // Both shapes are in the DOM — one is hidden by CSS — so each button
    // appears twice; the compact card spells it "Modifier" with no name.
    expect(screen.getAllByRole('button', { name: /Modifier Karim Benali/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Modifier' }).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Actif').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Inactif').length).toBeGreaterThan(0);
  });

  it('shows a dash for a worker with no qualification', () => {
    renderWithProviders(<WorkerList workers={[amina]} onEdit={() => {}} />);

    // The table cell reads "—"; the card reads the full hint sentence. Both
    // exist somewhere on screen, one hidden by CSS.
    expect(screen.getAllByText('—').length + screen.getAllByText('Sans qualification renseignée').length).toBeGreaterThan(
      0,
    );
  });

  it('shows no rate to one who reads every budget but not the pay — and does not ask the pay', async () => {
    grant = { accesses: [{ permissions: [Permission.WORKER_MANAGE, Permission.BUDGET_READ], allWorksites: true, worksiteIds: [] }] };
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Taux horaire')).toBeNull();
    expect(screen.queryAllByText(/18,5/)).toHaveLength(0);
    expect(mock.history.get.some((request) => request.url === '/payroll/rates')).toBe(false);
  });

  it('says a rate is still to be set, rather than showing a price', async () => {
    rates = [{ workerId: 'worker-1', hourlyRate: null }];
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);

    expect(await screen.findAllByText('Taux à saisir')).not.toHaveLength(0);
  });

  it('says a rate by its way of paying — a day, a month — and the hour by the column alone', async () => {
    rates = [{ workerId: 'worker-1', hourlyRate: null, payBasis: PayBasis.MONTH, rate: 1_300_000 }];
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);
    expect(await screen.findAllByText(/\/ mois$/)).not.toHaveLength(0);
    // In the table too, whose column says « per hour »: a month says its own.
    expect(within(screen.getByRole('table')).getByText(/\/ mois$/)).toBeTruthy();
    cleanup();
    rates = [{ workerId: 'worker-1', hourlyRate: 18_500, payBasis: PayBasis.HOUR, rate: 18_500 }];
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);
    await screen.findAllByText(/18,5/);
    expect(screen.queryAllByText(/\/ (mois|jour)$/)).toHaveLength(0);
    // The table's column says « per hour » in its head: the cell is the amount alone.
    expect(within(screen.getByRole('table')).queryAllByText(/\/ h$/)).toHaveLength(0);
  });

  it('calls onEdit with the row that was clicked', () => {
    const onEdit = vi.fn();
    renderWithProviders(<WorkerList workers={[karim, amina]} onEdit={onEdit} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Modifier Amina Cherif/ })[0]);

    expect(onEdit).toHaveBeenCalledWith(amina);
  });

  it('asks before deleting, and says the history survives', async () => {
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer Karim Benali/ })[0]);

    expect((await screen.findAllByText(/Karim Benali/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/restent inchangés/).length).toBeGreaterThan(0);
    expect(sent()).toHaveLength(0);
  });

  it('deletes only once confirmed', async () => {
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);
    mockReply(204);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer Karim Benali/ })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer l’ouvrier' })[0]);

    await waitFor(() => {
      expect(mock.history.delete[0]?.url).toMatch(/\/workers\/worker-1$/);
    });
  });

  it('sends nothing when the question is dismissed', async () => {
    renderWithProviders(<WorkerList workers={[karim]} onEdit={() => {}} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer Karim Benali/ })[0]);
    await waitFor(() =>
      expect([...document.querySelectorAll('dialog')].some((d) => d.open)).toBe(true),
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Annuler' })[0]);

    await waitFor(() =>
      expect([...document.querySelectorAll('dialog')].every((d) => !d.open)).toBe(true),
    );
    expect(sent()).toHaveLength(0);
  });
});

describe('WorkerListPage', () => {
  it('lists what the API returns, with the count', async () => {
    renderWithProviders(<WorkerListPage />);

    expect(await screen.findAllByText('Karim Benali')).not.toHaveLength(0);
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('sends the active filter to the server rather than filtering on screen', async () => {
    renderWithProviders(<WorkerListPage />);
    await screen.findAllByText('Karim Benali');

    fireEvent.change(screen.getByLabelText('Statut'), { target: { value: 'active' } });

    await waitFor(() => {
      const asked = mock.history.get.map((request) => String(request.url));
      expect(asked.some((path) => path.includes('active=true'))).toBe(true);
    });
  });

  it('says "aucun ouvrier" when there is none, and offers no way out', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(<WorkerListPage />);

    expect(await screen.findByText('Aucun ouvrier')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Effacer les filtres' })).toBeNull();
  });

  it('says "no result" under an active filter, and offers to clear it', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(<WorkerListPage />);
    await screen.findByText('Aucun ouvrier');

    fireEvent.change(screen.getByLabelText('Statut'), { target: { value: 'inactive' } });

    expect(await screen.findByText('Aucun ouvrier ne correspond')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Effacer les filtres' }).length).toBeGreaterThan(0);
  });

  it('reports a failed load instead of showing an empty list', async () => {
    mockReply(500, { message: 'Base injoignable' });
    renderWithProviders(<WorkerListPage />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Base injoignable/)).toBeTruthy();
  });

  it('opens the create drawer, and it starts empty', async () => {
    renderWithProviders(<WorkerListPage />);
    await screen.findAllByText('Karim Benali');

    fireEvent.click(screen.getByRole('button', { name: 'Nouvel ouvrier' }));

    expect(await screen.findByText('Ajouter un ouvrier')).toBeTruthy();
    expect((screen.getByLabelText('Nom') as HTMLInputElement).value).toBe('');
  });

  it('opens the edit drawer prefilled with the row that was clicked', async () => {
    renderWithProviders(<WorkerListPage />);
    await screen.findAllByText('Karim Benali');

    fireEvent.click(screen.getAllByRole('button', { name: /Modifier Karim Benali/ })[0]);

    expect(await screen.findByText('Modifier l’ouvrier')).toBeTruthy();
    expect((screen.getByLabelText('Nom') as HTMLInputElement).value).toBe('Karim Benali');
  });
});

describe('past the first twenty', () => {
  it('shows the twenty-first, with the search kept', async () => {
    const rows = manyOf(21, (n) => ({ ...karim, id: `w-${n}`, name: `Ouvrier ${n}` }));
    mock.reset();
    mock.onGet('/payroll/rates').reply(200, []);
    replyByPage(mock, '/workers', () => rows);
    renderWithProviders(<WorkerListPage />);

    expect(await screen.findByText('20 sur 21')).toBeTruthy();
    expect(screen.queryAllByText('Ouvrier 21')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toBe('/workers?search=a'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Voir plus' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }));

    expect((await screen.findAllByText('Ouvrier 21')).length).toBeGreaterThan(0);
    expect(mock.history.get.filter((request) => request.url?.startsWith('/workers?')).at(-1)?.url).toContain('search=a');
    expect(mock.history.get.filter((request) => request.url?.includes('page=2'))).toHaveLength(1);
    expect(screen.getByText('21 sur 21')).toBeTruthy();
  });
});
