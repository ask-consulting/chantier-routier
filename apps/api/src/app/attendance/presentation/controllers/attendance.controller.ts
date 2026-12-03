import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, IAttendanceDay, Permission } from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, RequirePermissions } from '@shared/auth';
import {
  GetAttendanceDayQuery,
  RecordAttendanceCommand,
  ValidateAttendanceDayCommand,
} from '../../application/attendance.messages';
import { ParseDayPipe, RecordAttendanceDto } from '../dto/attendance.dto';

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
    @Param('worksiteId', ParseUUIDPipe) worksiteId: string,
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
  async record(
    @CurrentUser() user: AuthenticatedUser,
    @Param('worksiteId', ParseUUIDPipe) worksiteId: string,
    @Param('workerId', ParseUUIDPipe) workerId: string,
    @Param('date', ParseDayPipe) date: string,
    @Body() dto: RecordAttendanceDto,
  ): Promise<IAttendanceDay> {
    await this.commandBus.execute(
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
    return this.day(user, worksiteId, date);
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
    @Param('worksiteId', ParseUUIDPipe) worksiteId: string,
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
