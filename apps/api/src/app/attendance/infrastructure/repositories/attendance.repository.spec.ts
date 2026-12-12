import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { AbsenceKind, AbsencePart, PayMode } from '@chantia/shared';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { ActivityLog } from '@shared/activity/activity-log';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AttendanceRepository } from './attendance.repository';

const prisma = {
  worksite: { findFirst: vi.fn() },
  taskWorker: { findMany: vi.fn(), findFirst: vi.fn() },
  worksiteWorker: { findMany: vi.fn(), findFirst: vi.fn() },
  workerRateChange: { findMany: vi.fn() },
  timesheet: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), createMany: vi.fn(), updateMany: vi.fn(), groupBy: vi.fn() },
  timesheetCorrection: { create: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
};
const repository = new AttendanceRepository(prisma as unknown as TenantPrismaClient);
const DAY = new Date('2026-11-20T00:00:00.000Z');

beforeEach(() => {
  vi.resetAllMocks();
  // A batch resolves as given; an interactive transaction runs on the same client.
  prisma.$transaction.mockImplementation(async (work: unknown) =>
    typeof work === 'function' ? work(prisma) : work,
  );
  prisma.worksiteWorker.findMany.mockResolvedValue([]);
  vi.spyOn(ActivityLog, 'record').mockResolvedValue();
});

