import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs';
import { GetWorksitePlanQuery } from './worksite-plan.messages';
import { IPlanProposal, IPlanProposalInput, IWorksitePlan } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { checkProposal, contractVersionOf, proposePlan } from '../domain/plan-proposal';
import { PlanOfCompletedWorksiteException, PlanProposalConflictException, PlanProposalRefusedException } from '../domain/exceptions/worksite-plan.exceptions';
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

export class CreatePlanFromProposalCommand {
  constructor(
    readonly worksiteId: string,
    readonly input: IPlanProposalInput,
  ) {}
}

/**
 * Creates the planning proposed, as the person left it (docs/28, step 1): the
 * schedule it was computed on first, then its lines, then one transaction
 * under the worksite's lock. Answers the planning as it reads.
 */
@CommandHandler(CreatePlanFromProposalCommand)
export class CreatePlanFromProposalHandler implements ICommandHandler<CreatePlanFromProposalCommand> {
  constructor(
    @Inject(PLAN_PROPOSAL_PORT) private readonly port: PlanProposalPort,
    private readonly queryBus: QueryBus,
  ) {}

  async execute({ worksiteId, input }: CreatePlanFromProposalCommand): Promise<IWorksitePlan> {
    const items = await this.port.findItems(worksiteId);
    if (!items) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    // Checked against the schedule it was computed on, or not at all.
    if (contractVersionOf(items) !== input.contractVersion) {
      throw new PlanProposalConflictException('contractChanged');
    }
    const plan = checkProposal(input, items);
    if ('code' in plan) {
      throw new PlanProposalRefusedException(plan.code, plan.key);
    }
    const outcome = await this.port.createFromProposal(worksiteId, input.contractVersion, plan);
    switch (outcome) {
      case 'unknown':
        throw new ResourceNotFoundException('Worksite', worksiteId);
      case 'completed':
        throw new PlanOfCompletedWorksiteException();
      case 'planExists':
      case 'contractChanged':
        throw new PlanProposalConflictException(outcome);
    }
    // Created just now: no line has a fact, so no date to hold back.
    return this.queryBus.execute<GetWorksitePlanQuery, IWorksitePlan>(new GetWorksitePlanQuery(worksiteId, false));
  }
}

export const PLAN_PROPOSAL_HANDLERS = [GetPlanProposalHandler, CreatePlanFromProposalHandler];
