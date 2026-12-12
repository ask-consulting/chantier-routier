import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { CostFiguresRepository } from './cost-figures.repository';
import { CostFinancesRepository } from './cost-finances.repository';

const decimal = (value: string) => new Prisma.Decimal(value);
const rows = (value: unknown) => vi.fn(async () => value);

describe('the sources of the figures', () => {
  const catalog = { catalogMaterialId: 'c', materialId: null, catalogMaterial: { unit: 't', translations: [{ locale: 'fr', label: 'Grave' }, { locale: 'ar', label: 'حصى' }] }, material: null };
  const own = { catalogMaterialId: null, materialId: 'o', catalogMaterial: null, material: { unit: 'm3', label: 'Sable maison' } };
  const prisma = {
    deliveryLine: { findMany: rows([{ quantity: decimal('12.5'), orderLine: { unit: 't', ...catalog } }, { quantity: decimal('3'), orderLine: { unit: 'm3', ...own } }]) },
    taskMaterial: { findMany: rows([{ quantity: decimal('35'), ...catalog }, { quantity: decimal('4'), ...own }]) },
  } as unknown as TenantPrismaClient;
  const repository = new CostFiguresRepository(prisma);

  it('names a material as an order line does: the catalog’s labels, or the company’s own label', async () => {
    expect(await repository.received('w')).toEqual([
      { materialId: 'c', labels: { fr: 'Grave', ar: 'حصى' }, label: null, unit: 't', quantity: 12.5 },
      { materialId: 'o', labels: {}, label: 'Sable maison', unit: 'm3', quantity: 3 },
    ]);
  });

  it('counts a need in its material’s unit, whichever kind it is', async () => {
    expect((await repository.needed('w')).map((need) => [need.materialId, need.unit, need.quantity])).toEqual([
      ['c', 't', 35],
      ['o', 'm3', 4],
    ]);
  });
});

