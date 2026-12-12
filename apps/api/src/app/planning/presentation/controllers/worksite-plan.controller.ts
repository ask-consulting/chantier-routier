import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IPlanProposal, IWorksitePlan, IWorksiteTask, Permission } from '@chantia/shared';
import { CreatePlanFromProposalCommand, GetPlanProposalQuery } from '../../application/plan-proposal.handlers';
import { PlanProposalInputDto } from '../dto/plan-proposal.dto';
import { AuthenticatedUser, CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { RunOnce } from '@shared/resend';
import {
  AddWorksiteTaskCommand,
  DeleteWorksitePlanCommand,
  DeleteWorksiteTaskCommand,
  GetWorksitePlanQuery,
  InitializeWorksitePlanCommand,
  UpdateTaskProgressCommand,
  UpdateWorksiteTaskCommand,
} from '../../application/worksite-plan.messages';
import {
  AddWorksiteTaskDto,
  InitializeWorksitePlanDto,
  UpdateTaskProgressDto,
  UpdateWorksiteTaskDto,
} from '../dto/worksite-plan.dto';
import { UuidPipe } from '@shared/validation/uuid';

/** A worksite's planning: started from the plan library, then its own. */
@ApiTags('Planning')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/plan')
export class WorksitePlanController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'The planning of a worksite, empty until it is started' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  async find(@CurrentUser('external') external: boolean, @Param('worksiteId', UuidPipe) worksiteId: string): Promise<IWorksitePlan> {
    return this.queryBus.execute<GetWorksitePlanQuery, IWorksitePlan>(
      new GetWorksitePlanQuery(worksiteId, external),
    );
  }

  @Get('proposal')
  // The planning's right, and the schedule's: the proposal shows its items.
  @RequirePermissions(Permission.WORKSITE_MANAGE, Permission.CONTRACT_READ)
  @ApiOperation({
    summary: 'The planning proposed from the schedule of prices, nothing written (docs/28)',
    description:
      'A phase per family the items’ words say, « Travaux » last; each item with a quantity a task ' +
      'of it, in the schedule’s order. Sent back whole, with its `contractVersion`, to create it.',
  })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  async proposal(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IPlanProposal> {
    return this.queryBus.execute<GetPlanProposalQuery, IPlanProposal>(new GetPlanProposalQuery(worksiteId));
  }

  @Post('from-proposal')
  // It links tasks to the schedule: the right that linking asks everywhere else.
  @RequirePermissions(Permission.WORKSITE_MANAGE, Permission.CONTRACT_MANAGE)
  @ApiOperation({
    summary: 'Create the planning proposed from the schedule, as the person left it (docs/28)',
    description: 'One transaction: the phases, their tasks, each linked to its item with its whole quantity.',
  })
  @ApiResponse({ status: 201, description: 'Created: the planning as `GET …/plan` reads it' })
  @ApiResponse({ status: 400, description: 'A line breaks a rule (`PLAN_PROPOSAL_ERRORS`), named by `params.key`' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'The schedule changed (`contractChanged`), a planning exists (`planExists`), or the worksite is completed' })
  async fromProposal(@Param('worksiteId', UuidPipe) worksiteId: string, @Body() dto: PlanProposalInputDto): Promise<IWorksitePlan> {
    return this.commandBus.execute<CreatePlanFromProposalCommand, IWorksitePlan>(new CreatePlanFromProposalCommand(worksiteId, dto));
  }

  @Post()
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({
    summary: 'Start the planning from a plan of the library',
    description:
      'Copies the plan and proposes dates over the worksite’s period: the lowest lines ' +
      'one after the other. A starting point to adjust.',
  })
  @ApiResponse({ status: 201, description: 'Started' })
  @ApiResponse({ status: 400, description: 'No period on the worksite, or no single source' })
  @ApiResponse({ status: 404, description: 'Unknown worksite or plan' })
  @ApiResponse({ status: 409, description: 'The worksite already has a planning' })
  async initialize(
    @CurrentUser('organizationId') organizationId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: InitializeWorksitePlanDto,
  ): Promise<IWorksitePlan> {
    return this.commandBus.execute<InitializeWorksitePlanCommand, IWorksitePlan>(
      new InitializeWorksitePlanCommand(organizationId, worksiteId, dto),
    );
  }

  @Post('tasks')
  @RunOnce()
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({
    summary: 'Add a line by hand: a phase, a task under it, a subtask under that',
    description: 'The first phase starts the planning of a worksite without one. `plan:manage` is the library of plans, not this.',
  })
  @ApiResponse({ status: 201, description: 'The line, its children empty' })
  @ApiResponse({ status: 400, description: '`taskTooDeep`, `afterNotSibling`, dates not paired or reversed, a label empty or too long' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, parent or line to follow — or another worksite’s' })
  @ApiResponse({ status: 409, description: '`taskInUse`: under a lowest line that holds something; `worksiteCompleted`' })
  async addTask(
    @CurrentUser('organizationId') organizationId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: AddWorksiteTaskDto,
  ): Promise<IWorksiteTask> {
    return this.commandBus.execute<AddWorksiteTaskCommand, IWorksiteTask>(new AddWorksiteTaskCommand(organizationId, worksiteId, dto));
  }

  @Delete()
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete the planning, to start again from another plan' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  async remove(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<void> {
    await this.commandBus.execute(new DeleteWorksitePlanCommand(worksiteId));
  }
}

@ApiTags('Planning')
@ApiBearerAuth()
@Controller('worksite-tasks')
export class WorksiteTaskController {
  constructor(private readonly commandBus: CommandBus) {}

  @Patch(':id')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Rename a line, or move a lowest one' })
  @ApiResponse({ status: 400, description: 'Nothing to change, dates not paired or reversed, dates on a line with lines under it, a label empty or too long' })
  @ApiResponse({ status: 409, description: '`worksiteCompleted`' })
  @ApiResponse({ status: 404, description: 'Unknown line, or another tenant’s' })
  async update(
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateWorksiteTaskDto,
  ): Promise<void> {
    await this.commandBus.execute(new UpdateWorksiteTaskCommand(id, dto));
  }

  @Delete(':id')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a line and all under it, with their people, machines, materials, budget and contract items with no quantity',
  })
  @ApiResponse({ status: 404, description: 'Unknown line, deleted meanwhile, or another tenant’s' })
  @ApiResponse({ status: 409, description: '`taskHasRecords`: days, quantities, expenses, controls, notes, rates, a lump sum paid on it or a subcontract covering it; `worksiteCompleted`' })
  async remove(@Param('id', UuidPipe) id: string, @CurrentUser() caller: AuthenticatedUser): Promise<void> {
    await this.commandBus.execute(new DeleteWorksiteTaskCommand(id, caller.id));
  }

  @Patch(':id/progress')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.PROGRESS_RECORD)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Enter the progress of a lowest line, on one of the caller’s worksites',
  })
  @ApiResponse({ status: 400, description: 'A line that takes its progress from others, from its quantities, or a control line (`controlByCheck`)' })
  @ApiResponse({ status: 409, description: '`previousProgress` is no longer the line’s (`progressChanged`)' })
  @ApiResponse({ status: 404, description: 'Unknown line, or not on the caller’s worksites' })
  async updateProgress(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateTaskProgressDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new UpdateTaskProgressCommand({ id: caller.id, grant: caller.grant }, id, dto.progress, dto.previousProgress),
    );
  }
}
