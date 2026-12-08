import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';
import { IPlanProposalInput, PLAN_PROPOSAL_LIMITS } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

/*
 * The shape only, bounded so a body stays small: the rules a line breaks —
 * its label, its key, its item, the limits — are the domain's, which names
 * the line by its key (`params.key`), never by its index.
 */
const TEXT_BOUND = 1_000;

/** A phase's key: one of the families, or one the screen made for a phase added. */
const PHASE_KEY = /^(family:[a-z]+|section:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|new:[\w-]{1,40})$/;
const PHASE_KEY_MAX = 64;

class ProposalTaskDto {
  @ApiProperty({ description: 'The item’s id: the line’s key' })
  @IsString()
  @MaxLength(PHASE_KEY_MAX)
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
  @ApiProperty({ description: '`family:*` or `section:<chapter id>` from the proposal, `new:*` for a phase added. A key only names and groups: nothing is written from it' })
  @IsString()
  @MaxLength(PHASE_KEY_MAX)
  // Only the keys the contract knows: none comes back raw in an error.
  @Matches(PHASE_KEY)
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
