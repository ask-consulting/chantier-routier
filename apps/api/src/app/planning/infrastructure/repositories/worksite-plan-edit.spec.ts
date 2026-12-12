import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksitePlanRepository } from './worksite-plan.repository';

/** Adding and changing a line, each outcome — the real database's, under its locks, in planning-edit-http.int. */
describe('editing a planning by hand, the repository', () => {
  const tx = {
    $queryRaw: vi.fn(),
    worksiteTask: { findFirst: vi.fn(), count: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    timesheet: { count: vi.fn() },
    expense: { count: vi.fn() },
    journalEntry: { count: vi.fn() },
    workerRateChange: { count: vi.fn() },
    controlCheck: { count: vi.fn() },
    payrollMonthLumpSum: { count: vi.fn() },
    quantityEntry: { count: vi.fn() },
    materialConsumption: { count: vi.fn() },
    hseEvent: { count: vi.fn() },
    subcontractTask: { count: vi.fn() },
    timesheetCorrection: { count: vi.fn() },
    taskContractItem: { deleteMany: vi.fn() },
    contractItem: { updateMany: vi.fn() },
  };
  const prisma = { worksiteTask: { findFirst: vi.fn() }, $transaction: vi.fn(async (work: (client: typeof tx) => unknown) => work(tx)) };
  const repository = new WorksitePlanRepository(prisma as unknown as TenantPrismaClient);
  const site = (status = 'in_progress') => tx.$queryRaw.mockResolvedValueOnce([{ status }]);
  const blank = { id: 'p', level: PlanNodeLevel.TASK, isControl: false, progress: 0, plannedStart: new Date('2026-03-02T00:00:00Z'), plannedEnd: new Date('2026-03-20T00:00:00Z'), budget: null };
  const uses = { children: 0, workers: 0, equipment: 0, materials: 0, timesheets: 0, expenses: 0, journalEntries: 0, rateChanges: 0, contractItems: 0, controlChecks: 0, paidLumpSums: 0, consumptions: 0, hseEvents: 0, subcontractTasks: 0 };
  const line = { parentId: 'p', label: 'Décapage', afterId: null, plannedStart: null, plannedEnd: null };

  beforeEach(() => {
    vi.clearAllMocks();
    tx.$queryRaw.mockReset();
    tx.worksiteTask.findFirst.mockReset();
    tx.worksiteTask.count.mockReset();
    tx.worksiteTask.findMany.mockReset().mockResolvedValue([]);
    tx.worksiteTask.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'new', ...data }));
    prisma.worksiteTask.findFirst.mockReset();
  });

  describe('adding', () => {
    it('answers what stops it: the worksite unknown or completed, the parent unknown, under a subtask, under a used line', async () => {
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await repository.addLine('o', 'ws', line)).toEqual({ kind: 'unknown', id: 'ws' });
      site('completed');
      expect(await repository.addLine('o', 'ws', line)).toEqual({ kind: 'completed' });
      site();
      tx.$queryRaw.mockResolvedValueOnce([]);
      tx.worksiteTask.findFirst.mockResolvedValueOnce(null);
      expect(await repository.addLine('o', 'ws', line)).toEqual({ kind: 'unknown', id: 'p' });
      site();
      tx.$queryRaw.mockResolvedValueOnce([]);
      tx.worksiteTask.findFirst.mockResolvedValueOnce({ ...blank, level: PlanNodeLevel.SUBTASK, _count: uses });
      expect(await repository.addLine('o', 'ws', line)).toEqual({ kind: 'tooDeep' });
      for (const used of [{ isControl: true }, { progress: 5 }, { budget: { taskId: 'p' } }, { _count: { ...uses, paidLumpSums: 1 } }, { _count: { ...uses, subcontractTasks: 1 } }]) {
        site();
        tx.$queryRaw.mockResolvedValueOnce([]);
        tx.worksiteTask.findFirst.mockResolvedValueOnce({ ...blank, _count: uses, ...used });
        expect(await repository.addLine('o', 'ws', line)).toEqual({ kind: 'inUse' });
      }
      expect(tx.worksiteTask.create).not.toHaveBeenCalled();
    });

    it('gives a blank lowest line’s dates to its first line, and clears them on it; a line with its own keeps them', async () => {
      site();
      tx.$queryRaw.mockResolvedValueOnce([]);
      tx.worksiteTask.findFirst.mockResolvedValueOnce({ ...blank, _count: uses });
      const added = await repository.addLine('o', 'ws', line);
      expect(added).toMatchObject({ kind: 'added', task: { level: PlanNodeLevel.SUBTASK, plannedStart: '2026-03-02', plannedEnd: '2026-03-20', children: [] } });
      expect(tx.worksiteTask.updateMany).toHaveBeenCalledWith({ where: { id: 'p' }, data: { plannedStart: null, plannedEnd: null } });

      site();
      tx.$queryRaw.mockResolvedValueOnce([]);
      tx.worksiteTask.findFirst.mockResolvedValueOnce({ ...blank, _count: uses });
      expect(await repository.addLine('o', 'ws', { ...line, plannedStart: '2026-04-01', plannedEnd: '2026-04-02' })).toMatchObject({ task: { plannedStart: '2026-04-01', plannedEnd: '2026-04-02' } });

      // Under a parent that has lines already: nothing inherited, nothing cleared.
      site();
      tx.$queryRaw.mockResolvedValueOnce([]);
      tx.worksiteTask.findFirst.mockResolvedValueOnce({ ...blank, plannedStart: null, plannedEnd: null, _count: { ...uses, children: 2, timesheets: 3 } });
      tx.worksiteTask.updateMany.mockClear();
      expect(await repository.addLine('o', 'ws', line)).toMatchObject({ task: { plannedStart: null } });
      expect(tx.worksiteTask.updateMany).not.toHaveBeenCalled();
    });

    it('puts a phase last, or right after its sibling, moving those after it down — never after a line not beside it', async () => {
      site();
      tx.worksiteTask.findMany.mockResolvedValueOnce([{ id: 'a', sortOrder: 1 }, { id: 'b', sortOrder: 2 }, { id: 'c', sortOrder: 3 }]);
      expect(await repository.addLine('o', 'ws', { ...line, parentId: null })).toMatchObject({ task: { level: PlanNodeLevel.PHASE } });
      expect(tx.worksiteTask.create.mock.calls[0]![0].data).toMatchObject({ sortOrder: 4, parentId: null });

      site();
      tx.worksiteTask.findMany.mockResolvedValueOnce([{ id: 'a', sortOrder: 1 }, { id: 'b', sortOrder: 2 }, { id: 'c', sortOrder: 3 }]);
      await repository.addLine('o', 'ws', { ...line, parentId: null, afterId: 'a' });
      expect(tx.worksiteTask.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['b', 'c'] } }, data: { sortOrder: { increment: 1 } } });
      expect(tx.worksiteTask.create.mock.calls[1]![0].data).toMatchObject({ sortOrder: 2 });

      for (const [found, outcome] of [[1, { kind: 'afterNotSibling' }], [0, { kind: 'unknown', id: 'z' }]] as const) {
        site();
        tx.worksiteTask.count.mockResolvedValueOnce(found);
        expect(await repository.addLine('o', 'ws', { ...line, parentId: null, afterId: 'z' })).toEqual(outcome);
      }
    });
  });

  describe('changing', () => {
    const seen = { organizationId: 'o', worksiteId: 'ws' };

    it('answers unknown, completed, dates on a line with lines under it — and unknown when the line went meanwhile', async () => {
      prisma.worksiteTask.findFirst.mockResolvedValueOnce(null);
      expect(await repository.updateTask('t', { label: 'x' })).toBe('unknown');
      prisma.worksiteTask.findFirst.mockResolvedValue(seen);
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await repository.updateTask('t', { label: 'x' })).toBe('unknown');
      site('completed');
      expect(await repository.updateTask('t', { label: 'x' })).toBe('completed');
      site();
      tx.worksiteTask.count.mockResolvedValueOnce(2);
      expect(await repository.updateTask('t', { plannedStart: '2026-01-01', plannedEnd: '2026-01-02' })).toBe('hasChildren');
      site();
      tx.worksiteTask.updateMany.mockResolvedValueOnce({ count: 0 });
      expect(await repository.updateTask('t', { label: 'x' })).toBe('unknown');
    });

    it('writes only what it is given: the label alone leaves the dates; dates go together', async () => {
      prisma.worksiteTask.findFirst.mockResolvedValue(seen);
      site();
      tx.worksiteTask.updateMany.mockResolvedValueOnce({ count: 1 });
      expect(await repository.updateTask('t', { label: 'Déblai' })).toBe('done');
      expect(tx.worksiteTask.updateMany).toHaveBeenLastCalledWith({ where: { id: 't' }, data: { label: 'Déblai' } });
      expect(tx.worksiteTask.count).not.toHaveBeenCalled();
      site();
      tx.worksiteTask.count.mockResolvedValueOnce(0);
      tx.worksiteTask.updateMany.mockResolvedValueOnce({ count: 1 });
      expect(await repository.updateTask('t', { plannedStart: '2026-01-01', plannedEnd: '2026-01-02' })).toBe('done');
      expect(tx.worksiteTask.updateMany).toHaveBeenLastCalledWith({
        where: { id: 't' },
        data: { plannedStart: new Date('2026-01-01T00:00:00.000Z'), plannedEnd: new Date('2026-01-02T00:00:00.000Z') },
      });
    });
  });

  describe('deleting', () => {
    const facts = [tx.timesheet, tx.expense, tx.journalEntry, tx.workerRateChange, tx.controlCheck, tx.payrollMonthLumpSum, tx.quantityEntry, tx.timesheetCorrection, tx.hseEvent, tx.subcontractTask];
    beforeEach(() => {
      prisma.worksiteTask.findFirst.mockResolvedValue({ organizationId: 'o', worksiteId: 'ws' });
      facts.forEach((model) => model.count.mockReset().mockResolvedValue(0));
    });

    it('answers unknown, completed, gone meanwhile — and keeps a line any fact is on', async () => {
      prisma.worksiteTask.findFirst.mockResolvedValueOnce(null);
      expect(await repository.deleteLine('t')).toEqual({ kind: 'unknown' });
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await repository.deleteLine('t')).toEqual({ kind: 'unknown' });
      site('completed');
      expect(await repository.deleteLine('t')).toEqual({ kind: 'completed' });
      site();
      tx.$queryRaw.mockResolvedValueOnce([]);
      expect(await repository.deleteLine('t')).toEqual({ kind: 'unknown' });
      for (const model of facts) {
        site();
        tx.$queryRaw.mockResolvedValueOnce([{ id: 't' }, { id: 'u' }]);
        model.count.mockResolvedValueOnce(1);
        expect(await repository.deleteLine('t')).toEqual({ kind: 'records' });
      }
      expect(tx.worksiteTask.deleteMany).not.toHaveBeenCalled();
    });

    it('takes its links to contract items off, then the line — its subtree going with it', async () => {
      site();
      tx.$queryRaw.mockResolvedValueOnce([{ id: 't' }, { id: 'u' }]);
      expect(await repository.deleteLine('t')).toEqual({ kind: 'deleted', worksiteId: 'ws', linesBelow: 1 });
      expect(tx.taskContractItem.deleteMany).toHaveBeenCalledWith({ where: { taskId: { in: ['t', 'u'] } } });
      // Their own quantities (docs/27) go with them; the schedule's items stay.
      expect(tx.contractItem.updateMany).toHaveBeenCalledWith({
        where: { worksiteId: 'ws', origin: 'task', deletedAt: null, number: { in: ['task:t', 'task:u'] } },
        data: { deletedAt: expect.any(Date) },
      });
      expect(tx.worksiteTask.deleteMany).toHaveBeenCalledWith({ where: { id: 't' } });
    });

    it('turns a restricting key into records, and passes on anything else', async () => {
      const restricted = new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'test', meta: { field_name: 'fk_new' } });
      site();
      tx.$queryRaw.mockResolvedValueOnce([{ id: 't' }]);
      tx.worksiteTask.deleteMany.mockRejectedValueOnce(restricted);
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      expect(await repository.deleteLine('t')).toEqual({ kind: 'records' });
      // Said, by its name: a key the counts do not know.
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('fk_new'));
      warn.mockRestore();
      const other = new Error('down');
      site();
      tx.$queryRaw.mockResolvedValueOnce([{ id: 't' }]);
      tx.worksiteTask.deleteMany.mockRejectedValueOnce(other);
      await expect(repository.deleteLine('t')).rejects.toBe(other);
    });
  });
});
