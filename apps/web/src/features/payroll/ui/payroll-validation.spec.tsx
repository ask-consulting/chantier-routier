import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthOf, previousMonth, type IPayrollLine, type IPayrollMonth } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import type { IPayrollLineToValidate } from '../model/validation';

/**
 * The accountant validates the month line by line (docs/21, « Mode de paie »).
 *
 *   1. **A line is validated by whoever holds `payroll:validate`, while the month is open** — never otherwise.
 *   2. **What is sent is the amount read with it**: a corrected amount says why; the API's refusal is said, the month read again.
 *   3. **Names and reasons are text only**, isolated in the sentence around them.
 */

const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => rights.held.has(permission) }));
vi.mock('../model/ready', () => ({ PAYROLL_VALIDATION_READY: true, PAYROLL_EXPORT_READY: false }));
import { PayrollMonth } from './payroll-month';

const MONTH = previousMonth(monthOf(new Date()));
const MONTH_URL = `/payroll/${MONTH}`;
const validateUrl = (workerId: string) => `${MONTH_URL}/lines/${workerId}/validate`;
const HOSTILE = '<img src=x onerror=alert(1)>';

const line = (over: Partial<IPayrollLineToValidate> = {}): IPayrollLineToValidate => ({
  workerId: 'k-1',
  workerName: 'Karim Benali',
  presentDays: 20,
  hours: 160,
  extraHours: 0,
  gross: 800_000,
  lumpSums: 0,
  reimbursements: 0,
  advances: 100_000,
  carriedOwed: 0,
  regularization: 0,
  net: 700_000,
  owedNext: 0,
  unvalidatedDays: 0,
  unratedDays: 0,
  pendingLumpSumTasks: 0,
  status: 'proposed',
  computedAmount: 700_000,
  validation: null,
  untypedAbsences: 0,
  absencesRemovedByPresence: 0,
  ...over,
});
const month = (lines: IPayrollLine[], over: Partial<IPayrollMonth> = {}): IPayrollMonth => ({ month: MONTH, closedAt: null, closedByLabel: null, lines, unassignedAdvances: 0, ...over });
const refusal = (status: number, code: string, field: string, params?: unknown) => [status, { message: 'x', errors: [{ field, code, message: 'x', params }] }] as const;

/** Isolated names compared without their marks. */
const bare = (text: string | null | undefined) => (text ?? '').replace(/[\u2066-\u2069]/g, '');
/** …and the spaces in an amount, non-breaking, read as spaces. */
const BARE = { normalizer: (text: string) => bare(text).replace(/\s+/g, ' ').trim() };
const validateButton = (name: string) => screen.getByRole('button', { name: (accessible) => bare(accessible) === `Valider la paie de ${name}` });
const queryValidate = () => screen.queryAllByRole('button', { name: (accessible) => bare(accessible).startsWith('Valider la paie de') });
const dialog = () => screen.getByRole('dialog');
const openValidate = async () => fireEvent.click(await screen.findByRole('button', { name: (accessible) => bare(accessible) === 'Valider la paie de Karim Benali' }));
const gets = () => api.history.get.filter((call) => call.url === MONTH_URL).length;

let api: MockAdapter;
beforeEach(() => {
  rights.held = new Set(['payroll:read', 'payroll:validate']);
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

const render = () => renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);

describe('who validates, and when', () => {
  it('says each line’s status, and offers « Valider » on a proposed one only', async () => {
    api.onGet(MONTH_URL).reply(200, month([line(), line({ workerId: 'k-2', workerName: 'Sami T.', status: 'validated' })]));
    render();
    await screen.findByText('Proposée');
    expect(screen.getByText('Validée')).toBeTruthy();
    expect(queryValidate()).toHaveLength(1);
    expect(validateButton('Karim Benali')).toBeTruthy();
  });

  it('offers nothing to validate without `payroll:validate` — `payroll:manage` does not open it', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month([line()]));
    render();
    await screen.findByText('Proposée');
    expect(queryValidate()).toHaveLength(0);
  });

  it('offers nothing to validate in a closed month', async () => {
    api.onGet(MONTH_URL).reply(200, month([line()], { closedAt: '2026-11-03T08:00:00.000Z', closedByLabel: 'Amel K.' }));
    render();
    await screen.findByText('Proposée');
    expect(queryValidate()).toHaveLength(0);
  });

  it('shows the screen before validation to an API that does not say a line’s status', async () => {
    const { status: _status, computedAmount: _computed, validation: _validation, untypedAbsences: _absences, ...before } = line();
    api.onGet(MONTH_URL).reply(200, month([before]));
    render();
    await screen.findByText('Karim Benali');
    expect(screen.queryByText('Proposée')).toBeNull();
    expect(queryValidate()).toHaveLength(0);
  });
});

