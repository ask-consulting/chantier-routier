import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { HSE_HANDLERS } from './application/hse.handlers';
import { HSE_PORT } from './domain/hse.port';
import { HseRepository } from './infrastructure/hse.repository';
import { HseController } from './presentation/hse.controller';

/** Safety on the worksite (docs/36): the reports, read by right. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [HseController],
  providers: [...HSE_HANDLERS, { provide: HSE_PORT, useClass: HseRepository }],
})
export class HseModule {}
