import { cleanup, screen, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FigureAlertKind, FinanceAlertKind, type IWorksiteFinanceSummary } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { DirectionView } from './direction-view';

const URL = '/finances/worksites';
const row = (over: Partial<IWorksiteFinanceSummary>): IWorksiteFinanceSummary => ({
  worksiteId: 'w-1',
  code: 'RN7-01',
  name: 'RN7 nord',
  budget: 100_000_000,
  costToDate: 40_000_000,
  progress: 45,
  expectedMargin: 12_000_000,
  plannedEnd: '2027-03-31',
  forecastEnd: '2027-03-20',
  alertCount: 0,
  risk: null,
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  setCurrency('TND');
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('the direction’s view', () => {
  it('puts the most at risk first — an overrun, then a drift, then a delay, then the rest, the most alerts first among equals', async () => {
    api.onGet(URL).reply(200, [
      row({ worksiteId: 'a', name: 'Calme' }),
      row({ worksiteId: 'b', name: 'En retard', risk: FigureAlertKind.LATE, alertCount: 1 }),
      row({ worksiteId: 'c', name: 'Dépassé', risk: FinanceAlertKind.OVERRUN, alertCount: 2 }),
      row({ worksiteId: 'd', name: 'Dérive', risk: FinanceAlertKind.DRIFT, alertCount: 1 }),
      row({ worksiteId: 'e', name: 'Dépassé aussi', risk: FinanceAlertKind.OVERRUN, alertCount: 5 }),
    ]);
    renderWithProviders(<DirectionView />);
    await screen.findByText('Calme');
    const names = screen.getAllByRole('link').map((link) => link.textContent);
    expect(names).toEqual(['Dépassé aussi', 'Dépassé', 'Dérive', 'En retard', 'Calme']);
  });

  it('totals only the worksites listed, and says so — a worksite without a budget counts its cost, not a budget', async () => {
    api.onGet(URL).reply(200, [row({}), row({ worksiteId: 'w-2', name: 'Villa', budget: null, costToDate: 5_000_000, expectedMargin: null })]);
    renderWithProviders(<DirectionView />);
    expect(await screen.findByText(/2 chantiers en cours dont vous voyez le budget/)).toBeTruthy();
    const total = screen.getByText('Total').closest('tr')!;
    expect(within(total).getByText(/100\s?000/)).toBeTruthy();
    expect(within(total).getByText(/45\s?000/)).toBeTruthy();
    expect(within(screen.getByText('Villa').closest('tr')!).getByText('Pas de budget')).toBeTruthy();
    expect(within(screen.getByText('RN7 nord').closest('tr')!).getByText('40 % du budget')).toBeTruthy();
    // A missing budget or margin is not a 0: each total says what it holds.
    expect(within(total).getAllByText('sur 1 chantier sur 2')).toHaveLength(2);
  });

  it('says nothing more of a total every worksite holds', async () => {
    api.onGet(URL).reply(200, [row({}), row({ worksiteId: 'w-2', name: 'Villa', budget: 20_000_000, expectedMargin: 1_000_000 })]);
    renderWithProviders(<DirectionView />);
    const total = (await screen.findByText('Total')).closest('tr')!;
    expect(within(total).getByText(/120\s?000/)).toBeTruthy();
    expect(within(total).queryByText(/^sur /)).toBeNull();
  });

  it('shows no total of a column no worksite holds — a dash, never 0', async () => {
    api.onGet(URL).reply(200, [row({ expectedMargin: null })]);
    renderWithProviders(<DirectionView />);
    const total = (await screen.findByText('Total')).closest('tr')!;
    expect(within(total).getByText('—')).toBeTruthy();
  });

  it('says a forecast end past the planned one, and leads to the worksite', async () => {
    api.onGet(URL).reply(200, [row({ forecastEnd: '2027-05-15', risk: FigureAlertKind.LATE, alertCount: 1 })]);
    renderWithProviders(<DirectionView />);
    const link = await screen.findByRole('link', { name: 'RN7 nord' });
    expect(link.getAttribute('href')).toBe('/worksites/w-1');
    expect(screen.getByText(/au rythme actuel/).className).toMatch(/danger/);
    expect(screen.getByText('Retard')).toBeTruthy();
  });

  it('shows nothing to sum for one who holds budget:read nowhere: an empty list, said plainly', async () => {
    api.onGet(URL).reply(200, []);
    renderWithProviders(<DirectionView />);
    expect(await screen.findByText('Aucun chantier à montrer')).toBeTruthy();
    expect(screen.queryByText('Total')).toBeNull();
  });
});
