import { Inject, Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ExternalRole, forOutsideParty, IMeasurementStatement, UserRole, visibleStatuses } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  MeasurementReturnNotAllowedException,
  OfflineSignatureNotAllowedException,
  SignatureNotAllowedException,
} from '../domain/measurement.exceptions';
import { MEASUREMENT_PORT, MeasurementPort } from '../domain/measurement.port';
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
  type Signer,
  SubmitMeasurementStatementCommand,
} from './measurement.messages';

const clean = (text: string): string => text.trim();

/** The engineer, for the client: an outside party's account in the engineer's role — never the company's staff. */
const isEngineer = (caller: Signer): boolean => caller.external && caller.externalRole === ExternalRole.ENGINEER;

@QueryHandler(GetMeasurementStatementsQuery)
export class GetMeasurementStatementsHandler implements IQueryHandler<GetMeasurementStatementsQuery> {
  constructor(@Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort) {}

  async execute({ worksiteId, external }: GetMeasurementStatementsQuery): Promise<IMeasurementStatement[]> {
    const statements = await this.statements.list(worksiteId, visibleStatuses(external));
    return external ? statements.map(forOutsideParty) : statements;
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

  async execute({ id, external }: GetMeasurementStatementQuery): Promise<IMeasurementStatement> {
    const statement = await this.statements.find(id, visibleStatuses(external));
    if (!statement) {
      throw new ResourceNotFoundException('MeasurementStatement', id);
    }
    return external ? forOutsideParty(statement) : statement;
  }
}

@CommandHandler(CreateMeasurementStatementCommand)
export class CreateMeasurementStatementHandler implements ICommandHandler<CreateMeasurementStatementCommand> {
  constructor(
    @Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, worksiteId, periodEnd, writer }: CreateMeasurementStatementCommand): Promise<IMeasurementStatement> {
    return this.statements.create(organizationId, worksiteId, periodEnd, await namedAuthor(this.accounts, writer.id));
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

/**
 * Back to draft, named: the company's staff take it back, the engineer
 * refuses it. Neither goes the other's way — an outside party is never the
 * company, and the company never speaks for the engineer.
 */
@CommandHandler(ReturnMeasurementStatementCommand)
export class ReturnMeasurementStatementHandler implements ICommandHandler<ReturnMeasurementStatementCommand> {
  constructor(
    @Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, id, version, reason, returner, by }: ReturnMeasurementStatementCommand): Promise<IMeasurementStatement> {
    const byEngineer = by === 'engineer';
    if (byEngineer ? !isEngineer(returner) : returner.external) {
      throw new MeasurementReturnNotAllowedException();
    }
    const back = await this.statements.takeBack(organizationId, id, version, {
      reason: clean(reason),
      returner: await namedAuthor(this.accounts, returner.id),
      byEngineer,
    });
    return byEngineer ? forOutsideParty(back) : back;
  }
}

/**
 * The engineer's signature, for the client: an outside party's own account
 * in the engineer's role, holding measurement:sign on this worksite (the
 * route's guard). Never the company's staff: a statement its own people
 * signed would not be agreed by anyone — so staff are refused whatever a
 * profile gives them, and so is any other outside role.
 */
@CommandHandler(SignMeasurementStatementCommand)
export class SignMeasurementStatementHandler implements ICommandHandler<SignMeasurementStatementCommand> {
  private readonly logger = new Logger('MeasurementSignature');

  constructor(
    @Inject(MEASUREMENT_PORT) private readonly statements: MeasurementPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, id, version, signer }: SignMeasurementStatementCommand): Promise<IMeasurementStatement> {
    if (!isEngineer(signer)) {
      throw new SignatureNotAllowedException();
    }
    const signed = await this.statements.signExternal(organizationId, id, version, await namedAuthor(this.accounts, signer.id));
    this.logger.log(
      `signed by the engineer: organization=${organizationId} worksite=${signed.worksiteId} statement=${signed.id} number=${signed.number} by=${signer.id}`,
    );
    return forOutsideParty(signed);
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
    const signed = await this.statements.signOffline(organizationId, id, version, await namedAuthor(this.accounts, recorder.id), {
      signerName: clean(data.signerName),
      reason: clean(data.reason),
    });
    this.logger.log(
      `offline signature recorded: organization=${organizationId} worksite=${signed.worksiteId} statement=${signed.id} number=${signed.number} by=${recorder.id}`,
    );
    return signed;
  }
}
