import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { grantAllows, IAccessGrant, IWorksiteFigures, IWorksiteFinances, materialFigures, Permission, planFigures, siteToday, summarizePlan, worksiteFinances } from '@chantia/shared';
import { COST_FIGURES_PORT, CostFiguresPort } from '../domain/cost-figures.port';
import { COST_FINANCES_PORT, CostFinancesPort } from '../domain/cost-finances.port';
import { OutsidePartyMoneyException } from '../domain/cost-report.exceptions';

export class GetWorksiteFiguresQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly grant: IAccessGrant,
  ) {}
}

/**
 * The figures of a worksite (docs/20): no amount, for anyone. Each block is
 * read only for one who holds its right on the worksite — absent otherwise,
 * not empty: what is not read cannot be shown by mistake.
 */
@QueryHandler(GetWorksiteFiguresQuery)
export class GetWorksiteFiguresHandler implements IQueryHandler<GetWorksiteFiguresQuery> {
  constructor(@Inject(COST_FIGURES_PORT) private readonly figures: CostFiguresPort) {}

  async execute({ worksiteId, grant }: GetWorksiteFiguresQuery): Promise<IWorksiteFigures> {
    const asOf = siteToday(new Date());
    const [gaps, plan, materials] = await Promise.all([
      this.figures.gaps(worksiteId),
      grantAllows(grant, Permission.PLAN_READ, worksiteId) ? this.figures.planTree(worksiteId).then((tree) => planFigures(tree, asOf)) : null,
      grantAllows(grant, Permission.MATERIAL_READ, worksiteId)
        ? Promise.all([this.figures.received(worksiteId), this.figures.needed(worksiteId)]).then(([received, needed]) => materialFigures(received, needed))
        : null,
    ]);
    return { worksiteId, asOf, gaps, ...(plan ? { plan } : {}), ...(materials ? { materials } : {}) };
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

export const COST_REPORT_HANDLERS = [GetWorksiteFiguresHandler, GetWorksiteFinancesHandler];
