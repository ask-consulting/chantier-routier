import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IMaterialConsumption, Locale, MaterialUnit, WorksiteStatus } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient, type TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { KeyedConsumption } from '../domain/consumption';
import { ConsumptionClientIdClash, ConsumptionPort, LineRefusal, NewConsumption, TaskRefusal, UsableMaterial } from '../domain/consumption.port';

type Tx = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];

const SHOWN = {
  catalogMaterial: { select: { unit: true, translations: { select: { locale: true, label: true } } } },
  material: { select: { unit: true, label: true } },
  replaces: { select: { id: true } },
} as const satisfies Prisma.MaterialConsumptionInclude;
type Stored = Prisma.MaterialConsumptionGetPayload<{ include: typeof SHOWN }>;

const day = (value: Date): string => value.toISOString().slice(0, 10);

const toLine = (row: Stored): IMaterialConsumption => ({
  id: row.id,
  clientId: row.clientId,
  taskId: row.taskId,
  materialId: (row.catalogMaterialId ?? row.materialId)!,
  labels: Object.fromEntries((row.catalogMaterial?.translations ?? []).map((t) => [t.locale, t.label])),
  label: row.material?.label ?? null,
  unit: (row.catalogMaterial?.unit ?? row.material?.unit) as MaterialUnit,
  quantity: row.quantity.toNumber(),
  usedOn: day(row.usedOn),
  recordedByLabel: row.recordedByLabel,
  recordedAt: row.recordedAt.toISOString(),
  cancelledAt: row.cancelledAt?.toISOString() ?? null,
  cancelledByLabel: row.cancelledByLabel,
  replacedById: row.replacedById,
});

/** The key's unique index broke: another request wrote under it first. */
const keyClash = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && String(error.meta?.target ?? '').includes('client_id');

/**
 * The feed's line for a consumption recorded (docs/26 §2): how much, in what
 * unit, of which material, on which task — never a price. The material is
 * named as the company wrote it, or by the catalog's French word, kept as any
 * material's name. A correction is a new line, told as such with its own
 * figures. A cancelling tells nothing: the feed has no kind for it yet.
 */
async function tellFeed(tx: Tx, line: NewConsumption, row: Stored): Promise<void> {
  const task = await tx.worksiteTask.findFirst({ where: { id: line.taskId }, select: { label: true } });
  const material = row.material?.label ?? row.catalogMaterial?.translations.find((one) => one.locale === Locale.FRENCH)?.label ?? null;
  await ActivityLog.record(tx as unknown as TenantTransaction, line.organizationId, {
    worksiteId: line.worksiteId,
    kind: 'consumption.recorded',
    occurredAt: row.recordedAt,
    actorId: line.author.id,
    task: task ? { id: line.taskId, label: task.label } : null,
    subject: { id: row.id, label: material },
    params: { quantity: row.quantity.toNumber(), unit: (row.catalogMaterial?.unit ?? row.material?.unit) as MaterialUnit },
  });
}

@Injectable()
export class ConsumptionRepository implements ConsumptionPort {
  // The tenant-filtered client, by its token: its reads by id and by key count on the filter.
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async usableMaterial(materialId: string): Promise<UsableMaterial | null> {
    const [catalog, own] = await Promise.all([
      this.prisma.catalogMaterial.findUnique({ where: { id: materialId }, select: { id: true, unit: true } }),
      this.prisma.material.findFirst({ where: { id: materialId, deletedAt: null }, select: { id: true, unit: true } }),
    ]);
    if (catalog) {
      return { kind: 'catalog', id: catalog.id, unit: catalog.unit as MaterialUnit };
    }
    return own ? { kind: 'own', id: own.id, unit: own.unit as MaterialUnit } : null;
  }

  async findByClientId(clientId: string): Promise<KeyedConsumption | null> {
    const row = await this.prisma.materialConsumption.findFirst({ where: { clientId }, include: SHOWN });
    return row ? { line: toLine(row), worksiteId: row.worksiteId, authorId: row.recordedById, requestDigest: row.requestDigest, replacesId: row.replaces?.id ?? null } : null;
  }

  async findLine(id: string): Promise<{ worksiteId: string; usedOn: string; cancelled: boolean } | null> {
    const row = await this.prisma.materialConsumption.findFirst({ where: { id }, select: { worksiteId: true, usedOn: true, cancelledAt: true } });
    return row ? { worksiteId: row.worksiteId, usedOn: day(row.usedOn), cancelled: row.cancelledAt !== null } : null;
  }

  record(line: NewConsumption): Promise<TaskRefusal | IMaterialConsumption> {
    return this.written(async (tx) => {
      const refusal = await this.lockTask(tx, line);
      if (refusal) {
        return refusal;
      }
      const created = await this.create(tx, line);
      await tellFeed(tx, line, created);
      return toLine(created);
    });
  }

