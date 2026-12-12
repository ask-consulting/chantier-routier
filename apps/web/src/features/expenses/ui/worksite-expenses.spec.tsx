import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpensePaidFrom, ExpenseType, type IExpense } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { WorksiteExpenses } from './worksite-expenses';

let canManage = true;
vi.mock('@/features/auth', () => ({ useAccessSettled: () => true, usePermission: () => canManage }));

const WORKSITE = 'w-1';
const fuel: IExpense = {
  id: 'e-1',
  worksiteId: WORKSITE,
  type: ExpenseType.FUEL,
  amount: 120_500,
  spentOn: '2026-12-04',
  label: 'Gasoil pelle',
  supplier: 'Station Agil',
  paidFrom: ExpensePaidFrom.WORKSITE_CASH,
  taskId: 't-1',
  taskLabel: 'Terrassement',
  hasReceipt: true,
  recordedById: 'u-1',
  recordedByLabel: 'Karim Benali',
  cancelledAt: null,
  cancelledByLabel: null,
  cancelReason: null,
  createdAt: '2026-12-04T08:00:00.000Z',
};
const repair: IExpense = {
  ...fuel,
  id: 'e-2',
  type: ExpenseType.REPAIR,
  amount: 300_000,
  spentOn: '2026-12-05',
  label: 'Pneu',
  supplier: null,
  taskId: null,
  taskLabel: null,
  hasReceipt: false,
};
const cancelled: IExpense = {
  ...fuel,
  id: 'e-3',
  amount: 999_000,
  spentOn: '2026-12-03',
  label: 'Doublon',
  hasReceipt: false,
  cancelledAt: '2026-12-04T09:00:00.000Z',
  cancelledByLabel: 'Amel Ben Salah',
  cancelReason: 'saisie en double',
};

let mock: MockAdapter;
beforeEach(() => {
  canManage = true;
  setCurrency('TND');
  mock = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  mock.restore();
  cleanup();
});

/** Both shapes are in the DOM, one hidden by CSS: each is asked on its own. */
const table = async () => within(await screen.findByRole('table'));
const cards = async () => within(await screen.findByRole('list'));
const rows = () => screen.getAllByRole('row').slice(1);

