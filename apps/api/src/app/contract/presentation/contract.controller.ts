import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  grantAllows,
  IAccessGrant,
  IContractItem,
  IContractSection,
  IQuantityCorrection,
  IQuantityEntry,
  ILinearView,
  ITaskContractItem,
  Permission,
} from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import type { RecordedQuantity } from '../application/contract.handlers';
import {
  CreateContractItemCommand,
  DeleteContractItemCommand,
  GetContractItemsQuery,
  GetContractSectionsQuery,
  GetLinearViewQuery,
  GetQuantitiesQuery,
  GetTaskContractItemsQuery,
  CorrectQuantityCommand,
  GetQuantityCorrectionsQuery,
  RecordQuantityCommand,
  SetTaskContractItemsCommand,
  SetTaskOwnMeasureCommand,
  UpdateContractItemCommand,
} from '../application/contract.messages';
import {
  CreateContractItemDto,
  GetLinearViewDto,
  GetQuantitiesDto,
  LINEAR_VIEW_MAX_LIMIT,
  CorrectQuantityDto,
  RecordQuantityDto,
  SetTaskContractItemsDto,
  TaskOwnMeasureDto,
  UpdateContractItemDto,
  UpdateTaskOwnMeasureDto,
} from './contract.dto';
import { UuidPipe } from '@shared/validation/uuid';

const PRICES = 'Prices and values are money: withheld from a caller without `budget:read` on the worksite.';

