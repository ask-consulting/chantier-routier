import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPENSE_ERRORS, ExpensePaidFrom, ExpenseType, Permission, taskOptions, STORAGE_QUOTA_EXCEEDED } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { expenseKeys } from '../api/expense.queries';
import { siteDay } from '../model/expense-entry';
import { ExpenseForm } from './expense-form';

/** The session's signal, as the provider gives it: aborted by a switch or a sign-out. */
const session = vi.hoisted(() => ({ ending: new AbortController() }));
const rights = vi.hoisted(() => ({ contracts: true, money: true, settled: true }));
vi.mock('@/features/auth', () => ({
  useSession: () => ({ sessionSignal: () => session.ending.signal }),
  useAccessSettled: () => rights.settled,
  usePermission: (permission: Permission) => (permission === Permission.PURCHASE_READ ? rights.contracts : permission === Permission.BUDGET_READ && rights.money),
}));

const flag = vi.hoisted(() => ({ machines: false, contracts: false }));
vi.mock('../model/ready', () => ({
  get EXPENSE_EQUIPMENT_READY() {
    return flag.machines;
  },
  get SUBCONTRACTS_READY() {
    return flag.contracts;
  },
}));

describe('the day of an expense', () => {
  it('counts the day on the site’s clock', () => {
    const lateEvening = new Date('2026-12-06T22:30:00Z'); // 23:30 in Tunis
    expect(siteDay(lateEvening)).toBe('2026-12-06');
    expect(siteDay(new Date('2026-12-06T23:30:00Z'))).toBe('2026-12-07');
  });
});

const EXPENSE = {
  id: 'e-1',
  worksiteId: 'w-1',
  type: ExpenseType.FUEL,
  amount: 12_500,
  spentOn: '2026-12-06',
  label: null,
  supplier: null,
  paidFrom: ExpensePaidFrom.WORKSITE_CASH,
  taskId: null,
  taskLabel: null,
  hasReceipt: true,
  recordedById: 'u-1',
  recordedByLabel: 'Amel',
  cancelledAt: null,
  cancelledByLabel: null,
  cancelReason: null,
  createdAt: '2026-12-06T10:00:00Z',
};

