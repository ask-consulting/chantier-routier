import { Body, Controller, Get, Header, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type IAccessGrant, type ISafetyTalkCreated, type ISafetyTalkPage, type ISafetyTalkSheetLink, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { GetSafetyTalkSheetQuery, GetSafetyTalksQuery, HoldSafetyTalkCommand } from '../application/safety-talk.handlers';
import { CreateSafetyTalkDto } from './safety-talk.dto';

/** The safety talks of a worksite (docs/36 §3): what was said, to whom, kept as made. */
@ApiTags('HSE')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/safety-talks')
export class SafetyTalkController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post()
  @RequirePermissions(Permission.HSE_REPORT)
  @ApiOperation({ summary: 'Keep a safety talk and who attended — sent again under its `requestId`, the same talk' })
  @ApiResponse({ status: 201, description: 'Kept' })
  @ApiResponse({ status: 200, description: 'Kept already under this `requestId`, by the caller, on this worksite, with the same content: that talk' })
  @ApiResponse({ status: 400, description: '`talkDateOutOfRange`, `participantNotOnWorksite`; a topic, a participant or a photo refused' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another company’s, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: '`requestIdTaken`: the key is another author’s, another worksite’s, or was used with another content' })
  async hold(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: CreateSafetyTalkDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ISafetyTalkCreated> {
    const kept = await this.commandBus.execute<HoldSafetyTalkCommand, ISafetyTalkCreated>(new HoldSafetyTalkCommand(organizationId, { id, external, grant }, worksiteId, dto));
    if (kept.replayed) {
      reply.status(HttpStatus.OK);
    }
    return kept;
  }

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'A page of the worksite’s talks, newest first: all under `hse:read`, those the caller led under `hse:report`' })
  @ApiQuery({ name: 'cursor', required: false, description: 'nextCursor of the page before: opaque' })
  @ApiQuery({ name: 'limit', required: false })
  @ApiResponse({ status: 400, description: '`form.errors.invalid`, field `cursor` or `limit`' })
  @ApiResponse({ status: 403, description: 'Neither `hse:read` nor `hse:report` on this worksite' })
  list(
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ): Promise<ISafetyTalkPage> {
    return this.queryBus.execute(new GetSafetyTalksQuery({ id, external, grant }, worksiteId, cursor, limit));
  }

  @Get(':talkId/sheet')
  @RequirePermissions(Permission.HSE_READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'The photo of a talk’s signed sheet, and a URL to read it for a few minutes — under hse:read only' })
  @ApiResponse({ status: 404, description: 'A talk unknown, of another worksite, without a sheet, or anonymised since' })
  sheet(
    @CurrentUser('id') id: string,
    @CurrentUser('external') external: boolean,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('talkId', UuidPipe) talkId: string,
  ): Promise<ISafetyTalkSheetLink> {
    return this.queryBus.execute(new GetSafetyTalkSheetQuery({ id, external, grant }, worksiteId, talkId));
  }
}
