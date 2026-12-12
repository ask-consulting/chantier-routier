import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { SUBCONTRACT_ERRORS } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { SubcontractRepository } from './subcontract.repository';

const SITE = 'ws-1';

describe('the repository', () => {
  /** A client whose raw reads answer in turn, and whose transaction runs on the same fakes. */
  function prisma(raw: unknown[][], over: Record<string, unknown> = {}) {
    const tx = {
      $queryRaw: vi.fn(async () => raw.shift() ?? []),
      subcontract: { create: vi.fn(async () => ({ id: 'sc-new' })), update: vi.fn(), delete: vi.fn() },
      subcontractTask: { deleteMany: vi.fn(), createMany: vi.fn() },
      subcontractAmendment: { create: vi.fn(), count: vi.fn(async () => 0) },
      subcontractStatement: { findFirst: vi.fn(async () => null), count: vi.fn(async () => 0) },
      expense: { count: vi.fn(async () => 0) },
      ...over,
    };
    const client = { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) };
    return { tx, client: client as unknown as TenantPrismaClient };
  }
  const contract = { organizationId: 'org', worksiteId: SITE, requestId: 'r-1', requestDigest: 'd', supplierId: 's-1', label: 'x', amount: 10, retentionRateBp: 0, taskIds: ['t-2', 't-1'], createdById: 'u-1' };
  const open = [{ status: 'in_progress' }];

  it('creates under the worksite’s and the lines’ locks: a completed worksite, an unknown line, a line with lines below refused', async () => {
    const ok = prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 0 }]]);
    expect(await new SubcontractRepository(ok.client).create(contract)).toBe('sc-new');
    await expect(new SubcontractRepository(prisma([[{ status: 'completed' }]]).client).create(contract)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.worksiteCompleted }] });
    await expect(new SubcontractRepository(prisma([open, [{ id: 't-1' }]]).client).create(contract)).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(new SubcontractRepository(prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 1 }]]).client).create(contract)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.taskNotLeaf }] });
  });

  it('turns the key’s unique violation into requestIdTaken, and passes on anything else', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' });
    const taken = prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 0 }]], { subcontract: { create: vi.fn(async () => Promise.reject(unique)) } });
    await expect(new SubcontractRepository(taken.client).create(contract)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.requestIdTaken }] });
    const other = new Error('down');
    const failing = prisma([open, [{ id: 't-1' }, { id: 't-2' }], [{ n: 0 }]], { subcontract: { create: vi.fn(async () => Promise.reject(other)) } });
    await expect(new SubcontractRepository(failing.client).create(contract)).rejects.toBe(other);
  });

  const change = { organizationId: 'org', worksiteId: SITE, id: 'sc-1', version: 1, byId: 'u-1' };
  const held = [{ version: 1, amount: 80n }];

  it('changes under the contract’s lock: unknown null, stale refused, below the certified refused', async () => {
    expect(await new SubcontractRepository(prisma([open, []]).client).change(change)).toBeNull();
    await expect(new SubcontractRepository(prisma([open, [{ version: 2, amount: 80n }]]).client).change(change)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.stale }] });
    const certified = { subcontractStatement: { findFirst: vi.fn(async () => ({ amount: 50n })), count: vi.fn() } };
    await expect(new SubcontractRepository(prisma([open, held], certified).client).change({ ...change, amendment: { amount: 49, reason: 'r' } })).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.amountBelowCertified }] });
    const atCertified = prisma([open, held], certified);
    expect(await new SubcontractRepository(atCertified.client).change({ ...change, amendment: { amount: 50, reason: 'r' } })).toBe('changed');
    expect(atCertified.tx.subcontractAmendment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ previousAmount: 80n, amount: 50n, reason: 'r', byId: 'u-1' }) });
    expect(atCertified.tx.subcontract.update).toHaveBeenCalledWith({ where: { id: 'sc-1' }, data: { version: { increment: 1 }, amount: 50n } });
  });

  it('writes no amendment for the same amount; replaces the lines under their locks', async () => {
    const same = prisma([open, held]);
    await new SubcontractRepository(same.client).change({ ...change, amendment: { amount: 80, reason: 'r' }, label: 'RN7' });
    expect(same.tx.subcontractAmendment.create).not.toHaveBeenCalled();
    expect(same.tx.subcontractStatement.findFirst).not.toHaveBeenCalled();
    expect(same.tx.subcontract.update).toHaveBeenCalledWith({ where: { id: 'sc-1' }, data: { version: { increment: 1 }, label: 'RN7' } });
    const lines = prisma([open, held, [{ id: 't-3' }], [{ n: 0 }]]);
    await new SubcontractRepository(lines.client).change({ ...change, taskIds: ['t-3'] });
    expect(lines.tx.subcontractTask.deleteMany).toHaveBeenCalledWith({ where: { subcontractId: 'sc-1' } });
    expect(lines.tx.subcontractTask.createMany).toHaveBeenCalledWith({ data: [{ subcontractId: 'sc-1', taskId: 't-3', organizationId: 'org', worksiteId: SITE }] });
  });

  it('deletes only a contract with nothing on it', async () => {
    expect(await new SubcontractRepository(prisma([open, []]).client).remove('org', SITE, 'sc-1')).toBeNull();
    const empty = prisma([open, held]);
    expect(await new SubcontractRepository(empty.client).remove('org', SITE, 'sc-1')).toBe('removed');
    expect(empty.tx.subcontract.delete).toHaveBeenCalledWith({ where: { id: 'sc-1' } });
    for (const over of [
      { expense: { count: vi.fn(async () => 1) } },
      { subcontractAmendment: { create: vi.fn(), count: vi.fn(async () => 1) } },
      { subcontractStatement: { findFirst: vi.fn(), count: vi.fn(async () => 1) } },
    ]) {
      const used = prisma([open, held], over);
      await expect(new SubcontractRepository(used.client).remove('org', SITE, 'sc-1')).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.subcontractInUse }] });
      expect(used.tx.subcontract.delete).not.toHaveBeenCalled();
    }
  });
});

