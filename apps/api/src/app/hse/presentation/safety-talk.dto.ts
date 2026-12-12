import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsISO8601, IsObject, IsOptional, Matches, ValidateNested } from 'class-validator';
import { HSE_LIMITS, type ICreateSafetyTalk, SAFETY_TALK_TOPICS, type SafetyTalkTopic } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/** A topic of the list, or a short text: exactly one, checked by the handler. */
export class SafetyTalkTopicDto {
  @ApiPropertyOptional({ enum: SAFETY_TALK_TOPICS })
  @IsOptional()
  @IsIn(SAFETY_TALK_TOPICS)
  code?: SafetyTalkTopic;

  @ApiPropertyOptional({ maxLength: HSE_LIMITS.talkTopicTextMax })
  @IsOptional()
  @PlainText({ max: HSE_LIMITS.talkTopicTextMax, required: true })
  text?: string;
}

/** `POST /worksites/:worksiteId/safety-talks`: the shape only — the day, the topic and who was there are the handler's, after the replay. */
export class CreateSafetyTalkDto implements ICreateSafetyTalk {
  @ApiProperty({ format: 'uuid', description: 'Chosen by the phone: sent again by the same author on the same worksite, the same talk' })
  @IsUuid()
  requestId!: string;

  @ApiProperty({ example: '2026-12-12', description: 'The site’s day: today, or at most `talkDaysMax` days back' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date!: string;

  @ApiProperty({ type: SafetyTalkTopicDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SafetyTalkTopicDto)
  topic!: { code: SafetyTalkTopic } | { text: string };

  @ApiProperty({ type: [String], description: 'Workers of the worksite, each once' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(HSE_LIMITS.talkParticipantsMax)
  @IsUuid({ each: true })
  participants!: string[];

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @PlainText({ max: HSE_LIMITS.talkNotesMax, multiline: true })
  notes?: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'A photo of the signed sheet, sent first as `hse_photo`' })
  @IsOptional()
  @IsUuid()
  photoId?: string | null;
}
