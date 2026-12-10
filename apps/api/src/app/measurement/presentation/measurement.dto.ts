import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, Matches, Max, Min } from 'class-validator';
import { PersonName } from '@shared/validation/person-name';
import { PlainText } from '@shared/validation/plain-text';
import {
  CONTRACT_QUANTITY_MAX,
  IAdjustMeasurementLine,
  ICreateMeasurementStatement,
  IMeasurementTransition,
  IOfflineSignature,
  IReturnMeasurementStatement,
  MEASUREMENT_REASON_MAX,
  QUANTITY_DECIMALS,
} from '@chantia/shared';

const QUANTITY = { maxDecimalPlaces: QUANTITY_DECIMALS, allowNaN: false, allowInfinity: false };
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
  @PlainText({ max: 2000, multiline: true })
  @IsOptional()
  note?: string | null;
}

export class ReturnMeasurementStatementDto extends MeasurementTransitionDto implements IReturnMeasurementStatement {
  @ApiProperty({ description: 'Why it goes back to draft' })
  @PlainText({ max: MEASUREMENT_REASON_MAX, multiline: true, required: true })
  reason: string;
}

export class OfflineSignatureDto extends MeasurementTransitionDto implements IOfflineSignature {
  /** Who signed it on paper: a person's name, under the rules of every name. */
  @PersonName({ example: 'Sami Trabelsi' })
  signerName: string;

  @ApiProperty({ description: 'Why it is recorded here rather than signed in Chantia' })
  @PlainText({ max: MEASUREMENT_REASON_MAX, multiline: true, required: true })
  reason: string;
}
