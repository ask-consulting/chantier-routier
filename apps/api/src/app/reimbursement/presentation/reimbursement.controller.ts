import { Body, Controller, ForbiddenException, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { grantAllowsCompanyWide, IAccessGrant, IReimbursement, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { CancelReimbursementCommand, RecordReimbursementCommand } from '../application/reimbursement.handlers';
import { CancelReimbursementDto, RecordReimbursementDto } from './reimbursement.dto';

/**
 * What the company owes those who paid from their own pocket (docs/21, step
 * E): company-wide, as the pay — `payroll:manage` and `payroll:read` to pay
 * back or cancel, both on every worksite. The balances come with E1b.
 */
@ApiTags('Reimbursements')
@ApiBearerAuth()
@Controller('reimbursements')
export class ReimbursementController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post()
  @RequirePermissions(Permission.PAYROLL_MANAGE, Permission.PAYROLL_READ)
  @ApiOperation({ summary: 'Pay a person back, by hand or through the pay' })
  @ApiResponse({ status: 201, description: 'Recorded' })
  @ApiResponse({ status: 200, description: 'Recorded already under this `clientId`, with the same request: that one' })
  @ApiResponse({ status: 400, description: '`form.errors.invalid` (on `userId`: no one owed by that id), `paidOnInFuture`, `notAWorker`' })
  @ApiResponse({ status: 409, description: '`overOwed`, `monthClosed`, `clientIdTaken`' })
  async record(
    @Body() body: RecordReimbursementDto,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IReimbursement> {
    companyWide(grant, Permission.PAYROLL_MANAGE);
    companyWide(grant, Permission.PAYROLL_READ);
    const { reimbursement, replayed } = await this.commandBus.execute<RecordReimbursementCommand, { reimbursement: IReimbursement; replayed: boolean }>(
      new RecordReimbursementCommand(organizationId, userId, body),
    );
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return reimbursement;
  }

  @Post(':id/cancel')
  @RequirePermissions(Permission.PAYROLL_MANAGE, Permission.PAYROLL_READ)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a paying back, with a reason: never changed, entered again instead' })
  @ApiResponse({ status: 404, description: 'No such paying back' })
  @ApiResponse({ status: 409, description: '`alreadyCancelled`, `monthClosed`' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CancelReimbursementDto,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
  ): Promise<IReimbursement> {
    companyWide(grant, Permission.PAYROLL_MANAGE);
    companyWide(grant, Permission.PAYROLL_READ);
    return this.commandBus.execute(new CancelReimbursementCommand(organizationId, id, userId, body));
  }
}

/** A list access never carries it (COMPANY_PRIVILEGES): a second barrier all the same, as the pay. */
function companyWide(grant: IAccessGrant, permission: Permission): void {
  if (!grantAllowsCompanyWide(grant, permission)) {
    throw new ForbiddenException(`Requires ${permission}`);
  }
}