describe('AttendanceRepository', () => {
  it('finds a live worksite', async () => {
    prisma.worksite.findFirst.mockResolvedValueOnce({ id: 'ws' }).mockResolvedValueOnce(null);

    await expect(repository.worksiteExists('ws')).resolves.toBe(true);
    await expect(repository.worksiteExists('gone')).resolves.toBe(false);
    expect(prisma.worksite.findFirst.mock.calls[0]?.[0].where).toEqual({ id: 'ws', deletedAt: null });
  });

  it('gathers the crew from the task assignments, one entry per worker', async () => {
    const task = (id: string, start: Date | null) => ({
      id,
      label: id,
      plannedStart: start,
      plannedEnd: null,
      children: [],
    });
    prisma.taskWorker.findMany.mockResolvedValue([
      { workerId: 'sami', worker: { name: 'Sami', qualification: 'Maçon' }, task: task('base', DAY) },
      { workerId: 'sami', worker: { name: 'Sami', qualification: 'Maçon' }, task: task('bordures', null) },
      { workerId: 'karim', worker: { name: 'Karim', qualification: null }, task: task('base', DAY) },
    ]);

    const roster = await repository.findRoster('ws');

    expect(roster).toEqual([
      {
        workerId: 'sami',
        workerName: 'Sami',
        qualification: 'Maçon',
        tasks: [
          { id: 'base', label: 'base', plannedStart: '2026-11-20', plannedEnd: null },
          { id: 'bordures', label: 'bordures', plannedStart: null, plannedEnd: null },
        ],
      },
      {
        workerId: 'karim',
        workerName: 'Karim',
        qualification: null,
        tasks: [{ id: 'base', label: 'base', plannedStart: '2026-11-20', plannedEnd: null }],
      },
    ]);
    expect(prisma.taskWorker.findMany.mock.calls[0]?.[0].where).toEqual({
      task: { worksiteId: 'ws' },
      worker: { active: true, deletedAt: null },
    });
  });

  it('puts the worksite’s own crew first, on no task, and merges a worker who is on both', async () => {
    prisma.worksiteWorker.findMany.mockResolvedValue([
      { workerId: 'nabil', worker: { name: 'Nabil', qualification: 'Chauffeur' } },
      { workerId: 'karim', worker: { name: 'Karim', qualification: null } },
    ]);
    prisma.taskWorker.findMany.mockResolvedValue([
      {
        workerId: 'karim',
        worker: { name: 'Karim', qualification: null },
        task: { id: 'base', label: 'base', plannedStart: null, plannedEnd: null, children: [] },
      },
    ]);

    const roster = await repository.findRoster('ws');

    expect(roster.map((worker) => [worker.workerId, worker.tasks.map((task) => task.id)])).toEqual([
      ['nabil', []],
      ['karim', ['base']],
    ]);
    expect(prisma.worksiteWorker.findMany.mock.calls[0]?.[0].where).toEqual({
      worksiteId: 'ws',
      worker: { active: true, deletedAt: null },
    });
  });

  it('dates a task with subtasks from its subtasks, as the planning does', async () => {
    prisma.taskWorker.findMany.mockResolvedValue([
      {
        workerId: 'fethi',
        worker: { name: 'Fethi', qualification: null },
        task: {
          id: 'dossier',
          label: 'Dossier',
          plannedStart: null,
          plannedEnd: null,
          children: [
            { plannedStart: new Date('2026-07-06T00:00:00Z'), plannedEnd: new Date('2026-07-07T00:00:00Z') },
            { plannedStart: new Date('2026-07-05T00:00:00Z'), plannedEnd: new Date('2026-07-05T00:00:00Z') },
            { plannedStart: null, plannedEnd: new Date('2026-07-09T00:00:00Z') },
          ],
        },
      },
    ]);

    const [fethi] = await repository.findRoster('ws');

    expect(fethi?.tasks).toEqual([
      { id: 'dossier', label: 'Dossier', plannedStart: '2026-07-05', plannedEnd: '2026-07-09' },
    ]);
  });

  it('reads the day at midnight UTC, hours as numbers', async () => {
    prisma.timesheet.findMany.mockResolvedValue([
      {
        workerId: 'karim',
        worker: { name: 'Karim', qualification: null },
        present: true,
        hoursWorked: new Prisma.Decimal('7.5'),
        taskId: 'base',
        absence: null,
        absencePart: null,
        updatedAt: new Date('2026-11-20T18:40:00.000Z'),
        validatedAt: null,
        validatedById: null,
        corrections: [
          {
            id: 'c',
            correctedById: 'u',
            correctedByLabel: 'conducteur@chantia.test',
            createdAt: new Date('2026-11-20T18:40:00.000Z'),
            reason: 'Oubli',
            previousPresent: false,
            previousHours: new Prisma.Decimal('0'),
            previousTaskId: null,
            present: true,
            hours: new Prisma.Decimal('7.5'),
            taskId: 'base',
            previousAbsence: 'unjustified',
            previousAbsencePart: 'full',
            absence: null,
            absencePart: null,
          },
        ],
      },
    ]);

    const rows = await repository.findDay('ws', '2026-11-20');

    expect(rows).toEqual([
      {
        workerId: 'karim',
        workerName: 'Karim',
        qualification: null,
        present: true,
        hours: 7.5,
        taskId: 'base',
        absence: null,
        updatedAt: new Date('2026-11-20T18:40:00.000Z'),
        validatedAt: null,
        validatedById: null,
        corrections: [
          {
            id: 'c',
            correctedById: 'u',
            correctedBy: 'conducteur@chantia.test',
            correctedAt: '2026-11-20T18:40:00.000Z',
            reason: 'Oubli',
            before: { present: false, hours: 0, taskId: null, absence: { kind: 'unjustified', part: 'full' } },
            after: { present: true, hours: 7.5, taskId: 'base', absence: null },
          },
        ],
      },
    ]);
    expect(prisma.timesheet.findMany.mock.calls[0]?.[0].where).toEqual({ worksiteId: 'ws', date: DAY });
  });

  const DAY_ROW = {
    organizationId: 'org',
    worksiteId: 'ws',
    workerId: 'karim',
    date: '2026-11-20',
    present: true,
    hours: 8,
    taskId: 'base',
    absence: null,
    payMode: PayMode.DAY,
    rate: 128_000,
  };
  const KEY = { workerId: 'karim', worksiteId: 'ws', date: DAY };
  const DAY_KEY = { organizationId: 'org', worksiteId: 'ws', workerId: 'karim', date: '2026-11-20' };
  const WRITTEN = { present: true, hoursWorked: 8, taskId: 'base', payMode: PayMode.DAY, rate: 128_000, absence: null, absencePart: null };
  const STORED = {
    id: 'ts',
    present: false,
    hoursWorked: new Prisma.Decimal('0'),
    taskId: null,
    payMode: null,
    rate: null,
    validatedAt: null,
    absence: 'paid_leave',
    absencePart: 'full',
    updatedAt: new Date('2026-11-20T09:00:00.000Z'),
  };

  it('locks the row, then decides on it as held, in the same transaction', async () => {
    const order: string[] = [];
    prisma.$queryRaw.mockImplementation(async () => order.push('lock'));
    prisma.timesheet.findUnique.mockImplementation(async () => (order.push('read'), STORED));
    prisma.timesheet.update.mockResolvedValue({ id: 'ts' });
    const decide = vi.fn(async () => (order.push('decide'), { row: DAY_ROW }));

    await repository.record(DAY_KEY, decide);

    expect(order).toEqual(['lock', 'read', 'decide']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const lock = prisma.$queryRaw.mock.calls[0]!;
    expect(lock[0].join('?')).toMatch(/FROM "public"\."timesheets" WHERE .*"organization_id" = \?::uuid FOR UPDATE$/);
    expect(lock.slice(1)).toEqual(['karim', 'ws', DAY, 'org']);
    expect(decide).toHaveBeenCalledWith({
      present: false,
      hours: 0,
      taskId: null,
      absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL },
      payMode: null,
      rate: null,
      updatedAt: STORED.updatedAt,
      validatedAt: null,
    });
    expect(prisma.timesheet.update.mock.calls[0]?.[0]).toEqual({ where: { id: 'ts' }, data: WRITTEN, select: { id: true, updatedAt: true } });
  });

  it('creates the day when none is held — and nothing at all when the decision refuses', async () => {
    prisma.timesheet.findUnique.mockResolvedValue(null);
    prisma.timesheet.create.mockResolvedValue({ id: 'ts' });
    const decide = vi.fn(async () => ({ row: DAY_ROW }));
    await repository.record(DAY_KEY, decide);

    expect(decide).toHaveBeenCalledWith(null);
    expect(prisma.timesheet.create.mock.calls[0]?.[0].data).toEqual({ organizationId: 'org', ...KEY, ...WRITTEN });

    vi.mocked(prisma.timesheet.create).mockClear();
    await expect(
      repository.record(DAY_KEY, async () => {
        throw new StaleEditException('leave', 'absence');
      }),
    ).rejects.toBeInstanceOf(StaleEditException);
    expect(prisma.timesheet.create).not.toHaveBeenCalled();
    expect(prisma.timesheet.update).not.toHaveBeenCalled();
  });

  it('answers a day created meanwhile as changed', async () => {
    prisma.timesheet.findUnique.mockResolvedValue(null);
    prisma.timesheet.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' }));
    await expect(repository.record(DAY_KEY, async () => ({ row: DAY_ROW }))).rejects.toBeInstanceOf(StaleEditException);
  });

  it('validates in one transaction: the untapped absent, then every row not stamped yet, then one line in the feed', async () => {
    prisma.timesheet.updateMany.mockResolvedValue({ count: 3 });
    prisma.timesheet.groupBy.mockResolvedValue([
      { present: true, _count: { _all: 2 } },
      { present: false, _count: { _all: 1 } },
    ]);
    await repository.validateDay('org', 'ws', '2026-11-20', 'u', ['hedi']);

    expect(prisma.timesheet.createMany.mock.calls[0]?.[0]).toEqual({
      data: [
        {
          organizationId: 'org',
          worksiteId: 'ws',
          workerId: 'hedi',
          date: DAY,
          present: false,
          hoursWorked: 0,
        },
      ],
      skipDuplicates: true,
    });
    const stamp = prisma.timesheet.updateMany.mock.calls[0]?.[0];
    expect(stamp.where).toEqual({ worksiteId: 'ws', date: DAY, validatedAt: null });
    expect(stamp.data).toMatchObject({ validatedById: 'u' });
    expect(stamp.data.validatedAt).toBeInstanceOf(Date);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(ActivityLog.record).toHaveBeenCalledWith(prisma, 'org', expect.objectContaining({ kind: 'timesheet.validated', actorId: 'u', subject: null, params: { date: '2026-11-20', present: 2, absent: 1 } }));
  });

  it('tells nothing when another validation stamped the day first', async () => {
    prisma.timesheet.updateMany.mockResolvedValue({ count: 0 });
    await repository.validateDay('org', 'ws', '2026-11-20', 'u', []);
    expect(prisma.timesheet.groupBy).not.toHaveBeenCalled();
    expect(ActivityLog.record).not.toHaveBeenCalled();
  });

  it('reads the rate of a day from the task’s history, else the worksite’s, else the worker’s own', async () => {
    const line = { payMode: 'day', rate: 128_000n, effectiveFrom: new Date('2026-11-01T00:00:00Z') };
    prisma.taskWorker.findFirst.mockResolvedValueOnce({ id: 'tw', payMode: 'day', rate: 128_000n });
    prisma.worksiteWorker.findFirst
      .mockResolvedValueOnce({ id: 'ww', payMode: 'day', rate: 90_000n })
      .mockResolvedValueOnce(null);
    prisma.workerRateChange.findMany
      .mockResolvedValueOnce([line])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...line, payMode: 'hour', rate: 16_000n }]);

    await expect(repository.findRateHistory('karim', 'ws', 'base')).resolves.toEqual([
      { payMode: PayMode.DAY, rate: 128_000, effectiveFrom: '2026-11-01' },
    ]);
    expect(prisma.workerRateChange.findMany.mock.calls[0]?.[0].where).toEqual({ assignmentId: 'tw' });

    // An attachment written before the history existed: its own rate stands in.
    await expect(repository.findRateHistory('nabil', 'ws', null)).resolves.toEqual([
      { payMode: PayMode.DAY, rate: 90_000, effectiveFrom: '0001-01-01' },
    ]);

    await expect(repository.findRateHistory('walid', 'ws', null)).resolves.toEqual([
      { payMode: PayMode.HOUR, rate: 16_000, effectiveFrom: '2026-11-01' },
    ]);
    expect(prisma.workerRateChange.findMany.mock.calls[2]?.[0].where).toEqual({
      workerId: 'walid',
      scope: 'worker',
    });
  });

  it('writes a correction with the day, in one transaction, absences on both sides', async () => {
    prisma.timesheet.findUnique.mockResolvedValue(STORED);
    prisma.timesheet.update.mockResolvedValue({ id: 'ts', updatedAt: new Date('2026-11-21T08:00:00Z') });

    await repository.record(DAY_KEY, async () => ({
      row: {
        organizationId: 'org',
        worksiteId: 'ws',
        workerId: 'karim',
        date: '2026-11-20',
        present: false,
        hours: 0,
        taskId: null,
        absence: { kind: AbsenceKind.PAID_LEAVE, part: AbsencePart.FULL },
        payMode: null,
        rate: null,
      },
      correction: {
        correctedById: 'u',
        correctedByLabel: 'conducteur@chantia.test',
        reason: 'Oubli',
        before: { present: true, hours: 8, taskId: 'base', absence: { kind: AbsenceKind.UNJUSTIFIED, part: AbsencePart.HALF } },
        ofValidatedDay: true,
      },
    }));

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.timesheetCorrection.create.mock.calls[0]?.[0].data).toEqual({
      organizationId: 'org',
      timesheetId: 'ts',
      correctedById: 'u',
      correctedByLabel: 'conducteur@chantia.test',
      previousPresent: true,
      previousHours: 8,
      previousTaskId: 'base',
      previousAbsence: AbsenceKind.UNJUSTIFIED,
      previousAbsencePart: AbsencePart.HALF,
      present: false,
      hours: 0,
      taskId: null,
      absence: AbsenceKind.PAID_LEAVE,
      absencePart: AbsencePart.FULL,
      reason: 'Oubli',
    });
    // Whose day, which day — never why, never what it says now.
    expect(ActivityLog.record).toHaveBeenCalledWith(prisma, 'org', {
      worksiteId: 'ws',
      kind: 'timesheet.corrected',
      occurredAt: new Date('2026-11-21T08:00:00Z'),
      actorId: 'u',
      task: null,
      subject: { id: 'karim', label: null },
      params: { date: '2026-11-20' },
    });
  });

  it('answers the version written, or the row’s own when nothing is', async () => {
    const at = new Date('2026-11-21T08:00:00Z');
    prisma.timesheet.findUnique.mockResolvedValue(STORED);
    prisma.timesheet.update.mockResolvedValue({ id: 'ts', updatedAt: at });
    await expect(repository.record(DAY_KEY, async () => ({ row: DAY_ROW }))).resolves.toBe(at);
    prisma.timesheet.update.mockClear();
    await expect(repository.record(DAY_KEY, async () => ({ row: null }))).resolves.toBe(STORED.updatedAt);
    expect(prisma.timesheet.update).not.toHaveBeenCalled();
  });

  it('keeps an absence taken off a day not validated out of the feed — its trace only', async () => {
    prisma.timesheet.findUnique.mockResolvedValue(STORED);
    prisma.timesheet.update.mockResolvedValue({ id: 'ts', updatedAt: DAY });
    await repository.record(DAY_KEY, async () => ({
      row: DAY_ROW,
      correction: { correctedById: 'u', correctedByLabel: 'Amel', reason: 'code', before: { present: false, hours: 0, taskId: null, absence: null }, ofValidatedDay: false },
    }));
    expect(prisma.timesheetCorrection.create).toHaveBeenCalledTimes(1);
    expect(ActivityLog.record).not.toHaveBeenCalled();
  });
});
