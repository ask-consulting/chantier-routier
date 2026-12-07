import { Controller, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllowsCompanyWide, IAccessGrant, IPayrollMonth, IPayStatement, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { ClosePayrollMonthCommand, GetPayrollMonthQuery, GetPayStatementQuery } from '../application/payroll.handlers';

/**
 * The month's pay (docs/21): every worksite of the company at once, so
 * `payroll:read` alone — never a sum of `budget:read`. `/payroll/rates`, a
 * static route, is matched before `:month` by the router.
 */
@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get(':month')
  @RequirePermissions(Permission.PAYROLL_READ)
  @ApiOperation({ summary: 'The month’s pay, worker by worker, all worksites', description: 'At the rates frozen on each day. Days not validated or at no rate are counted apart.' })
  @ApiResponse({ status: 400, description: '`payroll.errors.invalidMonth`: malformed, or not begun yet' })
  @ApiResponse({ status: 403, description: 'Without `payroll:read` on every worksite, whatever budget is held' })
  month(@Param('month') month: string, @CurrentUser('grant') grant: IAccessGrant): Promise<IPayrollMonth> {
    this.companyWide(grant);
    return this.queryBus.execute(new GetPayrollMonthQuery(month));
  }

  @Get(':month/workers/:workerId')
  @RequirePermissions(Permission.PAYROLL_READ)
  @ApiOperation({ summary: 'A worker’s month, line by line' })
  @ApiResponse({ status: 404, description: 'No day of this worker in the month' })
  statement(
    @Param('month') month: string,
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @CurrentUser('grant') grant: IAccessGrant,
  ): Promise<IPayStatement> {
    this.companyWide(grant);
    return this.queryBus.execute(new GetPayStatementQuery(month, workerId));
  }

  @Post(':month/close')
  // It answers the whole month, names and amounts: reading the pay is needed too.
  @RequirePermissions(Permission.PAYROLL_MANAGE, Permission.PAYROLL_READ)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close the month: its lines and lump sums frozen, never opened again' })
  @ApiResponse({ status: 200, description: 'The month, closed' })
  @ApiResponse({ status: 400, description: '`payroll.errors.invalidMonth`: malformed, or not begun yet' })
  @ApiResponse({ status: 403, description: 'Without `payroll:manage` and `payroll:read`, both on every worksite' })
  @ApiResponse({ status: 409, description: '`alreadyClosed`; `notReady`: not over, a month before still open, or days not validated or at no rate' })
  close(
    @Param('month') month: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
  ): Promise<IPayrollMonth> {
    this.companyWide(grant, Permission.PAYROLL_MANAGE);
    this.companyWide(grant, Permission.PAYROLL_READ);
    return this.commandBus.execute(new ClosePayrollMonthCommand(organizationId, month, userId));
  }

  /** A list access never carries it (COMPANY_PRIVILEGES): a second barrier all the same. */
  private companyWide(grant: IAccessGrant, permission: Permission = Permission.PAYROLL_READ): void {
    if (!grantAllowsCompanyWide(grant, permission)) {
      throw new ForbiddenException(`Requires ${permission}`);
    }
  }
}
