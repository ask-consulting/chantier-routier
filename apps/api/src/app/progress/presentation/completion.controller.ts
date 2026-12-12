import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Res } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { ICompletionEvent, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import type { AuthenticatedUser } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { ListCompletionsQuery, Marked, MarkTaskDoneCommand, ReopenTaskCommand } from '../application/completion.handlers';
import { MarkTaskDoneDto, ReopenTaskDto } from './completion.dto';

/** The box « done » of a lowest line (docs/27): marked from the phone's queue, reopened online, its history read. */
@ApiTags('Progress')
@ApiBearerAuth()
@Controller('worksite-tasks/:id')
export class CompletionController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post('done')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.PROGRESS_RECORD)
  @ApiOperation({ summary: 'Mark a lowest line done, against the event read — the key looked at first' })
  @ApiResponse({ status: 201, description: 'Marked' })
  @ApiResponse({ status: 200, description: 'Marked already: under this key with the same body, or the event read is this very mark' })
  @ApiResponse({ status: 400, description: '`measured`, `controlByCheck`, `taskHasChildren`' })
  @ApiResponse({ status: 404, description: 'Unknown line, or not on the caller’s worksites' })
  @ApiResponse({ status: 409, description: '`doneChanged` (another event since `basedOn`), `clientIdTaken`, `worksiteCompleted`' })
  async markDone(
    @Param('id', UuidPipe) id: string,
    @Body() dto: MarkTaskDoneDto,
    @CurrentUser() caller: AuthenticatedUser,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<ICompletionEvent> {
    const marked = await this.commandBus.execute<MarkTaskDoneCommand, Marked>(
      new MarkTaskDoneCommand(caller.organizationId, id, caller.id, dto.clientId, dto.basedOn),
    );
    if (marked.replayed) {
      reply.status(HttpStatus.OK);
    }
    return marked.event;
  }

  @Post('reopen')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.PROGRESS_REOPEN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Reopen a line marked done, saying why — online only, no key' })
  @ApiResponse({ status: 400, description: '`reasonRequired`, `reasonTooLong`, `measured`, `controlByCheck`, `taskHasChildren`' })
  @ApiResponse({ status: 404, description: 'Unknown line, or not on the caller’s worksites' })
  @ApiResponse({ status: 409, description: '`doneChanged`, `notDone`, `worksiteCompleted`' })
  reopen(@Param('id', UuidPipe) id: string, @Body() dto: ReopenTaskDto, @CurrentUser() caller: AuthenticatedUser): Promise<ICompletionEvent> {
    return this.commandBus.execute(new ReopenTaskCommand(caller.organizationId, id, caller.id, dto.reason, dto.basedOn));
  }

  @Get('completions')
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'The box’s history of a line, the most recent first — who marked it, who reopened it and why, left out for an outside party' })
  @ApiResponse({ status: 404, description: 'Unknown line, or not on the caller’s worksites' })
  list(@CurrentUser('external') external: boolean, @Param('id', UuidPipe) id: string): Promise<ICompletionEvent[]> {
    return this.queryBus.execute(new ListCompletionsQuery(id, external));
  }
}
