import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  ITaskTeam,
  ITaskWorker,
  IWorksiteWorker,
  Permission,
  grantAllows,
  IAccessGrant,
} from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import {
  AssignTaskWorkerCommand,
  AttachWorksiteWorkerCommand,
  ChangeTaskWorkerRateCommand,
  ChangeWorksiteWorkerRateCommand,
  DetachWorksiteWorkerCommand,
  GetTaskTeamQuery,
  LinkTaskEquipmentCommand,
  RemoveTaskWorkerCommand,
  UnlinkTaskEquipmentCommand,
} from '../../application/task-team.messages';
import {
  AssignTaskWorkerDto,
  AttachWorksiteWorkerDto,
  ChangeRateDto,
  LinkTaskEquipmentDto,
} from '../dto/task-team.dto';
import { UuidPipe } from '@shared/validation/uuid';

/** Who and what works on each task of a worksite. */
@ApiTags('Planning')
@ApiBearerAuth()
@Controller()
export class TaskTeamController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/task-team')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({
    summary: 'The workers and machines on the tasks of a worksite',
    description: 'Rates are money: withheld from a caller without `budget:read`.',
  })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  @ApiResponse({ status: 403, description: 'An outside party: the company’s workers are not theirs to see' })
  async find(
    @CurrentUser('grant') grant: IAccessGrant,
    @CurrentUser('external') external: boolean,
    @Param('worksiteId', UuidPipe) worksiteId: string,
  ): Promise<ITaskTeam> {
    // Who works on which task, by name, is the company's business. An outside
    // party would need worker:read, which `EXTERNAL_PERMISSIONS` never holds.
    if (external && !grantAllows(grant, Permission.WORKER_READ, worksiteId)) {
      throw new ForbiddenException('The team of the tasks is not shown to an outside party');
    }
    return this.queryBus.execute<GetTaskTeamQuery, ITaskTeam>(
      new GetTaskTeamQuery(worksiteId, grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Post('worksite-tasks/:id/workers')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: 'Put a worker on a task, with how they are paid for it' })
  @ApiResponse({ status: 201, description: 'Assigned' })
  @ApiResponse({
    status: 400,
    description: 'A phase, an unknown worker, no amount by the task, or no rate the caller may start from',
  })
  @ApiResponse({ status: 403, description: 'A rate given without `budget:read` on the worksite' })
  @ApiResponse({ status: 409, description: 'Already on this task' })
  async assignWorker(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) taskId: string,
    @Body() dto: AssignTaskWorkerDto,
    @CurrentUser('grant') grant: IAccessGrant,
    @CurrentUser('id') userId?: string,
  ): Promise<ITaskWorker> {
    return this.commandBus.execute<AssignTaskWorkerCommand, ITaskWorker>(
      new AssignTaskWorkerCommand(organizationId, taskId, dto, grant, userId ?? null),
    );
  }

  @Patch('task-workers/:id')
  @WorksiteOf('taskWorker')
  @RequirePermissions(Permission.WORKSITE_MANAGE, Permission.BUDGET_READ)
  // A rate is money: changing one takes reading that worksite's budget.
  @ApiOperation({
    summary: 'Change a worker’s rate on a task, from a day on',
    description:
      'Written in the worker’s rate history. Days before `effectiveFrom` keep the rate they ' +
      'were worked at.',
  })
  @ApiResponse({ status: 400, description: 'A start date already past' })
  async changeTaskWorkerRate(
    @Param('id', UuidPipe) id: string,
    @Body() dto: ChangeRateDto,
    @CurrentUser('id') userId?: string,
  ): Promise<ITaskWorker> {
    return this.commandBus.execute<ChangeTaskWorkerRateCommand, ITaskWorker>(
      new ChangeTaskWorkerRateCommand(id, dto, userId ?? null),
    );
  }

  @Delete('task-workers/:id')
  @WorksiteOf('taskWorker')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Take a worker off a task' })
  async removeWorker(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new RemoveTaskWorkerCommand(id));
  }

  @Post('worksite-tasks/:id/equipment')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Put a machine booked on the worksite on one of its tasks' })
  @ApiResponse({ status: 400, description: 'A phase, or a machine not booked on this worksite' })
  @ApiResponse({ status: 409, description: 'Already on this task' })
  async linkEquipment(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) taskId: string,
    @Body() dto: LinkTaskEquipmentDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new LinkTaskEquipmentCommand(organizationId, taskId, dto.equipmentAssignmentId),
    );
  }

  @Delete('task-equipment/:id')
  @WorksiteOf('taskEquipment')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Take a machine off a task' })
  async unlinkEquipment(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new UnlinkTaskEquipmentCommand(id));
  }

  @Post('worksites/:worksiteId/workers')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: 'Attach a worker to the worksite itself, on no task' })
  @ApiResponse({ status: 201, description: 'Attached' })
  @ApiResponse({ status: 400, description: 'By the task, or an unknown worker' })
  @ApiResponse({ status: 409, description: 'Already attached to this worksite' })
  async attachWorker(
    @CurrentUser('organizationId') organizationId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: AttachWorksiteWorkerDto,
    @CurrentUser('grant') grant: IAccessGrant,
    @CurrentUser('id') userId?: string,
  ): Promise<IWorksiteWorker> {
    return this.commandBus.execute<AttachWorksiteWorkerCommand, IWorksiteWorker>(
      new AttachWorksiteWorkerCommand(organizationId, worksiteId, dto, grant, userId ?? null),
    );
  }

  @Patch('worksite-workers/:id')
  @WorksiteOf('worksiteWorker')
  @RequirePermissions(Permission.WORKSITE_MANAGE, Permission.BUDGET_READ)
  // A rate is money: changing one takes reading that worksite's budget.
  @ApiOperation({
    summary: 'Change the rate of a worker attached to the worksite, from a day on',
    description:
      'By the day or the hour only. Written in the worker’s rate history; days before ' +
      '`effectiveFrom` keep the rate they were worked at.',
  })
  @ApiResponse({ status: 400, description: 'A start date already past, or by the task' })
  async changeWorksiteWorkerRate(
    @Param('id', UuidPipe) id: string,
    @Body() dto: ChangeRateDto,
    @CurrentUser('id') userId?: string,
  ): Promise<IWorksiteWorker> {
    return this.commandBus.execute<ChangeWorksiteWorkerRateCommand, IWorksiteWorker>(
      new ChangeWorksiteWorkerRateCommand(id, dto, userId ?? null),
    );
  }

  @Delete('worksite-workers/:id')
  @WorksiteOf('worksiteWorker')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Detach a worker from the worksite' })
  async detachWorker(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DetachWorksiteWorkerCommand(id));
  }
}
