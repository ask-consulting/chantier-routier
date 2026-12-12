import { PayBasis } from '@chantia/shared';
import { describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Worker } from '../../domain/entities/worker.entity';
import { WorkerMapper } from '../mappers/worker.mapper';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { WorkerRepository } from './worker.repository';

/**
 * The query side, against a Prisma double.
 *
 * Four things worth pinning without a database:
 *
 *   1. **No tenant clause is written here.** The extension adds it, and a
 *      hand-written `organizationId` in the `where` would be the beginning of
 *      two mechanisms for one rule (docs/09).
 *   2. **The default order is alphabetical.** A payroll is read by name; "who
 *      did we add last" is not a question anybody asks of it.
 *   3. **`deletedAt: null` is on every read.** There is no `delete` method on
 *      this repository at all — a soft-deleted worker only ever stops
 *      existing by never being read back. Forget the filter here and the
 *      whole scheme in `schema.prisma` and `docs/10` is decorative.
 *   4. **The rate survives a round trip.** Prisma hands a BigInt back on
 *      read and expects one on write; the mapper does both conversions.
 */

function setup(rows: unknown[] = []) {
  const findMany = vi.fn(async (..._args: unknown[]) => rows);
  const count = vi.fn(async (..._args: unknown[]) => rows.length);
  const findUnique = vi.fn(async (..._args: unknown[]) => rows[0] ?? null);
  // Ignores what it was handed and just echoes a Decimal-shaped row: the
  // mapper's round trip is exercised on the *read* side by other tests, and
  // mixing a plain-number `create` payload into this mock would fail the
  // mapper's `.toNumber()` call for reasons that have nothing to do with what
  // each test is checking.
  const create = vi.fn(async (..._args: unknown[]) => rows[0] ?? row());
  const updateMany = vi.fn(async (..._args: unknown[]) => ({ count: 1 }));
  const findUniqueOrThrow = vi.fn(async (..._args: unknown[]) => rows[0] ?? row());

  const historyCreate = vi.fn(async (..._args: unknown[]) => ({}));
  const historyFindMany = vi.fn(async (..._args: unknown[]) => [] as unknown[]);
  const worker = { findMany, count, findUnique, create, updateMany, findUniqueOrThrow };
  const workerRateChange = { create: historyCreate, findMany: historyFindMany };
  // An interactive transaction: the callback gets the same delegates.
  const $transaction = vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({ worker, workerRateChange }));
  const prisma = { worker, workerRateChange, $transaction } as unknown as TenantPrismaClient;

  return {
    findMany,
    count,
    findUnique,
    create,
    updateMany,
    findUniqueOrThrow,
    historyCreate,
    historyFindMany,
    $transaction,
    repository: new WorkerRepository(prisma),
  };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'worker-1',
    organizationId: 'org-1',
    name: 'Karim Benali',
    qualification: 'Maçon',
    // Prisma hands back a BigInt — the rate in the currency's smallest unit —
    // and the mapper converts it: the one place that would notice if it stopped.
    hourlyRate: BigInt(18500),
    payBasis: 'hour' as const,
    rate: BigInt(18500),
    active: true,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('WorkerRepository.search', () => {
  it('writes no tenant clause — the extension owns that', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({});

    const { where } = findMany.mock.calls[0][0] as { where: Record<string, unknown> };
    expect(where.organizationId).toBeUndefined();
  });

  it('excludes soft-deleted rows from the listing', async () => {
    const { repository, findMany, count } = setup([row()]);

    await repository.search({});

    expect((findMany.mock.calls[0][0] as { where: { deletedAt: null } }).where.deletedAt).toBeNull();
    // The count must agree with the list, or the pagination lies about a
    // total that includes rows nobody can actually see.
    expect((count.mock.calls[0][0] as { where: { deletedAt: null } }).where.deletedAt).toBeNull();
  });

  it('keeps a caller-supplied filter alongside the deletedAt clause', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({ filters: { active: true } });

    const { where } = findMany.mock.calls[0][0] as { where: Record<string, unknown> };
    expect(where.active).toBe(true);
    expect(where.deletedAt).toBeNull();
  });

  it('sorts by name by default', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({});

    expect((findMany.mock.calls[0][0] as { orderBy: unknown }).orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
  });

  it('searches name and qualification', async () => {
    const { repository, findMany } = setup([row()]);

    await repository.search({ filters: { search: 'maçon' } });

    const { where } = findMany.mock.calls[0][0] as { where: { OR?: unknown[] } };
    expect(JSON.stringify(where.OR)).toContain('qualification');
    expect(JSON.stringify(where.OR)).toContain('name');
  });

  it('turns the Decimal rate into a number the domain can compute with', async () => {
    const { repository } = setup([row()]);

    const result = await repository.search({});

    expect(result.items[0]?.hourlyRate).toBe(18500);
    expect(result.items[0]).toBeInstanceOf(Worker);
  });
});