describe('validating a line', () => {
  it('sends the amount worked out, kept as is — no reason — then reads the month again', async () => {
    api.onGet(MONTH_URL).replyOnce(200, month([line()])).onGet(MONTH_URL).reply(200, month([line({ status: 'validated' })]));
    api.onPost(validateUrl('k-1')).reply(204);
    render();
    await openValidate();
    expect(within(dialog()).getByText('Montant calculé : 700,000 TND', BARE)).toBeTruthy();
    expect((within(dialog()).getByLabelText(/Montant retenu/) as HTMLInputElement).value).toBe('700.000');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    await screen.findByText('Validée');
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ computedAmount: 700_000, retainedAmount: 700_000 });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(gets()).toBe(2);
  });

  it('asks why for a corrected amount — nothing sent before — and sends the reason trimmed', async () => {
    api.onGet(MONTH_URL).reply(200, month([line()]));
    api.onPost(validateUrl('k-1')).reply(204);
    render();
    await openValidate();
    fireEvent.change(within(dialog()).getByLabelText(/Montant retenu/), { target: { value: '650' } });
    expect(within(dialog()).getByLabelText(/Motif \(obligatoire/)).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    expect(await within(dialog()).findByText('Le montant retenu diffère du calcul : dites pourquoi.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
    fireEvent.change(within(dialog()).getByLabelText(/Motif/), { target: { value: '  Deux jours payés en avance  ' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ computedAmount: 700_000, retainedAmount: 650_000, reason: 'Deux jours payés en avance' });
  });

  it('a base below 0 — the advances past what was earned: shown with its sign, kept as is with no reason, and a minus typed read', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ computedAmount: -60_500 })]));
    api.onPost(validateUrl('k-1')).reply(204);
    render();
    await openValidate();
    expect((within(dialog()).getByLabelText(/Montant retenu/) as HTMLInputElement).value).toBe('-60.500');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ computedAmount: -60_500, retainedAmount: -60_500 });
  });

  it('reads « −70 » typed as a base below 0 — a reason asked, as for any other amount', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ computedAmount: -60_000 })]));
    api.onPost(validateUrl('k-1')).reply(204);
    render();
    await openValidate();
    fireEvent.change(within(dialog()).getByLabelText(/Montant retenu/), { target: { value: '\u221270' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    expect(await within(dialog()).findByText('Le montant retenu diffère du calcul : dites pourquoi.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
    fireEvent.change(within(dialog()).getByLabelText(/Motif/), { target: { value: 'Avance rendue' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ computedAmount: -60_000, retainedAmount: -70_000, reason: 'Avance rendue' });
  });

  it('sends no amount that is not one, nor a reason past 500 characters', async () => {
    api.onGet(MONTH_URL).reply(200, month([line()]));
    render();
    await openValidate();
    fireEvent.change(within(dialog()).getByLabelText(/Montant retenu/), { target: { value: 'abc' } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    expect(await within(dialog()).findByText('Montant invalide : un montant en dinars, avec un signe moins devant s’il est négatif.')).toBeTruthy();
    fireEvent.change(within(dialog()).getByLabelText(/Montant retenu/), { target: { value: '700' } });
    fireEvent.change(within(dialog()).getByLabelText(/Motif/), { target: { value: 'x'.repeat(501) } });
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    expect(await within(dialog()).findByText('Le motif dépasse 500 caractères.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('says the new amount when the pay moved meanwhile — the month read again, an untouched amount following it', async () => {
    api.onGet(MONTH_URL).replyOnce(200, month([line()])).onGet(MONTH_URL).reply(200, month([line({ computedAmount: 740_000, net: 740_000 })]));
    api.onPost(validateUrl('k-1')).reply(...refusal(409, 'payroll.errors.computedChanged', 'computedAmount', { computed: 740_000 }));
    render();
    await openValidate();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    expect(await within(dialog()).findByText('Le calcul a changé entre-temps : il vaut maintenant 740,000 TND. Vérifiez le montant avant de valider.', BARE)).toBeTruthy();
    await waitFor(() => expect((within(dialog()).getByLabelText(/Montant retenu/) as HTMLInputElement).value).toBe('740.000'));
    expect(gets()).toBe(2);
  });

  it.each([
    [refusal(409, 'payroll.errors.monthClosed', 'month'), 'Le mois a été clos entre-temps : la ligne ne peut plus être validée.'],
    [[403, { message: 'x' }] as const, 'Vous n’avez plus le droit de valider la paie.'],
    // A 403 of its own: the right is held, the line is the caller's own pay.
    [refusal(403, 'payroll.errors.ownLine', 'workerId'), 'Vous ne validez pas votre propre paie : quelqu’un d’autre qui en a le droit doit la valider.'],
    [refusal(400, 'payroll.errors.retainedAmountInvalid', 'retainedAmount'), 'Le montant retenu n’est pas valable : écrivez un montant en dinars, avec un signe moins devant s’il est négatif.'],
    [[500, { message: 'x' }] as const, 'La validation a échoué. Réessayez.'],
  ])('says a refusal by its code (%#)', async (answer, said) => {
    api.onGet(MONTH_URL).reply(200, month([line()]));
    api.onPost(validateUrl('k-1')).reply(answer[0], answer[1]);
    render();
    await openValidate();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Valider' }));
    expect(await within(dialog()).findByText(said)).toBeTruthy();
  });
});

describe('what a line says of its validation', () => {
  it('says what moved since a line was validated — on the line, and in the form, with who and when', async () => {
    const validation = { computedAmount: 700_000, retainedAmount: 700_000, reason: null, by: { id: 'u-1', label: 'Amel K.' }, at: '2026-11-30T09:00:00.000Z' };
    api.onGet(MONTH_URL).reply(200, month([line({ computedAmount: 730_000, validation })]));
    render();
    expect(await screen.findByText('Calcul changé + 30,000 TND depuis la validation', BARE)).toBeTruthy();
    fireEvent.click(validateButton('Karim Benali'));
    expect(within(dialog()).getByText(/Le calcul a changé de \+ 30,000 TND depuis la dernière validation : Amel K\. avait retenu 700,000 TND le/, BARE)).toBeTruthy();
  });

  it('says what moved with no author when the account that validated is gone', async () => {
    const validation = { computedAmount: 700_000, retainedAmount: 700_000, reason: null, by: null, at: '2026-11-30T09:00:00.000Z' };
    api.onGet(MONTH_URL).reply(200, month([line({ computedAmount: 730_000, validation })]));
    render();
    await openValidate();
    expect(within(dialog()).getByText(/^Le calcul a changé de \+ 30,000 TND depuis la dernière validation : 700,000 TND avait été retenu le/, BARE)).toBeTruthy();
  });

  it('shows a corrected line’s amount worked out, and its reason as text only', async () => {
    const validation = { computedAmount: 700_000, retainedAmount: 650_000, reason: HOSTILE, by: { id: 'u-1', label: 'Amel K.' }, at: '2026-11-30T09:00:00.000Z' };
    api.onGet(MONTH_URL).reply(200, month([line({ status: 'validated', net: 650_000, validation })]));
    render();
    expect(await screen.findByText('Corrigé — calcul : 700,000 TND.', { exact: false, ...BARE })).toBeTruthy();
    const reason = screen.getByText(HOSTILE);
    expect(reason.tagName).toBe('BDI');
    expect(document.querySelector('img')).toBeNull();
  });

  it('counts the absences without a reason, leading to the worker', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ untypedAbsences: 2 })]));
    render();
    const badge = await screen.findByText('2 absences pas encore qualifiées');
    expect(badge.closest('a')?.getAttribute('href')).toBe('/team/k-1');
  });

  it('counts the whole days absent a « present » took off, for the accountant to check — none, nothing said', async () => {
    api.onGet(MONTH_URL).reply(200, month([line({ absencesRemovedByPresence: 1 }), line({ workerId: 'k-2', workerName: 'Sami', absencesRemovedByPresence: 0 })]));
    render();
    expect(await screen.findByText('1 absence retirée par un « présent »')).toBeTruthy();
    expect(screen.queryAllByText(/retirées? par un « présent »/)).toHaveLength(1);
  });
});

