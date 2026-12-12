import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsEnum, IsISO8601, IsOptional } from 'class-validator';
import { HSE_LIMITS, HseEventKind, HseSeverity, ICancelHseEvent, ICorrectHseEvent, ICreateHseEvent } from '@chantia/shared';
import { OmitType } from '@nestjs/swagger';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/**
 * `POST /worksites/:worksiteId/hse-events`: the shape only. What a report
 * must say — victims and severity of an accident, the dates — is
 * `hseEventProblems`, the phone's own rule, checked by the handler after the
 * replay: a report resent is given back before anything else is looked at.
 */
export class CreateHseEventDto implements ICreateHseEvent {
  @ApiProperty({ format: 'uuid', description: 'Chosen by the phone: sent again by the same author on the same worksite, the same report' })
  @IsUuid()
  requestId!: string;

  @ApiProperty({ enum: HseEventKind })
  @IsEnum(HseEventKind)
  kind!: HseEventKind;

  @ApiProperty({ description: 'Said by the foreman: never ahead, at most `occurredDaysMax` days back' })
  @IsISO8601({ strict: true })
  occurredAt!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'A plan line of this worksite' })
  @IsOptional()
  @IsUuid()
  taskId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @PlainText({ max: HSE_LIMITS.placeMax })
  place?: string | null;

  @ApiProperty({ description: 'The facts, not a judgement' })
  @PlainText({ max: HSE_LIMITS.descriptionMax, multiline: true, required: true })
  description!: string;

  @ApiPropertyOptional({ type: [String], description: 'Workers of the worksite — an accident only' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(HSE_LIMITS.victimsMax)
  @IsUuid({ each: true })
  victims?: string[];

  @ApiPropertyOptional({ enum: HseSeverity, description: 'An accident only' })
  @IsOptional()
  @IsEnum(HseSeverity)
  severity?: HseSeverity;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @PlainText({ max: HSE_LIMITS.immediateActionsMax, multiline: true })
  immediateActions?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Files sent first as `hse_photo`' })
  @IsOptional()
  @IsArray()
  @IsUuid({ each: true })
  photoIds?: string[];
}

/** A reason as sent: plain text of reasonable size, over lines if need be. Saying something and `reasonMax` are the handler's, with the contract's own codes. */
const REASON_SENT_MAX = 4 * HSE_LIMITS.reasonMax;

/** `PUT …/hse-events/:eventId`: the whole report again, why, and the `updatedAt` read. */
export class CorrectHseEventDto extends OmitType(CreateHseEventDto, ['requestId'] as const) implements ICorrectHseEvent {
  @ApiProperty({ description: 'Why: kept with what it said before, read under `hse:read`' })
  @PlainText({ max: REASON_SENT_MAX, multiline: true })
  reason!: string;

  @ApiProperty({ description: 'The `updatedAt` read: another change in between gives 409' })
  @IsISO8601({ strict: true })
  updatedAt!: string;
}

/** `POST …/hse-events/:eventId/cancel`: why. */
export class CancelHseEventDto implements ICancelHseEvent {
  @ApiProperty()
  @PlainText({ max: REASON_SENT_MAX, multiline: true })
  reason!: string;
}
