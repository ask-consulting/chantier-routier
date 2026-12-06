import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, Matches, Min } from 'class-validator';
import { ExpensePaidFrom, ExpenseType, ICancelExpense, ICreateExpense } from '@chantia/shared';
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
  amount: number;

  @ApiProperty({ example: '2026-12-06', description: 'The day it was paid' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  spentOn: string;

  @ApiPropertyOptional({ nullable: true, example: 'Gasoil pour la niveleuse' })
  @PlainText({ max: 200 })
  @IsOptional()
  label?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Station Agil Ben Arous' })
  @PlainText({ max: 200 })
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
}

export class CancelExpenseDto implements ICancelExpense {
  @ApiProperty({ example: 'Saisie en double' })
  @PlainText({ max: 500, multiline: true })
  reason: string;
}
