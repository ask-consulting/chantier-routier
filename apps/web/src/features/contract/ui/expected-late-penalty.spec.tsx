import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IWorksiteContract, type IWorksiteContractAmounts } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { formatAmount } from '@/shared/lib/format';
import { renderWithProviders } from '@/test/render';
import ar from '../../../../messages/ar.json';
import { contractKeys } from '../api/contract.api';
import { ExpectedLatePenalty } from './expected-late-penalty';

/**
 * The late penalties expected under the forecast end (docs/28): the days for
 * whoever reads the market sheet, the money only with budget:read — an
 * estimate, every figure shared's.
 */

const held = vi.hoisted(() => ({ granted: new Set<string>(), settled: true }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => held.granted.has(permission), useAccessSettled: () => held.settled }));

const SHEET_URL = '/worksites/ws-1/contract';
const AMOUNTS_URL = '/worksites/ws-1/contract/amounts';
// 30 days from 2027-01-01: the last day is 2027-01-30.
const SHEET: IWorksiteContract = {
  worksiteId: 'ws-1',
  label: 'Aménagement des voiries communales',
  tenderNumber: null,
  lot: null,
  durationDays: 30,
  orderToStartDate: '2027-01-01',
  contractualEndDate: '2027-01-30',
  vatPermille: 190,
  retentionPermille: null,
  performanceBondPermille: null,
  penaltyPerDayDivisor: 1000,
  penaltyCapPermille: 100,
  warrantyMonths: null,
  priceRevision: null,
  sources: {},
  updatedAt: '2026-12-08T10:00:00.000Z',
};
// The sheet's own figures, as the API works them out: 1 000 DT a day, capped at 100 000 DT.
const AMOUNTS: IWorksiteContractAmounts = {
  amountExclTax: 1_000_000_000,
  vat: 190_000_000,
  amountInclTax: 1_190_000_000,
  performanceBond: null,
  retention: null,
  penaltyPerDay: 1_000_000,
  penaltyCap: 100_000_000,
  source: null,
  updatedAt: '2026-12-08T10:00:00.000Z',
};
/** As testing-library reads a node: its spaces — the amounts' narrow ones included — made plain. */
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
const DAYS_12 = 'Fin prévue 12 jours après la fin contractuelle';

let mock: MockAdapter;
beforeEach(() => {
  held.granted = new Set([Permission.CONTRACT_READ]);
  held.settled = true;
  mock = new MockAdapter(apiClient);
  mock.onGet(SHEET_URL).reply(200, SHEET);
  mock.onGet(AMOUNTS_URL).reply(200, AMOUNTS);
});
afterEach(() => {
  mock.restore();
  cleanup();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const asked = (url: string) => mock.history.get.filter((request) => request.url === url).length;

describe('ExpectedLatePenalty', () => {
  it('says the days past the last day — and without budget:read, never asks for the amounts', async () => {
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(await screen.findByText(DAYS_12)).toBeTruthy();
    await settle();
    expect(asked(AMOUNTS_URL)).toBe(0);
    expect(screen.queryByText(/Pénalités/)).toBeNull();
  });

  it('with budget:read, what they would cost: the days times the sheet’s penalty a day, said as an estimate', async () => {
    held.granted.add(Permission.BUDGET_READ);
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(await screen.findByText(plain(`Pénalités de retard prévues : ${formatAmount(12_000_000, 'fr')}`))).toBeTruthy();
    expect(screen.getByText(DAYS_12)).toBeTruthy();
    expect(screen.getByText(/ce n’est pas un montant dû/)).toBeTruthy();
    // Never worked out again from the sheet's rates: a divisor that disagrees changes nothing.
    expect(screen.queryByText(/14 280/)).toBeNull();
  });

  it('budget:read taken away while open: the amounts leave the cache at once — the sheet stays (as the phone, #708)', async () => {
    held.granted.add(Permission.BUDGET_READ);
    const view = renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(await screen.findByText(plain(`Pénalités de retard prévues : ${formatAmount(12_000_000, 'fr')}`))).toBeTruthy();
    const cache = view.queryClient;
    expect(cache.getQueryData(contractKeys.amounts('ws-1'))).toEqual(AMOUNTS);
    held.granted.delete(Permission.BUDGET_READ);
    view.rerender(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(screen.queryByText(/Pénalités/)).toBeNull();
    expect(cache.getQueryData(contractKeys.amounts('ws-1'))).toBeUndefined();
    expect(cache.getQueryData(contractKeys.sheet('ws-1'))).toEqual(SHEET);
  });

  it('the rights being read again (a focus back on the window): the amounts wait — never asked alongside, so never a 403 for a right just taken away', async () => {
    held.granted.add(Permission.BUDGET_READ);
    held.settled = false;
    const view = renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(await screen.findByText(DAYS_12)).toBeTruthy();
    await settle();
    expect(asked(AMOUNTS_URL)).toBe(0);
    held.settled = true;
    view.rerender(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(await screen.findByText(plain(`Pénalités de retard prévues : ${formatAmount(12_000_000, 'fr')}`))).toBeTruthy();
    expect(asked(AMOUNTS_URL)).toBe(1);
  });

  it('stops at the cap, and says so', async () => {
    held.granted.add(Permission.BUDGET_READ);
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-06-30" />);
    expect(await screen.findByText(plain(`Pénalités de retard prévues : ${formatAmount(100_000_000, 'fr')} (plafond atteint)`))).toBeTruthy();
  });

  it('says it cannot be worked out without the penalty a day', async () => {
    held.granted.add(Permission.BUDGET_READ);
    mock.onGet(AMOUNTS_URL).reply(200, { ...AMOUNTS, penaltyPerDay: null });
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    expect(await screen.findByText(/non calculées/)).toBeTruthy();
  });

  it('says nothing when the work ends on the last day', async () => {
    held.granted.add(Permission.BUDGET_READ);
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-01-30" />);
    await vi.waitFor(() => expect(asked(SHEET_URL)).toBe(1));
    await settle();
    expect(screen.queryByText(/fin contractuelle|Pénalités/)).toBeNull();
    expect(asked(AMOUNTS_URL)).toBe(0);
  });

  it('says nothing without the order to start, nor without a forecast end', async () => {
    mock.onGet(SHEET_URL).reply(200, { ...SHEET, orderToStartDate: null });
    const first = renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    await vi.waitFor(() => expect(asked(SHEET_URL)).toBe(1));
    await settle();
    expect(screen.queryByText(/fin contractuelle/)).toBeNull();
    first.unmount();
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd={null} />);
    await settle();
    expect(asked(SHEET_URL)).toBe(1);
  });

  it('asks for nothing without contract:read on the worksite', async () => {
    held.granted = new Set([Permission.BUDGET_READ]);
    renderWithProviders(<ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />);
    await settle();
    expect(mock.history.get).toHaveLength(0);
  });

  it('speaks tounsi', async () => {
    held.granted.add(Permission.BUDGET_READ);
    render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
          <ExpectedLatePenalty worksiteId="ws-1" forecastEnd="2027-02-11" />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('الخدمة باش توفى 12 نهار بعد آخر نهار في الصفقة')).toBeTruthy();
    expect(await screen.findByText(plain(`خطايا التأخير المتوقّعة: ${formatAmount(12_000_000, 'ar')}`))).toBeTruthy();
  });
});
