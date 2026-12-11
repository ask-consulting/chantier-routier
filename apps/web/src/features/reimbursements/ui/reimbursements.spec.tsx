import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IReimbursementBalances, IReimbursementDetail } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';

const state = vi.hoisted(() => ({ held: new Set<string>(), query: '', push: vi.fn(), viaPayroll: undefined as boolean | undefined }));
/** « Sur la paie » waits for E2: a test turns it on, otherwise the real value holds. */
vi.mock('../model/reimbursements', async (actual) => {
  const real = await actual<typeof import('../model/reimbursements')>();
  return {
    ...real,
    get REIMBURSE_VIA_PAYROLL_READY() {
      return state.viaPayroll ?? real.REIMBURSE_VIA_PAYROLL_READY;
    },
  };
});
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string) => state.held.has(permission),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/settings/reimbursements',
  useRouter: () => ({ push: state.push }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
import { ReimbursementsScreen } from './reimbursements-screen';

const SAMI = '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
const balance = { userId: SAMI, name: 'Sami T.', workerId: 'w-1', ownPocketTotal: 50_000, reimbursedTotal: 15_000, owed: 35_000, since: '2026-11-04' };
const BALANCES: IReimbursementBalances = { balances: [balance], unattributed: 0 };
const DETAIL: IReimbursementDetail = {
  ...balance,
  expenses: [{ id: 'e-1', spentOn: '2026-11-04', label: 'Gasoil', amount: 50_000, worksiteName: 'RN7 nord' }],
  reimbursements: [{ id: 'r-1', userId: SAMI, amount: 15_000, paidOn: '2026-11-10', via: 'hand', byLabel: 'Admin', cancelledAt: null, cancelledByLabel: null, cancelReason: null }],
};
const refusal = (status: number, field: string, code: string) => [status, { message: 'x', errors: [{ field, code, message: 'x' }] }] as const;

let api: MockAdapter;
beforeEach(() => {
  state.viaPayroll = undefined;
  state.held = new Set(['payroll:read']);
  state.query = '';
  state.push.mockReset();
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

describe('« À rembourser » (docs/21, step E)', () => {
  it('lists what is owed, person by person, and opens one by the address', async () => {
    api.onGet('/reimbursements/balances').reply(200, { ...BALANCES, unattributed: 7_000 });
    renderWithProviders(<ReimbursementsScreen />);
    const row = (await screen.findByRole('button', { name: 'Sami T.' })).closest('tr')!;
    expect(within(row).getByText(/^\W*35,000\W*DT\W*$/)).toBeTruthy();
    expect(screen.getByText(/^\W*7,000\W*DT\W*avancés avant qu’on garde l’auteur/)).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Sami T.' }));
    expect(state.push).toHaveBeenLastCalledWith(`/settings/reimbursements?person=${SAMI}`);
  });

  it('says below zero with its sign — an expense cancelled after it was paid back', async () => {
    api.onGet('/reimbursements/balances').reply(200, { balances: [{ ...balance, owed: -5_000, since: null }], unattributed: 0 });
    renderWithProviders(<ReimbursementsScreen />);
    const row = (await screen.findByRole('button', { name: 'Sami T.' })).closest('tr')!;
    expect(within(row).getByText(/−\W*5,000/).getAttribute('title')).toMatch(/annulée après son remboursement/);
  });

  it('reads a person, offers no paying back without payroll:manage', async () => {
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    renderWithProviders(<ReimbursementsScreen />);
    expect(await screen.findByRole('heading', { name: 'Sami T.' })).toBeTruthy();
    expect(screen.getByText('RN7 nord')).toBeTruthy();
    expect(screen.getByText(/15,000\W*DT\W*, à la main, saisi par .Admin./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rembourser' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Annuler' })).toBeNull();
  });

  it('pays back what is owed, one key kept for every try: a refused try sent again pays once', async () => {
    state.held.add('payroll:manage');
    state.viaPayroll = true;
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    api.onPost('/reimbursements').replyOnce(503).onPost('/reimbursements').reply(201, { ...DETAIL.reimbursements[0], id: 'r-2', amount: 35_000 });
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    // What is owed by default.
    expect((within(dialog).getByLabelText(/Montant/) as HTMLInputElement).value).toBe('35.000');
    fireEvent.click(within(dialog).getByLabelText('Sur la paie du mois'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }));
    expect(await within(dialog).findByText(/n’a pas pu être enregistré/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }));
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    const [first, second] = api.history.post.map((request) => JSON.parse(request.data as string));
    expect(first).toMatchObject({ userId: SAMI, amount: 35_000, via: 'payroll' });
    expect(second.clientId).toBe(first.clientId);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('refuses more than is owed before sending, and says a balance changed meanwhile', async () => {
    state.held.add('payroll:manage');
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    api.onPost('/reimbursements').reply(...refusal(409, 'amount', 'reimbursements.errors.overOwed'));
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    const amount = within(dialog).getByLabelText(/Montant/);
    fireEvent.change(amount, { target: { value: '40' } });
    expect(within(dialog).getByText('Plus que ce qui est dû.')).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(amount, { target: { value: '20' } });
    const reads = api.history.get.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }));
    expect(await within(dialog).findByText(/un autre remboursement est passé avant/)).toBeTruthy();
    await waitFor(() => expect(api.history.get.length).toBeGreaterThan(reads));
  });

  it('says a paying back sent again after it was recorded is recorded already — never to be entered again', async () => {
    state.held.add('payroll:manage');
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    api.onPost('/reimbursements').reply(...refusal(409, 'clientId', 'reimbursements.errors.clientIdTaken'));
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }));
    expect(await within(dialog).findByText(/déjà enregistré/)).toBeTruthy();
  });

  it('says a paying back found cancelled meanwhile, sent again after a cut — the window stays open', async () => {
    state.held.add('payroll:manage');
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    api.onPost('/reimbursements').reply(200, { ...DETAIL.reimbursements[0], id: 'r-2', amount: 35_000, cancelledAt: '2026-12-07T11:00:00Z', cancelledByLabel: 'Admin', cancelReason: 'Doublon' });
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }));
    expect(await within(dialog).findByText(/annulé entre-temps/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBe(dialog);
    // A new click is a new paying back: never the cancelled one's key again.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }));
    await waitFor(() => expect(api.history.post).toHaveLength(2));
    const [first, second] = api.history.post!.map((r) => JSON.parse(r.data as string).clientId);
    expect(second).not.toBe(first);
  });

  it('says there is nothing to pay back here for one the API does not know — the same 404 for all', async () => {
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(404, { message: 'Not found' });
    renderWithProviders(<ReimbursementsScreen />);
    expect(await screen.findByText(/Rien à rembourser ici/)).toBeTruthy();
    expect(screen.queryByText(/n’ont pas pu|n'ont pas pu/)).toBeNull();
  });

  it('says why a person once owed has no expense listed, rather than an empty table', async () => {
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, { ...DETAIL, expenses: [], ownPocketTotal: 0, owed: -DETAIL.reimbursedTotal, since: null });
    renderWithProviders(<ReimbursementsScreen />);
    expect(await screen.findByText(/Aucune dépense en cours/)).toBeTruthy();
  });

  it('offers no day before the earliest one the API takes', async () => {
    state.held.add('payroll:manage');
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    const paidOn = within(dialog).getByLabelText(/Payé le/) as HTMLInputElement;
    expect(paidOn.min).toBe('2020-01-01');
    fireEvent.change(paidOn, { target: { value: '2019-12-31' } });
    expect((within(dialog).getByRole('button', { name: 'Enregistrer le remboursement' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers only « de la main à la main » until the statement shows a paying back (E2)', async () => {
    state.held.add('payroll:manage');
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    expect(DETAIL.workerId).not.toBeNull();
    expect(within(dialog).queryByLabelText('Sur la paie du mois')).toBeNull();
    expect(within(dialog).queryByText(/remboursement à la main seulement/)).toBeNull();
    expect((within(dialog).getByRole('radio') as HTMLInputElement).value).toBe('hand');
  });

  it('offers « sur la paie » only for an account linked to a worker', async () => {
    state.held.add('payroll:manage');
    state.viaPayroll = true;
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, { ...DETAIL, workerId: null });
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rembourser' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText('Sur la paie du mois')).toBeNull();
    expect(within(dialog).getByText(/remboursement à la main seulement/)).toBeTruthy();
  });

  it('cancels a paying back with its reason — never without one', async () => {
    state.held.add('payroll:manage');
    state.query = `person=${SAMI}`;
    api.onGet(`/reimbursements/balances/${SAMI}`).reply(200, DETAIL);
    api.onPost('/reimbursements/r-1/cancel').reply(200, { ...DETAIL.reimbursements[0], cancelledAt: '2026-12-07T10:00:00Z' });
    renderWithProviders(<ReimbursementsScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Annuler le remboursement' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Motif/), { target: { value: '  Doublon  ' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ reason: 'Doublon' });
  });

  it('opens the list for a person that is not an id — never asked of the API', async () => {
    state.query = 'person=../users';
    api.onGet('/reimbursements/balances').reply(200, BALANCES);
    renderWithProviders(<ReimbursementsScreen />);
    await screen.findByRole('button', { name: 'Sami T.' });
    expect(api.history.get.map((request) => request.url)).toEqual(['/reimbursements/balances']);
  });
});
