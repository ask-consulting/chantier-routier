import { AccessRequestKind, AccessRequestLocale, ICreateAccessRequest } from '@chantia/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';

const PHONE = /^\+?[0-9][0-9 .()-]{5,28}$/;

export class CreateAccessRequestDto implements ICreateAccessRequest {
  /**
   * Sent without an account, read by an administrator and put in a mail's
   * subject: not blank, one line, and nothing hidden — no control character,
   * no line or paragraph separator, no mark that turns the text around.
   */
  @ApiProperty({ example: 'Société Exemple' })
  @PlainText({ max: 150, required: true })
  company: string;

  @ApiProperty({ example: '+216 71 000 000' })
  @IsString()
  @Matches(PHONE)
  phone: string;

  @ApiProperty({ enum: AccessRequestKind })
  @IsEnum(AccessRequestKind)
  kind: AccessRequestKind;

  @ApiProperty({ enum: AccessRequestLocale })
  @IsEnum(AccessRequestLocale)
  locale: AccessRequestLocale;

  /**
   * The honeypot: never stored, never shown, and checked by being filled at
   * all. Left as it is — a 400 on what a bot types there would tell it apart.
   */
  @ApiPropertyOptional({ description: 'Leave empty. Only a bot fills this in.' })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  website?: string;
}
