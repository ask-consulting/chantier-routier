import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { IPurchaseOrder, PurchaseOrderStatus } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewDelivery } from '../domain/delivery';
import { DeliveryOnCancelledOrderException, InvalidDeliveryException } from '../domain/delivery.exceptions';
import { DeliveryRepository } from './delivery.repository';

const order = { id: 'po-1', worksiteId: 'ws-1', status: PurchaseOrderStatus.ORDERED, lines: [{ id: 'l-1' }] } as unknown as IPurchaseOrder;
const delivery = NewDelivery.create({
  id: 'd-1',
  organizationId: 'org-1',
  order,
  deliveredOn: '2026-12-05',
  now: new Date('2026-12-05T10:00:00Z'),
  receivedById: 'u-1',
  lines: [{ orderLineId: 'l-1', quantity: 3 }],
});

const row = {
  id: 'd-1',
  worksiteId: 'ws-1',
  purchaseOrderId: 'po-1',
  deliveredOn: new Date('2026-12-05T00:00:00Z'),
  noteNumber: null,
  noteFileId: null,
  notes: null,
  createdAt: new Date('2026-12-05T10:00:00Z'),
  purchaseOrder: { year: 2026, number: 7, supplier: { name: 'Carrière' } },
  lines: [
    {
      id: 'dl-1',
      purchaseOrderLineId: 'l-1',
      quantity: new Prisma.Decimal('3'),
      orderLine: { position: 1, unit: 't', catalogMaterial: null, material: { label: 'Gravier' } },
    },
  ],
};

function build(stillOpen: number) {
  const tx = {
    purchaseOrder: { updateMany: vi.fn(async (..._args: unknown[]) => ({ count: stillOpen })) },
    delivery: { create: vi.fn(async (..._args: unknown[]) => row) },
  };
  const prisma = { $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)) };
  return { tx, repo: new DeliveryRepository(prisma as unknown as TenantPrismaClient) };
}

describe('DeliveryRepository.record', () => {
  it('locks the order as still open, then writes the delivery in the same transaction', async () => {
    const { tx, repo } = build(1);
    const told = vi.spyOn(ActivityLog, 'record').mockResolvedValue();
    const recorded = await repo.record(delivery);
    // The feed is told in that very transaction, once per material received.
    expect(told).toHaveBeenCalledOnce();
    expect(told.mock.calls[0]?.[0]).toBe(tx);

    expect(tx.purchaseOrder.updateMany.mock.calls[0]?.[0]).toMatchObject({ where: { id: 'po-1', status: 'ordered' } });
    expect(tx.delivery.create).toHaveBeenCalledOnce();
    expect(recorded).toMatchObject({ orderReference: 'BC-2026-0007', lines: [{ quantity: 3, label: 'Gravier' }] });
  });

  it('turns the delivery away when the order was closed or cancelled at the same instant', async () => {
    const { tx, repo } = build(0);
    await expect(repo.record(delivery)).rejects.toThrow(DeliveryOnCancelledOrderException);
    expect(tx.delivery.create).not.toHaveBeenCalled();
  });

  it('names the photo when it is already another delivery’s note — and only then', async () => {
    const clash = (target: unknown) =>
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target } });
    const { tx, repo } = build(1);

    tx.delivery.create.mockRejectedValueOnce(clash('uq_deliveries_note_file_id'));
    await expect(repo.record(delivery)).rejects.toThrow(InvalidDeliveryException);

    tx.delivery.create.mockRejectedValueOnce(clash(['delivery_id', 'purchase_order_line_id']));
    await expect(repo.record(delivery)).rejects.toThrow(Prisma.PrismaClientKnownRequestError);
  });
});

describe('DeliveryRepository.listForWorksite', () => {
  const findMany = vi.fn(async (..._args: unknown[]) => [row]);
  const repo = new DeliveryRepository({ delivery: { findMany } } as unknown as TenantPrismaClient);

  it('reads the worksite’s deliveries, latest first — one order’s only when named, still within the worksite', async () => {
    expect((await repo.listForWorksite('ws-1')).map((one) => one.id)).toEqual(['d-1']);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { worksiteId: 'ws-1' }, orderBy: [{ deliveredOn: 'desc' }, { createdAt: 'desc' }] }));
    await repo.listForWorksite('ws-1', 'po-1');
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { worksiteId: 'ws-1', purchaseOrderId: 'po-1' } }));
  });
});
