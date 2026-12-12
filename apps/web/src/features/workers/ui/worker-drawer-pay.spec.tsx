import { PayBasis, Permission, type IAccessGrant, type IWorker, type IWorkerRate } from '@chantia/shared';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { WorkerDrawer } from './worker-drawer';

/** The file says how a worker is paid (docs/21): the flag open, here only. */
vi.mock('../model/worker-pay', async (original) => ({ ...(await original<typeof import('../model/worker-pay')>()), WORKER_PAY_READY: true }));

const grant: IAccessGrant = {
  accesses: [{ permissions: [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE], allWorksites: true, worksiteIds: [] }],
};
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => grant.accesses.some((access) => access.permissions.includes(permission)),
  useAccessGrant: () => grant,
}));

const existing: IWorker = {
  id: 'worker-1',
  organizationId: 'org-1',
  name: 'Karim Benali',
  qualification: 'Maçon',
  active: true,
  updatedAt: '2026-12-05T10:00:00.000Z',
};
const HOURLY: IWorkerRate = { workerId: 'worker-1', hourlyRate: 18_500, payBasis: PayBasis.HOUR, rate: 18_500 };

let mock: MockAdapter;

function answer(rate: IWorkerRate, status = 200, body: unknown = { id: 'worker-1' }): void {
  mock.reset();
  mock.onGet('/payroll/rates').reply(200, [rate]);
  mock.onAny().reply(status, body);
}

const sentBody = (method: 'post' | 'patch') => JSON.parse(mock.history[method][0]?.data as string) as Record<string, unknown>;
const save = () => screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement;

beforeEach(() => {
  // The site's today, the Date alone: the rest of the clock runs.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T09:00:00Z'));
  mock = new MockAdapter(apiClient);
  answer(HOURLY);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  vi.useRealTimers();
  mock.restore();
  cleanup();
});

describe('the pay on a new worker', () => {
  it('sends the way and the amount as `pay` — never `hourlyRate`, no date, no reason', async () => {
    renderWithProviders(<WorkerDrawer open worker={null} onClose={() => {}} onOpen={() => {}} />);
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Amina Cherif' } });
    fireEvent.change(screen.getByLabelText('Mode de paie'), { target: { value: PayBasis.MONTH } });
    fireEvent.change(screen.getByLabelText('Salaire mensuel'), { target: { value: '1200' } });
    // A first pay: no date, no reason asked.
    expect(screen.queryByLabelText('À partir du')).toBeNull();
    expect(screen.queryByLabelText('Motif du changement')).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const body = sentBody('post');
    expect(body.pay).toEqual({ payBasis: PayBasis.MONTH, rate: 1_200_000 });
    expect(body).not.toHaveProperty('hourlyRate');
  });
});

describe('the pay on a worker’s file', () => {
  it('opens on the way and the amount read — a salary by the month', async () => {
    answer({ workerId: 'worker-1', hourlyRate: null, payBasis: PayBasis.MONTH, rate: 1_300_000 });
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    expect(((await screen.findByLabelText('Mode de paie')) as HTMLSelectElement).value).toBe(PayBasis.MONTH);
    expect((screen.getByLabelText('Salaire mensuel') as HTMLInputElement).value).toBe('1\u202f300');
  });

  it('sends no pay when only the name changed', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Nom'), { target: { value: 'Karim B.' } });
    expect(screen.queryByLabelText('Motif du changement')).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(sentBody('patch')).not.toHaveProperty('pay');
    expect(sentBody('patch')).not.toHaveProperty('hourlyRate');
  });

  it('asks why a pay changes — nothing sent before — then sends it from today, the reason trimmed', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Taux horaire'), { target: { value: '21' } });
    expect(screen.getByText('Dites pourquoi la paie change.')).toBeTruthy();
    expect(save().disabled).toBe(true);
    expect((screen.getByLabelText('À partir du') as HTMLInputElement).value).toBe('2026-12-11');
    fireEvent.change(screen.getByLabelText('Motif du changement'), { target: { value: '  augmentation  ' } });
    fireEvent.click(save());
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(sentBody('patch')).toMatchObject({
      pay: { payBasis: PayBasis.HOUR, rate: 21_000, effectiveFrom: '2026-12-11', reason: 'augmentation' },
      expectedUpdatedAt: '2026-12-05T10:00:00.000Z',
    });
  });

  it('dates a new amount later, and says the file keeps the pay in force until then', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Taux horaire'), { target: { value: '21' } });
    fireEvent.change(screen.getByLabelText('À partir du'), { target: { value: '2027-01-01' } });
    fireEvent.change(screen.getByLabelText('Motif du changement'), { target: { value: 'augmentation' } });
    expect(screen.getByText(/La fiche garde la paie actuelle jusqu’au 1 janvier 2027/)).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(sentBody('patch')).toMatchObject({ pay: { effectiveFrom: '2027-01-01' } });
  });

  it('starts another way of paying today: dated later, it is refused before sending', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Mode de paie'), { target: { value: PayBasis.MONTH } });
    fireEvent.change(screen.getByLabelText('Salaire mensuel'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('Motif du changement'), { target: { value: 'passage au mois' } });
    fireEvent.change(screen.getByLabelText('À partir du'), { target: { value: '2027-01-01' } });
    expect(screen.getByText('Un autre mode de paie commence aujourd’hui : seul un nouveau montant peut être daté plus tard.')).toBeTruthy();
    expect(save().disabled).toBe(true);
    expect(mock.history.patch).toHaveLength(0);
  });

  it('says under the way of paying why the API refused it — assigned another way', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    await screen.findByLabelText('Mode de paie');
    answer(HOURLY, 400, { message: 'x', errors: [{ field: 'pay.payBasis', code: 'payroll.errors.monthlyWorkerMode', message: 'x' }] });
    fireEvent.change(screen.getByLabelText('Mode de paie'), { target: { value: PayBasis.MONTH } });
    fireEvent.change(screen.getByLabelText('Salaire mensuel'), { target: { value: '1200' } });
    fireEvent.change(screen.getByLabelText('Motif du changement'), { target: { value: 'passage au mois' } });
    fireEvent.click(save());
    expect(await screen.findByText('Cet ouvrier est affecté avec un autre mode de paie : changez d’abord ses affectations.')).toBeTruthy();
  });
});
