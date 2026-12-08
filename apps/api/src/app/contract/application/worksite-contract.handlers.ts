import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IPutWorksiteContract, IPutWorksiteContractAmounts, IWorksiteContract, IWorksiteContractAmounts } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { WorksiteContractNoneException, WorksiteContractSheetCompletedException } from '../domain/contract.exceptions';
import { WORKSITE_CONTRACT_PORT, WorksiteContractFacts, WorksiteContractPort } from '../domain/worksite-contract.port';

export class GetWorksiteContractQuery {
  constructor(readonly worksiteId: string) {}
}

export class PutWorksiteContractCommand {
  constructor(
    readonly organizationId: string,
    readonly userId: string,
    readonly worksiteId: string,
    readonly data: IPutWorksiteContract,
  ) {}
}

@QueryHandler(GetWorksiteContractQuery)
export class GetWorksiteContractHandler implements IQueryHandler<GetWorksiteContractQuery> {
  constructor(@Inject(WORKSITE_CONTRACT_PORT) private readonly sheets: WorksiteContractPort) {}

  /** `null` without a sheet: where every worksite starts, not an error. */
  async execute({ worksiteId }: GetWorksiteContractQuery): Promise<IWorksiteContract | null> {
    const facts = await this.sheets.facts(worksiteId);
    if (facts === undefined) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    return facts;
  }
}

/** A text as stored: trimmed, and null once nothing is left of it. */
const text = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value.trim());

@CommandHandler(PutWorksiteContractCommand)
export class PutWorksiteContractHandler implements ICommandHandler<PutWorksiteContractCommand> {
  constructor(@Inject(WORKSITE_CONTRACT_PORT) private readonly sheets: WorksiteContractPort) {}

  async execute({ organizationId, userId, worksiteId, data }: PutWorksiteContractCommand): Promise<{ contract: IWorksiteContract; created: boolean }> {
    const { expectedUpdatedAt, ...sent } = data;
    const facts: WorksiteContractFacts = { ...sent, label: sent.label.trim(), tenderNumber: text(sent.tenderNumber), lot: text(sent.lot) };
    const written = await this.sheets.putFacts(organizationId, userId, worksiteId, facts, expectedUpdatedAt);
    switch (written.outcome) {
      case 'unknown':
        throw new ResourceNotFoundException('Worksite', worksiteId);
      case 'completed':
        throw new WorksiteContractSheetCompletedException();
      case 'stale':
        throw new StaleEditException('market sheet');
      default:
        return { contract: written.contract, created: written.outcome === 'created' };
    }
  }
}

export class GetWorksiteContractAmountsQuery {
  constructor(readonly worksiteId: string) {}
}

export class PutWorksiteContractAmountsCommand {
  constructor(
    readonly organizationId: string,
    readonly userId: string,
    readonly worksiteId: string,
    readonly data: IPutWorksiteContractAmounts,
  ) {}
}

@QueryHandler(GetWorksiteContractAmountsQuery)
export class GetWorksiteContractAmountsHandler implements IQueryHandler<GetWorksiteContractAmountsQuery> {
  constructor(@Inject(WORKSITE_CONTRACT_PORT) private readonly sheets: WorksiteContractPort) {}

  /** `null` without a sheet, as its facts. */
  async execute({ worksiteId }: GetWorksiteContractAmountsQuery): Promise<IWorksiteContractAmounts | null> {
    const amounts = await this.sheets.amounts(worksiteId);
    if (amounts === undefined) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    return amounts;
  }
}

@CommandHandler(PutWorksiteContractAmountsCommand)
export class PutWorksiteContractAmountsHandler implements ICommandHandler<PutWorksiteContractAmountsCommand> {
  constructor(@Inject(WORKSITE_CONTRACT_PORT) private readonly sheets: WorksiteContractPort) {}

  async execute({ organizationId, userId, worksiteId, data }: PutWorksiteContractAmountsCommand): Promise<IWorksiteContractAmounts> {
    const written = await this.sheets.putAmount(organizationId, userId, worksiteId, data.amountExclTax, data.expectedUpdatedAt);
    switch (written.outcome) {
      case 'unknown':
        throw new ResourceNotFoundException('Worksite', worksiteId);
      case 'completed':
        throw new WorksiteContractSheetCompletedException();
      case 'none':
        throw new WorksiteContractNoneException();
      case 'stale':
        throw new StaleEditException('market sheet’s amount');
      default:
        return written.amounts;
    }
  }
}
