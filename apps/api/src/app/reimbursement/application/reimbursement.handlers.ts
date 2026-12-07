import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ICancelReimbursement, IRecordReimbursement, IReimbursement, REIMBURSEMENT_EARLIEST_DAY, siteToday } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { ACCOUNT_WORKERS, AccountWorkers } from '@shared/accounts/account-workers.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { cancelReason } from '../../expense/domain/expense';
import {
  alreadyCancelled,
  clientIdTaken,
  invalid,
  isCalendarDay,
  monthClosed,
  notAWorker,
  overOwed,
  paidOnInFuture,
} from '../domain/reimbursement';
import { REIMBURSEMENT_PORT, ReimbursementPort } from '../domain/reimbursement.port';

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

export const REIMBURSEMENT_HANDLERS = [RecordReimbursementHandler, CancelReimbursementHandler];
