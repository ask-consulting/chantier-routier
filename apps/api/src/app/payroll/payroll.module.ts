import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { PAYROLL_HANDLERS } from './application/payroll.handlers';
import { PAYROLL_PORT } from './domain/payroll.port';
import { PayrollRepository } from './infrastructure/payroll.repository';
import { PayrollController } from './presentation/payroll.controller';

/** The month's pay (docs/21). The workers' rates stay with the workers (`PayrollRatesController`). */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [PayrollController],
  providers: [...PAYROLL_HANDLERS, { provide: PAYROLL_PORT, useClass: PayrollRepository }],
})
export class PayrollModule {}
