import { cleanup, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IWorksiteContract } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { useContractualEnd } from './use-contractual-end';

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
  // Never read: the last day is shared's, from the order to start and the time.
  contractualEndDate: '1999-01-01',
  vatPermille: null,
  retentionPermille: null,
  performanceBondPermille: null,
  penaltyPerDayDivisor: null,
  penaltyCapPermille: null,
  warrantyMonths: null,
  priceRevision: null,
  sources: {},
  updatedAt: '2026-12-08T10:00:00.000Z',
};

function Shown() {
  return <p>{`fin : ${useContractualEnd('ws-1') ?? 'aucune'}`}</p>;
}

let mock: MockAdapter;
beforeEach(() => {
  held.granted = new Set([Permission.CONTRACT_READ]);
  mock = new MockAdapter(apiClient);
});
afterEach(() => {
  mock.restore();
  cleanup();
});

describe('useContractualEnd', () => {
  it('works the last day out with shared: the order to start is the first day', async () => {
    mock.onGet(URL).reply(200, SHEET);
    renderWithProviders(<Shown />);
    expect(await screen.findByText('fin : 2027-01-30')).toBeTruthy();
  });

  it('has none without the order to start, nor without a sheet', async () => {
    mock.onGet(URL).replyOnce(200, { ...SHEET, orderToStartDate: null });
    const first = renderWithProviders(<Shown />);
    await vi.waitFor(() => expect(mock.history.get.length).toBe(1));
    expect(screen.getByText('fin : aucune')).toBeTruthy();
    first.unmount();
    mock.onGet(URL).replyOnce(200, null);
    renderWithProviders(<Shown />);
    await vi.waitFor(() => expect(mock.history.get.length).toBe(2));
    expect(screen.getByText('fin : aucune')).toBeTruthy();
  });

  it('never asks for the sheet without contract:read on the worksite', async () => {
    held.granted = new Set();
    mock.onGet(URL).reply(200, SHEET);
    renderWithProviders(<Shown />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(mock.history.get).toHaveLength(0);
    expect(screen.getByText('fin : aucune')).toBeTruthy();
  });
});
