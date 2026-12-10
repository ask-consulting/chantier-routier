import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsInt, IsObject, IsOptional, Max, Min } from 'class-validator';
import { CONTRACT_IMPORT_LIMITS, DaoProposalFacts, IDaoProposedItem, IDaoProposedSection, IDaoProposedValue, IPutDaoProposal } from '@chantia/shared';

/**
 * The shape only: each value is checked by `daoProposalOf`, as a reading's
 * is — one rule for what the AI proposes and what a person corrects.
 */
export class PutDaoProposalDto implements IPutDaoProposal {
  @ApiProperty({ description: 'The `version` of the draft read' })
  @IsInt()
  @Min(1)
  // The column's bound: past it, a 400 rather than a database error.
  @Max(2_147_483_647)
  version: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  facts: DaoProposalFacts;

  @ApiPropertyOptional({ type: 'object', nullable: true, additionalProperties: true })
  @IsOptional()
  @IsObject()
  amountExclTax?: IDaoProposedValue<number> | null;

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  @ArrayMaxSize(CONTRACT_IMPORT_LIMITS.sections)
  sections: IDaoProposedSection[];

  @ApiProperty({ type: 'array', items: { type: 'object' } })
  @IsArray()
  @ArrayMaxSize(CONTRACT_IMPORT_LIMITS.rows)
  items: IDaoProposedItem[];
}
