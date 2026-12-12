import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  grantAllows,
  IAccessGrant,
  IWorksiteFigures,
  IWorksiteFinances,
  IWorksiteFinanceSummary,
  materialFigures,
  Permission,
  planFigures,
  siteToday,
  summarizePlan,
  worksiteFinances,
  worksitesAllowed,
} from '@chantia/shared';
import { COST_FIGURES_PORT, CostFiguresPort } from '../domain/cost-figures.port';
import { COST_FINANCES_PORT, CostFinancesPort } from '../domain/cost-finances.port';
import { OutsidePartyMoneyException } from '../domain/cost-report.exceptions';
import { financeSummary } from '../domain/finance-summary';

export class GetWorksiteFiguresQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly grant: IAccessGrant,
    /** An outside party: nothing of what the company has left to enter. */
    public readonly external: boolean,
  ) {}
}

/**
 * The figures of a worksite (docs/20): no amount, for anyone. The plan comes
 * with `worksite:read`, like the planning; the materials only with
 * `purchase:read` on the worksite — absent otherwise, not empty: what is not
 * read cannot be shown by mistake. What was not entered (`gaps`) is the
 * company's own business: absent the same way for an outside party.
 */
@QueryHandler(GetWorksiteFiguresQuery)
export class GetWorksiteFiguresHandler implements IQueryHandler<GetWorksiteFiguresQuery> {
  constructor(@Inject(COST_FIGURES_PORT) private readonly figures: CostFiguresPort) {}

  async execute({ worksiteId, grant, external }: GetWorksiteFiguresQuery): Promise<IWorksiteFigures> {
    const asOf = siteToday(new Date());
    const [gaps, plan, materials] = await Promise.all([
      external ? null : this.figures.gaps(worksiteId),
      this.figures.planTree(worksiteId).then((tree) => planFigures(tree, asOf)),
      grantAllows(grant, Permission.PURCHASE_READ, worksiteId)
        ? Promise.all([this.figures.received(worksiteId), this.figures.needed(worksiteId)]).then(([received, needed]) => materialFigures(received, needed))
        : null,
    ]);
    return { worksiteId, asOf, ...(gaps ? { gaps } : {}), plan, ...(materials ? { materials } : {}) };
  }
}

export class GetWorksiteFinancesQuery {
  constructor(
    public readonly worksiteId: string,
    /** An outside party: no money, whatever its profile. */
    public readonly external: boolean,
  ) {}
}

/**
 * The money of a worksite (docs/20), for one with `budget:read` on it — the
 * guard checked that. Never to an outside party. The progress comes with it:
 * the drift and the forecast mean nothing without it (docs/20, Contract).
 */
@QueryHandler(GetWorksiteFinancesQuery)
export class GetWorksiteFinancesHandler implements IQueryHandler<GetWorksiteFinancesQuery> {
  constructor(
    @Inject(COST_FIGURES_PORT) private readonly figures: CostFiguresPort,
    @Inject(COST_FINANCES_PORT) private readonly finances: CostFinancesPort,
  ) {}

  async execute({ worksiteId, external }: GetWorksiteFinancesQuery): Promise<IWorksiteFinances> {
    if (external) {
      throw new OutsidePartyMoneyException();
    }
    const today = siteToday(new Date());
    const [inputs, tree, gaps] = await Promise.all([this.finances.inputs(worksiteId), this.figures.planTree(worksiteId), this.figures.gaps(worksiteId)]);
    return worksiteFinances({ ...inputs, today, progress: summarizePlan(tree, today).progress, gaps });
  }
}

export class GetFinanceSummariesQuery {
  constructor(
    public readonly grant: IAccessGrant,
    /** An outside party: no money, whatever its profile. */
    public readonly external: boolean,
  ) {}
}

/** No gap is shown on the direction view: its counts are the dashboard's. */
const NO_GAPS = { unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 };

/**
 * The direction view (docs/20 §4): a line per worksite in progress where the
 * caller reads the worksite and its budget — nothing else is summed. One read
 * per source for all of them, never one per worksite (question 9).
 */
@QueryHandler(GetFinanceSummariesQuery)
export class GetFinanceSummariesHandler implements IQueryHandler<GetFinanceSummariesQuery> {
  constructor(
    @Inject(COST_FIGURES_PORT) private readonly figures: CostFiguresPort,
    @Inject(COST_FINANCES_PORT) private readonly finances: CostFinancesPort,
  ) {}

  async execute({ grant, external }: GetFinanceSummariesQuery): Promise<IWorksiteFinanceSummary[]> {
    if (external) {
      throw new OutsidePartyMoneyException();
    }
    const read = worksitesAllowed(grant, Permission.WORKSITE_READ);
    const budgets = worksitesAllowed(grant, Permission.BUDGET_READ);
    const within = read === 'all' ? budgets : budgets === 'all' ? read : read.filter((id) => budgets.includes(id));
    if (within !== 'all' && within.length === 0) {
      return [];
    }
    const worksites = await this.finances.worksitesInProgress(within);
    if (worksites.length === 0) {
      return [];
    }
    const ids = worksites.map((worksite) => worksite.id);
    const today = siteToday(new Date());
    const [inputs, trees] = await Promise.all([this.finances.inputsOf(ids), this.figures.planTrees(ids)]);
    // A worksite gone between the two reads has no line: skipped, never a 500.
    return worksites.flatMap((worksite) => {
      const sources = inputs.get(worksite.id);
      if (!sources) {
        return [];
      }
      const plan = planFigures(trees.get(worksite.id) ?? [], today);
      return [financeSummary(worksite, worksiteFinances({ ...sources, today, progress: plan.progress, gaps: NO_GAPS }), plan)];
    });
  }
}

export const COST_REPORT_HANDLERS = [GetWorksiteFiguresHandler, GetWorksiteFinancesHandler, GetFinanceSummariesHandler];