describe('WorksiteExpenses', () => {
  it('lists the latest first, says who entered each and on what task — the total leaves the cancelled one out', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel, cancelled, repair]);
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);

    const list = await table();
    expect(rows().map((row) => within(row).getAllByRole('cell')[2]!.textContent)).toEqual([
      expect.stringContaining('Pneu'),
      expect.stringContaining('Gasoil pelle'),
      expect.stringContaining('Doublon'),
    ]);
    expect(list.getAllByText(/Terrassement · saisie par Karim Benali/)).toHaveLength(2);
    expect(list.getAllByText(/Frais généraux du chantier/).length).toBeGreaterThan(0);
    expect(list.getAllByText('Carburant', { selector: 'td' })).toHaveLength(2);
    expect(list.getByText('Réparation', { selector: 'td' })).toBeTruthy();
    expect(list.getByText(/par Amel Ben Salah : saisie en double/)).toBeTruthy();
    // 120,500 + 300,000: the 999 DT cancelled count for nothing.
    expect(screen.getByText(/Total, hors dépenses annulées/).textContent).toMatch(/420,5/);
  });

  it('cancels with a reason, and reads the list again', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).replyOnce(200, [fuel]).onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [{ ...fuel, cancelledAt: 'x', cancelReason: 'erreur', cancelledByLabel: 'Moi' }]);
    mock.onPost('/expenses/e-1/cancel').reply(200, { ...fuel, cancelledAt: 'x' });
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);

    fireEvent.click((await table()).getByRole('button', { name: 'Annuler la dépense « Gasoil pelle »' }));
    const dialog = within(screen.getByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Annuler la dépense' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: '  erreur  ' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]!.data)).toEqual({ reason: 'erreur' });
    expect(await (await table()).findByText(/par Moi : erreur/)).toBeTruthy();
  });

  it('says it when someone cancelled it first — and the list is read again', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel]);
    mock.onPost('/expenses/e-1/cancel').reply(409, {
      statusCode: 409,
      message: 'x',
      errors: [{ field: 'id', code: 'expenses.errors.alreadyCancelled', message: 'x' }],
    });
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);

    fireEvent.click((await table()).getByRole('button', { name: 'Annuler la dépense « Gasoil pelle »' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'erreur' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Annuler la dépense' }));

    expect(await dialog.findByText('Cette dépense a déjà été annulée.')).toBeTruthy();
    await waitFor(() => expect(mock.history.get).toHaveLength(2));
  });

  it('offers no cancel without the permission, nor on one already cancelled', async () => {
    canManage = false;
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel, cancelled]);
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);
    await table();
    expect(screen.queryByRole('button', { name: /Annuler la dépense/ })).toBeNull();
  });

  it('offers a manager to cancel only what still counts', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel, cancelled]);
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);
    expect((await table()).getAllByRole('button', { name: /Annuler la dépense/ }).map((button) => button.getAttribute('aria-label'))).toEqual([
      'Annuler la dépense « Gasoil pelle »',
    ]);
  });

  it('opens the receipt through the short-lived link the API signs, by the person’s own click', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel, repair]);
    mock.onGet('/expenses/e-1/receipt').reply(200, { url: 'https://files.test/r?sig=abc', expiresAt: '2026-12-06T10:05:00Z' });
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);

    const list = await table();
    const buttons = list.getAllByRole('button', { name: 'Justificatif' });
    // Only the expense with a receipt offers one.
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);

    const link = await list.findByRole('link', { name: 'Ouvrir le justificatif' });
    expect(link.getAttribute('href')).toBe('https://files.test/r?sig=abc');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // Opened: the button is back, to ask for a fresh link.
    link.addEventListener('click', (click) => click.preventDefault());
    fireEvent.click(link);
    expect(await list.findByRole('button', { name: 'Justificatif' })).toBeTruthy();
  });

  it('refuses a reason that says nothing, as the API does — spaces, invisible marks, punctuation', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel]);
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);
    fireEvent.click((await table()).getByRole('button', { name: 'Annuler la dépense « Gasoil pelle »' }));
    const dialog = within(screen.getByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Annuler la dépense' }) as HTMLButtonElement;
    for (const said of ['   ', '\u200B\u3164', '...']) {
      fireEvent.change(dialog.getByRole('textbox'), { target: { value: said } });
      expect(confirm.disabled).toBe(true);
    }
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'خطأ' } });
    expect(confirm.disabled).toBe(false);
  });

  it('says a receipt the API will not give as gone — not « try again »', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel]);
    mock.onGet('/expenses/e-1/receipt').reply(404, { statusCode: 404, message: 'x' });
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);
    fireEvent.click((await table()).getByRole('button', { name: 'Justificatif' }));
    expect(await screen.findByText('Justificatif introuvable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
  });

  it('shows one who only records their own expenses, from /mine — and says when there are none', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses/mine`).replyOnce(200, [fuel]).onGet(`/worksites/${WORKSITE}/expenses/mine`).reply(200, []);
    const view = renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} mine />);
    expect((await table()).getByText('Gasoil pelle')).toBeTruthy();
    expect(mock.history.get.map((request) => request.url)).toEqual([`/worksites/${WORKSITE}/expenses/mine`]);
    view.unmount();

    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} mine />);
    expect(await screen.findByText('Vous n’avez saisi aucune dépense sur ce chantier')).toBeTruthy();
  });

  it('on a phone, gives each expense whole on a card — amount, receipt and cancel included, no table to scroll', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, [fuel, cancelled]);
    mock.onGet('/expenses/e-1/receipt').reply(200, { url: 'https://files.test/r?sig=abc', expiresAt: '2099-12-06T10:05:00Z' });
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);

    const list = await cards();
    expect(screen.getByRole('list').closest('.xl\\:hidden')).toBeTruthy();
    expect(screen.getByRole('table').closest('.hidden')?.className).toBe('hidden xl:block');
    // The table's buttons stay side by side: wrapped, their column shrinks to one and every row doubles.
    const inTable = within(screen.getByRole('table')).getAllByRole('button')[0]!.parentElement!;
    expect(inTable.className.split(' ')).toContain('xl:flex-nowrap');
    const [first, second] = list.getAllByRole('listitem').map((item) => within(item));
    expect(first!.getByText('Gasoil pelle')).toBeTruthy();
    expect(first!.getByText(/120,5/)).toBeTruthy();
    expect(first!.getByText('Carburant')).toBeTruthy();
    expect(first!.getByText('Station Agil')).toBeTruthy();
    expect(second!.getByText('Doublon').className).toContain('line-through');
    expect(second!.queryByRole('button')).toBeNull();

    fireEvent.click(first!.getByRole('button', { name: 'Justificatif' }));
    expect(await first!.findByRole('link', { name: 'Ouvrir le justificatif' })).toBeTruthy();
    fireEvent.click(first!.getByRole('button', { name: 'Annuler la dépense « Gasoil pelle »' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('says an empty worksite as such', async () => {
    mock.onGet(`/worksites/${WORKSITE}/expenses`).reply(200, []);
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);
    expect(await screen.findByText('Aucune dépense')).toBeTruthy();
  });
});

describe('the machine an expense pays (docs/30 §12.4)', () => {
  it('is named in the table and in the cards; nothing when there is none', async () => {
    mock.onGet().reply(200, [{ ...fuel, equipmentId: 'm-1', equipmentLabel: 'Niveleuse · NIV-2' }, { ...repair, equipmentId: null, equipmentLabel: null }]);
    renderWithProviders(<WorksiteExpenses worksiteId={WORKSITE} />);
    const rows = (await table()).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).queryByText('Niveleuse · NIV-2')?.tagName)).toEqual([undefined, 'BDI']);
    expect(screen.getAllByText('Niveleuse · NIV-2')).toHaveLength(2);
  });
});
