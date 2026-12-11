import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { monthOf, previousMonth, type IPayrollLine, type IPayrollMonth } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import ar from '../../../../messages/ar.json';

const rights = vi.hoisted(() => ({ held: new Set<string>() }));
const saved = vi.hoisted(() => ({ calls: [] as { blob: Blob; name: string }[] }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => rights.held.has(permission) }));
vi.mock('../model/ready', () => ({ PAYROLL_VALIDATION_READY: false, PAYROLL_EXPORT_READY: true }));
vi.mock('@/shared/lib/save-blob', () => ({ saveBlob: (blob: Blob, name: string) => saved.calls.push({ blob, name }) }));
import { PayrollMonth } from './payroll-month';

const MONTH = previousMonth(monthOf(new Date()));
const MONTH_URL = `/payroll/${MONTH}`;
const EXPORT_URL = `/payroll/${MONTH}/export.csv`;
const line = (over: Partial<IPayrollLine> = {}): IPayrollLine => ({
  workerId: 'k-1',
  workerName: 'Karim Benali',
  presentDays: 20,
  hours: 160,
  extraHours: 0,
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
const month = (over: Partial<IPayrollMonth> = {}): IPayrollMonth => ({ month: MONTH, closedAt: null, closedByLabel: null, lines: [line()], unassignedAdvances: 0, ...over });
const CLOSED = { closedAt: `${MONTH}-28T10:00:00.000Z`, closedByLabel: 'Amel B.' };

let api: MockAdapter;
beforeEach(() => {
  rights.held = new Set(['payroll:read']);
  saved.calls = [];
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  api.onGet('/payroll/settings').reply(200, { salaryChangeRule: 'wholeMonth', employerChargeRateBp: null });
});
afterEach(() => {
  api.restore();
  cleanup();
});

/** A request is recorded by the mock a tick after the click: wait for it before saying none was sent. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

const show = () => renderWithProviders(<PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />);
const exportButton = () => screen.findByRole('button', { name: 'Exporter pour le comptable' });

describe('the employer’s cost on the month (docs/34 §4.3)', () => {
  it('says « Non réglé » in the charges and the cost while the rate is not set — never 0', async () => {
    api.onGet(MONTH_URL).reply(200, month({ employerChargeRateBp: null, lines: [line({ employerCharges: null, employerCost: null })] }));
    show();
    const row = (await screen.findByText('Karim Benali')).closest('tr') as HTMLElement;
    expect(within(row).getAllByText('Non réglé')).toHaveLength(2);
    expect(within(row).queryByText(/^0,000/)).toBeNull();
    expect(screen.getByText(/Coefficient des charges patronales : non réglé\./)).toBeTruthy();
  });

  it('says « Non réglé » too for an API that does not send the figures yet', async () => {
    api.onGet(MONTH_URL).reply(200, month());
    show();
    const row = (await screen.findByText('Karim Benali')).closest('tr') as HTMLElement;
    expect(within(row).getAllByText('Non réglé')).toHaveLength(2);
  });

  it('shows the charges, the cost and the month’s rate once set', async () => {
    api.onGet(MONTH_URL).reply(200, month({ employerChargeRateBp: 2575, lines: [line({ employerCharges: 231_750, employerCost: 1_131_750 })] }));
    show();
    const row = (await screen.findByText('Karim Benali')).closest('tr') as HTMLElement;
    expect(within(row).getByText(/231,750/)).toBeTruthy();
    expect(within(row).getByText(/1\s?131,750/)).toBeTruthy();
    expect(within(row).queryByText('Non réglé')).toBeNull();
    expect(screen.getByText(/25,75\s%.*coefficient actuel, figé à la clôture/)).toBeTruthy();
  });

  it('says a closed month’s rate is frozen', async () => {
    api.onGet(MONTH_URL).reply(200, month({ ...CLOSED, employerChargeRateBp: 2575 }));
    show();
    expect(await screen.findByText(/25,75\s%, figé à la clôture\./)).toBeTruthy();
  });

  it('leads to the setting only with payroll:manage', async () => {
    api.onGet(MONTH_URL).reply(200, month({ employerChargeRateBp: null }));
    const reader = show();
    await screen.findByText('Karim Benali');
    expect(screen.queryByRole('link', { name: 'Le régler' })).toBeNull();
    reader.unmount();

    rights.held = new Set(['payroll:read', 'payroll:manage']);
    show();
    const link = await screen.findByRole('link', { name: 'Le régler' });
    expect(link.getAttribute('href')).toBe('#charge-rate');
    expect(document.getElementById('charge-rate')).not.toBeNull();
  });
});

describe('the rate, in Paramètres › Paie (docs/34 §4.2)', () => {
  const field = () => screen.findByLabelText('Coefficient des charges patronales (%)') as Promise<HTMLInputElement>;

  it('is empty on arrival, with no figure proposed', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month());
    show();
    const input = await field();
    expect(input.value).toBe('');
    expect(input.getAttribute('placeholder')).toBeNull();
    expect(screen.getByText('Le pourcentage que votre comptable vous donne pour les charges patronales. Chantia ne le calcule pas.')).toBeTruthy();
  });

  it('sends « 25,75 » as 2575, with the salary rule as read — and reads the month again', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month());
    api.onPut('/payroll/settings').reply(200, { salaryChangeRule: 'wholeMonth', employerChargeRateBp: 2575 });
    show();
    fireEvent.change(await field(), { target: { value: '25,75' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText('Coefficient enregistré.');
    expect(api.history.put).toHaveLength(1);
    expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({ salaryChangeRule: 'wholeMonth', employerChargeRateBp: 2575 });
    await waitFor(() => expect(api.history.get.filter((call) => call.url === MONTH_URL).length).toBeGreaterThan(1));
  });

  it('sends an emptied field as null: not set', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet('/payroll/settings').reply(200, { salaryChangeRule: 'wholeMonth', employerChargeRateBp: 2575 });
    api.onGet(MONTH_URL).reply(200, month());
    api.onPut('/payroll/settings').reply(200, { salaryChangeRule: 'wholeMonth', employerChargeRateBp: null });
    show();
    const input = await field();
    await waitFor(() => expect(input.value).toBe('25,75'));
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({ salaryChangeRule: 'wholeMonth', employerChargeRateBp: null });
  });

  it('sends nothing that is not a rate, nor past 100 %, and says why under the field', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month());
    show();
    const input = await field();
    fireEvent.change(input, { target: { value: '25,755' } });
    expect(screen.getByText('Un pourcentage, avec deux décimales au plus : « 25,75 ».')).toBeTruthy();
    fireEvent.change(input, { target: { value: '100,5' } });
    expect(screen.getByText('Entre 0 et 100 %.')).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await settle();
    expect(api.history.put).toHaveLength(0);
  });

  it('says the API’s chargeRateRange under the field', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month());
    api.onPut('/payroll/settings').reply(400, { statusCode: 400, message: 'invalid', errors: [{ field: 'employerChargeRateBp', code: 'payroll.errors.chargeRateRange', params: { max: 10_000 } }] });
    show();
    fireEvent.change(await field(), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Entre 0 et 100 %.')).toBeTruthy();
    expect(screen.queryByText('Le coefficient n’a pas pu être enregistré. Réessayez.')).toBeNull();
  });

  it('only reads the rate without payroll:manage', async () => {
    api.onGet('/payroll/settings').reply(200, { salaryChangeRule: 'wholeMonth', employerChargeRateBp: 2575 });
    api.onGet(MONTH_URL).reply(200, month());
    show();
    const card = (await screen.findByRole('heading', { name: 'Charges patronales' })).closest('#charge-rate') as HTMLElement;
    expect(await within(card).findByText(/25,75\s%/)).toBeTruthy();
    expect(within(card).queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enregistrer' })).toBeNull();
  });

  it('reads « 25,75 » in Arabic too, the same rule', async () => {
    rights.held = new Set(['payroll:read', 'payroll:manage']);
    api.onGet(MONTH_URL).reply(200, month());
    api.onPut('/payroll/settings').reply(200, { salaryChangeRule: 'wholeMonth', employerChargeRateBp: 2575 });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
    render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <QueryClientProvider client={client}>
          <PayrollMonth month={MONTH} onMonth={() => undefined} onWorker={() => undefined} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    const input = (await screen.findByLabelText('نسبة مساهمات المؤجّر (%)')) as HTMLInputElement;
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { value: '25,75' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({ salaryChangeRule: 'wholeMonth', employerChargeRateBp: 2575 });
  });
});

describe('the export for the accountant (docs/34 §3, §5)', () => {
  it('is off on an open month, says why, and sends nothing', async () => {
    api.onGet(MONTH_URL).reply(200, month());
    show();
    const button = await exportButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe('Seul un mois clos s’exporte : le comptable travaille sur des chiffres qui ne bougeront plus.');
    fireEvent.click(button);
    await settle();
    expect(api.history.get.filter((call) => call.url === EXPORT_URL)).toHaveLength(0);
    expect(saved.calls).toHaveLength(0);
  });

  it('downloads a closed month from its route, under a name made here, then reads the month again', async () => {
    api.onGet(MONTH_URL).reply(200, month(CLOSED));
    api.onGet(EXPORT_URL).reply(200, new Blob(['\uFEFFNom;Net'], { type: 'text/csv' }), { 'content-disposition': 'attachment; filename="../../evil.exe"' });
    show();
    const button = await exportButton();
    expect(button.getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText(/Seul un mois clos/)).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(saved.calls).toHaveLength(1));
    expect(saved.calls[0]!.name).toBe(`paie-${MONTH}.csv`);
    expect(saved.calls[0]!.blob).toBeInstanceOf(Blob);
    const asked = api.history.get.filter((call) => call.url === EXPORT_URL);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.responseType).toBe('blob');
    await waitFor(() => expect(api.history.get.filter((call) => call.url === MONTH_URL).length).toBeGreaterThan(1));
  });

  it('says the last export, by whom — and without a name once the account is erased', async () => {
    api.onGet(MONTH_URL).reply(200, month({ ...CLOSED, lastExport: { at: `${MONTH}-29T09:00:00.000Z`, byLabel: 'Amel B.', lines: 12 } }));
    const named = show();
    expect(await screen.findByText(/^Exporté le .* par \u2068Amel B\.\u2069 \(12 lignes\)\.$/)).toBeTruthy();
    named.unmount();

    api.onGet(MONTH_URL).reply(200, month({ ...CLOSED, lastExport: { at: `${MONTH}-29T09:00:00.000Z`, byLabel: null, lines: 1 } }));
    show();
    expect(await screen.findByText(/^Exporté le [^(]* \(1 ligne\)\.$/)).toBeTruthy();
    expect(screen.queryByText(/^Exporté le .* par /)).toBeNull();
  });

  it('says a month found open by the API, and a failure, apart', async () => {
    api.onGet(MONTH_URL).reply(200, month(CLOSED));
    api.onGet(EXPORT_URL).replyOnce(409, new Blob(['{}']));
    show();
    fireEvent.click(await exportButton());
    expect(await screen.findByText('Ce mois n’est pas clos : il ne s’exporte pas. La page a été relue.')).toBeTruthy();

    api.onGet(EXPORT_URL).replyOnce(500, new Blob(['{}']));
    fireEvent.click(await exportButton());
    expect(await screen.findByText('L’export a échoué. Réessayez.')).toBeTruthy();
    expect(saved.calls).toHaveLength(0);
  });

  it('shows nothing of the pay without payroll:read — no button, no setting read', async () => {
    rights.held = new Set(['budget:read']);
    show();
    await screen.findByText(/accès/i);
    expect(screen.queryByRole('button', { name: 'Exporter pour le comptable' })).toBeNull();
    expect(api.history.get).toHaveLength(0);
  });
});
