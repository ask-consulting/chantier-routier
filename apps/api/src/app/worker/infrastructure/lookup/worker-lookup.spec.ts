import { describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { PrismaWorkerLookup } from './worker-lookup';

describe('PrismaWorkerLookup', () => {
  it('knows a live worker of the company — the tenant filter hides the others', async () => {
    const count = vi.fn(async (_query: { where: Record<string, unknown> }) => 1);
    const lookup = new PrismaWorkerLookup({ worker: { count } } as unknown as TenantPrismaClient);

    await expect(lookup.isCompanyWorker('w-1')).resolves.toBe(true);
    expect(count.mock.calls[0]?.[0]).toEqual({ where: { id: 'w-1', deletedAt: null } });

    count.mockResolvedValueOnce(0);
    await expect(lookup.isCompanyWorker('elsewhere')).resolves.toBe(false);
  });
});
