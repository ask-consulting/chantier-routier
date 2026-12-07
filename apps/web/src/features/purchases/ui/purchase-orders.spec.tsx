import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialUnit, Permission, PurchaseOrderStatus, type IDelivery, type IPurchaseOrder } from '@chantia/shared';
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

const delivery = (over: Partial<IDelivery>): IDelivery => ({
  id: 'd-1',
  worksiteId: 'ws-1',
  purchaseOrderId: 'po-1',
  orderReference: 'BC-2026-0007',
  supplierName: 'Carrière Ben Arous',
  deliveredOn: '2026-12-05',
  noteNumber: 'BL 4512',
  hasNotePhoto: true,
  notes: null,
  lines: [{ id: 'dl-1', orderLineId: 'l-1', labels: { fr: 'Gravier' }, label: null, unit: MaterialUnit.TONNE, quantity: 5 }],
  ...over,
});

let mock: MockAdapter;

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  asked = [];
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1/purchase-orders').reply(200, [order]);
  mock.onGet('/worksites/ws-1/deliveries').reply(200, []);
  mock.onGet(/\/suppliers/).reply(200, { items: [{ id: 's-1', name: 'Carrière Ben Arous' }], total: 1, page: 1, limit: 1 });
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

    fireEvent.change(dialog.getByLabelText('Gravier (t)'), { target: { value: '7,5004' } });
    expect(receive.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText('Gravier (t)'), { target: { value: '7,5' } });
    fireEvent.click(receive);

    expect(await dialog.findByText('Cette commande n’est plus ouverte : rechargez la page.')).toBeTruthy();
  });

  it('shows what came against each order, under its own — note number, quantities', async () => {
    mock.onGet('/worksites/ws-1/deliveries').reply(200, [
      delivery({}),
      delivery({ id: 'd-9', purchaseOrderId: 'po-other', noteNumber: 'BL 9999' }),
    ]);
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);

    const section = await screen.findByRole('region', { name: 'Livraisons' });
    expect(within(section).getByText(/Livré le/)).toBeTruthy();
    expect(within(section).getByText('BL 4512')).toBeTruthy();
    expect(within(section).getByText('Gravier : 5 t')).toBeTruthy();
    // Another order's delivery is not this one's.
    expect(screen.queryByText('BL 9999')).toBeNull();
  });

  it('opens the note’s photo by a link asked for on the click — none asked before', async () => {
    mock.onGet('/worksites/ws-1/deliveries').reply(200, [delivery({})]);
    mock.onGet('/deliveries/d-1/note').reply(200, { url: 'https://files.test/signed?x=1', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);

    const button = await screen.findByRole('button', { name: 'Photo du bon' });
    expect(mock.history.get.some((call) => call.url?.endsWith('/note'))).toBe(false);
    fireEvent.click(button);

    const link = await screen.findByRole('link', { name: 'Ouvrir la photo du bon' });
    expect(link.getAttribute('href')).toBe('https://files.test/signed?x=1');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('says a note with no photo, or one gone, rather than a link that fails', async () => {
    mock.onGet('/worksites/ws-1/deliveries').reply(200, [
      delivery({}),
      delivery({ id: 'd-2', noteNumber: 'BL 2', hasNotePhoto: false }),
    ]);
    mock.onGet('/deliveries/d-1/note').reply(404, { statusCode: 404, message: 'x' });
    renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);

    expect(await screen.findByText('Pas de photo du bon')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Photo du bon' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Photo du bon' }));
    expect(await screen.findByText('Photo du bon introuvable')).toBeTruthy();
  });

  it('takes the link away once it has expired, and offers to ask for a new one', async () => {
    // Clocks under the test's hand: the expiry is reached by a step, never by a race.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mock.onGet('/worksites/ws-1/deliveries').reply(200, [delivery({})]);
      mock.onGet('/deliveries/d-1/note').reply(200, { url: 'https://files.test/signed?x=1', expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() });
      renderWithProviders(<PurchaseOrders worksiteId="ws-1" MaterialPicker={Picker} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Photo du bon' }));
      expect(await screen.findByRole('link', { name: 'Ouvrir la photo du bon' })).toBeTruthy();
      // Asynchronous steps: the effect that sets the timer runs between them, not halfway through.
      await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
      expect(screen.getByRole('link', { name: 'Ouvrir la photo du bon' })).toBeTruthy();
      // Well past the expiry: no margin of a millisecond to lose under load.
      await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
      await waitFor(() => expect(screen.queryByRole('link', { name: 'Ouvrir la photo du bon' })).toBeNull());
      expect(screen.getByRole('button', { name: 'Photo du bon' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
