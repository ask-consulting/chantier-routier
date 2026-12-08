import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, WorksiteStatus, type IWorksite } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { WorksiteCosts } from './worksite-costs';
import { WorksitePage } from './worksite-page';

/**
 * « Réglages du chantier »: the worksite's own facts.
 *
 *   1. **Money shows for whoever reads budgets, and only them.**
 *   2. **The page shows what other features hand it** — the team, the
 *      contacts — and nothing of them when they are not handed in.
 */

let granted = new Set<Permission>(Object.values(Permission));
/** Set: the rights are held on that worksite only — an unscoped check still sees them, one on another worksite does not. */
let onlyOn: string | null = null;
vi.mock('@/features/auth', () => ({
  Can: ({ permission, children }: { permission: Permission; children: React.ReactNode }) =>
    granted.has(permission) ? children : null,
  usePermission: (permission: Permission, worksiteId?: string) => granted.has(permission) && (onlyOn === null || worksiteId === undefined || worksiteId === onlyOn),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const rn1: IWorksite = {
  id: 'ws-1',
  organizationId: 'org-1',
  code: 'RN1-2026',
  name: 'Réfection RN1',
  clientId: 'client-1',
  client: { id: 'client-1', displayName: 'Municipalité de Sousse' },
  address: 'RN1, PK 12',
  latitude: null,
  longitude: null,
  plannedStartDate: '2026-09-01T00:00:00.000Z',
  plannedEndDate: '2026-09-10T00:00:00.000Z',
  status: WorksiteStatus.IN_PROGRESS,
  totalBudget: 250000000,
};

let mock: MockAdapter;

beforeEach(() => {
  onlyOn = null;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-05T10:00:00Z'));
  granted = new Set(Object.values(Permission));
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1').reply(200, rn1);
  mock.onGet('/worksites/ws-1/costs').reply(200, {
    worksiteId: 'ws-1',
    laborCost: 0,
    expensesCost: 0,
    equipmentCost: 4500,
    actualCost: 4500,
    totalBudget: 250000000,
    variance: 245500,
  });
  mock.onGet(/\/worksites\?/).reply(200, { items: [rn1], total: 1, page: 1, limit: 1 });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  vi.useRealTimers();
  mock.restore();
  cleanup();
});

describe('WorksitePage — one worksite', () => {
  function Members({ worksiteId }: { worksiteId: string }) {
    return <p>members of {worksiteId}</p>;
  }
  function Contacts({ clientId }: { clientId: string }) {
    return <p>contacts of {clientId}</p>;
  }

  it('shows its facts, its budget, and the panels handed in', async () => {
    renderWithProviders(<WorksitePage id="ws-1" Members={Members} ClientContacts={Contacts} />);

    expect(await screen.findByRole('heading', { name: 'Réfection RN1' })).toBeTruthy();
    expect(screen.getByText('RN1, PK 12')).toBeTruthy();
    expect(screen.getByText('members of ws-1')).toBeTruthy();
    expect(screen.getByText('contacts of client-1')).toBeTruthy();
    expect(screen.getByText("L'équipe du chantier")).toBeTruthy();
    expect(screen.getByText('Budget')).toBeTruthy();
  });

  it('starts the panels that need only the id without waiting for the worksite', async () => {
    // The worksite never answers: its team is shown anyway.
    mock.onGet('/worksites/ws-1').reply(() => new Promise(() => {}));
    renderWithProviders(<WorksitePage id="ws-1" Members={Members} />);

    expect(await screen.findByText('members of ws-1')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });

  it('shows no budget to one who reads budgets on another worksite only', async () => {
    onlyOn = 'another-worksite';
    renderWithProviders(<WorksitePage id="ws-1" />);

    await screen.findByRole('heading', { name: 'Réfection RN1' });
    expect(screen.queryByText('Budget')).toBeNull();
  });

  it('gives a foreman neither the budget nor the edit button', async () => {
    granted = new Set([Permission.WORKSITE_READ]);
    renderWithProviders(<WorksitePage id="ws-1" />);

    await screen.findByRole('heading', { name: 'Réfection RN1' });
    expect(screen.queryByText('Budget')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
  });

  it('opens the worksite’s drawer to edit it', async () => {
    renderWithProviders(<WorksitePage id="ws-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));

    expect(await screen.findByText('Modifier le chantier')).toBeTruthy();
  });

  it('shows no contacts panel for a worksite without a client', async () => {
    mock.onGet('/worksites/ws-2').reply(200, { ...rn1, id: 'ws-2', clientId: null, client: null });
    renderWithProviders(<WorksitePage id="ws-2" ClientContacts={Contacts} />);

    await screen.findByRole('heading', { name: 'Réfection RN1' });
    expect(screen.queryByText(/contacts of/)).toBeNull();
    expect(screen.getAllByText('Sans client').length).toBeGreaterThan(0);
  });

  it('says a worksite is not found — another organization’s included', async () => {
    mock.onGet('/worksites/ws-9').reply(404, { message: 'Worksite with id ws-9 not found' });
    renderWithProviders(<WorksitePage id="ws-9" />);

    expect(await screen.findByText('Chantier introuvable')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Voir tous les chantiers' }).getAttribute('href')).toBe(
      '/settings/worksites',
    );
  });

  it('reports any other failure as such', async () => {
    mock.onGet('/worksites/ws-8').reply(500, { message: 'Base injoignable' });
    renderWithProviders(<WorksitePage id="ws-8" />);

    expect(await screen.findByText(/Base injoignable/)).toBeTruthy();
  });
});

describe('WorksiteCosts — the current worksite’s costs', () => {
  it('asks for the costs of the worksite handed in', async () => {
    renderWithProviders(<WorksiteCosts worksiteId="ws-1" />);
    await waitFor(() =>
      expect(mock.history.get.map((request) => request.url)).toContain('/worksites/ws-1/costs'),
    );
  });
});
