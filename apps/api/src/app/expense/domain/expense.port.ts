import { IExpense } from '@chantia/shared';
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
  /** The expense recorded under this key in the caller's company, with what it said. */
  /** The caller's own entry under that key, on that worksite; another's is not found. */
  findByClientId(clientId: string, worksiteId: string, recordedById: string): Promise<{ expense: IExpense; recorded: RecordedExpense } | null>;
  factsOf(expenseId: string): Promise<ExpenseFacts | null>;
  /** A live task of that worksite. */
  taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean>;
  /** Newest first, cancelled ones included. */
  listForWorksite(worksiteId: string): Promise<IExpense[]>;
  /** Newest first: what that one person entered on the worksite. */
  findMine(worksiteId: string, recordedById: string): Promise<IExpense[]>;
  /** Null when it was cancelled meanwhile. */
  cancel(expenseId: string, cancelledBy: { id: string; label: string }, reason: string, at: Date): Promise<IExpense | null>;
}

export const EXPENSE_PORT = Symbol('ExpensePort');
