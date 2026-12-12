import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { CostPost, EquipmentCostInput, ExpenseType, isPriced, PayMode, WorksiteFinanceInputs, WorksiteStatus } from '@chantia/shared';
import { COUNTED_EXPENSES, SubcontractCostRow, subcontractCosts } from '@shared/infrastructure/subcontract-costs/subcontract-costs';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { CostFinancesPort } from '../domain/cost-finances.port';

const day = (value: Date): string => value.toISOString().slice(0, 10);
const POSTS = Object.values(CostPost);

/** Rows split by the worksite they are of. */
function byWorksite<T>(rows: readonly T[], worksiteOf: (row: T) => string): Map<string, T[]> {
  const split = new Map<string, T[]>();
  for (const row of rows) {
    const list = split.get(worksiteOf(row)) ?? [];
    list.push(row);
    split.set(worksiteOf(row), list);
  }
  return split;
}

@Injectable()
export class CostFinancesRepository implements CostFinancesPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async inputs(worksiteId: string): Promise<Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'>> {
    await this.prisma.worksite.findFirstOrThrow({ where: { id: worksiteId }, select: { id: true } });
    return (await this.inputsOf([worksiteId])).get(worksiteId)!;
  }

  /** The same, for several worksites: one read per source, whatever their number (docs/20, question 9). */
  async inputsOf(worksiteIds: readonly string[]): Promise<Map<string, Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'>>> {
    const worksiteId = { in: [...worksiteIds] };
    const [worksites, timesheets, expenses, purchases, openLines, assignments, items, done, budgets, subcontracts] = await Promise.all([
      this.prisma.worksite.findMany({ where: { id: worksiteId }, select: { id: true, totalBudget: true, status: true } }),
      // The rate frozen on each day, never today's.
      this.prisma.timesheet.findMany({ where: { worksiteId }, select: { worksiteId: true, present: true, hoursWorked: true, payMode: true, rate: true, taskId: true } }),
      // A cancelled expense stays, with its reason, and costs nothing.
      this.prisma.expense.findMany({ where: { worksiteId, ...COUNTED_EXPENSES }, select: { worksiteId: true, type: true, amount: true, taskId: true } }),
      this.prisma.deliveryLine.findMany({
        where: { delivery: { worksiteId } },
        select: { quantity: true, delivery: { select: { worksiteId: true } }, orderLine: { select: { unitPrice: true } } },
      }),
      // What an order still commits: only one neither cancelled nor closed.
      this.prisma.purchaseOrderLine.findMany({
        where: { purchaseOrder: { worksiteId, cancelledAt: null, closedAt: null } },
        select: { quantity: true, unitPrice: true, purchaseOrder: { select: { worksiteId: true } }, deliveryLines: { select: { quantity: true } } },
      }),
      this.prisma.equipmentAssignment.findMany({
        where: { worksiteId },
        select: { worksiteId: true, pricing: true, startDate: true, endDate: true, cost: true, taskLinks: { select: { worksiteTaskId: true } } },
      }),
      // The schedule's items only: a task's own quantity (origin `task`, docs/27) is never earned.
      this.prisma.contractItem.findMany({ where: { worksiteId, deletedAt: null, origin: { not: 'task' } }, select: { id: true, worksiteId: true, contractQuantity: true, unitPrice: true } }),
      // Each entry holds its quantity as corrected: the sum is what was done.
      this.prisma.quantityEntry.findMany({ where: { worksiteId, share: { contractItem: { origin: { not: 'task' } } } }, select: { quantity: true, share: { select: { contractItemId: true } } } }),
      this.prisma.taskBudget.findMany({ where: { task: { worksiteId } }, include: { task: { select: { worksiteId: true } } } }),
      subcontractCosts(this.prisma, worksiteIds),
    ]);
    const doneByItem = new Map<string, number>();
    for (const entry of done) {
      const item = entry.share.contractItemId;
      doneByItem.set(item, (doneByItem.get(item) ?? 0) + entry.quantity.toNumber());
    }
    // Each source split by worksite once: never a pass over all of them per worksite.
    const of = {
      timesheets: byWorksite(timesheets, (row) => row.worksiteId),
      expenses: byWorksite(expenses, (row) => row.worksiteId),
      purchases: byWorksite(purchases, (row) => row.delivery.worksiteId),
      openLines: byWorksite(openLines, (line) => line.purchaseOrder.worksiteId),
      assignments: byWorksite(assignments, (row) => row.worksiteId),
      items: byWorksite(items, (item) => item.worksiteId),
      budgets: byWorksite(budgets, (row) => row.task.worksiteId),
      subcontracts: byWorksite(subcontracts, (row) => row.worksiteId),
    };
    return new Map(
      worksites.map((worksite) => {
        const id = worksite.id;
        return [
          id,
          this.assemble(
            worksite,
            of.timesheets.get(id) ?? [],
            of.expenses.get(id) ?? [],
            of.purchases.get(id) ?? [],
            of.openLines.get(id) ?? [],
            of.assignments.get(id) ?? [],
            of.items.get(id) ?? [],
            of.budgets.get(id) ?? [],
            of.subcontracts.get(id) ?? [],
            doneByItem,
          ),
        ];
      }),
    );
  }

  async worksitesInProgress(within: 'all' | readonly string[]): Promise<{ id: string; code: string; name: string }[]> {
    return this.prisma.worksite.findMany({
      where: { status: 'in_progress', deletedAt: null, ...(within === 'all' ? {} : { id: { in: [...within] } }) },
      select: { id: true, code: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  private assemble(
    worksite: { id: string; totalBudget: bigint | null; status: string },
    timesheets: { present: boolean; hoursWorked: Prisma.Decimal; payMode: string | null; rate: bigint | null; taskId: string | null }[],
    expenses: { type: string; amount: bigint; taskId: string | null }[],
    purchases: { quantity: Prisma.Decimal; orderLine: { unitPrice: bigint } }[],
    openLines: { quantity: Prisma.Decimal; unitPrice: bigint; deliveryLines: { quantity: Prisma.Decimal }[] }[],
    assignments: { pricing: Prisma.JsonValue; startDate: Date; endDate: Date; cost: bigint; taskLinks: { worksiteTaskId: string }[] }[],
    items: { id: string; contractQuantity: Prisma.Decimal; unitPrice: bigint }[],
    budgets: ({ taskId: string; version: number } & Record<CostPost, bigint | null>)[],
    subcontracts: SubcontractCostRow[],
    doneByItem: Map<string, number>,
  ): Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'> {
    return {
      worksiteId: worksite.id,
      totalBudget: worksite.totalBudget === null ? null : Number(worksite.totalBudget),
      timesheets: timesheets.map((row) => ({
        present: row.present,
        hours: row.hoursWorked.toNumber(),
        payMode: row.payMode as PayMode | null,
        rate: row.rate === null ? null : Number(row.rate),
        taskId: row.taskId,
      })),
      expenses: expenses.map((row) => ({ type: row.type as ExpenseType, amount: Number(row.amount), taskId: row.taskId })),
      subcontracts: subcontracts.map(({ amount, certified, taskIds }) => ({ amount, certified, taskIds })),
      completed: worksite.status === WorksiteStatus.COMPLETED,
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
