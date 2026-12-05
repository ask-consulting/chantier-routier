import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { layerProgress, UserRole, type IPkEntry } from '@chantia/shared';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import { harness } from './harness';

/**
 * The linear view on a real Postgres: the order of its layers, its pages, the
 * extent shared by every page, deleted items left out — and another
 * company's worksite reading as empty.
 */
describe('the linear view of a worksite', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  async function aRoad() {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const db = h.base;
    const worksite = await db.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' },
    });
    const task = (label: string, sortOrder: number) =>
      db.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, level: 'task', label, sortOrder } });
    const item = (number: string, position: number, deletedAt: Date | null = null) =>
      db.contractItem.create({
        data: {
          organizationId,
          worksiteId: worksite.id,
          number,
          label: `Article ${number}`,
          unit: 'm3',
          unitPrice: 42_000n,
          contractQuantity: 1000,
          position,
          deletedAt,
        },
      });
    const share = (taskId: string, contractItemId: string, planned: [number, number] | null) =>
      db.taskContractItem.create({
        data: {
          organizationId,
          taskId,
          contractItemId,
          plannedQuantity: 100,
          plannedPkStartM: planned?.[0] ?? null,
          plannedPkEndM: planned?.[1] ?? null,
        },
      });
    const entry = (taskContractItemId: string, quantity: number, pk: [number, number] | null) =>
      db.quantityEntry.create({
        data: {
          organizationId,
          worksiteId: worksite.id,
          taskContractItemId,
          doneOn: new Date('2026-12-01'),
          quantity,
          pkStartM: pk?.[0] ?? null,
          pkEndM: pk?.[1] ?? null,
          enteredById: randomUUID(),
        },
      });

    const [first, second] = [await task('Tranche 1', 1), await task('Tranche 2', 2)];
    const [base, wearing, gone] = [await item('3.1', 1), await item('3.2', 2), await item('3.3', 3, new Date())];
    const s1 = await share(first.id, base.id, [0, 1000]);
    const s2 = await share(second.id, base.id, [1000, 2000]);
    const s3 = await share(first.id, wearing.id, null);
    const s4 = await share(second.id, gone.id, [9000, 9500]);
    await entry(s1.id, 100, [0, 400]);
    await entry(s1.id, 100, [300, 700]);
    await entry(s1.id, 0, [700, 900]);
    await entry(s1.id, 5, null);
    await entry(s3.id, 10, [2500, 3000]);
    await entry(s4.id, 10, [9000, 9500]);
    return { organizationId, worksiteId: worksite.id, s1, s2, s3, first, item, share, entry };
  }

  it('reads the layers in schedule then planning order, a page at a time, on one axis', async () => {
    const road = await aRoad();
    const repository = new ContractRepository(h.prisma);

    const first = await h.as(road.organizationId, () => repository.linearView(road.organizationId, road.worksiteId, 1, 2));
    const second = await h.as(road.organizationId, () => repository.linearView(road.organizationId, road.worksiteId, 2, 2));

    expect(first.total).toBe(3);
    expect(first.layers.map((l) => l.taskContractItemId)).toEqual([road.s1.id, road.s2.id]);
    expect(second.layers.map((l) => l.taskContractItemId)).toEqual([road.s3.id]);
    // The deleted item's stretch (9+000) is on no page, nor in the extent.
    expect(first.extent).toEqual({ startM: 0, endM: 3000 });
    expect(second.extent).toEqual(first.extent);
    expect(first.layers[0]).toMatchObject({
      taskLabel: 'Tranche 1',
      number: '3.1',
      planned: { startM: 0, endM: 1000 },
      done: [{ startM: 0, endM: 700 }],
      doneMetres: 700,
      doneWithinPlannedMetres: 700,
      entriesWithoutPk: 1,
    });
    expect(second.layers[0]).toMatchObject({ planned: null, doneMetres: 500, doneWithinPlannedMetres: null });
    // Metres only: nothing of the price reaches this view.
    expect(JSON.stringify(first)).not.toMatch(/price|value|amount/i);
  });

  it('reads another company’s worksite as empty', async () => {
    const road = await aRoad();
    const { organizationId: other } = await h.company([{ role: UserRole.ADMIN }]);
    const repository = new ContractRepository(h.prisma);

    const view = await h.as(other, () => repository.linearView(other, road.worksiteId, 1, 50));

    expect(view).toMatchObject({ total: 0, layers: [], extent: null });
  });

  it('merges the done stretches in the database as the shared rule does: touching, overlapping, cancelled, without PK', async () => {
    const road = await aRoad();
    const repository = new ContractRepository(h.prisma);
    const layer = await road.share(road.first.id, (await road.item('3.9', 9)).id, [0, 1200]);
    const typed: [number, [number, number] | null][] = [
      [10, [0, 100]],
      [10, [100, 200]], // touches: one stretch
      [10, [300, 500]],
      [10, [450, 600]], // overlaps the one before
      [10, [1000, 1100]],
      [0, [2000, 2100]], // cancelled
      [10, null],
      [10, null],
    ];
    const entries: IPkEntry[] = [];
    for (const [quantity, pk] of typed) {
      await road.entry(layer.id, quantity, pk);
      entries.push({ quantity, pkStartM: pk?.[0] ?? null, pkEndM: pk?.[1] ?? null });
    }
    // Two hundred more, anywhere: the database and the shared rule must agree.
    for (let i = 0; i < 200; i += 1) {
      const start = (i * 7919) % 5000;
      const pk: [number, number] = [start, start + ((i * 104729) % 90)];
      await road.entry(layer.id, i % 13 === 0 ? 0 : 1, pk);
      entries.push({ quantity: i % 13 === 0 ? 0 : 1, pkStartM: pk[0], pkEndM: pk[1] });
    }

    const view = await h.as(road.organizationId, () => repository.linearView(road.organizationId, road.worksiteId, 1, 50));
    const found = view.layers.find((l) => l.taskContractItemId === layer.id)!;

    expect({ done: found.done, doneMetres: found.doneMetres, within: found.doneWithinPlannedMetres, withoutPk: found.entriesWithoutPk }).toEqual(
      (({ done, doneMetres, doneWithinPlannedMetres, entriesWithoutPk }) => ({
        done,
        doneMetres,
        within: doneWithinPlannedMetres,
        withoutPk: entriesWithoutPk,
      }))(layerProgress(0, 1200, entries)),
    );
    expect(found.entriesWithoutPk).toBe(2);
    // The database itself sends the stretches merged: as many rows as pieces of road, not entries.
    const sent = await h.as(road.organizationId, () => repository['doneByLayer'](road.organizationId, [layer.id]));
    expect(sent.done.get(layer.id)).toEqual(found.done);

    // An entry of ANOTHER company on this very share id — written straight to
    // the table, as no route could — is not this layer's: the raw SQL ignores it.
    const { organizationId: stranger } = await h.company([{ role: UserRole.ADMIN }]);
    await h.base.quantityEntry.create({
      data: {
        organizationId: stranger,
        worksiteId: road.worksiteId,
        taskContractItemId: layer.id,
        doneOn: new Date('2026-12-01'),
        quantity: 50,
        pkStartM: 8000,
        pkEndM: 9000,
        enteredById: randomUUID(),
      },
    });
    await h.base.quantityEntry.create({
      data: {
        organizationId: stranger,
        worksiteId: road.worksiteId,
        taskContractItemId: layer.id,
        doneOn: new Date('2026-12-01'),
        quantity: 50,
        enteredById: randomUUID(),
      },
    });
    const again = await h.as(road.organizationId, () => repository['doneByLayer'](road.organizationId, [layer.id]));
    expect(again.done.get(layer.id)).toEqual(found.done);
    expect(again.withoutPk.get(layer.id)).toBe(2);

    // Asked in another company's name, the same rows give nothing.
    const { organizationId: other } = await h.company([{ role: UserRole.ADMIN }]);
    const elsewhere = await h.as(road.organizationId, () => repository.linearView(other, road.worksiteId, 1, 50));
    const blind = elsewhere.layers.find((l) => l.taskContractItemId === layer.id);
    expect(blind?.done ?? []).toEqual([]);
    expect(blind?.entriesWithoutPk ?? 0).toBe(0);
  });
});
