import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PayMode } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { TaskTeamRepository } from './task-team.repository';

const prisma = {
  worksiteTask: { findFirst: vi.fn() },
  worker: { findFirst: vi.fn() },
  taskWorker: {
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  taskEquipment: { findMany: vi.fn(), count: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  equipmentAssignment: { findFirst: vi.fn() },
  worksiteWorker: {
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  workerRateChange: { create: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
  // An interactive transaction runs on the same client; a batch resolves in order.
  $transaction: vi.fn(),
};
const repository = new TaskTeamRepository(prisma as unknown as TenantPrismaClient);
const workerRow = {
  id: 'a',
  worksiteTaskId: 't',
  workerId: 'w',
  payMode: 'day',
  rate: 52000n,
  worker: { name: 'Karim', qualification: 'Maçon' },
};

beforeEach(() => {
  vi.resetAllMocks();
  prisma.worksiteWorker.findMany.mockResolvedValue([]);
  prisma.$transaction.mockImplementation(async (work: unknown) =>
    typeof work === 'function' ? work(prisma) : Promise.all(work as unknown[]),
  );
});

/** The history line written with a change, as `rateChangeData` shapes it. */
const historyLine = () => prisma.workerRateChange.create.mock.calls[0]?.[0].data;

describe('TaskTeamRepository', () => {
  it('gives an assignment the salary in force today: the file\'s, or a line of its history come due — never one dated later', async () => {
    prisma.worker.findFirst.mockResolvedValue({ hourlyRate: null, payBasis: 'month', rate: 1_200_000n });
    prisma.workerRateChange.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ workerId: 'w', payMode: 'month', rate: 1_400_000n }]);

    await expect(repository.findActiveWorker('w')).resolves.toEqual({ hourlyRate: null, payBasis: 'month', rate: 1_200_000 });
    await expect(repository.findActiveWorker('w')).resolves.toEqual({ hourlyRate: null, payBasis: 'month', rate: 1_400_000 });
    // Only the file's own lines, come due by the site's today.
    expect(prisma.workerRateChange.findMany.mock.calls[0]?.[0].where).toMatchObject({ workerId: { in: ['w'] }, scope: 'worker', effectiveFrom: { lte: expect.any(Date) } });
  });

  it('reads a task and an active worker, and nothing else', async () => {
    prisma.workerRateChange.findMany.mockResolvedValue([]);
    prisma.worksiteTask.findFirst
      .mockResolvedValueOnce({ worksiteId: 'ws', level: 'task' })
      .mockResolvedValueOnce(null);
    prisma.worker.findFirst
      .mockResolvedValueOnce({ hourlyRate: 6500n, payBasis: 'hour', rate: 6500n })
      .mockResolvedValueOnce(null);

    await expect(repository.findTask('t')).resolves.toEqual({ worksiteId: 'ws', level: 'task' });
    await expect(repository.findTask('x')).resolves.toBeNull();
    await expect(repository.findActiveWorker('w')).resolves.toEqual({ hourlyRate: 6500, payBasis: 'hour', rate: 6500 });
    await expect(repository.findActiveWorker('x')).resolves.toBeNull();
    expect(prisma.worker.findFirst.mock.calls[0]?.[0].where).toEqual({
      id: 'w',
      active: true,
      deletedAt: null,
    });
  });

  it('gathers the team of a worksite through its tasks', async () => {
    prisma.taskWorker.findMany.mockResolvedValue([workerRow]);
    prisma.taskEquipment.findMany.mockResolvedValue([
      {
        id: 'l',
        worksiteTaskId: 't',
        equipmentAssignmentId: 'b',
        assignment: {
          startDate: new Date('2026-01-01T00:00:00Z'),
          endDate: new Date('2026-01-05T00:00:00Z'),
          equipment: { designation: 'Niveleuse' },
        },
      },
    ]);

    const team = await repository.findTeam('ws');

    expect(prisma.taskWorker.findMany.mock.calls[0]?.[0].where).toEqual({
      task: { worksiteId: 'ws' },
    });
    expect(team.workers[0]).toEqual({
      id: 'a',
      taskId: 't',
      workerId: 'w',
      workerName: 'Karim',
      qualification: 'Maçon',
      payMode: PayMode.DAY,
      rate: 52000,
    });
    expect(team.equipment[0]).toMatchObject({
      designation: 'Niveleuse',
      startDate: '2026-01-01',
      endDate: '2026-01-05',
    });
  });

  it('adds, counts and removes a worker', async () => {
    prisma.taskWorker.create.mockResolvedValue({ ...workerRow, task: { worksiteId: 'ws' } });
    prisma.taskWorker.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    prisma.taskWorker.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(
      repository.addWorker({
        organizationId: 'org',
        taskId: 't',
        workerId: 'w',
        payMode: PayMode.DAY,
        rate: 52000,
        changedById: 'u',
      }),
    ).resolves.toMatchObject({ id: 'a', rate: 52000 });
    // The first line of the assignment's rate history, written with it.
    expect(historyLine()).toMatchObject({
      workerId: 'w',
      scope: 'task',
      worksiteId: 'ws',
      taskId: 't',
      assignmentId: 'a',
      previousRate: null,
      rate: 52000,
      changedById: 'u',
    });
    expect(prisma.taskWorker.create.mock.calls[0]?.[0].data).toEqual({
      organizationId: 'org',
      worksiteTaskId: 't',
      workerId: 'w',
      payMode: PayMode.DAY,
      rate: 52000,
    });
    await expect(repository.isWorkerOnTask('t', 'w')).resolves.toBe(true);
    await expect(repository.isWorkerOnTask('t', 'v')).resolves.toBe(false);
    await expect(repository.removeWorker('a')).resolves.toBe(true);
    await expect(repository.removeWorker('b')).resolves.toBe(false);
  });

  it('links, counts and unlinks a machine', async () => {
    prisma.equipmentAssignment.findFirst.mockResolvedValue({ worksiteId: 'ws' });
    prisma.taskEquipment.count.mockResolvedValueOnce(0);
    prisma.taskEquipment.deleteMany.mockResolvedValueOnce({ count: 1 });

    await expect(repository.findEquipmentAssignment('b')).resolves.toEqual({ worksiteId: 'ws' });
    await expect(repository.isEquipmentOnTask('t', 'b')).resolves.toBe(false);
    await repository.linkEquipment('org', 't', 'b');
    await expect(repository.unlinkEquipment('l')).resolves.toBe(true);
    expect(prisma.taskEquipment.create.mock.calls[0]?.[0].data).toEqual({
      organizationId: 'org',
      worksiteTaskId: 't',
      equipmentAssignmentId: 'b',
    });
  });

  it('reads, attaches, counts and detaches the worksite’s own crew', async () => {
    const crewRow = {
      id: 'c',
      worksiteId: 'ws',
      workerId: 'g',
      payMode: 'day',
      rate: 40000n,
      worker: { name: 'Gardien', qualification: null },
    };
    prisma.taskWorker.findMany.mockResolvedValue([]);
    prisma.taskEquipment.findMany.mockResolvedValue([]);
    prisma.worksiteWorker.findMany.mockResolvedValue([crewRow]);
    prisma.worksiteWorker.create.mockResolvedValue(crewRow);
    prisma.worksiteWorker.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    prisma.worksiteWorker.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const expected = {
      id: 'c',
      worksiteId: 'ws',
      workerId: 'g',
      workerName: 'Gardien',
      qualification: null,
      payMode: PayMode.DAY,
      rate: 40000,
    };
    expect((await repository.findTeam('ws')).crew).toEqual([expected]);
    await expect(
      repository.attachWorker({
        organizationId: 'org',
        worksiteId: 'ws',
        workerId: 'g',
        payMode: PayMode.DAY,
        rate: 40000,
        changedById: null,
      }),
    ).resolves.toEqual(expected);
    expect(historyLine()).toMatchObject({ scope: 'worksite', assignmentId: 'c', previousRate: null });
    await expect(repository.isWorkerOnWorksite('ws', 'g')).resolves.toBe(true);
    await expect(repository.isWorkerOnWorksite('ws', 'x')).resolves.toBe(false);
    await expect(repository.detachWorker('c')).resolves.toBe(true);
    await expect(repository.detachWorker('x')).resolves.toBe(false);
  });

  it('finds an assignment and an attachment with what a raise needs', async () => {
    prisma.taskWorker.findFirst
      .mockResolvedValueOnce({ ...workerRow, organizationId: 'org', task: { worksiteId: 'ws' } })
      .mockResolvedValueOnce(null);
    prisma.worksiteWorker.findFirst.mockResolvedValueOnce({
      id: 'c',
      organizationId: 'org',
      worksiteId: 'ws',
      workerId: 'g',
      payMode: 'day',
      rate: 40000n,
    });

    await expect(repository.findTaskWorker('a')).resolves.toEqual({
      id: 'a',
      organizationId: 'org',
      workerId: 'w',
      worksiteId: 'ws',
      taskId: 't',
      payMode: PayMode.DAY,
      rate: 52000,
    });
    await expect(repository.findTaskWorker('x')).resolves.toBeNull();
    await expect(repository.findWorksiteWorker('c')).resolves.toMatchObject({ taskId: null, rate: 40000 });
  });

  it('changes a rate and writes the raise in the history, at once', async () => {
    const assignment = {
      id: 'a',
      organizationId: 'org',
      workerId: 'w',
      worksiteId: 'ws',
      taskId: 't',
      payMode: PayMode.DAY,
      rate: 52000,
    };
    const change = {
      payMode: PayMode.DAY,
      rate: 56000,
      effectiveFrom: '2026-12-16',
      reason: 'Ancienneté',
      changedById: 'u',
    };
    prisma.taskWorker.update.mockResolvedValue({ ...workerRow, rate: 56000n });
    prisma.worksiteWorker.update.mockResolvedValue({
      id: 'c',
      worksiteId: 'ws',
      workerId: 'w',
      payMode: 'day',
      rate: 56000n,
      worker: { name: 'Karim', qualification: null },
    });

    await expect(repository.changeTaskWorkerRate(assignment, change)).resolves.toMatchObject({ rate: 56000 });
    expect(prisma.taskWorker.update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'a' },
      data: { payMode: PayMode.DAY, rate: 56000 },
    });
    expect(historyLine()).toMatchObject({
      scope: 'task',
      previousRate: 52000,
      rate: 56000,
      reason: 'Ancienneté',
      effectiveFrom: new Date('2026-12-16T00:00:00.000Z'),
    });

    await repository.changeWorksiteWorkerRate({ ...assignment, id: 'c', taskId: null }, change);
    expect(prisma.workerRateChange.create.mock.calls[1]?.[0].data).toMatchObject({
      scope: 'worksite',
      taskId: null,
      assignmentId: 'c',
    });
  });
});