describe('the sources of the finances', () => {
  const prisma = (budget: bigint | null) =>
    ({
      worksite: { findFirstOrThrow: rows({ id: 'w' }), findMany: rows([{ id: 'w', totalBudget: budget, status: 'in_progress' }, { id: 'v', totalBudget: 1n, status: 'completed' }]) },
      subcontract: {
        findMany: rows([
          { id: 's1', worksiteId: 'w', amount: 800n, tasks: [{ taskId: 't1' }] },
          { id: 's2', worksiteId: 'w', amount: 100n, tasks: [{ taskId: 't1' }, { taskId: 't2' }] },
        ]),
      },
      subcontractStatement: { findMany: rows([{ subcontractId: 's1', amount: 300n }]) },
      timesheet: {
        findMany: rows([
          { worksiteId: 'w', present: true, hoursWorked: decimal('8'), payMode: 'day', rate: 60_000n, taskId: 't1' },
          { worksiteId: 'w', present: true, hoursWorked: decimal('8'), payMode: null, rate: null, taskId: null },
          // Another worksite's day, read with them: never counted to this one.
          { worksiteId: 'v', present: true, hoursWorked: decimal('8'), payMode: 'day', rate: 1n, taskId: null },
        ]),
      },
      expense: { findMany: rows([{ worksiteId: 'w', type: 'fuel', amount: 20_000n, taskId: null }]) },
      deliveryLine: { findMany: rows([{ quantity: decimal('40'), delivery: { worksiteId: 'w' }, orderLine: { unitPrice: 45_000n } }]) },
      purchaseOrderLine: { findMany: rows([{ quantity: decimal('100'), unitPrice: 45_000n, purchaseOrder: { worksiteId: 'w' }, deliveryLines: [{ quantity: decimal('30') }, { quantity: decimal('10') }] }]) },
      equipmentAssignment: {
        findMany: rows([{ worksiteId: 'w', pricing: { acquisitionMethod: 'short_term_rental', acquisitionDate: '2026-01-01', dailyRate: 100 }, startDate: new Date('2026-12-01T00:00:00Z'), endDate: new Date('2026-12-03T00:00:00Z'), cost: 300n, taskLinks: [{ worksiteTaskId: 't1' }] }]),
      },
      contractItem: { findMany: rows([{ id: 'i1', worksiteId: 'w', contractQuantity: decimal('100'), unitPrice: 1_000n }, { id: 'i2', worksiteId: 'w', contractQuantity: decimal('5'), unitPrice: 9n }]) },
      quantityEntry: { findMany: rows([{ quantity: decimal('20'), share: { contractItemId: 'i1' } }, { quantity: decimal('20.5'), share: { contractItemId: 'i1' } }]) },
      taskBudget: { findMany: rows([{ taskId: 't1', task: { worksiteId: 'w' }, labor: 500_000n, materials: null, equipment: null, subcontracting: null, other: 7n, version: 2 }]) },
    }) as unknown as TenantPrismaClient;

  it('reads every source as plain numbers: what was received of each open line, what was done of each item', async () => {
    const inputs = await new CostFinancesRepository(prisma(900_000n)).inputs('w');
    expect(inputs).toMatchObject({
      totalBudget: 900_000,
      timesheets: [
        { present: true, hours: 8, payMode: 'day', rate: 60_000, taskId: 't1' },
        { present: true, hours: 8, payMode: null, rate: null, taskId: null },
      ],
      expenses: [{ type: 'fuel', amount: 20_000 }],
      // Its last statement; none yet: nothing certified.
      subcontracts: [
        { amount: 800, certified: 300, taskIds: ['t1'] },
        { amount: 100, certified: 0, taskIds: ['t1', 't2'] },
      ],
      completed: false,
      purchases: [{ quantity: 40, unitPrice: 45_000 }],
      openOrderLines: [{ ordered: 100, received: 40, unitPrice: 45_000 }],
      equipment: [{ startDate: '2026-12-01', endDate: '2026-12-03', cost: 300, priced: true, taskIds: ['t1'] }],
      taskBudgets: [{ taskId: 't1', posts: { labor: 500_000, materials: null, equipment: null, subcontracting: null, other: 7 }, version: 2 }],
      contractItems: [
        { contractQuantity: 100, done: 40.5, unitPrice: 1_000 },
        // Nothing entered: none done.
        { contractQuantity: 5, done: 0, unitPrice: 9 },
      ],
    });
  });

  it('reads several worksites at once, each with its own rows only', async () => {
    const both = await new CostFinancesRepository(prisma(900_000n)).inputsOf(['w', 'v']);
    expect([...both.keys()]).toEqual(['w', 'v']);
    expect(both.get('w')!.timesheets).toHaveLength(2);
    expect(both.get('v')).toMatchObject({ totalBudget: 1, timesheets: [{ rate: 1 }], expenses: [], purchases: [], openOrderLines: [], equipment: [], contractItems: [], taskBudgets: [], subcontracts: [], completed: true });
  });

  it('reads no budget as none, not 0', async () => {
    expect((await new CostFinancesRepository(prisma(null)).inputs('w')).totalBudget).toBeNull();
  });
});

describe('saving a task’s budget', () => {
  const posts = { labor: 1_000, materials: null, equipment: null, subcontracting: null, other: null };
  const client = (over: Record<string, unknown>) => new CostFinancesRepository({ taskBudget: over } as unknown as TenantPrismaClient);

  it('creates the row at version 1 when none was read', async () => {
    const create = vi.fn(async () => ({}));
    expect(await client({ create }).saveBudget('o', 't', posts, 0, 'u')).toBe('done');
    expect(create).toHaveBeenCalledWith({ data: { organizationId: 'o', taskId: 't', labor: 1_000n, materials: null, equipment: null, subcontracting: null, other: null, version: 1, updatedById: 'u' } });
  });

  it('says changed when another created it first', async () => {
    const create = vi.fn(async () => {
      throw new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'test' });
    });
    expect(await client({ create }).saveBudget('o', 't', posts, 0, 'u')).toBe('changed');
  });

  it('lets any other failure through', async () => {
    const create = vi.fn(async () => {
      throw new Error('down');
    });
    await expect(client({ create }).saveBudget('o', 't', posts, 0, 'u')).rejects.toThrow('down');
  });

  it('updates only on the version read', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    expect(await client({ updateMany }).saveBudget('o', 't', posts, 2, 'u')).toBe('done');
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { taskId: 't', version: 2 }, data: expect.objectContaining({ version: 3 }) }));
    expect(await client({ updateMany: vi.fn(async () => ({ count: 0 })) }).saveBudget('o', 't', posts, 2, 'u')).toBe('changed');
  });
});
