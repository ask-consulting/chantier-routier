import { Inject, Injectable } from '@nestjs/common';
import { PayMode, siteToday } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AdvanceGiven, LumpSumDue, PayrollDayRow, PayrollPort } from '../domain/payroll.port';

const day = (value: string) => new Date(`${value}T00:00:00Z`);
const DAY_MS = 86_400_000;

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
        worker: { select: { name: true } },
        worksite: { select: { name: true } },
        task: { select: { label: true, completedAt: true } },
      },
      orderBy: [{ date: 'asc' }, { worksiteId: 'asc' }],
    });
    return rows.map((row) => ({
      workerId: row.workerId,
      workerName: row.worker.name,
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
      for (const [id, { name, amount }] of amounts) {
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
      select: { id: true, workerId: true, date: true, amount: true, recordedByLabel: true, worker: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      expenseId: row.id,
      workerId: row.workerId!,
      workerName: row.worker!.name,
      date: row.date.toISOString().slice(0, 10),
      amount: Number(row.amount),
      givenByLabel: row.recordedByLabel,
    }));
  }

  async unassignedAdvances(first: string, last: string): Promise<number> {
    const sum = await this.prisma.expense.aggregate({
      where: { type: 'advance', workerId: null, cancelledAt: null, date: { gte: day(first), lte: day(last) } },
      _sum: { amount: true },
    });
    return Number(sum._sum.amount ?? 0n);
  }
}
