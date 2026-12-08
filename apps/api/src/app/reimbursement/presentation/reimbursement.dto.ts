import { ApiProperty } from '@nestjs/swagger';
import { IsIn, Matches, Max, Min } from 'class-validator';
import { EXPENSE_AMOUNT_MAX, EXPENSE_REASON_MAX, ICancelReimbursement, IRecordReimbursement, REIMBURSEMENT_VIA, ReimbursementVia } from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

export class RecordReimbursementDto implements IRecordReimbursement {
  @ApiProperty({ format: 'uuid', description: 'The person paid back: one with an expense from their own pocket' })
  @IsUuid()
  userId: string;

  @ApiProperty({ description: 'In millimes; part of what is owed, never more', example: 35000 })
  @IsMoney()
  @Min(1)
  @Max(EXPENSE_AMOUNT_MAX)
  amount: number;

  @ApiProperty({ example: '2026-12-07', description: 'The day it was paid, not after today on Tunis time' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  paidOn: string;

  @ApiProperty({ enum: REIMBURSEMENT_VIA })
  @IsIn(REIMBURSEMENT_VIA)
  via: ReimbursementVia;

  @ApiProperty({ format: 'uuid', description: 'The request’s own key: sent again with the same content, the same paying back (200)' })
  @IsUuid()
  clientId: string;
}

export class CancelReimbursementDto implements ICancelReimbursement {
  @ApiProperty({ example: 'Saisi en double' })
  @PlainText({ max: EXPENSE_REASON_MAX, multiline: true, required: true })
  reason: string;
}
