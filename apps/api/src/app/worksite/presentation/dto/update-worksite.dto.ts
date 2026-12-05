import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { IUpdateWorksite, WorksiteStatus } from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { CalendarDay } from '@shared/validation/calendar-day';
import { IsUuid } from '@shared/validation/uuid';

/**
 * Every field optional. `null` clears a field that may be empty; `undefined`
 * (absent) leaves it as it is.
 *
 * `status` is how a site ends: `completed` or `suspended` keeps it listed with
 * its costs. `DELETE` is for a worksite created by mistake.
 */
export class UpdateWorksiteDto implements IUpdateWorksite {
  @ApiPropertyOptional({
    description: 'The `updatedAt` the change was made on: changed since by someone else, 409 rather than overwritten',
  })
  @IsISO8601({ strict: true })
  @IsOptional()
  expectedUpdatedAt?: string;

  @ApiPropertyOptional({ example: 'RN7-2026' })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @IsOptional()
  code?: string;

  @ApiPropertyOptional({ example: 'Réfection RN7 - section nord' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @IsOptional()
  name?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'A client of the same organization. `null` detaches the worksite from it.',
  })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsString()
  @MaxLength(300)
  @IsOptional()
  address?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsNumber()
  @IsOptional()
  latitude?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsNumber()
  @IsOptional()
  longitude?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-09-01' })
  @CalendarDay()
  @IsOptional()
  plannedStartDate?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-15' })
  @CalendarDay()
  @IsOptional()
  plannedEndDate?: string | null;

  @ApiPropertyOptional({ enum: WorksiteStatus })
  @IsEnum(WorksiteStatus)
  @IsOptional()
  status?: WorksiteStatus;

  @ApiPropertyOptional({ nullable: true, example: 250000 })
  @IsMoney()
  @Min(0)
  @IsOptional()
  totalBudget?: number | null;
}
