import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { JOURNAL_HANDLERS } from './application/journal.handlers';
import { JOURNAL_PORT } from './domain/journal.port';
import { JournalRepository } from './infrastructure/journal.repository';
import { JournalController } from './presentation/journal.controller';

/** The site journal, step 1 (docs/19): the page of the day. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [JournalController],
  providers: [...JOURNAL_HANDLERS, { provide: JOURNAL_PORT, useClass: JournalRepository }],
})
export class JournalModule {}
