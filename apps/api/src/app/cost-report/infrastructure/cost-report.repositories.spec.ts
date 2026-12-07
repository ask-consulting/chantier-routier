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
      worksite: { findFirstOrThrow: rows({ totalBudget: budget }) },
      timesheet: { findMany: rows([{ present: true, hoursWorked: decimal('8'), payMode: 'day', rate: 60_000n }, { present: true, hoursWorked: decimal('8'), payMode: null, rate: null }]) },
      expense: { findMany: rows([{ type: 'fuel', amount: 20_000n }]) },
      deliveryLine: { findMany: rows([{ quantity: decimal('40'), orderLine: { unitPrice: 45_000n } }]) },
      purchaseOrderLine: { findMany: rows([{ quantity: decimal('100'), unitPrice: 45_000n, deliveryLines: [{ quantity: decimal('30') }, { quantity: decimal('10') }] }]) },
      equipmentAssignment: {
        findMany: rows([{ pricing: { acquisitionMethod: 'short_term_rental', acquisitionDate: '2026-01-01', dailyRate: 100 }, startDate: new Date('2026-12-01T00:00:00Z'), endDate: new Date('2026-12-03T00:00:00Z'), cost: 300n }]),
      },
      contractItem: { findMany: rows([{ id: 'i1', contractQuantity: decimal('100'), unitPrice: 1_000n }, { id: 'i2', contractQuantity: decimal('5'), unitPrice: 9n }]) },
      quantityEntry: { findMany: rows([{ quantity: decimal('20'), share: { contractItemId: 'i1' } }, { quantity: decimal('20.5'), share: { contractItemId: 'i1' } }]) },
    }) as unknown as TenantPrismaClient;

  it('reads every source as plain numbers: what was received of each open line, what was done of each item', async () => {
    const inputs = await new CostFinancesRepository(prisma(900_000n)).inputs('w');
    expect(inputs).toMatchObject({
      totalBudget: 900_000,
      timesheets: [
        { present: true, hours: 8, payMode: 'day', rate: 60_000 },
        { present: true, hours: 8, payMode: null, rate: null },
      ],
      expenses: [{ type: 'fuel', amount: 20_000 }],
      purchases: [{ quantity: 40, unitPrice: 45_000 }],
      openOrderLines: [{ ordered: 100, received: 40, unitPrice: 45_000 }],
      equipment: [{ startDate: '2026-12-01', endDate: '2026-12-03', cost: 300, priced: true }],
      contractItems: [
        { contractQuantity: 100, done: 40.5, unitPrice: 1_000 },
        // Nothing entered: none done.
        { contractQuantity: 5, done: 0, unitPrice: 9 },
      ],
    });
  });

  it('reads no budget as none, not 0', async () => {
    expect((await new CostFinancesRepository(prisma(null)).inputs('w')).totalBudget).toBeNull();
  });
});
