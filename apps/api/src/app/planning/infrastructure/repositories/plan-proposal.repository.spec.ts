import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { PlanProposalRepository } from './plan-proposal.repository';

describe('the schedule as a proposal reads it', () => {
  const prisma = { worksite: { findFirst: vi.fn() }, contractItem: { findMany: vi.fn() } };
  const repository = new PlanProposalRepository(prisma as unknown as TenantPrismaClient);

  it('reads the current items of the schedule only, in its order, without a price; none for an unknown worksite', async () => {
    prisma.worksite.findFirst.mockResolvedValueOnce({ id: 'ws' });
    prisma.contractItem.findMany.mockResolvedValueOnce([{ id: 'i', number: '1', label: 'Bordures', unit: 'ml', contractQuantity: new Prisma.Decimal('12.5'), position: 1 }]);
    expect(await repository.findItems('ws')).toEqual([{ id: 'i', number: '1', label: 'Bordures', unit: 'ml', quantity: 12.5, position: 1 }]);
    const query = prisma.contractItem.findMany.mock.calls[0]?.[0];
    expect(query.where).toEqual({ worksiteId: 'ws', deletedAt: null, origin: 'contract' });
    expect(query.select).not.toHaveProperty('unitPrice');
    expect(query.orderBy).toEqual([{ position: 'asc' }, { createdAt: 'asc' }]);

    prisma.worksite.findFirst.mockResolvedValueOnce(null);
    expect(await repository.findItems('gone')).toBeNull();
    expect(prisma.contractItem.findMany).toHaveBeenCalledTimes(1);
  });
});
