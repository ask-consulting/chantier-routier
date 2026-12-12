import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { HSE_HANDLERS } from './application/hse.handlers';
import { SAFETY_TALK_HANDLERS } from './application/safety-talk.handlers';
import { HSE_PORT } from './domain/hse.port';
import { SAFETY_TALK_PORT } from './domain/safety-talk.port';
import { HseRepository } from './infrastructure/hse.repository';
import { SafetyTalkRepository } from './infrastructure/safety-talk.repository';
import { HseController } from './presentation/hse.controller';
import { SafetyTalkController } from './presentation/safety-talk.controller';

/** Safety on the worksite (docs/36): the reports and the safety talks, read by right. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [HseController, SafetyTalkController],
  providers: [...HSE_HANDLERS, ...SAFETY_TALK_HANDLERS, { provide: HSE_PORT, useClass: HseRepository }, { provide: SAFETY_TALK_PORT, useClass: SafetyTalkRepository }],
})
export class HseModule {}
