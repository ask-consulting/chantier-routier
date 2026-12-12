import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialUnit, Permission, PurchaseOrderStatus, type ICreateDelivery, type ICreatePurchaseOrder, type IPurchaseOrder } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { PurchaseOrders, type MaterialPickerComponent } from './purchase-orders';

/**
 * A worksite's purchase orders.
 *
 *   1. **A foreman sees what was ordered, never what it cost** — the API sent
 *      no price, and no action is offered.
 *   2. **An order is issued with its lines**, prices in the smallest unit.
 *   3. **Cancelling asks why.**
 *   4. **Receiving starts empty**, one tap fills in what is still to come, no price in sight.
 */

let granted = new Set<Permission>(Object.values(Permission));
let asked: (string | undefined)[] = [];
vi.mock('@/features/auth', () => ({
  Can: ({ permission, children }: { permission: Permission; children: React.ReactNode }) =>
    granted.has(permission) ? children : null,
  usePermission: (permission: Permission, worksiteId?: string) => {
    asked.push(worksiteId);
    return granted.has(permission);
  },
}));

/** The real picker needs the catalog; this one offers gravel. */
const Picker: MaterialPickerComponent = ({ value, onChange }) => (
  <select
    aria-label="Matière"
    value={value}
    onChange={(event) => onChange(event.target.value ? { id: event.target.value, label: 'Gravier', unit: MaterialUnit.TONNE } : null)}
  >
    <option value="">—</option>
    <option value="gravel">Gravier</option>
  </select>
);

const order: IPurchaseOrder = {
  id: 'po-1',
  worksiteId: 'ws-1',
  supplierId: 's-1',
  supplierName: 'Carrière Ben Arous',
  reference: 'BC-2026-0007',
  status: PurchaseOrderStatus.ORDERED,
  orderedOn: '2026-12-04',
  expectedOn: null,
  notes: null,
  cancelledAt: null,
  cancelReason: null,
  closedAt: null,
  closeReason: null,
  lines: [
    {
      id: 'l-1',
      materialId: 'gravel',
      labels: { fr: 'Gravier' },
      label: null,
      unit: MaterialUnit.TONNE,
      quantity: 12.5,
      receipt: { ordered: 12.5, delivered: 5, remaining: 7.5, status: 'partial' },
    },
  ],
  receiptStatus: 'partial',
};

let mock: MockAdapter;

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  asked = [];
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1/purchase-orders').reply(200, [order]);
  mock.onGet(/\/suppliers/).reply(200, { items: [{ id: 's-1', name: 'Carrière Ben Arous' }, { id: 's-8', name: 'Béton Sud', taxId: '1234567A' }, { id: 's-9', name: 'Béton Sud', taxId: null, phone: '74 000 000' }], total: 3, page: 1, limit: 1 });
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

