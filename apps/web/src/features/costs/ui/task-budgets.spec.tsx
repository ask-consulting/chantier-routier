import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COST_ERRORS, CostPost, type ITaskFinance } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { budgetField, parseBudgetAmount, readBudgetAmount } from '../model/budget-entry';
import { TaskBudgets } from './task-budgets';

const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string, worksiteId?: string) => worksiteId === 'w-1' && rights.held.has(permission),
}));

const LINES_URL = '/worksites/w-1/finances/tasks';
const posts = (budget: Partial<Record<CostPost, number>> = {}, cost: Partial<Record<CostPost, number>> = {}) =>
  Object.values(CostPost).map((post) => ({ post, costToDate: cost[post] ?? 0, committed: 0, budget: budget[post] ?? null }));
const row = (over: Partial<ITaskFinance>): ITaskFinance => ({
  taskId: 't-1',
  parentId: null,
  label: 'Terrassement',
  progress: 40,
  posts: posts(),
  costToDate: 0,
  budget: null,
  variance: null,
  forecastCost: null,
  version: 0,
  budgetOnParent: false,
  ...over,
});
const LINES: ITaskFinance[] = [
  row({ taskId: 'p-1', label: 'Chaussée', costToDate: 60_000_000, budget: 50_000_000, variance: -10_000_000, forecastCost: 150_000_000 }),
  row({ taskId: 't-1', parentId: 'p-1', label: 'Couche de base', costToDate: 60_000_000, budget: 50_000_000, variance: -10_000_000, posts: posts({ labor: 50_000_000, materials: 20_000_000 }), version: 3 }),
  row({ taskId: null, label: null, progress: null, costToDate: 5_000_000 }),
];

let api: MockAdapter;
beforeEach(() => {
  rights.held = new Set(['budget:read', 'budget:manage']);
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  api.onGet(LINES_URL).reply(200, LINES);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('a budget amount, as typed', () => {
  it('reads dinars with at most three decimals, an empty field as no budget, anything else as not an amount', () => {
    expect(parseBudgetAmount('12500')).toBe(12_500_000);
    expect(parseBudgetAmount(' 12500,5 ')).toBe(12_500_500);
    expect(parseBudgetAmount('')).toBeNull();
    expect(parseBudgetAmount('12 500')).toBeUndefined();
    expect(parseBudgetAmount('1,2345')).toBeUndefined();
    // The API's bound: a billion dinars per post, and not a millime more.
    expect(parseBudgetAmount('1000000000')).toBe(1_000_000_000_000);
    expect(parseBudgetAmount('1000000000,001')).toBeUndefined();
    expect(readBudgetAmount('1000000000,001')).toBe('tooLarge');
    expect(readBudgetAmount('12 500')).toBe('notAnAmount');
    expect(budgetField(12_500_500)).toBe('12500,5');
    expect(budgetField(12_000_000)).toBe('12000');
    expect(budgetField(null)).toBe('');
  });
});

describe('budget against actual, task by task', () => {
  it('asks nothing of one without budget:read on this worksite', async () => {
    rights.held = new Set();
    const view = renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.container.textContent).toBe('');
    expect(api.history.get).toEqual([]);
  });

  it('lays the plan out with its variance, the unassigned line last — and a budget entered on a lowest line only', async () => {
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    const parent = (await screen.findByText('Chaussée')).closest('tr')!;
    expect(within(parent).getByText(/-10\s?000/)).toBeTruthy();
    expect(within(parent).queryByRole('button')).toBeNull();
    expect(within(screen.getByText('Couche de base').closest('tr')!).getByRole('button', { name: 'Budget de Couche de base' })).toBeTruthy();
    expect(within(screen.getByText('Non affecté').closest('tr')!).queryByRole('button')).toBeNull();
    expect(screen.getByText(/leur coût est compté au chantier/)).toBeTruthy();
  });

  it('offers no entry to one who reads budgets but does not manage them', async () => {
    rights.held = new Set(['budget:read']);
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    await screen.findByText('Couche de base');
    expect(screen.queryByRole('button', { name: /^Budget de/ })).toBeNull();
  });

  it('sends the budget by post on the version read — empty as none — and refuses what is not an amount', async () => {
    api.onPut('/worksite-tasks/t-1/budget').reply(200, LINES[1]);
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Budget de Couche de base' }));
    expect((screen.getByLabelText('Main-d’œuvre') as HTMLInputElement).value).toBe('50000');
    fireEvent.change(screen.getByLabelText('Main-d’œuvre'), { target: { value: '12 500' } });
    expect((screen.getByRole('button', { name: 'Enregistrer le budget' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Main-d’œuvre'), { target: { value: '55000,25' } });
    fireEvent.change(screen.getByLabelText('Matières'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le budget' }));

    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({
      posts: { labor: 55_000_250, materials: null, equipment: null, subcontracting: null, other: null },
      version: 3,
    });
  });

  it('says an amount past the API’s bound in its own words, and sends nothing', async () => {
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Budget de Couche de base' }));
    fireEvent.change(screen.getByLabelText('Main-d’œuvre'), { target: { value: '1000000001' } });
    expect(screen.getByText(/Montant trop élevé/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Enregistrer le budget' }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.history.put).toHaveLength(0);
  });

  it('says a budget changed meanwhile (409), closes, and reads the lines again', async () => {
    api.onPut('/worksite-tasks/t-1/budget').reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'version', code: COST_ERRORS.budgetChanged, message: 'x' }] });
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Budget de Couche de base' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le budget' }));
    expect(await screen.findByText(/a changé entre-temps/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enregistrer le budget' })).toBeNull();
    await waitFor(() => expect(api.history.get.filter((request) => request.url === LINES_URL).length).toBeGreaterThan(1));
  });

  it('says a parent still carrying the budget it had before its children, to spread over them', async () => {
    api.onGet(LINES_URL).reply(200, [{ ...LINES[0]!, budgetOnParent: true }, ...LINES.slice(1)]);
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    const parent = (await screen.findByText('Chaussée')).closest('tr')!;
    expect(within(parent).getByText(/à répartir sur elles/)).toBeTruthy();
    expect(within(screen.getByText('Couche de base').closest('tr')!).queryByText(/à répartir/)).toBeNull();
  });

  it('says a line given children since it was read (400 budgetOnParent), closes, and reads the lines again', async () => {
    api.onPut('/worksite-tasks/t-1/budget').reply(400, { statusCode: 400, message: 'x', errors: [{ field: 'taskId', code: COST_ERRORS.budgetOnParent, message: 'x' }] });
    renderWithProviders(<TaskBudgets worksiteId="w-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Budget de Couche de base' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le budget' }));
    expect(await screen.findByText(/a désormais des sous-tâches/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enregistrer le budget' })).toBeNull();
    await waitFor(() => expect(api.history.get.filter((request) => request.url === LINES_URL).length).toBeGreaterThan(1));
  });
});
