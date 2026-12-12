import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { HseEventKind, HseSeverity } from '@chantia/shared';
import { HSE_ERRORS } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { HsePhotosRefusedException, HseRequestIdTakenException, HseStaleException, VictimNotOnWorksiteException } from '../domain/hse.exceptions';
import type { HseReportContent } from '../domain/report-content';
import { HseCancelling, HseCorrection, HseEventRow, HsePort, NewHseEvent } from '../domain/hse.port';
import { assignedWorkers, holdOnWorksite, holdPhotos, lockReport } from './hse-locks';
import type { TenantTransaction } from '@shared/prisma/tenant-prisma.client';

/** A report with all that goes with it. */
export const WHOLE_REPORT = {
  victims: { select: { workerId: true, worker: { select: { name: true } } } },
  versions: { select: { at: true, byId: true, reason: true }, orderBy: { version: 'asc' } },
  photos: { select: { fileId: true }, orderBy: { position: 'asc' } },
  actions: {
    select: { id: true, requestId: true, text: true, dueOn: true, ownerId: true, createdById: true, doneAt: true, doneById: true, withdrawnAt: true, withdrawnById: true, withdrawReason: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  closing: { select: { at: true, byId: true, reason: true } },
} as const satisfies Prisma.HseEventInclude;
type Stored = Prisma.HseEventGetPayload<{ include: typeof WHOLE_REPORT }>;

export const toRow = ({ victims, versions, photos, actions, organizationId: _organizationId, ...row }: Stored): HseEventRow => ({
  ...row,
  corrections: versions,
  actions: actions.map((action) => ({ ...action, dueOn: action.dueOn?.toISOString().slice(0, 10) ?? null })),
  photoIds: photos.map((photo) => photo.fileId),
  kind: row.kind as HseEventKind,
  severity: row.severity as HseSeverity | null,
  victims: victims.map((victim) => ({ workerId: victim.workerId, name: victim.worker.name })).sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId)),
});

/** The report locked for a change, with what a version keeps of it; null: none of this company and worksite. */
async function lockEvent(tx: TenantTransaction, organizationId: string, worksiteId: string, eventId: string) {
  if (!(await lockReport(tx, organizationId, worksiteId, eventId))) {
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
    const row = await this.prisma.hseEvent.findFirst({ where: { requestId }, include: WHOLE_REPORT });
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
    const row = await this.prisma.hseEvent.findFirst({ where: { id: eventId, worksiteId }, include: WHOLE_REPORT });
    return row ? toRow(row) : null;
  }

  async events(worksiteId: string, reportedById?: string): Promise<HseEventRow[]> {
    const rows = await this.prisma.hseEvent.findMany({
      where: { worksiteId, ...(reportedById ? { reportedById } : {}) },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      include: WHOLE_REPORT,
    });
    return rows.map(toRow);
  }

  async hasPhoto(worksiteId: string, eventId: string, fileId: string): Promise<boolean> {
    return (await this.prisma.hseEventPhoto.count({ where: { fileId, eventId, worksiteId } })) > 0;
  }

  async team(organizationId: string, worksiteId: string): Promise<{ workerId: string; name: string; qualification: string | null }[]> {
    const byId = new Map((await assignedWorkers(this.prisma, organizationId, worksiteId, null, false)).map((row) => [row.worker_id, row]));
    return [...byId.values()].map((row) => ({ workerId: row.worker_id, name: row.name, qualification: row.qualification }));
  }

  async taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean> {
    return (await this.prisma.worksiteTask.count({ where: { id: taskId, worksiteId } })) > 0;
  }

  async create(event: NewHseEvent): Promise<HseEventRow> {
    const { victims, photoIds, ...data } = event;
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!(await holdOnWorksite(tx, event.organizationId, event.worksiteId, victims))) {
          throw new VictimNotOnWorksiteException();
        }
        if (!(await holdPhotos(tx, event.organizationId, event.worksiteId, event.reportedById, photoIds))) {
          throw new HsePhotosRefusedException();
        }
        const created = await tx.hseEvent.create({
          data: {
            ...data,
            victims: { create: victims.map((workerId) => ({ workerId })) },
            photos: { create: photoIds.map((fileId, position) => ({ fileId, position })) },
          },
          include: WHOLE_REPORT,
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
      if (!(await holdOnWorksite(tx, correction.organizationId, correction.worksiteId, addedVictims))) {
        throw new VictimNotOnWorksiteException();
      }
      // Every photo it has, in any order — none left out — and those added, after them.
      const had = before.photos.map((photo) => photo.fileId);
      if (had.some((fileId) => !correction.photoIds.includes(fileId))) {
        throw new HsePhotosRefusedException(HSE_ERRORS.photoRemoved);
      }
      const addedPhotos = correction.photoIds.filter((fileId) => !had.includes(fileId));
      if (!(await holdPhotos(tx, correction.organizationId, correction.worksiteId, correction.byId, addedPhotos))) {
        throw new HsePhotosRefusedException();
      }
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
      return toRow(await tx.hseEvent.findUniqueOrThrow({ where: { id: before.id }, include: WHOLE_REPORT }));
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
        include: WHOLE_REPORT,
      });
      return toRow(cancelled);
    });
  }
}
