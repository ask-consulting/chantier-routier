import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { CONTROL_CHECK_HANDLERS } from './application/control-check.handlers';
import { CONTROL_CHECK_PORT } from './domain/control-check.port';
import { ControlCheckRepository } from './infrastructure/control-check.repository';
import { ControlCheckController } from './presentation/control-check.controller';

/** The controls of a worksite's tasks, on the site, with photos (docs/02 §3.7). */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ControlCheckController],
  providers: [...CONTROL_CHECK_HANDLERS, { provide: CONTROL_CHECK_PORT, useClass: ControlCheckRepository }],
})
export class ControlChecksModule {}