describe('WorkerRepository, the rest of the port', () => {
  it('reads one by id, excluding a soft-deleted row', async () => {
    const { repository, findUnique } = setup([row()]);

    const worker = await repository.findById('worker-1');

    expect(worker?.name).toBe('Karim Benali');
    expect(findUnique).toHaveBeenCalledWith({ where: { id: 'worker-1', deletedAt: null } });
  });

  it('answers null for an unknown id', async () => {
    const { repository } = setup([]);

    expect(await repository.findById('nope')).toBeNull();
  });

  it('persists deletedAt exactly like any other change — there is no separate delete path', async () => {
    const deletedAt = new Date('2026-09-03T00:00:00Z');
    const { repository, create } = setup([row({ deletedAt })]);
    const worker = Worker.create({
      id: 'worker-1',
      organizationId: 'org-1',
      name: 'Karim Benali',
      hourlyRate: 18500,
      deletedAt,
    });

    await repository.save(worker);

    // What was actually handed to Prisma to write — the mapper's job, not the
    // repository's, but the seam a wrong `toPersistence` breaks silently.
    const { data } = create.mock.calls[0][0] as { data: { deletedAt: Date | null } };
    expect(data.deletedAt).toEqual(deletedAt);
  });

  it('writes a worker read before only if its row is still as read', async () => {
    const readAt = new Date('2026-12-05T10:00:00.000Z');
    const { repository, create, updateMany } = setup();

    await repository.save(WorkerMapper.toDomain(row({ updatedAt: readAt })));

    expect(create).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'worker-1', updatedAt: readAt },
      data: expect.objectContaining({ name: 'Karim Benali' }),
    });
  });

  it('refuses a worker changed meanwhile — nothing written over it', async () => {
    const { repository, updateMany, findUniqueOrThrow } = setup();
    updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(repository.save(WorkerMapper.toDomain(row()))).rejects.toBeInstanceOf(StaleEditException);
    expect(findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

describe('WorkerRepository, the rate history', () => {
  it('writes a change of rate with the worker, in one transaction, by the hour from today', async () => {
    const { repository, historyCreate, $transaction } = setup();
    const worker = WorkerMapper.toDomain(row());

    await repository.save(worker, { pay: { payBasis: PayBasis.HOUR, rate: 18_500 }, previousRate: 16, changedById: 'u' });

    expect($transaction).toHaveBeenCalledTimes(1);
    expect(historyCreate.mock.calls[0]?.[0]).toMatchObject({
      data: {
        organizationId: 'org-1',
        workerId: 'worker-1',
        scope: 'worker',
        payMode: 'hour',
        previousRate: 16,
        changedById: 'u',
      },
    });
  });

  it('writes no history for a worker refused as changed meanwhile', async () => {
    const { repository, updateMany, historyCreate } = setup();
    updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      repository.save(WorkerMapper.toDomain(row()), { pay: { payBasis: PayBasis.HOUR, rate: 18_500 }, previousRate: 16, changedById: 'u' }),
    ).rejects.toBeInstanceOf(StaleEditException);
    expect(historyCreate).not.toHaveBeenCalled();
  });

  it('writes no history without a change of rate', async () => {
    const { repository, historyCreate, $transaction } = setup();

    await repository.save(WorkerMapper.toDomain(row()));

    expect($transaction).not.toHaveBeenCalled();
    expect(historyCreate).not.toHaveBeenCalled();
  });

  it('lists the history latest first, with where each rate applies', async () => {
    const { repository, historyFindMany } = setup();
    historyFindMany.mockResolvedValue([
      {
        id: 'r',
        workerId: 'worker-1',
        scope: 'task',
        worksiteId: 'ws',
        taskId: 't',
        payMode: 'day',
        previousRate: 128000n,
        rate: 140000n,
        effectiveFrom: new Date('2026-12-16T00:00:00Z'),
        reason: null,
        changedById: null,
        createdAt: new Date('2026-12-02T00:00:00Z'),
        worksite: { name: 'Route RR 117' },
        task: { label: 'Bordures' },
      },
    ]);

    const history = await repository.listRateHistory('worker-1');

    expect(history[0]).toMatchObject({ taskLabel: 'Bordures', previousRate: 128000, rate: 140000 });
    expect(historyFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { workerId: 'worker-1' },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
  });
});
