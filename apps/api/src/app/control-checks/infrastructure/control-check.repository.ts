import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ControlResult } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient, type TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { boundCheckedAt } from '../domain/control-check-rules';
import { ControlClientIdTakenException, ControlOnParentException, ControlPhotoTakenException } from '../domain/control-check.exceptions';
import { ControlCheckPort, ControlCheckRow, NewControlCheck } from '../domain/control-check.port';

const WITH_PHOTOS = { photos: { orderBy: { position: 'asc' }, select: { fileId: true } } } as const satisfies Prisma.ControlCheckInclude;
type Stored = Prisma.ControlCheckGetPayload<{ include: typeof WITH_PHOTOS }>;

const toRow = (row: Stored): ControlCheckRow => ({
  id: row.id,
  taskId: row.taskId,
  result: row.result as ControlResult,
  comment: row.comment,
  photoFileIds: row.photos.map((photo) => photo.fileId),
  checkedById: row.checkedById,
  checkedByLabel: row.checkedByLabel,
  checkedAt: row.checkedAt.toISOString(),
  clockAdjusted: row.clockAdjusted,
  receivedAt: row.receivedAt.toISOString(),
});

/** A unique index broke, on one of these columns. */
function clash(error: unknown, ...names: string[]): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  const said = Array.isArray(target) ? target.join(',') : String(target ?? '');
  return names.some((name) => said.includes(name));
}

@Injectable()
export class ControlCheckRepository implements ControlCheckPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async taskFacts(taskId: string): Promise<{ worksiteId: string; isControl: boolean } | null> {
    return this.prisma.worksiteTask.findFirst({ where: { id: taskId, worksite: { deletedAt: null } }, select: { worksiteId: true, isControl: true } });
  }

  async findByClientId(clientId: string) {
    const row = await this.prisma.controlCheck.findFirst({ where: { clientId }, include: WITH_PHOTOS });
    return row ? { check: toRow(row), authorId: row.checkedById, requestDigest: row.requestDigest } : null;
  }

  async photoFiles(ids: readonly string[], worksiteId: string, authorId: string): Promise<{ id: string; taken: boolean }[]> {
    const rows = await this.prisma.storedFile.findMany({
      where: { id: { in: [...ids] }, worksiteId, kind: 'control_photo', uploadedById: authorId, worksite: { deletedAt: null } },
      select: { id: true, controlPhoto: { select: { id: true } } },
    });
    return rows.map((row) => ({ id: row.id, taken: row.controlPhoto !== null }));
  }

  async create(check: NewControlCheck): Promise<ControlCheckRow> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The task locked first: two checks of one line at once are taken one
        // after the other, so the progress follows the check `lastCheck` shows.
        // Raw SQL escapes the tenant filter: the lock names the company.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "public"."worksite_tasks"
          WHERE "id" = ${check.taskId}::uuid AND "organization_id" = ${check.organizationId}::uuid
          FOR UPDATE`;
        if (locked.length === 0) {
          throw new ResourceNotFoundException('WorksiteTask', check.taskId);
        }
        // Lines added under it since the check was sent (a phone's queue): read under the lock,
        // which adding a line takes too — one waits for the other, never both.
        if ((await tx.worksiteTask.count({ where: { parentId: check.taskId } })) > 0) {
          throw new ControlOnParentException();
        }
        // Received once the line is held: the later check is the later one.
        const receivedAt = new Date();
        const checked = boundCheckedAt(check.sentAt, receivedAt);
        // The task read inside: its company and worksite are the row's, never the request's.
        const task = await tx.worksiteTask.findUniqueOrThrow({
          where: { id: check.taskId },
          select: { organizationId: true, worksiteId: true, label: true, _count: { select: { contractItems: true } } },
        });
        const created = await tx.controlCheck.create({
          data: {
            organizationId: task.organizationId,
            worksiteId: task.worksiteId,
            taskId: check.taskId,
            result: check.result,
            comment: check.comment,
            checkedById: check.author.id,
            checkedByLabel: check.author.label,
            checkedAt: checked.checkedAt,
            clockAdjusted: checked.adjusted,
            receivedAt,
            clientId: check.clientId,
            requestDigest: check.requestDigest,
            // The photos take their company from the check: the composite key carries it.
            photos: { create: check.photoFileIds.map((fileId, position) => ({ fileId, position })) },
          },
          include: WITH_PHOTOS,
        });
        // The latest check holds: accepted, done; refused, back to nothing — unless the quantities say.
        if (task._count.contractItems === 0) {
          await tx.worksiteTask.update({ where: { id: check.taskId }, data: { progress: check.result === ControlResult.ACCEPTED ? 100 : 0 } });
        }
        // The feed says the result and how many photos — never the comment.
        await ActivityLog.record(tx as unknown as TenantTransaction, task.organizationId, {
          worksiteId: task.worksiteId,
          kind: 'control.checked',
          occurredAt: created.checkedAt,
          actorId: check.author.id,
          task: { id: check.taskId, label: task.label },
          subject: { id: created.id, label: null },
          params: { result: check.result, photoCount: check.photoFileIds.length },
        });
        return toRow(created);
      });
    } catch (error) {
      if (clash(error, 'file_id', 'fileId')) {
        throw new ControlPhotoTakenException();
      }
      if (clash(error, 'client_id', 'clientId')) {
        throw new ControlClientIdTakenException();
      }
      throw error;
    }
  }

  async history(taskId: string): Promise<ControlCheckRow[]> {
    const rows = await this.prisma.controlCheck.findMany({ where: { taskId }, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], include: WITH_PHOTOS });
    return rows.map(toRow);
  }
}
