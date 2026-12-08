import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';
import {
  CONTRACT_ITEM_LABEL_MAX,
  CONTRACT_ITEM_NUMBER_MAX,
  CONTRACT_ITEM_UNIT_MAX,
  CONTRACT_QUANTITY_MAX,
  CONTRACT_UNIT_PRICE_MAX,
  ICreateContractItem,
  ICorrectQuantity,
  IRecordQuantity,
  ISetTaskContractItems,
  ITaskContractItemShare,
  ITaskOwnMeasure,
  IUpdateContractItem,
  IUpdateTaskOwnMeasure,
  PK_MAX_METRES,
  QUANTITY_DECIMALS,
} from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { IsUuid } from '@shared/validation/uuid';
import { PageNumber } from '@shared/validation/page-number';

const QUANTITY = { maxDecimalPlaces: QUANTITY_DECIMALS, allowNaN: false, allowInfinity: false };

export class CreateContractItemDto implements ICreateContractItem {
  @ApiProperty({ description: 'As printed on the schedule', example: '3.2.1' })
  @PlainText({ max: CONTRACT_ITEM_NUMBER_MAX })
  number: string;

  @ApiProperty({ example: 'Couche de base en grave concassée 0/31,5' })
  @PlainText({ max: CONTRACT_ITEM_LABEL_MAX })
  label: string;

  @ApiProperty({ description: 'As printed too: m3, m2, ml, t, u, ft…', example: 'm3' })
  @PlainText({ max: CONTRACT_ITEM_UNIT_MAX })
  unit: string;

  @ApiPropertyOptional({
    description: 'Per unit, in the currency’s smallest unit. Needs `budget:read` on the worksite; left out, 0 — to enter later',
    example: 42000,
  })
  @IsMoney()
  @Min(0)
  @Max(CONTRACT_UNIT_PRICE_MAX)
  @IsOptional()
  unitPrice?: number;

  @ApiProperty({ description: 'The quantity of the contract, up to three decimals', example: 1850 })
  @IsNumber(QUANTITY)
  @Min(0)
  @Max(CONTRACT_QUANTITY_MAX)
  contractQuantity: number;
}

/** Left out, nothing to change; sent, checked — `null` included, never let through as absent. */
const present = (_: object, value: unknown): boolean => value !== undefined;

export class UpdateContractItemDto implements IUpdateContractItem {
  @ApiPropertyOptional({ example: '3.2.1' })
  @PlainText({ max: CONTRACT_ITEM_NUMBER_MAX })
  @ValidateIf(present)
  number?: string;

  @ApiPropertyOptional()
  @PlainText({ max: CONTRACT_ITEM_LABEL_MAX })
  @ValidateIf(present)
  label?: string;

  @ApiPropertyOptional({ example: 'm3' })
  @PlainText({ max: CONTRACT_ITEM_UNIT_MAX })
  @ValidateIf(present)
  unit?: string;

  @ApiPropertyOptional({ description: 'Refused without `budget:read` on the worksite' })
  @IsMoney()
  @Min(0)
  @Max(CONTRACT_UNIT_PRICE_MAX)
  @ValidateIf(present)
  unitPrice?: number;

  @ApiPropertyOptional()
  @IsNumber(QUANTITY)
  @Min(0)
  @Max(CONTRACT_QUANTITY_MAX)
  @ValidateIf(present)
  contractQuantity?: number;
}

/** A task's own quantity (docs/27): a unit and what is planned, never a price. */
export class TaskOwnMeasureDto implements ITaskOwnMeasure {
  @ApiProperty({ description: 'As an item’s: m3, m2, ml, u…', example: 'ml' })
  @PlainText({ max: CONTRACT_ITEM_UNIT_MAX, required: true })
  unit: string;

  @ApiProperty({ description: 'What the task is to do, in that unit: more than 0, three decimals at most', example: 120 })
  @IsNumber(QUANTITY)
  @IsPositive()
  @Max(CONTRACT_QUANTITY_MAX)
  plannedQuantity: number;
}

/** One of them at least: the unit no longer changes once a quantity is recorded. */
export class UpdateTaskOwnMeasureDto implements IUpdateTaskOwnMeasure {
  @ApiPropertyOptional({ example: 'ml' })
  @PlainText({ max: CONTRACT_ITEM_UNIT_MAX, required: true })
  @ValidateIf(present)
  unit?: string;

  @ApiPropertyOptional({ example: 150 })
  @IsNumber(QUANTITY)
  @IsPositive()
  @Max(CONTRACT_QUANTITY_MAX)
  @ValidateIf(present)
  plannedQuantity?: number;
}

export class TaskContractItemShareDto implements ITaskContractItemShare {
  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  contractItemId: string;

