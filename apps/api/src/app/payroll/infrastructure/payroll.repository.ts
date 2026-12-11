import { Inject, Injectable } from '@nestjs/common';
import { AbsenceKind, AbsencePart, IPayrollLine, isoDay, PayBasis, PayMode, RateChangeScope, SalaryChangeRule, siteToday } from '@chantia/shared';
import { Prisma } from '@prisma/client';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AdvanceGiven, ClosingOutcome, FrozenMonth, LumpSumDue, LumpSumPaid, MonthlyPayroll, MonthlyWorker, PayrollDayRow, PayrollPort, RegularizationDue } from '../domain/payroll.port';
import { monthAfter, monthlyStretch } from '../domain/payroll-month';

const day = (value: string) => new Date(`${value}T00:00:00Z`);
const DAY_MS = 86_400_000;

/** A unique index, as Postgres names it and as the driver may give its columns instead. */
const MONTH_KEY = ['uq_payroll_months_organization_id_month', 'organization_id,month', 'organizationId,month'];
const LUMP_SUM_KEY = ['uq_payroll_month_lump_sums_organization_id_worker_id_task_id', 'organization_id,worker_id,task_id', 'organizationId,workerId,taskId'];

function uniqueBroken(error: unknown, key: readonly string[]): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return key.includes(Array.isArray(target) ? target.join(',') : String(target ?? ''));
}

