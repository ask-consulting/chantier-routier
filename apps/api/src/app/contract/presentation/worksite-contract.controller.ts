import { Controller, Get, Param } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IWorksiteContract, Permission } from '@chantia/shared';
import { RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { GetWorksiteContractQuery } from '../application/worksite-contract.handlers';

/**
 * A worksite's market sheet (docs/28, step 5): its facts under `contract:read`,
 * never an amount — those are read apart, under `budget:read`.
 */
@ApiTags('Contract')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/contract')
export class WorksiteContractController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @RequirePermissions(Permission.CONTRACT_READ)
  @ApiOperation({ summary: 'A worksite’s market sheet: its facts, never an amount' })
  @ApiResponse({ status: 200, description: 'The facts, or `null` while the worksite has no sheet — where every worksite starts' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope — never a missing sheet' })
  read(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IWorksiteContract | null> {
    return this.queryBus.execute(new GetWorksiteContractQuery(worksiteId));
  }
}
