import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { WorksiteStatus } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Worksite } from '../../domain/entities/worksite.entity';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { WorksiteCodeTakenException } from '../../domain/exceptions/worksite.exceptions';
import { WorksiteRepository } from './worksite.repository';

/**
 * The query side, against a Prisma double.
 *
 * `deletedAt: null` on every read is what the whole soft delete rests on: there
 * is no `delete` on this repository, so a removed worksite only ever stops
 * existing by never being read back. And a lost race on the code index must
 * come out as a conflict the client can show, not a 500.
 */

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'worksite-1',
    organizationId: 'org-1',
    code: 'RN7-2026',
    name: 'Réfection RN7',
    clientId: null,
    client: null,
    address: null,
    latitude: null,
    longitude: null,
    plannedStartDate: null,
    plannedEndDate: null,
    status: 'in_progress',
    totalBudget: new Prisma.Decimal('250000.00'),
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setup(rows: unknown[] = [], upsertError?: unknown) {
  const findMany = vi.fn(async (..._args: unknown[]) => rows);
  const count = vi.fn(async (..._args: unknown[]) => rows.length);
  const findUnique = vi.fn(async (..._args: unknown[]) => rows[0] ?? null);
  const create = vi.fn(async (..._args: unknown[]) => {
    if (upsertError) throw upsertError;
    return rows[0] ?? row();
  });
  const updateMany = vi.fn(async (..._args: unknown[]) => {
    if (upsertError) throw upsertError;
    return { count: 1 };
  });
  const findUniqueOrThrow = vi.fn(async (..._args: unknown[]) => rows[0] ?? row());

  const clientCount = vi.fn(async (..._args: unknown[]) => 1);
  const prisma = {
    worksite: { findMany, count, findUnique, create, updateMany, findUniqueOrThrow },
    client: { count: clientCount },
    timesheet: {
      findMany: vi.fn(async (..._args: unknown[]) => [
        { present: true, hoursWorked: new Prisma.Decimal('8'), payMode: 'hour', rate: 20n },
        { present: false, hoursWorked: new Prisma.Decimal('0'), payMode: null, rate: null },
      ]),
    },
    expense: { findMany: vi.fn(async (..._args: unknown[]) => [{ amount: new Prisma.Decimal('150.5') }]) },
    subcontract: { findMany: vi.fn(async (..._args: unknown[]) => [{ id: 's1', worksiteId: 'worksite-1', amount: 800n, tasks: [] }]) },
    subcontractStatement: { findMany: vi.fn(async (..._args: unknown[]) => [{ subcontractId: 's1', amount: 300n }]) },
    equipmentAssignment: {
      findMany: vi.fn(async (..._args: unknown[]) => [
        {
          cost: new Prisma.Decimal('1350.500'),
          pricing: { acquisitionMethod: 'short_term_rental', acquisitionDate: '2026-03-01', dailyRate: 450 },
        },
        {
          cost: new Prisma.Decimal('0'),
          pricing: { acquisitionMethod: 'cash_purchase', acquisitionDate: '2026-03-01', purchasePrice: null },
        },
      ]),
    },
    deliveryLine: {
      findMany: vi.fn(async (..._args: unknown[]) => [{ quantity: new Prisma.Decimal('2.500'), orderLine: { unitPrice: 33_333n } }]),
    },
  } as unknown as TenantPrismaClient;

  return {
    findMany,
    count,
    findUnique,
    create,
    updateMany,
    findUniqueOrThrow,
    clientCount,
    prisma,
    repository: new WorksiteRepository(prisma),
  };
}

function aWorksite(overrides: Partial<Parameters<typeof Worksite.create>[0]> = {}): Worksite {
  return Worksite.create({
    id: 'worksite-1',
    organizationId: 'org-1',
    code: 'RN7-2026',
    name: 'Réfection RN7',
    status: WorksiteStatus.IN_PROGRESS,
    ...overrides,
  });
}

describe('WorksiteRepository — reads', () => {
  it('excludes soft-deleted rows from the list and from its count', async () => {
    const { repository, findMany, count } = setup([row()]);

    await repository.search({ filters: { status: WorksiteStatus.IN_PROGRESS } });

    const listed = (findMany.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(listed.deletedAt).toBeNull();
    expect(listed.status).toBe(WorksiteStatus.IN_PROGRESS);
    // Or the pagination announces rows nobody can see.
    expect((count.mock.calls[0][0] as { where: { deletedAt: null } }).where.deletedAt).toBeNull();
  });

  it('writes no tenant clause — the extension owns that', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({});

    const { where } = findMany.mock.calls[0][0] as { where: Record<string, unknown> };
    expect(where.organizationId).toBeUndefined();
  });

  it('reads one by id, excluding a soft-deleted row', async () => {
    const { repository, findUnique } = setup([row()]);

    const worksite = await repository.findById('worksite-1');

    expect(worksite?.totalBudget).toBe(250_000);
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'worksite-1', deletedAt: null } }),
    );
  });
});

