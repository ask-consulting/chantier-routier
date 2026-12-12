import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { isUUID } from 'class-validator';
import { IMaterialConsumption, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import {
  CancelConsumptionCommand,
  ListConsumptionsQuery,
  RecordConsumptionCommand,
  ReplaceConsumptionCommand,
  WrittenConsumption,
} from '../application/consumption.handlers';
import { RecordConsumptionDto } from './consumption.dto';

const one = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * What each task used of the materials, day by day (docs/25): recorded,
 * cancelled and corrected under `consumption:record` on the worksite, read
 * under `worksite:read` by the company's own accounts. Never a price.
 */
@ApiTags('Material consumptions')
@ApiBearerAuth()
@Controller()
export class ConsumptionController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/material-consumptions')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'A worksite’s lines over a period of 31 days at most, one task’s with `taskId`, the latest first, cancelled ones marked' })
  @ApiQuery({ name: 'from', example: '2026-11-30' })
  @ApiQuery({ name: 'to', example: '2026-12-07' })
  @ApiQuery({ name: 'taskId', required: false })
  @ApiResponse({ status: 400, description: 'A bound not a day, `from` after `to`, more than 31 days, or `taskId` not a uuid' })
  @ApiResponse({ status: 403, description: 'An outside party: what the company uses is not theirs to see' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  list(
    @CurrentUser('external') external: boolean,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
    @Query('taskId') taskId: unknown,
  ): Promise<IMaterialConsumption[]> {
    // As the team of the tasks: the company's business, who recorded it included.
    if (external) {
      throw new ForbiddenException('The materials used are not shown to an outside party');
    }
    if (taskId !== undefined && !(typeof taskId === 'string' && isUUID(taskId))) {
      throw new BadRequestException('taskId must be a uuid');
    }
    return this.queryBus.execute(new ListConsumptionsQuery(worksiteId, one(from), one(to), taskId as string | undefined));
  }

  @Post('worksites/:worksiteId/material-consumptions')
  @RequirePermissions(Permission.CONSUMPTION_RECORD)
  @ApiOperation({ summary: 'Record what a task used of a material, on a day' })
  @ApiResponse({ status: 201, description: 'Recorded' })
  @ApiResponse({ status: 200, description: 'Recorded already under this `clientId`, with the same request: that line' })
  @ApiResponse({ status: 400, description: '`materialUnknown`, `usedOnOutOfRange`' })
  @ApiResponse({ status: 404, description: '`notYours`: the task is not one of this worksite’s' })
  @ApiResponse({ status: 409, description: '`taskHasChildren`, `worksiteCompleted`, `clientIdTaken`' })
  async record(
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() body: RecordConsumptionDto,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IMaterialConsumption> {
    return answered(await this.commandBus.execute<RecordConsumptionCommand, WrittenConsumption>(new RecordConsumptionCommand(organizationId, worksiteId, userId, body)), reply);
  }

  @Post('material-consumptions/:id/cancel')
  @WorksiteOf('materialConsumption')
  @RequirePermissions(Permission.CONSUMPTION_RECORD)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a line, by anyone who records on the worksite: who and when traced; no body' })
  @ApiResponse({ status: 400, description: '`usedOnOutOfRange`: the line’s day is more than 7 days back' })
  @ApiResponse({ status: 404, description: 'Unknown line, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: '`alreadyCancelled` (taken as done by the phone), `worksiteCompleted`' })
  cancel(@Param('id', UuidPipe) id: string, @CurrentUser('organizationId') organizationId: string, @CurrentUser('id') userId: string): Promise<IMaterialConsumption> {
    return this.commandBus.execute(new CancelConsumptionCommand(organizationId, id, userId));
  }

  @Post('material-consumptions/:id/replace')
  @WorksiteOf('materialConsumption')
  @RequirePermissions(Permission.CONSUMPTION_RECORD)
  @ApiOperation({ summary: 'Correct a line: cancelled and replaced in one transaction, linked; the key is the new line’s' })
  @ApiResponse({ status: 201, description: 'The new line' })
  @ApiResponse({ status: 200, description: 'Replaced already by this very request: the new line' })
  @ApiResponse({ status: 400, description: '`materialUnknown`, `usedOnOutOfRange` (the old line’s day or the new one’s)' })
  @ApiResponse({ status: 404, description: 'Unknown line, or the task not one of its worksite’s' })
  @ApiResponse({ status: 409, description: '`alreadyCancelled` (a refusal here), `taskHasChildren`, `worksiteCompleted`, `clientIdTaken`' })
  async replace(
    @Param('id', UuidPipe) id: string,
    @Body() body: RecordConsumptionDto,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IMaterialConsumption> {
    return answered(await this.commandBus.execute<ReplaceConsumptionCommand, WrittenConsumption>(new ReplaceConsumptionCommand(organizationId, id, userId, body)), reply);
  }
}

/** 201 the first time, 200 for a replay. */
function answered({ line, replayed }: WrittenConsumption, reply: FastifyReply): IMaterialConsumption {
  if (replayed) {
    reply.status(HttpStatus.OK);
  }
  return line;
}
