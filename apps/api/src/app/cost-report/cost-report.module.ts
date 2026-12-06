import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { COST_REPORT_HANDLERS } from './application/cost-figures.handlers';
import { COST_FIGURES_PORT } from './domain/cost-figures.port';
import { CostFiguresRepository } from './infrastructure/cost-figures.repository';
import { CostReportController } from './presentation/cost-report.controller';

/** The cost of a worksite (docs/20): the figures, then the finances. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [CostReportController],
  providers: [...COST_REPORT_HANDLERS, { provide: COST_FIGURES_PORT, useClass: CostFiguresRepository }],
})
export class CostReportModule {}
