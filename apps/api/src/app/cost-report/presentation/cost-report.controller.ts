import { Controller, Get, Param } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IAccessGrant, IWorksiteFigures, IWorksiteFinances, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { GetWorksiteFiguresQuery, GetWorksiteFinancesQuery } from '../application/cost-figures.handlers';

/**
 * The cost of a worksite, docs/20: two reads that never share a response.
 * This one, the figures, holds no amount for anyone.
 */
@ApiTags('Cost report')
@ApiBearerAuth()
@Controller()
export class CostReportController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('worksites/:worksiteId/figures')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({
    summary: 'Progress, delays, controls, quantities against needs, what was not entered — no amount',
    description: '`plan` only with `plan:read` on the worksite, `materials` only with `material:read`: a block without its right is absent.',
  })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  figures(@Param('worksiteId', UuidPipe) worksiteId: string, @CurrentUser('grant') grant: IAccessGrant): Promise<IWorksiteFigures> {
    return this.queryBus.execute(new GetWorksiteFiguresQuery(worksiteId, grant));
  }

  @Get('worksites/:worksiteId/finances')
  @RequirePermissions(Permission.WORKSITE_READ, Permission.BUDGET_READ)
  @ApiOperation({ summary: 'Cost to date by post, committed, budget, margins, forecast, money alerts' })
  @ApiResponse({ status: 403, description: 'Without `budget:read` on the worksite; an outside party, always' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  finances(@Param('worksiteId', UuidPipe) worksiteId: string, @CurrentUser('external') external: boolean): Promise<IWorksiteFinances> {
    return this.queryBus.execute(new GetWorksiteFinancesQuery(worksiteId, external));
  }
}
