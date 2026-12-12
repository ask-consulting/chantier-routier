import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type IAccessGrant, type ISubcontract, type ISubcontractCreated, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import {
  CreateSubcontractCommand,
  DeleteSubcontractCommand,
  GetSubcontractsQuery,
  UpdateSubcontractCommand,
} from '../application/subcontract.handlers';
import { CreateSubcontractDto, UpdateSubcontractDto } from './subcontract.dto';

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


}
