import { Inject, Injectable } from '@nestjs/common';
import { AbsenceKind, AbsencePart, DatedRate, IAttendanceCorrection, IDayAbsence, isoDay, PayMode, RateChangeScope, siteToday } from '@chantia/shared';
import { Prisma } from '@prisma/client';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { ActivityLog } from '@shared/activity/activity-log';
import { toDatedRates } from '@shared/infrastructure/rate-history/rate-history';
import { TENANT_PRISMA, TenantPrismaClient, type TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import {
  AttendancePort,
  DayKey,
  DayRow,
  DayWrite,
  HeldDay,
  RosterRow,
  WorkerDayRow,
  WorksiteWorker,
} from '../../domain/ports/attendance.port';

/**
 * The days a task runs, as the planning shows them: its own dates, or — for a
 * task with subtasks, which keeps none — from the earliest of them to the
 * latest. Read raw, such a task looked undated and so « covered » every day,
 * hiding the worker's other tasks from the roll call.
 */
function periodOf(task: {
  plannedStart: Date | null;
  plannedEnd: Date | null;
  children: { plannedStart: Date | null; plannedEnd: Date | null }[];
}): { plannedStart: string | null; plannedEnd: string | null } {
  if (task.children.length === 0) {
    return {
      plannedStart: task.plannedStart ? isoDay(task.plannedStart) : null,
      plannedEnd: task.plannedEnd ? isoDay(task.plannedEnd) : null,
    };
  }
  const starts = task.children.flatMap((child) => (child.plannedStart ? [isoDay(child.plannedStart)] : [])).sort();
  const ends = task.children.flatMap((child) => (child.plannedEnd ? [isoDay(child.plannedEnd)] : [])).sort();
  return { plannedStart: starts[0] ?? null, plannedEnd: ends.at(-1) ?? null };
}

function toCorrection(row: {
  id: string;
  correctedById: string;
  correctedByLabel: string;
  createdAt: Date;
  reason: string;
  previousPresent: boolean;
  previousHours: { toNumber(): number };
  previousTaskId: string | null;
  present: boolean;
  hours: { toNumber(): number };
  taskId: string | null;
  previousAbsence: string | null;
  previousAbsencePart: string | null;
  absence: string | null;
  absencePart: string | null;
}): IAttendanceCorrection {
  return {
    id: row.id,
    correctedById: row.correctedById,
    correctedBy: row.correctedByLabel,
    correctedAt: row.createdAt.toISOString(),
    reason: row.reason,
    before: {
      present: row.previousPresent,
      hours: row.previousHours.toNumber(),
      taskId: row.previousTaskId,
      absence: absenceOf(row.previousAbsence, row.previousAbsencePart),
    },
    after: { present: row.present, hours: row.hours.toNumber(), taskId: row.taskId, absence: absenceOf(row.absence, row.absencePart) },
  };
}

/** The two columns of an absence as one value: both set, or none (the CHECK holds them so). */
function absenceOf(kind: string | null, part: string | null): IDayAbsence | null {
  return kind && part ? { kind: kind as AbsenceKind, part: part as AbsencePart } : null;
}

/** A `YYYY-MM-DD` day as the `DATE` column stores it: midnight UTC. */
const asDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`);

@Injectable()
export class AttendanceRepository implements AttendancePort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async worksiteExists(worksiteId: string): Promise<boolean> {
    const row = await this.prisma.worksite.findFirst({
      where: { id: worksiteId, deletedAt: null },
      select: { id: true },
    });
    return row !== null;
  }

  async findRoster(worksiteId: string): Promise<RosterRow[]> {
    const live = { active: true, deletedAt: null };
    const [crew, assignments] = await Promise.all([
      // Attached to the worksite on no task: on the roll call with no task.
      this.prisma.worksiteWorker.findMany({
        where: { worksiteId, worker: live },
        include: { worker: { select: { name: true, qualification: true } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.taskWorker.findMany({
      where: { task: { worksiteId }, worker: live },
      include: {
        worker: { select: { name: true, qualification: true } },
        task: {
          select: {
            id: true,
            label: true,
            plannedStart: true,
            plannedEnd: true,
            // A task with subtasks keeps no dates of its own: they live in its
            // subtasks, as the planning shows them (`rollUpSchedule`).
            children: { select: { plannedStart: true, plannedEnd: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      }),
    ]);
    const byWorker = new Map<string, RosterRow>();
    for (const row of crew) {
      byWorker.set(row.workerId, {
        workerId: row.workerId,
        workerName: row.worker.name,
        qualification: row.worker.qualification,
        tasks: [],
      });
    }
    for (const row of assignments) {
      const worker =
        byWorker.get(row.workerId) ??
        byWorker
          .set(row.workerId, {
            workerId: row.workerId,
            workerName: row.worker.name,
            qualification: row.worker.qualification,
            tasks: [],
          })
          .get(row.workerId)!;
      worker.tasks.push({ id: row.task.id, label: row.task.label, ...periodOf(row.task) });
    }
    return [...byWorker.values()];
  }

  async findDay(worksiteId: string, date: string): Promise<DayRow[]> {
    const rows = await this.prisma.timesheet.findMany({
      where: { worksiteId, date: asDate(date) },
      include: {
        worker: { select: { name: true, qualification: true } },
        corrections: { orderBy: { createdAt: 'desc' } },
      },
    });
    return rows.map((row) => ({
      workerId: row.workerId,
      workerName: row.worker.name,
      qualification: row.worker.qualification,
      present: row.present,
      hours: row.hoursWorked.toNumber(),
      taskId: row.taskId,
      absence: absenceOf(row.absence, row.absencePart),
      updatedAt: row.updatedAt,
      validatedAt: row.validatedAt,
      validatedById: row.validatedById,
      corrections: row.corrections.map(toCorrection),
    }));
  }

  async findWorksiteWorker(worksiteId: string, workerId: string): Promise<WorksiteWorker | null> {
    const worker = await this.prisma.worker.findFirst({
      where: {
        id: workerId,
        deletedAt: null,
        OR: [
          { worksiteWorkers: { some: { worksiteId } } },
          { taskWorkers: { some: { task: { worksiteId } } } },
          { timesheets: { some: { worksiteId } } },
        ],
      },
      select: {
        id: true,
        name: true,
        qualification: true,
        worksiteWorkers: { where: { worksiteId }, select: { createdAt: true } },
        taskWorkers: { where: { task: { worksiteId } }, select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        timesheets: { where: { worksiteId }, select: { date: true }, orderBy: { date: 'asc' }, take: 1 },
      },
    });
    if (!worker) {
      return null;
    }
    // No arrival date is kept: the earliest of the day put on the worksite or on one of its tasks (on its clock) and the first day pointed there.
    const known = [
      ...[...worker.worksiteWorkers, ...worker.taskWorkers].map((link) => siteToday(link.createdAt)),
      ...worker.timesheets.map((row) => isoDay(row.date)),
    ].sort();
    return { workerId: worker.id, workerName: worker.name, qualification: worker.qualification, onWorksiteFrom: known[0] ?? null };
  }

  async findWorkerDays(worksiteId: string, workerId: string, first: string, last: string): Promise<WorkerDayRow[]> {
    const rows = await this.prisma.timesheet.findMany({
      where: { worksiteId, workerId, date: { gte: asDate(first), lte: asDate(last) } },
      include: { task: { select: { id: true, label: true } } },
      orderBy: { date: 'asc' },
    });
    return rows.map((row) => ({
      date: isoDay(row.date),
      present: row.present,
      hours: row.hoursWorked.toNumber(),
      absence: absenceOf(row.absence, row.absencePart),
      task: row.task ? { id: row.task.id, label: row.task.label } : null,
      validated: row.validatedAt !== null,
      payMode: row.payMode as PayMode | null,
      rate: row.rate === null ? null : Number(row.rate),
    }));
  }

  async record(dayKey: DayKey, decide: (held: HeldDay | null) => Promise<DayWrite>): Promise<Date> {
    const date = asDate(dayKey.date);
    const key = { workerId: dayKey.workerId, worksiteId: dayKey.worksiteId, date };
    return this.prisma.$transaction(async (tx) => {
      // The row decided on is the row written: no other request changes it in between.
      await tx.$queryRaw`SELECT 1 FROM "public"."timesheets" WHERE "worker_id" = ${dayKey.workerId}::uuid AND "worksite_id" = ${dayKey.worksiteId}::uuid AND "date" = ${date}::date AND "organization_id" = ${dayKey.organizationId}::uuid FOR UPDATE`;
      const found = await tx.timesheet.findUnique({ where: { workerId_worksiteId_date: key } });
      const held: HeldDay | null = found
        ? {
            present: found.present,
            hours: found.hoursWorked.toNumber(),
            taskId: found.taskId,
            absence: absenceOf(found.absence, found.absencePart),
            payMode: found.payMode as PayMode | null,
            rate: found.rate === null ? null : Number(found.rate),
            updatedAt: found.updatedAt,
            validatedAt: found.validatedAt,
          }
        : null;
      const { row, correction } = await decide(held);
      if (!row) {
        return held!.updatedAt;
      }
      const day = {
        present: row.present,
        hoursWorked: row.hours,
        taskId: row.taskId,
        payMode: row.payMode,
        rate: row.rate,
        absence: row.absence?.kind ?? null,
        absencePart: row.absence?.part ?? null,
      };
      // The validation stamp is left as it is: a correction keeps the day locked.
      const written = { id: true, updatedAt: true } as const;
      let saved: { id: string; updatedAt: Date };
      if (found) {
        saved = await tx.timesheet.update({ where: { id: found.id }, data: day, select: written });
      } else {
        try {
          saved = await tx.timesheet.create({ data: { organizationId: row.organizationId, ...key, ...day }, select: written });
        } catch (error) {
          // Created by another request since the lock found nothing: decided on a day that was not that one.
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw new StaleEditException('day of the roll call');
          }
          throw error;
        }
      }
      if (!correction) {
        return saved.updatedAt;
      }
      await tx.timesheetCorrection.create({
        data: {
          organizationId: row.organizationId,
          timesheetId: saved.id,
          correctedById: correction.correctedById,
          correctedByLabel: correction.correctedByLabel,
          previousPresent: correction.before.present,
          previousHours: correction.before.hours,
          previousTaskId: correction.before.taskId,
          previousAbsence: correction.before.absence?.kind ?? null,
          previousAbsencePart: correction.before.absence?.part ?? null,
          present: row.present,
          hours: row.hours,
          taskId: row.taskId,
          absence: row.absence?.kind ?? null,
          absencePart: row.absence?.part ?? null,
          reason: correction.reason,
        },
      });
      // The feed says whose day was corrected — never why, never what it says
      // now: the worker by id only, named at reading under timesheet:read.
      // A day not validated yet has no correction to tell: its absence taken
      // off by « Present » is the accountant's trace, not the feed's.
      if (!correction.ofValidatedDay) {
        return saved.updatedAt;
      }
      await ActivityLog.record(tx as unknown as TenantTransaction, row.organizationId, {
        worksiteId: row.worksiteId,
        kind: 'timesheet.corrected',
        occurredAt: saved.updatedAt,
        actorId: correction.correctedById,
        task: null,
        subject: { id: row.workerId, label: null },
        params: { date: row.date },
      });
      return saved.updatedAt;
    });
  }

  async findRateHistory(
    workerId: string,
    worksiteId: string,
    taskId: string | null,
  ): Promise<DatedRate[]> {
    const lines = { select: { payMode: true, rate: true, effectiveFrom: true } } as const;
    const assignment = taskId
      ? await this.prisma.taskWorker.findFirst({ where: { worksiteTaskId: taskId, workerId } })
      : await this.prisma.worksiteWorker.findFirst({ where: { worksiteId, workerId } });
    if (assignment) {
      const history = await this.prisma.workerRateChange.findMany({
        where: { assignmentId: assignment.id },
        ...lines,
      });
      // An assignment always starts its history; this only guards a row
      // written before the history existed.
      return history.length > 0
        ? toDatedRates(history)
        : [{ payMode: assignment.payMode as PayMode, rate: Number(assignment.rate), effectiveFrom: '0001-01-01' }];
    }
    // On the worksite with no attachment of its own: the worker's own rate.
    const history = await this.prisma.workerRateChange.findMany({
      where: { workerId, scope: RateChangeScope.WORKER },
      ...lines,
    });
    return toDatedRates(history);
  }

  async validateDay(
    organizationId: string,
    worksiteId: string,
    date: string,
    validatedById: string,
    absentWorkerIds: readonly string[],
  ): Promise<void> {
    const day = asDate(date);
    await this.prisma.$transaction(async (tx) => {
      await tx.timesheet.createMany({
        data: absentWorkerIds.map((workerId) => ({
          organizationId,
          worksiteId,
          workerId,
          date: day,
          present: false,
          hoursWorked: 0,
        })),
        skipDuplicates: true,
      });
      // Only rows not validated yet: two validations at once, the second waits
      // on the first's rows and finds none left — and tells nothing.
      const at = new Date();
      const { count } = await tx.timesheet.updateMany({
        where: { worksiteId, date: day, validatedAt: null },
        data: { validatedAt: at, validatedById },
      });
      if (count === 0) {
        return;
      }
      // One line a day, never one a worker, never the kind of an absence.
      const counts = await tx.timesheet.groupBy({ by: ['present'], where: { worksiteId, date: day }, _count: { _all: true } });
      const of = (present: boolean) => counts.find((one) => one.present === present)?._count._all ?? 0;
      await ActivityLog.record(tx as unknown as TenantTransaction, organizationId, {
        worksiteId,
        kind: 'timesheet.validated',
        occurredAt: at,
        actorId: validatedById,
        task: null,
        subject: null,
        params: { date, present: of(true), absent: of(false) },
      });
    });
  }
}
