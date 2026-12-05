import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import {
  CONTRACT_QUANTITY_MAX,
  IAdjustMeasurementLine,
  ICreateMeasurementStatement,
  IMeasurementTransition,
  IOfflineSignature,
  IReturnMeasurementStatement,
  QUANTITY_DECIMALS,
} from '@chantia/shared';

const QUANTITY = { maxDecimalPlaces: QUANTITY_DECIMALS, allowNaN: false, allowInfinity: false };
/** A text that says something: not only spaces. */
const SAYS_SOMETHING = /\S/;
/**
 * A name shown to others: no control character, no mark that turns the text
 * around it. The same rule as the shared person-name check, which replaces
 * this one when it lands.
 */
const PLAIN_NAME = /^[^\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]*$/u;

export class CreateMeasurementStatementDto implements ICreateMeasurementStatement {
  @ApiProperty({
    description: 'The last day it covers, no later than tomorrow; it starts the day after the last statement',
    example: '2026-12-31',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  periodEnd: string;
}

export class MeasurementTransitionDto implements IMeasurementTransition {
  @ApiProperty({ description: 'The version read: a statement changed since is refused (409)', example: 3 })
  @IsInt()
  @Min(1)
  version: number;
}

export class AdjustMeasurementLineDto extends MeasurementTransitionDto implements IAdjustMeasurementLine {
  @ApiProperty({ description: 'What the statement keeps, in the item’s unit; negative for a deduction', example: 380 })
  @IsNumber(QUANTITY)
  @Min(-CONTRACT_QUANTITY_MAX)
  @Max(CONTRACT_QUANTITY_MAX)
  quantity: number;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Why: required when the quantity parts from the proposal, or deducts',
  })
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  note?: string | null;
}

export class ReturnMeasurementStatementDto extends MeasurementTransitionDto implements IReturnMeasurementStatement {
  @ApiProperty({ description: 'Why it goes back to draft' })
  @IsString()
  @Matches(SAYS_SOMETHING)
  @MaxLength(2000)
  reason: string;
}

export class OfflineSignatureDto extends MeasurementTransitionDto implements IOfflineSignature {
  @ApiProperty({ description: 'Who signed it on paper', example: 'Sami Trabelsi, bureau Études Sud' })
  @IsString()
  @Matches(SAYS_SOMETHING)
  @Matches(PLAIN_NAME)
  @MaxLength(200)
  signerName: string;

  @ApiProperty({ description: 'Why it is recorded here rather than signed in Chantia' })
  @IsString()
  @Matches(SAYS_SOMETHING)
  @MaxLength(2000)
  reason: string;
}