describe('PurchaseOrders', () => {
  it('shows a foreman the order and its quantities, with no price and no action', async () => {
    granted = new Set([Permission.PURCHASE_READ]);
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);

    expect(await screen.findByText('BC-2026-0007')).toBeTruthy();
    expect(screen.getByText('Gravier')).toBeTruthy();
    expect(screen.getByText('12.5')).toBeTruthy();
    expect(screen.queryByText(/DT|TND/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Nouvelle commande|Annuler la commande/ })).toBeNull();
    // Asked about this worksite, not about any.
    expect(asked.every((worksiteId) => worksiteId === 'ws-1')).toBe(true);
  });

  it('issues an order: supplier, line, price in the smallest unit', async () => {
    mock.onPost('/worksites/ws-1/purchase-orders').reply(201, order);
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle commande' }));

    await screen.findByRole('option', { name: 'Carrière Ben Arous' });
    expect(screen.getAllByRole('option', { name: /Béton/ }).map((option) => option.textContent)).toEqual(['Béton Sud · 1234567A', 'Béton Sud · 74 000 000']);
    fireEvent.change(screen.getByLabelText('Fournisseur'), { target: { value: 's-1' } });
    fireEvent.change(screen.getByLabelText('Matière'), { target: { value: 'gravel' } });
    fireEvent.change(screen.getByLabelText('Quantité (t)'), { target: { value: '12,5' } });
    fireEvent.change(screen.getByLabelText('Prix unitaire'), { target: { value: '18,333' } });
    fireEvent.click(screen.getByRole('button', { name: 'Émettre la commande' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data as string)).toMatchObject({
      supplierId: 's-1',
      expectedOn: null,
      notes: null,
      lines: [{ materialId: 'gravel', quantity: 12.5, unitPrice: 18333 }],
    });
  });

  it('asks why before cancelling an order nothing came for', async () => {
    const pending: IPurchaseOrder = {
      ...order,
      receiptStatus: 'pending',
      lines: order.lines.map((line) => ({ ...line, receipt: { ordered: 12.5, delivered: 0, remaining: 12.5, status: 'pending' } })),
    };
    mock.onGet('/worksites/ws-1/purchase-orders').reply(200, [pending]);
    mock.onPost('/purchase-orders/po-1/cancel').reply(200, { ...pending, status: PurchaseOrderStatus.CANCELLED });
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la commande' }));

    const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: 'Annuler la commande' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Motif'), { target: { value: 'Commandée en double' } });
    fireEvent.click(confirm);

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data as string)).toEqual({ reason: 'Commandée en double' });
  });

  it('receives against the order: empty lines, one tap for all the rest', async () => {
    granted = new Set([Permission.PURCHASE_READ, Permission.DELIVERY_RECORD]);
    mock.onPost('/purchase-orders/po-1/deliveries').reply(201, {});
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
    expect(await screen.findByText('Livrée en partie')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Annuler la commande' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Réceptionner' }));

    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByLabelText('Gravier (t)') as HTMLInputElement).value).toBe('');
    fireEvent.click(dialog.getByRole('button', { name: 'Tout le reste est arrivé' }));
    expect((dialog.getByLabelText('Gravier (t)') as HTMLInputElement).value).toBe('7.5');
    expect(dialog.queryByText(/DT|TND|Prix/)).toBeNull();
    fireEvent.change(dialog.getByLabelText('N° du bon de livraison'), { target: { value: ' BL 4512 ' } });
    fireEvent.change(dialog.getByLabelText('Gravier (t)'), { target: { value: '7,5' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Réceptionner' }));

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0].data as string)).toMatchObject({
      noteNumber: 'BL 4512',
      lines: [{ orderLineId: 'l-1', quantity: 7.5 }],
    });
  });

  it('closes, not cancels, an order something came for — and says why the API refused', async () => {
    mock.onPost('/purchase-orders/po-1/close').reply(409, {
      message: 'This purchase order is no longer open',
      errors: [{ field: 'status', code: 'purchases.errors.orderNotOpen', message: 'no longer open' }],
    });
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Clôturer la commande' }));
    expect(screen.queryByRole('button', { name: 'Annuler la commande' })).toBeNull();

    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Motif'), { target: { value: 'Le reste vient d’ailleurs' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Clôturer la commande' }));

    expect(await dialog.findByText('Cette commande n’est plus ouverte : rechargez la page.')).toBeTruthy();
    expect(JSON.parse(mock.history.post[0]?.data as string)).toEqual({ reason: 'Le reste vient d’ailleurs' });
  });

  it('says why the API refused a delivery, and keeps three decimals at most', async () => {
    granted = new Set([Permission.PURCHASE_READ, Permission.DELIVERY_RECORD]);
    mock.onPost('/purchase-orders/po-1/deliveries').reply(409, {
      message: 'no longer open',
      errors: [{ field: 'status', code: 'purchases.errors.orderNotOpen', message: 'no longer open' }],
    });
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réceptionner' }));
    const dialog = within(screen.getByRole('dialog'));
    const receive = dialog.getByRole('button', { name: 'Réceptionner' }) as HTMLButtonElement;

    const why = /Un nombre au-dessus de zéro, trois décimales au plus/;
    expect(dialog.queryByText(why)).toBeNull();
    // A closed button always says why.
    for (const wrong of ['7,5004', '0', 'abc']) {
      fireEvent.change(dialog.getByLabelText('Gravier (t)'), { target: { value: wrong } });
      expect(receive.disabled).toBe(true);
      expect(dialog.getByText(why)).toBeTruthy();
    }
    fireEvent.change(dialog.getByLabelText('Gravier (t)'), { target: { value: '7,5' } });
    expect(dialog.queryByText(why)).toBeNull();
    fireEvent.click(receive);

    expect(await dialog.findByText('Cette commande n’est plus ouverte : rechargez la page.')).toBeTruthy();
  });


  describe('a delivery sent with no answer may be recorded', () => {
    const DELIVERIES = '/purchase-orders/po-1/deliveries';
    const sent = () => mock.history.post.map((call) => JSON.parse(call.data as string) as ICreateDelivery);
    const open = async ({ online = true } = {}) => {
      granted = new Set([Permission.PURCHASE_READ, Permission.DELIVERY_RECORD]);
      renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Réceptionner' }));
      fireEvent.change(quantity(), { target: { value: '7,5' } });
      onlineManager.setOnline(online);
      press('Réceptionner');
    };
    const dialog = () => within(screen.getAllByRole('dialog')[0]!);
    const quantity = () => dialog().getByLabelText('Gravier (t)') as HTMLInputElement;
    const press = (name: string) => fireEvent.click(dialog().getByRole('button', { name }));

    it.each([
      ['the network cut', (on: ReturnType<typeof mock.onPost>) => on.networkErrorOnce()],
      ['a 503', (on: ReturnType<typeof mock.onPost>) => on.replyOnce(503)],
      ['a 408', (on: ReturnType<typeof mock.onPost>) => on.replyOnce(408)],
    ])('%s: what was sent is held, and goes again under the same key', async (_, fail) => {
      fail(mock.onPost(DELIVERIES)).onPost(DELIVERIES).reply(200, {});
      await open();

      expect(await dialog().findByText(/a peut-être été enregistrée. Renvoyez-la telle quelle/)).toBeTruthy();
      // No other words beside it: nothing says it failed.
      expect(dialog().queryByText(/n’a pas pu être enregistrée/)).toBeNull();
      const fields = ['Gravier (t)', 'Livré le', 'N° du bon de livraison'].map((label) => dialog().getByLabelText(label) as HTMLInputElement);
      expect(fields.map((field) => field.disabled)).toEqual([true, true, true]);
      expect((dialog().getByRole('button', { name: 'Tout le reste est arrivé' }) as HTMLButtonElement).disabled).toBe(true);

      press('Renvoyer');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const [first, again] = sent();
      expect(first!.clientId).toMatch(/^[0-9a-f-]{36}$/);
      expect(again).toEqual(first);
      expect(sent()).toHaveLength(2);
    });

    it('pressed twice at once, it goes once — and again after a refusal', async () => {
      mock.onPost(DELIVERIES).replyOnce(400, { message: 'x', errors: [{ field: 'deliveredOn', code: 'form.errors.invalid', message: 'x' }] }).onPost(DELIVERIES).reply(201, {});
      granted = new Set([Permission.PURCHASE_READ, Permission.DELIVERY_RECORD]);
      renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Réceptionner' }));
      fireEvent.change(quantity(), { target: { value: '7,5' } });
      const twice = () => {
        const button = dialog().getByRole('button', { name: 'Réceptionner' });
        // In one frame: nothing is drawn between the two.
        act(() => {
          button.click();
          button.click();
        });
      };
      twice();
      expect(await dialog().findByText(/ne peut pas être après demain/)).toBeTruthy();
      expect(sent()).toHaveLength(1);
      twice();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(sent()).toHaveLength(2);
    });

    it('while it goes nothing can be typed: what is held is what went', async () => {
      let cut = () => {};
      mock.onPost(DELIVERIES).reply(() => new Promise((_, reject) => (cut = () => reject(new Error('Network Error')))));
      await open();
      await waitFor(() => expect(sent()).toHaveLength(1));
      const locked = () => [
        ...['Gravier (t)', 'Livré le', 'N° du bon de livraison'].map((label) => (dialog().getByLabelText(label) as HTMLInputElement).disabled),
        (dialog().getByRole('button', { name: 'Tout le reste est arrivé' }) as HTMLButtonElement).disabled,
      ];
      expect(locked()).toEqual([true, true, true, true]);
      await act(async () => cut());
      expect(await dialog().findByText(/a peut-être été enregistrée/)).toBeTruthy();
      expect([quantity().value, sent()[0]!.lines[0]!.quantity]).toEqual(['7,5', 7.5]);
    });

    it('a refusal of the second send says nothing of the first: still held, one message that says what to do', async () => {
      mock.onPost(DELIVERIES).networkErrorOnce().onPost(DELIVERIES).replyOnce(409, {
        message: 'no longer open',
        errors: [{ field: 'status', code: 'purchases.errors.orderNotOpen', message: 'no longer open' }],
      }).onPost(DELIVERIES).reply(200, {});
      await open();
      await dialog().findByText(/a peut-être été enregistrée/);
      press('Renvoyer');
      expect(await dialog().findByText(/Abandonnez, puis regardez ce que la commande indique comme livré/)).toBeTruthy();
      expect(dialog().getAllByRole('alert')).toHaveLength(1);
      expect(quantity().disabled).toBe(true);
      press('Renvoyer');
      await waitFor(() => expect(sent()).toHaveLength(3));
      expect(new Set(sent().map((data) => data.clientId)).size).toBe(1);
    });

    it.each(['Annuler', 'Fermer'])('waiting for the network, « %s » closes it and nothing ever leaves', async (way) => {
      mock.onPost(DELIVERIES).reply(201, {});
      try {
        await open({ online: false });
        await dialog().findByText(/En attente du réseau/);
        press(way);
        expect(screen.queryByRole('dialog')).toBeNull();
      } finally {
        await act(async () => onlineManager.setOnline(true));
      }
      expect(sent()).toHaveLength(0);
    });

    it('more than the API takes is not sent', async () => {
      mock.onPost(DELIVERIES).reply(400, { message: 'x' });
      await open();
      await dialog().findByText(/n’a pas pu être enregistrée/);
      fireEvent.change(quantity(), { target: { value: '100000000000' } });
      expect((dialog().getByRole('button', { name: 'Réceptionner' }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(quantity(), { target: { value: '99999999999' } });
      expect((dialog().getByRole('button', { name: 'Réceptionner' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('closed only after a question; given up, the order is read again', async () => {
      mock.onPost(DELIVERIES).networkError();
      await open();
      await dialog().findByText(/a peut-être été enregistrée/);
      const reads = mock.history.get.length;
      // Each way out asks: the button, and the cross.
      for (const way of ['Abandonner', 'Fermer']) {
        press(way);
        expect(await screen.findByText(/elle risque de compter deux fois/)).toBeTruthy();
        // The question's cross says the same as its button.
        fireEvent.click(screen.getAllByRole('button', { name: 'Revenir à la réception' }).at(-1)!);
        expect(quantity().value).toBe('7,5');
      }
      press('Abandonner');
      const question = within(screen.getByRole('dialog', { name: 'Abandonner cette réception ?' }));
      fireEvent.click(question.getByRole('button', { name: 'Abandonner' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(mock.history.get.length).toBeGreaterThan(reads));
      expect(sent()).toHaveLength(1);
    });

    it('refused at once, nothing is recorded: corrected freely, closed without a question', async () => {
      mock.onPost(DELIVERIES).reply(400, { message: 'x', errors: [{ field: 'deliveredOn', code: 'form.errors.invalid', message: 'x' }] });
      await open();
      expect(await dialog().findByText(/ne peut pas être après demain/)).toBeTruthy();
      expect(dialog().queryByText(/a peut-être été enregistrée/)).toBeNull();
      expect(quantity().disabled).toBe(false);
      press('Annuler');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('sent again, its key held with other content: that, and not what to do about a silence', async () => {
      mock
        .onPost(DELIVERIES)
        .networkErrorOnce()
        .onPost(DELIVERIES)
        .reply(409, { message: 'x', errors: [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message: 'x' }] });
      await open();
      await dialog().findByText(/a peut-être été enregistrée/);
      press('Renvoyer');
      expect(await dialog().findByText(/Cette réception a déjà été envoyée avec un autre contenu/)).toBeTruthy();
      expect(dialog().queryByText(/Ce renvoi est refusé/)).toBeNull();
    });

    it('a key the API holds with other content: said in words', async () => {
      mock.onPost(DELIVERIES).reply(409, { message: 'x', errors: [{ field: 'clientId', code: 'purchases.errors.clientIdTaken', message: 'x' }] });
      await open();
      expect(await dialog().findByText(/déjà été envoyée avec un autre contenu/)).toBeTruthy();
    });
  });

  it('names the line a delivery is refused for, by what it brings — the empty ones not counted', async () => {
    const sand = { ...order.lines[0]!, id: 'l-2', label: 'Sable' };
    mock.onGet('/worksites/ws-1/purchase-orders').reply(200, [{ ...order, lines: [order.lines[0]!, sand] }]);
    mock.onPost('/purchase-orders/po-1/deliveries').reply(400, { message: 'x', errors: [{ field: 'lines.0.quantity', code: 'form.errors.invalid', message: 'x' }] });
    granted = new Set([Permission.PURCHASE_READ, Permission.DELIVERY_RECORD]);
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réceptionner' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Sable (t)'), { target: { value: '7,5' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Réceptionner' }));
    expect(await dialog.findByText(/« Sable » : mettez une quantité/)).toBeTruthy();
  });

  describe('an order sent with no answer may be issued', () => {
    const ORDERS = '/worksites/ws-1/purchase-orders';
    const sent = () => mock.history.post.map((call) => JSON.parse(call.data as string) as ICreatePurchaseOrder);
    const drawer = () => within(screen.getAllByRole('dialog')[0]!);
    const press = (name: string) => fireEvent.click(drawer().getByRole('button', { name }));
    const closed = (label: string) => (drawer().getByLabelText(label) as HTMLInputElement).matches(':disabled');
    const FIELDS = ['Fournisseur', 'Matière', 'Quantité (t)', 'Prix unitaire', 'Date de commande'];
    const issue = async ({ online = true } = {}) => {
      renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Nouvelle commande' }));
      await screen.findByRole('option', { name: 'Carrière Ben Arous' });
      fireEvent.change(drawer().getByLabelText('Fournisseur'), { target: { value: 's-1' } });
      fireEvent.change(drawer().getByLabelText('Matière'), { target: { value: 'gravel' } });
      fireEvent.change(drawer().getByLabelText('Quantité (t)'), { target: { value: '12,5' } });
      fireEvent.change(drawer().getByLabelText('Prix unitaire'), { target: { value: '18,333' } });
      onlineManager.setOnline(online);
      press('Émettre la commande');
    };
    const refusal = (field: string, code: string) => ({ message: 'x', errors: [{ field, code, message: 'x' }] });

    it('held as it was sent, and goes again under the same key', async () => {
      mock.onPost(ORDERS).networkErrorOnce().onPost(ORDERS).reply(200, order);
      await issue();
      expect(await drawer().findByText(/la commande a peut-être été émise. Renvoyez-la telle quelle/)).toBeTruthy();
      // No other words beside it: nothing says it failed.
      expect(drawer().queryByText(/n’a pas pu être émise/)).toBeNull();
      expect(FIELDS.map(closed)).toEqual(FIELDS.map(() => true));
      press('Renvoyer');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const [first, again] = sent();
      expect(first!.clientId).toMatch(/^[0-9a-f-]{36}$/);
      expect(again).toEqual(first);
    });

    it('while it goes nothing can be typed', async () => {
      let cut = () => {};
      mock.onPost(ORDERS).reply(() => new Promise((_, reject) => (cut = () => reject(new Error('Network Error')))));
      await issue();
      await waitFor(() => expect(sent()).toHaveLength(1));
      expect(FIELDS.map(closed)).toEqual(FIELDS.map(() => true));
      await act(async () => cut());
      expect(await drawer().findByText(/a peut-être été émise/)).toBeTruthy();
    });

    it('what it came to is said beside its button, not above what was typed', async () => {
      mock.onPost(ORDERS).networkErrorOnce().onPost(ORDERS).reply(400, refusal('lines.0.quantity', 'form.errors.invalid'));
      await issue();
      const form = screen.getAllByRole('dialog')[0]!.querySelector('form')!;
      const beside = (message: HTMLElement) => {
        expect(form.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(message.closest('[role=alert]')).toBeTruthy();
      };
      beside(await drawer().findByText(/a peut-être été émise/));
      press('Renvoyer');
      beside(await drawer().findByText(/Ce renvoi est refusé/));
    });

    it.each(['Annuler', 'Fermer'])('waiting for the network, « %s » closes it and nothing ever leaves', async (way) => {
      mock.onPost(ORDERS).reply(201, order);
      try {
        await issue({ online: false });
        await drawer().findByText(/En attente du réseau/);
        press(way);
        expect(screen.queryByRole('dialog')).toBeNull();
      } finally {
        await act(async () => onlineManager.setOnline(true));
      }
      expect(sent()).toHaveLength(0);
    });

    it('takes the biggest total the API keeps, says one past it, and never brings the page down', async () => {
      mock.onPost(ORDERS).reply(400, { message: 'x' });
      await issue();
      await drawer().findByText(/n’a pas pu être émise/);
      const type = (quantity: string, price: string) => {
        fireEvent.change(drawer().getByLabelText('Quantité (t)'), { target: { value: quantity } });
        fireEvent.change(drawer().getByLabelText('Prix unitaire'), { target: { value: price } });
      };
      const button = () => drawer().getByRole('button', { name: 'Émettre la commande' }) as HTMLButtonElement;
      // 6361 × 1 416 003 655,831 DT: to the millime, the biggest amount the API takes.
      type('6361', '1416003655,831');
      expect(drawer().getAllByText(/740,991/).length).toBeGreaterThan(0);
      expect(button().disabled).toBe(false);
      press('Émettre la commande');
      await waitFor(() => expect(sent()).toHaveLength(2));
      const line = sent()[1]!.lines[0]!;
      expect(line.quantity * line.unitPrice).toBe(Number.MAX_SAFE_INTEGER);

      await waitFor(() => expect(closed('Quantité (t)')).toBe(false));
      // A price read two ways: nothing goes until one of them is pressed.
      type('2', '10.000');
      expect(button().disabled).toBe(true);
      fireEvent.click(drawer().getByRole('button', { name: /10\s000\sdinars/ }));
      expect(button().disabled).toBe(false);
      expect(drawer().getAllByText(/20\s000,000/).length).toBeGreaterThan(0);

      type('6362', '1416003655,831');
      expect(drawer().getAllByText('montant trop grand').length).toBeGreaterThan(0);
      expect(drawer().getByText(/Le total est trop grand/)).toBeTruthy();
      expect(button().disabled).toBe(true);

      // One past the API's own bound on a quantity, its total still counted exactly.
      type('100000000000', '1');
      expect(drawer().getByText(/moins de 100 milliards/)).toBeTruthy();
      expect(button().disabled).toBe(true);
      type('99999999999999', '12');
      expect(drawer().getByText(/moins de 100 milliards/)).toBeTruthy();
      expect(button().disabled).toBe(true);
      type('99999999999', '1');
      expect(button().disabled).toBe(false);
    });

    it('a refusal of the second send says nothing of the first: still held, one message that says what to do', async () => {
      mock.onPost(ORDERS).networkErrorOnce().onPost(ORDERS).reply(400, refusal('supplierId', 'form.errors.unknownSupplier'));
      await issue();
      await drawer().findByText(/a peut-être été émise/);
      press('Renvoyer');
      expect(await drawer().findByText(/Abandonnez, puis regardez la liste des commandes/)).toBeTruthy();
      expect(drawer().getAllByRole('alert')).toHaveLength(1);
      press('Renvoyer');
      await waitFor(() => expect(sent()).toHaveLength(3));
      expect(new Set(sent().map((data) => data.clientId)).size).toBe(1);
    });

    it('closed only after a question; given up, the list is read again', async () => {
      mock.onPost(ORDERS).networkError();
      await issue();
      await drawer().findByText(/a peut-être été émise/);
      const reads = mock.history.get.length;
      for (const way of ['Abandonner', 'Fermer']) {
        press(way);
        expect(await screen.findByText(/elle risque d’être émise deux fois/)).toBeTruthy();
        fireEvent.click(screen.getAllByRole('button', { name: 'Revenir à la commande' }).at(-1)!);
        expect(drawer().getByText(/a peut-être été émise/)).toBeTruthy();
      }
      press('Abandonner');
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Abandonner cette commande ?' })).getByRole('button', { name: 'Abandonner' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(mock.history.get.length).toBeGreaterThan(reads));
      expect(sent()).toHaveLength(1);
    });

    it.each([
      ['its line', 400, refusal('lines.0.materialId', 'form.errors.unknownMaterial'), /Ligne 1 : vérifiez la matière/],
      ['its key', 409, refusal('clientId', 'purchases.errors.clientIdTaken'), /Cette commande a déjà été envoyée avec un autre contenu/],
      ['nothing named', 400, { message: 'x' }, /La commande n’a pas pu être émise/],
    ])('refused at once for %s: said, corrected freely, closed without a question', async (_, status, body, words) => {
      mock.onPost(ORDERS).reply(status, body);
      await issue();
      expect(await drawer().findByText(words)).toBeTruthy();
      expect(drawer().queryByText(/a peut-être été émise/)).toBeNull();
      expect(FIELDS.map(closed)).toEqual(FIELDS.map(() => false));
      press('Annuler');
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('leads each order to its own page, and reads no delivery of the worksite', async () => {
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);

    const link = await screen.findByRole('link', { name: 'Ouvrir la commande BC-2026-0007' });
    expect(link.getAttribute('href')).toBe('/purchases/po-1');
    expect(mock.history.get.some((call) => call.url?.includes('/deliveries'))).toBe(false);
  });
});
