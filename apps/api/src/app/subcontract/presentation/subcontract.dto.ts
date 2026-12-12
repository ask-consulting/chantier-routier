import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsInt, IsString, Min, ValidateIf } from 'class-validator';
import { ICreateSubcontract, ICreateSubcontractStatement, IUpdateSubcontract, SUBCONTRACT_LABEL_MAX, SUBCONTRACT_REASON_MAX } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/** The lines one contract may cover: far more than any real one. */
export const SUBCONTRACT_TASKS_MAX = 200;
/** A reason as sent: plain text of reasonable size, over lines if need be. Saying something and its length are the handler's, with the contract's codes. */
const REASON_SENT_MAX = 4 * SUBCONTRACT_REASON_MAX;

/**
 * `POST /worksites/:worksiteId/subcontracts`: the shape only. The amount's
 * range, the rate, the lines and the supplier are the handler's, after the
 * replay: a contract sent again is given back before any rule is read.
 */
export class CreateSubcontractDto implements ICreateSubcontract {
  @ApiProperty({ format: 'uuid', description: 'Chosen by the client: sent again by the same author on the same worksite with the same content, the same contract' })
  @IsUuid()
  requestId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  supplierId!: string;

  @ApiProperty({ maxLength: SUBCONTRACT_LABEL_MAX })
  @PlainText({ max: SUBCONTRACT_LABEL_MAX, required: true })
  label!: string;

  @ApiProperty({ description: 'Millimes, excluding tax: 1 to `SUBCONTRACT_AMOUNT_MAX`' })
  @IsInt()
  amount!: number;

  @ApiProperty({ description: 'Basis points, 0 to 10 000' })
  @IsInt()
  retentionRateBp!: number;

  @ApiProperty({ type: [String], description: 'Lowest lines of this worksite’s planning, each once' })
  @IsArray()
  @ArrayMaxSize(SUBCONTRACT_TASKS_MAX)
  @IsUuid({ each: true })
  taskIds!: string[];
}

const sent = (_: object, value: unknown): boolean => value !== undefined;

/** `PATCH /subcontracts/:id`. Left out: unchanged. `null` is refused on each — never a way to clear one. */
export class UpdateSubcontractDto implements IUpdateSubcontract {
  @ApiProperty({ description: 'The `version` read: another change in between gives 409 `stale`' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiPropertyOptional({ description: 'An amendment: needs `amendmentReason`, and `budget:read` on the worksite (403 first without it)' })
  @ValidateIf(sent)
  @IsInt()
  amount?: number;

  @ApiPropertyOptional()
  @ValidateIf(sent)
  @PlainText({ max: REASON_SENT_MAX, multiline: true })
  amendmentReason?: string;

  @ApiPropertyOptional({ maxLength: SUBCONTRACT_LABEL_MAX })
  @ValidateIf(sent)
  @PlainText({ max: SUBCONTRACT_LABEL_MAX, required: true })
  label?: string;

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf(sent)
  @IsArray()
  @ArrayMaxSize(SUBCONTRACT_TASKS_MAX)
  @IsUuid({ each: true })
  taskIds?: string[];
}

/**
 * `POST /subcontracts/:id/statements`: the shape only. The percent's range,
 * the day and the reason are the handler's, after the replay; `basedOn`
 * under the contract's lock.
 */
export class CreateSubcontractStatementDto implements ICreateSubcontractStatement {
  @ApiProperty({ format: 'uuid', description: 'Chosen by the client: sent again by the same author on the same contract, the same statement' })
  @IsUuid()
  requestId!: string;

  @ApiProperty({ format: 'uuid', nullable: true, description: 'The last statement read; null for the first' })
  @ValidateIf((_: object, value: unknown) => value !== null)
  @IsUuid()
  basedOn!: string | null;

  @ApiProperty({ description: '0 to 100, cumulative' })
  @IsInt()
  percent!: number;

  @ApiProperty({ description: 'A day, YYYY-MM-DD, never ahead' })
  @IsString()
  on!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Required when the percent goes down' })
  @ValidateIf((_: object, value: unknown) => value !== null && value !== undefined)
  @PlainText({ max: REASON_SENT_MAX, multiline: true })
  reason?: string | null;
}
