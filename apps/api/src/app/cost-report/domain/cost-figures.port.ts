import type { IFigureGaps, IWorksiteTask, NeededMaterial, ReceivedMaterial } from '@chantia/shared';

/**
 * What the figures of a worksite are made of (docs/20) — quantities and
 * counts, never an amount. Scoped to the caller's company by the tenant filter.
 */
export interface CostFiguresPort {
  planTree(worksiteId: string): Promise<IWorksiteTask[]>;
  /** The trees of several worksites, one read; by worksite. */
  planTrees(worksiteIds: readonly string[]): Promise<Map<string, IWorksiteTask[]>>;
  /** One per delivery line, in its order line's unit. */
  received(worksiteId: string): Promise<ReceivedMaterial[]>;
  /** One per task need, in its material's unit. */
  needed(worksiteId: string): Promise<NeededMaterial[]>;
  gaps(worksiteId: string): Promise<IFigureGaps>;
}

export const COST_FIGURES_PORT = Symbol('CostFiguresPort');
