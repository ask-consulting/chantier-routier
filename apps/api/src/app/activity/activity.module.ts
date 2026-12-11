import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { ACTIVITY_HANDLERS } from './application/activity.handlers';
import { ACTIVITY_PORT } from './domain/activity.port';
import { ActivityRepository } from './infrastructure/activity.repository';
import { ActivityController } from './presentation/activity.controller';

/** The worksite's activity feed (docs/26): its read. Its writes ride with each module's own, through `ActivityLog`. */
@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ActivityController],
  providers: [...ACTIVITY_HANDLERS, { provide: ACTIVITY_PORT, useClass: ActivityRepository }],
})
export class ActivityModule {}
