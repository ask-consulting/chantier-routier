import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsInt, IsISO8601, IsOptional, Min } from 'class-validator';
import {
  ICreateJournalEntry,
  IJournalWeatherUpdate,
  IWithdrawJournalEntry,
  JOURNAL_PHOTOS_MAX,
  JOURNAL_REASON_MAX,
  JOURNAL_TEXT_MAX,
  JournalEntryKind,
  JournalWeather,
} from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

export class SetJournalWeatherDto implements IJournalWeatherUpdate {
  @ApiPropertyOptional({ enum: JournalWeather, nullable: true })
  @IsEnum(JournalWeather)
  @IsOptional()
  weather: JournalWeather | null;

  @ApiProperty({ description: 'A day lost to the weather: its reason is then required' })
  @IsBoolean()
  badWeatherDay: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'Pluie toute la matinée, chaussée détrempée' })
  @PlainText({ max: JOURNAL_REASON_MAX, multiline: true })
  @IsOptional()
  badWeatherReason: string | null;

  @ApiProperty({ description: 'The version read with the page: changed meanwhile, 409 `weatherChanged`', example: 0 })
  @IsInt()
  @Min(0)
  version: number;
}

export class RecordJournalEntryDto implements ICreateJournalEntry {
  @ApiProperty({ enum: JournalEntryKind })
  @IsEnum(JournalEntryKind)
  kind: JournalEntryKind;

  @ApiProperty({ example: 'Couche de base posée du PK 12+300 au PK 12+650' })
  @PlainText({ max: JOURNAL_TEXT_MAX, multiline: true, required: true })
  text: string;

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'A task of the worksite; another is dropped, the note kept (`taskDropped`)' })
  @IsUuid()
  @IsOptional()
  taskId?: string | null;

  @ApiPropertyOptional({ type: [String], description: `Files sent first as \`journal_photo\`, ${JOURNAL_PHOTOS_MAX} at most` })
  @IsArray()
  @ArrayMaxSize(JOURNAL_PHOTOS_MAX)
  @IsUuid({ each: true })
  @IsOptional()
  photoFileIds?: string[];

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'A note of the same worksite and day' })
  @IsUuid()
  @IsOptional()
  correctsEntryId?: string | null;

  @ApiProperty({ example: '2026-12-05T07:45:00.000Z', description: 'The phone’s time: brought within bounds, never refused' })
  @IsISO8601({ strict: true })
  notedAt: string;

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'The note’s own key: sent again, the same note (200)' })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;
}

export class WithdrawJournalEntryDto implements IWithdrawJournalEntry {
  @ApiProperty({ example: 'Écrite sur le mauvais chantier' })
  @PlainText({ max: JOURNAL_REASON_MAX, multiline: true, required: true })
  reason: string;
}
