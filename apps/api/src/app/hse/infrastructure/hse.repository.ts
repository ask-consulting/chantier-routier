import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { HseEventKind, HseSeverity } from '@chantia/shared';
import { HSE_ERRORS } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { HsePhotosRefusedException, HseRequestIdTakenException, HseStaleException, VictimNotOnWorksiteException } from '../domain/hse.exceptions';
import type { HseReportContent } from '../domain/report-content';
import { HseCancelling, HseCorrection, HseEventRow, HsePort, NewHseEvent } from '../domain/hse.port';
import type { TenantTransaction } from '@shared/prisma/tenant-prisma.client';

const WITH_VICTIMS = {
  victims: { select: { workerId: true, worker: { select: { name: true } } } },
  versions: { select: { at: true, byId: true, reason: true }, orderBy: { version: 'asc' } },
  photos: { select: { fileId: true }, orderBy: { position: 'asc' } },
} as const satisfies Prisma.HseEventInclude;
type Stored = Prisma.HseEventGetPayload<{ include: typeof WITH_VICTIMS }>;

const toRow = ({ victims, versions, photos, organizationId: _organizationId, ...row }: Stored): HseEventRow => ({
  ...row,
  corrections: versions,
  photoIds: photos.map((photo) => photo.fileId),
  kind: row.kind as HseEventKind,
  severity: row.severity as HseSeverity | null,
  victims: victims.map((victim) => ({ workerId: victim.workerId, name: victim.worker.name })).sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId)),
});

/**
 * The workers assigned to the worksite as it is read — not deleted — the one
 * source of whom a report may name: the team route lists it, the writing
 * checks against it. `only`: those of these ids. `hold`: the assignments
 * read under `FOR KEY SHARE`, until the transaction ends — a team change waits
 * for the report, never races it. Raw SQL escapes the tenant filter: the
 * company is named.
 */
async function assignedWorkers(
  client: TenantTransaction | TenantPrismaClient,
  organizationId: string,
  worksiteId: string,
  only: readonly string[] | null,
  hold: boolean,
): Promise<{ worker_id: string; name: string }[]> {
  return client.$queryRaw<{ worker_id: string; name: string }[]>`
    SELECT ww."worker_id", w."name" FROM "public"."worksite_workers" ww
    JOIN "public"."workers" w ON w."id" = ww."worker_id" AND w."organization_id" = ww."organization_id" AND w."deleted_at" IS NULL
    WHERE ww."organization_id" = ${organizationId}::uuid AND ww."worksite_id" = ${worksiteId}::uuid
      ${only === null ? Prisma.empty : Prisma.sql`AND ww."worker_id" = ANY(${[...only]}::uuid[])`}
    ${hold ? Prisma.sql`FOR KEY SHARE OF ww` : Prisma.empty}`;
}

/** Every one of these victims assigned to the worksite, held (see `assignedWorkers`); one missing: `VictimNotOnWorksiteException`. */
async function holdVictims(tx: TenantTransaction, organizationId: string, worksiteId: string, victims: readonly string[]): Promise<void> {
  if (victims.length === 0) {
    return;
  }
  const held = await assignedWorkers(tx, organizationId, worksiteId, victims, true);
  if (new Set(held.map((row) => row.worker_id)).size !== victims.length) {
    throw new VictimNotOnWorksiteException();
  }
}

/**
 * The photos to attach, their files locked until the transaction ends: each a
 * `hse_photo` of this company and worksite, sent by `uploadedById`. Then, in a
 * statement of its own — it sees an attachment committed while it waited for
 * the lock — none attached anywhere. Otherwise `HsePhotosRefusedException`.
 */
