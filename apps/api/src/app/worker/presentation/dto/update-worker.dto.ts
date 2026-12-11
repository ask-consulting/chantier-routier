import { ApiPropertyOptional } from '@nestjs/swagger';
import { PlainText } from '@shared/validation/plain-text';
import { Type } from 'class-transformer';
import { IsBoolean, IsISO8601, IsOptional, IsPositive, ValidateNested, ValidateIf } from 'class-validator';
import { ChangeWorkerPayDto } from './worker-pay.dto';
import { IUpdateWorker } from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';

/**
 * Every field optional — the same payload renames, re-rates and deactivates.
 *
 * `active: false` is the normal way somebody leaves the company: it keeps their
 * timesheets, and therefore keeps the cost of every worksite they worked on
 * true. Deleting is for a row created by mistake, and the API refuses it as soon
 * as a single timesheet points at the person.
 */
export class UpdateWorkerDto implements IUpdateWorker {
  @ApiPropertyOptional({
    description: 'The `updatedAt` the change was made on: changed since by someone else, 409 rather than overwritten',
  })
  @IsISO8601({ strict: true })
  @IsOptional()
  expectedUpdatedAt?: string;

  @ApiPropertyOptional()
  @PlainText({ max: 150, required: true })
  @IsOptional()
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 100 })
  @IsOptional()
  qualification?: string | null;

  @ApiPropertyOptional({
    description: 'Applies to hours recorded from now on; past timesheets keep their own value.',
  })
  @IsMoney()
  @IsPositive()
  // Left out, or a number: never `null`, which would take the pay off the file
  // without a reason or a line of history (docs/21).
  @ValidateIf((body: { hourlyRate?: unknown }) => body.hourlyRate !== undefined)
  hourlyRate?: number;

  @ApiPropertyOptional({
    type: ChangeWorkerPayDto,
    description: 'A new pay (docs/21), from a day, with its reason. Needs `payroll:manage`.',
  })
  @ValidateNested()
  @Type(() => ChangeWorkerPayDto)
  @IsOptional()
  pay?: ChangeWorkerPayDto;

  @ApiPropertyOptional({ description: 'False when they leave. Keeps the history.' })
  @IsBoolean()
  @IsOptional()
  active?: boolean;
}
