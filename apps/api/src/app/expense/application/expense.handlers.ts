import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { grantAllows, IExpense, IExpenseEquipment, IExpenseReceipt, IExpenseWorker, Permission, tellApart } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { isCalendarDay } from '../../journal/domain/journal-rules';
import { askedExpense, cancelReason, EQUIPMENT_REFUSED, NewExpense, sameExpense, WORKER_REFUSED } from '../domain/expense';
import {
  ExpenseAlreadyCancelledException,
  ExpenseClientIdTakenException,
  InvalidExpenseException,
} from '../domain/expense.exceptions';
import { EXPENSE_PORT, ExpensePort } from '../domain/expense.port';
import {
  CancelExpenseCommand,
  GetExpenseEquipmentQuery,
  GetExpenseReceiptQuery,
  GetExpensesQuery,
  GetExpenseWorkersQuery,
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

  async execute({ organizationId, worksiteId, userId, data, readsContracts }: RecordExpenseCommand): Promise<RecordedExpenseResult> {
    const replay = await this.replayOf(worksiteId, userId, data);
    if (replay) {
      return replay;
    }
    // The body's own rules first, then what the database holds: no answer about
    // one row may depend on another — the worker last of all.
    const recordedBy = await namedAuthor(this.accounts, userId);
    const expense = NewExpense.create({ id: randomUUID(), organizationId, worksiteId, recordedBy, data });
    if (data.taskId && !(await this.expenses.taskOnWorksite(data.taskId, worksiteId))) {
      throw new InvalidExpenseException('taskId', 'Not a task of this worksite');
    }
    // The photo was sent to this worksite, as a receipt, by the caller — not a plan, not
    // another site's file, not someone else's upload.
    if (data.receiptFileId) {
      const receipt = await this.files.findForWorksite(data.receiptFileId, worksiteId, 'expense_receipt', userId);
      if (!receipt) {
        throw new InvalidExpenseException('receiptFileId', 'Not a receipt the caller sent to this worksite');
      }
      if (!isReceiptType(receipt.contentType)) {
        throw new InvalidExpenseException('receiptFileId', 'A receipt is a photo or a PDF');
      }
    }
    // Only one ever on this worksite: any other id — another company's, one never here,
    // none at all — the same refusal, so that it tells nothing of who exists.
    if (expense.workerId && !(await this.expenses.workerOnWorksite(expense.workerId, worksiteId))) {
      throw new InvalidExpenseException('workerId', WORKER_REFUSED);
    }
    // The same of a machine: one the picker offers for that day, or the one refusal.
    if (expense.equipmentId && (await this.expenses.machinesOn(worksiteId, expense.spentOn, expense.equipmentId)).length === 0) {
      throw new InvalidExpenseException('equipmentId', EQUIPMENT_REFUSED);
    }
    // A contract of this worksite, read under purchase:read: any other — another company's,
    // another worksite's, one the caller may not read — the same 404, as an unknown id.
    if (expense.subcontractId && !(readsContracts && (await this.expenses.subcontractOnWorksite(expense.subcontractId, worksiteId)))) {
      throw new ResourceNotFoundException('Subcontract', expense.subcontractId);
    }
    try {
      return { expense: await this.expenses.record(expense), replayed: false };
    } catch (error) {
      // Sent twice at once: the other request recorded it first.
      const raced = await this.replayOf(worksiteId, userId, data);
      if (raced) {
        return raced;
      }
      throw error;
    }
  }

  /**
   * Only the caller's own entry on this worksite is a replay; any other use of
   * the key meets the unique index — 409.
   */
  private async replayOf(
    worksiteId: string,
    userId: string,
    data: RecordExpenseCommand['data'],
  ): Promise<RecordedExpenseResult | null> {
    if (!data.clientId) {
      return null;
    }
    const found = await this.expenses.findByClientId(data.clientId, worksiteId, userId);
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
    const said = cancelReason(reason);
    const cancelled = await this.expenses.cancel(expenseId, await namedAuthor(this.accounts, userId), said, new Date());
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

/** The picker of an advance: names, and the trade of two who have the same — who records an expense does not read the workers' files. */
@QueryHandler(GetExpenseWorkersQuery)
export class GetExpenseWorkersHandler implements IQueryHandler<GetExpenseWorkersQuery> {
  constructor(@Inject(EXPENSE_PORT) private readonly expenses: ExpensePort) {}

  async execute({ worksiteId }: GetExpenseWorkersQuery): Promise<IExpenseWorker[]> {
    const team = await this.expenses.teamOf(worksiteId);
    const apart = tellApart(team);
    return team.map(({ id, name }, index): IExpenseWorker => ({ id, name, ...apart[index] }));
  }
}

/** The picker of a machine: those the writing takes for that day — who records an expense may not read the fleet. */
@QueryHandler(GetExpenseEquipmentQuery)
export class GetExpenseEquipmentHandler implements IQueryHandler<GetExpenseEquipmentQuery> {
  constructor(@Inject(EXPENSE_PORT) private readonly expenses: ExpensePort) {}

  async execute({ worksiteId, on }: GetExpenseEquipmentQuery): Promise<IExpenseEquipment[]> {
    if (typeof on !== 'string' || !isCalendarDay(on)) {
      throw new InvalidExpenseException('on', 'Not a day of the calendar');
    }
    return this.expenses.machinesOn(worksiteId, on);
  }
}

@QueryHandler(GetMyExpensesQuery)
export class GetMyExpensesHandler implements IQueryHandler<GetMyExpensesQuery> {
  constructor(@Inject(EXPENSE_PORT) private readonly expenses: ExpensePort) {}

  execute({ worksiteId, userId }: GetMyExpensesQuery): Promise<IExpense[]> {
    return this.expenses.findMine(worksiteId, userId);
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
      // No receipt, or not the caller's to read: the same 404 as no expense at all.
      throw new ResourceNotFoundException('Expense', expenseId);
    }
    return link;
  }
}
