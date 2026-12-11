import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlainText } from '@shared/validation/plain-text';
import { Type } from 'class-transformer';
import { IsBoolean, IsOptional, IsPositive, ValidateNested, ValidateIf } from 'class-validator';
import { WorkerPayDto } from './worker-pay.dto';
import { ICreateWorker } from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';

export class CreateWorkerDto implements ICreateWorker {
  @ApiProperty({ example: 'Karim Benali' })
  @PlainText({ max: 150, required: true })
  name: string;

  @ApiPropertyOptional({ example: 'Maçon', nullable: true })
  @PlainText({ max: 100 })
  @IsOptional()
  qualification?: string | null;

  @ApiPropertyOptional({
    example: 18.5,
    description:
      'Cost of one hour, in the organization’s currency. Feeds every labour cost. Left out, ' +
      'it is still to be set. Sending it needs `budget:read` on every worksite.',
  })
  // Positive rather than merely a number: a rate of zero silently makes somebody
  // free, which is never true and would pass unnoticed in a cost report.
  @IsMoney()
  @IsPositive()
  // Left out, or a number: never `null`, which would take the pay off the file
  // without a reason or a line of history (docs/21).
  @ValidateIf((body: { hourlyRate?: unknown }) => body.hourlyRate !== undefined)
  hourlyRate?: number;

  @ApiPropertyOptional({
    type: WorkerPayDto,
    description: 'How and how much they are paid (docs/21), in place of `hourlyRate`. Needs `payroll:manage`.',
  })
  @ValidateNested()
  @Type(() => WorkerPayDto)
  @IsOptional()
  pay?: WorkerPayDto;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  active?: boolean;
}
