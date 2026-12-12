import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IAccessGrant, ITaskFinance, IWorksiteFigures, IWorksiteFinances, IWorksiteFinanceSummary, Permission } from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { GetFinanceSummariesQuery, GetWorksiteFiguresQuery, GetWorksiteFinancesQuery } from '../application/cost-figures.handlers';
import { GetTaskFinancesQuery, SetTaskBudgetCommand } from '../application/task-budget.handlers';
import { TaskBudgetUpdateDto } from './cost-report.dto';

/**
 * The cost of a worksite, docs/20: two reads that never share a response.
 * This one, the figures, holds no amount for anyone.
 */
@ApiTags('Cost report')
@ApiBearerAuth()
@Controller()
export class CostReportController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/figures')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({
    summary: 'Progress, delays, controls, quantities against needs, what was not entered — no amount',
    description: '`plan` always; `materials` only with `purchase:read` on the worksite, `gaps` never for an outside party — absent otherwise.',
  })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  figures(
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @CurrentUser('external') external: boolean,
  ): Promise<IWorksiteFigures> {
    return this.queryBus.execute(new GetWorksiteFiguresQuery(worksiteId, grant, external));
  }

  @Get('worksites/:worksiteId/finances')
  @RequirePermissions(Permission.WORKSITE_READ, Permission.BUDGET_READ)
  @ApiOperation({ summary: 'Cost to date by post, committed, budget, margins, forecast, money alerts' })
  @ApiResponse({ status: 403, description: 'Without `budget:read` on the worksite; an outside party, always' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  finances(@Param('worksiteId', UuidPipe) worksiteId: string, @CurrentUser('external') external: boolean): Promise<IWorksiteFinances> {
    return this.queryBus.execute(new GetWorksiteFinancesQuery(worksiteId, external));
  }

  @Get('finances/worksites')
  @ApiOperation({
    summary: 'The direction view: a line per worksite in progress, only where the caller reads its budget',
    description: 'No permission asked of the route: one who reads budgets nowhere gets an empty list. An outside party: 403.',
  })
  @ApiResponse({ status: 403, description: 'An outside party, always' })
  financeSummaries(@CurrentUser('grant') grant: IAccessGrant, @CurrentUser('external') external: boolean): Promise<IWorksiteFinanceSummary[]> {
    return this.queryBus.execute(new GetFinanceSummariesQuery(grant, external));
  }

  @Get('worksites/:worksiteId/finances/tasks')
  @RequirePermissions(Permission.WORKSITE_READ, Permission.BUDGET_READ)
  @ApiOperation({ summary: 'Budget against cost, line by line of the planning, then the unassigned line' })
  @ApiResponse({ status: 403, description: 'Without `budget:read` on the worksite; an outside party, always' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  taskFinances(@Param('worksiteId', UuidPipe) worksiteId: string, @CurrentUser('external') external: boolean): Promise<ITaskFinance[]> {
    return this.queryBus.execute(new GetTaskFinancesQuery(worksiteId, external));
  }

  @Put('worksite-tasks/:taskId/budget')
  @WorksiteOf('worksiteTask', 'taskId')
  @RequirePermissions(Permission.BUDGET_MANAGE)
  @ApiOperation({ summary: 'Enter a task’s budget, by post, on the version read' })
  @ApiResponse({ status: 403, description: 'Without `budget:manage` on the task’s worksite; an outside party, always' })
  @ApiResponse({ status: 404, description: 'Unknown task, another tenant’s, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: '`costs.errors.budgetChanged`: changed since it was read' })
  setBudget(
    @Param('taskId', UuidPipe) taskId: string,
    @Body() dto: TaskBudgetUpdateDto,
    @CurrentUser() caller: AuthenticatedUser,
  ): Promise<ITaskFinance> {
    return this.commandBus.execute(
      new SetTaskBudgetCommand(taskId, { ...dto.posts }, dto.version, { id: caller.id, organizationId: caller.organizationId, external: caller.external }),
    );
  }
}
