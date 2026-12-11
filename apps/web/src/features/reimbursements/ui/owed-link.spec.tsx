import { cleanup, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IReimbursementBalances } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { OwedLink } from './owed-link';

const SAMI = '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
const balances = (owed: number): IReimbursementBalances => ({
  balances: [
    // Another person, first: the link must find the worker's own account, not any one.
    { userId: '9f1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f', name: 'Mounir K.', workerId: 'w-9', ownPocketTotal: 9_000, reimbursedTotal: 0, owed: 9_000, since: '2026-11-01' },
    { userId: SAMI, name: 'Sami T.', workerId: 'w-1', ownPocketTotal: 50_000, reimbursedTotal: 50_000 - owed, owed, since: '2026-11-04' },
  ],
  unattributed: 0,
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

describe('from the pay to « À rembourser »', () => {
  it('leads from the month to the list, asking nothing of the API', () => {
    renderWithProviders(<OwedLink workerId={null} />);
    expect(screen.getByRole('link', { name: 'À rembourser' }).getAttribute('href')).toBe('/settings/reimbursements');
    expect(api.history.get).toHaveLength(0);
  });

  it('leads from a worker’s statement to what the person is owed, by the account linked to the worker', async () => {
    api.onGet('/reimbursements/balances').reply(200, balances(35_000));
    renderWithProviders(<OwedLink workerId="w-1" />);
    const link = await screen.findByRole('link', { name: /^Dû hors paie : \W*35,000\W*DT\W*$/ });
    expect(link.getAttribute('href')).toBe(`/settings/reimbursements?person=${SAMI}`);
  });

  it('says an overpaid balance with its own words', async () => {
    api.onGet('/reimbursements/balances').reply(200, balances(-5_000));
    renderWithProviders(<OwedLink workerId="w-1" />);
    expect(await screen.findByRole('link', { name: /^Trop remboursé : \W*5,000\W*DT\W*$/ })).toBeTruthy();
  });

  it('shows nothing for a worker owed nothing, or with no account', async () => {
    api.onGet('/reimbursements/balances').reply(200, balances(0));
    renderWithProviders(<OwedLink workerId="w-1" />);
    await waitFor(() => expect(api.history.get).toHaveLength(1));
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    renderWithProviders(<OwedLink workerId="w-2" />);
    await waitFor(() => expect(api.history.get.length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
