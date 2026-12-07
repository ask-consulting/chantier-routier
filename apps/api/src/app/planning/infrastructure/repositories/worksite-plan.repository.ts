import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ControlResult, ILastControlCheck, IWorksiteTask, PlanNodeLevel } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewTask, treeOf } from '../../domain/plan-tree';
import {
  WorksitePeriod,
  WorksitePlanRepositoryPort,
} from '../../domain/ports/worksite-plan-repository.port';

const day = (value: Date | null): string | null => value?.toISOString().slice(0, 10) ?? null;
const date = (value: string | null): Date | null =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);

/** A control line's latest check, as the planning shows it; `null` while none was made. */
function lastCheckOf(
  check: { result: string; checkedAt: Date; checkedByLabel: string; comment: string | null; clockAdjusted: boolean; _count: { photos: number } } | undefined,
): ILastControlCheck | null {
  return check
    ? {
        result: check.result as ControlResult,
        checkedAt: check.checkedAt.toISOString(),
        checkedByLabel: check.checkedByLabel,
        comment: check.comment,
        photoCount: check._count.photos,
        clockAdjusted: check.clockAdjusted,
      }
    : null;
}

@Injectable()
export class WorksitePlanRepository implements WorksitePlanRepositoryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async findPeriod(worksiteId: string): Promise<WorksitePeriod | null> {
    const row = await this.prisma.worksite.findFirst({
      where: { id: worksiteId, deletedAt: null },
      select: { plannedStartDate: true, plannedEndDate: true },
    });
    return row ? { start: day(row.plannedStartDate), end: day(row.plannedEndDate) } : null;
  }

  async findTree(worksiteId: string): Promise<IWorksiteTask[]> {
    const rows = await this.prisma.worksiteTask.findMany({
      where: { worksiteId },
      orderBy: { sortOrder: 'asc' },
      include: {
        _count: { select: { contractItems: true } },
        // The latest check of a control line: a summary, no link — the photos are the history's.
        controlChecks: {
          orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { result: true, checkedAt: true, checkedByLabel: true, comment: true, clockAdjusted: true, _count: { select: { photos: true } } },
        },
      },
    });
    return treeOf<(typeof rows)[number], IWorksiteTask>(
      rows,
      (row) => row.id,
      (row) => row.parentId,
      (row, children) => ({
        id: row.id,
        level: row.level as PlanNodeLevel,
        label: row.label,
        isControl: row.isControl,
        plannedStart: day(row.plannedStart),
        plannedEnd: day(row.plannedEnd),
        progress: row.progress,
        progressFromQuantities: row._count.contractItems > 0,
        ...(row.isControl ? { lastCheck: lastCheckOf(row.controlChecks[0]) } : {}),
        children,
      }),
    );
  }

  async createIfEmpty(
    organizationId: string,
    worksiteId: string,
    tasks: NewTask[],
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // Locks the worksite so that two clicks cannot both find it empty. Raw
      // SQL escapes the tenant filter: the company is named here too, as in
      // every raw query (docs/09), whatever was checked before.
      await tx.$queryRaw`SELECT 1 FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
      if ((await tx.worksiteTask.count({ where: { worksiteId } })) > 0) {
        return false;
      }
      await tx.worksiteTask.createMany({
        data: tasks.map((task) => ({
          ...task,
          organizationId,
          worksiteId,
          plannedStart: date(task.plannedStart),
          plannedEnd: date(task.plannedEnd),
        })),
      });
      return true;
    });
  }

  async deleteAll(worksiteId: string): Promise<'deleted' | 'contractItems' | 'expenses' | 'paid'> {
    try {
      await this.prisma.worksiteTask.deleteMany({ where: { worksiteId } });
      return 'deleted';
    } catch (error) {
      // The links to the contract, and the expenses booked on a task, restrict
      // the delete, in the database: no check-then-delete gap for one made in
      // between.
      const constraint = String(
        error instanceof Prisma.PrismaClientKnownRequestError ? (error.meta?.field_name ?? error.meta?.constraint ?? '') : '',
      );
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        if (constraint.includes('task_contract_items')) {
          return 'contractItems';
        }
        if (constraint.includes('fk_expenses_worksite_tasks')) {
          return 'expenses';
        }
        // A lump sum paid in a closed month holds its task (docs/21, step D1).
        if (constraint.includes('fk_payroll_month_lump_sums_worksite_tasks')) {
          return 'paid';
        }
      }
      throw error;
    }
  }

  async findTaskShape(id: string): Promise<{ hasChildren: boolean; worksiteId: string; isControl: boolean } | null> {
    const row = await this.prisma.worksiteTask.findFirst({
      where: { id },
      select: { worksiteId: true, isControl: true, _count: { select: { children: true } } },
    });
    return row ? { hasChildren: row._count.children > 0, worksiteId: row.worksiteId, isControl: row.isControl } : null;
  }

  async updateDates(id: string, plannedStart: string, plannedEnd: string): Promise<void> {
    await this.prisma.worksiteTask.updateMany({
      where: { id },
      data: { plannedStart: date(plannedStart), plannedEnd: date(plannedEnd) },
    });
  }

  async updateProgress(id: string, progress: number, previous?: number): Promise<'done' | 'fromQuantities' | 'changed'> {
    const { count } = await this.prisma.worksiteTask.updateMany({
      where: { id, contractItems: { none: {} }, ...(previous === undefined ? {} : { progress: previous }) },
      data: { progress },
    });
    if (count === 1) {
      return 'done';
    }
    // Which condition failed: the quantities say, or the value read is no longer the line's.
    return (await this.prisma.taskContractItem.count({ where: { taskId: id } })) > 0 ? 'fromQuantities' : 'changed';
  }
}