  cancel(id: string, organizationId: string, by: { id: string; label: string }): Promise<LineRefusal | IMaterialConsumption> {
    return this.prisma.$transaction(async (tx) => {
      const refusal = await this.lockLine(tx, id, organizationId);
      if (refusal) {
        return refusal;
      }
      return toLine(await tx.materialConsumption.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: by.id, cancelledByLabel: by.label }, include: SHOWN }));
    });
  }

  replace(id: string, line: NewConsumption): Promise<TaskRefusal | LineRefusal | IMaterialConsumption> {
    return this.written(async (tx) => {
      // The old line first, then the new one's task: always in this order, never two waiting on each other.
      const old = await this.lockLine(tx, id, line.organizationId);
      if (old) {
        return old;
      }
      const refusal = await this.lockTask(tx, line);
      if (refusal) {
        return refusal;
      }
      const created = await this.create(tx, line);
      await tellFeed(tx, line, created);
      await tx.materialConsumption.update({
        where: { id },
        data: { cancelledAt: created.recordedAt, cancelledById: line.author.id, cancelledByLabel: line.author.label, replacedById: created.id },
      });
      return toLine({ ...created, replaces: { id } });
    });
  }

  async list(worksiteId: string, from: string, to: string, taskId?: string): Promise<IMaterialConsumption[]> {
    const rows = await this.prisma.materialConsumption.findMany({
      where: { worksiteId, usedOn: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) }, ...(taskId ? { taskId } : {}) },
      orderBy: [{ usedOn: 'desc' }, { recordedAt: 'desc' }, { id: 'desc' }],
      include: SHOWN,
    });
    return rows.map(toLine);
  }

  /** A write in one transaction; a key taken meanwhile said as such, for the handler to look again. */
  private async written<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work);
    } catch (error) {
      if (keyClash(error)) {
        throw new ConsumptionClientIdClash();
      }
      throw error;
    }
  }

  /**
   * The task locked, as the planning's edits lock it: a line added under it,
   * or the worksite completed, waits for this write or is seen by it — never
   * both missed. Raw SQL escapes the tenant filter: the lock names the company.
   */
  private async lockTask(tx: Tx, line: NewConsumption): Promise<TaskRefusal | null> {
    const held = await tx.$queryRaw<{ status: string }[]>`
      SELECT "w"."status" FROM "public"."worksite_tasks" "t"
      JOIN "public"."worksites" "w" ON "w"."id" = "t"."worksite_id" AND "w"."organization_id" = ${line.organizationId}::uuid
      WHERE "t"."id" = ${line.taskId}::uuid AND "t"."worksite_id" = ${line.worksiteId}::uuid
        AND "t"."organization_id" = ${line.organizationId}::uuid AND "w"."deleted_at" IS NULL
      FOR NO KEY UPDATE OF "t"`;
    if (held.length === 0) {
      return 'unknown';
    }
    if (held[0]!.status === WorksiteStatus.COMPLETED) {
      return 'completed';
    }
    return (await tx.worksiteTask.count({ where: { parentId: line.taskId } })) > 0 ? 'hasChildren' : null;
  }

  /**
   * The line locked, then what refuses touching it: cancelled already, its
   * worksite completed, or none in the company. Raw SQL escapes the tenant
   * filter: the lock names the company.
   */
  private async lockLine(tx: Tx, id: string, organizationId: string): Promise<LineRefusal | null> {
    const held = await tx.$queryRaw<{ cancelled: boolean; status: string }[]>`
      SELECT "c"."cancelled_at" IS NOT NULL AS "cancelled", "w"."status" FROM "public"."material_consumptions" "c"
      JOIN "public"."worksites" "w" ON "w"."id" = "c"."worksite_id" AND "w"."organization_id" = ${organizationId}::uuid
      WHERE "c"."id" = ${id}::uuid AND "c"."organization_id" = ${organizationId}::uuid AND "w"."deleted_at" IS NULL
      FOR UPDATE OF "c"`;
    if (held.length === 0) {
      return 'unknown';
    }
    if (held[0]!.cancelled) {
      return 'cancelled';
    }
    return held[0]!.status === WorksiteStatus.COMPLETED ? 'completed' : null;
  }

  private create(tx: Tx, line: NewConsumption): Promise<Stored> {
    return tx.materialConsumption.create({
      data: {
        organizationId: line.organizationId,
        worksiteId: line.worksiteId,
        taskId: line.taskId,
        ...(line.material.kind === 'catalog' ? { catalogMaterialId: line.material.id } : { materialId: line.material.id }),
        quantity: line.quantity,
        usedOn: new Date(`${line.usedOn}T00:00:00Z`),
        clientId: line.clientId,
        requestDigest: line.requestDigest,
        recordedById: line.author.id,
        recordedByLabel: line.author.label,
      },
      include: SHOWN,
    });
  }
}
