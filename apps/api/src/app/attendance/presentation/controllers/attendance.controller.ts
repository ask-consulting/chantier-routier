import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, grantAllowsCompanyWide, IAttendanceDay, IWorkerAttendanceMonth, Permission } from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, RequirePermissions } from '@shared/auth';
import {
  GetAttendanceDayQuery,
  GetWorkerAttendanceMonthQuery,
  RecordAttendanceCommand,
  ValidateAttendanceDayCommand,
} from '../../application/attendance.messages';
import { ParseDayPipe, ParseMonthPipe, RecordAttendanceDto } from '../dto/attendance.dto';
import { UuidPipe } from '@shared/validation/uuid';

/**
 * The daily roll call of a worksite. Every write answers with the whole day,
 * so the screen shows what the server kept — the deduced task included —
 * without a second request.
 */
@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/attendance/:date')
export class AttendanceController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  private day(user: AuthenticatedUser, worksiteId: string, date: string): Promise<IAttendanceDay> {
    return this.queryBus.execute<GetAttendanceDayQuery, IAttendanceDay>(
      new GetAttendanceDayQuery({ id: user.id, grant: user.grant }, worksiteId, date),
    );
  }

  @Get()
  @RequirePermissions(Permission.TIMESHEET_READ)
  @ApiOperation({ summary: 'The roll call of a day: everybody assigned, recorded or not' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or not one of the caller’s' })
  async find(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('date', ParseDayPipe) date: string,
  ): Promise<IAttendanceDay> {
    return this.day(user, worksiteId, date);
  }

  @Put('workers/:workerId')
  @RequirePermissions(Permission.TIMESHEET_RECORD)
  @ApiOperation({ summary: 'Record one worker present or absent, and on which task' })
  @ApiResponse({
    status: 400,
    description: 'A day to come, a task that is not the worker’s, or a correction with no reason',
  })
  @ApiResponse({ status: 403, description: 'The day is validated and the caller may not correct it' })
  @ApiResponse({ status: 409, description: '`form.errors.stale`: on `absence`, a leave changed without its version; on `expectedUpdatedAt`, the row changed since it was read' })
  async record(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('workerId', UuidPipe) workerId: string,
    @Param('date', ParseDayPipe) date: string,
    @Body() dto: RecordAttendanceDto,
  ): Promise<IAttendanceDay> {
    const recordedAt = await this.commandBus.execute<RecordAttendanceCommand, Date | null>(
      new RecordAttendanceCommand(
        { id: user.id, grant: user.grant, email: user.email },
        user.organizationId,
        worksiteId,
        date,
        workerId,
        dto,
        grantAllows(user.grant, Permission.TIMESHEET_CORRECT, worksiteId),
      ),
    );
    // The day is read after the writing: its own version of this row may be a
    // later correction. The one this request left the row at is said apart.
    return { ...(await this.day(user, worksiteId, date)), ...(recordedAt ? { recordedUpdatedAt: recordedAt.toISOString() } : {}) };
  }

  @Post('validate')
  @RequirePermissions(Permission.TIMESHEET_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Validate the day: the untapped are recorded absent, then the day is locked',
  })
  @ApiResponse({ status: 400, description: 'A day to come, or nobody on the roll call' })
  async validate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('date', ParseDayPipe) date: string,
  ): Promise<IAttendanceDay> {
    await this.commandBus.execute(
      new ValidateAttendanceDayCommand(
        { id: user.id, grant: user.grant },
        user.organizationId,
        worksiteId,
        date,
      ),
    );
    return this.day(user, worksiteId, date);
  }
}

/**
 * One worker's month on a worksite: what the foreman compares with the pay.
 * Read with `timesheet:read` on that worksite; the amounts only with
 * `budget:read` there — the permission rates are already shown under — and
 * never to an outside party.
 */
@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('worksites/:worksiteId/workers/:workerId/attendance')
export class WorkerAttendanceController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @RequirePermissions(Permission.TIMESHEET_READ)
  @ApiOperation({
    summary: 'A worker’s days on the worksite over one month, and what they come to',
    description:
      '`month` is `YYYY-MM`, the current month on the site’s clock when left out. `pay` is absent without ' +
      '`payroll:read` on the whole company, and always for an outside party.',
  })
  @ApiQuery({ name: 'month', required: false, example: '2026-12' })
  @ApiResponse({ status: 400, description: 'Not a month, or outside 2000-2100' })
  @ApiResponse({ status: 404, description: 'Unknown worksite or not the caller’s; a worker this worksite never had' })
  async find(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentUser('external') external: boolean,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Param('workerId', UuidPipe) workerId: string,
    @Query('month', ParseMonthPipe) month: string,
  ): Promise<IWorkerAttendanceMonth> {
    // The pay is the pay's (docs/21): company-wide `payroll:read`, never a worksite's budget right.
    const withPay = !external && grantAllowsCompanyWide(user.grant, Permission.PAYROLL_READ);
    return this.queryBus.execute<GetWorkerAttendanceMonthQuery, IWorkerAttendanceMonth>(
      new GetWorkerAttendanceMonthQuery({ id: user.id, grant: user.grant }, worksiteId, workerId, month, withPay),
    );
  }
}
