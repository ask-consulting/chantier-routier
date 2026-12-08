import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthOf, nextMonth, previousMonth, type IPayrollMonth, type IPayStatement } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';

/** The company permissions held, and the address: the screen reads both. */
const state = vi.hoisted(() => ({ held: new Set<string>(), query: '', push: vi.fn() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string) => state.held.has(permission),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/settings/payroll',
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
import { PayrollScreen } from './payroll-screen';

const CURRENT = monthOf(new Date());
const KARIM = '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
const LAST = previousMonth(CURRENT);
const empty = (month: string): IPayrollMonth => ({ month, closedAt: null, closedByLabel: null, lines: [], unassignedAdvances: 0 });
const statement: IPayStatement = {
  workerId: KARIM,
  workerName: 'Karim Benali',
  month: LAST,
  closedAt: null,
  lines: [],
  lumpSums: [],
  advances: [],
  reimbursements: [],
  regularizations: [],
  carriedOwed: 0,
  gross: 0,
  net: 0,
  owedNext: 0,
};

let api: MockAdapter;
beforeEach(() => {
  state.held = new Set(['payroll:read']);
  state.query = '';
  state.push.mockReset();
  setCurrency('TND');
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('the pay, from Paramètres', () => {
  it('opens the month in the address, and goes to another by the address', async () => {
    state.query = `month=${LAST}`;
    api.onGet(`/payroll/${LAST}`).reply(200, {
      ...empty(LAST),
      lines: [
        {
          workerId: KARIM,
          workerName: 'Karim Benali',
          presentDays: 1,
          hours: 8,
          extraHours: 0,
          gross: 0,
          lumpSums: 0,
          reimbursements: 0,
          advances: 0,
          carriedOwed: 0,
          regularization: 0,
          net: 0,
          owedNext: 0,
          unvalidatedDays: 0,
          unratedDays: 0,
          pendingLumpSumTasks: 0,
        },
      ],
    });
    renderWithProviders(<PayrollScreen />);

    fireEvent.click(await screen.findByRole('button', { name: 'Karim Benali' }));
    expect(state.push).toHaveBeenLastCalledWith(`/settings/payroll?month=${LAST}&worker=${KARIM}`);
    expect(api.history.get?.map((r) => r.url)).toEqual([`/payroll/${LAST}`]);
  });

  it('falls back to this month for a month that is not one, or still to come — never asked of the API', async () => {
    for (const query of ['month=2026-13', `month=${nextMonth(CURRENT)}`, 'month=../users']) {
      state.query = query;
      api.reset();
      api.onGet(`/payroll/${CURRENT}`).reply(200, empty(CURRENT));
      renderWithProviders(<PayrollScreen />);
      await waitFor(() => expect(api.history.get).toHaveLength(1));
      expect(api.history.get?.[0]?.url).toBe(`/payroll/${CURRENT}`);
      cleanup();
    }
  });

  it('opens a worker’s statement from the address, and goes back to its month', async () => {
    state.query = `month=${LAST}&worker=${KARIM}`;
    api.onGet(`/payroll/${LAST}/workers/${KARIM}`).reply(200, statement);
    renderWithProviders(<PayrollScreen />);

    expect(await screen.findByText(/Karim Benali/)).toBeTruthy();
    expect(api.history.get?.map((r) => r.url)).toEqual([`/payroll/${LAST}/workers/${KARIM}`]);
    fireEvent.click(screen.getByRole('button', { name: /retour|Retour/ }));
    expect(state.push).toHaveBeenLastCalledWith(`/settings/payroll?month=${LAST}`);
  });

  it('opens the month for a worker that is not an id — a link cut short never reaches the API', async () => {
    state.query = `month=${LAST}&worker=k-1`;
    api.onGet(`/payroll/${LAST}`).reply(200, empty(LAST));
    renderWithProviders(<PayrollScreen />);

    await waitFor(() => expect(api.history.get).toHaveLength(1));
    expect(api.history.get?.[0]?.url).toBe(`/payroll/${LAST}`);
  });

  it('asks nothing of one without payroll:read', () => {
    state.held = new Set(['budget:read']);
    state.query = `month=${LAST}&worker=${KARIM}`;
    renderWithProviders(<PayrollScreen />);
    expect(api.history.get ?? []).toHaveLength(0);
  });

  it('puts what the route gives beside the pay: for the month, and for the worker of a statement', async () => {
    const owed = vi.fn((workerId: string | null) => <span>{`owed:${workerId ?? 'month'}`}</span>);
    state.query = `month=${LAST}`;
    api.onGet(`/payroll/${LAST}`).reply(200, empty(LAST));
    renderWithProviders(<PayrollScreen owed={owed} />);
    expect(await screen.findByText('owed:month')).toBeTruthy();
    cleanup();

    state.query = `month=${LAST}&worker=${KARIM}`;
    api.onGet(`/payroll/${LAST}/workers/${KARIM}`).reply(200, statement);
    renderWithProviders(<PayrollScreen owed={owed} />);
    expect(await screen.findByText(`owed:${KARIM}`)).toBeTruthy();
  });
});
