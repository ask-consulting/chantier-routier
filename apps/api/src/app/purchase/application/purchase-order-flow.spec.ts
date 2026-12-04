import { describe, expect, it, vi } from 'vitest';
import { IPurchaseOrder, MaterialUnit, PurchaseOrderStatus } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  PurchaseOrderAlreadyCancelledException,
  UnknownOrderMaterialException,
  UnknownSupplierException,
} from '../domain/purchase-order.exceptions';
import { NewPurchaseOrder } from '../domain/purchase-order';
import { PurchaseOrderPort } from '../domain/purchase-order.port';
import { CancelPurchaseOrderHandler, GetPurchaseOrderHandler, IssuePurchaseOrderHandler } from './purchase-order.handlers';
import { CancelPurchaseOrderCommand, GetPurchaseOrderQuery, IssuePurchaseOrderCommand } from './purchase-order.messages';

const stored = { id: 'po-1', worksiteId: 'ws-1', status: PurchaseOrderStatus.ORDERED, lines: [] } as unknown as IPurchaseOrder;

function port(overrides: Partial<PurchaseOrderPort> = {}): PurchaseOrderPort {
  return {
    findSupplier: vi.fn(async () => ({ id: 's-1' })),
    resolveMaterial: vi.fn(async (id: string) =>
      id === 'own' ? { ref: { materialId: 'own' }, unit: MaterialUnit.CUBIC_METRE } : { ref: { catalogMaterialId: id }, unit: MaterialUnit.TONNE },
    ),
    issue: vi.fn(async () => stored),
    findById: vi.fn(async () => stored),
    listForWorksite: vi.fn(async () => []),
    cancel: vi.fn(async () => ({ ...stored, status: PurchaseOrderStatus.CANCELLED })),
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

describe('CancelPurchaseOrderHandler', () => {
  const cancel = (orders: PurchaseOrderPort) =>
    new CancelPurchaseOrderHandler(orders).execute(new CancelPurchaseOrderCommand('po-1', 'u-1', { reason: ' Doublon ' }, () => true));

  it('records who cancelled and why, trimmed', async () => {
    const orders = port();
    await cancel(orders);
    expect(orders.cancel).toHaveBeenCalledWith('po-1', expect.objectContaining({ byId: 'u-1', reason: 'Doublon' }));
  });

  it('refuses to cancel twice, and when another cancellation won the race', async () => {
    await expect(cancel(port({ findById: vi.fn(async () => ({ ...stored, status: PurchaseOrderStatus.CANCELLED })) }))).rejects.toThrow(
      PurchaseOrderAlreadyCancelledException,
    );
    await expect(cancel(port({ cancel: vi.fn(async () => null) }))).rejects.toThrow(PurchaseOrderAlreadyCancelledException);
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
