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
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';
import {
  ICancelPurchaseOrder,
  ICreatePurchaseOrder,
  ICreatePurchaseOrderLine,
  MAX_QUANTITY,
  QUANTITY_DECIMALS,
} from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { IsUuid } from '@shared/validation/uuid';

const QUANTITY = { maxDecimalPlaces: QUANTITY_DECIMALS, allowNaN: false, allowInfinity: false };
/** A calendar day, without a time: what an order date is on paper. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class PurchaseOrderLineDto implements ICreatePurchaseOrderLine {
  @ApiProperty({ format: 'uuid', description: 'A catalog material, or one of the organization’s own' })
  @IsUuid()
  materialId: string;

  @ApiProperty({ description: 'In the material’s unit, up to three decimals', example: 12.5 })
  @IsNumber(QUANTITY)
  @IsPositive()
  @Max(MAX_QUANTITY)
  quantity: number;

  @ApiProperty({ description: 'Per unit, in the currency’s smallest unit', example: 18500 })
  @IsMoney()
  @Min(0)
  unitPrice: number;
}

export class IssuePurchaseOrderDto implements ICreatePurchaseOrder {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Chosen by the client, sent again with every retry: the same key and content give back the order issued (200); any other use, 409',
  })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;

  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  supplierId: string;

  @ApiProperty({ example: '2026-12-04' })
  @Matches(DAY)
  orderedOn: string;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-08' })
  @Matches(DAY)
  @IsOptional()
  expectedOn?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 2000, multiline: true })
  @IsOptional()
  notes?: string | null;

  @ApiProperty({ type: [PurchaseOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines: PurchaseOrderLineDto[];
}

export class CancelPurchaseOrderDto implements ICancelPurchaseOrder {
  @ApiProperty({ example: 'Commandé en double' })
  @MinLength(1)
  @PlainText({ max: 500, multiline: true, required: true })
  reason: string;
}
