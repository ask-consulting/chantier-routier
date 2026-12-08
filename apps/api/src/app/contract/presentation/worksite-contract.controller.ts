import { Body, Controller, Get, HttpStatus, Param, Put, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IWorksiteContract, IWorksiteContractAmounts, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import {
  GetWorksiteContractAmountsQuery,
  GetWorksiteContractQuery,
  PutWorksiteContractAmountsCommand,
  PutWorksiteContractCommand,
} from '../application/worksite-contract.handlers';
import { PutWorksiteContractAmountsDto, PutWorksiteContractDto } from './worksite-contract.dto';

/**
 * A worksite's market sheet (docs/28, step 5): its facts under `contract:read`,
 * never an amount — those are read apart, under `budget:read`.
 */
@ApiTags('Contract')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/contract')
export class WorksiteContractController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'A worksite’s market sheet: its facts, never an amount' })
  @ApiResponse({ status: 200, description: 'The facts, or `null` while the worksite has no sheet — where every worksite starts' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope — never a missing sheet' })
  read(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IWorksiteContract | null> {
    return this.queryBus.execute(new GetWorksiteContractQuery(worksiteId));
  }

  @Put()
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiOperation({
    summary: 'Create a worksite’s market sheet, or replace its facts',
    description: 'Every fact each time: `null` clears one, one left out is refused. Never the amount. A rate is a fact: it changes amounts the author may not see.',
  })
  @ApiResponse({ status: 201, description: 'Created: sent without `expectedUpdatedAt`' })
  @ApiResponse({ status: 200, description: 'Its facts replaced' })
  @ApiResponse({ status: 400, description: 'A fact left out or out of bounds, named by its own name as `field`' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: changed since, or created meanwhile by someone else; `form.errors.worksiteCompleted`' })
  async put(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: PutWorksiteContractDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IWorksiteContract> {
    const { contract, created } = await this.commandBus.execute<PutWorksiteContractCommand, { contract: IWorksiteContract; created: boolean }>(
      new PutWorksiteContractCommand(organizationId, userId, worksiteId, dto),
    );
    reply.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return contract;
  }

  @Get('amounts')
  @RequirePermissions(Permission.CONTRACT_READ, Permission.BUDGET_READ)
  @ApiOperation({ summary: 'A worksite’s market sheet: its amounts, in millimes — only the amount excluding tax is kept, the rest worked out' })
  @ApiResponse({ status: 200, description: 'The amounts, or `null` while the worksite has no sheet' })
  @ApiResponse({ status: 403, description: 'Without `budget:read` (or `contract:read`) on the worksite' })
  readAmounts(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IWorksiteContractAmounts | null> {
    return this.queryBus.execute(new GetWorksiteContractAmountsQuery(worksiteId));
  }

  @Put('amounts')
  @RequirePermissions(Permission.CONTRACT_MANAGE, Permission.BUDGET_READ)
  @ApiOperation({ summary: 'Change a worksite’s market amount excluding tax — never its facts, nor their date' })
  @ApiResponse({ status: 200, description: 'The amounts' })
  @ApiResponse({ status: 409, description: '`worksiteContract.errors.none` (no sheet yet), `form.errors.stale` (the amounts’ date), `form.errors.worksiteCompleted`' })
  putAmounts(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: PutWorksiteContractAmountsDto,
  ): Promise<IWorksiteContractAmounts> {
    return this.commandBus.execute(new PutWorksiteContractAmountsCommand(organizationId, userId, worksiteId, dto));
  }
}
