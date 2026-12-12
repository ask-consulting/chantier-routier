import { describe, expect, it, vi } from 'vitest';
import { IPurchaseOrder, MaterialUnit, PurchaseOrderStatus } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  PurchaseOrderAlreadyCancelledException,
  PurchaseOrderClientIdTakenException,
  PurchaseOrderDeliveredException,
  PurchaseOrderNotDeliveredException,
  UnknownOrderMaterialException,
  UnknownSupplierException,
} from '../domain/purchase-order.exceptions';
import { NewPurchaseOrder } from '../domain/purchase-order';
import { PurchaseOrderPort } from '../domain/purchase-order.port';
import { CancelPurchaseOrderHandler, GetPurchaseOrderHandler, IssuePurchaseOrderHandler } from './purchase-order.handlers';
import { CancelPurchaseOrderCommand, GetPurchaseOrderQuery, IssuePurchaseOrderCommand } from './purchase-order.messages';

const stored = {
  id: 'po-1',
  worksiteId: 'ws-1',
  status: PurchaseOrderStatus.ORDERED,
  receiptStatus: 'pending',
  lines: [],
} as unknown as IPurchaseOrder;

function port(overrides: Partial<PurchaseOrderPort> = {}): PurchaseOrderPort {
  return {
    findSupplier: vi.fn(async () => ({ id: 's-1' })),
    resolveMaterial: vi.fn(async (id: string) =>
      id === 'own' ? { ref: { materialId: 'own' }, unit: MaterialUnit.CUBIC_METRE } : { ref: { catalogMaterialId: id }, unit: MaterialUnit.TONNE },
    ),
    issue: vi.fn(async () => stored),
    findById: vi.fn(async () => stored),
    findIssued: vi.fn(async () => null),
    listForWorksite: vi.fn(async () => []),
    end: vi.fn(async (..._args: unknown[]) => ({ ...stored, status: PurchaseOrderStatus.CANCELLED })),
    ...overrides,
  };
}

const data = {
  supplierId: 's-1',
  orderedOn: '2026-12-04',
  lines: [
    { materialId: 'gravel', quantity: 12.5, unitPrice: 18333 },
    { materialId: 'own', quantity: 2, unitPrice: 50000 },
  ],
};

describe('IssuePurchaseOrderHandler', () => {
  it('freezes each material’s unit on its line, and issues in the current year', async () => {
    const orders = port();
    await new IssuePurchaseOrderHandler(orders).execute(new IssuePurchaseOrderCommand('org-1', 'ws-1', 'u-1', data, true));

    const [order, year] = vi.mocked(orders.issue).mock.calls[0];
    expect(order.lines.map((line) => [line.material, line.unit, line.lineTotal])).toEqual([
      [{ catalogMaterialId: 'gravel' }, MaterialUnit.TONNE, 229163],
      [{ materialId: 'own' }, MaterialUnit.CUBIC_METRE, 100000],
    ]);
    expect(order).toMatchObject({ organizationId: 'org-1', worksiteId: 'ws-1', createdById: 'u-1' });
    expect(year).toBe(NewPurchaseOrder.yearOf(new Date()));
  });

  it('refuses a supplier the company does not have — another company’s included', async () => {
    const orders = port({ findSupplier: vi.fn(async () => null) });
    await expect(
      new IssuePurchaseOrderHandler(orders).execute(new IssuePurchaseOrderCommand('org-1', 'ws-1', 'u-1', data, true)),
    ).rejects.toThrow(UnknownSupplierException);
    expect(orders.issue).not.toHaveBeenCalled();
  });

  it('names the line whose material is unknown', async () => {
    const orders = port({ resolveMaterial: vi.fn(async (id: string) => (id === 'own' ? null : { ref: { catalogMaterialId: id }, unit: MaterialUnit.TONNE })) });
    await expect(
      new IssuePurchaseOrderHandler(orders).execute(new IssuePurchaseOrderCommand('org-1', 'ws-1', 'u-1', data, true)),
    ).rejects.toMatchObject({ fieldErrors: [{ field: 'lines.1.materialId' }] });
    await expect(
      new IssuePurchaseOrderHandler(orders).execute(new IssuePurchaseOrderCommand('org-1', 'ws-1', 'u-1', data, true)),
    ).rejects.toThrow(UnknownOrderMaterialException);
  });
});