  @ApiProperty({ description: 'The part of the item this task carries', example: 600 })
  @IsNumber(QUANTITY)
  @Min(0)
  @Max(CONTRACT_QUANTITY_MAX)
  plannedQuantity: number;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Where along the road, metres from the origin (PK 1+200 is 1200); both ends or neither',
    example: 0,
  })
  @IsInt()
  @Min(0)
  @Max(PK_MAX_METRES)
  @IsOptional()
  plannedPkStartM?: number | null;

  @ApiPropertyOptional({ nullable: true, example: 2400 })
  @IsInt()
  @Min(0)
  @Max(PK_MAX_METRES)
  @IsOptional()
  plannedPkEndM?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description: "What the crew does in a day, in the item's unit (m3 a day): the task lasts quantity ÷ rate",
    example: 250,
  })
  @IsNumber(QUANTITY)
  @Min(0.001)
  @Max(CONTRACT_QUANTITY_MAX)
  @IsOptional()
  dailyRate?: number | null;
}

export class SetTaskContractItemsDto implements ISetTaskContractItems {
  @ApiProperty({ type: [TaskContractItemShareDto], description: 'Every item the task covers; an empty list unlinks it' })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => TaskContractItemShareDto)
  items: TaskContractItemShareDto[];
}

export class RecordQuantityDto implements IRecordQuantity {
  @ApiProperty({ description: 'The day it was done, no later than tomorrow on the site’s clock', example: '2026-12-04' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  doneOn: string;

  @ApiProperty({ description: 'In the item’s unit, up to three decimals', example: 230 })
  @IsNumber(QUANTITY)
  @IsPositive()
  @Max(CONTRACT_QUANTITY_MAX)
  quantity: number;

  @ApiPropertyOptional({ nullable: true, description: 'Metres from the origin (PK 1+200 is 1200); both ends or neither', example: 1200 })
  @IsInt()
  @Min(0)
  @Max(PK_MAX_METRES)
  @IsOptional()
  pkStartM?: number | null;

  @ApiPropertyOptional({ nullable: true, example: 1650 })
  @IsInt()
  @Min(0)
  @Max(PK_MAX_METRES)
  @IsOptional()
  pkEndM?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 2000, multiline: true })
  @IsOptional()
  note?: string | null;

  @ApiPropertyOptional({ format: 'uuid', description: 'The entry’s key, made on the phone: sent again, the same entry comes back (200)' })
  @IsUuid()
  @IsOptional()
  clientId?: string;
}

/** The entry as it should have been — 0 cancels it — and why. */
export class CorrectQuantityDto implements ICorrectQuantity {
  @ApiProperty({ description: 'The day it was done, under the same rules as a new entry', example: '2026-12-04' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  doneOn: string;

  @ApiProperty({ description: 'In the item’s unit, up to three decimals; 0 cancels the entry', example: 210 })
  @IsNumber(QUANTITY)
  @Min(0)
  @Max(CONTRACT_QUANTITY_MAX)
  quantity: number;

  @ApiPropertyOptional({ nullable: true, example: 1200 })
  @IsInt()
  @Min(0)
  @Max(PK_MAX_METRES)
  @IsOptional()
  pkStartM?: number | null;

  @ApiPropertyOptional({ nullable: true, example: 1600 })
  @IsInt()
  @Min(0)
  @Max(PK_MAX_METRES)
  @IsOptional()
  pkEndM?: number | null;

  @ApiProperty({ description: 'Why: kept with the correction', example: 'Saisie en double' })
  @PlainText({ max: 500, multiline: true, required: true })
  reason: string;
}

export class GetQuantitiesDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsUuid()
  @IsOptional()
  taskId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUuid()
  @IsOptional()
  contractItemId?: string;
}

/** The most layers a page of the linear view carries: a large worksite has hundreds. */
export const LINEAR_VIEW_MAX_LIMIT = 100;

export class GetLinearViewDto {
  @PageNumber()
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: LINEAR_VIEW_MAX_LIMIT, default: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LINEAR_VIEW_MAX_LIMIT)
  @IsOptional()
  limit?: number;
}

/**
 * The sheet and the quantity column an import is read with (docs/28): in the
 * query, left out for the API's proposal. No upper bound here: one the file
 * does not have is said `sheetUnknown` or `columnUnknown`, as the contract says.
 */
export class ContractImportOptionsDto {
  @ApiPropertyOptional({ description: 'The sheet, from 0 in the workbook’s order', minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sheet?: number;

  @ApiPropertyOptional({ description: 'The quantity column, from 0 (A is 0): one of the preview’s `quantityColumns`', minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quantityColumn?: number;

  @ApiPropertyOptional({ description: 'Import the lines whose quantity is 0, at 0; left out or false, they are skipped and counted. The same for the preview and the import.' })
  @IsOptional()
  // « true » or « false » only: anything else is refused, never read as false.
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  includeZeroRows?: boolean;
}
