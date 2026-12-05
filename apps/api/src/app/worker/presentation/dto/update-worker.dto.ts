import { ApiPropertyOptional } from '@nestjs/swagger';
import { PlainText } from '@shared/validation/plain-text';
import { IsBoolean, IsISO8601, IsOptional, IsPositive } from 'class-validator';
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
  @IsOptional()
  hourlyRate?: number;

  @ApiPropertyOptional({ description: 'False when they leave. Keeps the history.' })
  @IsBoolean()
  @IsOptional()
  active?: boolean;
}
