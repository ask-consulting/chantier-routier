import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsISO8601, IsNumber, IsOptional, Matches } from 'class-validator';
import { type IChangeWorkerPay, PayBasis, PAYROLL_REASON_MAX } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';

/**
 * The pay a file starts on (docs/21). The rate's bounds — whole millimes,
 * above 0, at most `PAYROLL_AMOUNT_MAX` — are `workerPayProblem`'s, the same
 * rule as the screen's: here only its type.
 */
export class WorkerPayDto implements Omit<IChangeWorkerPay, 'effectiveFrom' | 'reason'> {
  @ApiProperty({ enum: PayBasis })
  @IsEnum(PayBasis)
  payBasis: PayBasis;

  @ApiProperty({ description: 'In millimes: by the hour, by the day, or the monthly salary' })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  rate: number;
}

/** A new pay on a file: from a day, with its reason (docs/21). */
export class ChangeWorkerPayDto extends WorkerPayDto implements IChangeWorkerPay {
  @ApiPropertyOptional({ description: '`YYYY-MM-DD`, the site’s today or later; today by default' })
  // A day that exists, written plainly — before any comparison with today.
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true, strictSeparator: true })
  @IsOptional()
  effectiveFrom?: string;

  @ApiPropertyOptional({ description: 'Required for a change' })
  @PlainText({ max: PAYROLL_REASON_MAX })
  @IsOptional()
  reason?: string;
}
