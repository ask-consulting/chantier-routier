import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ControlResult, ILastControlCheck, IWorksiteTask, PlanNodeLevel, siteToday, WorksiteStatus } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewTask, treeOf } from '../../domain/plan-tree';
import { firstFactDays } from './actual-dates';
import { BOX_READ, boxOf, doneByShare, NEW_BOX } from './task-box';
import {
  AddedLine,
  DeletedLine,
  LineChange,
  NewLine,
  WorksitePeriod,
  WorksitePlanRepositoryPort,
} from '../../domain/ports/worksite-plan-repository.port';

/** The level of a line under a parent of this level; `null` under a subtask. */
const LEVEL_UNDER: Record<string, PlanNodeLevel | null> = {
  [PlanNodeLevel.PHASE]: PlanNodeLevel.TASK,
  [PlanNodeLevel.TASK]: PlanNodeLevel.SUBTASK,
  [PlanNodeLevel.SUBTASK]: null,
};

/**
 * What makes a lowest line used: anything on it a line under it would not
 * take — its progress, a control's checks, people, machines, materials,
 * budget, contract items, days, expenses, notes, rates, a lump sum paid, a
 * subcontract. `task-relations.sentinel.spec` holds it to every relation.
 */
export const USES = {
  workers: true,
  equipment: true,
  materials: true,
  timesheets: true,
  expenses: true,
  journalEntries: true,
  rateChanges: true,
  contractItems: true,
  controlChecks: true,
  paidLumpSums: true,
  // What the task used of the materials (docs/25): a record, cancelled or not.
  consumptions: true,
  // A safety report on it (docs/36): a record, kept, cancelled or not.
  hseEvents: true,
  // A subcontract covers lowest lines only (docs/35 §6): none is ever added under one it covers.
  subcontractTasks: true,
} as const;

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
  private readonly logger = new Logger(WorksitePlanRepository.name);

  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async findPeriod(worksiteId: string): Promise<WorksitePeriod | null> {
    const row = await this.prisma.worksite.findFirst({
      where: { id: worksiteId, deletedAt: null },
      select: { plannedStartDate: true, plannedEndDate: true },
    });
    return row ? { start: day(row.plannedStartDate), end: day(row.plannedEndDate) } : null;
  }

  async findTree(worksiteId: string): Promise<IWorksiteTask[]> {
    return (await this.findTrees([worksiteId])).get(worksiteId) ?? [];
  }

  /** The trees of several worksites in one read, by worksite: one absent has no line. */
  async findTrees(worksiteIds: readonly string[]): Promise<Map<string, IWorksiteTask[]>> {
    const rows = await this.prisma.worksiteTask.findMany({
      where: { worksiteId: { in: [...worksiteIds] } },
      orderBy: { sortOrder: 'asc' },
      include: {
        ...BOX_READ,
        // The latest check of a control line: a summary, no link — the photos are the history's.
        controlChecks: {
          orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { result: true, checkedAt: true, checkedByLabel: true, comment: true, clockAdjusted: true, _count: { select: { photos: true } } },
        },
      },
    });
    const taskOfShare = new Map(rows.flatMap((row) => row.contractItems.map((share) => [share.id, row.id] as const)));
    const [done, firstFacts] = await Promise.all([
      doneByShare(this.prisma, [...taskOfShare.keys()]),
      rows.length === 0 ? new Map<string, string>() : firstFactDays(this.prisma, worksiteIds, new Map(rows.map((row) => [row.id, row.worksiteId])), taskOfShare),
    ]);
    const byWorksite = new Map<string, typeof rows>();
    for (const row of rows) {
      const lines = byWorksite.get(row.worksiteId) ?? [];
      lines.push(row);
      byWorksite.set(row.worksiteId, lines);
    }
    return new Map(
      [...byWorksite].map(([worksiteId, lines]) => [
        worksiteId,
        treeOf<(typeof rows)[number], IWorksiteTask>(
          lines,
          (row) => row.id,
          (row) => row.parentId,
          (row, children) => {
            const actualEnd = row.completedAt && siteToday(row.completedAt);
            const started = firstFacts.get(row.id) ?? null;
            return {
              id: row.id,
              level: row.level as PlanNodeLevel,
              label: row.label,
              isControl: row.isControl,
              plannedStart: day(row.plannedStart),
              plannedEnd: day(row.plannedEnd),
              progress: row.progress,
              progressFromQuantities: row._count.contractItems > 0,
              ...(row.isControl ? { lastCheck: lastCheckOf(row.controlChecks[0]) } : {}),
              ...boxOf(row, done),
              // Worked on again after its 100 %: it started no later than it ended.
              actualStart: started && actualEnd && actualEnd < started ? actualEnd : started,
              actualEnd,
              children,
            };
          },
        ),
      ]),
    );
  }

  async createIfEmpty(
    organizationId: string,
    worksiteId: string,
    tasks: NewTask[],
  ): Promise<'created' | 'exists' | 'completed'> {
    return this.prisma.$transaction(async (tx) => {
      // Locks the worksite so that two clicks cannot both find it empty. Raw
      // SQL escapes the tenant filter: the company is named here too, as in
      // every raw query (docs/09), whatever was checked before.
      const site = await tx.$queryRaw<{ status: string }[]>`
        SELECT "status"::text AS "status" FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
      // A completed worksite's planning no longer changes — read under the lock, as every edit.
      if (site[0]?.status === WorksiteStatus.COMPLETED) {
        return 'completed';
      }
      if ((await tx.worksiteTask.count({ where: { worksiteId } })) > 0) {
        return 'exists';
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
      return 'created';
    });
  }

  async deleteAll(worksiteId: string): Promise<'deleted' | 'unknown' | 'completed' | 'contractItems' | 'expenses' | 'paid' | 'records'> {
    const seen = await this.prisma.worksite.findFirst({ where: { id: worksiteId, deletedAt: null }, select: { organizationId: true } });
    if (!seen) {
      return 'unknown';
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The worksite's lock, as every edit of its planning: its state read as it stands.
        const site = await tx.$queryRaw<{ status: string }[]>`
          SELECT "status"::text AS "status" FROM "public"."worksites"
          WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${seen.organizationId}::uuid AND "deleted_at" IS NULL
          FOR NO KEY UPDATE`;
        if (site.length === 0) {
          return 'unknown';
        }
        if (site[0]!.status === WorksiteStatus.COMPLETED) {
          return 'completed';
        }
        await tx.worksiteTask.deleteMany({ where: { worksiteId } });
        return 'deleted';
      });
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
        // A day's history names one of its lines, before or after a move (docs/22);
        // what a task used of the materials (docs/25), and a subcontract covering it (docs/35), hold it too.
        if (['fk_timesheet_corrections_', 'fk_material_consumptions_', 'fk_subcontract_tasks_'].some((key) => constraint.includes(key))) {
          return 'records';
        }
        // A key none of the above knows: a record holds the planning all the same — never a 500, and said by its name.
        this.logger.warn(`A planning kept by a key not known: ${constraint || 'unnamed'}`);
        return 'records';
      }
      throw error;
    }
  }

  async findTaskShape(id: string): Promise<{ hasChildren: boolean; worksiteId: string; isControl: boolean; worksiteCompleted: boolean } | null> {
    const row = await this.prisma.worksiteTask.findFirst({
      where: { id, worksite: { deletedAt: null } },
      select: { worksiteId: true, isControl: true, worksite: { select: { status: true } }, _count: { select: { children: true } } },
    });
    return row
      ? { hasChildren: row._count.children > 0, worksiteId: row.worksiteId, isControl: row.isControl, worksiteCompleted: row.worksite.status === WorksiteStatus.COMPLETED }
      : null;
  }

  async addLine(organizationId: string, worksiteId: string, line: NewLine): Promise<AddedLine> {
    return this.prisma.$transaction(async (tx) => {
      // The worksite's lines, changed one edit at a time — `NO KEY`: its days and costs, written
      // meanwhile, do not wait. Raw SQL names the company (docs/09).
      const site = await tx.$queryRaw<{ status: string }[]>`
        SELECT "status"::text AS "status" FROM "public"."worksites"
        WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL
        FOR NO KEY UPDATE`;
      if (site.length === 0) {
        return { kind: 'unknown', id: worksiteId };
      }
      if (site[0]!.status === WorksiteStatus.COMPLETED) {
        return { kind: 'completed' };
      }
      let level = PlanNodeLevel.PHASE;
      let inherited: { plannedStart: Date | null; plannedEnd: Date | null } = { plannedStart: null, plannedEnd: null };
      if (line.parentId) {
        // Held until the end: a control checked, or a write on it, waits for the line added — or comes first, and is seen.
        await tx.$queryRaw`SELECT 1 FROM "public"."worksite_tasks" WHERE "id" = ${line.parentId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
        const parent = await tx.worksiteTask.findFirst({
          where: { id: line.parentId, worksiteId },
          select: {
            id: true,
            level: true,
            isControl: true,
            progress: true,
            plannedStart: true,
            plannedEnd: true,
            budget: { select: { taskId: true } },
            _count: { select: { children: true, ...USES } },
          },
        });
        if (!parent) {
          return { kind: 'unknown', id: line.parentId };
        }
        const under = LEVEL_UNDER[parent.level];
        if (!under) {
          return { kind: 'tooDeep' };
        }
        const { children, ...uses } = parent._count;
        if (children === 0) {
          // A lowest line about to become a sum: only an untouched one.
          if (parent.isControl || parent.progress > 0 || parent.budget || Object.values(uses).some((count) => count > 0)) {
            return { kind: 'inUse' };
          }
          // Its dates go to its first line, unless that one brings its own; a parent takes its children's.
          inherited = { plannedStart: parent.plannedStart, plannedEnd: parent.plannedEnd };
          await tx.worksiteTask.updateMany({ where: { id: parent.id }, data: { plannedStart: null, plannedEnd: null } });
        }
        level = under;
      }
      const siblings = await tx.worksiteTask.findMany({ where: { worksiteId, parentId: line.parentId }, select: { id: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } });
      let sortOrder = (siblings.at(-1)?.sortOrder ?? 0) + 1;
      if (line.afterId) {
        const after = siblings.find((sibling) => sibling.id === line.afterId);
        if (!after) {
          return (await tx.worksiteTask.count({ where: { id: line.afterId, worksiteId } })) > 0 ? { kind: 'afterNotSibling' } : { kind: 'unknown', id: line.afterId };
        }
        sortOrder = after.sortOrder + 1;
        // Those after it move down one, to make room — by id: no line changes parent here.
        const below = siblings.filter((sibling) => sibling.sortOrder >= sortOrder).map((sibling) => sibling.id);
        await tx.worksiteTask.updateMany({ where: { id: { in: below } }, data: { sortOrder: { increment: 1 } } });
      }
      const dated = line.plannedStart !== null;
      const row = await tx.worksiteTask.create({
        data: {
          organizationId,
          worksiteId,
          parentId: line.parentId,
          level,
          label: line.label,
          sortOrder,
          plannedStart: dated ? date(line.plannedStart) : inherited.plannedStart,
          plannedEnd: dated ? date(line.plannedEnd) : inherited.plannedEnd,
        },
      });
      return {
        kind: 'added',
        task: {
          id: row.id,
          level,
          label: row.label,
          isControl: false,
          plannedStart: day(row.plannedStart),
          plannedEnd: day(row.plannedEnd),
          progress: 0,
          progressFromQuantities: false,
          ...NEW_BOX,
          actualStart: null,
          actualEnd: null,
          children: [],
        },
      };
    });
  }

  async deleteLine(id: string): Promise<DeletedLine> {
    const line = await this.prisma.worksiteTask.findFirst({ where: { id, worksite: { deletedAt: null } }, select: { organizationId: true, worksiteId: true } });
    if (!line) {
      return { kind: 'unknown' };
    }
    const { organizationId, worksiteId } = line;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The worksite's lock, as adding a line takes it: the order of its lines changes one edit at a time.
        const site = await tx.$queryRaw<{ status: string }[]>`
          SELECT "status"::text AS "status" FROM "public"."worksites"
          WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL
          FOR NO KEY UPDATE`;
        if (site.length === 0) {
          return { kind: 'unknown' };
        }
        if (site[0]!.status === WorksiteStatus.COMPLETED) {
          return { kind: 'completed' };
        }
        // The line and every line under it, held: a day, a note or a control written on one of
        // them meanwhile waits for the delete — or came first, and is counted below.
        const held = await tx.$queryRaw<{ id: string }[]>`
          WITH RECURSIVE "subtree" AS (
            SELECT "id" FROM "public"."worksite_tasks"
            WHERE "id" = ${id}::uuid AND "organization_id" = ${organizationId}::uuid AND "worksite_id" = ${worksiteId}::uuid
            UNION ALL
            SELECT "t"."id" FROM "public"."worksite_tasks" "t" JOIN "subtree" "s" ON "t"."parent_id" = "s"."id"
            WHERE "t"."organization_id" = ${organizationId}::uuid
          )
          SELECT "w"."id" FROM "public"."worksite_tasks" "w" WHERE "w"."id" IN (SELECT "id" FROM "subtree") FOR UPDATE`;
        if (held.length === 0) {
          return { kind: 'unknown' };
        }
        const ids = { in: held.map((row) => row.id) };
        // What the database would not keep a line for: days, notes, rates and checks would be
        // cleared or taken with it — counted here, all of them, whatever their state.
        const counts = await Promise.all([
          tx.timesheet.count({ where: { taskId: ids } }),
          tx.expense.count({ where: { taskId: ids } }),
          tx.journalEntry.count({ where: { taskId: ids } }),
          tx.workerRateChange.count({ where: { taskId: ids } }),
          tx.controlCheck.count({ where: { taskId: ids } }),
          tx.payrollMonthLumpSum.count({ where: { taskId: ids } }),
          tx.quantityEntry.count({ where: { share: { taskId: ids } } }),
          tx.materialConsumption.count({ where: { taskId: ids } }),
          tx.hseEvent.count({ where: { taskId: ids } }),
          // A line a contract covers holds an engagement to a third party (docs/35 §6).
          tx.subcontractTask.count({ where: { taskId: ids } }),
          // A day's history names its line, before and after a move, with no key to keep it: counted, never left naming nothing.
          tx.timesheetCorrection.count({ where: { OR: [{ taskId: ids }, { previousTaskId: ids }] } }),
        ]);
        if (counts.some((count) => count > 0)) {
          return { kind: 'records' };
        }
        // Its contract items with no quantity: the links go, the items stay the schedule's.
        await tx.taskContractItem.deleteMany({ where: { taskId: ids } });
        // A task's own quantity (docs/27) was never the schedule's: it goes with its task.
        await tx.contractItem.updateMany({
          where: { worksiteId, origin: 'task', deletedAt: null, number: { in: held.map((row) => `task:${row.id}`) } },
          data: { deletedAt: new Date() },
        });
        // The lines under it go with it (the tree's cascade), and their people, machines, materials, budget.
        await tx.worksiteTask.deleteMany({ where: { id } });
        return { kind: 'deleted', worksiteId, linesBelow: held.length - 1 };
      });
    } catch (error) {
      // A restricting key all the same — whatever it is, a record holds the line: never a 500.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
        // Every known one is counted above: this one is new, and said — its name only, nothing of the row.
        this.logger.warn(`A line kept by a key not counted: ${String(error.meta?.['constraint'] ?? error.meta?.['field_name'] ?? 'unnamed')}`);
        return { kind: 'records' };
      }
      throw error;
    }
  }

  async updateTask(id: string, change: LineChange): Promise<'done' | 'unknown' | 'completed' | 'hasChildren'> {
    const line = await this.prisma.worksiteTask.findFirst({ where: { id, worksite: { deletedAt: null } }, select: { organizationId: true, worksiteId: true } });
    if (!line) {
      return 'unknown';
    }
    return this.prisma.$transaction(async (tx) => {
      // The worksite's lock, as adding a line: its state and the line's children read as they stand.
      const site = await tx.$queryRaw<{ status: string }[]>`
        SELECT "status"::text AS "status" FROM "public"."worksites"
        WHERE "id" = ${line.worksiteId}::uuid AND "organization_id" = ${line.organizationId}::uuid AND "deleted_at" IS NULL
        FOR NO KEY UPDATE`;
      if (site.length === 0) {
        return 'unknown';
      }
      if (site[0]!.status === WorksiteStatus.COMPLETED) {
        return 'completed';
      }
      if (change.plannedStart !== undefined && (await tx.worksiteTask.count({ where: { parentId: id } })) > 0) {
        return 'hasChildren';
      }
      const { count } = await tx.worksiteTask.updateMany({
        where: { id },
        data: {
          ...(change.label === undefined ? {} : { label: change.label }),
          ...(change.plannedStart === undefined ? {} : { plannedStart: date(change.plannedStart), plannedEnd: date(change.plannedEnd ?? null) }),
        },
      });
      return count === 1 ? 'done' : 'unknown';
    });
  }
}
