import { cleanup, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PayMode, Permission, RateChangeScope, type IRateChange } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { MemberPage } from './member-page';

let granted = new Set<Permission>();
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
}));

const ID = '33333333-3333-4333-8333-333333333333';
const WORKER = {
  id: ID,
  organizationId: 'org',
  name: 'Nabil Ayari',
  qualification: 'Chauffeur',
  hourlyRate: 16_000,
  active: true,
};
const line = (over: Partial<IRateChange>): IRateChange => ({
  id: 'r',
  workerId: ID,
  scope: RateChangeScope.WORKSITE,
  worksiteId: 'ws',
  worksiteName: 'Route RR 117',
  taskId: null,
  taskLabel: null,
  payMode: PayMode.DAY,
  previousRate: 128_000,
  rate: 140_000,
  effectiveFrom: '2026-12-16',
  reason: 'Ancienneté',
  changedById: 'u',
  createdAt: '2026-12-02T10:00:00.000Z',
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  granted = new Set([Permission.PAYROLL_READ]);
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('MemberPage', () => {
  it('shows the worker, their rate and the history of their rates, latest first', async () => {
    api.onGet(`/workers/${ID}`).reply(200, WORKER);
    // The rate comes from the pay, not the worker.
    api.onGet('/payroll/rates').reply(200, [{ workerId: ID, hourlyRate: 16_000 }]);
    api.onGet(`/workers/${ID}/rate-history`).reply(200, [
      line({}),
      line({
        id: 'r2',
        scope: RateChangeScope.TASK,
        taskId: 't',
        taskLabel: 'Bordures',
        previousRate: null,
        rate: 120_000,
        reason: null,
        effectiveFrom: '2026-11-01',
      }),
      line({
        id: 'r3',
        scope: RateChangeScope.WORKER,
        worksiteId: null,
        worksiteName: null,
        payMode: PayMode.HOUR,
        previousRate: null,
        rate: 16_000,
        reason: null,
      }),
    ]);
    renderWithProviders(<MemberPage memberId={ID} />);

    expect(await screen.findByRole('heading', { name: 'Nabil Ayari' })).toBeTruthy();
    expect(screen.getByText('Actif')).toBeTruthy();
    // The hourly rate on the badge, and the « by the hour » line of the history.
    expect(screen.getAllByText(/de l'heure$/).length).toBeGreaterThan(0);
    expect(await screen.findByText('Route RR 117')).toBeTruthy();
    expect(screen.getByText('« Ancienneté »')).toBeTruthy();
    expect(screen.getByText('Route RR 117 · Bordures')).toBeTruthy();
    expect(screen.getByText('Sa fiche')).toBeTruthy();
    expect(screen.getAllByText('Début :')).toHaveLength(2);
  });

  it('keeps the rates from whoever may not read the pay — and does not even ask', async () => {
    granted = new Set();
    api.onGet(`/workers/${ID}`).reply(200, WORKER);
    renderWithProviders(<MemberPage memberId={ID} />);

    expect(await screen.findByText(/réservés à qui voit la paie/)).toBeTruthy();
    expect(screen.queryAllByText(/de l'heure$/)).toHaveLength(0);
    expect(api.history.get.some((call) => call.url?.endsWith('/rate-history') || call.url === '/payroll/rates')).toBe(false);
  });

  it('keeps the rates from one who reads budgets but not the pay — budget:read is a worksite’s, the rates span them all', async () => {
    granted = new Set([Permission.BUDGET_READ]);
    api.onGet(`/workers/${ID}`).reply(200, WORKER);
    renderWithProviders(<MemberPage memberId={ID} />);

    expect(await screen.findByText(/réservés à qui voit la paie/)).toBeTruthy();
    expect(screen.queryAllByText(/de l'heure$/)).toHaveLength(0);
    expect(api.history.get.some((call) => call.url?.endsWith('/rate-history') || call.url === '/payroll/rates')).toBe(false);
  });

  it('says so when there is no history, or the worker does not exist', async () => {
    api.onGet(`/workers/${ID}`).reply(200, { ...WORKER, active: false });
    api.onGet(`/workers/${ID}/rate-history`).reply(200, []);
    renderWithProviders(<MemberPage memberId={ID} />);
    expect(await screen.findByText('Aucun tarif enregistré.')).toBeTruthy();
    expect(screen.getByText('Inactif')).toBeTruthy();
    cleanup();

    api.onGet('/workers/nope').reply(404, { message: 'not found' });
    renderWithProviders(<MemberPage memberId="nope" />);
    expect(await screen.findByText("Cet ouvrier n'existe pas.")).toBeTruthy();
  });
});
