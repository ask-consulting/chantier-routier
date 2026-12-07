import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsISO8601, IsOptional } from 'class-validator';
import { CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MAX, CONTROL_PHOTOS_MIN, ControlResult, ICreateControlCheck } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

export class RecordControlCheckDto implements ICreateControlCheck {
  @ApiProperty({ enum: ControlResult })
  @IsEnum(ControlResult)
  result: ControlResult;

  @ApiPropertyOptional({ nullable: true, description: 'Required when refused, saying something', example: 'Compactage insuffisant au PK 3+200' })
  @PlainText({ max: CONTROL_COMMENT_MAX, multiline: true })
  @IsOptional()
  comment: string | null;

  @ApiProperty({ type: [String], description: `Files sent first as \`control_photo\`: ${CONTROL_PHOTOS_MIN} to ${CONTROL_PHOTOS_MAX}` })
  @IsArray()
  @ArrayMinSize(CONTROL_PHOTOS_MIN)
  @ArrayMaxSize(CONTROL_PHOTOS_MAX)
  @IsUuid({ each: true })
  photoFileIds: string[];

  @ApiProperty({ description: 'The phone’s time: brought within bounds, never refused', example: '2026-12-07T09:30:00+01:00' })
  @IsISO8601({ strict: true })
  checkedAt: string;

  @ApiProperty({ format: 'uuid', description: 'Chosen when the check is taken: sent again, the same check' })
  @IsUuid()
  clientId: string;
}