describe('WorksiteRepository — the client', () => {
  it('searches the client’s name alongside the worksite’s own fields', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({ filters: { search: 'sousse' } });

    const { where } = findMany.mock.calls[0][0] as { where: { OR: unknown[] } };
    expect(where.OR).toContainEqual({
      client: { displayName: { contains: 'sousse', mode: 'insensitive' } },
    });
    expect(JSON.stringify(where.OR)).toContain('"code"');
  });

  it('sorts by client through the relation', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({ sort: { field: 'client', order: 'desc' } });

    expect((findMany.mock.calls[0][0] as { orderBy: unknown }).orderBy).toEqual([{ client: { displayName: 'desc' } }, { id: 'asc' }]);
  });

  it('reads the client’s name with the worksite', async () => {
    const { repository } = setup([
      row({ clientId: 'client-1', client: { id: 'client-1', displayName: 'STEG' } }),
    ]);

    const worksite = await repository.findById('worksite-1');

    expect(worksite?.client).toEqual({ id: 'client-1', displayName: 'STEG' });
  });

  it('asks the tenant-filtered clients table, excluding deleted ones', async () => {
    const { repository, clientCount } = setup();

    expect(await repository.isAssignableClient('client-1')).toBe(true);
    expect(clientCount).toHaveBeenCalledWith({ where: { id: 'client-1', deletedAt: null } });
  });
});

describe('WorksiteRepository — cost inputs', () => {
  it('reads timesheets, expenses and the assignments’ stored costs as plain numbers', async () => {
    const { repository, prisma } = setup();

    const inputs = await repository.findCostInputs('worksite-1');

    // The rate frozen on each day — not the worker's rate of today.
    expect(inputs.timesheets).toEqual([
      { present: true, hours: 8, payMode: 'hour', rate: 20 },
      { present: false, hours: 0, payMode: null, rate: null },
    ]);
    expect(inputs.expenses).toEqual([{ amount: 150.5 }]);
    expect(inputs.subcontracts).toEqual([{ certified: 300 }]);
    // The cost stored on each assignment — never recomputed at today's rates.
    // And whether it was priced at all — from the pricing frozen on the
    // assignment, never the machine's of today: one booked at « à saisir »
    // costs 0 and stays counted once the price is entered, until it is repriced.
    expect(prisma.equipmentAssignment.findMany).toHaveBeenCalledWith({
      where: { worksiteId: 'worksite-1' },
      select: { cost: true, pricing: true },
    });
    expect(inputs.equipment).toEqual([
      { cost: 1_350.5, priced: true },
      { cost: 0, priced: false },
    ]);
    // What was received on the worksite, at its order line's price.
    expect(prisma.deliveryLine.findMany).toHaveBeenCalledWith({
      where: { delivery: { worksiteId: 'worksite-1' } },
      select: { quantity: true, orderLine: { select: { unitPrice: true } } },
    });
    expect(inputs.purchases).toEqual([{ quantity: 2.5, unitPrice: 33_333 }]);
  });
});

describe('WorksiteRepository — writes', () => {
  it('persists deletedAt like any other change', async () => {
    const deletedAt = new Date('2026-09-25T00:00:00Z');
    const { repository, create } = setup([row({ deletedAt })]);

    await repository.save(aWorksite({ deletedAt }));

    const { data } = create.mock.calls[0][0] as { data: { deletedAt: Date | null } };
    expect(data.deletedAt).toEqual(deletedAt);
  });

  it('writes a worksite read before only if its row is still as read', async () => {
    const readAt = new Date('2026-12-05T10:00:00.000Z');
    const { repository, create, updateMany } = setup();

    await repository.save(aWorksite({ updatedAt: readAt }));

    expect(create).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'worksite-1', updatedAt: readAt },
      data: expect.objectContaining({ code: 'RN7-2026' }),
    });
  });

  it('refuses a worksite changed meanwhile — nothing written over it', async () => {
    const { repository, updateMany, findUniqueOrThrow } = setup();
    updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(repository.save(aWorksite({ updatedAt: new Date() }))).rejects.toBeInstanceOf(StaleEditException);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('turns a unique violation into a code conflict', async () => {
    const duplicate = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: ['organization_id', 'code'] },
    });
    const { repository } = setup([], duplicate);

    await expect(repository.save(aWorksite())).rejects.toBeInstanceOf(WorksiteCodeTakenException);
  });

  it('lets any other database error through untouched', async () => {
    const other = new Error('connection reset');
    const { repository } = setup([], other);

    await expect(repository.save(aWorksite())).rejects.toBe(other);
  });
});
