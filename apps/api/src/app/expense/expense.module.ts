import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  CancelExpenseHandler,
  GetExpenseEquipmentHandler,
  GetExpenseReceiptHandler,
  GetExpensesHandler,
  GetExpenseWorkersHandler,
  GetMyExpensesHandler,
  RecordExpenseHandler,
} from './application/expense.handlers';
import { EXPENSE_PORT } from './domain/expense.port';
import { ExpenseRepository } from './infrastructure/expense.repository';
import { ExpenseController } from './presentation/expense.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ExpenseController],
  providers: [
    RecordExpenseHandler,
    CancelExpenseHandler,
    GetExpensesHandler,
    GetMyExpensesHandler,
    GetExpenseWorkersHandler,
    GetExpenseEquipmentHandler,
    GetExpenseReceiptHandler,
    { provide: EXPENSE_PORT, useClass: ExpenseRepository },
  ],
})
export class ExpenseModule {}
