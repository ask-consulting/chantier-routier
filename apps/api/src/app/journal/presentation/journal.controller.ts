import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IAccessGrant, IJournalDay, IJournalDaySummary, IJournalEntry, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import type { RecordedJournalEntry } from '../application/journal.handlers';
import {
  CloseJournalDayCommand,
  GetJournalDayQuery,
  GetJournalDaysQuery,
  RecordJournalEntryCommand,
  SetJournalWeatherCommand,
  WithdrawJournalEntryCommand,
} from '../application/journal.messages';
import { RecordJournalEntryDto, SetJournalWeatherDto, WithdrawJournalEntryDto } from './journal.dto';

/** A query value as one string, or nothing: `?from=a&from=b` is not a day. */
const one = (value: unknown): string | undefined => (typeof value === 'string' ? value : value === undefined ? undefined : '');

/**
 * The site journal (docs/19): a page per worksite and day. Who acts is the
 * caller, from the token — never a field of a body. A worksite out of reach,
 * another company's, or a note of either, answers the same 404.
 */
@ApiTags('Journal')
@ApiBearerAuth()
@Controller()
export class JournalController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/journal')
  @RequirePermissions(Permission.JOURNAL_READ)
  @ApiOperation({ summary: 'The days of the journal, empty ones included, newest first; the last 31 by default' })
  @ApiQuery({ name: 'from', required: false, example: '2026-11-06' })
  @ApiQuery({ name: 'to', required: false, example: '2026-12-06' })
  @ApiResponse({ status: 400, description: 'A bound not a day, `from` after `to`, or more than 31 days' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  days(@Param('worksiteId', UuidPipe) worksiteId: string, @Query('from') from: unknown, @Query('to') to: unknown): Promise<IJournalDaySummary[]> {
    return this.queryBus.execute(new GetJournalDaysQuery(worksiteId, one(from), one(to)));
  }

  @Get('worksites/:worksiteId/journal/:date')
  @RequirePermissions(Permission.JOURNAL_READ)
  @ApiOperation({ summary: 'The page of a day: an empty day is an empty page' })
  @ApiResponse({ status: 400, description: 'Not a day, or a day still to come (`journal.errors.inFuture`)' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  day(@Param('worksiteId', UuidPipe) worksiteId: string, @Param('date') date: string): Promise<IJournalDay> {
    return this.queryBus.execute(new GetJournalDayQuery(worksiteId, date));
  }

  @Put('worksites/:worksiteId/journal/:date/weather')
  @RequirePermissions(Permission.JOURNAL_WRITE)
  @ApiOperation({ summary: 'The weather of a day, on the version read with the page' })
  @ApiResponse({ status: 409, description: 'Changed meanwhile (`weatherChanged`), or the day is closed (`dayClosed`)' })
  weather(
    @CurrentUser('organizationId') organizationId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('date') date: string,
    @Body() dto: SetJournalWeatherDto,
  ): Promise<IJournalDay> {
    return this.commandBus.execute(new SetJournalWeatherCommand(organizationId, worksiteId, date, dto));
  }

  @Post('worksites/:worksiteId/journal/:date/entries')
  @RequirePermissions(Permission.JOURNAL_WRITE)
  @ApiOperation({ summary: 'Take a note on a day — late if the day is closed' })
  @ApiResponse({ status: 201, description: 'Taken' })
  @ApiResponse({ status: 200, description: 'Taken already under this `clientId`, from the same request: that note' })
  @ApiResponse({ status: 400, description: 'Malformed; a day after tomorrow (`inFuture`); a photo not there (`photoGone`); a note corrected not of this day' })
  @ApiResponse({ status: 409, description: 'The key used for another note (`clientIdTaken`), or a photo another note’s (`photoTaken`)' })
  async record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('date') date: string,
    @Body() dto: RecordJournalEntryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IJournalEntry> {
    const { entry, replayed } = await this.commandBus.execute<RecordJournalEntryCommand, RecordedJournalEntry>(
      new RecordJournalEntryCommand(organizationId, worksiteId, userId, date, dto),
    );
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return entry;
  }

  @Post('journal-entries/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  @WorksiteOf('journalEntry')
  @RequirePermissions(Permission.JOURNAL_WRITE)
  @ApiOperation({ summary: 'Withdraw a note, with its reason, before its day is closed: one’s own, or another’s with `journal:close`' })
  @ApiResponse({ status: 403, description: 'Another’s note, without `journal:close` on its worksite (`notYours`)' })
  @ApiResponse({ status: 404, description: 'Unknown note, another tenant’s, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: 'The day is closed (`dayClosed`), or the note withdrawn already (`alreadyWithdrawn`)' })
  withdraw(
    @Param('id', UuidPipe) id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Body() dto: WithdrawJournalEntryDto,
  ): Promise<IJournalEntry> {
    return this.commandBus.execute(new WithdrawJournalEntryCommand(id, userId, grant, dto.reason));
  }

  @Post('worksites/:worksiteId/journal/:date/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.JOURNAL_CLOSE)
  @ApiOperation({ summary: 'Close a day: from then on, only late notes are added' })
  @ApiResponse({ status: 409, description: 'Closed already (`dayClosed`)' })
  close(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('date') date: string,
  ): Promise<IJournalDay> {
    return this.commandBus.execute(new CloseJournalDayCommand(organizationId, worksiteId, date, userId));
  }
}
