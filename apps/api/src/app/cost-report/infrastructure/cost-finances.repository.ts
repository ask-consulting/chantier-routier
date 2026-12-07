import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CostPost, EquipmentCostInput, ExpenseType, isPriced, PayMode, WorksiteFinanceInputs } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { CostFinancesPort } from '../domain/cost-finances.port';

const day = (value: Date): string => value.toISOString().slice(0, 10);
const POSTS = Object.values(CostPost);

@Injectable()
export class CostFinancesRepository implements CostFinancesPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async inputs(worksiteId: string): Promise<Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'>> {
    const [worksite, timesheets, expenses, purchases, openLines, assignments, items, done, budgets] = await Promise.all([
      this.prisma.worksite.findFirstOrThrow({ where: { id: worksiteId }, select: { totalBudget: true } }),
      // The rate frozen on each day, never today's.
      this.prisma.timesheet.findMany({ where: { worksiteId }, select: { present: true, hoursWorked: true, payMode: true, rate: true, taskId: true } }),
      // A cancelled expense stays, with its reason, and costs nothing.
      this.prisma.expense.findMany({ where: { worksiteId, cancelledAt: null }, select: { type: true, amount: true, taskId: true } }),
      this.prisma.deliveryLine.findMany({ where: { delivery: { worksiteId } }, select: { quantity: true, orderLine: { select: { unitPrice: true } } } }),
      // What an order still commits: only one neither cancelled nor closed.
      this.prisma.purchaseOrderLine.findMany({
        where: { purchaseOrder: { worksiteId, cancelledAt: null, closedAt: null } },
        select: { quantity: true, unitPrice: true, deliveryLines: { select: { quantity: true } } },
      }),
      this.prisma.equipmentAssignment.findMany({
        where: { worksiteId },
        select: { pricing: true, startDate: true, endDate: true, cost: true, taskLinks: { select: { worksiteTaskId: true } } },
      }),
      this.prisma.contractItem.findMany({ where: { worksiteId, deletedAt: null }, select: { id: true, contractQuantity: true, unitPrice: true } }),
      // Each entry holds its quantity as corrected: the sum is what was done.
      this.prisma.quantityEntry.findMany({ where: { worksiteId }, select: { quantity: true, share: { select: { contractItemId: true } } } }),
      this.prisma.taskBudget.findMany({ where: { task: { worksiteId } } }),
    ]);
    const doneByItem = new Map<string, number>();
    for (const entry of done) {
      const item = entry.share.contractItemId;
      doneByItem.set(item, (doneByItem.get(item) ?? 0) + entry.quantity.toNumber());
    }
    return {
      worksiteId,
      totalBudget: worksite.totalBudget === null ? null : Number(worksite.totalBudget),
      timesheets: timesheets.map((row) => ({
        present: row.present,
        hours: row.hoursWorked.toNumber(),
        payMode: row.payMode as PayMode | null,
        rate: row.rate === null ? null : Number(row.rate),
        taskId: row.taskId,
      })),
      expenses: expenses.map((row) => ({ type: row.type as ExpenseType, amount: Number(row.amount), taskId: row.taskId })),
      purchases: purchases.map((row) => ({ quantity: row.quantity.toNumber(), unitPrice: Number(row.orderLine.unitPrice) })),
      openOrderLines: openLines.map((line) => ({
        ordered: line.quantity.toNumber(),
        received: line.deliveryLines.reduce((total, received) => total + received.quantity.toNumber(), 0),
        unitPrice: Number(line.unitPrice),
      })),
      equipment: assignments.map((row) => {
        const pricing = row.pricing as unknown as EquipmentCostInput;
        return {
          pricing,
          startDate: day(row.startDate),
          endDate: day(row.endDate),
          cost: Number(row.cost),
          priced: isPriced(pricing),
          taskIds: row.taskLinks.map((link) => link.worksiteTaskId),
        };
      }),
      contractItems: items.map((item) => ({
        contractQuantity: item.contractQuantity.toNumber(),
        done: Math.round((doneByItem.get(item.id) ?? 0) * 1000) / 1000,
        unitPrice: Number(item.unitPrice),
      })),
      taskBudgets: budgets.map((row) => ({
        taskId: row.taskId,
        posts: Object.fromEntries(POSTS.map((post) => [post, row[post] === null ? null : Number(row[post])])) as Record<CostPost, number | null>,
        version: row.version,
      })),
    };
  }

  async taskShape(taskId: string): Promise<{ worksiteId: string; hasChildren: boolean } | null> {
    const row = await this.prisma.worksiteTask.findFirst({ where: { id: taskId }, select: { worksiteId: true, _count: { select: { children: true } } } });
    return row ? { worksiteId: row.worksiteId, hasChildren: row._count.children > 0 } : null;
  }

  async saveBudget(organizationId: string, taskId: string, posts: Record<CostPost, number | null>, version: number, byId: string): Promise<'done' | 'changed'> {
    const amounts = Object.fromEntries(POSTS.map((post) => [post, posts[post] === null ? null : BigInt(posts[post])]));
    if (version === 0) {
      try {
        await this.prisma.taskBudget.create({ data: { organizationId, taskId, ...amounts, version: 1, updatedById: byId } });
        return 'done';
      } catch (error) {
        // Another one entered it first: its version is no longer 0.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          return 'changed';
        }
        throw error;
      }
    }
    const { count } = await this.prisma.taskBudget.updateMany({ where: { taskId, version }, data: { ...amounts, version: version + 1, updatedById: byId } });
    return count === 1 ? 'done' : 'changed';
  }
}
