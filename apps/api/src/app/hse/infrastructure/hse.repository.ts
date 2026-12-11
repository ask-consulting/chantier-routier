import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { HseEventKind, HseSeverity } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { HseRequestIdTakenException, VictimNotOnWorksiteException } from '../domain/hse.exceptions';
import { HseEventRow, HsePort, NewHseEvent } from '../domain/hse.port';

const WITH_VICTIMS = { victims: { select: { workerId: true, worker: { select: { name: true } } } } } as const satisfies Prisma.HseEventInclude;
type Stored = Prisma.HseEventGetPayload<{ include: typeof WITH_VICTIMS }>;

const toRow = ({ victims, organizationId: _organizationId, ...row }: Stored): HseEventRow => ({
  ...row,
  kind: row.kind as HseEventKind,
  severity: row.severity as HseSeverity | null,
  victims: victims.map((victim) => ({ workerId: victim.workerId, name: victim.worker.name })).sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId)),
});

@Injectable()
export class HseRepository implements HsePort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async byRequestId(requestId: string): Promise<HseEventRow | null> {
    const row = await this.prisma.hseEvent.findFirst({ where: { requestId }, include: WITH_VICTIMS });
    return row ? toRow(row) : null;
  }

  async event(worksiteId: string, eventId: string): Promise<HseEventRow | null> {
    const row = await this.prisma.hseEvent.findFirst({ where: { id: eventId, worksiteId }, include: WITH_VICTIMS });
    return row ? toRow(row) : null;
  }

  async events(worksiteId: string, reportedById?: string): Promise<HseEventRow[]> {
    const rows = await this.prisma.hseEvent.findMany({
      where: { worksiteId, ...(reportedById ? { reportedById } : {}) },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      include: WITH_VICTIMS,
    });
    return rows.map(toRow);
  }

  async taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean> {
    return (await this.prisma.worksiteTask.count({ where: { id: taskId, worksiteId } })) > 0;
  }

  async create(event: NewHseEvent): Promise<HseEventRow> {
    const { victims, ...data } = event;
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (victims.length > 0) {
          // Raw SQL escapes the tenant filter: the company is named. The assignments held
          // until the report is written: a team change waits for it, never races it.
          const held = await tx.$queryRaw<{ worker_id: string }[]>`
            SELECT ww."worker_id" FROM "public"."worksite_workers" ww
            JOIN "public"."workers" w ON w."id" = ww."worker_id" AND w."organization_id" = ww."organization_id" AND w."deleted_at" IS NULL
            WHERE ww."organization_id" = ${event.organizationId}::uuid AND ww."worksite_id" = ${event.worksiteId}::uuid
              AND ww."worker_id" = ANY(${victims}::uuid[])
            FOR KEY SHARE OF ww`;
          if (new Set(held.map((row) => row.worker_id)).size !== victims.length) {
            throw new VictimNotOnWorksiteException();
          }
        }
        const created = await tx.hseEvent.create({
          data: { ...data, victims: { create: victims.map((workerId) => ({ workerId })) } },
          include: WITH_VICTIMS,
        });
        // Told in the feed with it (docs/36 §5.3): its kind alone — no severity, no victim, no text.
        const task = created.taskId ? await tx.worksiteTask.findUniqueOrThrow({ where: { id: created.taskId }, select: { id: true, label: true } }) : null;
        await ActivityLog.record(tx, event.organizationId, {
          worksiteId: event.worksiteId,
          kind: 'hse.reported',
          occurredAt: created.reportedAt,
          actorId: event.reportedById,
          task,
          subject: { id: created.id, label: null },
          params: { kind: event.kind },
        });
        return toRow(created);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HseRequestIdTakenException();
      }
      throw error;
    }
  }
}
