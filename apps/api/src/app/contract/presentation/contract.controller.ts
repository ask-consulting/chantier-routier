import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, IAccessGrant, IContractItem, IQuantityEntry, ITaskContractItem, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import {
  CreateContractItemCommand,
  DeleteContractItemCommand,
  GetContractItemsQuery,
  GetQuantitiesQuery,
  GetTaskContractItemsQuery,
  RecordQuantityCommand,
  SetTaskContractItemsCommand,
  UpdateContractItemCommand,
} from '../application/contract.messages';
import {
  CreateContractItemDto,
  GetQuantitiesDto,
  RecordQuantityDto,
  SetTaskContractItemsDto,
  UpdateContractItemDto,
} from './contract.dto';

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
    @Param('worksiteId', ParseUUIDPipe) worksiteId: string,
  ): Promise<IContractItem[]> {
    return this.queryBus.execute(
      new GetContractItemsQuery(worksiteId, grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Post('worksites/:worksiteId/contract-items')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiOperation({ summary: 'Add an item to the schedule, after the last one', description: PRICES })
  @ApiResponse({ status: 403, description: 'A price, without `budget:read` on the worksite' })
  @ApiResponse({ status: 409, description: 'Another item of the worksite has this number' })
  create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', ParseUUIDPipe) worksiteId: string,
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
    @Param('id', ParseUUIDPipe) id: string,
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
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DeleteContractItemCommand(id));
  }

  @Get('worksite-tasks/:id/contract-items')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The items a task covers, and its share of each', description: PRICES })
  tasks(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', ParseUUIDPipe) taskId: string,
  ): Promise<ITaskContractItem[]> {
    return this.queryBus.execute(
      new GetTaskContractItemsQuery(taskId, (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Put('worksite-tasks/:id/contract-items')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiOperation({ summary: 'Set every item a task covers', description: `Replaces the task's list. ${PRICES}` })
  @ApiResponse({ status: 400, description: 'Not a lowest line, an item twice, or an item of another worksite' })
  @ApiResponse({ status: 409, description: 'An item taken off carries quantities' })
  link(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', ParseUUIDPipe) taskId: string,
    @Body() dto: SetTaskContractItemsDto,
  ): Promise<ITaskContractItem[]> {
    return this.commandBus.execute(
      new SetTaskContractItemsCommand(organizationId, taskId, dto, (worksiteId) =>
        grantAllows(grant, Permission.BUDGET_READ, worksiteId),
      ),
    );
  }

  @Post('task-contract-items/:id/quantities')
  @WorksiteOf('taskContractItem')
  @RequirePermissions(Permission.QUANTITY_RECORD)
  @ApiOperation({
    summary: 'Record a quantity done on a task’s share of an item',
    description: 'Never changed afterwards. The task’s progress follows from its quantities.',
  })
  @ApiResponse({ status: 400, description: 'A day not done yet, a stretch with one end or in reverse' })
  record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) shareId: string,
    @Body() dto: RecordQuantityDto,
  ): Promise<IQuantityEntry> {
    return this.commandBus.execute(new RecordQuantityCommand(organizationId, shareId, userId, dto));
  }

  @Get('worksites/:worksiteId/quantities')
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'The quantities recorded on a worksite, newest first (500 at most)' })
  quantities(
    @Param('worksiteId', ParseUUIDPipe) worksiteId: string,
    @Query() query: GetQuantitiesDto,
  ): Promise<IQuantityEntry[]> {
    return this.queryBus.execute(
      new GetQuantitiesQuery(worksiteId, { taskId: query.taskId, contractItemId: query.contractItemId }),
    );
  }
}
