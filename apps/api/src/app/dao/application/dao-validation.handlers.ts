import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { duplicateItemNumbers, grantAllowsCompanyWide, IDaoImportValidated, IDaoProposal, IValidateDaoImport, Permission } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { UnknownWorksiteClientException } from '../../worksite/domain/exceptions/worksite.exceptions';
import {
  DaoImportAlreadyValidatedException,
  DaoImportDuplicateNumberException,
  DaoImportForbiddenException,
  DaoImportNotReadyException,
  DaoImportPricesNeedBudgetException,
  DaoImportRequestIdTakenException,
  DaoWorksiteCodeTakenException,
} from '../domain/dao-import.exceptions';
import { DAO_IMPORT_PORT, DaoImportPort, DaoValidationOutcome } from '../domain/dao-import.port';
import { DaoValidationRefusal, holdsPrices, validationDigest, validationPlan, validationVerdict } from '../domain/dao-validation';
import { authorFilter, DaoCaller, maySend } from './dao-import.handlers';

export class ValidateDaoImportCommand {
  constructor(
    readonly caller: DaoCaller,
    readonly id: string,
    readonly body: IValidateDaoImport,
  ) {}
}

/** A refusal said as its exception. */
function refused(why: DaoValidationRefusal | 'codeTaken' | 'unknownClient', clientId: string | null): Error {
  switch (why) {
    case 'alreadyValidated':
      return new DaoImportAlreadyValidatedException();
    case 'requestIdTaken':
      return new DaoImportRequestIdTakenException();
    case 'notReady':
      return new DaoImportNotReadyException();
    case 'stale':
      return new StaleEditException('draft', 'version');
    case 'codeTaken':
      return new DaoWorksiteCodeTakenException();
    case 'unknownClient':
      return new UnknownWorksiteClientException(clientId ?? '');
  }
}

@CommandHandler(ValidateDaoImportCommand)
export class ValidateDaoImportHandler implements ICommandHandler<ValidateDaoImportCommand> {
  constructor(@Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort) {}

  /**
   * The worksite made from the draft (docs/29). 403 without the right to make
   * a worksite, or with prices unseen; 404 out of reach; 409 validated, by
   * another key or body, not ready, changed meanwhile, a line number twice or
   * a code taken — in that order. The same key and body again: the same worksite.
   */
  async execute({ caller, id, body }: ValidateDaoImportCommand): Promise<IDaoImportValidated> {
    if (!maySend(caller.grant)) {
      throw new DaoImportForbiddenException();
    }
    const filter = authorFilter(caller);
    const record = await this.drafts.find(id, filter);
    if (!record) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    const clientId = body.clientId ?? null;
    const asked = { requestId: body.requestId, digest: validationDigest(body), version: body.version };
    // Checked here on what was read, then again under the draft's lock: the proposal read is the version's.
    const verdict = validationVerdict(record, asked);
    if ('replay' in verdict) {
      return { worksiteId: verdict.replay };
    }
    if ('refused' in verdict) {
      throw refused(verdict.refused, clientId);
    }
    const proposal = record.proposal as IDaoProposal;
    if (holdsPrices(proposal) && !grantAllowsCompanyWide(caller.grant, Permission.BUDGET_READ)) {
      throw new DaoImportPricesNeedBudgetException();
    }
    const twice = [...duplicateItemNumbers(proposal.items).values()];
    if (twice.length > 0) {
      throw new DaoImportDuplicateNumberException(twice);
    }
    const outcome: DaoValidationOutcome | null = await this.drafts.validate({
      id,
      createdById: filter,
      organizationId: caller.organizationId,
      userId: caller.id,
      ...asked,
      worksite: { code: body.worksiteCode, name: body.worksiteName, clientId },
      plan: validationPlan(proposal, record.files, body.worksiteName),
    });
    if (outcome === null) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    if ('refused' in outcome) {
      throw refused(outcome.refused, clientId);
    }
    return { worksiteId: 'replay' in outcome ? outcome.replay : outcome.worksiteId };
  }
}
