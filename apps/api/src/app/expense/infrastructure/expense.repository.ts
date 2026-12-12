import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { ExpensePaidFrom, ExpenseType, IExpense, IExpenseEquipment } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient, type TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { EQUIPMENT_REFUSED, NewExpense, RecordedExpense, WORKER_REFUSED } from '../domain/expense';
import { ExpenseClientIdTakenException, ExpenseReceiptTakenException, InvalidExpenseException } from '../domain/expense.exceptions';
import { ExpenseFacts, ExpensePort } from '../domain/expense.port';

/** Every read takes its task's label along, an advance's worker's name, and the machine paid. */
const WITH_TASK = {
  task: { select: { label: true } },
  worker: { select: { name: true } },
  equipment: { select: { designation: true, fleetNumber: true } },
} satisfies Prisma.ExpenseInclude;

type Row = Prisma.ExpenseGetPayload<{ include: typeof WITH_TASK }>;

const day = (date: Date) => date.toISOString().slice(0, 10);

/** « Niveleuse · NIV-2 »: its designation, then its fleet number if it has one. */
const machineLabel = ({ designation, fleetNumber }: { designation: string; fleetNumber: string | null }) =>
  fleetNumber ? `${designation} · ${fleetNumber}` : designation;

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
    workerId: row.workerId,
    workerName: row.worker?.name ?? null,
    subcontractId: row.subcontractId,
    equipmentId: row.equipmentId,
    equipmentLabel: row.equipment && machineLabel(row.equipment),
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
    workerId: row.workerId,
    subcontractId: row.subcontractId,
    equipmentId: row.equipmentId,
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

/**
 * A foreign key that points at nothing any more: the row it names was removed
 * between the handler's check and the insert — a receipt purged, a task
 * deleted. Named by its constraint, however the driver reports it.
 */
function missing(error: unknown, constraint: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2003' &&
    String(error.meta?.constraint ?? error.meta?.field_name ?? '').includes(constraint)
  );
}

/**
 * The feed's line for an expense (docs/26 §2): its type and its task — never
 * an amount, a label, a supplier or a worker, and never an advance (pay).
 * Written in the transaction of the expense: one without the other never.
 */
async function tellFeed(
  tx: TenantTransaction,
  row: Row,
  kind: 'expense.recorded' | 'expense.cancelled',
  actorId: string | null,
  occurredAt: Date,
): Promise<void> {
  if (row.type === ExpenseType.ADVANCE) {
    return;
  }
  await ActivityLog.record(tx, row.organizationId, {
    worksiteId: row.worksiteId,
    kind,
    occurredAt,
    actorId,
    task: row.taskId && row.task ? { id: row.taskId, label: row.task.label } : null,
    subject: { id: row.id, label: null },
    params: { type: row.type as Exclude<ExpenseType, ExpenseType.ADVANCE> },
  });
}

@Injectable()
export class ExpenseRepository implements ExpensePort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async record(expense: NewExpense): Promise<IExpense> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.expense.create({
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
            workerId: expense.workerId,
            subcontractId: expense.subcontractId,
            equipmentId: expense.equipmentId,
            clientId: expense.clientId,
            recordedById: expense.recordedById,
            recordedByLabel: expense.recordedByLabel,
          },
          include: WITH_TASK,
        });
        await tellFeed(tx, created, 'expense.recorded', expense.recordedById, created.createdAt);
        return created;
      });
      return toExpense(row);
    } catch (error) {
      // A receipt is one expense's.
      if (clashOn(error, 'receipt_file_id', 'receiptFileId')) {
        throw new ExpenseReceiptTakenException();
      }
      // The key names an entry already — maybe another's, elsewhere: 409, and nothing more.
      if (clashOn(error, 'client_id', 'clientId')) {
        throw new ExpenseClientIdTakenException();
      }
      // Gone since it was checked: the same answer as a receipt or a task that never was.
      if (missing(error, 'fk_expenses_files')) {
        throw new InvalidExpenseException('receiptFileId', 'Not a receipt the caller sent to this worksite');
      }
      if (missing(error, 'fk_expenses_worksite_tasks')) {
        throw new InvalidExpenseException('taskId', 'Not a task of this worksite');
      }
      if (missing(error, 'fk_expenses_workers')) {
        throw new InvalidExpenseException('workerId', WORKER_REFUSED);
      }
      if (missing(error, 'fk_expenses_equipment')) {
        throw new InvalidExpenseException('equipmentId', EQUIPMENT_REFUSED);
      }
      // A contract gone, or never of this worksite: as an unknown id, never a 500.
      if (missing(error, 'fk_expenses_subcontracts')) {
        throw new ResourceNotFoundException('Subcontract', expense.subcontractId ?? '');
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

  async subcontractOnWorksite(subcontractId: string, worksiteId: string): Promise<boolean> {
    return (await this.prisma.subcontract.count({ where: { id: subcontractId, worksiteId } })) > 0;
  }

  async workerOnWorksite(workerId: string, worksiteId: string): Promise<boolean> {
    const found = await this.prisma.worker.count({
      where: {
        id: workerId,
        deletedAt: null,
        OR: [
          { worksiteWorkers: { some: { worksiteId } } },
          { taskWorkers: { some: { task: { worksiteId } } } },
          { timesheets: { some: { worksiteId } } },
        ],
      },
    });
    return found > 0;
  }

  async machinesOn(worksiteId: string, on: string, equipmentId?: string): Promise<IExpenseEquipment[]> {
    const date = new Date(`${on}T00:00:00Z`);
    const rows = await this.prisma.equipmentAssignment.findMany({
      where: { worksiteId, startDate: { lte: date }, endDate: { gte: date }, ...(equipmentId ? { equipmentId } : {}) },
      select: { equipment: { select: { id: true, designation: true, fleetNumber: true } } },
      orderBy: [{ equipment: { designation: 'asc' } }, { equipment: { fleetNumber: 'asc' } }, { equipmentId: 'asc' }],
    });
    return rows.map((row) => row.equipment);
  }

  async teamOf(worksiteId: string): Promise<{ id: string; name: string; qualification: string | null }[]> {
    return this.prisma.worker.findMany({
      where: {
        active: true,
        deletedAt: null,
        OR: [{ worksiteWorkers: { some: { worksiteId } } }, { taskWorkers: { some: { task: { worksiteId } } } }],
      },
      select: { id: true, name: true, qualification: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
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
    return this.prisma.$transaction(async (tx) => {
      // Only one not cancelled yet: two cancellations at once, one wins — and
      // only the winner tells the feed.
      const { count } = await tx.expense.updateMany({
        where: { id: expenseId, cancelledAt: null },
        data: { cancelledAt: at, cancelledById: cancelledBy.id, cancelledByLabel: cancelledBy.label, cancelReason: reason },
      });
      if (count === 0) {
        return null;
      }
      const row = await tx.expense.findFirst({ where: { id: expenseId }, include: WITH_TASK });
      if (!row) {
        return null;
      }
      await tellFeed(tx, row, 'expense.cancelled', cancelledBy.id, at);
      return toExpense(row);
    });
  }
}