async function holdPhotos(tx: TenantTransaction, organizationId: string, worksiteId: string, uploadedById: string, photoIds: readonly string[]): Promise<void> {
  if (photoIds.length === 0) {
    return;
  }
  const held = await tx.$queryRaw<{ id: string }[]>`
    SELECT f."id" FROM "public"."files" f
    WHERE f."organization_id" = ${organizationId}::uuid AND f."worksite_id" = ${worksiteId}::uuid
      AND f."kind" = 'hse_photo' AND f."uploaded_by_id" = ${uploadedById}::uuid
      AND f."id" = ANY(${[...photoIds]}::uuid[])
    FOR UPDATE OF f`;
  if (new Set(held.map((row) => row.id)).size !== photoIds.length) {
    throw new HsePhotosRefusedException();
  }
  const attached = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM "public"."hse_event_photos" WHERE "file_id" = ANY(${[...photoIds]}::uuid[])`;
  if (attached[0]!.n > 0) {
    throw new HsePhotosRefusedException();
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
  return tx.hseEvent.findUniqueOrThrow({
    where: { id: eventId },
    include: { victims: { select: { workerId: true } }, photos: { select: { fileId: true }, orderBy: { position: 'asc' } } },
  });
}

@Injectable()
export class HseRepository implements HsePort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async byRequestId(requestId: string): Promise<HseEventRow | null> {
    const row = await this.prisma.hseEvent.findFirst({ where: { requestId }, include: WITH_VICTIMS });
    return row ? toRow(row) : null;
  }

  async asReported(eventId: string): Promise<HseReportContent | null> {
    const found = await this.prisma.hseEventVersion.findFirst({
      where: { eventId, version: 1 },
      select: { kind: true, severity: true, occurredAt: true, taskId: true, place: true, description: true, immediateActions: true, victimIds: true, photoIds: true },
    });
    if (!found) {
      return null;
    }
    const { victimIds, ...first } = found;
    return { ...first, kind: first.kind as HseEventKind, severity: first.severity as HseSeverity | null, victims: victimIds };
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

  async hasPhoto(worksiteId: string, eventId: string, fileId: string): Promise<boolean> {
    return (await this.prisma.hseEventPhoto.count({ where: { fileId, eventId, worksiteId } })) > 0;
  }

  async team(organizationId: string, worksiteId: string): Promise<{ workerId: string; name: string }[]> {
    const byId = new Map((await assignedWorkers(this.prisma, organizationId, worksiteId, null, false)).map((row) => [row.worker_id, row.name]));
    return [...byId].map(([workerId, name]) => ({ workerId, name }));
  }

  async taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean> {
    return (await this.prisma.worksiteTask.count({ where: { id: taskId, worksiteId } })) > 0;
  }

  async create(event: NewHseEvent): Promise<HseEventRow> {
    const { victims, photoIds, ...data } = event;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await holdVictims(tx, event.organizationId, event.worksiteId, victims);
        await holdPhotos(tx, event.organizationId, event.worksiteId, event.reportedById, photoIds);
        const created = await tx.hseEvent.create({
          data: {
            ...data,
            victims: { create: victims.map((workerId) => ({ workerId })) },
            photos: { create: photoIds.map((fileId, position) => ({ fileId, position })) },
          },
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
      // Those it names already stay, gone from the worksite or deleted since: only the added ones must be there.
      const named = new Set(before.victims.map((victim) => victim.workerId));
      const addedVictims = correction.victims.filter((workerId) => !named.has(workerId));
      await holdVictims(tx, correction.organizationId, correction.worksiteId, addedVictims);
      // Every photo it has, in any order — none left out — and those added, after them.
      const had = before.photos.map((photo) => photo.fileId);
      if (had.some((fileId) => !correction.photoIds.includes(fileId))) {
        throw new HsePhotosRefusedException(HSE_ERRORS.photoRemoved);
      }
      const addedPhotos = correction.photoIds.filter((fileId) => !had.includes(fileId));
      await holdPhotos(tx, correction.organizationId, correction.worksiteId, correction.byId, addedPhotos);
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
          photoIds: had,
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
      await tx.hseEventVictim.deleteMany({ where: { eventId: before.id, workerId: { notIn: [...correction.victims] } } });
      if (addedVictims.length > 0) {
        await tx.hseEventVictim.createMany({
          data: addedVictims.map((workerId) => ({ eventId: before.id, workerId, organizationId: before.organizationId, worksiteId: before.worksiteId })),
        });
      }
      if (addedPhotos.length > 0) {
        await tx.hseEventPhoto.createMany({
          data: addedPhotos.map((fileId, index) => ({ fileId, eventId: before.id, organizationId: before.organizationId, worksiteId: before.worksiteId, position: had.length + index })),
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
