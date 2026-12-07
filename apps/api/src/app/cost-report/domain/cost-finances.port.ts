import type { CostPost, WorksiteFinanceInputs } from '@chantia/shared';

/** The sources of a worksite's money (docs/20), scoped to the caller's company by the tenant filter. */
export interface CostFinancesPort {
  /** Everything but the day and the progress, which the handler works out. */
  inputs(worksiteId: string): Promise<Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'>>;
  /** The same for several worksites, one read per source; by worksite. */
  inputsOf(worksiteIds: readonly string[]): Promise<Map<string, Omit<WorksiteFinanceInputs, 'today' | 'progress' | 'gaps'>>>;
  /** The worksites in progress of the company, among `within` (`'all'`: every one), by name. */
  worksitesInProgress(within: 'all' | readonly string[]): Promise<{ id: string; code: string; name: string }[]>;
  /** The worksite of a task of the caller's company, and whether it has children; `null` for none. */
  taskShape(taskId: string): Promise<{ worksiteId: string; hasChildren: boolean } | null>;
  /**
   * Writes a task's budget at `version`, the one read: 0 for a task with none
   * yet. `changed` when it is no longer that one.
   */
  saveBudget(
    organizationId: string,
    taskId: string,
    posts: Record<CostPost, number | null>,
    version: number,
    byId: string,
  ): Promise<'done' | 'changed'>;
}

export const COST_FINANCES_PORT = Symbol('CostFinancesPort');
