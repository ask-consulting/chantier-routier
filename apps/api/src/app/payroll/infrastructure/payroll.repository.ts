import { Inject, Injectable } from '@nestjs/common';
import { PayMode } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { PayrollDayRow, PayrollPort } from '../domain/payroll.port';

const day = (value: string) => new Date(`${value}T00:00:00Z`);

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
        task: { select: { label: true } },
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
      date: row.date.toISOString().slice(0, 10),
      present: true,
      hours: row.hoursWorked.toNumber(),
      payMode: row.payMode as PayMode | null,
      rate: row.rate === null ? null : Number(row.rate),
      validated: row.validatedAt !== null,
    }));
  }

  async unassignedAdvances(first: string, last: string): Promise<number> {
    const sum = await this.prisma.expense.aggregate({
      where: { type: 'advance', cancelledAt: null, date: { gte: day(first), lte: day(last) } },
      _sum: { amount: true },
    });
    return Number(sum._sum.amount ?? 0n);
  }
}
