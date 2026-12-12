import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MaterialUnit, Permission, PurchaseOrderStatus, type IDelivery, type IPurchaseOrder } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { PurchaseOrderPage } from './purchase-order-page';

/** One purchase order on its own page, and what came against it. */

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

const order: IPurchaseOrder = {
  id: '7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c',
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
  purchaseOrderId: '7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c',
  orderReference: 'BC-2026-0007',
  supplierName: 'Carrière Ben Arous',
  deliveredOn: '2026-12-05',
  noteNumber: 'BL 4512',
  hasNotePhoto: true,
  notes: null,
  lines: [{ id: 'dl-1', orderLineId: 'l-1', labels: { fr: 'Gravier' }, label: null, unit: MaterialUnit.TONNE, quantity: 5 }],
  ...over,
});

/** This order's deliveries only: the worksite's others are never asked for. */
const DELIVERIES = '/worksites/ws-1/deliveries?purchaseOrderId=7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c';

let mock: MockAdapter;

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  asked = [];
  mock = new MockAdapter(apiClient);
  mock.onGet('/purchase-orders/7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c').reply(200, order);
  mock.onGet(DELIVERIES).reply(200, []);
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

describe('PurchaseOrderPage', () => {
  it('shows the order, then what came against it — note number, quantities — asking for its deliveries only', async () => {
    mock.onGet(DELIVERIES).reply(200, [
      delivery({}),
    ]);
    renderWithProviders(<PurchaseOrderPage orderId="7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c" />);

    const section = await screen.findByRole('region', { name: 'Livraisons' });
    expect(within(section).getByText(/Livré le/)).toBeTruthy();
    expect(within(section).getByText('BL 4512')).toBeTruthy();
    expect(within(section).getByText('Gravier : 5 t')).toBeTruthy();
    expect(screen.getByText('BC-2026-0007')).toBeTruthy();
    expect(mock.history.get.filter((call) => call.url?.includes('/deliveries')).map((call) => call.url)).toEqual([DELIVERIES]);
  });

  it('opens the note’s photo by a link asked for on the click — none asked before', async () => {
    mock.onGet(DELIVERIES).reply(200, [delivery({})]);
    mock.onGet('/deliveries/d-1/note').reply(200, { url: 'https://files.test/signed?x=1', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    renderWithProviders(<PurchaseOrderPage orderId="7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c" />);

    const button = await screen.findByRole('button', { name: 'Photo du bon' });
    expect(mock.history.get.some((call) => call.url?.endsWith('/note'))).toBe(false);
    fireEvent.click(button);

    const link = await screen.findByRole('link', { name: 'Ouvrir la photo du bon' });
    expect(link.getAttribute('href')).toBe('https://files.test/signed?x=1');
    expect(link.getAttribute('rel')).toContain('noopener');
    // Opened: the button is back, to ask for a fresh link.
    link.addEventListener('click', (click) => click.preventDefault());
    fireEvent.click(link);
    expect(await screen.findByRole('button', { name: 'Photo du bon' })).toBeTruthy();
  });

  it('says a note with no photo, or one gone, rather than a link that fails', async () => {
    mock.onGet(DELIVERIES).reply(200, [
      delivery({}),
      delivery({ id: 'd-2', noteNumber: 'BL 2', hasNotePhoto: false }),
    ]);
    mock.onGet('/deliveries/d-1/note').reply(404, { statusCode: 404, message: 'x' });
    renderWithProviders(<PurchaseOrderPage orderId="7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c" />);

    expect(await screen.findByText('Pas de photo du bon')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Photo du bon' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Photo du bon' }));
    expect(await screen.findByText('Photo du bon introuvable')).toBeTruthy();
  });

  it('takes the link away once it has expired, and offers to ask for a new one', async () => {
    // Clocks under the test's hand: the expiry is reached by a step, never by a race.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mock.onGet(DELIVERIES).reply(200, [delivery({})]);
      mock.onGet('/deliveries/d-1/note').reply(200, { url: 'https://files.test/signed?x=1', expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() });
      renderWithProviders(<PurchaseOrderPage orderId="7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c" />);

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

  it('says an order that came to nothing yet, and one not found', async () => {
    renderWithProviders(<PurchaseOrderPage orderId="7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c" />);
    expect(await screen.findByText('Rien n’est encore arrivé pour cette commande.')).toBeTruthy();
    cleanup();

    mock.onGet('/purchase-orders/8b2d1f63-4c5e-4a7b-9cad-1e2f3a4b5c6d').reply(404, { statusCode: 404, message: 'x' });
    renderWithProviders(<PurchaseOrderPage orderId="8b2d1f63-4c5e-4a7b-9cad-1e2f3a4b5c6d" />);
    expect(await screen.findByText(/Cette commande est introuvable/)).toBeTruthy();
    // No worksite known: no delivery asked for.
    expect(mock.history.get.filter((call) => call.url?.includes('8b2d1f63-4c5e-4a7b-9cad-1e2f3a4b5c6d') && call.url.includes('/deliveries'))).toHaveLength(0);
  });

  it('receives against the order from its page', async () => {
    renderWithProviders(<PurchaseOrderPage orderId="7a1c0e52-3b4d-4f6a-8b9c-0d1e2f3a4b5c" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réceptionner' }));
    expect(await screen.findByText('Réception de BC-2026-0007')).toBeTruthy();
  });

  it('says an order not found for an id that is none — without asking the API', async () => {
    renderWithProviders(<PurchaseOrderPage orderId="po-1" />);
    expect(await screen.findByText(/Cette commande est introuvable/)).toBeTruthy();
    expect(mock.history.get).toHaveLength(0);
  });

  it('says a worksite seen without the right to its purchases (403) as such', async () => {
    mock.onGet('/purchase-orders/8b2d1f63-4c5e-4a7b-9cad-1e2f3a4b5c6d').reply(403, { statusCode: 403, message: 'x' });
    renderWithProviders(<PurchaseOrderPage orderId="8b2d1f63-4c5e-4a7b-9cad-1e2f3a4b5c6d" />);
    expect(await screen.findByText('Vous ne pouvez pas voir les achats de ce chantier.')).toBeTruthy();
  });
});
