import { Body, Controller, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IMyWorksite, IWorksiteMember, Permission } from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, RequirePermissions } from '@shared/auth';
import {
  GetMyWorksiteQuery,
  GetMyWorksitesQuery,
  GetWorksiteMembersQuery,
  SetWorksiteMembersCommand,
} from '../../application/worksite-plan.messages';
import { UpdateWorksiteMembersDto } from '../dto/worksite-plan.dto';
import { UuidPipe } from '@shared/validation/uuid';

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * « Mes chantiers »: the worksites one can switch to — those the caller's
 * accesses cover. Applied here, by the server: a worksite the caller may not
 * see answers 404.
 */
@ApiTags('Planning')
@ApiBearerAuth()
@Controller('my-worksites')
export class MyWorksitesController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'The worksites under way or upcoming the caller works on, at risk first' })
  async findAll(@CurrentUser() caller: AuthenticatedUser): Promise<IMyWorksite[]> {
    return this.queryBus.execute<GetMyWorksitesQuery, IMyWorksite[]>(
      new GetMyWorksitesQuery({ id: caller.id, grant: caller.grant }, today()),
    );
  }

  @Get(':id')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'One worksite the caller works on, with its figures' })
  @ApiResponse({ status: 404, description: 'Unknown, or not one of the caller’s worksites' })
  async findOne(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id', UuidPipe) id: string,
  ): Promise<IMyWorksite> {
    return this.queryBus.execute<GetMyWorksiteQuery, IMyWorksite>(
      new GetMyWorksiteQuery({ id: caller.id, grant: caller.grant }, id, today()),
    );
  }
}

/** Who works on a worksite. */
@ApiTags('Planning')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/members')
export class WorksiteMembersController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'Who works on a worksite, with the profile each holds on it' })
  async find(
    @CurrentUser('external') external: boolean,
    @Param('worksiteId', UuidPipe) worksiteId: string,
  ): Promise<IWorksiteMember[]> {
    return this.queryBus.execute<GetWorksiteMembersQuery, IWorksiteMember[]>(
      new GetWorksiteMembersQuery(worksiteId, external),
    );
  }

  @Put()
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Set who works on a worksite, and with which profile: the list replaces the stored one',
  })
  @ApiResponse({ status: 400, description: 'An account or a profile unknown, inactive or another tenant’s' })
  async replace(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') callerId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: UpdateWorksiteMembersDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new SetWorksiteMembersCommand(organizationId, callerId, worksiteId, dto.members),
    );
  }
}
