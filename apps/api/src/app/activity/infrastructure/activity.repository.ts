import { Inject, Injectable } from '@nestjs/common';
import { siteToday, type ActivityKind } from '@chantia/shared';
import { TENANT_PRISMA, type TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { ActivityCursor } from '../domain/activity-cursor';
import type { ActivityPort, ActivityRow } from '../domain/activity.port';

@Injectable()
export class ActivityRepository implements ActivityPort {
  // The tenant client: the company is the token's, on every read.
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  page(worksiteId: string, { kinds, before, take }: { kinds: readonly ActivityKind[] | null; before: ActivityCursor | null; take: number }): Promise<ActivityRow[]> {
    return this.prisma.activityEvent.findMany({
      where: {
        worksiteId,
        ...(kinds ? { kind: { in: [...kinds] } } : {}),
        // Strictly after the last one read, in the order: the same instant goes on by id — none lost, none twice.
        ...(before ? { OR: [{ occurredAt: { lt: before.occurredAt } }, { occurredAt: before.occurredAt, id: { lt: before.id } }] } : {}),
      },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take,
      select: { id: true, kind: true, occurredAt: true, actorId: true, taskId: true, taskLabel: true, subjectId: true, subjectLabel: true, params: true },
    });
  }

  workerNames(workerIds: readonly string[]): Promise<{ id: string; name: string }[]> {
    if (workerIds.length === 0) {
      return Promise.resolve([]);
    }
    // The tenant client again: an id of another company finds nothing.
    return this.prisma.worker.findMany({ where: { id: { in: [...new Set(workerIds)] }, deletedAt: null }, select: { id: true, name: true } });
  }

  async trackedSince(): Promise<string> {
    const tracking = await this.prisma.activityTracking.findUnique({ where: { id: true }, select: { startedOn: true } });
    return tracking ? tracking.startedOn.toISOString().slice(0, 10) : siteToday(new Date());
  }
}
