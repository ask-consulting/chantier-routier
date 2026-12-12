import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { HSE_LIMITS, ICloseHseEvent, ICreateHseAction, IWithdrawHseAction } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/** As sent: plain text of reasonable size, over lines if need be. Saying something and its length are the decision's, with the contract's own codes. */
const SENT_MAX = 4 * HSE_LIMITS.actionTextMax;

/** `POST …/hse-events/:eventId/actions`: the shape only — what it must say is `hseActionProblems`, after the replay. */
export class CreateHseActionDto implements ICreateHseAction {
  @ApiProperty({ format: 'uuid', description: 'Chosen by the client: sent again by the same person, nothing more is written' })
  @IsUuid()
  requestId!: string;

  @ApiProperty({ description: 'What is to be done' })
  @PlainText({ max: SENT_MAX, multiline: true })
  text!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'One of `GET …/hse-events/owners`' })
  @IsOptional()
  @IsUuid()
  ownerId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-20', description: 'From the site’s today on' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  dueOn?: string | null;
}

/** Why an action is taken back, or a report closed with none. */
export class HseReasonDto implements IWithdrawHseAction, ICloseHseEvent {
  @ApiProperty()
  @PlainText({ max: SENT_MAX, multiline: true })
  reason!: string;
}
