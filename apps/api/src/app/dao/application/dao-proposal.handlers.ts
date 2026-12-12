import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { daoProposalOf, grantAllowsCompanyWide, IDaoImport, IDaoProposal, IPutDaoProposal, Permission } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import {
  DaoImportAlreadyValidatedException,
  DaoImportForbiddenException,
  DaoImportNotReadyException,
  DaoProposalLinesChangedException,
  DaoProposalRefusedException,
} from '../domain/dao-import.exceptions';
import { FILE_STORE, FileStore } from '../../files/domain/file.ports';
import { DAO_IMPORT_PORT, DaoImportPort, DaoImportRecord, DaoProposalRefusal } from '../domain/dao-import.port';
import { authorFilter, DaoCaller, maySend, storageAfterOf, toDraft } from './dao-import.handlers';

export class PutDaoProposalCommand {
  constructor(
    readonly caller: DaoCaller,
    readonly id: string,
    readonly body: IPutDaoProposal,
  ) {}
}

/** A refusal said as its exception: validated first, then not ready, then changed meanwhile. */
function refused(why: DaoProposalRefusal): Error {
  if (why === 'alreadyValidated') {
    return new DaoImportAlreadyValidatedException();
  }
  return why === 'notReady' ? new DaoImportNotReadyException() : new StaleEditException('draft', 'version');
}

/**
 * What is kept of a correction: the reading's lots and printed totals, never
 * sent; without `budget:read` on every worksite, the amounts already kept —
 * the prices taken back by position, as the lines keep theirs.
 */
function corrected(kept: IDaoProposal, body: IPutDaoProposal, withAmounts: boolean): unknown {
  return {
    lots: kept.lots,
    facts: body.facts,
    amountExclTax: withAmounts ? (body.amountExclTax ?? null) : kept.amountExclTax,
    sections: body.sections,
    items: body.items.map((item, index) => ({ ...item, unitPrice: withAmounts ? (item.unitPrice ?? null) : kept.items[index].unitPrice })),
    printedTotals: kept.printedTotals,
  };
}

@CommandHandler(PutDaoProposalCommand)
export class PutDaoProposalHandler implements ICommandHandler<PutDaoProposalCommand> {
  constructor(
    @Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  /**
   * Screen 2: the whole proposal corrected, checked again as a reading's is,
   * kept in one statement at the version read. 404 out of reach, 403 without
   * the right to make a worksite, 409 not ready, validated or changed
   * meanwhile, 400 when a line is added or taken out, or a value refused.
   */
  async execute({ caller, id, body }: PutDaoProposalCommand): Promise<IDaoImport> {
    if (!maySend(caller.grant)) {
      throw new DaoImportForbiddenException();
    }
    const filter = authorFilter(caller);
    const record = await this.drafts.find(id, filter);
    if (!record) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    const kept = this.keptProposal(record);
    // The prices and lines taken back are this version's: written against it alone, never a later one.
    if (body.version !== record.version) {
      throw refused('stale');
    }
    if (body.sections.length !== kept.sections.length) {
      throw new DaoProposalLinesChangedException('sections');
    }
    if (body.items.length !== kept.items.length) {
      throw new DaoProposalLinesChangedException('items');
    }
    const check = daoProposalOf(corrected(kept, body, grantAllowsCompanyWide(caller.grant, Permission.BUDGET_READ)), record.files);
    if ('refused' in check) {
      throw new DaoProposalRefusedException(check.refused);
    }
    const written = await this.drafts.putProposal(id, filter, record.version, check.proposal);
    if (written === null) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    if (typeof written === 'string') {
      throw refused(written);
    }
    return toDraft(written, caller.grant, await storageAfterOf(written, this.files));
  }

  /** The proposal a correction applies to: refused before anything is checked when the draft takes none. */
  private keptProposal(record: DaoImportRecord): IDaoProposal {
    if (record.worksiteId !== null) {
      throw refused('alreadyValidated');
    }
    if (record.status !== 'ready' || record.proposal === null) {
      throw refused('notReady');
    }
    return record.proposal as IDaoProposal;
  }
}
