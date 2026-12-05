import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';
import { IUpdateEquipment } from '@chantia/shared';
import { CreateEquipmentDto } from './create-equipment.dto';

/** Every field optional; `null` clears. The aggregate re-checks the whole. */
export class UpdateEquipmentDto extends PartialType(CreateEquipmentDto) implements IUpdateEquipment {
  @ApiProperty({
    required: false,
    description: 'The `updatedAt` the change was made on: changed since by someone else, 409 rather than overwritten',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;
}
