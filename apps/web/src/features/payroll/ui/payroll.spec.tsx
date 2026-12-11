import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthOf, PayMode, previousMonth, type IPayrollLine, type IPayrollMonth, type IPayStatement } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { PayrollMonth } from './payroll-month';

/** The company permissions held: the screens read them themselves. */
const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => rights.held.has(permission) }));
import { PayStatement } from './pay-statement';

const MONTH = previousMonth(monthOf(new Date()));
const MONTH_URL = `/payroll/${MONTH}`;

const line = (over: Partial<IPayrollLine>): IPayrollLine => ({
  workerId: 'k-1',
  workerName: 'Karim Benali',
  presentDays: 20,
  hours: 167.5,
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
const month = (lines: IPayrollLine[], over: Partial<IPayrollMonth> = {}): IPayrollMonth => ({ month: MONTH, closedAt: null, closedByLabel: null, lines, unassignedAdvances: 0, ...over });

let api: MockAdapter;
beforeEach(() => {
  rights.held = new Set(['payroll:read']);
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
  it('shows none of the export while PAYROLL_EXPORT_READY is closed — no button, no column, no setting read', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month([line({})], { closedAt: `${MONTH}-28T10:00:00.000Z`, closedByLabel: 'Amel B.' }));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    await screen.findByText('Karim Benali');
    expect(screen.queryByRole('button', { name: 'Exporter pour le comptable' })).toBeNull();
    expect(screen.queryByText('Coût employeur')).toBeNull();
    expect(screen.queryByText('Charges patronales')).toBeNull();
    expect(api.history.get.map((call) => call.url)).toEqual([MONTH_URL]);
  });

  it('shows a line by worker — what is due, taken off, and paid — and what is carried', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({}), line({ workerId: 'k-2', workerName: 'Sami T.', net: 0, owedNext: 50_000, extraHours: 0 })]));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);

    const karim = (await screen.findByText('Karim Benali')).closest('tr')!;
    expect(within(karim).getByText(/\(\+8 h au-delà\)/)).toBeTruthy();
    expect(within(karim).getByText(/^167,5/)).toBeTruthy();
    expect(within(karim).getByText(/900,000/)).toBeTruthy();
    expect(within(karim).getByText(/700,000/)).toBeTruthy();
    const sami = screen.getByText('Sami T.').closest('tr')!;
    expect(within(sami).getByText(/Reste dû par l’ouvrier, reporté : .*50,000/)).toBeTruthy();
  });

  it('says what keeps the month from being right, and does not close it while a day is to validate or to rate', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ unvalidatedDays: 2, pendingLumpSumTasks: 1 })]));
    rights.held.add('payroll:manage');
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    expect((await screen.findByText('2 jours à valider')).closest('a')?.getAttribute('href')).toBe('/team');
    expect(screen.getByText('1 forfait en attente').closest('a')?.getAttribute('href')).toBe('/planning');
    const off = screen.getByRole('button', { name: 'Clore le mois' }) as HTMLButtonElement;
    // Off, yet reachable: still in the tab order, its reason read with it — and a click opens nothing.
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.disabled).toBe(false);
    fireEvent.click(off);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/ne peut pas être clos/)).toBeTruthy();
  });

  it('says why the API will not close the month, on its button — whatever the lines look like', async () => {
    for (const [reason, said] of [
      ['notOver', /n'est pas terminé/],
      ['beforeLastClosed', /Un mois plus récent est déjà clos/],
      ['previousOpen', /les mois se closent dans l'ordre/],
      ['daysPending', /restent à valider ou sans taux/],
    ] as const) {
      api.reset();
      api.onGet(MONTH_URL).reply(200, { ...month([line({})]), closable: { ok: false, reason } });
      rights.held = new Set(['payroll:read', 'payroll:manage']);
      const view = renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
      const button = (await screen.findByRole('button', { name: 'Clore le mois' })) as HTMLButtonElement;
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(said);
      view.unmount();
    }
  });

  it('closes a month with nobody paid in it — a month of leave must not hold the next ones', async () => {
    api.onGet(MONTH_URL).reply(200, { ...month([]), closable: { ok: true } });
    api.onPost(`${MONTH_URL}/close`).reply(200, { ...month([], { closedAt: '2026-12-07T10:00:00.000Z', closedByLabel: 'Admin' }), closable: { ok: false, reason: 'alreadyClosed' } });
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    expect(await screen.findByText('Aucun ouvrier payé ce mois-ci')).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Clore le mois' }) as HTMLButtonElement;
    expect(button.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getAllByRole('button', { name: 'Clore le mois' }).at(-1)!);
    await waitFor(() => expect(api.history.post).toHaveLength(1));
  });

  it('says a regularization with its sign, either way — a line of it alone, no day, included', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ regularization: 20_000 }), line({ workerId: 'k-2', workerName: 'Nour', presentDays: 0, hours: 0, gross: 0, net: -1_500, regularization: -1_500 })]));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    const plus = await screen.findByText(/^Régularisation .\+\W*20,000/);
    const minus = screen.getByText(/^Régularisation .−\W*1,500/);
    // Each one left-to-right piece, its sign kept with its figure.
    for (const said of [plus, minus]) {
      expect(said.textContent!.at(-1)!.charCodeAt(0)).toBe(0x2069);
    }
    expect(screen.getByRole('button', { name: 'Nour' })).toBeTruthy();
  });

  it('says a month closed by no one known without an empty name', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({})], { closedAt: '2026-12-07T10:00:00.000Z', closedByLabel: null }));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    const said = await screen.findByText(/^Clos le /);
    expect([...said.textContent!].some((c) => c.charCodeAt(0) >= 0x2066 && c.charCodeAt(0) <= 0x2069)).toBe(false);
  });

  it('closes the month once confirmed, then reads it again — and offers no closing to one who may not', async () => {
    api.onGet(MONTH_URL).replyOnce(200, month([line({})])).onGet(MONTH_URL).reply(200, month([line({})], { closedAt: '2026-12-07T10:00:00.000Z', closedByLabel: 'Admin' }));
    api.onPost(`${MONTH_URL}/close`).reply(200, month([line({})], { closedAt: '2026-12-07T10:00:00.000Z', closedByLabel: 'Admin' }));
    rights.held.add('payroll:manage');
    const view = renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clore le mois' }));
    expect(api.history.post).toHaveLength(0);
    // The first closing sets where the pay starts: said before it is done.
    expect(screen.getByText(/fixe le point de départ/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clore le mois' }).at(-1)!);
    expect(await screen.findByText(/Clos par .Admin./)).toBeTruthy();
    expect(api.history.post).toHaveLength(1);
    view.unmount();

    rights.held = new Set(['payroll:read']);
    api.onGet(MONTH_URL).reply(200, month([line({})]));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    await screen.findByText('Karim Benali');
    expect(screen.queryByRole('button', { name: 'Clore le mois' })).toBeNull();
  });

  it('goes to the month before, never past the current one, and opens a worker’s statement', async () => {
    const onMonth = vi.fn();
    const onWorker = vi.fn();
    api.onGet(MONTH_URL).reply(200, month([line({})]));
    api.onGet(`/payroll/${monthOf(new Date())}`).reply(200, month([]));
    const view = renderWithProviders(<PayrollMonth month={MONTH} onMonth={onMonth} onWorker={onWorker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Karim Benali' }));
    expect(onWorker).toHaveBeenCalledWith('k-1');
    fireEvent.click(screen.getByRole('button', { name: 'Mois précédent' }));
    expect(onMonth).toHaveBeenCalledWith(previousMonth(MONTH));
    fireEvent.click(screen.getByRole('button', { name: 'Mois suivant' }));
    expect(onMonth).toHaveBeenLastCalledWith(monthOf(new Date()));
    view.unmount();

    renderWithProviders(<PayrollMonth month={monthOf(new Date())} onMonth={onMonth} onWorker={onWorker} />);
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
      { worksiteId: 'w-1', worksiteName: 'RN7 nord', taskId: 't-1', taskLabel: 'Terrassement', payMode: PayMode.DAY, rate: 40_000, validated: true, days: 15, hours: 120, amount: 600_000 },
      { worksiteId: 'w-2', worksiteName: 'Villa', taskId: null, taskLabel: null, payMode: PayMode.HOUR, rate: null, validated: true, days: 2, hours: 16, amount: 0 },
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
    expect(await screen.findByText(/^Relevé de .Karim Benali/)).toBeTruthy();
    expect(screen.getByText(/pas un bulletin de paie/)).toBeTruthy();
    const villa = screen.getByText('Villa').closest('tr')!;
    expect(within(villa).getByText('Sans taux')).toBeTruthy();
    expect(within(villa).getByText('Sur le chantier')).toBeTruthy();
    const lump = screen.getByText(/Forfait « .Bordures. » \(.RN7 nord.\)/);
    // Its sum one left-to-right piece, as the advances'.
    expect(lump.textContent).toMatch(new RegExp(String.fromCharCode(0x2066) + '100,000'));
    expect(screen.getByText(/Avance du .*versée par .Sami T\../)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/^Net à payer : .*500,000/)).toBeTruthy());
    // Every line validated: nothing said apart.
    expect(screen.queryByText('À valider')).toBeNull();
    expect(screen.queryByText(/encore à valider/)).toBeNull();
  });

  it('says where an advance was given, and — closed — when the detail no longer comes to the frozen totals', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, {
      ...STATEMENT,
      closedAt: '2026-12-02T09:00:00.000Z',
      recomputedDiffers: true,
      advances: [{ ...STATEMENT.advances[0], worksiteName: 'RN7 nord' }],
    });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    expect(await screen.findByText(/Avance du .* sur .RN7 nord., versée par .Sami T\../)).toBeTruthy();
    expect(screen.getByText(/l'écart est régularisé sur le premier mois ouvert qui suit/)).toBeTruthy();
  });

  it('names nobody for an advance with no author, the sign kept with its figure', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, { ...STATEMENT, advances: [{ ...STATEMENT.advances[0], givenByLabel: null, worksiteName: 'RN7 nord' }] });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    const said = await screen.findByText(/^Avance du .* sur .RN7 nord. : /);
    // Its worksite isolated: a Latin name keeps the colon where the Arabic sentence puts it.
    expect(said.textContent).toContain(String.fromCharCode(0x2068) + 'RN7 nord' + String.fromCharCode(0x2069));
    expect(said.textContent).not.toContain('versée par');
    expect(said.textContent).not.toContain('—');
    // One left-to-right piece: the minus never parts from its figure in an Arabic sentence.
    expect(said.textContent).toMatch(new RegExp(String.fromCharCode(0x2066) + '−' + String.fromCharCode(0xa0) + String.fromCharCode(0x2068, 0x2066) + '200,000'));
  });

  it('says what the pay pays back, by the day it was paid (step E)', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, { ...STATEMENT, reimbursements: [{ id: 'r-1', paidOn: '2026-11-20', amount: 35_000 }] });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    expect(await screen.findByText(/^Remboursement de l’argent avancé, du .*20.*: \W*35,000/)).toBeTruthy();
  });

  it('says each regularization by the month it corrects, with its sign', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, { ...STATEMENT, regularizations: [{ month: '2026-10', amount: 20_000 }, { month: '2026-09', amount: -1_000 }] });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    expect(await screen.findByText(/^Régularisation de octobre 2026 : .\+\W*20,000/)).toBeTruthy();
    expect(screen.getByText(/^Régularisation de septembre 2026 : .−\W*1,000/)).toBeTruthy();
  });

  it('says nothing of a difference while the detail still comes to the totals', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, { ...STATEMENT, recomputedDiffers: false });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    await screen.findByText(/^Relevé de .Karim Benali/);
    expect(screen.queryByText(/régularisé sur le premier mois ouvert/)).toBeNull();
  });

  it('says a month of lump sums only, with no day, rather than an empty table', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, { ...STATEMENT, lines: [] });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);

    expect(await screen.findByText(/^Aucun jour pointé ce mois-ci/)).toBeTruthy();
    // What the month holds all the same: its lump sums, its advances, its net.
    expect(screen.getByText(/Forfait « .Bordures. » \(.RN7 nord.\)/)).toBeTruthy();
    expect(screen.getByText(/Avance du .*versée par .Sami T\../)).toBeTruthy();
    expect(screen.getByText(/^Net à payer : .*500,000/)).toBeTruthy();
  });

  it('shows days not validated apart — marked, struck, and their worth said outside the due', async () => {
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(200, {
      ...STATEMENT,
      lines: [
        ...STATEMENT.lines,
        { worksiteId: 'w-1', worksiteName: 'RN7 nord', taskId: 't-1', taskLabel: 'Terrassement', payMode: PayMode.DAY, rate: 40_000, validated: false, days: 3, hours: 24, amount: 120_000 },
        { worksiteId: 'w-3', worksiteName: 'École', taskId: null, taskLabel: null, payMode: null, rate: null, validated: false, days: 1, hours: 8, amount: 0 },
      ],
    });
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);

    expect(await screen.findByText(/^Relevé de .Karim Benali/)).toBeTruthy();
    expect(screen.getAllByText('À valider')).toHaveLength(2);
    // The same task, validated and not: two lines, the one waiting marked.
    const rows = screen.getAllByText('Terrassement').map((cell) => cell.closest('tr')!);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => within(row).queryByText('À valider'))).toHaveLength(1);
    // A day present with no way of paying.
    expect(within(screen.getByText('École').closest('tr')!).getByText('—')).toBeTruthy();
    expect(screen.getByText(/^Jours encore à valider, pas encore dus : .*120,000/)).toBeTruthy();
  });
});

