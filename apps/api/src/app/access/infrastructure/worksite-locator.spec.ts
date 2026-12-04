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
  storedFile: one({ worksiteId: 'E' }),
};
const locator = new PrismaWorksiteLocator(prisma as unknown as TenantPrismaClient);

describe('PrismaWorksiteLocator', () => {
  it('finds the worksite of each kind of resource, or nothing', async () => {
    await expect(locator.worksiteOf('worksiteTask', 't')).resolves.toBe('A');
    await expect(locator.worksiteOf('worksiteWorker', 'w')).resolves.toBe('B');
    await expect(locator.worksiteOf('taskMaterial', 'm')).resolves.toBe('C');
    await expect(locator.worksiteOf('taskWorker', 'tw')).resolves.toBe('D');
    await expect(locator.worksiteOf('taskEquipment', 'gone')).resolves.toBeNull();
    await expect(locator.worksiteOf('file', 'f')).resolves.toBe('E');
    expect(prisma.taskWorker.findFirst).toHaveBeenCalledWith({
      where: { id: 'tw' },
      select: { task: { select: { worksiteId: true } } },
    });
  });
});
