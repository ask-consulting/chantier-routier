import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { grantAllows, IAccessGrant, IWorksiteFigures, materialFigures, Permission, planFigures, siteToday } from '@chantia/shared';
import { COST_FIGURES_PORT, CostFiguresPort } from '../domain/cost-figures.port';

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

export const COST_REPORT_HANDLERS = [GetWorksiteFiguresHandler];
