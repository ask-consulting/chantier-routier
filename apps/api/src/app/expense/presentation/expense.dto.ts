import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, Matches, Max, Min } from 'class-validator';
import {
  EXPENSE_AMOUNT_MAX,
  EXPENSE_LABEL_MAX,
  EXPENSE_REASON_MAX,
  EXPENSE_SUPPLIER_MAX,
  ExpensePaidFrom,
  ExpenseType,
  ICancelExpense,
  ICreateExpense,
} from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

export class RecordExpenseDto implements ICreateExpense {
  @ApiPropertyOptional({
    nullable: true,
    format: 'uuid',
    description: 'The entry’s own key, made on the phone: sent again with the same content, the same expense (200)',
  })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;

  @ApiProperty({ enum: ExpenseType })
  @IsEnum(ExpenseType)
  type: ExpenseType;

  @ApiProperty({ description: 'In the currency’s smallest unit (millimes)', example: 350500 })
  @IsMoney()
  @Min(1)
  @Max(EXPENSE_AMOUNT_MAX)
  amount: number;

  @ApiProperty({ example: '2026-12-06', description: 'The day it was paid' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  spentOn: string;

  @ApiPropertyOptional({ nullable: true, example: 'Gasoil pour la niveleuse' })
  @PlainText({ max: EXPENSE_LABEL_MAX })
  @IsOptional()
  label?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Station Agil Ben Arous' })
  @PlainText({ max: EXPENSE_SUPPLIER_MAX })
  @IsOptional()
  supplier?: string | null;

  @ApiProperty({ enum: ExpensePaidFrom })
  @IsEnum(ExpensePaidFrom)
  paidFrom: ExpensePaidFrom;

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'A task of the worksite; none: its general costs' })
  @IsUuid()
  @IsOptional()
  taskId?: string | null;

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'A file sent to the worksite as `expense_receipt`' })
  @IsUuid()
  @IsOptional()
  receiptFileId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    format: 'uuid',
    description: 'On an advance only: the worker who receives it, one ever on this worksite (`GET …/expenses/workers`)',
  })
  @IsUuid()
  @IsOptional()
  workerId?: string | null;

  @ApiPropertyOptional({ nullable: true, format: 'uuid', description: 'On a `subcontracting` payment only: the contract it pays, of this worksite (docs/35 §3.4)' })
  @IsUuid()
  @IsOptional()
  subcontractId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    format: 'uuid',
    description: 'On a `fuel` or `repair` expense only: the machine it pays, assigned to this worksite on `spentOn` (`GET …/expenses/equipment`)',
  })
  @IsUuid()
  @IsOptional()
  equipmentId?: string | null;
}

export class CancelExpenseDto implements ICancelExpense {
  @ApiProperty({ example: 'Saisie en double' })
  @PlainText({ max: EXPENSE_REASON_MAX, multiline: true, required: true })
  reason: string;
}
