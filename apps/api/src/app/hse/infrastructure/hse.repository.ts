import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { HseEventKind, HseSeverity } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { HseRequestIdTakenException, HseStaleException, VictimNotOnWorksiteException } from '../domain/hse.exceptions';
import { HseCancelling, HseCorrection, HseEventRow, HsePort, NewHseEvent } from '../domain/hse.port';
import type { TenantTransaction } from '@shared/prisma/tenant-prisma.client';

const WITH_VICTIMS = {
  victims: { select: { workerId: true, worker: { select: { name: true } } } },
  versions: { select: { at: true, byId: true, reason: true }, orderBy: { version: 'asc' } },
} as const satisfies Prisma.HseEventInclude;
type Stored = Prisma.HseEventGetPayload<{ include: typeof WITH_VICTIMS }>;

const toRow = ({ victims, versions, organizationId: _organizationId, ...row }: Stored): HseEventRow => ({
  ...row,
  corrections: versions,
  kind: row.kind as HseEventKind,
  severity: row.severity as HseSeverity | null,
  victims: victims.map((victim) => ({ workerId: victim.workerId, name: victim.worker.name })).sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId)),
});

/**
 * The victims' assignments to the worksite, held until the transaction ends:
 * a team change waits for the report, never races it. Raw SQL escapes the
 * tenant filter: the company is named. One missing: `VictimNotOnWorksiteException`.
 */
async function holdVictims(tx: TenantTransaction, organizationId: string, worksiteId: string, victims: readonly string[]): Promise<void> {
  if (victims.length === 0) {
    return;
  }
  const held = await tx.$queryRaw<{ worker_id: string }[]>`
    SELECT ww."worker_id" FROM "public"."worksite_workers" ww
    JOIN "public"."workers" w ON w."id" = ww."worker_id" AND w."organization_id" = ww."organization_id" AND w."deleted_at" IS NULL
    WHERE ww."organization_id" = ${organizationId}::uuid AND ww."worksite_id" = ${worksiteId}::uuid
      AND ww."worker_id" = ANY(${[...victims]}::uuid[])
    FOR KEY SHARE OF ww`;
  if (new Set(held.map((row) => row.worker_id)).size !== victims.length) {
    throw new VictimNotOnWorksiteException();
  }
}

/** The report locked for a change, with what a version keeps of it; null: none of this company and worksite. */
async function lockEvent(tx: TenantTransaction, organizationId: string, worksiteId: string, eventId: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "public"."hse_events"
    WHERE "id" = ${eventId}::uuid AND "organization_id" = ${organizationId}::uuid AND "worksite_id" = ${worksiteId}::uuid
    FOR UPDATE`;
  if (locked.length === 0) {
    return null;
  }
  return tx.hseEvent.findUniqueOrThrow({ where: { id: eventId }, include: { victims: { select: { workerId: true } } } });
}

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
        await holdVictims(tx, event.organizationId, event.worksiteId, victims);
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

  async correct(correction: HseCorrection): Promise<HseEventRow | null> {
    return this.prisma.$transaction(async (tx) => {
      const before = await lockEvent(tx, correction.organizationId, correction.worksiteId, correction.eventId);
      if (!before) {
        return null;
      }
      if (before.cancelledAt !== null || before.updatedAt.getTime() !== correction.readAt.getTime()) {
        throw new HseStaleException();
      }
      await holdVictims(tx, correction.organizationId, correction.worksiteId, correction.victims);
      // What it said, kept first: the trigger takes no change without it.
      await tx.hseEventVersion.create({
        data: {
          organizationId: before.organizationId,
          worksiteId: before.worksiteId,
          eventId: before.id,
          version: before.version,
          kind: before.kind,
          severity: before.severity,
          occurredAt: before.occurredAt,
          taskId: before.taskId,
          place: before.place,
          description: before.description,
          immediateActions: before.immediateActions,
          victimIds: before.victims.map((victim) => victim.workerId).sort(),
          byId: correction.byId,
          reason: correction.reason,
        },
      });
      await tx.hseEvent.update({
        where: { id: before.id },
        data: {
          version: before.version + 1,
          kind: correction.kind,
          severity: correction.severity,
          occurredAt: correction.occurredAt,
          taskId: correction.taskId,
          place: correction.place,
          description: correction.description,
          immediateActions: correction.immediateActions,
        },
      });
      const kept = new Set(before.victims.map((victim) => victim.workerId));
      const wanted = new Set(correction.victims);
      await tx.hseEventVictim.deleteMany({ where: { eventId: before.id, workerId: { notIn: [...wanted] } } });
      const added = [...wanted].filter((workerId) => !kept.has(workerId));
      if (added.length > 0) {
        await tx.hseEventVictim.createMany({
          data: added.map((workerId) => ({ eventId: before.id, workerId, organizationId: before.organizationId, worksiteId: before.worksiteId })),
        });
      }
      return toRow(await tx.hseEvent.findUniqueOrThrow({ where: { id: before.id }, include: WITH_VICTIMS }));
    });
  }

  async cancel(cancelling: HseCancelling): Promise<HseEventRow | null> {
    return this.prisma.$transaction(async (tx) => {
      const before = await lockEvent(tx, cancelling.organizationId, cancelling.worksiteId, cancelling.eventId);
      if (!before) {
        return null;
      }
      if (before.cancelledAt !== null) {
        throw new HseStaleException();
      }
      const cancelled = await tx.hseEvent.update({
        where: { id: before.id },
        data: { cancelledAt: new Date(), cancelledById: cancelling.byId, cancelReason: cancelling.reason },
        include: WITH_VICTIMS,
      });
      return toRow(cancelled);
    });
  }
}
