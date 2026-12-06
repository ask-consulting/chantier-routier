import { cleanup, screen, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import type { IWorksiteCostSummary, IWorksiteProgressSummary } from '../model/contract';
import { WorksiteCostDashboard } from './worksite-cost-dashboard';

const PROGRESS_URL = '/worksites/w-1/progress-summary';
const COST_URL = '/worksites/w-1/cost-summary';

const PROGRESS: IWorksiteProgressSummary = {
  worksiteId: 'w-1',
  progress: 6,
  plannedEndDate: '2027-03-31',
  forecastEndDate: '2027-05-15',
  fragile: true,
  alerts: [
    { kind: 'overconsumption', materialLabel: 'Grave 0/20', unit: 't', received: 42, needed: 35 },
    { kind: 'late', taskLabel: 'Terrassement', plannedEnd: '2026-12-01', forecastEnd: '2026-12-20' },
  ],
};

const COSTS: IWorksiteCostSummary = {
  worksiteId: 'w-1',
  posts: {
    labor: { actual: 30_000_000, budget: 40_000_000 },
    materials: { actual: 55_000_000, budget: 50_000_000 },
    equipment: { actual: 20_000_000, budget: null },
    subcontracting: { actual: 0, budget: null },
    other: { actual: 1_000_000, budget: null },
  },
  actualCost: 106_000_000,
  budget: 200_000_000,
  committed: { materials: 12_000_000, equipment: 8_000_000 },
  marginToDate: null,
  expectedMargin: null,
  forecastCost: 230_000_000,
  alerts: [
    { kind: 'nearOverrun', scope: 'post', post: 'labor', taskLabel: null, actual: 36_000_000, budget: 40_000_000 },
    { kind: 'overrun', scope: 'post', post: 'materials', taskLabel: null, actual: 55_000_000, budget: 50_000_000 },
  ],
  gaps: { unratedDays: 3, unpricedAssignments: 0, unvalidatedDays: 0, unassignedEntries: 2, unpricedDeliveries: 0 },
};

let api: MockAdapter;
beforeEach(() => {
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  api.onGet(PROGRESS_URL).reply(200, PROGRESS);
  api.onGet(COST_URL).reply(200, COSTS);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('a worksite’s cost dashboard', () => {
  it('asks nothing of money of one without budget:read, and shows no amount — the overconsumption in quantity', async () => {
    const view = renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney={false} />);
    expect(await screen.findByText(/Grave 0\/20 : 42 t reçues pour 35 t prévues/)).toBeTruthy();
    expect(screen.getByText('Prévision fragile (moins de 10 % d’avancement)')).toBeTruthy();
    expect(api.history.get.map((request) => request.url)).toEqual([PROGRESS_URL]);
    expect(view.container.textContent).not.toMatch(/DT|TND/);
  });

  it('puts the delay before the overconsumption', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney={false} />);
    await screen.findByText('Retard');
    const items = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(items[0]).toMatch(/^Retard/);
    expect(items[1]).toMatch(/^Surconsommation/);
  });

  it('shows the money to one with budget:read: each post against its budget, the committed apart, the gravest alert first', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney />);
    const total = (await screen.findByText('Coût à date')).parentElement!;
    expect(within(total).getByText(/\(53 %\)/)).toBeTruthy();
    expect(within(screen.getByText('Matières').parentElement!).getByText(/\(110 %\)/)).toBeTruthy();
    expect(within(screen.getByText('Engins').parentElement!).getByText('Pas de budget')).toBeTruthy();
    expect(screen.getByText(/^Engagé, pas encore coûté/)).toBeTruthy();

    const money = screen.getAllByRole('listitem').map((item) => item.textContent ?? '').filter((text) => /Dépassement|Bientôt/.test(text));
    expect(money[0]).toMatch(/^Dépassement Matières/);
    expect(money[1]).toMatch(/^Bientôt dépassé Main-d’œuvre/);
  });

  it('says no margin when there is no schedule of items — never a margin at 0', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney />);
    await screen.findByText('Coût à date');
    expect(screen.queryByText(/Marge/)).toBeNull();
    expect(screen.getByText(/Coût prévu en fin de chantier/)).toBeTruthy();
  });

  it('lists what was not entered, only what is missing, each leading where to complete it', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney />);
    await screen.findByText('Ce qui n’a pas été saisi');
    expect(screen.getByText('3 jours sans taux')).toBeTruthy();
    expect(screen.getByText('2 dépenses ou journées sans tâche')).toBeTruthy();
    expect(screen.queryByText(/engin sans prix|engins sans prix/)).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Compléter' }).map((link) => link.getAttribute('href'))).toEqual(['/team', '/expenses']);
  });
});
