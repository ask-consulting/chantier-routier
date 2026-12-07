import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { CONSUMPTION_HANDLERS } from './application/consumption.handlers';
import { CONSUMPTION_PORT } from './domain/consumption.port';
import { ConsumptionRepository } from './infrastructure/consumption.repository';
import { ConsumptionController } from './presentation/consumption.controller';

/** What each task used of the materials, day by day (docs/25). */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ConsumptionController],
  providers: [...CONSUMPTION_HANDLERS, { provide: CONSUMPTION_PORT, useClass: ConsumptionRepository }],
})
export class ConsumptionModule {}
