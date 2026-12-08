import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { COMPLETION_HANDLERS } from './application/completion.handlers';
import { COMPLETION_PORT } from './domain/completion.port';
import { CompletionRepository } from './infrastructure/completion.repository';
import { CompletionController } from './presentation/completion.controller';

/** The box « done » of a task and its history (docs/27). */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [CompletionController],
  providers: [...COMPLETION_HANDLERS, { provide: COMPLETION_PORT, useClass: CompletionRepository }],
})
export class ProgressModule {}
