import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllowsCompanyWide, IAccessGrant, IWorkerRate, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { GetWorkerRatesQuery } from '../../application/queries/get-worker-rates.query';

/**
 * The workers' rates: the pay's money, on a route of its own rather than a
 * field of the worker hidden by right (docs/20, docs/21).
 */
@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll')
export class PayrollRatesController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('rates')
  @RequirePermissions(Permission.PAYROLL_READ)
  @ApiOperation({
    summary: 'The current rate of every worker — active or not, by name',
    description: '`null`: still to be set. A worker missing is no worker of the company. `payroll:read` only, never the budget.',
  })
  @ApiResponse({ status: 403, description: 'Without `payroll:read`, whatever budget is held' })
  rates(@CurrentUser('grant') grant: IAccessGrant): Promise<IWorkerRate[]> {
    // A list access never carries it (COMPANY_PRIVILEGES): a second barrier all the same.
    if (!grantAllowsCompanyWide(grant, Permission.PAYROLL_READ)) {
      throw new ForbiddenException(`Requires ${Permission.PAYROLL_READ}`);
    }
    return this.queryBus.execute(new GetWorkerRatesQuery());
  }
}
