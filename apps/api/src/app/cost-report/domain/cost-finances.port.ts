import type { WorksiteFinanceInputs } from '@chantia/shared';

/** The sources of a worksite's money (docs/20), scoped to the caller's company by the tenant filter. */
export interface CostFinancesPort {
  /** Everything but the day and the progress, which the handler works out. */
  inputs(worksiteId: string): Promise<Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'>>;
}

export const COST_FINANCES_PORT = Symbol('CostFinancesPort');
