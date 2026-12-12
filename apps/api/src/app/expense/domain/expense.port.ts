import { IExpense, IExpenseEquipment } from '@chantia/shared';
import { NewExpense, RecordedExpense } from './expense';

/** What the receipt's route and the cancellation read of an expense. */
export interface ExpenseFacts {
  worksiteId: string;
  recordedById: string | null;
  receiptFileId: string | null;
  cancelledAt: Date | null;
}

/** Expenses, scoped to the caller's company by the tenant filter (docs/09). */
export interface ExpensePort {
  record(expense: NewExpense): Promise<IExpense>;
  /** The caller's own entry under that key, on that worksite; another's is not found. */
  findByClientId(clientId: string, worksiteId: string, recordedById: string): Promise<{ expense: IExpense; recorded: RecordedExpense } | null>;
  factsOf(expenseId: string): Promise<ExpenseFacts | null>;
  /** A live task of that worksite. */
  taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean>;
  /**
   * A worker of the caller's company, not deleted, ever on that worksite:
   * attached to it or to one of its tasks, or with a day on it — active or not.
   */
  workerOnWorksite(workerId: string, worksiteId: string): Promise<boolean>;
  /** A contract of this worksite, in the caller's company. */
  subcontractOnWorksite(subcontractId: string, worksiteId: string): Promise<boolean>;
  /**
   * The machines assigned to that worksite on that day (`YYYY-MM-DD`, both ends
   * of an assignment included), by designation then fleet number — one since
   * out of the fleet too: its bill may come after it. `equipmentId`: that one only.
   */
  machinesOn(worksiteId: string, day: string, equipmentId?: string): Promise<IExpenseEquipment[]>;
  /** The active workers of the worksite's team — attached to it or to one of its tasks — by name, with the trade on their file. */
  teamOf(worksiteId: string): Promise<{ id: string; name: string; qualification: string | null }[]>;
  /** Newest first, cancelled ones included. */
  listForWorksite(worksiteId: string): Promise<IExpense[]>;
  /** Newest first: what that one person entered on the worksite. */
  findMine(worksiteId: string, recordedById: string): Promise<IExpense[]>;
  /** Null when it was cancelled meanwhile. */
  cancel(expenseId: string, cancelledBy: { id: string; label: string }, reason: string, at: Date): Promise<IExpense | null>;
}

export const EXPENSE_PORT = Symbol('ExpensePort');
