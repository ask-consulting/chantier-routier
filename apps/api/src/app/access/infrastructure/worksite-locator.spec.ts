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
  worksite: one({ id: 'F' }),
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
    // A worksite named in a route must be live.
    expect(prisma.worksite.findFirst).toHaveBeenCalledWith({ where: { id: 'F', deletedAt: null }, select: { id: true } });
    await expect(locator.worksiteOf('file', 'f')).resolves.toBe('E');
    await expect(locator.worksiteOf('purchaseOrder', 'po')).resolves.toBe('G');
    await expect(locator.worksiteOf('delivery', 'd')).resolves.toBe('H');
    await expect(locator.worksiteOf('worksite', 'F')).resolves.toBe('F');
    // A worksite named in a route must be live; a file, on a live worksite.
    expect(prisma.worksite.findFirst).toHaveBeenCalledWith({ where: { id: 'F', deletedAt: null }, select: { id: true } });
    expect(prisma.storedFile.findFirst).toHaveBeenCalledWith({
      where: { id: 'f', worksite: { deletedAt: null } },
      select: { worksiteId: true },
    });
    expect(prisma.taskWorker.findFirst).toHaveBeenCalledWith({
      where: { id: 'tw' },
      select: { task: { select: { worksiteId: true } } },
    });
  });
});
