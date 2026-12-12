import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type IAccessGrant, type ISubcontract, type ISubcontractAmendment, type ISubcontractCreated, type ISubcontractStatement, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import {
  CreateSubcontractCommand,
  CreateSubcontractStatementCommand,
  GetSubcontractStatementsQuery,
  DeleteSubcontractCommand,
  GetSubcontractAmendmentsQuery,
  GetSubcontractsQuery,
  UpdateSubcontractCommand,
} from '../application/subcontract.handlers';
import { CreateSubcontractDto, CreateSubcontractStatementDto, UpdateSubcontractDto } from './subcontract.dto';

const MONEY = 'Amounts and what derives from them — the sign of `due` included — only with `budget:read` on this worksite: a whitelist, never keys taken out.';
const UNKNOWN = 'Unknown contract, another company’s, or of a worksite out of the caller’s reach: one answer';

/** Work a worksite entrusts to a supplier (docs/35). */
@ApiTags('Subcontracts')
@ApiBearerAuth()
@Controller()
export class SubcontractController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('worksites/:worksiteId/subcontracts')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({ summary: 'The worksite’s contracts, oldest first', description: MONEY })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another company’s, or out of the caller’s reach' })
  list(
    @CurrentUser('id') id: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
  ): Promise<ISubcontract[]> {
    return this.queryBus.execute(new GetSubcontractsQuery({ id, grant }, worksiteId));
  }

  @Post('worksites/:worksiteId/subcontracts')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @ApiOperation({ summary: 'Entrust work to a supplier — sent again under its `requestId`, the same contract' })
  @ApiResponse({ status: 201, description: 'Created' })
  @ApiResponse({ status: 200, description: 'Created already under this `requestId`, by the caller, on this worksite, asking the same' })
  @ApiResponse({ status: 400, description: '`amountRange`; `invalid` on the rate or the lines' })
  @ApiResponse({ status: 404, description: '`supplierUnknown`; a line of another worksite; an unknown worksite' })
  @ApiResponse({ status: 409, description: '`requestIdTaken` — the same key with another content included —, `taskNotLeaf`, `worksiteCompleted`' })
  async create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') id: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: CreateSubcontractDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ISubcontractCreated> {
    const created = await this.commandBus.execute<CreateSubcontractCommand, ISubcontractCreated>(new CreateSubcontractCommand(organizationId, { id, grant }, worksiteId, dto));
    if (created.replayed) {
      reply.status(HttpStatus.OK);
    }
    return created;
  }

  @Patch('subcontracts/:id')
  @WorksiteOf('subcontract')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'An amendment, the label, the lines covered' })
  @ApiResponse({ status: 403, description: 'An `amount` without `budget:read` on the worksite — before any comparison' })
  @ApiResponse({ status: 404, description: UNKNOWN })
  @ApiResponse({ status: 409, description: '`stale`, `amountBelowCertified`, `taskNotLeaf`, `worksiteCompleted`' })
  update(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateSubcontractDto,
  ): Promise<void> {
    return this.commandBus.execute(new UpdateSubcontractCommand(organizationId, { id: userId, grant }, id, dto));
  }

  @Delete('subcontracts/:id')
  @WorksiteOf('subcontract')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a contract with nothing on it' })
  @ApiResponse({ status: 404, description: UNKNOWN })
  @ApiResponse({ status: 409, description: '`subcontractInUse`: a statement, an amendment or a payment; `worksiteCompleted`' })
  remove(@CurrentUser('organizationId') organizationId: string, @Param('id', UuidPipe) id: string): Promise<void> {
    return this.commandBus.execute(new DeleteSubcontractCommand(organizationId, id));
  }

  @Post('subcontracts/:id/statements')
  @WorksiteOf('subcontract')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @ApiOperation({ summary: 'State the contract done at a percent — sent again under its `requestId`, the same statement' })
  @ApiResponse({ status: 201, description: 'Stated, no amount in the answer' })
  @ApiResponse({ status: 200, description: 'Stated already under this `requestId`, by the caller, on this contract' })
  @ApiResponse({ status: 400, description: '`percentRange`, `percentDownNeedsReason`; `invalid` on the day or the reason' })
  @ApiResponse({ status: 404, description: UNKNOWN })
  @ApiResponse({ status: 409, description: '`requestIdTaken`, `statementChanged`, `worksiteCompleted`' })
  async state(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: CreateSubcontractStatementDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ISubcontractCreated> {
    const created = await this.commandBus.execute<CreateSubcontractStatementCommand, ISubcontractCreated>(new CreateSubcontractStatementCommand(organizationId, { id: userId, grant }, id, dto));
    if (created.replayed) {
      reply.status(HttpStatus.OK);
    }
    return created;
  }

  @Get('subcontracts/:id/statements')
  @WorksiteOf('subcontract')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({ summary: 'A contract’s statements, newest first', description: 'The percent always; the amount only with `budget:read` on the worksite.' })
  @ApiResponse({ status: 404, description: UNKNOWN })
  statements(@CurrentUser('id') userId: string, @CurrentUser('grant') grant: IAccessGrant, @Param('id', UuidPipe) id: string): Promise<ISubcontractStatement[]> {
    return this.queryBus.execute(new GetSubcontractStatementsQuery({ id: userId, grant }, id));
  }

  @Get('subcontracts/:id/amendments')
  @WorksiteOf('subcontract')
  @RequirePermissions(Permission.PURCHASE_READ, Permission.BUDGET_READ)
  @ApiOperation({ summary: 'A contract’s amendments, newest first: all money' })
  @ApiResponse({ status: 404, description: UNKNOWN })
  amendments(@Param('id', UuidPipe) id: string): Promise<ISubcontractAmendment[]> {
    return this.queryBus.execute(new GetSubcontractAmendmentsQuery(id));
  }
}
