import { cleanup, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COST_ERRORS,
  CostPost,
  FigureAlertKind,
  FinanceAlertKind,
  MaterialUnit,
  type IWorksiteFigures,
  type IWorksiteFinances,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { useSetTaskBudget } from '../api/cost.queries';

/** budget:read on which worksites: the screen reads the right itself, on the worksite it shows. */
const rights = vi.hoisted(() => ({ budgetOn: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string, worksiteId?: string) => permission === 'budget:read' && worksiteId !== undefined && rights.budgetOn.has(worksiteId),
}));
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
    alerts: [{ kind: FigureAlertKind.LATE, taskId: 't-1', materialId: null, label: 'Terrassement' }],
  },
  materials: {
    materials: [
      { materialId: 'm-1', labels: { fr: 'Grave 0/20', ar: 'قرافة 0/20' }, label: null, unit: MaterialUnit.TONNE, received: 42, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: true, overconsumed: true },
    ],
    alerts: [{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: 'm-1', label: null }],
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
    { kind: FinanceAlertKind.OVERRUN_WARNING, post: CostPost.LABOR, taskId: null, label: null },
    { kind: FinanceAlertKind.OVERRUN, post: null, taskId: 't-1', label: 'Terrassement' },
  ],
  gaps: { unvalidatedDays: 0, unassignedDays: 2, unassignedExpenses: 0, unratedDays: 3, unpricedAssignments: 0 },
};

