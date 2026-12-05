import { Inject, Logger, UnauthorizedException } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IMeasurementStatement, UserRole } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { OfflineSignatureNotAllowedException, SignatureNotAllowedException } from '../domain/measurement.exceptions';
import { MEASUREMENT_PORT, MeasurementPort, Writer } from '../domain/measurement.port';
import {
  AdjustMeasurementLineCommand,
  CreateMeasurementStatementCommand,
  DeleteMeasurementStatementCommand,
  GetMeasurementStatementQuery,
  GetMeasurementStatementsQuery,
  RecordOfflineSignatureCommand,
  ResetMeasurementLineCommand,
  ReturnMeasurementStatementCommand,
  SignMeasurementStatementCommand,
  SubmitMeasurementStatementCommand,
} from './measurement.messages';

const clean = (text: string): string => text.trim();

/** The label of an author whose account shows no name. */
export const UNNAMED_AUTHOR = 'Compte sans nom';

/**
 * The author as the statement keeps it: the name the company sees of the
 * account (identity's `visibleIdentity`), never its email — the engineer,
 * an outside party, reads it. No name to show: a neutral label, still never
 * the email. An account no longer active writes nothing.
 */
async function named(accounts: AccountDirectory, id: string): Promise<Writer> {
  const [account] = await accounts.activeNames([id]);
  if (!account) {
    throw new UnauthorizedException('Account disabled');
  }
  return { id, label: `${account.firstName} ${account.lastName}`.trim() || UNNAMED_AUTHOR };
}

@QueryHandler(GetMeasurementStatementsQuery)
export class GetMeasurementStatementsHandler implements IQueryHandler<GetMeasurementStatementsQuery> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  execute({ worksiteId }: GetMeasurementStatementsQuery): Promise<IMeasurementStatement[]> {
    return this.statements.list(worksiteId);
  }
}

/**
 * One statement with its lines: the number, label and unit of the items it
 * keeps — and only those, never the rest of the schedule nor a price. A
 * caller with `measurement:read` alone reads them here, not through
 * `contract:read` (docs/09, the exception to the linear view's rule).
 */
@QueryHandler(GetMeasurementStatementQuery)
export class GetMeasurementStatementHandler implements IQueryHandler<GetMeasurementStatementQuery> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  async execute({ id }: GetMeasurementStatementQuery): Promise<IMeasurementStatement> {
    const statement = await this.statements.find(id);
    if (!statement) {
      throw new ResourceNotFoundException('MeasurementStatement', id);
    }
    return statement;
  }
}

@CommandHandler(CreateMeasurementStatementCommand)
export class CreateMeasurementStatementHandler implements ICommandHandler<CreateMeasurementStatementCommand> {
  constructor(
    @Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, worksiteId, periodEnd, writer }: CreateMeasurementStatementCommand): Promise<IMeasurementStatement> {
    return this.statements.create(organizationId, worksiteId, periodEnd, await named(this.accounts, writer.id));
  }
}

@CommandHandler(AdjustMeasurementLineCommand)
export class AdjustMeasurementLineHandler implements ICommandHandler<AdjustMeasurementLineCommand> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  execute({ organizationId, id, contractItemId, data }: AdjustMeasurementLineCommand): Promise<IMeasurementStatement> {
    const note = data.note == null || clean(data.note) === '' ? null : clean(data.note);
    return this.statements.adjustLine(organizationId, id, contractItemId, { version: data.version, quantity: data.quantity, note });
  }
}

@CommandHandler(ResetMeasurementLineCommand)
export class ResetMeasurementLineHandler implements ICommandHandler<ResetMeasurementLineCommand> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  execute({ organizationId, id, contractItemId, version }: ResetMeasurementLineCommand): Promise<IMeasurementStatement> {
    return this.statements.resetLine(organizationId, id, contractItemId, version);
  }
}

@CommandHandler(DeleteMeasurementStatementCommand)
export class DeleteMeasurementStatementHandler implements ICommandHandler<DeleteMeasurementStatementCommand> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  execute({ organizationId, id, version }: DeleteMeasurementStatementCommand): Promise<void> {
    return this.statements.deleteDraft(organizationId, id, version);
  }
}

@CommandHandler(SubmitMeasurementStatementCommand)
export class SubmitMeasurementStatementHandler implements ICommandHandler<SubmitMeasurementStatementCommand> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  execute({ organizationId, id, version }: SubmitMeasurementStatementCommand): Promise<IMeasurementStatement> {
    return this.statements.submit(organizationId, id, version);
  }
}

@CommandHandler(ReturnMeasurementStatementCommand)
export class ReturnMeasurementStatementHandler implements ICommandHandler<ReturnMeasurementStatementCommand> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  execute({ organizationId, id, version, reason }: ReturnMeasurementStatementCommand): Promise<IMeasurementStatement> {
    return this.statements.takeBack(organizationId, id, version, clean(reason));
  }
}

/**
 * The engineer's signature, for the client. Never the company's staff: a
 * statement its own people signed would not be agreed by anyone — so staff
 * are refused whatever a profile gives them. The engineer's own account
 * signs from the outside-party release on; until then, nobody signs here.
 */
@CommandHandler(SignMeasurementStatementCommand)
export class SignMeasurementStatementHandler implements ICommandHandler<SignMeasurementStatementCommand> {
  execute(_command: SignMeasurementStatementCommand): Promise<IMeasurementStatement> {
    return Promise.reject(new SignatureNotAllowedException());
  }
}

/**
 * A signature given outside Chantia — on paper — recorded by an
 * administrator of the company, with the signer's name and why. Shown as
 * such, never as the engineer's own; logged.
 */
@CommandHandler(RecordOfflineSignatureCommand)
export class RecordOfflineSignatureHandler implements ICommandHandler<RecordOfflineSignatureCommand> {
  private readonly logger = new Logger('MeasurementSignature');

  constructor(
    @Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, id, version, recorder, data }: RecordOfflineSignatureCommand): Promise<IMeasurementStatement> {
    if (recorder.external || recorder.role !== UserRole.ADMIN) {
      throw new OfflineSignatureNotAllowedException();
    }
    const signed = await this.statements.signOffline(organizationId, id, version, await named(this.accounts, recorder.id), {
      signerName: clean(data.signerName),
      reason: clean(data.reason),
    });
    this.logger.log(
      `offline signature recorded: organization=${organizationId} worksite=${signed.worksiteId} statement=${signed.id} number=${signed.number} by=${recorder.id}`,
    );
    return signed;
  }
}
