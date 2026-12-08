import type { ProposalItem } from '../plan-proposal';

export const PLAN_PROPOSAL_PORT = Symbol('PLAN_PROPOSAL_PORT');

/** What a planning is proposed from (docs/28). */
export interface PlanProposalPort {
  /** The worksite's current items of the schedule, in its order; null when the worksite is unknown. */
  findItems(worksiteId: string): Promise<ProposalItem[] | null>;
}
