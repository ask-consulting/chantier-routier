import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDefined, IsInt, IsISO8601, Matches, Max, Min, ValidateIf } from 'class-validator';
import { IPutWorksiteContract, IPutWorksiteContractAmounts, WORKSITE_CONTRACT_LIMITS as LIMITS } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';

/** Sent, `null` included: a fact left out is refused, never cleared — a client older than a new fact never clears it unknowingly. */
const sent = (): PropertyDecorator => (target, key) => {
  IsDefined()(target, key);
  ValidateIf((_, value) => value !== null)(target, key);
};

const Permille = (): PropertyDecorator => (target, key) => {
  sent()(target, key);
  IsInt()(target, key);
  Min(LIMITS.permilleMin)(target, key);
  Max(LIMITS.permille)(target, key);
};

/** `PUT /worksites/:worksiteId/contract`: every fact, each time. */
export class PutWorksiteContractDto implements IPutWorksiteContract {
  @ApiPropertyOptional({ description: 'Absent to create the sheet; its `updatedAt` to change it. Never `null`.' })
  // Absent, or a date: `null` is refused, never read as « create ».
  @ValidateIf((_, value) => value !== undefined)
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;

  @ApiProperty({ example: 'Aménagement des voiries communales' })
  @IsDefined()
  @PlainText({ max: LIMITS.label, required: true })
  label!: string;

  @ApiProperty({ nullable: true, example: 'AO 03/2027' })
  @sent()
  @PlainText({ max: LIMITS.tenderNumber })
  tenderNumber!: string | null;

  @ApiProperty({ nullable: true, example: 'Lot 2' })
  @sent()
  @PlainText({ max: LIMITS.lot })
  lot!: string | null;

  @ApiProperty({ nullable: true, example: 120 })
  @sent()
  @IsInt()
  @Min(LIMITS.durationDaysMin)
  @Max(LIMITS.durationDays)
  durationDays!: number | null;

  @ApiProperty({ nullable: true, example: '2027-02-01', description: '`YYYY-MM-DD`, a real day.' })
  @sent()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  orderToStartDate!: string | null;

  @ApiProperty({ nullable: true, example: 190, description: 'Thousandths.' })
  @Permille()
  vatPermille!: number | null;

  @ApiProperty({ nullable: true, example: 50 })
  @Permille()
  retentionPermille!: number | null;

  @ApiProperty({ nullable: true, example: 30 })
  @Permille()
  performanceBondPermille!: number | null;

  @ApiProperty({ nullable: true, example: 2000, description: '`2000` is 1/2000 of the amount a day.' })
  @sent()
  @IsInt()
  @Min(LIMITS.penaltyPerDayDivisorMin)
  @Max(LIMITS.penaltyPerDayDivisor)
  penaltyPerDayDivisor!: number | null;

  @ApiProperty({ nullable: true, example: 50 })
  @Permille()
  penaltyCapPermille!: number | null;

  @ApiProperty({ nullable: true, example: 12 })
  @sent()
  @IsInt()
  @Min(LIMITS.warrantyMonthsMin)
  @Max(LIMITS.warrantyMonths)
  warrantyMonths!: number | null;

  @ApiProperty({ nullable: true, example: false })
  @sent()
  @IsBoolean()
  priceRevision!: boolean | null;
}

/** `PUT /worksites/:worksiteId/contract/amounts`: the amount excluding tax, `null` to clear it. */
export class PutWorksiteContractAmountsDto implements IPutWorksiteContractAmounts {
  @ApiProperty({ description: 'The amounts’ `updatedAt` — never the facts’.' })
  @IsDefined()
  @IsISO8601({ strict: true })
  expectedUpdatedAt!: string;

  @ApiProperty({ nullable: true, example: 700_000_000, description: 'In millimes.' })
  @sent()
  @IsInt()
  @Min(LIMITS.amountExclTaxMin)
  @Max(LIMITS.amountExclTax)
  amountExclTax!: number | null;
}
