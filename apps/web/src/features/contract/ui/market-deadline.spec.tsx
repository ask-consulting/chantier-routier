import { cleanup, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IWorksiteContract } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { formatDate } from '@/shared/lib/format';
import { renderWithProviders } from '@/test/render';
import { MarketDeadline } from './market-deadline';

/**
 * The market's last day on the worksite's home (docs/28), as the phone says it (#476):
 * on the site's calendar, the last day said so, the days late once past.
 */

const held = vi.hoisted(() => ({ granted: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => held.granted.has(permission) }));

const URL = '/worksites/ws-1/contract';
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
  penaltyPerDayDivisor: null,
  penaltyCapPermille: null,
  warrantyMonths: null,
  priceRevision: null,
  sources: {},
  updatedAt: '2026-12-08T10:00:00.000Z',
};
const END = `Fin du marché : ${formatDate('2027-01-30', 'fr')}`;

let mock: MockAdapter;
beforeEach(() => {
  held.granted = new Set([Permission.CONTRACT_READ]);
  mock = new MockAdapter(apiClient);
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  mock.restore();
  cleanup();
  vi.useRealTimers();
});

const at = async (instant: string, sheet: IWorksiteContract | null = SHEET) => {
  vi.setSystemTime(new Date(instant));
  mock.onGet(URL).reply(200, sheet);
  const view = renderWithProviders(<MarketDeadline worksiteId="ws-1" />);
  await vi.waitFor(() => expect(mock.history.get.length).toBe(1));
  return view;
};

describe('MarketDeadline', () => {
  it('says the days left', async () => {
    await at('2027-01-18T10:00:00Z');
    expect(await screen.findByText(`${END} · J-12`)).toBeTruthy();
  });

  it('says the last day — on the site’s clock: 23:30 in UTC on the 29th is already the 30th in Tunis', async () => {
    await at('2027-01-29T23:30:00Z');
    expect(await screen.findByText(`${END} · dernier jour`)).toBeTruthy();
  });

  it('says the days late once past, as a warning', async () => {
    await at('2027-02-02T10:00:00Z');
    const line = await screen.findByText(`${END} · +3 j de retard`);
    expect(line.className).toContain('text-danger');
  });

  it('says the time alone before the order to start', async () => {
    await at('2027-01-18T10:00:00Z', { ...SHEET, orderToStartDate: null, contractualEndDate: null });
    expect(await screen.findByText('Délai du marché : 30 jours · ordre de service pas encore donné')).toBeTruthy();
  });

  it('says nothing without a market sheet', async () => {
    const view = await at('2027-01-18T10:00:00Z', null);
    await vi.waitFor(() => expect(view.container.textContent).toBe(''));
  });

  it('is not there at all without contract:read on the worksite — never asked for', async () => {
    held.granted = new Set();
    mock.onGet(URL).reply(200, SHEET);
    const view = renderWithProviders(<MarketDeadline worksiteId="ws-1" />);
    // Long enough for a call to have gone out, had one been made.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.container.textContent).toBe('');
    expect(mock.history.get).toEqual([]);
  });
});
