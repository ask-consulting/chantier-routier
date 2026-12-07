import { Body, Controller, Get, HttpStatus, Param, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IControlCheck, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { GetControlChecksQuery, RecordControlCheckCommand, type RecordedControlCheck } from '../application/control-check.handlers';
import { RecordControlCheckDto } from './control-check.dto';

/** The controls of a worksite's tasks, made on the site with photos (docs/02 §3.7). */
@ApiTags('Control checks')
@ApiBearerAuth()
@Controller('worksite-tasks/:id/control-checks')
export class ControlCheckController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post()
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.PROGRESS_RECORD)
  @ApiOperation({ summary: 'Record a check of a control line — accepted, the line goes to 100 %; refused, to 0 %' })
  @ApiResponse({ status: 201, description: 'Recorded' })
  @ApiResponse({ status: 200, description: 'Recorded already under this `clientId`, from the same request: that check' })
  @ApiResponse({ status: 400, description: 'Malformed; not a control (`notAControl`); a photo not there (`photoGone`); a refusal without a comment' })
  @ApiResponse({ status: 404, description: 'Unknown line, another tenant’s, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: 'The key used for another check (`clientIdTaken`), or a photo another check’s (`photoTaken`)' })
  async record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('id', UuidPipe) taskId: string,
    @Body() dto: RecordControlCheckDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IControlCheck> {
    const { check, replayed } = await this.commandBus.execute<RecordControlCheckCommand, RecordedControlCheck>(
      new RecordControlCheckCommand(organizationId, userId, taskId, dto),
    );
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return check;
  }

  @Get()
  @WorksiteOf('worksiteTask')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'A line’s checks, newest first, the photos with short-lived links' })
  @ApiResponse({ status: 404, description: 'Unknown line, another tenant’s, or out of the caller’s scope' })
  history(@Param('id', UuidPipe) taskId: string): Promise<IControlCheck[]> {
    return this.queryBus.execute(new GetControlChecksQuery(taskId));
  }
}
