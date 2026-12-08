import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { CompletionClientIdClash } from '../domain/completion.port';
import { CompletionRepository } from './completion.repository';

describe('the box « done », its repository', () => {
  const at = new Date('2026-12-07T09:00:00Z');
  const row = { id: 'e1', kind: 'done', at, byLabel: 'Ali B.', reason: null };
  /** The task's lock, a statement of its own; then `read`, what decides. */
  const locks: unknown[][] = [];
  const read = vi.fn();
  const $queryRaw = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    if (strings[0]!.startsWith('SELECT 1 FROM "public"."worksite_tasks"')) {
      locks.push([strings, ...values]);
      return Promise.resolve([]);
    }
    return read(strings, ...values);
  });
  const tx = { $queryRaw, taskCompletion: { findFirst: vi.fn(), create: vi.fn() }, worksiteTask: { update: vi.fn() } };
  const prisma = {
    taskCompletion: { findFirst: vi.fn(), findMany: vi.fn() },
    worksiteTask: { findFirst: vi.fn() },
    $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  };
  const repository = new CompletionRepository(prisma as unknown as TenantPrismaClient);
  const task = { id: 't', organizationId: 'o' };
  const by = { id: 'u', label: 'Ali B.' };
  const key = { clientId: 'k', digest: 'd' };
  const box = { worksiteId: 'w', progress: 40, status: 'in_progress', isControl: false, hasChildren: false, measured: false };

  beforeEach(() => {
    vi.clearAllMocks();
    locks.length = 0;
    read.mockReset().mockResolvedValue([box]);
    tx.taskCompletion.findFirst.mockReset().mockResolvedValue(null);
    tx.taskCompletion.create.mockReset().mockResolvedValue(row);
  });

  describe('a percentage entered by hand (provisional, until step 4)', () => {
    beforeEach(() => prisma.worksiteTask.findFirst.mockResolvedValue({ organizationId: 'o' }));

    it('marks the box at 100 as done does, without a key: progress 100, no longer to requalify', async () => {
      expect(await repository.enterPercentage('t', by, 100)).toBe('written');
      expect(tx.taskCompletion.create.mock.calls[0]?.[0].data).toMatchObject({ kind: 'done', byId: 'u', byLabel: 'Ali B.', organizationId: 'o', worksiteId: 'w' });
      expect(tx.taskCompletion.create.mock.calls[0]?.[0].data).not.toHaveProperty('clientId');
      expect(tx.worksiteTask.update).toHaveBeenCalledWith({ where: { id: 't' }, data: { progress: 100, requalify: false } });
    });

    it('writes 1 to 99 as to requalify, 0 as is; on the value read only', async () => {
      expect(await repository.enterPercentage('t', by, 60, 40)).toBe('written');
      expect(tx.worksiteTask.update).toHaveBeenLastCalledWith({ where: { id: 't' }, data: { progress: 60, requalify: true } });
      expect(await repository.enterPercentage('t', by, 0)).toBe('written');
      expect(tx.worksiteTask.update).toHaveBeenLastCalledWith({ where: { id: 't' }, data: { progress: 0 } });
      expect(await repository.enterPercentage('t', by, 60, 10)).toBe('changed');
      expect(tx.taskCompletion.create).not.toHaveBeenCalled();
    });

    it('on a box done: 100 again changes nothing, lower is refused', async () => {
      tx.taskCompletion.findFirst.mockResolvedValue(row);
      expect(await repository.enterPercentage('t', by, 100)).toBe('written');
      expect(await repository.enterPercentage('t', by, 60)).toBe('manualRemoved');
      expect(tx.taskCompletion.create).not.toHaveBeenCalled();
      expect(tx.worksiteTask.update).not.toHaveBeenCalled();
    });

    it('takes over a task found at 100 with no mark, by no one, and refuses lowering it', async () => {
      read.mockResolvedValueOnce([{ ...box, progress: 100 }]);
      expect(await repository.enterPercentage('t', by, 60)).toBe('manualRemoved');
      expect(tx.taskCompletion.create.mock.calls[0]?.[0].data).toMatchObject({ kind: 'done', byId: null, byLabel: null });
      expect(tx.worksiteTask.update).toHaveBeenCalledWith({ where: { id: 't' }, data: { progress: 100, requalify: false } });
    });

    it('says unknown a task the tenant filter does not show, and refuses under the lock as the box does', async () => {
      prisma.worksiteTask.findFirst.mockResolvedValueOnce(null);
      expect(await repository.enterPercentage('t', by, 100)).toBe('unknown');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      read.mockResolvedValueOnce([{ ...box, measured: true }]);
      expect(await repository.enterPercentage('t', by, 100)).toBe('measured');
    });
  });

  it('reads a mark under its key, as a replay is checked; none', async () => {
    prisma.taskCompletion.findFirst.mockResolvedValueOnce({ ...row, taskId: 't', byId: 'u', requestDigest: 'd' }).mockResolvedValueOnce({ ...row, taskId: 't', byId: null, requestDigest: null });
    expect(await repository.findByClientId('k')).toEqual({ event: { ...row, at: at.toISOString() }, taskId: 't', authorId: 'u', requestDigest: 'd' });
    expect((await repository.findByClientId('k'))?.requestDigest).toBe('');
    prisma.taskCompletion.findFirst.mockResolvedValueOnce(null);
    expect(await repository.findByClientId('k')).toBeNull();
  });

  it('refuses under the lock by what the task is, in that order', async () => {
    const found = [
      [[], 'unknown'],
      [[{ ...box, status: 'completed', hasChildren: true }], 'completed'],
      [[{ ...box, hasChildren: true, isControl: true }], 'children'],
      [[{ ...box, isControl: true, measured: true }], 'control'],
      [[{ ...box, measured: true }], 'measured'],
    ] as const;
    for (const [rows, refusal] of found) {
      read.mockResolvedValueOnce(rows);
      expect(await repository.markDone(task, by, null, key)).toBe(refusal);
    }
    expect(tx.taskCompletion.create).not.toHaveBeenCalled();
  });

  it('names the company on every table the lock reads, raw SQL escaping the tenant filter', async () => {
    await repository.markDone(task, by, null, key);
    const [lock, ...held] = locks[0] as [TemplateStringsArray, ...unknown[]];
    expect(lock.join('?')).toContain('"organization_id" = ?');
    expect(lock.join('?')).toContain('FOR UPDATE');
    expect(held).toEqual(['t', 'o']);
    const [strings, ...values] = read.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    for (const alias of sql.match(/"public"\."[a-z_]+" "([a-z])"/g)!.map((table) => table.slice(-2, -1))) {
      expect(sql).toContain(`"${alias}"."organization_id" = ?`);
    }
    // Read by a statement after the lock: what was written while it waited is seen (docs/27).
    expect(sql).not.toContain('FOR UPDATE');
    expect($queryRaw.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]!);
    expect(values.filter((value) => value === 'o')).toHaveLength(4);
  });

  it('marks: the event, the progress at 100 and no longer to requalify; nothing when done on it, refused when another since', async () => {
    expect(await repository.markDone(task, by, null, key)).toEqual({ kind: 'written', event: { ...row, at: at.toISOString() } });
    expect(tx.taskCompletion.create.mock.calls[0]![0].data).toMatchObject({ organizationId: 'o', worksiteId: 'w', taskId: 't', kind: 'done', byId: 'u', byLabel: 'Ali B.', clientId: 'k', requestDigest: 'd' });
    expect(tx.worksiteTask.update).toHaveBeenCalledWith({ where: { id: 't' }, data: { progress: 100, requalify: false } });

    tx.taskCompletion.findFirst.mockResolvedValue(row);
    expect(await repository.markDone(task, by, 'e1', key)).toMatchObject({ kind: 'already' });
    expect(await repository.markDone(task, by, null, key)).toMatchObject({ kind: 'changed', latest: { id: 'e1' } });
    expect(await repository.markDone(task, by, 'e0', key)).toMatchObject({ kind: 'changed' });
    expect(tx.taskCompletion.create).toHaveBeenCalledTimes(1);
  });

  it('lets a basedOn through when the task has no event at all (provisional, docs/27)', async () => {
    expect(await repository.markDone(task, by, 'e9', key)).toMatchObject({ kind: 'written' });
    expect(await repository.reopen(task, by, 'e9', 'Oubli')).toEqual({ kind: 'notDone' });
  });

  it('says a key taken meanwhile as such, and passes on anything else', async () => {
    tx.taskCompletion.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target: 'uq_task_completions_organization_id_client_id' } }));
    await expect(repository.markDone(task, by, null, key)).rejects.toBeInstanceOf(CompletionClientIdClash);
    const other = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: {} });
    tx.taskCompletion.create.mockRejectedValueOnce(other);
    await expect(repository.markDone(task, by, null, key)).rejects.toBe(other);
  });

  it('reopens a task done on the event read: the reason kept, the progress at 0', async () => {
    expect(await repository.reopen(task, by, null, 'Oubli')).toEqual({ kind: 'notDone' });
    tx.taskCompletion.findFirst.mockResolvedValue({ ...row, kind: 'reopened' });
    expect(await repository.reopen(task, by, 'e1', 'Oubli')).toEqual({ kind: 'notDone' });
    tx.taskCompletion.findFirst.mockResolvedValue(row);
    expect(await repository.reopen(task, by, 'e0', 'Oubli')).toMatchObject({ kind: 'changed' });
    tx.taskCompletion.create.mockResolvedValueOnce({ ...row, id: 'e2', kind: 'reopened', reason: 'Oubli' });
    expect(await repository.reopen(task, by, 'e1', 'Oubli')).toMatchObject({ kind: 'written', event: { id: 'e2', reason: 'Oubli' } });
    expect(tx.taskCompletion.create.mock.calls[0]![0].data).toMatchObject({ kind: 'reopened', reason: 'Oubli', byId: 'u' });
    expect(tx.taskCompletion.create.mock.calls[0]![0].data).not.toHaveProperty('clientId');
    expect(tx.worksiteTask.update).toHaveBeenCalledWith({ where: { id: 't' }, data: { progress: 0 } });
    read.mockResolvedValueOnce([]);
    expect(await repository.reopen(task, by, 'e1', 'Oubli')).toBe('unknown');
  });

  it('lists the history, the most recent first', async () => {
    prisma.taskCompletion.findMany.mockResolvedValue([row]);
    expect(await repository.list('t')).toEqual([{ ...row, at: at.toISOString() }]);
    expect(prisma.taskCompletion.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { taskId: 't' }, orderBy: { seq: 'desc' } }));
  });
});
