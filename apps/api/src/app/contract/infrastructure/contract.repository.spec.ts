import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { ContractItemNumberTakenException } from '../domain/contract.exceptions';
import { ContractRepository } from './contract.repository';

const decimal = (value: number) => new Prisma.Decimal(value);
const row = {
  id: 'ci-1',
  organizationId: 'org-1',
  worksiteId: 'ws-1',
  number: '3.2.1',
  label: 'Grave',
  unit: 'm3',
  unitPrice: 42_000n,
  contractQuantity: decimal(1000),
  origin: 'contract',
  position: 1,
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  tasks: [{ plannedQuantity: decimal(600) }, { plannedQuantity: decimal(400.5) }],
};

const tx = { taskContractItem: { deleteMany: vi.fn(), upsert: vi.fn() } };
const prisma = {
  contractItem: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
  },
  worksiteTask: { findFirst: vi.fn() },
  taskContractItem: { findMany: vi.fn() },
  $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
};
const repository = new ContractRepository(prisma as unknown as TenantPrismaClient);

const clash = (target: unknown) =>
  new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target } });

beforeEach(() => vi.clearAllMocks());

describe('ContractRepository', () => {
  it('values an item once and adds up how much the tasks share — over the contract, said', async () => {
    prisma.contractItem.findMany.mockResolvedValueOnce([row]);
    const [item] = await repository.listItems('ws-1');

    expect(item).toMatchObject({ unitPrice: 42_000, contractQuantity: 1000, contractValue: 42_000_000 });
    expect(item).toMatchObject({ allocated: 1000.5, overAllocated: true });
    expect(prisma.contractItem.findMany.mock.calls[0]?.[0].where).toEqual({ worksiteId: 'ws-1', deletedAt: null });
  });

  it('places a new item after the last one, deleted ones included', async () => {
    prisma.contractItem.aggregate.mockResolvedValueOnce({ _max: { position: 7 } });
    prisma.contractItem.create.mockResolvedValueOnce({ ...row, tasks: [] });
    await repository.createItem('org-1', 'ws-1', { number: '3.2.1', label: 'Grave', unit: 'm3', unitPrice: 42_000, contractQuantity: 1000 });

    expect(prisma.contractItem.aggregate.mock.calls[0]?.[0].where).toEqual({ worksiteId: 'ws-1' });
    expect(prisma.contractItem.create.mock.calls[0]?.[0].data).toMatchObject({ position: 8, unitPrice: 42_000n });
  });

  it('says a number is taken, by the index or by its columns — and nothing else', async () => {
    prisma.contractItem.update.mockRejectedValueOnce(clash('uq_contract_items_worksite_id_number'));
    await expect(repository.updateItem('ci-1', { number: '1' })).rejects.toBeInstanceOf(ContractItemNumberTakenException);
    prisma.contractItem.update.mockRejectedValueOnce(clash(['worksite_id', 'number']));
    await expect(repository.updateItem('ci-1', { number: '1' })).rejects.toBeInstanceOf(ContractItemNumberTakenException);
    const other = clash(['id']);
    prisma.contractItem.update.mockRejectedValueOnce(other);
    await expect(repository.updateItem('ci-1', { number: '1' })).rejects.toBe(other);
  });

  it('deletes in the one statement that checks no task is linked', async () => {
    prisma.contractItem.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(repository.deleteItem('ci-1')).resolves.toBe('deleted');
    expect(prisma.contractItem.updateMany.mock.calls[0]?.[0].where).toEqual({
      id: 'ci-1',
      deletedAt: null,
      tasks: { none: {} },
    });

    prisma.contractItem.updateMany.mockResolvedValue({ count: 0 });
    prisma.contractItem.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    await expect(repository.deleteItem('ci-1')).resolves.toBe('linked');
    await expect(repository.deleteItem('ci-1')).resolves.toBe('missing');
  });

  it('knows a lowest line by its having no line under it', async () => {
    prisma.worksiteTask.findFirst
      .mockResolvedValueOnce({ worksiteId: 'ws-1', _count: { children: 0 } })
      .mockResolvedValueOnce({ worksiteId: 'ws-1', _count: { children: 2 } })
      .mockResolvedValueOnce(null);
    await expect(repository.findTask('t')).resolves.toEqual({ worksiteId: 'ws-1', isLeaf: true });
    await expect(repository.findTask('p')).resolves.toEqual({ worksiteId: 'ws-1', isLeaf: false });
    await expect(repository.findTask('x')).resolves.toBeNull();
  });

  it('replaces a task’s shares in one transaction: drops the others, writes each', async () => {
    prisma.taskContractItem.findMany.mockResolvedValueOnce([]);
    await repository.replaceShares('org-1', 't-1', [{ contractItemId: 'ci-1', plannedQuantity: 600 }]);

    expect(tx.taskContractItem.deleteMany).toHaveBeenCalledWith({ where: { taskId: 't-1', contractItemId: { notIn: ['ci-1'] } } });
    expect(tx.taskContractItem.upsert).toHaveBeenCalledWith({
      where: { taskId_contractItemId: { taskId: 't-1', contractItemId: 'ci-1' } },
      create: { organizationId: 'org-1', taskId: 't-1', contractItemId: 'ci-1', plannedQuantity: 600 },
      update: { plannedQuantity: 600 },
    });
  });

  it('reads a share with its item’s words and value', async () => {
    prisma.taskContractItem.findMany.mockResolvedValueOnce([
      {
        id: 's-1',
        taskId: 't-1',
        contractItemId: 'ci-1',
        plannedQuantity: decimal(0.5),
        contractItem: { number: '3.2.1', label: 'Grave', unit: 'm3', unitPrice: 1001n },
      },
    ]);
    const [share] = await repository.taskShares('t-1');
    expect(share).toMatchObject({ number: '3.2.1', plannedQuantity: 0.5, unitPrice: 1001, plannedValue: 501 });
  });
});
