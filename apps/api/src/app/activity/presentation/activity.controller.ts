import { Controller, Get, Param, Query } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { type IAccessGrant, type IActivityPage, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { GetWorksiteActivityQuery } from '../application/activity.handlers';

@ApiTags('Activity')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/activity')
export class ActivityController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'What was done on the worksite, newest first — an outside party sees its own kinds only (docs/26)' })
  @ApiQuery({ name: 'cursor', required: false, description: 'nextCursor of the page before: opaque' })
  @ApiQuery({ name: 'limit', required: false, description: 'From 1 to ACTIVITY_PAGE.maxLimit, ACTIVITY_PAGE.defaultLimit when absent' })
  read(
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<IActivityPage> {
    return this.queryBus.execute(new GetWorksiteActivityQuery(worksiteId, { id, external, grant }, cursor, limit));
  }
}
