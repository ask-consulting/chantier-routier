import { Controller, Get } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IMyReimbursements } from '@chantia/shared';
import { CurrentUser } from '@shared/auth';
import { GetMyReimbursementsQuery } from '../application/reimbursement.handlers';

/** What the company owes the signed-in person (docs/21 §3): their own, no permission more than being signed in. */
@ApiTags('Reimbursements')
@ApiBearerAuth()
@Controller('me')
export class MyReimbursementsController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('reimbursements')
  @ApiOperation({ summary: 'My own-pocket expenses, what was paid back to me, and my advances of the month — my own only, never a 404' })
  mine(@CurrentUser('id') userId: string): Promise<IMyReimbursements> {
    return this.queryBus.execute(new GetMyReimbursementsQuery(userId));
  }
}