describe('the repository, statements', () => {
  const open = [{ status: 'in_progress' }];
  const held = [{ version: 1, amount: 80_000_000n }];
  const statement = { organizationId: 'org', worksiteId: SITE, subcontractId: 'sc-1', requestId: 'r-1', basedOn: 'st-1' as string | null, percent: 50, on: '2026-12-11', reason: null as string | null, byId: 'u-1' };
  function prisma(raw: unknown[][], last: { id: string; percent: number; receivedAt: Date } | null, keyed = 0, over: Record<string, unknown> = {}) {
    const tx = {
      $queryRaw: vi.fn(async () => raw.shift() ?? []),
      subcontractStatement: { count: vi.fn(async () => keyed), findFirst: vi.fn(async () => last), create: vi.fn(async () => ({ id: 'st-new' })) },
      ...over,
    };
    const client = { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) };
    return { tx, client: client as unknown as TenantPrismaClient };
  }
  const before = { id: 'st-1', percent: 60, receivedAt: new Date('2026-12-11T09:00:00.000Z') };

  it('works its amount out from the amount locked, received after the last to the millisecond', async () => {
    const late = prisma([open, held, [{ now: new Date('2026-12-11T08:59:00.000Z') }]], before);
    expect(await new SubcontractRepository(late.client).state({ ...statement, reason: 'Reprise' })).toBe('st-new');
    expect(late.tx.subcontractStatement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ amount: 40_000_000n, percent: 50, statedOn: new Date('2026-12-11T00:00:00Z'), reason: 'Reprise', receivedAt: new Date('2026-12-11T09:00:00.001Z') }),
      select: { id: true },
    });
    const now = new Date('2026-12-11T09:05:00.000Z');
    const onTime = prisma([open, held, [{ now }]], null);
    await new SubcontractRepository(onTime.client).state({ ...statement, basedOn: null });
    expect(onTime.tx.subcontractStatement.create).toHaveBeenCalledWith({ data: expect.objectContaining({ receivedAt: now }), select: { id: true } });
  });

  it('refuses under the lock: the key taken, overtaken, lower without a reason; null without the contract', async () => {
    expect(await new SubcontractRepository(prisma([open, []], before).client).state(statement)).toBeNull();
    await expect(new SubcontractRepository(prisma([open, held], before, 1).client).state(statement)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.requestIdTaken }] });
    await expect(new SubcontractRepository(prisma([open, held], before).client).state({ ...statement, basedOn: null })).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.statementChanged }] });
    await expect(new SubcontractRepository(prisma([open, held], null).client).state(statement)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.statementChanged }] });
    await expect(new SubcontractRepository(prisma([open, held], before).client).state(statement)).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.percentDownNeedsReason }] });
    const same = prisma([open, held, [{ now: new Date() }]], before);
    expect(await new SubcontractRepository(same.client).state({ ...statement, percent: 60 })).toBe('st-new');
  });

  it('turns the key’s unique violation into requestIdTaken, and passes on anything else', async () => {
    const unique = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' });
    const failing = (error: Error) =>
      prisma([open, held, [{ now: new Date() }]], null, 0, { subcontractStatement: { count: vi.fn(async () => 0), findFirst: vi.fn(async () => null), create: vi.fn(async () => Promise.reject(error)) } });
    await expect(new SubcontractRepository(failing(unique).client).state({ ...statement, basedOn: null })).rejects.toMatchObject({ fieldErrors: [{ code: SUBCONTRACT_ERRORS.requestIdTaken }] });
    const other = new Error('down');
    await expect(new SubcontractRepository(failing(other).client).state({ ...statement, basedOn: null })).rejects.toBe(other);
  });
});
