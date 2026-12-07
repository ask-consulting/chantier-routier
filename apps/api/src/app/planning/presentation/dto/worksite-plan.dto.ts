import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
  IAddWorksiteTask,
  IInitializeWorksitePlan,
  IUpdateTaskProgress,
  IUpdateWorksiteMembers,
  IUpdateWorksiteTask,
  PLAN_LABEL_LOCALES,
  PLAN_LABEL_MAX,
} from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/** A day, not an instant — the same rule as the worksite's own dates. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class InitializeWorksitePlanDto implements IInitializeWorksitePlan {
  @ApiPropertyOptional({ format: 'uuid', description: 'A reference plan to start from' })
  @IsUuid()
  @IsOptional()
  templateId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Or one of the organization’s plans' })
  @IsUuid()
  @IsOptional()
  organizationPlanId?: string;

  @ApiPropertyOptional({ enum: PLAN_LABEL_LOCALES })
  @IsIn(PLAN_LABEL_LOCALES)
  @IsOptional()
  locale?: string;
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** Left out, it changes nothing; sent, even `null`, it is checked — a change never clears a label or dates. */
const present = (_: object, value: unknown) => value !== undefined;

export class AddWorksiteTaskDto implements IAddWorksiteTask {
  @ApiPropertyOptional({ format: 'uuid', description: 'Left out: a phase' })
  @IsUuid()
  @IsOptional()
  parentId?: string;

  @ApiProperty({ example: 'Bordures T2', maxLength: PLAN_LABEL_MAX })
  @Transform(trim)
  @PlainText({ max: PLAN_LABEL_MAX, required: true })
  label: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Left out: last among its siblings' })
  @IsUuid()
  @IsOptional()
  afterId?: string;

  @ApiPropertyOptional({ example: '2026-03-02' })
  @Matches(DAY, { message: 'plannedStart must be a date (YYYY-MM-DD)' })
  @ValidateIf(present)
  plannedStart?: string;

  @ApiPropertyOptional({ example: '2026-03-06' })
  @Matches(DAY, { message: 'plannedEnd must be a date (YYYY-MM-DD)' })
  @ValidateIf(present)
  plannedEnd?: string;
}

export class UpdateWorksiteTaskDto implements IUpdateWorksiteTask {
  @ApiPropertyOptional({ example: 'Bordures T2', maxLength: PLAN_LABEL_MAX })
  @Transform(trim)
  @PlainText({ max: PLAN_LABEL_MAX, required: true })
  @ValidateIf(present)
  label?: string;

  @ApiPropertyOptional({ example: '2026-03-02' })
  @Matches(DAY, { message: 'plannedStart must be a date (YYYY-MM-DD)' })
  @ValidateIf(present)
  plannedStart?: string;

  @ApiPropertyOptional({ example: '2026-03-06' })
  @Matches(DAY, { message: 'plannedEnd must be a date (YYYY-MM-DD)' })
  @ValidateIf(present)
  plannedEnd?: string;
}

export class UpdateTaskProgressDto implements IUpdateTaskProgress {
  @ApiProperty({ minimum: 0, maximum: 100, example: 60 })
  @IsInt()
  @Min(0)
  @Max(100)
  progress: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, description: 'The value read: no longer the line’s, 409 `progressChanged`' })
  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  previousProgress?: number;
}

export class WorksiteMemberDto {
  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  userId: string;

  @ApiProperty({ format: 'uuid', description: 'The profile the person holds on this worksite' })
  @IsUuid()
  profileId: string;
}

export class UpdateWorksiteMembersDto implements IUpdateWorksiteMembers {
  @ApiProperty({ type: [WorksiteMemberDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => WorksiteMemberDto)
  members: WorksiteMemberDto[];
}
