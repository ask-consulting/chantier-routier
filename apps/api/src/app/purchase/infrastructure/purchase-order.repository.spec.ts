import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { MaterialUnit } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewPurchaseOrder } from '../domain/purchase-order';
import { PurchaseOrderRepository } from './purchase-order.repository';

const row = {
  id: 'po-1',
  organizationId: 'org-1',
  worksiteId: 'ws-1',
  supplierId: 's-1',
  year: 2026,
  number: 7,
  status: 'ordered',
  orderedOn: new Date('2026-12-04T00:00:00Z'),
  expectedOn: null,
  notes: null,
  createdById: 'u-1',
  cancelledAt: null,
  cancelledById: null,
  cancelReason: null,
  createdAt: new Date('2026-12-04T09:00:00Z'),
  updatedAt: new Date(),
  supplier: { name: 'Carrière Ben Arous' },
  lines: [
    {
      id: 'l-1',
      catalogMaterialId: 'gravel',
      materialId: null,
      unit: 't',
      quantity: new Prisma.Decimal('12.5'),
      unitPrice: BigInt(18333),
      lineTotal: BigInt(229163),
      catalogMaterial: { translations: [{ locale: 'fr', label: 'Gravier' }] },
      material: null,
      deliveryLines: [{ quantity: new Prisma.Decimal('10') }, { quantity: new Prisma.Decimal('2.5') }],
    },
    {
      id: 'l-2',
      catalogMaterialId: null,
      materialId: 'own',
      unit: 'm3',
      quantity: new Prisma.Decimal('2'),
      unitPrice: BigInt(50000),
      lineTotal: BigInt(100000),
      catalogMaterial: null,
      material: { label: 'Tout-venant 0/31,5' },
      deliveryLines: [],
    },
  ],
};

function build() {
  const tx = {
    $queryRaw: vi.fn(async () => [{ last: 7 }]),
    purchaseOrder: {
      create: vi.fn(async (_query: { data: { lines: { create: unknown[] } } & Record<string, unknown> }) => row),
      findUniqueOrThrow: vi.fn(async () => row),
      updateMany: vi.fn(async (..._args: unknown[]) => ({ count: 1 })),
      update: vi.fn(async (..._args: unknown[]) => row),
    },
    delivery: { count: vi.fn(async (..._args: unknown[]) => 0) },
  };
  const prisma = {
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
    purchaseOrder: {
      findFirst: vi.fn(async () => row),
      updateMany: vi.fn(async (_query: { where: Record<string, unknown> }) => ({ count: 1 })),
    },
  };
  return { tx, prisma, repo: new PurchaseOrderRepository(prisma as unknown as TenantPrismaClient) };
}

const order = NewPurchaseOrder.create({
  id: 'po-1',
  organizationId: 'org-1',
  worksiteId: 'ws-1',
  supplierId: 's-1',
  orderedOn: '2026-12-04',
  createdById: 'u-1',
  lines: [{ material: { catalogMaterialId: 'gravel' }, unit: MaterialUnit.TONNE, quantity: 12.5, unitPrice: 18333 }],
});

describe('PurchaseOrderRepository', () => {
  it('numbers the order from the company’s counter, in the same transaction', async () => {
    const { tx, repo } = build();
    const issued = await repo.issue(order, 2026);

    // The raw statement names the caller's company by hand: the filter does not see raw SQL.
    const [sql, ...values] = tx.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('ON CONFLICT ("organization_id", "year")');
    expect(values).toEqual(['org-1', 2026]);

    const data = tx.purchaseOrder.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ organizationId: 'org-1', year: 2026, number: 7 });
    expect(data.lines.create[0]).toMatchObject({ organizationId: 'org-1', position: 0, catalogMaterialId: 'gravel', lineTotal: 229163 });
    expect(issued.reference).toBe('BC-2026-0007');
  });

  it('reads an order with its labels, frozen units and the sum of its stored line totals', async () => {
    const { repo } = build();
    const found = await repo.findById('po-1');
    expect(found).toMatchObject({
      reference: 'BC-2026-0007',
      orderedOn: '2026-12-04',
      supplierName: 'Carrière Ben Arous',
      total: 329163,
    });
    expect(found?.lines.map((line) => line.receipt.status)).toEqual(['complete', 'pending']);
    expect(found?.receiptStatus).toBe('partial');
    expect(found?.lines.map((line) => [line.labels, line.label, line.unit, line.quantity])).toEqual([
      [{ fr: 'Gravier' }, null, 't', 12.5],
      [{}, 'Tout-venant 0/31,5', 'm3', 2],
    ]);
  });

  it('locks the open order, then cancels it only if nothing came, closes it only if something did', async () => {
    const { tx, repo } = build();
    const at = new Date();

    await expect(repo.end('po-1', 'cancelled', { byId: 'u-1', reason: 'Doublon', at })).resolves.not.toBeNull();
    expect(tx.purchaseOrder.updateMany.mock.calls[0]?.[0]).toMatchObject({ where: { id: 'po-1', status: 'ordered' } });
    expect(tx.purchaseOrder.update.mock.calls[0]?.[0]).toMatchObject({ data: { status: 'cancelled', cancelReason: 'Doublon' } });

    // Nothing came: no closing.
    await expect(repo.end('po-1', 'closed', { byId: 'u-1', reason: 'x', at })).resolves.toBeNull();

    // Something came: closed, and no longer cancelled.
    tx.delivery.count.mockResolvedValue(1);
    await expect(repo.end('po-1', 'cancelled', { byId: 'u-1', reason: 'x', at })).resolves.toBeNull();
    await expect(repo.end('po-1', 'closed', { byId: 'u-1', reason: 'Reste annulé', at })).resolves.not.toBeNull();
    expect(tx.purchaseOrder.update.mock.calls[1]?.[0]).toMatchObject({ data: { status: 'closed', closeReason: 'Reste annulé' } });
    expect(tx.purchaseOrder.update).toHaveBeenCalledTimes(2);

    // No longer open: nothing written.
    tx.purchaseOrder.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(repo.end('po-1', 'closed', { byId: 'u-1', reason: 'x', at })).resolves.toBeNull();
    expect(tx.purchaseOrder.update).toHaveBeenCalledTimes(2);
  });
});