let api: MockAdapter;
let keys = 0;
beforeEach(() => {
  session.ending = new AbortController();
  flag.machines = false;
  flag.contracts = false;
  Object.assign(rights, { contracts: true, money: true, settled: true });
  keys = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-00000000000${(keys += 1)}` as `${string}-${string}-${string}-${string}-${string}`);
  setCurrency('TND');
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  vi.restoreAllMocks();
  cleanup();
});

const posted = () => api.history.post.filter((request) => request.url?.endsWith('/expenses')).map((request) => ({ url: request.url, body: JSON.parse(request.data as string) }));
const uploads = () => api.history.post.filter((request) => request.url?.endsWith('/files'));

function fill(amount = '12,500', receipt?: File) {
  fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.FUEL } });
  fireEvent.change(screen.getByLabelText('Montant (DT)'), { target: { value: amount } });
  if (receipt) {
    fireEvent.change(screen.getByLabelText('Justificatif (photo ou PDF)'), { target: { files: [receipt] } });
  }
}
const send = (name = 'Enregistrer la dépense') => fireEvent.click(screen.getByRole('button', { name }));
/** With its own cache, to look into. */
function withClient(shown: () => ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => <QueryClientProvider client={client}>{shown()}</QueryClientProvider>;
  return { client, view: { ...renderWithProviders(page()), page } };
}
const photo = (name = 'recu.jpg') => new File(['x'], name, { type: 'image/jpeg' });

const FULL = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] };

describe('entering an expense', () => {
  it('says what amount it understood before anything is sent — and sends nothing it did not understand', async () => {
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500');
    expect(screen.getByText(/Compris : \W*12\sdinars 500\smillimes/)).toBeTruthy();

    fill('1 23');
    send();
    expect(await screen.findByText(/Montant non compris/)).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('« 10.000 » is never guessed: nothing goes until one of the two is pressed, and that one goes', async () => {
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('10.000');
    expect(screen.queryByText(/Compris :/)).toBeNull();
    send();
    expect(await screen.findByText('Touchez le montant que vous voulez dire.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /10\s000\sdinars/ }));
    expect(screen.queryByText('Touchez le montant que vous voulez dire.')).toBeNull();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]!.body).toMatchObject({ amount: 10_000_000 });
  });

  it('read, but past what an expense takes: said to be that, not « not understood »', async () => {
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('1 000 001');
    send();
    expect(await screen.findByText(/d’au plus \W*1\s000\s000\sdinars/)).toBeTruthy();
    fill('0');
    expect(screen.queryByText(/d’au plus/)).toBeNull();
    send();
    expect(await screen.findByText(/d’au plus/)).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('sends the receipt first, then the expense under its key — and says it is recorded', async () => {
    api.onPost('/worksites/w-1/files').reply(201, { id: 'f-1' });
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500', photo());
    send();

    expect(await screen.findByText(/Dépense de \W*12,5.* enregistrée sur RN7 nord/)).toBeTruthy();
    expect(uploads()).toHaveLength(1);
    expect(posted()).toEqual([
      {
        url: '/worksites/w-1/expenses',
        body: expect.objectContaining({ clientId: '00000000-0000-4000-8000-000000000001', amount: 12_500, type: ExpenseType.FUEL, receiptFileId: 'f-1' }),
      },
    ]);
  });

  it('sent again after no answer: the same key, the same worksite, the receipt not sent twice — even if the current worksite changed', async () => {
    api.onPost('/worksites/w-1/files').reply(201, { id: 'f-1' });
    api.onPost('/worksites/w-1/expenses').networkErrorOnce();
    api.onPost('/worksites/w-1/expenses').reply(200, EXPENSE);
    const view = renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500', photo());
    send();
    expect(await screen.findByText(/Pas de réponse/)).toBeTruthy();

    // The current worksite moved meanwhile: this entry stays the first one's.
    view.rerender(<ExpenseForm worksiteId="w-2" worksiteName="RN8 sud" />);
    expect(screen.getByText(/RN7 nord — gardé pour cette saisie/)).toBeTruthy();
    send('Renvoyer');

    expect(await screen.findByText(/enregistrée sur RN7 nord/)).toBeTruthy();
    expect(uploads()).toHaveLength(1);
    const sent = posted();
    expect(sent.map(({ url }) => url)).toEqual(['/worksites/w-1/expenses', '/worksites/w-1/expenses']);
    expect(sent[1]!.body.clientId).toBe(sent[0]!.body.clientId);
    expect(sent[1]!.body.receiptFileId).toBe('f-1');
  });

  it('no room for the receipt: said — the expense may go without it, and goes the same after an answer lost', async () => {
    api.onPost('/worksites/w-1/files').reply(409, FULL);
    api.onPost('/worksites/w-1/expenses').networkErrorOnce();
    api.onPost('/worksites/w-1/expenses').reply(200, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500', photo());
    send();
    expect(await screen.findByText(/l’espace de l’entreprise pour les fichiers est plein. La dépense n’est pas enregistrée/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    send('Envoyer sans le justificatif');
    expect(await screen.findByText(/Pas de réponse/)).toBeTruthy();
    send('Renvoyer');
    expect(await screen.findByText(/enregistrée sur RN7 nord/)).toBeTruthy();
    expect(uploads()).toHaveLength(1);
    expect(posted()[0]!.body).toMatchObject({ clientId: '00000000-0000-4000-8000-000000000001', receiptFileId: null });
    expect(posted()[1]).toEqual(posted()[0]);
  });

  it('asks for another receipt when that one is another expense’s', async () => {
    api.onPost('/worksites/w-1/files').replyOnce(201, { id: 'f-1' }).onPost('/worksites/w-1/files').replyOnce(201, { id: 'f-2' });
    api
      .onPost('/worksites/w-1/expenses')
      .replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'receiptFileId', code: EXPENSE_ERRORS.receiptTaken, message: 'x' }] })
      .onPost('/worksites/w-1/expenses')
      .replyOnce(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500', photo());
    send();
    expect(await screen.findByText(/déjà joint à une autre dépense/)).toBeTruthy();

    fill('12,500', photo('autre.jpg'));
    send('Renvoyer');
    expect(await screen.findByText(/enregistrée sur RN7 nord/)).toBeTruthy();
    expect(uploads()).toHaveLength(2);
    expect(posted()[1]!.body.receiptFileId).toBe('f-2');
  });

  it('says a key already used for other content — and « another expense » starts with a new key', async () => {
    api
      .onPost('/worksites/w-1/expenses')
      .replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'clientId', code: EXPENSE_ERRORS.clientIdTaken, message: 'x' }] })
      .onPost('/worksites/w-1/expenses')
      .reply(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500');
    send();
    expect(await screen.findByText(/déjà été enregistrée avec un autre contenu/)).toBeTruthy();
    send('Renvoyer');
    fireEvent.click(await screen.findByRole('button', { name: 'Une autre dépense' }));

    fill('3');
    send();
    await waitFor(() => expect(posted()).toHaveLength(3));
    const keysSent = posted().map(({ body }) => body.clientId);
    expect(keysSent[0]).toBe(keysSent[1]);
    expect(keysSent[2]).not.toBe(keysSent[0]);
  });

  it('sends no expense when the session ends right after the photo went — a switch never carries it to the next account', async () => {
    api.onPost('/worksites/w-1/files').reply(201, { id: 'f-1' });
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    // The switch lands in the window between the photo's answer and the expense:
    // the photo is sent and answered, then the session ends.
    const switchAfterPhoto = apiClient.interceptors.response.use((response) => {
      if (response.config.url?.endsWith('/files')) {
        session.ending.abort();
      }
      return response;
    });
    try {
      renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
      fill('12,500', photo());
      send();
      await waitFor(() => expect(uploads()).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(posted()).toHaveLength(0);
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      apiClient.interceptors.response.eject(switchAfterPhoto);
    }
  });

  it('after a key already used, « start again » keeps what was typed and sends it under a new key', async () => {
    api
      .onPost('/worksites/w-1/expenses')
      .replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'clientId', code: EXPENSE_ERRORS.clientIdTaken, message: 'x' }] })
      .onPost('/worksites/w-1/expenses')
      .reply(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500');
    send();
    const again = await screen.findByRole('button', { name: 'Recommencer avec une nouvelle saisie' });
    // Brought on screen with what is said above it: on a phone the page's bar would cover it.
    expect(document.activeElement?.contains(screen.getByRole('alert'))).toBe(true);
    fireEvent.click(again);
    send();

    await waitFor(() => expect(posted()).toHaveLength(2));
    const [first, second] = posted();
    expect(second!.body.clientId).not.toBe(first!.body.clientId);
    expect(second!.body.amount).toBe(12_500);
  });

  it('frees the file field when its receipt was refused — the old file no longer shows', async () => {
    api.onPost('/worksites/w-1/files').reply(201, { id: 'f-1' });
    api.onPost('/worksites/w-1/expenses').reply(409, { statusCode: 409, message: 'x', errors: [{ field: 'receiptFileId', code: EXPENSE_ERRORS.receiptTaken, message: 'x' }] });
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500', photo());
    const before = screen.getByLabelText('Justificatif (photo ou PDF)');
    send();
    await screen.findByText(/déjà joint à une autre dépense/);
    const after = screen.getByLabelText('Justificatif (photo ou PDF)') as HTMLInputElement;
    expect(after).not.toBe(before);
    expect(after.files?.length ?? 0).toBe(0);
    expect(after.disabled).toBe(false);
  });

  it('a receipt the API cannot attach (400) frees the field and sends the new one — the entry is never stuck on it', async () => {
    api.onPost('/worksites/w-1/files').replyOnce(201, { id: 'f-1' }).onPost('/worksites/w-1/files').replyOnce(201, { id: 'f-2' });
    api
      .onPost('/worksites/w-1/expenses')
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'receiptFileId', code: 'invalid', message: 'x' }] })
      .onPost('/worksites/w-1/expenses')
      .replyOnce(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500', photo());
    send();
    expect(await screen.findByText(/ne peut pas être joint/)).toBeTruthy();
    const field = screen.getByLabelText('Justificatif (photo ou PDF)') as HTMLInputElement;
    expect(field.disabled).toBe(false);
    expect(field.files?.length ?? 0).toBe(0);

    fill('12,500', photo('autre.jpg'));
    send('Renvoyer');
    expect(await screen.findByText(/enregistrée sur RN7 nord/)).toBeTruthy();
    expect(uploads()).toHaveLength(2);
    expect(posted().map(({ body }) => body.receiptFileId)).toEqual(['f-1', 'f-2']);
    expect(posted()[0]!.body.clientId).toBe(posted()[1]!.body.clientId);
  });

  it('holds what was sent once the answer is lost: nothing to change, no « start again » — only the same expense, under the same key', async () => {
    api.onPost('/worksites/w-1/expenses').networkErrorOnce().onPost('/worksites/w-1/expenses').replyOnce(201, EXPENSE);
    const tasks = [{ id: 't-1', label: 'Terrassement' }];
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" tasks={tasks} />);
    fill('12,500');
    send();
    await screen.findByRole('button', { name: 'Renvoyer' });
    // Said by the buttons, under every field: the top of the form is off a phone's screen.
    expect(screen.getByLabelText('Fournisseur').compareDocumentPosition(screen.getByRole('alert')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    for (const label of ['Nature', 'Montant (DT)', 'Payée le', 'Libellé', 'Fournisseur', 'Tâche']) {
      expect((screen.getByLabelText(label) as HTMLInputElement).disabled, label).toBe(true);
    }
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio.matches(':disabled')).toBe(true);
    }
    expect(screen.queryByRole('button', { name: 'Recommencer avec une nouvelle saisie' })).toBeNull();

    send('Renvoyer');
    await screen.findByText(/enregistrée sur RN7 nord/);
    const [first, second] = posted();
    expect(second!.body).toEqual(first!.body);
  });

  it('after a refusal that says nothing was recorded, « start again » opens the fields and sends under a new key', async () => {
    api
      .onPost('/worksites/w-1/expenses')
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'amount', code: 'invalid', message: 'x' }] })
      .onPost('/worksites/w-1/expenses')
      .replyOnce(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill('12,500');
    send();
    fireEvent.click(await screen.findByRole('button', { name: 'Recommencer avec une nouvelle saisie' }));

    const amount = screen.getByLabelText('Montant (DT)') as HTMLInputElement;
    expect(amount.disabled).toBe(false);
    fill('13');
    send();
    await screen.findByText(/enregistrée sur RN7 nord/);
    const [first, second] = posted();
    expect(second!.body.clientId).not.toBe(first!.body.clientId);
    expect(second!.body.amount).toBe(13_000);
  });

  it('books it on a task of the worksite when one is chosen — on the general costs otherwise', async () => {
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    const tasks = taskOptions([
      { id: 't-1', level: 'lot' as never, label: 'Terrassement', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [
        { id: 't-2', level: 'task' as never, label: 'Déblai', isControl: false, plannedStart: null, plannedEnd: null, progress: 0, children: [] },
      ] },
    ]);
    expect(tasks).toEqual([
      { id: 't-1', label: 'Terrassement' },
      { id: 't-2', label: 'Terrassement › Déblai' },
    ]);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" tasks={tasks} />);
    fill('12,500');
    fireEvent.change(screen.getByLabelText('Tâche'), { target: { value: 't-2' } });
    send();
    fireEvent.click(await screen.findByRole('button', { name: 'Une autre dépense' }));
    fill('3');
    send();

    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted().map(({ body }) => body.taskId)).toEqual(['t-2', null]);
  });
});

describe('an advance and its worker (docs/21 §3)', () => {
  const ZIED = '0b9a3c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
  const workers = () => api.history.get.filter((request) => request.url === '/worksites/w-1/expenses/workers');
  const advance = (amount = '50') => {
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.ADVANCE } });
    fireEvent.change(screen.getByLabelText('Montant (DT)'), { target: { value: amount } });
  };

  it('asks who receives it, from the worksite’s team, and sends their id — asking the team only for an advance', async () => {
    api.onGet('/worksites/w-1/expenses/workers').reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
    api.onPost('/worksites/w-1/expenses').reply(201, { ...EXPENSE, type: ExpenseType.ADVANCE, workerId: ZIED, workerName: 'Zied Hammami' });
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    fill();
    expect(screen.queryByLabelText('Ouvrier qui la reçoit')).toBeNull();
    expect(workers()).toHaveLength(0);

    advance();
    await screen.findByRole('option', { name: 'Zied Hammami' });
    fireEvent.change(screen.getByRole('combobox', { name: /Ouvrier qui la reçoit/ }), { target: { value: ZIED } });
    send();

    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).toMatchObject({ type: 'advance', workerId: ZIED });
    // Asked once the advance was chosen (read again with the list once recorded).
    expect(workers().length).toBeGreaterThan(0);
  });

  it('two of the same name: the trade after it, and advice under the choice for one nothing tells apart — sent all the same', async () => {
    const told = (trade: string) => `\u2068Ali\u2069 · \u2068${trade}\u2069`;
    api.onGet('/worksites/w-1/expenses/workers').reply(200, [
      { id: 'w-a', name: 'Ali', qualification: 'Maçon', alike: true },
      { id: 'w-b', name: 'Ali', qualification: 'Maçon', alike: true },
      { id: 'w-c', name: 'Ali', qualification: 'Ferrailleur' },
      { id: ZIED, name: 'Zied Hammami' },
    ]);
    api.onPost('/worksites/w-1/expenses').reply(201, { ...EXPENSE, type: ExpenseType.ADVANCE });
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    advance();
    expect(await screen.findAllByRole('option', { name: told('Maçon') })).toHaveLength(2);
    expect(screen.getByRole('option', { name: 'Zied Hammami' })).toBeTruthy();
    const picker = screen.getByRole('combobox', { name: /Ouvrier qui la reçoit/ });
    const advice = /^Plusieurs ouvriers portent ce nom/;
    const described = () => picker.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent).join(' | ');
    expect(screen.queryByText(advice)).toBeNull();
    fireEvent.change(picker, { target: { value: 'w-c' } });
    expect(screen.queryByText(advice)).toBeNull();
    fireEvent.change(picker, { target: { value: 'w-b' } });
    expect(described()).toContain(screen.getByText(advice).textContent);
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).toMatchObject({ workerId: 'w-b' });
    expect(JSON.stringify(posted()[0]?.body)).not.toContain('Maçon');
  });

  it('sends nothing without the worker, and says so — and no workerId on any other kind', async () => {
    api.onGet('/worksites/w-1/expenses/workers').reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    advance();
    await screen.findByRole('option', { name: 'Zied Hammami' });
    send();
    // Said at the top, and under the field — tied to it for a screen reader.
    expect(await screen.findAllByText("Choisissez l'ouvrier qui reçoit l'avance.")).toHaveLength(2);
    const picker = screen.getByRole('combobox', { name: /Ouvrier qui la reçoit/ });
    expect(picker.getAttribute('aria-invalid')).toBe('true');
    expect(picker.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent)).toContain(
      "Choisissez l'ouvrier qui reçoit l'avance.",
    );
    expect(posted()).toHaveLength(0);

    // Chosen, then the kind changed: the worker stays behind.
    fireEvent.change(screen.getByRole('combobox', { name: /Ouvrier qui la reçoit/ }), { target: { value: ZIED } });
    fill();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).not.toHaveProperty('workerId');
  });

  it('says when the team could not be read, and reads it again on « Réessayer »', async () => {
    api.onGet('/worksites/w-1/expenses/workers').replyOnce(500).onGet('/worksites/w-1/expenses/workers').reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    advance();
    expect(await screen.findByText("Impossible de charger l'équipe du chantier.")).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('option', { name: 'Zied Hammami' })).toBeTruthy();
    expect(screen.queryByText("Impossible de charger l'équipe du chantier.")).toBeNull();
  });

  it('says when the worksite has nobody to give it to', async () => {
    api.onGet('/worksites/w-1/expenses/workers').reply(200, []);
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    advance();
    expect(await screen.findByText(/Personne dans l'équipe de ce chantier/)).toBeTruthy();
  });

  it('says a worker refused (400 on workerId) — nothing recorded: « start again » under a new key', async () => {
    api.onGet('/worksites/w-1/expenses/workers').reply(200, [{ id: ZIED, name: 'Zied Hammami' }]);
    api.onPost('/worksites/w-1/expenses').replyOnce(400, { message: 'x', errors: [{ field: 'workerId', code: EXPENSE_ERRORS.invalid, message: 'x' }] });
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
    advance();
    await screen.findByRole('option', { name: 'Zied Hammami' });
    fireEvent.change(screen.getByRole('combobox', { name: /Ouvrier qui la reçoit/ }), { target: { value: ZIED } });
    send();

    expect(await screen.findAllByText(/ne peut pas recevoir d'avance sur ce chantier/)).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Recommencer avec une nouvelle saisie' })).toBeTruthy();
  });
});

describe('the machine a fuel or repair expense pays (docs/30 §12.4)', () => {
  const GRADER = { id: '5f0c7c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d', designation: 'Niveleuse', fleetNumber: 'NIV-2' };
  const ROLLER = { id: '6a1d8d2f-5d2f-4a8b-9c7d-1e2f3a4b5c6d', designation: 'Compacteur', fleetNumber: null };
  const TODAY = siteDay(new Date());
  const asking = (on: string) => `/worksites/w-1/expenses/equipment?on=${on}`;
  const asked = () => api.history.get.map((request) => request.url ?? '').filter((url) => url.includes('/expenses/equipment'));
  const picker = () => screen.getByRole('combobox', { name: 'Engin (facultatif)' }) as HTMLSelectElement;
  const choose = async (name: string, id: string) => {
    await screen.findByRole('option', { name });
    fireEvent.change(picker(), { target: { value: id } });
  };
  const open = () => renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" />);
  beforeEach(() => {
    flag.machines = true;
    api.onGet(/\/expenses\/equipment/).reply(200, [ROLLER, GRADER]);
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
  });

  it('closed: nothing shown, asked nor sent', async () => {
    flag.machines = false;
    open();
    fill();
    expect(screen.queryByRole('combobox', { name: 'Engin (facultatif)' })).toBeNull();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).not.toHaveProperty('equipmentId');
    expect(asked()).toEqual([]);
  });

  it('offers the machines of that day, in the API’s order, and sends the one chosen — for a fuel or repair expense only', async () => {
    open();
    for (const type of Object.values(ExpenseType).filter((one) => one !== ExpenseType.FUEL && one !== ExpenseType.REPAIR)) {
      fireEvent.change(screen.getByLabelText('Nature'), { target: { value: type } });
      expect(screen.queryByRole('combobox', { name: 'Engin (facultatif)' })).toBeNull();
    }
    expect(asked()).toEqual([]);
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.REPAIR } });
    fireEvent.change(screen.getByLabelText('Montant (DT)'), { target: { value: '80' } });
    await choose('Niveleuse · NIV-2', GRADER.id);
    expect([...picker().options].map((option) => option.textContent)).toEqual(['Aucun en particulier', 'Compacteur', 'Niveleuse · NIV-2']);
    expect(asked()).toEqual([asking(TODAY)]);
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).toMatchObject({ type: 'repair', equipmentId: GRADER.id });
  });

  it('goes without one: it is optional, and no field is sent', async () => {
    open();
    fill();
    await screen.findByRole('option', { name: 'Compacteur' });
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).not.toHaveProperty('equipmentId');
  });

  it('another kind, or another day, empties the choice — and the other day’s machines are asked', async () => {
    open();
    fill();
    await choose('Compacteur', ROLLER.id);
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.REPAIR } });
    expect(picker().value).toBe('');
    await choose('Compacteur', ROLLER.id);
    fireEvent.change(screen.getByLabelText('Payée le'), { target: { value: '2026-12-01' } });
    await waitFor(() => expect(asked()).toEqual([asking(TODAY), asking('2026-12-01')]));
    await screen.findByRole('option', { name: 'Compacteur' });
    expect(picker().value).toBe('');
    // A year half typed asks nothing.
    fireEvent.change(screen.getByLabelText('Payée le'), { target: { value: '0002-12-01' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toHaveLength(2);
  });

  it('refused, « Envoyer sans engin »: the same expense under the same key, without it — and still without it after a cut', async () => {
    api.onPost('/worksites/w-1/expenses').reply(400, { message: 'x', errors: [{ field: 'equipmentId', code: EXPENSE_ERRORS.invalid, message: 'x' }] });
    open();
    fill();
    await choose('Niveleuse · NIV-2', GRADER.id);
    send();
    const without = await screen.findByRole('button', { name: 'Envoyer sans engin' });
    api.onPost('/worksites/w-1/expenses').networkError();
    fireEvent.click(without);
    const again = await screen.findByRole('button', { name: 'Renvoyer' });
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    fireEvent.click(again);
    expect(await screen.findByRole('button', { name: 'Une autre dépense' })).toBeTruthy();
    const [first, second, third] = posted().map(({ body }) => body);
    const { equipmentId, ...rest } = first;
    expect(equipmentId).toBe(GRADER.id);
    expect([second, third]).toEqual([rest, rest]);
  });

  it('gone from the list read again: chosen no more, nor sent', async () => {
    const view = open();
    fill();
    await choose('Niveleuse · NIV-2', GRADER.id);
    api.onGet(/\/expenses\/equipment/).reply(200, [ROLLER]);
    await act(() => view.queryClient.refetchQueries({ queryKey: expenseKeys.ofWorksite('w-1') }));
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Niveleuse · NIV-2' })).toBeNull());
    expect(picker().value).toBe('');
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).not.toHaveProperty('equipmentId');
  });

  it('gone from the list once sent with no answer: sent again as it was, under the same key', async () => {
    api.onPost('/worksites/w-1/expenses').networkError();
    const view = open();
    fill();
    await choose('Niveleuse · NIV-2', GRADER.id);
    send();
    await screen.findByRole('button', { name: 'Renvoyer' });
    api.onGet(/\/expenses\/equipment/).reply(200, [ROLLER]);
    await act(() => view.queryClient.refetchQueries({ queryKey: expenseKeys.ofWorksite('w-1') }));
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Niveleuse · NIV-2' })).toBeNull());
    send('Renvoyer');
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual(posted()[0]);
    expect(posted()[0]?.body).toMatchObject({ equipmentId: GRADER.id });
  });

  it('says in the field that the machines are being read — the expense goes meanwhile', async () => {
    let answer: (value: [number, unknown]) => void = () => undefined;
    api.onGet(/\/expenses\/equipment/).reply(() => new Promise<[number, unknown]>((resolve) => (answer = resolve)));
    open();
    fill();
    const field = screen.getByLabelText('Engin (facultatif)') as HTMLSelectElement;
    expect(field.selectedOptions[0]!.textContent).toBe('La liste des engins se charge…');
    await waitFor(() => expect(asked()).toHaveLength(1));
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    answer([200, [ROLLER]]);
  });

  it('says there was none that day, or that they could not be read — the expense still goes', async () => {
    api.onGet(/\/expenses\/equipment/).reply(500);
    open();
    fill();
    expect(await screen.findByText('Impossible de charger les engins du chantier.')).toBeTruthy();
    api.onGet(/\/expenses\/equipment/).reply(200, []);
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText('Aucun engin affecté à ce chantier ce jour-là.')).toBeTruthy();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
  });

  it('refused (400 on equipmentId): said under the field; started again, it is chosen again from the list read again', async () => {
    api.onPost('/worksites/w-1/expenses').reply(400, { message: 'x', errors: [{ field: 'equipmentId', code: EXPENSE_ERRORS.invalid, message: 'x' }] });
    open();
    fill();
    await choose('Niveleuse · NIV-2', GRADER.id);
    send();
    expect((await screen.findAllByText(/n'est pas affecté à ce chantier ce jour-là/)).length).toBeGreaterThan(0);
    expect(picker().getAttribute('aria-invalid')).toBe('true');
    // The list is closed, and nothing offers to send the same machine again.
    expect(picker().disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Renvoyer' })).toBeNull();
    const before = asked().length;
    fireEvent.click(screen.getByRole('button', { name: 'Recommencer avec une nouvelle saisie' }));
    expect(picker().value).toBe('');
    await waitFor(() => expect(asked().length).toBeGreaterThan(before));
  });
});

describe('the current worksite changes while an expense is typed', () => {
  const ID = '5f0c7c1e-5d2f-4a8b-9c7d-1e2f3a4b5c6d';
  // The two worksites answer alike: a choice still there afterwards would show.
  const tasks = [{ id: 't-1', label: 'Terrassement' }];
  const north = <ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" tasks={tasks} />;
  const south = <ExpenseForm worksiteId="w-2" worksiteName="RN8 sud" tasks={tasks} />;
  const value = (name: string | RegExp) => (screen.getByRole('combobox', { name }) as HTMLSelectElement).value;
  const choose = (name: string | RegExp, to: string) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value: to } });
  const onMachine = async () => {
    const view = renderWithProviders(north);
    fill();
    choose('Tâche', 't-1');
    await screen.findByRole('option', { name: 'Niveleuse' });
    choose('Engin (facultatif)', ID);
    return view;
  };
  beforeEach(() => {
    flag.machines = true;
    api.onGet(/\/expenses\/equipment/).reply(200, [{ id: ID, designation: 'Niveleuse', fleetNumber: null }]);
    api.onGet(/\/expenses\/workers$/).reply(200, [{ id: ID, name: 'Zied Hammami' }]);
    api.onPost('/worksites/w-2/expenses').reply(201, { ...EXPENSE, worksiteId: 'w-2' });
  });

  it('nothing sent yet: the task and the machine are emptied, the rest is kept, and it goes to the new one', async () => {
    const view = await onMachine();
    view.rerender(south);
    await screen.findByRole('option', { name: 'Niveleuse' });
    expect([value('Tâche'), value('Engin (facultatif)')]).toEqual(['', '']);
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ url: '/worksites/w-2/expenses', body: { type: 'fuel', amount: 12_500, taskId: null } });
    expect(posted()[0]?.body).not.toHaveProperty('equipmentId');
  });

  it('an advance: its worker is asked again', async () => {
    const view = renderWithProviders(north);
    fill();
    choose('Nature', ExpenseType.ADVANCE);
    await screen.findByRole('option', { name: 'Zied Hammami' });
    choose(/Ouvrier qui la reçoit/, ID);
    view.rerender(south);
    await screen.findByRole('option', { name: 'Zied Hammami' });
    expect(value(/Ouvrier qui la reçoit/)).toBe('');
    send();
    expect((await screen.findAllByText(/ouvrier/i)).length).toBeGreaterThan(0);
    expect(posted()).toEqual([]);
  });

  it('already sent, no answer: nothing is emptied, and the machines shown stay those of its worksite', async () => {
    api.onPost('/worksites/w-1/expenses').networkError();
    const view = await onMachine();
    send();
    await screen.findByRole('button', { name: 'Renvoyer' });
    view.rerender(south);
    expect([value('Tâche'), value('Engin (facultatif)')]).toEqual(['t-1', ID]);
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    fireEvent.click(screen.getByRole('button', { name: 'Renvoyer' }));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual(posted()[0]);
    expect(api.history.get.filter((request) => request.url?.includes('/w-2/expenses/equipment'))).toEqual([]);
  });

  it('refused, then started again on the new one: what was chosen on the first is emptied', async () => {
    api.onPost('/worksites/w-1/expenses').reply(400, { message: 'x', errors: [{ field: 'equipmentId', code: EXPENSE_ERRORS.invalid, message: 'x' }] });
    const view = await onMachine();
    send();
    const again = await screen.findByRole('button', { name: 'Recommencer avec une nouvelle saisie' });
    view.rerender(south);
    expect(value('Tâche')).toBe('t-1');
    expect(value('Engin (facultatif)')).toBe(ID);
    fireEvent.click(again);
    expect([value('Tâche'), value('Engin (facultatif)')]).toEqual(['', '']);
  });
});

describe('the contract a subcontracting payment settles (docs/35 §3.4)', () => {
  const KERBS = { id: 'c-1', supplierId: 's', supplierName: 'Béton Sud', label: 'Bordures', taskIds: [], lastStatement: null, version: 1, amount: 80_000_000 };
  const PAINT = { ...KERBS, id: 'c-2', label: 'Peinture' };
  const URL = '/worksites/w-1/subcontracts';
  const asked = () => api.history.get.filter((request) => request.url?.endsWith('/subcontracts')).map((request) => request.url);
  const field = () => screen.getByRole('combobox', { name: 'Contrat payé' }) as HTMLSelectElement;
  const choose = async (name: string, id: string) => {
    await screen.findByRole('option', { name });
    fireEvent.change(field(), { target: { value: id } });
  };
  const fillIt = () => {
    fill();
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.SUBCONTRACTING } });
  };
  const form = (id = 'w-1') => <ExpenseForm worksiteId={id} worksiteName="RN7 nord" />;
  beforeEach(() => {
    flag.contracts = true;
    api.onGet(URL).reply(200, [KERBS, PAINT]);
    api.onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
  });

  /** The answers to come replace the one every test starts with. */
  const first = () => {
    api.resetHandlers();
    api.onGet(URL).reply(200, [KERBS, PAINT]);
  };

  it('closed, or for another kind: nothing shown, asked nor sent', async () => {
    flag.contracts = false;
    const view = renderWithProviders(form());
    fillIt();
    expect(screen.queryByText('Contrat payé')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.FUEL } });
    flag.contracts = true;
    view.rerender(form());
    expect(screen.queryByText('Contrat payé')).toBeNull();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).not.toHaveProperty('subcontractId');
    expect(asked()).toEqual([]);
  });

  it('asked for before sending; the one chosen goes with the payment, and what is paid on it is read again', async () => {
    const { client } = withClient(() => form());
    client.setQueryData(['subcontracts', 'worksite', 'elsewhere'], []);
    fillIt();
    await screen.findByRole('option', { name: 'Bordures · Béton Sud' });
    send();
    expect((await screen.findAllByText('Choisissez le contrat payé, ou « Hors contrat ».')).length).toBe(2);
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(posted()).toEqual([]);
    await choose('Bordures · Béton Sud', KERBS.id);
    expect(screen.queryByText('Choisissez le contrat payé, ou « Hors contrat ».')).toBeNull();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).toMatchObject({ type: 'subcontracting', subcontractId: KERBS.id });
    await waitFor(() => expect(client.getQueryState(['subcontracts', 'worksite', 'elsewhere'])?.isInvalidated).toBe(true));
  });

  it('« outside any contract » is said by the person, with what it does to the cost', async () => {
    renderWithProviders(form());
    fillIt();
    await choose('Hors contrat', 'outside');
    expect(screen.getByText(/comptera dans le coût du chantier, en plus des contrats/)).toBeTruthy();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]?.body).not.toHaveProperty('subcontractId');
  });

  it('« outside any contract », no answer: the same again, naming none', async () => {
    first();
    api.onPost('/worksites/w-1/expenses').networkErrorOnce().onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    renderWithProviders(form());
    fillIt();
    await choose('Hors contrat', 'outside');
    send();
    await screen.findByRole('button', { name: 'Renvoyer' });
    expect(field().value).toBe('outside');
    send('Renvoyer');
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual(posted()[0]);
  });

  it('read only once the rights are — and forgotten when the right goes', async () => {
    rights.settled = false;
    const { client, view } = withClient(() => form());
    fillIt();
    await new Promise((done) => setTimeout(done, 30));
    expect(asked()).toEqual([]);
    rights.settled = true;
    view.rerender(view.page());
    await screen.findByRole('option', { name: 'Bordures · Béton Sud' });
    rights.contracts = false;
    view.rerender(view.page());
    await waitFor(() => expect(client.getQueryData(['subcontracts', 'worksite', 'w-1'])).toBeUndefined());
    expect(screen.getByText(/Vous ne voyez pas les contrats de ce chantier/)).toBeTruthy();
  });

  it('the sums leave with budget:read: the contracts read again without them', async () => {
    const { client, view } = withClient(() => form());
    client.setQueryData(['subcontracts', 'amendments', 'c-1'], [{ id: 'a', previousAmount: 1, amount: 2 }]);
    fillIt();
    await screen.findByRole('option', { name: 'Bordures · Béton Sud' });
    const { amount: _sum, ...bare } = KERBS;
    api.onGet(URL).reply(200, [bare]);
    rights.money = false;
    view.rerender(view.page());
    await waitFor(() => expect(client.getQueryData(['subcontracts', 'worksite', 'w-1'])).toEqual([bare]));
    expect(client.getQueryData(['subcontracts', 'amendments', 'c-1'])).toBeUndefined();
  });

  it('refused (404) because the right went: started again, the contracts are not asked for', async () => {
    first();
    api.onPost('/worksites/w-1/expenses').reply(404, { message: 'x' });
    const { view } = withClient(() => form());
    fillIt();
    await choose('Bordures · Béton Sud', KERBS.id);
    send();
    await screen.findAllByText(/Ce contrat, ou ce chantier, ne vous est plus ouvert/);
    rights.contracts = false;
    view.rerender(view.page());
    const before = asked().length;
    fireEvent.click(screen.getByRole('button', { name: 'Recommencer avec une nouvelle saisie' }));
    await new Promise((done) => setTimeout(done, 30));
    expect(asked()).toHaveLength(before);
  });

  it('without the sums, two alike are told apart by the lines they cover and what is stated', async () => {
    const { amount: _sum, ...bare } = KERBS;
    api.onGet(URL).reply(200, [
      { ...bare, taskIds: ['t-1', 't-2'] },
      { ...bare, id: 'c-3', taskIds: ['t-2'], lastStatement: { percent: 60, on: '2026-12-01', byLabel: null } },
    ]);
    const tasks = [{ id: 't-1', label: 'Bordures PK 2' }, { id: 't-2', label: 'Bordures PK 4' }];
    renderWithProviders(<ExpenseForm worksiteId="w-1" worksiteName="RN7 nord" tasks={tasks} />);
    fillIt();
    const one = 'Bordures · Béton Sud · Bordures PK 2 et Bordures PK 4';
    await screen.findByRole('option', { name: one });
    expect(field().options[2]?.textContent).toMatch(/^Bordures · Béton Sud · Bordures PK 4 · constaté à 60 % le /);
    await choose(one, 'c-1');
    expect(screen.queryByText(/Un autre contrat se lit pareil/)).toBeNull();
  });

  it('nothing tells two of them apart: said once one is chosen, and only of those', async () => {
    const { amount: _sum, ...bare } = KERBS;
    api.onGet(URL).reply(200, [bare, { ...bare, id: 'c-3' }, { ...bare, id: 'c-2', label: 'Peinture' }]);
    renderWithProviders(form());
    fillIt();
    await choose('Peinture · Béton Sud', 'c-2');
    expect(screen.queryByText(/Un autre contrat se lit pareil/)).toBeNull();
    fireEvent.change(field(), { target: { value: 'c-3' } });
    expect(screen.getByText(/Un autre contrat se lit pareil/)).toBeTruthy();
  });

  it('two contracts that read the same are told apart by their amount', async () => {
    api.onGet(URL).reply(200, [KERBS, { ...KERBS, id: 'c-3', amount: 12_000_000 }, PAINT]);
    renderWithProviders(form());
    fillIt();
    await screen.findByRole('option', { name: 'Peinture · Béton Sud' });
    const names = [...field().options].map((option) => option.textContent);
    expect(names[1]).toMatch(/^Bordures · Béton Sud · .*80/);
    expect(names[2]).toMatch(/^Bordures · Béton Sud · .*12/);
  });

  it('no contract on the worksite: said, and the payment goes', async () => {
    api.onGet(URL).reply(200, []);
    renderWithProviders(form());
    fillIt();
    expect(await screen.findByText(/Aucun contrat de sous-traitance sur ce chantier/)).toBeTruthy();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
  });

  it('no right to read them: never asked, and said — only once the rights are read', async () => {
    Object.assign(rights, { contracts: false, settled: false });
    const view = renderWithProviders(form());
    fillIt();
    expect(screen.queryByText(/Vous ne voyez pas les contrats/)).toBeNull();
    send();
    expect(posted()).toEqual([]);
    rights.settled = true;
    view.rerender(form());
    expect(screen.getByText(/Vous ne voyez pas les contrats de ce chantier/)).toBeTruthy();
    send();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(asked()).toEqual([]);
  });

  it('the list unreadable: said, read again on « Réessayer » — never a payment left unlinked in silence', async () => {
    api.onGet(URL).reply(500);
    renderWithProviders(form());
    fillIt();
    expect(await screen.findByText('Impossible de charger les contrats du chantier.')).toBeTruthy();
    send();
    expect(posted()).toEqual([]);
    api.onGet(URL).reply(200, [KERBS]);
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('option', { name: 'Bordures · Béton Sud' })).toBeTruthy();
  });

  it('no answer: the same contract again under the same key — even gone from the list, or the right to read it gone', async () => {
    first();
    api.onPost('/worksites/w-1/expenses').networkErrorOnce().onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    const { client, view } = withClient(() => form());
    fillIt();
    await choose('Bordures · Béton Sud', KERBS.id);
    send();
    await screen.findByRole('button', { name: 'Renvoyer' });
    act(() => void client.setQueryData(['subcontracts', 'worksite', 'w-1'], [PAINT]));
    rights.contracts = false;
    view.rerender(view.page());
    expect(screen.queryByText(/Vous ne voyez pas les contrats/)).toBeNull();
    send('Renvoyer');
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual(posted()[0]);
    expect(posted()[1]?.body.subcontractId).toBe(KERBS.id);
  });

  it('gone since (404): nothing recorded, said under the field — started again, chosen from the list read again', async () => {
    first();
    api.onPost('/worksites/w-1/expenses').replyOnce(404, { message: 'x' }).onPost('/worksites/w-1/expenses').reply(201, EXPENSE);
    renderWithProviders(form());
    fillIt();
    await choose('Bordures · Béton Sud', KERBS.id);
    send();
    expect(await screen.findAllByText(/Ce contrat, ou ce chantier, ne vous est plus ouvert/)).toHaveLength(2);
    api.onGet(URL).reply(200, [PAINT]);
    fireEvent.click(screen.getByRole('button', { name: 'Recommencer avec une nouvelle saisie' }));
    expect(field().value).toBe('');
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Bordures · Béton Sud' })).toBeNull());
    await choose('Peinture · Béton Sud', PAINT.id);
    send();
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]?.body.subcontractId).toBe(PAINT.id);
    expect(posted()[1]?.body.clientId).not.toBe(posted()[0]?.body.clientId);
  });

  it('another kind, or another worksite: chosen again', async () => {
    api.onGet('/worksites/w-2/subcontracts').reply(200, [{ ...KERBS }]);
    const view = renderWithProviders(form());
    fillIt();
    await choose('Bordures · Béton Sud', KERBS.id);
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.FUEL } });
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.SUBCONTRACTING } });
    expect(field().value).toBe('');
    await choose('Bordures · Béton Sud', KERBS.id);
    view.rerender(form('w-2'));
    await screen.findByRole('option', { name: 'Bordures · Béton Sud' });
    expect(field().value).toBe('');
  });
});
