import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole, type ICreateDelivery } from '@chantia/shared';
import { RecordDeliveryHandler } from '../../src/app/purchase/application/delivery.handlers';
import { RecordDeliveryCommand } from '../../src/app/purchase/application/delivery.messages';
import { DeliveryClientIdTakenException } from '../../src/app/purchase/domain/delivery.exceptions';
import { DeliveryRepository } from '../../src/app/purchase/infrastructure/delivery.repository';
import { PurchaseOrderRepository } from '../../src/app/purchase/infrastructure/purchase-order.repository';
import type { FileStore } from '../../src/app/files/domain/file.ports';
import { atOnce, harness, ROUNDS } from './harness';

/**
 * A delivery sent again under its client key — the phone never heard the
 * answer — is the same delivery, never a second one: on the real repositories,
 * through the tenant filter, and when the two sends meet at the same instant.
 */
describe('a delivery sent again (its client key)', () => {
  const h = harness();
  const handler = new RecordDeliveryHandler(new PurchaseOrderRepository(h.prisma), new DeliveryRepository(h.prisma), {} as FileStore);

  afterAll(async () => {
    await h.base.$disconnect();
  });

  /** A company with a worksite and an open order of one line. */
  async function anOrder() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const worksite = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Carrière Ben Arous' } });
    const material = await h.base.catalogMaterial.findFirstOrThrow({ select: { id: true, unit: true } });
    const order = await h.base.purchaseOrder.create({
      data: {
        organizationId,
        worksiteId: worksite.id,
        supplierId: supplier.id,
        year: 2026,
        number: Math.floor(Math.random() * 1_000_000),
        orderedOn: new Date('2026-11-20T00:00:00Z'),
        createdById: accounts[0]!.id,
        lines: { create: [{ organizationId, position: 1, catalogMaterialId: material.id, unit: material.unit, quantity: 200, unitPrice: 45_000n, lineTotal: 9_000_000n }] },
      },
      include: { lines: true },
    });
    const userId = accounts[0]!.id;
    const record = (data: ICreateDelivery, orderId = order.id) =>
      h.as(organizationId, () => handler.execute(new RecordDeliveryCommand(organizationId, orderId, userId, data)));
    const count = () => h.base.delivery.count({ where: { organizationId } });
    return { organizationId, order, lineId: order.lines[0]!.id, record, count };
  }

  const body = (lineId: string, clientId: string | undefined, quantity = 40): ICreateDelivery => ({
    deliveredOn: '2026-12-05',
    noteNumber: ' BL 4512 ',
    lines: [{ orderLineId: lineId, quantity }],
    ...(clientId ? { clientId } : {}),
  });

  it('gives back the delivery recorded, not a second one', async () => {
    const { lineId, record, count } = await anOrder();
    const key = randomUUID();
    const first = await record(body(lineId, key));
    const again = await record(body(lineId, key));
    expect(first.replayed).toBe(false);
    expect(again).toEqual({ delivery: first.delivery, replayed: true });
    expect(await count()).toBe(1);
  });

  it('refuses the same key with other content — another quantity, another note number', async () => {
    const { lineId, record, count } = await anOrder();
    const key = randomUUID();
    await record(body(lineId, key));
    await expect(record(body(lineId, key, 41))).rejects.toBeInstanceOf(DeliveryClientIdTakenException);
    await expect(record({ ...body(lineId, key), noteNumber: 'BL 9999' })).rejects.toBeInstanceOf(DeliveryClientIdTakenException);
    expect(await count()).toBe(1);
  });

  it('gives it back even once the order has closed since', async () => {
    const { order, lineId, record } = await anOrder();
    const key = randomUUID();
    const first = await record(body(lineId, key));
    await h.base.purchaseOrder.update({ where: { id: order.id }, data: { status: 'closed', closedAt: new Date() } });
    expect(await record(body(lineId, key))).toEqual({ delivery: first.delivery, replayed: true });
  });

  it('records one delivery when two sends of the same key meet', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const { lineId, record, count } = await anOrder();
      const key = randomUUID();
      const results = await atOnce([() => record(body(lineId, key)), () => record(body(lineId, key))]);
      const answers = results.map((result) => {
        expect(result.status).toBe('fulfilled');
        return (result as PromiseFulfilledResult<Awaited<ReturnType<typeof record>>>).value;
      });
      expect(answers[0]!.delivery.id).toBe(answers[1]!.delivery.id);
      expect(answers.filter((answer) => answer.replayed)).toHaveLength(1);
      expect(await count()).toBe(1);
    }
  });

  it('keeps each company’s keys to itself: the same key elsewhere is another delivery', async () => {
    const mine = await anOrder();
    const theirs = await anOrder();
    const key = randomUUID();
    const recorded = await mine.record(body(mine.lineId, key));
    const elsewhere = await theirs.record(body(theirs.lineId, key));
    expect(elsewhere.replayed).toBe(false);
    expect(elsewhere.delivery.id).not.toBe(recorded.delivery.id);
    expect(await mine.count()).toBe(1);
    expect(await theirs.count()).toBe(1);
  });

  it('records each send without a key, as before', async () => {
    const { lineId, record, count } = await anOrder();
    await record(body(lineId, undefined));
    await record(body(lineId, undefined));
    expect(await count()).toBe(2);
  });
});
