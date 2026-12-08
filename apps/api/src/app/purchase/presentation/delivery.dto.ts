import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsPositive,
  Matches,
  Max,
  ValidateNested,
} from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';
import { ICreateDelivery, MAX_QUANTITY, QUANTITY_DECIMALS } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

const QUANTITY = { maxDecimalPlaces: QUANTITY_DECIMALS, allowNaN: false, allowInfinity: false };

export class DeliveryLineDto {
  @ApiProperty({ format: 'uuid', description: 'A line of the order being received' })
  @IsUuid()
  orderLineId: string;

  @ApiProperty({ description: 'In the line’s unit, up to three decimals', example: 12.5 })
  @IsNumber(QUANTITY)
  @IsPositive()
  @Max(MAX_QUANTITY)
  quantity: number;
}

export class RecordDeliveryDto implements ICreateDelivery {
  @ApiPropertyOptional({
    nullable: true,
    format: 'uuid',
    description: 'Chosen by the client, sent again with every retry: the same key and content give back the delivery recorded (200); other content, 409',
  })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;

  @ApiProperty({ example: '2026-12-05' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  deliveredOn: string;

  @ApiPropertyOptional({ nullable: true, example: 'BL 004512', description: 'As printed on the supplier’s note' })
  @PlainText({ max: 60 })
  @IsOptional()
  noteNumber?: string | null;

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'A file sent to the worksite as `delivery_note`' })
  @IsUuid()
  @IsOptional()
  noteFileId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 2000, multiline: true })
  @IsOptional()
  notes?: string | null;

  @ApiProperty({ type: [DeliveryLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => DeliveryLineDto)
  lines: DeliveryLineDto[];
}

/** `GET /worksites/:id/deliveries`: one order's, when named. */
export class DeliveriesQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only this order’s deliveries.' })
  @IsOptional()
  @IsUuid()
  purchaseOrderId?: string;
}
