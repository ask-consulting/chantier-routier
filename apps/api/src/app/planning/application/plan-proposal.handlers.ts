import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IPlanProposal } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { proposePlan } from '../domain/plan-proposal';
import { PLAN_PROPOSAL_PORT, PlanProposalPort } from '../domain/ports/plan-proposal.port';

export class GetPlanProposalQuery {
  constructor(readonly worksiteId: string) {}
}

/** The planning proposed from the schedule (docs/28, step 1): computed, nothing written. */
@QueryHandler(GetPlanProposalQuery)
export class GetPlanProposalHandler implements IQueryHandler<GetPlanProposalQuery> {
  constructor(@Inject(PLAN_PROPOSAL_PORT) private readonly port: PlanProposalPort) {}

  async execute({ worksiteId }: GetPlanProposalQuery): Promise<IPlanProposal> {
    const items = await this.port.findItems(worksiteId);
    if (!items) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    // An empty schedule proposes nothing: no phase, the screen says so.
    return proposePlan(items);
  }
}

export const PLAN_PROPOSAL_HANDLERS = [GetPlanProposalHandler];