/** A worksite's contract schedule, and the share of each item its tasks carry. */
@ApiTags('Contract')
@ApiBearerAuth()
@Controller()
export class ContractController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/contract-items')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The schedule of a worksite, in its order', description: PRICES })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  list(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
  ): Promise<IContractItem[]> {
    return this.queryBus.execute(
      new GetContractItemsQuery(worksiteId, grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Get('worksites/:worksiteId/contract-sections')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The chapters of a worksite’s schedule, in order (docs/28)' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  sections(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IContractSection[]> {
    return this.queryBus.execute(new GetContractSectionsQuery(worksiteId));
  }

  @Post('worksites/:worksiteId/contract-items')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiOperation({ summary: 'Add an item to the schedule, after the last one', description: PRICES })
  @ApiResponse({ status: 403, description: 'A price, without `budget:read` on the worksite' })
  @ApiResponse({ status: 409, description: 'Another item of the worksite has this number' })
  create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: CreateContractItemDto,
  ): Promise<IContractItem> {
    return this.commandBus.execute(
      new CreateContractItemCommand(organizationId, worksiteId, dto, grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Patch('contract-items/:id')
  @WorksiteOf('contractItem')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiOperation({ summary: 'Change an item', description: `${PRICES} Changing the price needs it too.` })
  @ApiResponse({ status: 403, description: 'A price, without `budget:read` on the worksite' })
  @ApiResponse({ status: 409, description: 'Another item has this number; or quantities are recorded and the price or quantity changes' })
  update(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateContractItemDto,
  ): Promise<IContractItem> {
    return this.commandBus.execute(
      new UpdateContractItemCommand(organizationId, id, dto, (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Delete('contract-items/:id')
  @WorksiteOf('contractItem')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Take an item off the schedule' })
  @ApiResponse({ status: 409, description: 'Tasks are linked to it: unlink them first' })
  async remove(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DeleteContractItemCommand(id));
  }

  @Get('worksite-tasks/:id/contract-items')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The items a task covers, and its share of each', description: PRICES })
  tasks(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) taskId: string,
  ): Promise<ITaskContractItem[]> {
    return this.queryBus.execute(
      new GetTaskContractItemsQuery(taskId, (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Put('worksite-tasks/:id/contract-items')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiOperation({ summary: 'Set every item a task covers', description: `Replaces the task's list, whole: a planned stretch or a daily rate left out of a share is cleared, not kept. ${PRICES}` })
  @ApiResponse({ status: 400, description: 'Not a lowest line, an item twice, or an item of another worksite' })
  @ApiResponse({ status: 409, description: 'An item taken off carries quantities; `taskMeasureMixed`: the task has a quantity of its own' })
  link(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) taskId: string,
    @Body() dto: SetTaskContractItemsDto,
  ): Promise<ITaskContractItem[]> {
    return this.commandBus.execute(
      new SetTaskContractItemsCommand(organizationId, taskId, dto, (worksiteId) =>
        grantAllows(grant, Permission.BUDGET_READ, worksiteId),
      ),
    );
  }

  @Post('worksite-tasks/:id/measure')
  @WorksiteOf('worksiteTask')
  // The planning's right, not the schedule's: a task outside it is measured by whoever plans it (docs/27).
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({
    summary: 'Give a task with no item of the schedule a quantity of its own',
    description: 'Recorded on as any share. Never on the schedule, a statement, the cost or the linear view. ' + PRICES,
  })
  @ApiResponse({ status: 201, description: 'The task’s share, `ownMeasure: true`' })
  @ApiResponse({ status: 404, description: 'Unknown line, or another tenant’s' })
  @ApiResponse({ status: 409, description: '`taskMeasureMixed` (items of the schedule, or a quantity already), `taskDone`, `taskIsControl`, `taskHasChildren`, `worksiteCompleted`' })
  giveMeasure(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) taskId: string,
    @Body() dto: TaskOwnMeasureDto,
  ): Promise<ITaskContractItem> {
    return this.commandBus.execute(
      new SetTaskOwnMeasureCommand(organizationId, taskId, dto, 'create', (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Patch('worksite-tasks/:id/measure')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: 'Change a task’s own quantity: its unit, until a quantity is recorded, or what is planned', description: PRICES })
  @ApiResponse({ status: 404, description: 'Unknown line, another tenant’s, or one with no quantity of its own' })
  @ApiResponse({ status: 409, description: '`contractItemMeasured` (the unit, once measured), `worksiteCompleted`' })
  changeMeasure(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) taskId: string,
    @Body() dto: UpdateTaskOwnMeasureDto,
  ): Promise<ITaskContractItem> {
    return this.commandBus.execute(
      new SetTaskOwnMeasureCommand(organizationId, taskId, dto, 'update', (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Post('task-contract-items/:id/quantities')
  @WorksiteOf('taskContractItem')
  @RequirePermissions(Permission.QUANTITY_RECORD)
  @ApiOperation({
    summary: 'Record a quantity done on a task’s share of an item',
    description: 'Never changed afterwards. The task’s progress follows from its quantities.',
  })
  @ApiResponse({ status: 200, description: 'Sent again under its `clientId`: the entry already recorded' })
  @ApiResponse({ status: 400, description: 'A day not done yet, a stretch with one end or in reverse' })
  @ApiResponse({ status: 409, description: '`quantities.errors.clientIdTaken`: the key used for another entry' })
  async record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('id', UuidPipe) shareId: string,
    @Body() dto: RecordQuantityDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IQuantityEntry> {
    const { entry, replayed } = await this.commandBus.execute<RecordQuantityCommand, RecordedQuantity>(new RecordQuantityCommand(organizationId, shareId, userId, dto));
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return entry;
  }

  @Get('worksites/:worksiteId/linear-view')
  // The schedule's numbers and words, and the tasks': the worksite and its
  // schedule both read — never by an outside party, who reads only the worksite.
  @RequirePermissions(Permission.WORKSITE_READ, Permission.CONTRACT_READ)
  @ApiOperation({
    summary: 'Along the road, where each layer was planned and where it is done',
    description: `Metres from the origin, no price. A page of layers at a time (${LINEAR_VIEW_MAX_LIMIT} at most); the extent is the whole worksite's.`,
  })
  linearView(
    @CurrentUser('organizationId') organizationId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query() query: GetLinearViewDto,
  ): Promise<ILinearView> {
    return this.queryBus.execute(new GetLinearViewQuery(organizationId, worksiteId, query.page ?? 1, query.limit ?? 50));
  }

  @Get('worksites/:worksiteId/quantities')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The quantities recorded on a worksite, newest first (500 at most)' })
  quantities(
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query() query: GetQuantitiesDto,
  ): Promise<IQuantityEntry[]> {
    return this.queryBus.execute(
      new GetQuantitiesQuery(worksiteId, { taskId: query.taskId, contractItemId: query.contractItemId }),
    );
  }

  @Post('quantity-entries/:id/corrections')
  @WorksiteOf('quantityEntry')
  @RequirePermissions(Permission.QUANTITY_CORRECT)
  @ApiOperation({
    summary: 'Correct a recorded quantity, or cancel it at 0, with the reason',
    description:
      'The entry changes; what it said before is kept with the correction. The task’s progress ' +
      'follows. An item stays measured even when its quantities are all cancelled.',
  })
  @ApiResponse({ status: 400, description: 'No reason, a day not done yet or too early, a stretch with one end' })
  @ApiResponse({ status: 409, description: 'A completed worksite' })
  correct(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('id', UuidPipe) entryId: string,
    @Body() dto: CorrectQuantityDto,
  ): Promise<IQuantityEntry> {
    // The corrector's name is read, and frozen, by the handler.
    return this.commandBus.execute(new CorrectQuantityCommand(organizationId, entryId, { id: userId }, dto));
  }

  @Get('quantity-entries/:id/corrections')
  @WorksiteOf('quantityEntry')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The corrections of a recorded quantity, oldest first' })
  corrections(@Param('id', UuidPipe) entryId: string): Promise<IQuantityCorrection[]> {
    return this.queryBus.execute(new GetQuantityCorrectionsQuery(entryId));
  }
}
