import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { COST_REPORT_HANDLERS } from './application/cost-figures.handlers';
import { TASK_BUDGET_HANDLERS } from './application/task-budget.handlers';
import { COST_FIGURES_PORT } from './domain/cost-figures.port';
import { COST_FINANCES_PORT } from './domain/cost-finances.port';
import { CostFiguresRepository } from './infrastructure/cost-figures.repository';
import { CostFinancesRepository } from './infrastructure/cost-finances.repository';
import { CostReportController } from './presentation/cost-report.controller';

/** The cost of a worksite (docs/20): the figures, then the finances. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [CostReportController],
  providers: [...COST_REPORT_HANDLERS, ...TASK_BUDGET_HANDLERS, { provide: COST_FIGURES_PORT, useClass: CostFiguresRepository },
    { provide: COST_FINANCES_PORT, useClass: CostFinancesRepository },
  ],
})
export class CostReportModule {}
