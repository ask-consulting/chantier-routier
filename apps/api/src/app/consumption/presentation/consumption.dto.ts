import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, IsPositive, Matches, Max } from 'class-validator';
import { CONSUMPTION_QUANTITY_DECIMALS, CONSUMPTION_QUANTITY_MAX, IRecordConsumption } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

/** A line as the phone sends it (docs/25): the body of a record and of a replace. */
export class RecordConsumptionDto implements IRecordConsumption {
  @ApiProperty({ format: 'uuid', description: 'The key of the phone’s queue: the same body again, the same line (200)' })
  @IsUuid()
  clientId: string;

  @ApiProperty({ format: 'uuid', description: 'A lowest line of the worksite’s planning' })
  @IsUuid()
  taskId: string;

  @ApiProperty({ format: 'uuid', description: 'From the common catalog, or the company’s own not archived' })
  @IsUuid()
  materialId: string;

  @ApiProperty({ example: 12.5, description: `In the material’s unit: > 0, ${CONSUMPTION_QUANTITY_DECIMALS} decimals at most` })
  @IsNumber({ maxDecimalPlaces: CONSUMPTION_QUANTITY_DECIMALS, allowNaN: false, allowInfinity: false })
  @IsPositive()
  @Max(CONSUMPTION_QUANTITY_MAX)
  quantity: number;

  @ApiProperty({ example: '2026-12-07', description: 'Today in Tunis, or one of the 7 days before' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  usedOn: string;
}
