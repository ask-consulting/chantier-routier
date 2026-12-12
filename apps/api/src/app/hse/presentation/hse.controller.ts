import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type IAccessGrant, type IHseEvent, type IHseEventCreated, type IHsePhotoLink, type IHseTeamMember, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { CancelHseEventCommand, CorrectHseEventCommand, GetHseEventQuery, GetHsePhotoLinkQuery, GetHseTeamQuery, GetHseEventsQuery, type HseCaller, ReportHseEventCommand } from '../application/hse.handlers';
import { CancelHseEventDto, CorrectHseEventDto, CreateHseEventDto } from './hse.dto';

/** The safety reports of a worksite (docs/36): accidents and near misses. */
@ApiTags('HSE')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/hse-events')
export class HseController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post()
  @RequirePermissions(Permission.HSE_REPORT)
  @ApiOperation({ summary: 'Report an accident or a near miss — sent again under its `requestId`, the same report' })
  @ApiResponse({ status: 201, description: 'Reported' })
  @ApiResponse({ status: 200, description: 'Reported already under this `requestId`, by the caller, on this worksite, with the same content: that report, as it is now' })
  @ApiResponse({ status: 400, description: 'A rule of `hseEventProblems`; `victimNotOnWorksite`; a plan line not of this worksite' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another company’s, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: '`requestIdTaken`: the key is another author’s, another worksite’s, or was used with another content' })
  async report(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: CreateHseEventDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IHseEventCreated> {
    const caller: HseCaller = { id, external, grant };
    const created = await this.commandBus.execute<ReportHseEventCommand, IHseEventCreated>(new ReportHseEventCommand(organizationId, caller, worksiteId, dto));
    if (created.replayed) {
      reply.status(HttpStatus.OK);
    }
    return created;
  }

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'The worksite’s reports, newest first: all under `hse:read`, the caller’s own under `hse:report`' })
  @ApiResponse({ status: 403, description: 'Neither `hse:read` nor `hse:report` on this worksite' })
  list(
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
  ): Promise<IHseEvent[]> {
    return this.queryBus.execute(new GetHseEventsQuery({ id, external, grant }, worksiteId));
  }

  @Get('team')
  @RequirePermissions(Permission.HSE_REPORT)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Whom an accident may name: the workers assigned as it is read — `{ workerId, name }`, and `qualification` or `alike` for two of the same name only' })
  @ApiResponse({ status: 400, description: '`date` missing or no day (`form.errors.invalid`), or out of range (`reportDateOutOfRange`)' })
  team(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query('date') date: string | undefined,
  ): Promise<IHseTeamMember[]> {
    return this.queryBus.execute(new GetHseTeamQuery(organizationId, { id, external, grant }, worksiteId, date, new Date()));
  }

  @Get(':eventId')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'One report: another’s, to an author without `hse:read`, is unknown' })
  @ApiResponse({ status: 403, description: 'Neither `hse:read` nor `hse:report` on this worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, of another worksite, or another’s without `hse:read`' })
  find(
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
  ): Promise<IHseEvent> {
    return this.queryBus.execute(new GetHseEventQuery({ id, external, grant }, worksiteId, eventId));
  }

  @Put(':eventId')
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @ApiOperation({ summary: 'Correct a report: the whole of it again, with why — what it said before is kept' })
  @ApiResponse({ status: 400, description: '`reasonRequired`, `reasonTooLong`; a rule of `hseEventProblems` against its reporting’s clock; `victimNotOnWorksite` for a victim added' })
  @ApiResponse({ status: 404, description: 'Unknown, of another worksite or company' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: changed since `updatedAt`, or cancelled' })
  correct(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Body() dto: CorrectHseEventDto,
  ): Promise<IHseEvent> {
    return this.commandBus.execute(new CorrectHseEventCommand(organizationId, { id, external, grant }, worksiteId, eventId, dto));
  }

  @Post(':eventId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @ApiOperation({ summary: 'Cancel a report made by mistake, with why: kept, and frozen' })
  @ApiResponse({ status: 400, description: '`cancelNeedsReason`, `reasonTooLong`' })
  @ApiResponse({ status: 404, description: 'Unknown, of another worksite or company' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: cancelled already' })
  cancel(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Body() dto: CancelHseEventDto,
  ): Promise<IHseEvent> {
    return this.commandBus.execute(new CancelHseEventCommand(organizationId, { id, external, grant }, worksiteId, eventId, dto));
  }

  @Get(':eventId/photos/:fileId')
  @RequirePermissions(Permission.HSE_READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'A photo of a report, and a URL to read it for a few minutes — under hse:read only' })
  @ApiResponse({ status: 404, description: 'Unknown, of another report, or of a report anonymised since' })
  photo(
    @CurrentUser('external') external: boolean,
    @CurrentUser('id') id: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Param('fileId', UuidPipe) fileId: string,
  ): Promise<IHsePhotoLink> {
    return this.queryBus.execute(new GetHsePhotoLinkQuery({ id, external, grant }, worksiteId, eventId, fileId));
  }
}
