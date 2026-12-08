import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional } from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';
import { ICreateWorksite, WorksiteStatus } from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { CalendarDay } from '@shared/validation/calendar-day';
import { IsUuid } from '@shared/validation/uuid';

export class CreateWorksiteDto implements ICreateWorksite {
  @ApiProperty({ example: 'RN7-2026' })
  @PlainText({ max: 50 })
  code: string;

  @ApiProperty({ example: 'Réfection RN7 - section nord' })
  @PlainText({ max: 200 })
  name: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'A client of the same organization. `null` detaches the worksite from it.',
  })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 300, multiline: true })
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
  @IsOptional()
  totalBudget?: number | null;
}
