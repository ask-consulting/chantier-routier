import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BadRequestException, PipeTransform } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsISO8601, IsNumber, IsOptional, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';
import { AbsenceKind, AbsencePart, IDayAbsence, IRecordAttendance, isMonth, MAX_WORK_HOURS, monthOf } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

/**
 * A `YYYY-MM-DD` day of the calendar, checked to exist: « 2026-02-31 » is
 * refused rather than rolled over into March.
 *
 * A pipe on the one parameter rather than a DTO over `@Param()`: the global
 * `ValidationPipe` forbids unknown properties, and the route's other
 * parameters (`worksiteId`, `workerId`) would be refused.
 */
export class ParseDayPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00.000Z`) : NaN;
    // `toISOString` throws on an invalid date: check it parsed before reading it back.
    const valid = !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
    if (!valid) {
      throw new BadRequestException('date must be a day of the calendar, YYYY-MM-DD');
    }
    return value;
  }
}

/**
 * A month of the calendar, `YYYY-MM`, between 2000 and 2100 as a date is
 * (`@CalendarDay`); left out, the current month on the site's clock.
 */
export class ParseMonthPipe implements PipeTransform<string | undefined, string> {
  transform(value: string | undefined): string {
    if (value === undefined || value === '') {
      return monthOf(new Date());
    }
    if (!isMonth(value)) {
      throw new BadRequestException('month must be a month of the calendar, YYYY-MM, between 2000 and 2100');
    }
    return value;
  }
}

/** Why absent, and for how much of the day (docs/21). */
export class DayAbsenceDto implements IDayAbsence {
  @ApiProperty({ enum: AbsenceKind })
  @IsEnum(AbsenceKind)
  kind: AbsenceKind;

  @ApiProperty({ enum: AbsencePart })
  @IsEnum(AbsencePart)
  part: AbsencePart;
}

export class RecordAttendanceDto implements IRecordAttendance {
  @ApiProperty()
  @IsBoolean()
  present: boolean;

  @ApiPropertyOptional({ description: 'A full day when present and omitted; ignored when absent.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_WORK_HOURS)
  @IsOptional()
  hours?: number;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'Omitted: deduced from the worker’s tasks that day. `null`: on the worksite, on no ' +
      'task — a general cost. Needed when the worker is on several tasks.',
  })
  // `IsOptional` lets `null` through untouched: it is a choice, not a missing value.
  @IsUuid()
  @IsOptional()
  taskId?: string | null;

  @ApiPropertyOptional({
    example: 'Absent oublié le matin',
    description: 'Required to change a validated day; kept with the correction.',
  })
  @PlainText({ max: 200, multiline: true })
  @IsOptional()
  reason?: string;

  @ApiPropertyOptional({
    type: DayAbsenceDto,
    nullable: true,
    description:
      'Left out: unchanged — except a whole day under `present: true`, taken off and traced. ' +
      '`null`: no reason, an absence to qualify. A paid or unpaid leave changed in any way needs `expectedUpdatedAt`.',
  })
  // Left out and `null` are two answers: only an object is checked.
  @ValidateIf((dto: RecordAttendanceDto) => dto.absence !== undefined && dto.absence !== null)
  @ValidateNested()
  @Type(() => DayAbsenceDto)
  absence?: DayAbsenceDto | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'The worker’s `updatedAt` as read, `null` when nothing was recorded: one that is no more the row’s is refused (409), ' +
      'unless the day already says what is sent. Needed to change a leave; left out otherwise, the last one sent wins.',
  })
  // `IsOptional` lets `null` through untouched: « nothing was recorded ».
  @IsISO8601({ strict: true, strictSeparator: true })
  @IsOptional()
  expectedUpdatedAt?: string | null;
}
