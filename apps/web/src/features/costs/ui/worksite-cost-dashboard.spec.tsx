import { cleanup, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CostPost,
  FigureAlertKind,
  FinanceAlertKind,
  MaterialUnit,
  type ITaskFinance,
  type IWorksiteFigures,
  type IWorksiteFinances,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { WorksiteCostDashboard } from './worksite-cost-dashboard';

const FIGURES_URL = '/worksites/w-1/figures';
const FINANCES_URL = '/worksites/w-1/finances';
const TASKS_URL = '/worksites/w-1/finances/tasks';

const FIGURES: IWorksiteFigures = {
  worksiteId: 'w-1',
  asOf: '2026-12-06',
  gaps: { unvalidatedDays: 0, unassignedDays: 2, unassignedExpenses: 0 },
  plan: {
    progress: 6,
    plannedEnd: '2027-03-31',
    forecastEnd: '2027-05-15',
    fragile: true,
    tasks: [
      { taskId: 't-1', parentId: null, label: 'Terrassement', isControl: false, progress: 20, plannedStart: null, plannedEnd: '2026-12-01', forecastEnd: '2026-12-20', fragile: false },
    ],
    alerts: [{ kind: FigureAlertKind.LATE, taskId: 't-1', materialId: null }],
  },
  materials: {
    materials: [
      { materialId: 'm-1', label: 'Grave 0/20', unit: MaterialUnit.TONNE, received: 42, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: true, overconsumed: true },
    ],
    alerts: [{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: 'm-1' }],
  },
};

const post = (name: CostPost, costToDate: number, budget: number | null, committed = 0) => ({ post: name, costToDate, committed, budget });
const FINANCES: IWorksiteFinances = {
  worksiteId: 'w-1',
  asOf: '2026-12-06',
  posts: [
    post(CostPost.LABOR, 30_000_000, 40_000_000),
    post(CostPost.MATERIALS, 55_000_000, 50_000_000, 12_000_000),
    post(CostPost.EQUIPMENT, 20_000_000, null, 8_000_000),
    post(CostPost.SUBCONTRACTING, 0, null),
    post(CostPost.OTHER, 1_000_000, null),
  ],
  costToDate: 106_000_000,
  committed: 20_000_000,
  budget: 200_000_000,
  variance: 94_000_000,
  producedValue: null,
  contractAmount: null,
  marginToDate: null,
  expectedMargin: null,
  forecastCost: 230_000_000,
  fragile: true,
  alerts: [
    { kind: FinanceAlertKind.OVERRUN_WARNING, post: CostPost.LABOR, taskId: null },
    { kind: FinanceAlertKind.OVERRUN, post: null, taskId: 't-1' },
  ],
  gaps: { unvalidatedDays: 0, unassignedDays: 2, unassignedExpenses: 0, unratedDays: 3, unpricedAssignments: 0 },
};
const TASKS: ITaskFinance[] = [
  { taskId: 't-1', parentId: null, label: 'Terrassement', progress: 20, posts: [], costToDate: 0, budget: null, variance: null, forecastCost: null, version: 1 },
];

let api: MockAdapter;
beforeEach(() => {
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  api.onGet(FIGURES_URL).reply(200, FIGURES);
  api.onGet(FINANCES_URL).reply(200, FINANCES);
  api.onGet(TASKS_URL).reply(200, TASKS);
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
    expect(api.history.get.map((request) => request.url)).toEqual([FIGURES_URL]);
    expect(view.container.textContent).not.toMatch(/DT|TND/);
  });

  it('names the task late from the plan, and puts the delay before the overconsumption', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney={false} />);
    await screen.findByText('Retard');
    const items = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(items[0]).toMatch(/^Retard Terrassement/);
    expect(items[1]).toMatch(/^Surconsommation/);
  });

  it('shows only the blocks the response has: no plan, no progress line, no plan alert', async () => {
    api.onGet(FIGURES_URL).reply(200, { worksiteId: 'w-1', asOf: '2026-12-06', gaps: { unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 } });
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney={false} />);
    await screen.findByText('Avancement et délais');
    expect(screen.queryByText(/Avancement \d/)).toBeNull();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('shows the money to one with budget:read: each post against its budget, the committed apart, the gravest alert first, a task named', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney />);
    const total = (await screen.findByText('Coût à date')).parentElement!;
    expect(within(total).getByText(/\(53 %\)/)).toBeTruthy();
    expect(within(screen.getByText('Matières').parentElement!).getByText(/\(110 %\)/)).toBeTruthy();
    expect(within(screen.getByText('Engins').parentElement!).getByText('Pas de budget')).toBeTruthy();
    expect(screen.getByText(/^Engagé, pas encore coûté/)).toBeTruthy();

    await waitFor(() => expect(screen.getAllByRole('listitem').some((item) => /^Dépassement Terrassement/.test(item.textContent ?? ''))).toBe(true));
    const money = screen.getAllByRole('listitem').map((item) => item.textContent ?? '').filter((text) => /^(Dépassement|Bientôt)/.test(text));
    expect(money).toEqual([expect.stringMatching(/^Dépassement Terrassement/), expect.stringMatching(/^Bientôt dépassé Main-d’œuvre/)]);
  });

  it('says no margin when there is no schedule of items — never a margin at 0', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney />);
    await screen.findByText('Coût à date');
    expect(screen.queryByText(/Marge/)).toBeNull();
    expect(screen.getByText(/Coût prévu en fin de chantier/)).toBeTruthy();
  });

  it('lists what was not entered, only what is missing — without money with the figures, the rest with the money', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" seesMoney />);
    await screen.findByText('3 jours sans taux');
    expect(screen.getAllByText('2 journées sans tâche')).toHaveLength(1);
    expect(screen.queryByText(/engin sans prix|engins sans prix/)).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Compléter' }).map((link) => link.getAttribute('href'))).toEqual(['/team', '/team']);
  });
});
