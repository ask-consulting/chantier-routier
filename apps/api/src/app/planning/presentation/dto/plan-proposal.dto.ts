import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, MaxLength, ValidateNested } from 'class-validator';
import { IPlanProposalInput, PLAN_PROPOSAL_LIMITS } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

/*
 * The shape only, bounded so a body stays small: the rules a line breaks —
 * its label, its key, its item, the limits — are the domain's, which names
 * the line by its key (`params.key`), never by its index.
 */
const TEXT_BOUND = 1_000;

class ProposalTaskDto {
  @ApiProperty({ description: 'The item’s id: the line’s key' })
  @IsString()
  @MaxLength(TEXT_BOUND)
  key!: string;

  @ApiProperty()
  @IsUuid()
  contractItemId!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(TEXT_BOUND)
  label!: string;
}

class ProposalPhaseDto {
  @ApiProperty({ description: '`family:*` from the proposal, `new:*` for a phase added' })
  @IsString()
  @MaxLength(TEXT_BOUND)
  key!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(TEXT_BOUND)
  label!: string;

  @ApiProperty({ type: [ProposalTaskDto] })
  @IsArray()
  @ArrayMaxSize(PLAN_PROPOSAL_LIMITS.tasks * 2)
  @ValidateNested({ each: true })
  @Type(() => ProposalTaskDto)
  tasks!: ProposalTaskDto[];
}

export class PlanProposalInputDto implements IPlanProposalInput {
  @ApiProperty({ description: 'As the proposal gave it' })
  @IsString()
  @MaxLength(TEXT_BOUND)
  contractVersion!: string;

  @ApiProperty({ type: [ProposalPhaseDto] })
  @IsArray()
  @ArrayMaxSize(PLAN_PROPOSAL_LIMITS.phases * 2)
  @ValidateNested({ each: true })
  @Type(() => ProposalPhaseDto)
  phases!: ProposalPhaseDto[];
}