describe('closing with lines still to validate', () => {
  it('names each worker whose line waits, isolated, in the API’s order', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month([line()], { closable: { ok: true } }));
    api.onPost(`${MONTH_URL}/close`).reply(
      ...refusal(409, 'payroll.errors.linesToValidate', 'month', {
        workers: [
          { workerId: 'k-1', workerName: 'Karim Benali' },
          { workerId: 'k-9', workerName: HOSTILE },
          { workerId: 7, workerName: 'mal formé' },
        ],
      }),
    );
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Clore le mois' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Clore le mois' }));
    const said = await screen.findByText(/Le mois ne peut pas être clos : la paie de/);
    expect(bare(said.textContent)).toBe(`Le mois ne peut pas être clos : la paie de Karim Benali et ${HOSTILE} reste à valider. La page a été relue.`);
    expect(said.textContent).toContain('\u2068Karim Benali\u2069');
    expect(document.querySelector('img')).toBeNull();
  });

  it('says why the month waits when the API says lines are still to validate', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    // `linesToValidate` joins `PayrollNotClosable` with the back's contract (#587).
    api.onGet(MONTH_URL).reply(200, month([line()], { closable: { ok: false, reason: 'linesToValidate' as 'daysPending' } }));
    render();
    expect(await screen.findByText('Le mois ne peut pas être clos tant que des lignes restent à valider.')).toBeTruthy();
  });

  it('says it without names when the API names none', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month([line()], { closable: { ok: true } }));
    api.onPost(`${MONTH_URL}/close`).reply(...refusal(409, 'payroll.errors.linesToValidate', 'month'));
    render();
    fireEvent.click(await screen.findByRole('button', { name: 'Clore le mois' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Clore le mois' }));
    expect(await screen.findByText('Le mois ne peut pas être clos : des lignes restent à valider. La page a été relue.')).toBeTruthy();
  });
});
