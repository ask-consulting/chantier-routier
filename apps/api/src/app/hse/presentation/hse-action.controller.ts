import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { type IHseEvent, type IHseEventCreated, type IHseOwner, Permission } from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { AddHseActionCommand, CloseHseEventCommand, FinishHseActionCommand, GetHseOwnersQuery, WithdrawHseActionCommand } from '../application/hse-action.handlers';
import type { HseCaller } from '../application/hse.handlers';
import { CreateHseActionDto, HseReasonDto } from './hse-action.dto';

const callerOf = ({ id, external, grant }: AuthenticatedUser): HseCaller => ({ id, external, grant });

/** What is decided after a safety report (docs/36 §2.3): its actions, and its closing. */
@ApiTags('HSE')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/hse-events')
export class HseActionController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('owners')
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Who may take an action: the company’s active accounts on this worksite — `{ id, label }` only' })
  owners(@CurrentUser() user: AuthenticatedUser, @Param('worksiteId', UuidPipe) worksiteId: string): Promise<IHseOwner[]> {
    return this.queryBus.execute(new GetHseOwnersQuery(callerOf(user), worksiteId));
  }

  @Post(':eventId/actions')
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @ApiOperation({ summary: 'Add an action to a report — sent again under its `requestId`, the report as it is' })
  @ApiResponse({ status: 201, description: 'Added: the report read again' })
  @ApiResponse({ status: 200, description: 'Added already under this `requestId`, by the caller, with the same content' })
  @ApiResponse({ status: 400, description: '`actionTextRequired`, `dueInPast`, `ownerNotOnWorksite`' })
  @ApiResponse({ status: 404, description: 'A report unknown, of another worksite or company' })
  @ApiResponse({ status: 409, description: '`requestIdTaken`; `form.errors.stale`: cancelled; `tooManyActions`' })
  async add(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Body() dto: CreateHseActionDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IHseEventCreated> {
    const added = await this.commandBus.execute<AddHseActionCommand, IHseEventCreated>(new AddHseActionCommand(user.organizationId, callerOf(user), worksiteId, eventId, dto));
    if (added.replayed) {
      reply.status(HttpStatus.OK);
    }
    return added;
  }

  @Post(':eventId/actions/:actionId/done')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @ApiOperation({ summary: 'Mark an action done — again by the same person, nothing written' })
  @ApiResponse({ status: 404, description: 'A report or an action unknown, of another worksite or report' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: cancelled; `actionAlreadyDone` by someone else; `actionWithdrawn`' })
  done(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Param('actionId', UuidPipe) actionId: string,
  ): Promise<IHseEvent> {
    return this.commandBus.execute(new FinishHseActionCommand(user.organizationId, callerOf(user), worksiteId, eventId, actionId));
  }

  @Post(':eventId/actions/:actionId/withdraw')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @ApiOperation({ summary: 'Take back an action decided by mistake, with why: kept, never counted' })
  @ApiResponse({ status: 400, description: '`reasonRequired`, `reasonTooLong`' })
  @ApiResponse({ status: 404, description: 'A report or an action unknown, of another worksite or report' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: cancelled; `actionAlreadyDone`; `actionWithdrawn`' })
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Param('actionId', UuidPipe) actionId: string,
    @Body() dto: HseReasonDto,
  ): Promise<IHseEvent> {
    return this.commandBus.execute(new WithdrawHseActionCommand(user.organizationId, callerOf(user), worksiteId, eventId, actionId, dto.reason));
  }

  @Post(':eventId/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.HSE_MANAGE, Permission.HSE_READ)
  @ApiOperation({ summary: 'Close an accident that needs no action, with why' })
  @ApiResponse({ status: 400, description: '`reasonRequired`, `reasonTooLong`' })
  @ApiResponse({ status: 404, description: 'Unknown, of another worksite or company' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: cancelled; `notClosable`: a near miss, an action that counts, or closed already' })
  close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('eventId', UuidPipe) eventId: string,
    @Body() dto: HseReasonDto,
  ): Promise<IHseEvent> {
    return this.commandBus.execute(new CloseHseEventCommand(user.organizationId, callerOf(user), worksiteId, eventId, dto.reason));
  }
}
