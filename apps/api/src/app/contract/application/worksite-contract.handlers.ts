import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IWorksiteContract } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { WORKSITE_CONTRACT_PORT, WorksiteContractPort } from '../domain/worksite-contract.port';

export class GetWorksiteContractQuery {
  constructor(readonly worksiteId: string) {}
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