@Injectable()
export class PayrollRepository implements PayrollPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  /**
   * A worker deleted since still had the days they worked: they stay in the
   * pay of those months. A worksite deleted takes its days with it (cascade).
   */
  async presentDays(first: string, last: string, workerId?: string): Promise<PayrollDayRow[]> {
    const rows = await this.prisma.timesheet.findMany({
      where: { present: true, date: { gte: day(first), lte: day(last) }, ...(workerId ? { workerId } : {}) },
      select: {
        workerId: true,
        worksiteId: true,
        taskId: true,
        date: true,
        hoursWorked: true,
        payMode: true,
        rate: true,
        validatedAt: true,
        worker: { select: { name: true, payBasis: true } },
        worksite: { select: { name: true } },
        task: { select: { label: true, completedAt: true } },
      },
      orderBy: [{ date: 'asc' }, { worksiteId: 'asc' }],
    });
    return rows.map((row) => ({
      workerId: row.workerId,
      workerName: row.worker.name,
      payBasis: row.worker.payBasis as PayBasis | null,
      worksiteId: row.worksiteId,
      worksiteName: row.worksite.name,
      taskId: row.taskId,
      taskLabel: row.task?.label ?? null,
      taskCompleted: row.task?.completedAt != null,
      date: row.date.toISOString().slice(0, 10),
      present: true,
      hours: row.hoursWorked.toNumber(),
      payMode: row.payMode as PayMode | null,
      rate: row.rate === null ? null : Number(row.rate),
      validated: row.validatedAt !== null,
    }));
  }

  /**
   * The lowest tasks done in the period on the site's clock — a task with
   * lines under it pays nothing itself. Who is due: each worker assigned by
   * the task, at their assignment's rate; a worker since taken off it, who
   * worked on it by the task, at the last rate frozen on those days. Nothing
   * to say it: null, never an invented amount.
   */
  async lumpSumsDue(first: string, last: string, workerId?: string): Promise<LumpSumDue[]> {
    const byTask = { payMode: 'task' as const, ...(workerId ? { workerId } : {}) };
    // A day each side, then the site's clock decides: the period's bounds are Tunis days, the column a UTC moment.
    const tasks = await this.prisma.worksiteTask.findMany({
      where: { completedAt: { gte: new Date(day(first).getTime() - DAY_MS), lt: new Date(day(last).getTime() + 2 * DAY_MS) }, children: { none: {} } },
      select: {
        id: true,
        label: true,
        completedAt: true,
        worksite: { select: { name: true } },
        workers: { where: byTask, select: { workerId: true, rate: true, worker: { select: { name: true } } } },
        timesheets: { where: { ...byTask, present: true }, select: { workerId: true, rate: true, worker: { select: { name: true } } }, orderBy: { date: 'desc' } },
        // Paid in a closed month already: never again, whatever the task did since (docs/21, q. 3).
        paidLumpSums: { select: { workerId: true } },
      },
      orderBy: { id: 'asc' },
    });
    const due: LumpSumDue[] = [];
    for (const task of tasks) {
      const completedOn = siteToday(task.completedAt!);
      if (completedOn < first || completedOn > last) {
        continue;
      }
      const amounts = new Map<string, { name: string; amount: number | null }>();
      for (const assigned of task.workers) {
        amounts.set(assigned.workerId, { name: assigned.worker.name, amount: Number(assigned.rate) });
      }
      // Latest first: the first rate met is the last one frozen.
      for (const worked of task.timesheets) {
        const known = amounts.get(worked.workerId);
        if (!known) {
          amounts.set(worked.workerId, { name: worked.worker.name, amount: worked.rate === null ? null : Number(worked.rate) });
        } else if (known.amount === null && worked.rate !== null) {
          known.amount = Number(worked.rate);
        }
      }
      const paid = new Set(task.paidLumpSums.map((lump) => lump.workerId));
      for (const [id, { name, amount }] of amounts) {
        if (paid.has(id)) {
          continue;
        }
        due.push({ workerId: id, workerName: name, taskId: task.id, taskLabel: task.label, worksiteName: task.worksite.name, completedOn, amount });
      }
    }
    return due;
  }

  /** A worker deleted since keeps the advances they were given, as the days they worked. */
  async advancesGiven(first: string, last: string, workerId?: string): Promise<AdvanceGiven[]> {
    const rows = await this.prisma.expense.findMany({
      where: {
        type: 'advance',
        cancelledAt: null,
        date: { gte: day(first), lte: day(last) },
        ...(workerId ? { workerId } : { workerId: { not: null } }),
      },
      select: { id: true, workerId: true, date: true, amount: true, recordedByLabel: true, worker: { select: { name: true } }, worksite: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      expenseId: row.id,
      workerId: row.workerId!,
      workerName: row.worker!.name,
      date: row.date.toISOString().slice(0, 10),
      amount: Number(row.amount),
      givenByLabel: row.recordedByLabel,
      worksiteName: row.worksite.name,
    }));
  }

  async unassignedAdvances(first: string, last: string): Promise<number> {
    const sum = await this.prisma.expense.aggregate({
      where: { type: 'advance', workerId: null, cancelledAt: null, date: { gte: day(first), lte: day(last) } },
      _sum: { amount: true },
    });
    return Number(sum._sum.amount ?? 0n);
  }

  /** Every month, even one without a row of the worker named: which month is open first depends on them all. */
  async closedMonths(workerId?: string): Promise<FrozenMonth[]> {
    const ofWorker = workerId ? { workerId } : {};
    const rows = await this.prisma.payrollMonth.findMany({
      select: {
        month: true,
        closedAt: true,
        closedById: true,
        salaryChangeRule: true,
        lines: { where: ofWorker, orderBy: [{ workerName: 'asc' }, { workerId: 'asc' }] },
        lumpSums: { where: ofWorker, orderBy: [{ completedOn: 'asc' }, { taskId: 'asc' }] },
        regularizations: { where: ofWorker, orderBy: [{ sourceMonth: 'asc' }, { workerId: 'asc' }] },
      },
      orderBy: { month: 'asc' },
    });
    return rows.map((row) => this.frozen(row));
  }

  private frozen(row: {
    month: string;
    closedAt: Date;
    closedById: string | null;
    salaryChangeRule: string;
    lines: Prisma.PayrollMonthLineGetPayload<object>[];
    lumpSums: Prisma.PayrollMonthLumpSumGetPayload<object>[];
    regularizations: Prisma.PayrollMonthRegularizationGetPayload<object>[];
  }): FrozenMonth {
    // A row frozen always has its worker's line: their name is the one frozen there.
    const nameOf = (workerId: string) => row.lines.find((line) => line.workerId === workerId)?.workerName ?? '';
    return {
      month: row.month,
      closedAt: row.closedAt,
      closedById: row.closedById,
      salaryChangeRule: row.salaryChangeRule as SalaryChangeRule,
      lines: row.lines.map(
        (line): IPayrollLine => ({
          workerId: line.workerId,
          workerName: line.workerName,
          presentDays: line.presentDays,
          hours: Number(line.hours),
          extraHours: Number(line.extraHours),
          gross: Number(line.gross),
          lumpSums: Number(line.lumpSums),
          reimbursements: Number(line.reimbursements),
          advances: Number(line.advances),
          carriedOwed: Number(line.carriedOwed),
          regularization: Number(line.regularization),
          net: Number(line.net),
          owedNext: Number(line.owedNext),
          unvalidatedDays: line.unvalidatedDays,
          unratedDays: line.unratedDays,
          pendingLumpSumTasks: line.pendingLumpSumTasks,
        }),
      ),
      lumpSums: row.lumpSums.map((lump) => ({
        workerId: lump.workerId,
        workerName: nameOf(lump.workerId),
        taskId: lump.taskId,
        taskLabel: lump.taskLabel,
        worksiteName: lump.worksiteName,
        completedOn: lump.completedOn.toISOString().slice(0, 10),
        amount: Number(lump.amount),
      })),
      regularizations: row.regularizations.map((one) => ({ workerId: one.workerId, workerName: nameOf(one.workerId), sourceMonth: one.sourceMonth, amount: Number(one.amount) })),
    };
  }

  async salaryChangeRule(): Promise<SalaryChangeRule> {
    const settings = await this.prisma.payrollSettings.findFirst({ select: { salaryChangeRule: true } });
    return (settings?.salaryChangeRule as SalaryChangeRule | undefined) ?? SalaryChangeRule.PRORATA;
  }

  /**
   * Three reads, however many workers: the file's history up to the period's
   * end, the validated days of those paid by the month, and the traces of a
   * whole day of absence a « Present » took off.
   */
  async monthlyPayroll(first: string, last: string, workerId?: string): Promise<MonthlyPayroll> {
    const ofWorker = workerId ? { workerId } : {};
    const lines = await this.prisma.workerRateChange.findMany({
      where: { ...ofWorker, scope: RateChangeScope.WORKER, effectiveFrom: { lte: day(last) }, worker: { rateChanges: { some: { scope: RateChangeScope.WORKER, payMode: PayMode.MONTH } } } },
      select: { workerId: true, payMode: true, rate: true, effectiveFrom: true, worker: { select: { name: true, deletedAt: true } } },
      orderBy: [{ workerId: 'asc' }, { effectiveFrom: 'asc' }, { createdAt: 'asc' }],
    });
    const byWorker = new Map<string, typeof lines>();
    for (const line of lines) {
      byWorker.set(line.workerId, [...(byWorker.get(line.workerId) ?? []), line]);
    }
    const workers: MonthlyWorker[] = [];
    for (const [id, history] of byWorker) {
      const stretch = monthlyStretch(history.map((line) => ({ payMode: line.payMode as PayMode, rate: Number(line.rate), effectiveFrom: isoDay(line.effectiveFrom) })));
      const deletedOn = history[0]!.worker.deletedAt ? siteToday(history[0]!.worker.deletedAt) : null;
      const endsOn = [stretch?.endsOn, deletedOn].filter((one): one is string => one != null).sort()[0] ?? null;
      // Paid by the month in the period: a stretch begun by its end, not over before it starts.
      if (stretch && (endsOn === null || endsOn >= first)) {
        workers.push({ workerId: id, workerName: history[0]!.worker.name, history: stretch.history, endsOn, days: [] });
      }
    }
    const ids = workers.map((worker) => worker.workerId);
    const [days, removed] = await Promise.all([
      ids.length === 0
        ? Promise.resolve([])
        : this.prisma.timesheet.findMany({
            where: { workerId: { in: ids }, date: { gte: day(first), lte: day(last) }, validatedAt: { not: null } },
            select: { workerId: true, date: true, present: true, absence: true, absencePart: true },
          }),
      this.prisma.timesheetCorrection.findMany({
        where: {
          previousAbsencePart: AbsencePart.FULL,
          present: true,
          absence: null,
          timesheet: { ...ofWorker, date: { gte: day(first), lte: day(last) } },
        },
        select: { timesheet: { select: { workerId: true, date: true } } },
      }),
    ]);
    const daysOf = new Map(workers.map((worker) => [worker.workerId, worker.days]));
    for (const row of days) {
      daysOf.get(row.workerId)?.push({
        date: isoDay(row.date),
        present: row.present,
        absence: row.absence && row.absencePart ? { kind: row.absence as AbsenceKind, part: row.absencePart as AbsencePart } : null,
      });
    }
    return { workers, removedByPresence: removed.map(({ timesheet }) => ({ workerId: timesheet.workerId, date: isoDay(timesheet.date) })) };
  }

  async lastClosed(): Promise<string | null> {
    return (await this.prisma.payrollMonth.findFirst({ orderBy: { month: 'desc' }, select: { month: true } }))?.month ?? null;
  }

  async close(
    month: string,
    {
      organizationId,
      by,
      at,
      seenLast,
      salaryChangeRule,
      lines,
      lumpSums,
      regularizations,
    }: {
      organizationId: string;
      by: { id: string };
      at: Date;
      seenLast: string | null;
      salaryChangeRule: SalaryChangeRule;
      lines: IPayrollLine[];
      lumpSums: LumpSumPaid[];
      regularizations: RegularizationDue[];
    },
  ): Promise<ClosingOutcome> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // One closing at a time in a company: the order is read and kept under it.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll:${organizationId}`}))`;
        if (await tx.payrollMonth.findFirst({ where: { month }, select: { id: true } })) {
          return 'alreadyClosed';
        }
        const last = await tx.payrollMonth.findFirst({ orderBy: { month: 'desc' }, select: { month: true } });
        // Another month closed since the lines were worked out: what they carry, or the lump sums
        // still due, may no longer be so — never frozen on a reading the lock did not cover.
        if ((last?.month ?? null) !== seenLast) {
          return 'changed';
        }
        if (last && monthAfter(last.month) !== month) {
          return 'outOfOrder';
        }
        await tx.payrollMonth.create({
          data: {
            organizationId,
            month,
            closedAt: at,
            closedById: by.id,
            salaryChangeRule,
            lines: {
              create: lines.map((line) => ({
                organizationId,
                workerId: line.workerId,
                workerName: line.workerName,
                presentDays: line.presentDays,
                hours: new Prisma.Decimal(line.hours),
                extraHours: new Prisma.Decimal(line.extraHours),
                gross: BigInt(line.gross),
                lumpSums: BigInt(line.lumpSums),
                reimbursements: BigInt(line.reimbursements),
                advances: BigInt(line.advances),
                carriedOwed: BigInt(line.carriedOwed),
                regularization: BigInt(line.regularization),
                net: BigInt(line.net),
                owedNext: BigInt(line.owedNext),
                unvalidatedDays: line.unvalidatedDays,
                unratedDays: line.unratedDays,
                pendingLumpSumTasks: line.pendingLumpSumTasks,
              })),
            },
            lumpSums: {
              create: lumpSums.map((lump) => ({
                organizationId,
                workerId: lump.workerId,
                taskId: lump.taskId,
                taskLabel: lump.taskLabel,
                worksiteName: lump.worksiteName,
                completedOn: day(lump.completedOn),
                amount: BigInt(lump.amount),
              })),
            },
            // What it pays to correct the months before, by the month corrected: settled once, frozen with it.
            // Its company is the month's, by their key (`composite_keys`): never given apart.
            regularizations: {
              create: regularizations.map((one) => ({ workerId: one.workerId, sourceMonth: one.sourceMonth, amount: BigInt(one.amount) })),
            },
          },
        });
        return 'closed';
      });
    } catch (error) {
      // Past the lock's reads, a key taken all the same: the month closed by another request —
      // or a lump sum frozen by another closing. Either way a 409, never a 500. Named by their
      // exact index: a line's own unique (one per worker) is a fault, and stays one.
      if (uniqueBroken(error, MONTH_KEY)) {
        return 'alreadyClosed';
      }
      if (uniqueBroken(error, LUMP_SUM_KEY)) {
        return 'changed';
      }
      throw error;
    }
  }
}

