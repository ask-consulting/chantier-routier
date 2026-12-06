import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ExpensePaidFrom, ExpenseType, IExpense } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewExpense, RecordedExpense } from '../domain/expense';
import { ExpenseClientIdTakenException, InvalidExpenseException } from '../domain/expense.exceptions';
import { ExpenseFacts, ExpensePort } from '../domain/expense.port';

/** Every read takes its task's label along. */
const WITH_TASK = { task: { select: { label: true } } } satisfies Prisma.ExpenseInclude;

type Row = Prisma.ExpenseGetPayload<{ include: typeof WITH_TASK }>;

const day = (date: Date) => date.toISOString().slice(0, 10);

export function toExpense(row: Row): IExpense {
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    type: row.type as ExpenseType,
    amount: Number(row.amount),
    spentOn: day(row.date),
    label: row.label,
    supplier: row.supplier,
    paidFrom: row.paidFrom as ExpensePaidFrom,
    taskId: row.taskId,
    taskLabel: row.task?.label ?? null,
    hasReceipt: row.receiptFileId !== null,
    recordedById: row.recordedById,
    recordedByLabel: row.recordedByLabel,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelledByLabel: row.cancelledByLabel,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
  };
}

function recordedOf(row: Row): RecordedExpense {
  return {
    worksiteId: row.worksiteId,
    type: row.type,
    amount: Number(row.amount),
    spentOn: day(row.date),
    label: row.label,
    supplier: row.supplier,
    paidFrom: row.paidFrom,
    taskId: row.taskId,
    receiptFileId: row.receiptFileId,
  };
}

/** A unique violation on this column — named or by its fields, depending on how the driver reports it. */
function clashOn(error: unknown, column: string, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return Array.isArray(target) ? target.includes(column) || target.includes(field) : String(target).includes(column);
}

@Injectable()
export class ExpenseRepository implements ExpensePort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async record(expense: NewExpense): Promise<IExpense> {
    try {
      const row = await this.prisma.expense.create({
        data: {
          id: expense.id,
          organizationId: expense.organizationId,
          worksiteId: expense.worksiteId,
          type: expense.type,
          amount: BigInt(expense.amount),
          date: new Date(`${expense.spentOn}T00:00:00Z`),
          label: expense.label,
          supplier: expense.supplier,
          paidFrom: expense.paidFrom,
          taskId: expense.taskId,
          receiptFileId: expense.receiptFileId,
          clientId: expense.clientId,
          recordedById: expense.recordedById,
          recordedByLabel: expense.recordedByLabel,
        },
        include: WITH_TASK,
      });
      return toExpense(row);
    } catch (error) {
      // A receipt is one expense's.
      if (clashOn(error, 'receipt_file_id', 'receiptFileId')) {
        throw new InvalidExpenseException('receiptFileId', 'This receipt is already another expense’s');
      }
      // The key names an entry already — maybe another's, elsewhere: 409, and nothing more.
      if (clashOn(error, 'client_id', 'clientId')) {
        throw new ExpenseClientIdTakenException();
      }
      throw error;
    }
  }

  async findByClientId(
    clientId: string,
    worksiteId: string,
    recordedById: string,
  ): Promise<{ expense: IExpense; recorded: RecordedExpense } | null> {
    const row = await this.prisma.expense.findFirst({ where: { clientId, worksiteId, recordedById }, include: WITH_TASK });
    return row && { expense: toExpense(row), recorded: recordedOf(row) };
  }

  async factsOf(expenseId: string): Promise<ExpenseFacts | null> {
    return this.prisma.expense.findFirst({
      where: { id: expenseId, worksite: { deletedAt: null } },
      select: { worksiteId: true, recordedById: true, receiptFileId: true, cancelledAt: true },
    });
  }

  async taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean> {
    return (await this.prisma.worksiteTask.count({ where: { id: taskId, worksiteId } })) > 0;
  }

  async listForWorksite(worksiteId: string): Promise<IExpense[]> {
    return this.newestFirst({ worksiteId });
  }

  async findMine(worksiteId: string, recordedById: string): Promise<IExpense[]> {
    return this.newestFirst({ worksiteId, recordedById });
  }

  private async newestFirst(where: Prisma.ExpenseWhereInput): Promise<IExpense[]> {
    const rows = await this.prisma.expense.findMany({ where, include: WITH_TASK, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] });
    return rows.map(toExpense);
  }

  async cancel(expenseId: string, cancelledBy: { id: string; label: string }, reason: string, at: Date): Promise<IExpense | null> {
    // Only one not cancelled yet: two cancellations at once, one wins.
    const { count } = await this.prisma.expense.updateMany({
      where: { id: expenseId, cancelledAt: null },
      data: { cancelledAt: at, cancelledById: cancelledBy.id, cancelledByLabel: cancelledBy.label, cancelReason: reason },
    });
    if (count === 0) {
      return null;
    }
    const row = await this.prisma.expense.findFirst({ where: { id: expenseId }, include: WITH_TASK });
    return row && toExpense(row);
  }
}
