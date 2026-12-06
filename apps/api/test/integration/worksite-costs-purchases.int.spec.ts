import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { WorksiteRepository } from '../../src/app/worksite/infrastructure/repositories/worksite.repository';
import { harness } from './harness';

/**
 * The purchases in a worksite's cost, on the real repository through the
 * tenant filter: what was received, at the order's price — not what is only
 * ordered, not another worksite's, not another company's.
 */
describe('the purchases in a worksite’s cost', () => {
  const h = harness();
  const repository = new WorksiteRepository(h.prisma);

  afterAll(async () => {
    await h.base.$disconnect();
  });

  /** A company, two worksites, and on the first an order of 200 t at 45 000 the tonne, 40 t then 12.5 t received. */
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const site = () =>
      h.base.worksite.create({
        data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
      });
    const [first, second] = [await site(), await site()];
    const supplier = await h.base.supplier.create({ data: { organizationId, name: 'Carrière Ben Arous' } });
    const material = await h.base.catalogMaterial.findFirstOrThrow({ select: { id: true, unit: true } });
    const userId = accounts[0]!.id;
    const order = (worksiteId: string, quantity: number, unitPrice: bigint) =>
      h.base.purchaseOrder.create({
        data: {
          organizationId,
          worksiteId,
          supplierId: supplier.id,
          year: 2026,
          number: Math.floor(Math.random() * 1_000_000_000),
          orderedOn: new Date('2026-11-20T00:00:00Z'),
          createdById: userId,
          lines: { create: [{ organizationId, position: 1, catalogMaterialId: material.id, unit: material.unit, quantity, unitPrice, lineTotal: BigInt(quantity) * unitPrice }] },
        },
        include: { lines: true },
      });
    const deliver = (o: Awaited<ReturnType<typeof order>>, quantity: string) =>
      h.base.delivery.create({
        data: {
          organizationId,
          worksiteId: o.worksiteId,
          purchaseOrderId: o.id,
          deliveredOn: new Date('2026-12-05T00:00:00Z'),
          receivedById: userId,
          lines: { create: [{ organizationId, purchaseOrderLineId: o.lines[0]!.id, quantity }] },
        },
      });
    const gravel = await order(first.id, 200, 45_000n);
    await deliver(gravel, '40');
    await deliver(gravel, '12.5');
    // Ordered, nothing received: committed, not a cost.
    await order(first.id, 100, 99_000n);
    // Received on the other worksite.
    await deliver(await order(second.id, 10, 1_000n), '10');
    return { organizationId, first };
  }

  it('counts what the worksite received, at the order’s price, and nothing else', async () => {
    const mine = await aCompany();
    await aCompany();

    const inputs = await h.as(mine.organizationId, () => repository.findCostInputs(mine.first.id));

    expect(inputs.purchases.sort((a, b) => a.quantity - b.quantity)).toEqual([
      { quantity: 12.5, unitPrice: 45_000 },
      { quantity: 40, unitPrice: 45_000 },
    ]);
  });

  it('reads another company’s worksite as having received nothing', async () => {
    const theirs = await aCompany();
    const mine = await aCompany();

    const inputs = await h.as(mine.organizationId, () => repository.findCostInputs(theirs.first.id));

    expect(inputs.purchases).toEqual([]);
  });
});
