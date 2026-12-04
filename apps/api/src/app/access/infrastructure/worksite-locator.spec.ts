import { describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { PrismaWorksiteLocator } from './worksite-locator';

const one = (row: unknown) => ({ findFirst: vi.fn().mockResolvedValue(row) });
const prisma = {
  worksiteTask: one({ worksiteId: 'A' }),
  worksiteWorker: one({ worksiteId: 'B' }),
  taskMaterial: one({ task: { worksiteId: 'C' } }),
  taskWorker: one({ task: { worksiteId: 'D' } }),
  taskEquipment: one(null),
  worksite: one({ id: 'F' }),
  storedFile: one({ worksiteId: 'E' }),
  purchaseOrder: one({ worksiteId: 'G' }),
  delivery: one({ worksiteId: 'H' }),
  contractItem: one({ worksiteId: 'I' }),
  taskContractItem: one({ task: { worksiteId: 'J' } }),
  quantityEntry: one({ worksiteId: 'K' }),
};
const locator = new PrismaWorksiteLocator(prisma as unknown as TenantPrismaClient);

describe('PrismaWorksiteLocator', () => {
  it('finds the worksite of each kind of resource, or nothing', async () => {
    await expect(locator.worksiteOf('worksiteTask', 't')).resolves.toBe('A');
    await expect(locator.worksiteOf('worksiteWorker', 'w')).resolves.toBe('B');
    await expect(locator.worksiteOf('taskMaterial', 'm')).resolves.toBe('C');
    await expect(locator.worksiteOf('taskWorker', 'tw')).resolves.toBe('D');
    await expect(locator.worksiteOf('taskEquipment', 'gone')).resolves.toBeNull();
    await expect(locator.worksiteOf('worksite', 'F')).resolves.toBe('F');
    await expect(locator.worksiteOf('file', 'f')).resolves.toBe('E');
    await expect(locator.worksiteOf('purchaseOrder', 'po')).resolves.toBe('G');
    await expect(locator.worksiteOf('delivery', 'd')).resolves.toBe('H');
    await expect(locator.worksiteOf('contractItem', 'ci')).resolves.toBe('I');
    await expect(locator.worksiteOf('taskContractItem', 'tci')).resolves.toBe('J');
    await expect(locator.worksiteOf('quantityEntry', 'qe')).resolves.toBe('K');
    expect(prisma.quantityEntry.findFirst).toHaveBeenCalledWith({
      where: { id: 'qe', worksite: { deletedAt: null } },
      select: { worksiteId: true },
    });
    expect(prisma.taskContractItem.findFirst).toHaveBeenCalledWith({
      where: { id: 'tci', task: { worksite: { deletedAt: null } } },
      select: { task: { select: { worksiteId: true } } },
    });
    // A deleted item, or one of a deleted worksite, guards nothing.
    expect(prisma.contractItem.findFirst).toHaveBeenCalledWith({
      where: { id: 'ci', deletedAt: null, worksite: { deletedAt: null } },
      select: { worksiteId: true },
    });
    // An order and a delivery, on a live worksite.
    expect(prisma.purchaseOrder.findFirst).toHaveBeenCalledWith({
      where: { id: 'po', worksite: { deletedAt: null } },
      select: { worksiteId: true },
    });
    expect(prisma.delivery.findFirst).toHaveBeenCalledWith({
      where: { id: 'd', worksite: { deletedAt: null } },
      select: { worksiteId: true },
    });
    // A worksite named in a route must be live; a file, on a live worksite.
    expect(prisma.worksite.findFirst).toHaveBeenCalledWith({ where: { id: 'F', deletedAt: null }, select: { id: true } });
    expect(prisma.storedFile.findFirst).toHaveBeenCalledWith({
      where: { id: 'f', worksite: { deletedAt: null } },
      select: { worksiteId: true },
    });
  });

  it('finds nothing of a deleted worksite, whatever the kind', async () => {
    const live = { worksite: { deletedAt: null } };
    await locator.worksiteOf('worksiteTask', 't');
    await locator.worksiteOf('worksiteWorker', 'w');
    await locator.worksiteOf('taskMaterial', 'm');
    await locator.worksiteOf('taskWorker', 'tw');
    await locator.worksiteOf('taskEquipment', 'te');

    expect(prisma.worksiteTask.findFirst.mock.calls.at(-1)?.[0].where).toEqual({ id: 't', ...live });
    expect(prisma.worksiteWorker.findFirst.mock.calls.at(-1)?.[0].where).toEqual({ id: 'w', ...live });
    for (const [model, id] of [
      [prisma.taskMaterial, 'm'],
      [prisma.taskWorker, 'tw'],
      [prisma.taskEquipment, 'te'],
    ] as const) {
      expect(model.findFirst.mock.calls.at(-1)?.[0]).toEqual({
        where: { id, task: live },
        select: { task: { select: { worksiteId: true } } },
      });
    }
  });
});
