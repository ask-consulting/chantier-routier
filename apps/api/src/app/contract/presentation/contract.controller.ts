import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, IAccessGrant, IContractItem, ITaskContractItem, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import {
  CreateContractItemCommand,
  DeleteContractItemCommand,
  GetContractItemsQuery,
  GetTaskContractItemsQuery,
  SetTaskContractItemsCommand,
  UpdateContractItemCommand,
} from '../application/contract.messages';
import { CreateContractItemDto, SetTaskContractItemsDto, UpdateContractItemDto } from './contract.dto';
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
  @ApiResponse({ status: 409, description: 'Another item of the worksite has this number' })
  update(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateContractItemDto,
  ): Promise<IContractItem> {
    return this.commandBus.execute(
      new UpdateContractItemCommand(id, dto, (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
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
  @ApiOperation({ summary: 'Set every item a task covers', description: `Replaces the task's list. ${PRICES}` })
  @ApiResponse({ status: 400, description: 'Not a lowest line, an item twice, or an item of another worksite' })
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
}