describe('the pay’s right', () => {
  it('asks nothing of the pay of one with budget:read everywhere but no payroll:read — the mirror of the API', async () => {
    rights.held = new Set(['budget:read', 'worksite:read']);
    const month = renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    expect(screen.getByText('Accès refusé')).toBeTruthy();
    month.unmount();
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    expect(screen.getByText('Accès refusé')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.get.filter((request) => request.url?.startsWith('/payroll'))).toEqual([]);
  });

  it('says the advances entered with no worker, out of the pay, and leads to the expenses', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({})], { unassignedAdvances: 2 }));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    expect(await screen.findByText('2 avances saisies sans ouvrier, hors paie')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Voir les dépenses' }).getAttribute('href')).toBe('/expenses');
  });

  it('leads a day at no rate to the worker’s page', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ unratedDays: 1 })]));
    renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    expect((await screen.findByText('1 jour sans taux')).closest('a')?.getAttribute('href')).toBe('/team/k-1');
  });

  it('tells the two refusals of a closing apart — not ready, or closed by someone else meanwhile — and reads the month again', async () => {
    for (const [code, said] of [
      ['payroll.errors.notReady', /quelque chose a changé depuis la lecture/],
      ['payroll.errors.alreadyClosed', /clos entre-temps par quelqu’un d’autre/],
    ] as const) {
      rights.held = new Set(['payroll:read', 'payroll:manage']);
      api.reset();
      api.onGet(MONTH_URL).reply(200, month([line({})]));
      api.onPost(`${MONTH_URL}/close`).reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'month', code, message: 'x' }] });
      const view = renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Clore le mois' }));
      fireEvent.click(screen.getAllByRole('button', { name: 'Clore le mois' }).at(-1)!);
      expect(await screen.findByText(said)).toBeTruthy();
      await waitFor(() => expect(api.history.get.filter((request) => request.url === MONTH_URL).length).toBeGreaterThan(1));
      view.unmount();
    }
  });

  it('says a refusal of the pay (403) as such, on the month and on a statement — not as a failure', async () => {
    api.onGet(MONTH_URL).reply(403, {});
    api.onGet(`${MONTH_URL}/workers/k-1`).reply(403, {});
    const view = renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
    expect(await screen.findByText(/Vous n’avez plus accès à la paie/)).toBeTruthy();
    view.unmount();
    renderWithProviders(<PayStatement month={MONTH} workerId="k-1" onBack={() => undefined} />);
    expect(await screen.findByText(/Vous n’avez plus accès à la paie/)).toBeTruthy();
    expect(screen.queryByText('La paie n’a pas pu être lue. Réessayez.')).toBeNull();
  });
});
