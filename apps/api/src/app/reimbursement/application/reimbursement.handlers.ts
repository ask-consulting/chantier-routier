import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  ICancelReimbursement,
  IRecordReimbursement,
  IReimbursement,
  IReimbursementBalance,
  IReimbursementBalances,
  IReimbursementDetail,
  REIMBURSEMENT_EARLIEST_DAY,
  siteToday,
} from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { ACCOUNT_WORKERS, AccountWorkers } from '@shared/accounts/account-workers.port';
import { namedAuthor, UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { cancelReason } from '../../expense/domain/expense';
import {
  alreadyCancelled,
  balanceOf,
  clientIdTaken,
  invalid,
  isCalendarDay,
  monthClosed,
  notAWorker,
  OwnPocketExpense,
  overOwed,
  paidOnInFuture,
} from '../domain/reimbursement';
import { REIMBURSEMENT_PORT, ReimbursementPort } from '../domain/reimbursement.port';

export class GetReimbursementBalancesQuery {}
export class GetReimbursementBalanceQuery {
  constructor(readonly userId: string) {}
}
export class RecordReimbursementCommand {
  constructor(
    readonly organizationId: string,
    readonly by: string,
    readonly data: IRecordReimbursement,
  ) {}
}
export class CancelReimbursementCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly by: string,
    readonly data: ICancelReimbursement,
  ) {}
}

/** Everyone owed, or once owed, with their name now — or the one they entered their expenses under, their account gone. */
async function balances(
  port: ReimbursementPort,
  accounts: AccountDirectory,
  workers: AccountWorkers,
  userId?: string,
): Promise<{ balances: (IReimbursementBalance & { expenses: OwnPocketExpense[] })[]; unattributed: number; reimbursements: IReimbursement[] }> {
  const [expenses, people, reimbursements] = await Promise.all([port.ownPocket(userId), port.people(userId), port.reimbursements(userId)]);
  const ids = [...new Set([...people.map((one) => one.userId), ...reimbursements.map((one) => one.userId)])];
  const [names, links] = await Promise.all([accounts.activeNames(ids), workers.linkedWorkers(ids)]);
  const label = (id: string) => {
    const account = names.find((one) => one.id === id);
    return (account ? `${account.firstName} ${account.lastName}`.trim() : people.find((one) => one.userId === id)?.label) || UNNAMED_AUTHOR;
  };
  const list = ids.map((id) => {
    const theirs = expenses.filter((expense) => expense.userId === id);
    const paid = reimbursements.filter((one) => one.userId === id && one.cancelledAt === null).reduce((total, one) => total + one.amount, 0);
    return { userId: id, name: label(id), workerId: links.find((one) => one.id === id)?.workerId ?? null, ...balanceOf(theirs, paid), expenses: theirs };
  });
  return {
    balances: list.sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId)),
    unattributed: expenses.filter((expense) => expense.userId === null).reduce((total, expense) => total + expense.amount, 0),
    reimbursements,
  };
}

@QueryHandler(GetReimbursementBalancesQuery)
export class GetReimbursementBalancesHandler implements IQueryHandler<GetReimbursementBalancesQuery> {
  constructor(
    @Inject(REIMBURSEMENT_PORT) private readonly port: ReimbursementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
    @Inject(ACCOUNT_WORKERS) private readonly workers: AccountWorkers,
  ) {}

  async execute(): Promise<IReimbursementBalances> {
    const found = await balances(this.port, this.accounts, this.workers);
    return { balances: found.balances.map(({ expenses: _expenses, ...balance }) => balance), unattributed: found.unattributed };
  }
}

@QueryHandler(GetReimbursementBalanceQuery)
export class GetReimbursementBalanceHandler implements IQueryHandler<GetReimbursementBalanceQuery> {
  constructor(
    @Inject(REIMBURSEMENT_PORT) private readonly port: ReimbursementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
    @Inject(ACCOUNT_WORKERS) private readonly workers: AccountWorkers,
  ) {}

  async execute({ userId }: GetReimbursementBalanceQuery): Promise<IReimbursementDetail> {
    const found = await balances(this.port, this.accounts, this.workers, userId);
    const [person] = found.balances;
    if (!person) {
      throw new ResourceNotFoundException('Person', userId);
    }
    return {
      ...person,
      expenses: [...person.expenses]
        .sort((a, b) => a.spentOn.localeCompare(b.spentOn) || a.id.localeCompare(b.id))
        .map(({ id, spentOn, label, amount, worksiteName }) => ({ id, spentOn, label, amount, worksiteName })),
      reimbursements: found.reimbursements,
    };
  }
}

/** Paid back by hand or through the pay — part of what is owed, never more (docs/21, step E). */
@CommandHandler(RecordReimbursementCommand)
export class RecordReimbursementHandler implements ICommandHandler<RecordReimbursementCommand> {
  constructor(
    @Inject(REIMBURSEMENT_PORT) private readonly port: ReimbursementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
    @Inject(ACCOUNT_WORKERS) private readonly workers: AccountWorkers,
  ) {}

  async execute({ organizationId, by, data }: RecordReimbursementCommand): Promise<{ reimbursement: IReimbursement; replayed: boolean }> {
    if (!isCalendarDay(data.paidOn) || data.paidOn < REIMBURSEMENT_EARLIEST_DAY) {
      throw invalid('paidOn', `A day of the calendar, from ${REIMBURSEMENT_EARLIEST_DAY}`);
    }
    if (data.paidOn > siteToday(new Date())) {
      throw paidOnInFuture();
    }
    // Unknown, another company's, never owed anything: one answer.
    if ((await this.port.people(data.userId)).length === 0) {
      throw invalid('userId', 'No one owed anything by that id');
    }
    const [link] = data.via === 'payroll' ? await this.workers.linkedWorkers([data.userId]) : [];
    if (data.via === 'payroll' && !link) {
      throw notAWorker();
    }
    const outcome = await this.port.record({
      organizationId,
      userId: data.userId,
      amount: data.amount,
      paidOn: data.paidOn,
      via: data.via,
      workerId: link?.workerId ?? null,
      clientId: data.clientId,
      by: await namedAuthor(this.accounts, by),
    });
    if (outcome === 'overOwed') {
      throw overOwed();
    }
    if (outcome === 'monthClosed') {
      throw monthClosed();
    }
    if (outcome === 'clientIdTaken') {
      throw clientIdTaken();
    }
    return outcome;
  }
}

/** Never changed: cancelled, with a reason — then entered again if need be. */
@CommandHandler(CancelReimbursementCommand)
export class CancelReimbursementHandler implements ICommandHandler<CancelReimbursementCommand> {
  constructor(
    @Inject(REIMBURSEMENT_PORT) private readonly port: ReimbursementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, id, by, data }: CancelReimbursementCommand): Promise<IReimbursement> {
    const reason = cancelReason(data.reason);
    const outcome = await this.port.cancel(id, organizationId, await namedAuthor(this.accounts, by), reason, new Date());
    if (outcome === 'unknown') {
      throw new ResourceNotFoundException('Reimbursement', id);
    }
    if (outcome === 'alreadyCancelled') {
      throw alreadyCancelled();
    }
    if (outcome === 'monthClosed') {
      throw monthClosed();
    }
    return outcome;
  }
}

export const REIMBURSEMENT_HANDLERS = [
  GetReimbursementBalancesHandler,
  GetReimbursementBalanceHandler,
  RecordReimbursementHandler,
  CancelReimbursementHandler,
];
