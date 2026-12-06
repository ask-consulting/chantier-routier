import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { grantAllows, IExpense, IExpenseReceipt, Permission } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { askedExpense, NewExpense, sameExpense } from '../domain/expense';
import {
  ExpenseAlreadyCancelledException,
  ExpenseClientIdTakenException,
  InvalidExpenseException,
  NoExpenseReceiptException,
} from '../domain/expense.exceptions';
import { EXPENSE_PORT, ExpensePort } from '../domain/expense.port';
import {
  CancelExpenseCommand,
  GetExpenseReceiptQuery,
  GetExpensesQuery,
  GetMyExpensesQuery,
  RecordExpenseCommand,
} from './expense.messages';

/** What a receipt's file may be: an image, or a PDF. */
export function isReceiptType(contentType: string): boolean {
  return contentType.startsWith('image/') || contentType === 'application/pdf';
}

/** The expense, and whether it was already there under its key — 200 then, rather than 201. */
export interface RecordedExpenseResult {
  expense: IExpense;
  replayed: boolean;
}

/**
 * An expense paid on the worksite. Under a key already used: the same entry
 * again is the one recorded — the phone missed the answer — and another entry
 * is refused, so that it never believes something recorded that is not.
 */
@CommandHandler(RecordExpenseCommand)
export class RecordExpenseHandler implements ICommandHandler<RecordExpenseCommand> {
  constructor(
    @Inject(EXPENSE_PORT) private readonly expenses: ExpensePort,
    @Inject(FILE_STORE) private readonly files: FileStore,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, worksiteId, userId, data }: RecordExpenseCommand): Promise<RecordedExpenseResult> {
    const replay = await this.replayOf(worksiteId, data);
    if (replay) {
      return replay;
    }
    if (data.taskId && !(await this.expenses.taskOnWorksite(data.taskId, worksiteId))) {
      throw new InvalidExpenseException('taskId', 'Not a task of this worksite');
    }
    // The photo was sent to this worksite, as a receipt — not a plan, not another site's file.
    if (data.receiptFileId) {
      const receipt = await this.files.findForWorksite(data.receiptFileId, worksiteId, 'expense_receipt');
      if (!receipt) {
        throw new InvalidExpenseException('receiptFileId', 'Not a receipt sent to this worksite');
      }
      if (!isReceiptType(receipt.contentType)) {
        throw new InvalidExpenseException('receiptFileId', 'A receipt is a photo or a PDF');
      }
    }
    const recordedBy = await namedAuthor(this.accounts, userId);
    const expense = NewExpense.create({ id: randomUUID(), organizationId, worksiteId, recordedBy, data });
    try {
      return { expense: await this.expenses.record(expense), replayed: false };
    } catch (error) {
      // Sent twice at once: the other request recorded it first.
      const raced = await this.replayOf(worksiteId, data);
      if (raced) {
        return raced;
      }
      throw error;
    }
  }

  private async replayOf(worksiteId: string, data: RecordExpenseCommand['data']): Promise<RecordedExpenseResult | null> {
    if (!data.clientId) {
      return null;
    }
    const found = await this.expenses.findByClientId(data.clientId);
    if (!found) {
      return null;
    }
    if (!sameExpense(found.recorded, askedExpense(worksiteId, data))) {
      throw new ExpenseClientIdTakenException();
    }
    return { expense: found.expense, replayed: true };
  }
}

/** Never deleted nor edited: cancelled, with a reason that stays, and out of the costs. */
@CommandHandler(CancelExpenseCommand)
export class CancelExpenseHandler implements ICommandHandler<CancelExpenseCommand> {
  constructor(
    @Inject(EXPENSE_PORT) private readonly expenses: ExpensePort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ expenseId, userId, reason }: CancelExpenseCommand): Promise<IExpense> {
    const facts = await this.expenses.factsOf(expenseId);
    if (!facts) {
      throw new ResourceNotFoundException('Expense', expenseId);
    }
    if (facts.cancelledAt) {
      throw new ExpenseAlreadyCancelledException();
    }
    const cancelled = await this.expenses.cancel(expenseId, await namedAuthor(this.accounts, userId), reason.trim(), new Date());
    if (!cancelled) {
      // Cancelled by someone else between the two reads.
      throw new ExpenseAlreadyCancelledException();
    }
    return cancelled;
  }
}

@QueryHandler(GetExpensesQuery)
export class GetExpensesHandler implements IQueryHandler<GetExpensesQuery> {
  constructor(@Inject(EXPENSE_PORT) private readonly expenses: ExpensePort) {}

  execute({ worksiteId }: GetExpensesQuery): Promise<IExpense[]> {
    return this.expenses.listForWorksite(worksiteId);
  }
}

@QueryHandler(GetMyExpensesQuery)
export class GetMyExpensesHandler implements IQueryHandler<GetMyExpensesQuery> {
  constructor(@Inject(EXPENSE_PORT) private readonly expenses: ExpensePort) {}

  execute({ worksiteId, userId }: GetMyExpensesQuery): Promise<IExpense[]> {
    return this.expenses.listForWorksite(worksiteId, userId);
  }
}

/**
 * The receipt, for whoever reads the worksite's expenses, or entered this one.
 * Anyone else is answered as if there were none: the receipt shows an amount.
 */
@QueryHandler(GetExpenseReceiptQuery)
export class GetExpenseReceiptHandler implements IQueryHandler<GetExpenseReceiptQuery> {
  constructor(
    @Inject(EXPENSE_PORT) private readonly expenses: ExpensePort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  async execute({ expenseId, userId, grant }: GetExpenseReceiptQuery): Promise<IExpenseReceipt> {
    const facts = await this.expenses.factsOf(expenseId);
    const allowed =
      facts !== null && (grantAllows(grant, Permission.EXPENSE_READ, facts.worksiteId) || facts.recordedById === userId);
    const link =
      allowed && facts.receiptFileId ? await this.files.signedLink(facts.receiptFileId, facts.worksiteId, 'expense_receipt') : null;
    if (!link) {
      throw new NoExpenseReceiptException();
    }
    return link;
  }
}
