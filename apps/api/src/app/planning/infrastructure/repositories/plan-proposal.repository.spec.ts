import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { contractVersionOf } from '../../domain/plan-proposal';
import { PlanProposalRepository } from './plan-proposal.repository';

describe('the schedule as a proposal reads it', () => {
  const tx = { $queryRaw: vi.fn(), worksiteTask: { count: vi.fn(), createMany: vi.fn() }, taskContractItem: { createMany: vi.fn() }, contractItem: { findMany: vi.fn() } };
  const prisma = {
    worksite: { findFirst: vi.fn() },
    contractItem: { findMany: vi.fn() },
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  };
  const repository = new PlanProposalRepository(prisma as unknown as TenantPrismaClient);

  it('reads the current items of the schedule only, in its order, without a price; none for an unknown worksite', async () => {
    prisma.worksite.findFirst.mockResolvedValueOnce({ id: 'ws' });
    prisma.contractItem.findMany.mockResolvedValueOnce([{ id: 'i', number: '1', label: 'Bordures', unit: 'ml', contractQuantity: new Prisma.Decimal('12.5'), position: 1 }]);
    expect(await repository.findItems('ws')).toEqual([{ id: 'i', number: '1', label: 'Bordures', unit: 'ml', quantity: 12.5, position: 1 }]);
    const query = prisma.contractItem.findMany.mock.calls[0]?.[0];
    expect(query.where).toEqual({ worksiteId: 'ws', deletedAt: null, origin: 'contract' });
    expect(query.select).not.toHaveProperty('unitPrice');
    expect(query.orderBy).toEqual([{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]);
    // The chapter through the item's own link, for the phases by chapter.
    expect(query.select.section).toEqual({ select: { id: true, number: true, label: true, position: true } });

    prisma.worksite.findFirst.mockResolvedValueOnce(null);
    expect(await repository.findItems('gone')).toBeNull();
    expect(prisma.contractItem.findMany).toHaveBeenCalledTimes(1);
  });

  describe('the planning proposed, created under the worksite’s lock', () => {
    const row = { id: 'i', number: '1', label: 'Bordures', unit: 'ml', contractQuantity: new Prisma.Decimal('12.5'), position: 1, section: null };
    const version = contractVersionOf([{ id: 'i', number: '1', label: 'Bordures', unit: 'ml', quantity: 12.5, position: 1, section: null }]);
    const plan = { phases: [{ label: 'Trottoirs', tasks: [{ contractItemId: 'i', label: 'Bordures' }] }] };

    it('locks the worksite and its items naming the company, then creates the lines and their links with the whole quantity', async () => {
      prisma.worksite.findFirst.mockResolvedValue({ organizationId: 'o' });
      tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]).mockResolvedValueOnce([]);
      tx.worksiteTask.count.mockResolvedValueOnce(0);
      tx.contractItem.findMany.mockResolvedValueOnce([row]);
      expect(await repository.createFromProposal('ws', version, plan)).toBe('created');
      for (const call of tx.$queryRaw.mock.calls as [TemplateStringsArray, ...unknown[]][]) {
        expect(call[0].join('?')).toContain('"organization_id" = ?');
        expect(call.slice(1)).toContain('o');
      }
      const [phase, task] = tx.worksiteTask.createMany.mock.calls[0]![0].data;
      expect(phase).toMatchObject({ organizationId: 'o', worksiteId: 'ws', parentId: null, level: 'phase', label: 'Trottoirs', sortOrder: 1 });
      expect(task).toMatchObject({ parentId: phase.id, level: 'task', label: 'Bordures', sortOrder: 1 });
      expect(tx.taskContractItem.createMany.mock.calls[0]?.[0].data).toEqual([{ organizationId: 'o', taskId: task.id, contractItemId: 'i', plannedQuantity: row.contractQuantity }]);
    });

    it('creates nothing on a worksite unknown, completed, planned already, or whose schedule changed', async () => {
      tx.worksiteTask.createMany.mockClear();
      prisma.worksite.findFirst.mockResolvedValueOnce(null);
      expect(await repository.createFromProposal('ws', version, plan)).toBe('unknown');
      prisma.worksite.findFirst.mockResolvedValue({ organizationId: 'o' });
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await repository.createFromProposal('ws', version, plan)).toBe('unknown');
      tx.$queryRaw.mockResolvedValueOnce([{ status: 'completed' }]);
      expect(await repository.createFromProposal('ws', version, plan)).toBe('completed');
      tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]);
      tx.worksiteTask.count.mockResolvedValueOnce(3);
      expect(await repository.createFromProposal('ws', version, plan)).toBe('planExists');
      tx.$queryRaw.mockResolvedValueOnce([{ status: 'in_progress' }]).mockResolvedValueOnce([]);
      tx.worksiteTask.count.mockResolvedValueOnce(0);
      tx.contractItem.findMany.mockResolvedValueOnce([{ ...row, contractQuantity: new Prisma.Decimal('13') }]);
      expect(await repository.createFromProposal('ws', version, plan)).toBe('contractChanged');
      expect(tx.worksiteTask.createMany).not.toHaveBeenCalled();
    });
  });
});