let api: MockAdapter;
beforeEach(() => {
  rights.budgetOn = new Set();
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  api.onGet(FIGURES_URL).reply(200, FIGURES);
  api.onGet(FINANCES_URL).reply(200, FINANCES);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('a worksite’s cost dashboard', () => {
  it('asks nothing of money of one without budget:read, and shows no amount — the overconsumption in quantity, a catalog material by its name', async () => {
    const view = renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    expect(await screen.findByText(/Grave 0\/20 : reçu 42 t, prévu 35 t/)).toBeTruthy();
    expect(screen.getByText('Prévision fragile (moins de 10 % d’avancement)')).toBeTruthy();
    expect(api.history.get.map((request) => request.url)).toEqual([FIGURES_URL]);
    expect(view.container.textContent).not.toMatch(/DT|TND/);
  });

  it('names the task late from the plan, and puts the delay before the overconsumption', async () => {
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('Retard');
    const items = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(items[0]).toMatch(/^Retard Terrassement/);
    expect(items[1]).toMatch(/^Surconsommation/);
  });

  it('hands the forecast end to what the market makes of it, under the progress line', async () => {
    const seen: (string | null)[] = [];
    renderWithProviders(
      <WorksiteCostDashboard
        worksiteId="w-1"
        latePenalty={(forecastEnd) => {
          seen.push(forecastEnd);
          return <p>les pénalités</p>;
        }}
      />,
    );
    expect(await screen.findByText('les pénalités')).toBeTruthy();
    expect(seen.at(-1)).toBe('2027-05-15');
  });

  it('shows only the blocks the response has: no plan, no progress line, no plan alert', async () => {
    api.onGet(FIGURES_URL).reply(200, { worksiteId: 'w-1', asOf: '2026-12-06', gaps: { unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 } });
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('Avancement et délais');
    expect(screen.queryByText(/Avancement \d/)).toBeNull();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('says nothing of what is left to enter when the response has none of it — the rest still there', async () => {
    const { gaps: _gaps, ...without } = FIGURES;
    api.onGet(FIGURES_URL).reply(200, without);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    expect(await screen.findByText(/Grave 0\/20 : reçu 42 t, prévu 35 t/)).toBeTruthy();
    expect(screen.queryByText('2 journées sans tâche')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Compléter' })).toBeNull();
  });

  it('shows the money to one with budget:read: each post against its budget, the committed apart, the gravest alert first, a task named by the alert', async () => {
    rights.budgetOn = new Set(['w-1']);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    const total = (await screen.findByText('Coût à date')).parentElement!;
    expect(within(total).getByText(/\(53 %\)/)).toBeTruthy();
    expect(within(screen.getByText('Matières').parentElement!).getByText(/\(110 %\)/)).toBeTruthy();
    expect(within(screen.getByText('Engins').parentElement!).getByText('Pas de budget')).toBeTruthy();
    expect(screen.getByText(/^Engagé, pas encore coûté/)).toBeTruthy();

    const money = screen.getAllByRole('listitem').map((item) => item.textContent ?? '').filter((text) => /^(Dépassement|Bientôt)/.test(text));
    expect(money).toEqual([expect.stringMatching(/^Dépassement Terrassement/), expect.stringMatching(/^Bientôt dépassé Main-d’œuvre/)]);
  });

  it('says no margin when there is no schedule of items — never a margin at 0', async () => {
    rights.budgetOn = new Set(['w-1']);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('Coût à date');
    expect(screen.queryByText(/Marge/)).toBeNull();
    expect(screen.getByText(/Coût prévu en fin de chantier/)).toBeTruthy();
  });

  it('lists what was not entered, only what is missing — without money with the figures, the rest with the money', async () => {
    rights.budgetOn = new Set(['w-1']);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('3 jours sans taux');
    expect(screen.getAllByText('2 journées sans tâche')).toHaveLength(1);
    expect(screen.queryByText(/engin sans prix|engins sans prix/)).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Compléter' }).map((link) => link.getAttribute('href'))).toEqual(['/team', '/team']);
  });

  it('never reads the tasks to name an alert: the alert says its name', async () => {
    rights.budgetOn = new Set(['w-1']);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('Coût à date');
    expect(api.history.get.map((request) => request.url)).not.toContain(TASKS_URL);
  });

  it('hides the money when it is refused (403) — no failure said, the figures stay', async () => {
    api.onGet(FINANCES_URL).reply(403, {});
    rights.budgetOn = new Set(['w-1']);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('Retard');
    await waitFor(() => expect(api.history.get.map((request) => request.url)).toContain(FINANCES_URL));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Coût à date')).toBeNull();
    expect(screen.queryByText('Ces chiffres n’ont pas pu être lus. Réessayez.')).toBeNull();
  });
});

describe('a task’s budget', () => {
  it('reads the money and the lines again when refused as changed meanwhile (409 budgetChanged) — as whatever the answer', async () => {
    api.onPut('/worksite-tasks/t-1/budget').reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'version', code: COST_ERRORS.budgetChanged, message: 'x' }] });
    let mutate!: ReturnType<typeof useSetTaskBudget>['mutate'];
    function Probe() {
      mutate = useSetTaskBudget('w-1').mutate;
      return null;
    }
    const { queryClient } = renderWithProviders(<Probe />);
    const reread = vi.spyOn(queryClient, 'invalidateQueries');
    const posts = { labor: 1_000, materials: null, equipment: null, subcontracting: null, other: null };
    mutate({ taskId: 't-1', update: { posts, version: 1 } });
    // The money and the lines by task, both under the worksite's `finances`.
    await waitFor(() => expect(reread).toHaveBeenCalledWith({ queryKey: ['costs', 'finances', 'w-1'] }));
  });
});

describe('the dashboard’s right to money', () => {
  it('reads budget:read on the worksite it shows — a right on another one shows no money', async () => {
    rights.budgetOn = new Set(['w-2']);
    const view = renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    await screen.findByText('Retard');
    expect(api.history.get.map((request) => request.url)).toEqual([FIGURES_URL]);
    expect(view.container.textContent).not.toMatch(/DT|TND/);
  });

  it('says an overconsumption by its quantities only when they compare — otherwise by the material’s name', async () => {
    const figures = structuredClone(FIGURES);
    figures.materials!.materials[0] = { ...figures.materials!.materials[0]!, comparable: false, neededUnit: MaterialUnit.CUBIC_METRE };
    api.onGet(FIGURES_URL).reply(200, figures);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    const line = (await screen.findByText('Surconsommation')).parentElement!;
    expect(line.textContent).toMatch(/Grave 0\/20$/);
    expect(line.textContent).not.toMatch(/reçues/);
  });

  it('says a refused control in the colour of danger, named by its task', async () => {
    const figures = structuredClone(FIGURES);
    figures.plan!.alerts = [{ kind: FigureAlertKind.CONTROL_REFUSED, taskId: 't-1', materialId: null, label: 'Essai de plaque' }];
    api.onGet(FIGURES_URL).reply(200, figures);
    renderWithProviders(<WorksiteCostDashboard worksiteId="w-1" />);
    const badge = await screen.findByText('Contrôle refusé');
    expect(badge.className).toMatch(/danger/);
    expect(badge.parentElement!.textContent).toMatch(/Essai de plaque$/);
  });
});