describe('an order sent again under its client key', () => {
  const asked = { ...data, clientId: 'key', expectedOn: '2026-12-08', notes: ' Avant 8 h ' };
  const kept = {
    ...stored,
    supplierId: 's-1',
    orderedOn: '2026-12-04',
    expectedOn: '2026-12-08',
    notes: 'Avant 8 h',
    lines: data.lines.map((line, index) => ({ id: `l-${index}`, ...line })),
  } as unknown as IPurchaseOrder;
  const issued = (over: { createdById?: string; order?: Partial<IPurchaseOrder> } = {}) => ({ createdById: 'u-1', ...over, order: { ...kept, ...over.order } });
  const send = (orders: PurchaseOrderPort, over: object = {}) =>
    new IssuePurchaseOrderHandler(orders).execute(new IssuePurchaseOrderCommand('org-1', 'ws-1', 'u-1', { ...asked, ...over }, true));

  it('takes its id from the company and the key; without one, at random', async () => {
    const orders = port();
    for (const over of [{}, {}, { clientId: 'other' }, { clientId: undefined }, { clientId: undefined }]) {
      expect(await send(orders, over)).toEqual({ order: stored, replayed: false });
    }
    const ids = vi.mocked(orders.issue).mock.calls.map(([order]) => order.id);
    expect(ids[1]).toBe(ids[0]);
    expect(new Set(ids).size).toBe(4);
    expect(vi.mocked(orders.findIssued).mock.calls.map(([id]) => id)).toEqual(ids.slice(0, 3));
  });

  it('is given back before the supplier and the materials are looked at', async () => {
    const orders = port({ findIssued: vi.fn(async () => issued()), findSupplier: vi.fn(async () => null) });
    expect(await send(orders)).toEqual({ order: kept, replayed: true });
    expect(orders.issue).not.toHaveBeenCalled();
  });

  it.each([
    ['another author', { createdById: 'u-2' }],
    ['another worksite', { order: { worksiteId: 'ws-2' } }],
    ['another supplier', { order: { supplierId: 's-2' } }],
    ['another day', { order: { orderedOn: '2026-12-03' } }],
    ['another expected day', { order: { expectedOn: null } }],
    ['other notes', { order: { notes: null } }],
    ['a line more', { order: { lines: [...kept.lines, kept.lines[0]!] } }],
    ['another material', { order: { lines: [kept.lines[0]!, { ...kept.lines[1]!, materialId: 'sand' }] } }],
    ['another quantity', { order: { lines: [kept.lines[0]!, { ...kept.lines[1]!, quantity: 2.001 }] } }],
    ['another price', { order: { lines: [kept.lines[0]!, { ...kept.lines[1]!, unitPrice: 50_001 }] } }],
  ])('is refused when the key holds %s', async (_, over) => {
    const orders = port({ findIssued: vi.fn(async () => issued(over)) });
    await expect(send(orders)).rejects.toThrow(PurchaseOrderClientIdTakenException);
    expect(orders.issue).not.toHaveBeenCalled();
  });

  it('finds the order of a send that got there first; passes on any other failure', async () => {
    const down = new Error('down');
    const issue = vi.fn(async () => Promise.reject(down));
    const findIssued = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(issued());
    expect(await send(port({ issue, findIssued }))).toEqual({ order: kept, replayed: true });
    await expect(send(port({ issue }))).rejects.toBe(down);
    const keyless = port({ issue });
    await expect(send(keyless, { clientId: null })).rejects.toBe(down);
    expect(keyless.findIssued).not.toHaveBeenCalled();
  });
});

describe('CancelPurchaseOrderHandler', () => {
  const end = (orders: PurchaseOrderPort, ending: 'cancelled' | 'closed' = 'cancelled') =>
    new CancelPurchaseOrderHandler(orders).execute(
      new CancelPurchaseOrderCommand('po-1', 'u-1', { reason: ' Doublon ' }, () => true, ending),
    );
  const cancel = (orders: PurchaseOrderPort) => end(orders);
  const delivered = { ...stored, receiptStatus: 'partial' } as IPurchaseOrder;

  it('records who cancelled and why, trimmed', async () => {
    const orders = port();
    await cancel(orders);
    expect(orders.end).toHaveBeenCalledWith('po-1', 'cancelled', expect.objectContaining({ byId: 'u-1', reason: 'Doublon' }));
  });

  it('closes, not cancels, an order something arrived for — and the reverse', async () => {
    await expect(cancel(port({ findById: vi.fn(async () => delivered) }))).rejects.toThrow(PurchaseOrderDeliveredException);
    await expect(end(port(), 'closed')).rejects.toThrow(PurchaseOrderNotDeliveredException);

    const orders = port({ findById: vi.fn(async () => delivered) });
    await end(orders, 'closed');
    expect(orders.end).toHaveBeenCalledWith('po-1', 'closed', expect.objectContaining({ reason: 'Doublon' }));
  });

  it('refuses to end a closed order', async () => {
    await expect(
      end(port({ findById: vi.fn(async () => ({ ...delivered, status: PurchaseOrderStatus.CLOSED })) }), 'closed'),
    ).rejects.toThrow(PurchaseOrderAlreadyCancelledException);
  });

  it('refuses to cancel twice, and when another cancellation won the race', async () => {
    await expect(cancel(port({ findById: vi.fn(async () => ({ ...stored, status: PurchaseOrderStatus.CANCELLED })) }))).rejects.toThrow(
      PurchaseOrderAlreadyCancelledException,
    );
    await expect(cancel(port({ end: vi.fn(async () => null) }))).rejects.toThrow(PurchaseOrderAlreadyCancelledException);
  });

  it('answers 404 for an unknown order', async () => {
    await expect(cancel(port({ findById: vi.fn(async () => null) }))).rejects.toThrow(ResourceNotFoundException);
  });
});

describe('GetPurchaseOrderHandler', () => {
  it('decides the prices on the order’s own worksite', async () => {
    const decide = vi.fn(() => false);
    await new GetPurchaseOrderHandler(port()).execute(new GetPurchaseOrderQuery('po-1', decide));
    expect(decide).toHaveBeenCalledWith('ws-1');
  });
});
