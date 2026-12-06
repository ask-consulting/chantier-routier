import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthOf, PayMode, previousMonth, type IPayrollLine, type IPayrollMonth, type IPayStatement } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { PayrollMonth } from './payroll-month';
import { PayStatement } from './pay-statement';

const MONTH = previousMonth(monthOf(new Date()));
const MONTH_URL = `/payroll/${MONTH}`;

const line = (over: Partial<IPayrollLine>): IPayrollLine => ({
  workerId: 'k-1',
  workerName: 'Karim Benali',
  presentDays: 20,
  hours: 168,
  extraHours: 8,
  gross: 800_000,
  lumpSums: 100_000,
  reimbursements: 0,
  advances: 200_000,
  carriedOwed: 0,
  regularization: 0,
  net: 700_000,
  owedNext: 0,
  unvalidatedDays: 0,
  unratedDays: 0,
  pendingLumpSumTasks: 0,
  ...over,
});
const month = (lines: IPayrollLine[], over: Partial<IPayrollMonth> = {}): IPayrollMonth => ({ month: MONTH, closedAt: null, closedByLabel: null, lines, ...over });

let api: MockAdapter;
beforeEach(() => {
  setCurrency('TND');
  api = new MockAdapter(apiClient);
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

describe('the month’s pay', () => {
  it('shows a line by worker — what is due, taken off, and paid — and what is carried', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({}), line({ workerId: 'k-2', workerName: 'Sami T.', net: 0, owedNext: 50_000, extraHours: 0 })]));
    renderWithProviders(<PayrollMonth month={MONTH} canClose={false} onMonth={() => undefined} onWorker={() => undefined} />);

    const karim = (await screen.findByText('Karim Benali')).closest('tr')!;
    expect(within(karim).getByText(/\(\+8 h au-delà\)/)).toBeTruthy();
    expect(within(karim).getByText(/900,000/)).toBeTruthy();
    expect(within(karim).getByText(/700,000/)).toBeTruthy();
    const sami = screen.getByText('Sami T.').closest('tr')!;
    expect(within(sami).getByText(/Reste dû par l’ouvrier, reporté : .*50,000/)).toBeTruthy();
  });

  it('says what keeps the month from being right, and does not close it while a day is to validate or to rate', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ unvalidatedDays: 2, pendingLumpSumTasks: 1 })]));
    renderWithProviders(<PayrollMonth month={MONTH} canClose onMonth={() => undefined} onWorker={() => undefined} />);
    expect(await screen.findByText('2 jours à valider')).toBeTruthy();
    expect(screen.getByText('1 forfait en attente')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Clore le mois' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/ne peut pas être clos/)).toBeTruthy();
  });

  it('closes the month once confirmed, then reads it again — and offers no closing to one who may not', async () => {
    api.onGet(MONTH_URL).replyOnce(200, month([line({})])).onGet(MONTH_URL).reply(200, month([line({})], { closedAt: '2026-12-07T10:00:00.000Z', closedByLabel: 'Admin' }));
    api.onPost(`${MONTH_URL}/close`).reply(200, month([line({})], { closedAt: '2026-12-07T10:00:00.000Z', closedByLabel: 'Admin' }));
    const view = renderWithProviders(<PayrollMonth month={MONTH} canClose onMonth={() => undefined} onWorker={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clore le mois' }));
    expect(api.history.post).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Clore le mois' }).at(-1)!);
    expect(await screen.findByText(/Clos par Admin/)).toBeTruthy();
    expect(api.history.post).toHaveLength(1);
    view.unmount();

    api.onGet(MONTH_URL).reply(200, month([line({})]));
    renderWithProviders(<PayrollMonth month={MONTH} canClose={false} onMonth={() => undefined} onWorker={() => undefined} />);
    await screen.findByText('Karim Benali');
    expect(screen.queryByRole('button', { name: 'Clore le mois' })).toBeNull();
  });

  it('goes to the month before, never past the current one, and opens a worker’s statement', async () => {
    const onMonth = vi.fn();
    const onWorker = vi.fn();
    api.onGet(MONTH_URL).reply(200, month([line({})]));
    api.onGet(`/payroll/${monthOf(new Date())}`).reply(200, month([]));
    const view = renderWithProviders(<PayrollMonth month={MONTH} canClose={false} onMonth={onMonth} onWorker={onWorker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Karim Benali' }));
    expect(onWorker).toHaveBeenCalledWith('k-1');
    fireEvent.click(screen.getByRole('button', { name: 'Mois précédent' }));
    expect(onMonth).toHaveBeenCalledWith(previousMonth(MONTH));
    fireEvent.click(screen.getByRole('button', { name: 'Mois suivant' }));
    expect(onMonth).toHaveBeenLastCalledWith(monthOf(new Date()));
    view.unmount();

    renderWithProviders(<PayrollMonth month={monthOf(new Date())} canClose={false} onMonth={onMonth} onWorker={onWorker} />);
    await screen.findByText('Aucun ouvrier payé ce mois-ci');
    expect(screen.queryByRole('button', { name: 'Mois suivant' })).toBeNull();
  });
});

describe('a worker’s statement', () => {
  const STATEMENT: IPayStatement = {
    workerId: 'k-1',
    workerName: 'Karim Benali',
    month: MONTH,
    closedAt: null,
    lines: [
      { worksiteId: 'w-1', worksiteName: 'RN7 nord', taskId: 't-1', taskLabel: 'Terrassement', payMode: PayMode.DAY, rate: 40_000, days: 15, hours: 120, amount: 600_000 },
      { worksiteId: 'w-2', worksiteName: 'Villa', taskId: null, taskLabel: null, payMode: PayMode.HOUR, rate: null, days: 2, hours: 16, amount: 0 },
    ],
    lumpSums: [{ taskId: 't-9', taskLabel: 'Bordures', worksiteName: 'RN7 nord', validatedOn: '2026-11-28', amount: 100_000 }],
    advances: [{ expenseId: 'e-1', date: '2026-11-10', amount: 200_000, givenByLabel: 'Sami T.' }],
    reimbursements: [],
    regularizations: [],
    carriedOwed: 0,
    gross: 700_000,
    net: 500_000,
    owedNext: 0,
  };

  it('lays the month out worksite by worksite, says a day at no rate, the lump sums and the advances — and that it is not a payslip', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, STATEMENT);
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    expect(await screen.findByText(/^Relevé de Karim Benali/)).toBeTruthy();
    expect(screen.getByText(/pas un bulletin de paie/)).toBeTruthy();
    const villa = screen.getByText('Villa').closest('tr')!;
    expect(within(villa).getByText('Sans taux')).toBeTruthy();
    expect(within(villa).getByText('Sur le chantier')).toBeTruthy();
    expect(screen.getByText(/Forfait « Bordures » \(RN7 nord\)/)).toBeTruthy();
    expect(screen.getByText(/Avance du .*versée par Sami T\./)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/^Net à payer : .*500,000/)).toBeTruthy());
  });
});
