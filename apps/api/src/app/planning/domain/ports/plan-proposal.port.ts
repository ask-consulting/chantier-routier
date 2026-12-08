import type { PlanToCreate, ProposalItem } from '../plan-proposal';

export const PLAN_PROPOSAL_PORT = Symbol('PLAN_PROPOSAL_PORT');

/** What a planning is proposed from (docs/28). */
export interface PlanProposalPort {
  /** The worksite's current items of the schedule, in its order; null when the worksite is unknown. */
  findItems(worksiteId: string): Promise<ProposalItem[] | null>;
  /**
   * Under the worksite's lock, in one transaction: refused when unknown,
   * completed, holding a planning already, or its schedule no longer
   * `contractVersion`; else the phases, their tasks, each linked to its item
   * with the item's whole quantity.
   */
  createFromProposal(worksiteId: string, contractVersion: string, plan: PlanToCreate): Promise<'created' | 'unknown' | 'completed' | 'planExists' | 'contractChanged'>;
}
