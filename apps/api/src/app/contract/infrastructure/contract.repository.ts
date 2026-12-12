import { Inject, Injectable } from '@nestjs/common';
import { ActivityLog } from '@shared/activity/activity-log';
import { Prisma } from '@prisma/client';
import {
  ContractItemOrigin,
  WorksiteStatus,
  extentOf,
  ILinearView,
  IPkStretch,
  layerProgressOf,
  pkStretch,
  ICreateContractItem,
  IContractItem,
  IContractSection,
  IQuantityCorrection,
  IQuantityEntry,
  ITaskContractItem,
  ITaskContractItemShare,
  IUpdateTaskOwnMeasure,
  IUpdateContractItem,
  itemAllocation,
  lineValue,
  taskProgressFromQuantities,
  IContractImportLine,
  IContractImportSection,
} from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import {
  ContractItemNumberTakenException,
  ContractItemRemovedException,
  QuantityClientIdTakenException,
  ShareMeasuredException,
  ShareRemovedException,
  ScheduleClosedException,
  TaskHasOwnMeasureException,
  TaskMarkedDoneException,
  WorksiteCompletedException,
} from '../domain/contract.exceptions';
import { ContractPort, Corrector, EntryRef, OwnMeasureOutcome, QuantityKey, ShareRef } from '../domain/contract.port';
import { QuantityCorrectionData, QuantityEntryData } from '../domain/quantity-entry';
import { ContractImportRejectedException } from '../domain/contract-import.exceptions';
import { plainHeader } from '../domain/contract-import';

/** The entry's key taken meanwhile: another request with the same key, written first. */
function isClientIdClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return Array.isArray(target) ? target.some((name) => String(name).includes('client_id') || name === 'clientId') : String(target).includes('client_id');
}

/** The partial unique index on the number — named or by its columns, as the driver reports it. */
function isNumberClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return Array.isArray(target) ? target.includes('number') : String(target).includes('number');
}

/**
 * Whether the worksite is completed, read under a share lock: a closure in
 * progress waits for the write that asked, or the write sees it closed.
 * Raw SQL escapes the tenant filter: the company is named here too.
 */
async function isCompleted(
  tx: Pick<TenantTransaction, '$queryRaw'>,
  organizationId: string,
  worksiteId: string,
): Promise<boolean> {
  const [site] = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS "status" FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR SHARE`;
  return site?.status === WorksiteStatus.COMPLETED;
}

/**
 * Locks a task until the end of the transaction. Every write on the schedule
 * takes its locks in one order: the worksite (shared, `isCompleted`), then
 * its tasks (by id), then the item — so that two of them never wait on each
 * other in a circle. A write may skip a link of the chain, never go back up
 * it. Off the chain, before it: a quantity entry, locked first by its
 * correction alone. Harmless while no other write locks an entry; a new one
 * that does must take it first too, never in the middle of the chain. Raw
 * SQL: the company is named here too.
 */
async function lockTask(tx: Pick<TenantTransaction, '$queryRaw'>, organizationId: string, taskId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "public"."worksite_tasks" WHERE "id" = ${taskId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
}

/**
 * Locks an item, last in the order (see `lockTask`): shared by whoever
 * measures with it, exclusive for whoever changes its price or deletes it.
 */
async function lockItem(
  tx: Pick<TenantTransaction, '$queryRaw'>,
  organizationId: string,
  itemId: string,
  mode: 'share' | 'update',
): Promise<void> {
  if (mode === 'share') {
    await tx.$queryRaw`SELECT 1 FROM "public"."contract_items" WHERE "id" = ${itemId}::uuid AND "organization_id" = ${organizationId}::uuid FOR SHARE`;
  } else {
    await tx.$queryRaw`SELECT 1 FROM "public"."contract_items" WHERE "id" = ${itemId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
  }
}

/** An item's tasks changed between their reading and their locking: read again, from the start. */
class TasksMoved extends Error {}

/** How many times an item's change starts over when its tasks move under it. */
const ITEM_WRITE_ROUNDS = 3;

/** How long an import's transaction may take: 2 000 items, one by one. */
const IMPORT_TRANSACTION_MS = 20_000;

/** The quantities of a share restrict its delete, in the database. */
function isMeasuredShare(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2003' &&
    String(error.meta?.constraint ?? error.meta?.field_name ?? '').includes('fk_quantity_entries_task_contract_items')
  );
}

/**
 * The schedule's items as they stand: a deleted one is gone, and a task's own
 * quantity (origin `task`, docs/27) never was one — never listed, read,
 * changed, deleted, linked or counted by an import from here.
 */
const current = { deletedAt: null, origin: { not: 'task' } } as const;
const withShares = { tasks: { select: { id: true, plannedQuantity: true } } } as const;
type ItemRow = Prisma.ContractItemGetPayload<{ include: typeof withShares }>;
/** The client inside an interactive transaction of the tenant client. */
export type TenantTransaction = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];
type Db = TenantPrismaClient | TenantTransaction;

/** What was recorded on each share, summed in the database. */
async function doneByShare(db: Db, shareIds: readonly string[]): Promise<Map<string, number>> {
  if (shareIds.length === 0) {
    return new Map();
  }
  const sums = await db.quantityEntry.groupBy({
    by: ['taskContractItemId'],
    where: { taskContractItemId: { in: [...shareIds] } },
    _sum: { quantity: true },
  });
  return new Map(sums.map((sum) => [sum.taskContractItemId, sum._sum.quantity?.toNumber() ?? 0]));
}

function toItem(row: ItemRow, done: Map<string, number>): IContractItem {
  const unitPrice = Number(row.unitPrice);
  const contractQuantity = row.contractQuantity.toNumber();
  const { allocated, overAllocated } = itemAllocation(
    contractQuantity,
    row.tasks.map((share) => share.plannedQuantity.toNumber()),
  );
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    number: row.number,
    label: row.label,
    unit: row.unit,
    unitPrice,
    contractQuantity,
    contractValue: lineValue(contractQuantity, unitPrice),
    origin: row.origin as ContractItemOrigin,
    position: row.position,
    allocated,
    overAllocated,
    done: Math.round(row.tasks.reduce((sum, share) => sum + (done.get(share.id) ?? 0), 0) * 1000) / 1000,
    sectionId: row.sectionId,
  };
}

const shareInclude = {
  contractItem: {
    select: {
      number: true,
      label: true,
      unit: true,
      unitPrice: true,
      // Through the item's own link: the composite key keeps it on its worksite and company.
      section: { select: { id: true, number: true, label: true, position: true } },
      origin: true,
    },
  },
  // A task's own quantity is named by its task, as it is called now (docs/27).
  task: { select: { label: true } },
} as const;
type ShareRow = Prisma.TaskContractItemGetPayload<{ include: typeof shareInclude }>;

function toShare(row: ShareRow, done: Map<string, number>): ITaskContractItem {
  const plannedQuantity = row.plannedQuantity.toNumber();
  const unitPrice = Number(row.contractItem.unitPrice);
  return {
    id: row.id,
    taskId: row.taskId,
    contractItemId: row.contractItemId,
    number: row.contractItem.number,
    label: row.contractItem.origin === 'task' ? row.task.label : row.contractItem.label,
    unit: row.contractItem.unit,
    plannedQuantity,
    plannedPkStartM: row.plannedPkStartM,
    plannedPkEndM: row.plannedPkEndM,
    dailyRate: row.dailyRate === null ? null : row.dailyRate.toNumber(),
    done: done.get(row.id) ?? 0,
    unitPrice,
    plannedValue: lineValue(plannedQuantity, unitPrice),
    section: row.contractItem.section,
    ownMeasure: row.contractItem.origin === ContractItemOrigin.TASK,
  };
}

const entryInclude = {
  share: { select: { taskId: true, contractItemId: true } },
  _count: { select: { corrections: true } },
} as const;
type EntryRow = Prisma.QuantityEntryGetPayload<{ include: typeof entryInclude }>;

function toEntry(row: EntryRow): IQuantityEntry {
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    taskId: row.share.taskId,
    contractItemId: row.share.contractItemId,
    taskContractItemId: row.taskContractItemId,
    doneOn: row.doneOn.toISOString().slice(0, 10),
    quantity: row.quantity.toNumber(),
    pkStartM: row.pkStartM,
    pkEndM: row.pkEndM,
    note: row.note,
    enteredById: row.enteredById,
    createdAt: row.createdAt.toISOString(),
    corrections: row._count.corrections,
  };
}

const day = (value: Date) => value.toISOString().slice(0, 10);
const asDay = (value: string) => new Date(`${value}T00:00:00Z`);

function toCorrection(row: Prisma.QuantityCorrectionGetPayload<object>): IQuantityCorrection {
  return {
    id: row.id,
    quantityEntryId: row.quantityEntryId,
    correctedById: row.correctedById,
    correctedByLabel: row.correctedByLabel,
    previous: {
      doneOn: day(row.previousDoneOn),
      quantity: row.previousQuantity.toNumber(),
      pkStartM: row.previousPkStartM,
      pkEndM: row.previousPkEndM,
    },
    doneOn: day(row.doneOn),
    quantity: row.quantity.toNumber(),
    pkStartM: row.pkStartM,
    pkEndM: row.pkEndM,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * A linked task's progress is its quantities': written on the task itself, in
 * the transaction that changes them, so that every reader of the planning
 * sees it without knowing where it comes from. The tasks are locked first, in
 * a fixed order: two writes on one task run one after the other, and count
 * each other.
 */
async function recomputeProgress(tx: TenantTransaction, organizationId: string, taskIds: readonly string[]): Promise<void> {
  for (const taskId of [...new Set(taskIds)].sort()) {
    await lockTask(tx, organizationId, taskId);
    const shares = await tx.taskContractItem.findMany({
      where: { taskId },
      select: { id: true, plannedQuantity: true, contractItem: { select: { unitPrice: true } } },
    });
    const done = await doneByShare(
      tx,
      shares.map((share) => share.id),
    );
    const progress = taskProgressFromQuantities(
      shares.map((share) => ({
        planned: share.plannedQuantity.toNumber(),
        done: done.get(share.id) ?? 0,
        unitPrice: Number(share.contractItem.unitPrice),
      })),
    );
    // No line that weighs anything: the progress stays as it was entered.
    if (progress !== null) {
      await tx.worksiteTask.updateMany({ where: { id: taskId }, data: { progress } });
    }
  }
}

/**
 * An import's chapters and items, in the transaction given: the import's route
 * and a tender file's validation (docs/29) write them by this one code. The
 * worksite first, as every write of the schedule.
 */
export async function writeContractItems(
  tx: TenantTransaction,
  organizationId: string,
  worksiteId: string,
  lines: readonly IContractImportLine[],
  sections: readonly IContractImportSection[],
): Promise<{ created: number; sections: number }> {
  // Not shared, as other writes take it: two imports at once would both
  // create chapter « A » — the second waits, then finds it.
  const [site] = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS "status" FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR NO KEY UPDATE`;
  if (!site) {
    throw new ResourceNotFoundException('Worksite', worksiteId);
  }
  if (site.status === WorksiteStatus.COMPLETED) {
    throw new ScheduleClosedException('file');
  }
  const sectionIds = await placeSections(tx, organizationId, worksiteId, sections);
  // The worksite's company was checked by the lock above: its rows are read by its id, as the routes always did.
  const last = await tx.contractItem.aggregate({ where: { worksiteId }, _max: { position: true } });
  let position = last._max.position ?? 0;
  // One by one, to say which line a number taken meanwhile is on: the
  // partial unique index is the judge, and the transaction undoes the rest.
  for (const line of lines) {
    position += 1;
    try {
      await tx.contractItem.create({
        data: {
          organizationId,
          worksiteId,
          number: line.number,
          label: line.label,
          unit: line.unit,
          unitPrice: BigInt(line.unitPrice ?? 0),
          contractQuantity: line.contractQuantity,
          position,
          // Only the scalar, and only an id read on this worksite or created on it just now.
          sectionId: line.sectionKey ? (sectionIds.ids.get(line.sectionKey) ?? null) : null,
        },
      });
    } catch (error) {
      if (isNumberClash(error)) {
        throw new ContractImportRejectedException([
          { row: line.row, field: 'number', code: 'contractImport.errors.numberTaken' },
        ]);
      }
      throw error;
    }
  }
  return { created: lines.length, sections: sectionIds.created };
}

/** The chapters of an import, by key: the worksite's own reused, the others created after them. */
async function placeSections(
  tx: TenantTransaction,
  organizationId: string,
  worksiteId: string,
  sections: readonly IContractImportSection[],
): Promise<{ ids: Map<string, string>; created: number }> {
  const ids = new Map<string, string>();
  if (sections.length === 0) {
    return { ids, created: 0 };
  }
  const existing = await tx.contractSection.findMany({
    where: { worksiteId },
    select: { id: true, number: true, label: true, position: true },
  });
  // Each label simplified once: a chapter is found by its number, or, unnumbered, by its label.
  const byNumber = new Map<string, string>();
  const byLabel = new Map<string, string>();
  const keep = (kept: { id: string; number: string | null; label: string }) => {
    if (kept.number !== null) {
      byNumber.set(kept.number, kept.id);
    } else if (!byLabel.has(plainHeader(kept.label))) {
      byLabel.set(plainHeader(kept.label), kept.id);
    }
  };
  existing.forEach(keep);
  let position = Math.max(0, ...existing.map((section) => section.position));
  let created = 0;
  for (const section of sections) {
    const same = section.number !== null ? byNumber.get(section.number) : byLabel.get(plainHeader(section.label));
    if (same) {
      ids.set(section.key, same);
      continue;
    }
    position += 1;
    const made = await tx.contractSection.create({
      data: { organizationId, worksiteId, number: section.number, label: section.label, position },
      select: { id: true, number: true, label: true },
    });
    keep(made);
    ids.set(section.key, made.id);
    created += 1;
  }
  return { ids, created };
}

@Injectable()
export class ContractRepository implements ContractPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async listItems(worksiteId: string): Promise<IContractItem[]> {
    const rows = await this.prisma.contractItem.findMany({
      where: { worksiteId, ...current },
      include: withShares,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    const done = await doneByShare(
      this.prisma,
      rows.flatMap((row) => row.tasks.map((share) => share.id)),
    );
    return rows.map((row) => toItem(row, done));
  }

  async findItem(id: string): Promise<IContractItem | null> {
    const row = await this.prisma.contractItem.findFirst({ where: { id, ...current }, include: withShares });
    return row ? toItem(row, await doneByShare(this.prisma, row.tasks.map((share) => share.id))) : null;
  }

  async createItem(organizationId: string, worksiteId: string, data: ICreateContractItem): Promise<IContractItem> {
    return this.clashing(() =>
      this.prisma.$transaction(async (tx) => {
        if (await isCompleted(tx, organizationId, worksiteId)) {
          throw new ScheduleClosedException('number');
        }
        const last = await tx.contractItem.aggregate({ where: { worksiteId }, _max: { position: true } });
        return toItem(
          await tx.contractItem.create({
          data: {
            organizationId,
            worksiteId,
            number: data.number,
            label: data.label,
            unit: data.unit,
            unitPrice: BigInt(data.unitPrice ?? 0),
            contractQuantity: data.contractQuantity,
            position: (last._max.position ?? 0) + 1,
          },
          include: withShares,
        }),
        new Map(),
        );
      }),
    );
  }

  async listSections(worksiteId: string): Promise<IContractSection[]> {
    return this.prisma.contractSection.findMany({
      where: { worksiteId },
      select: { id: true, number: true, label: true, position: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async itemNumbers(worksiteId: string): Promise<Set<string>> {
    // Current items only: a deleted one's number is free again (the unique
    // index is partial), and an import may take it.
    const items = await this.prisma.contractItem.findMany({ where: { worksiteId, ...current }, select: { number: true } });
    return new Set(items.map((item) => item.number));
  }

  async sectionLabels(worksiteId: string): Promise<Map<string, string>> {
    // As `placeSections` reads them: a numbered chapter is found again by its number.
    const sections = await this.prisma.contractSection.findMany({ where: { worksiteId, number: { not: null } }, select: { number: true, label: true } });
    return new Map(sections.map((section) => [section.number!, section.label]));
  }

  createItems(
    organizationId: string,
    worksiteId: string,
    lines: readonly IContractImportLine[],
    sections: readonly IContractImportSection[],
  ): Promise<{ created: number; sections: number }> {
    return this.prisma.$transaction((tx) => writeContractItems(tx, organizationId, worksiteId, lines, sections),
      // Up to 2 000 rows written one by one: past the default 5 s on a slow day.
      { timeout: IMPORT_TRANSACTION_MS },
    );
  }

  async updateItem(
    organizationId: string,
    id: string,
    data: IUpdateContractItem,
    frozenOnceMeasured: boolean,
  ): Promise<IContractItem | null> {
    for (let round = 1; ; round += 1) {
      try {
        const written = await this.clashing(() => this.prisma.$transaction((tx) => this.writeItem(tx, organizationId, id, data, frozenOnceMeasured)));
        return written ? this.findItem(id) : null;
      } catch (error) {
        if (!(error instanceof TasksMoved)) {
          throw error;
        }
        // Its tasks keep moving: the person reloads and tries again, a 409 — not a 500.
        if (round >= ITEM_WRITE_ROUNDS) {
          throw new StaleEditException('ContractItem');
        }
      }
    }
  }

  /**
   * An item changed in the order every write keeps: its worksite, its tasks,
   * then itself. Whoever records a quantity holds the task, then the item:
   * a first entry in flight is waited for, then counted — and its progress
   * computed with the price it was recorded under, or with the new one.
   */
  private async writeItem(
    tx: TenantTransaction,
    organizationId: string,
    id: string,
    data: IUpdateContractItem,
    frozenOnceMeasured: boolean,
  ): Promise<boolean> {
    const item = await tx.contractItem.findFirst({ where: { id, ...current }, select: { worksiteId: true } });
    if (!item) {
      return false;
    }
    await isCompleted(tx, organizationId, item.worksiteId);
    const taskIds = await this.itemTasks(tx, id);
    for (const taskId of taskIds) {
      await lockTask(tx, organizationId, taskId);
    }
    await lockItem(tx, organizationId, id, 'update');
    // A task linked between the reading and the locks is not held: start over.
    const now = await this.itemTasks(tx, id);
    if (now.some((taskId) => !taskIds.includes(taskId))) {
      throw new TasksMoved();
    }
    // Counted after the locks, in a statement of its own: an entry committed
    // while this waited is seen.
    if (frozenOnceMeasured && (await tx.quantityEntry.count({ where: { share: { contractItemId: id } } })) > 0) {
      return false;
    }
    const { count } = await tx.contractItem.updateMany({
      where: { id, ...current },
      data: {
        number: data.number,
        label: data.label,
        unit: data.unit,
        unitPrice: data.unitPrice === undefined ? undefined : BigInt(data.unitPrice),
        contractQuantity: data.contractQuantity,
      },
    });
    if (count === 0) {
      return false;
    }
    // A price weighs the lines of every task that carries the item.
    if (data.unitPrice !== undefined) {
      await recomputeProgress(tx, organizationId, taskIds);
    }
    return true;
  }

  /** The tasks carrying an item, by id: the order their locks are taken in. */
  private async itemTasks(tx: TenantTransaction, itemId: string): Promise<string[]> {
    const shares = await tx.taskContractItem.findMany({ where: { contractItemId: itemId }, select: { taskId: true } });
    return [...new Set(shares.map((share) => share.taskId))].sort();
  }

  async deleteItem(id: string): Promise<'deleted' | 'linked' | 'inStatement' | 'missing'> {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.contractItem.findFirst({ where: { id, ...current }, select: { organizationId: true, worksiteId: true } });
      if (!item) {
        return 'missing';
      }
      // The order every write keeps — the worksite, then (no task here) the
      // item. A link being written (it holds the item, see replaceShares) is
      // waited for, then seen by the count below — a statement of its own, so
      // reading what was committed meanwhile.
      await isCompleted(tx, item.organizationId, item.worksiteId);
      await lockItem(tx, item.organizationId, id, 'update');
      if ((await tx.taskContractItem.count({ where: { contractItemId: id } })) > 0) {
        return 'linked';
      }
      // A statement keeps it — a line adjusted in a draft, submitted or
      // signed: removed, it would still be proposed, or deducted, in every
      // draft to come. The worksite held shared above waits for a statement
      // write, which holds it exclusive: a line written meanwhile is seen.
      if ((await tx.measurementLine.count({ where: { contractItemId: id } })) > 0) {
        return 'inStatement';
      }
      const { count } = await tx.contractItem.updateMany({ where: { id, ...current }, data: { deletedAt: new Date() } });
      return count === 1 ? 'deleted' : 'missing';
    });
  }

  async findTask(id: string): Promise<{ worksiteId: string; isLeaf: boolean } | null> {
    const row = await this.prisma.worksiteTask.findFirst({
      where: { id },
      select: { worksiteId: true, _count: { select: { children: true } } },
    });
    return row ? { worksiteId: row.worksiteId, isLeaf: row._count.children === 0 } : null;
  }

  async currentItemIds(worksiteId: string, ids: readonly string[]): Promise<Set<string>> {
    const rows = await this.prisma.contractItem.findMany({
      where: { id: { in: [...ids] }, worksiteId, ...current },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async taskShares(taskId: string): Promise<ITaskContractItem[]> {
    const rows = await this.prisma.taskContractItem.findMany({
      where: { taskId },
      include: shareInclude,
      orderBy: [{ contractItem: { position: 'asc' } }, { id: 'asc' }],
    });
    const done = await doneByShare(
      this.prisma,
      rows.map((row) => row.id),
    );
    return rows.map((row) => toShare(row, done));
  }

  async replaceShares(
    organizationId: string,
    taskId: string,
    shares: readonly ITaskContractItemShare[],
  ): Promise<ITaskContractItem[]> {
    try {
      await this.prisma.$transaction(async (tx) => {
        // Only to find its worksite, whose lock comes first: the task is read again under its own.
        const task = await tx.worksiteTask.findFirst({ where: { id: taskId, worksite: { deletedAt: null } }, select: { worksiteId: true } });
        if (!task) {
          throw new ResourceNotFoundException('WorksiteTask', taskId);
        }
        // A completed worksite's shares no longer move: a planned quantity
        // changed there would rewrite a progress already measured.
        if (await isCompleted(tx, organizationId, task.worksiteId)) {
          throw new ScheduleClosedException('items');
        }
        // The task first: two lists written at once run one after the other,
        // rather than each holding what the other waits for.
        await lockTask(tx, organizationId, taskId);
        // A line deleted while this waited is gone: a 404, never a write failing on it.
        if ((await tx.worksiteTask.count({ where: { id: taskId, worksite: { deletedAt: null } } })) === 0) {
          throw new ResourceNotFoundException('WorksiteTask', taskId);
        }
        // Read under the task's lock: a quantity of its own is never mixed with items (docs/27).
        if ((await tx.taskContractItem.count({ where: { taskId, contractItem: { origin: 'task' } } })) > 0) {
          throw new TaskHasOwnMeasureException();
        }
        // Marked done, it is a box: reopened before it is measured, as for a quantity of its own.
        if (shares.length > 0 && (await tx.taskCompletion.findFirst({ where: { taskId }, orderBy: { seq: 'desc' }, select: { kind: true } }))?.kind === 'done') {
          throw new TaskMarkedDoneException();
        }
        // The items, checked again here and held until the end: one deleted
        // since the handler's check refuses the list; one being deleted waits.
        const ids = [...new Set(shares.map((share) => share.contractItemId))];
        if (ids.length > 0) {
          const held = await tx.$queryRaw<{ id: string }[]>`SELECT "id"::text AS "id" FROM "public"."contract_items" WHERE "id" = ANY(${ids}::uuid[]) AND "worksite_id" = ${task.worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL AND "origin" <> 'task' FOR SHARE`;
          if (held.length !== ids.length) {
            throw new ContractItemRemovedException();
          }
        }
        await tx.taskContractItem.deleteMany({
          where: { taskId, contractItemId: { notIn: shares.map((share) => share.contractItemId) } },
        });
        for (const share of shares) {
          await tx.taskContractItem.upsert({
            where: { taskId_contractItemId: { taskId, contractItemId: share.contractItemId } },
            create: {
              organizationId,
              taskId,
              contractItemId: share.contractItemId,
              plannedQuantity: share.plannedQuantity,
              plannedPkStartM: share.plannedPkStartM ?? null,
              plannedPkEndM: share.plannedPkEndM ?? null,
              dailyRate: share.dailyRate ?? null,
            },
            // The whole list is given each time: a stretch or a rate left out is removed.
            update: {
              plannedQuantity: share.plannedQuantity,
              plannedPkStartM: share.plannedPkStartM ?? null,
              plannedPkEndM: share.plannedPkEndM ?? null,
              dailyRate: share.dailyRate ?? null,
            },
          });
        }
        // Measured from now on: no longer a percentage to requalify (docs/27).
        if (shares.length > 0) {
          await tx.worksiteTask.updateMany({ where: { id: taskId, organizationId, requalify: true }, data: { requalify: false } });
        }
        await recomputeProgress(tx, organizationId, [taskId]);
      });
    } catch (error) {
      if (isMeasuredShare(error)) {
        throw new ShareMeasuredException();
      }
      throw error;
    }
    return this.taskShares(taskId);
  }

  async setOwnMeasure(organizationId: string, taskId: string, measure: IUpdateTaskOwnMeasure, mode: 'create' | 'update'): Promise<OwnMeasureOutcome> {
    return this.prisma.$transaction(async (tx) => {
      // Only to find its worksite, whose lock comes first: what decides is read again under the task's.
      const task = await tx.worksiteTask.findFirst({ where: { id: taskId, worksite: { deletedAt: null } }, select: { worksiteId: true } });
      if (!task) {
        return 'unknown';
      }
      // The locks in the schedule's order: the worksite, the task, then the item.
      if (await isCompleted(tx, organizationId, task.worksiteId)) {
        return 'completed';
      }
      await lockTask(tx, organizationId, taskId);
      // Read under the task's lock: a list of items or a box written at the same time is seen,
      // and a line deleted while this waited is gone.
      const locked = await tx.worksiteTask.findFirst({ where: { id: taskId, worksite: { deletedAt: null } }, select: { label: true, isControl: true } });
      if (!locked) {
        return 'unknown';
      }
      if ((await tx.worksiteTask.count({ where: { parentId: taskId } })) > 0) {
        return 'children';
      }
      if (locked.isControl) {
        return 'control';
      }
      const shares = await tx.taskContractItem.findMany({ where: { taskId }, select: { id: true, contractItemId: true, contractItem: { select: { origin: true, unit: true } } } });
      const own = shares.find((share) => share.contractItem.origin === ContractItemOrigin.TASK);
      if (mode === 'create') {
        if (shares.length > 0) {
          return 'mixed';
        }
        const latest = await tx.taskCompletion.findFirst({ where: { taskId }, orderBy: { seq: 'desc' }, select: { kind: true } });
        if (latest?.kind === 'done') {
          return 'done';
        }
        const item = await tx.contractItem.create({
          data: {
            organizationId,
            worksiteId: task.worksiteId,
            // An inner key, never shown: unique on the worksite as the task is.
            number: `task:${taskId}`,
            label: locked.label,
            unit: measure.unit!,
            unitPrice: 0n,
            contractQuantity: measure.plannedQuantity!,
            origin: 'task',
            position: 0,
          },
          select: { id: true },
        });
        await tx.taskContractItem.create({ data: { organizationId, taskId, contractItemId: item.id, plannedQuantity: measure.plannedQuantity! } });
        // Measured from now on: no longer a percentage to requalify.
        await tx.worksiteTask.updateMany({ where: { id: taskId, organizationId, requalify: true }, data: { requalify: false } });
      } else {
        if (!own) {
          return 'none';
        }
        await lockItem(tx, organizationId, own.contractItemId, 'update');
        // Counted after the locks: an entry committed while this waited is seen.
        if (measure.unit !== undefined && measure.unit !== own.contractItem.unit && (await tx.quantityEntry.count({ where: { taskContractItemId: own.id } })) > 0) {
          return 'measured';
        }
        await tx.contractItem.updateMany({ where: { id: own.contractItemId }, data: { unit: measure.unit, contractQuantity: measure.plannedQuantity } });
        await tx.taskContractItem.updateMany({ where: { id: own.id }, data: { plannedQuantity: measure.plannedQuantity } });
      }
      await recomputeProgress(tx, organizationId, [taskId]);
      return 'written';
    });
  }

  async findShare(id: string): Promise<ShareRef | null> {
    const row = await this.prisma.taskContractItem.findFirst({
      where: { id },
      select: {
        id: true,
        taskId: true,
        contractItemId: true,
        task: { select: { worksiteId: true, worksite: { select: { status: true, plannedStartDate: true } } } },
      },
    });
    return row
      ? {
          id: row.id,
          taskId: row.taskId,
          contractItemId: row.contractItemId,
          worksiteId: row.task.worksiteId,
          worksiteCompleted: row.task.worksite.status === WorksiteStatus.COMPLETED,
          worksiteStartsOn: row.task.worksite.plannedStartDate?.toISOString().slice(0, 10) ?? null,
        }
      : null;
  }

  async recordQuantity(
    organizationId: string,
    share: ShareRef,
    entry: QuantityEntryData,
    enteredById: string,
    key?: QuantityKey,
  ): Promise<IQuantityEntry> {
    try {
      return await this.recordUnderLocks(organizationId, share, entry, enteredById, key);
    } catch (error) {
      // Under the task's lock, the other send of the same key was written first.
      if (isClientIdClash(error)) {
        throw new QuantityClientIdTakenException();
      }
      throw error;
    }
  }

  async findQuantityByClientId(clientId: string): Promise<{ entry: IQuantityEntry; enteredById: string; requestDigest: string | null } | null> {
    const row = await this.prisma.quantityEntry.findFirst({ where: { clientId }, include: entryInclude });
    return row ? { entry: toEntry(row), enteredById: row.enteredById, requestDigest: row.requestDigest } : null;
  }

  private recordUnderLocks(organizationId: string, share: ShareRef, entry: QuantityEntryData, enteredById: string, key?: QuantityKey): Promise<IQuantityEntry> {
    return this.prisma.$transaction(async (tx) => {
      // Read again under its lock: the share's status was read before it.
      if (await isCompleted(tx, organizationId, share.worksiteId)) {
        throw new WorksiteCompletedException();
      }
      // The task, then its share: a list written at the same time on the
      // task has either not begun (the share stays until this is recorded)
      // or is done (the share, taken off, is no longer there).
      await lockTask(tx, organizationId, share.taskId);
      if ((await tx.taskContractItem.count({ where: { id: share.id } })) === 0) {
        throw new ShareRemovedException();
      }
      // The item last, shared: its price does not change under a first entry.
      await lockItem(tx, organizationId, share.contractItemId, 'share');
      const row = await tx.quantityEntry.create({
        data: {
          organizationId,
          worksiteId: share.worksiteId,
          taskContractItemId: share.id,
          doneOn: new Date(`${entry.doneOn}T00:00:00Z`),
          quantity: entry.quantity,
          pkStartM: entry.pkStartM,
          pkEndM: entry.pkEndM,
          note: entry.note,
          enteredById,
          clientId: key?.clientId ?? null,
          requestDigest: key?.requestDigest ?? null,
        },
        include: entryInclude,
      });
      await recomputeProgress(tx, organizationId, [share.taskId]);
      // The feed says how much of which contract line, on which task, and
      // where — never a price, never the note. Read under the locks held.
      const named = await tx.taskContractItem.findUniqueOrThrow({
        where: { id: share.id },
        select: { task: { select: { label: true } }, contractItem: { select: { label: true, unit: true } } },
      });
      await ActivityLog.record(tx, organizationId, {
        worksiteId: share.worksiteId,
        kind: 'quantity.recorded',
        occurredAt: row.createdAt,
        actorId: enteredById,
        task: { id: share.taskId, label: named.task.label },
        subject: { id: share.contractItemId, label: named.contractItem.label },
        params: { quantity: row.quantity.toNumber(), unit: named.contractItem.unit, pkStartM: row.pkStartM, pkEndM: row.pkEndM },
      });
      return toEntry(row);
    });
  }

  async listQuantities(worksiteId: string, filter: { taskId?: string; contractItemId?: string }): Promise<IQuantityEntry[]> {
    const rows = await this.prisma.quantityEntry.findMany({
      where: {
        worksiteId,
        ...(filter.taskId || filter.contractItemId
          ? { share: { taskId: filter.taskId, contractItemId: filter.contractItemId } }
          : {}),
      },
      include: entryInclude,
      orderBy: [{ doneOn: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    return rows.map(toEntry);
  }

  async findEntry(id: string): Promise<EntryRef | null> {
    const row = await this.prisma.quantityEntry.findFirst({
      where: { id },
      select: {
        id: true,
        share: { select: { taskId: true } },
        worksite: { select: { status: true, plannedStartDate: true } },
      },
    });
    return row
      ? {
          id: row.id,
          taskId: row.share.taskId,
          worksiteCompleted: row.worksite.status === WorksiteStatus.COMPLETED,
          worksiteStartsOn: row.worksite.plannedStartDate ? day(row.worksite.plannedStartDate) : null,
        }
      : null;
  }

  async correctQuantity(
    organizationId: string,
    entry: EntryRef,
    correction: QuantityCorrectionData,
    corrector: Corrector,
  ): Promise<IQuantityEntry> {
    return this.prisma.$transaction(async (tx) => {
      // Raw SQL escapes the tenant filter: the company is named here too.
      await tx.$queryRaw`SELECT 1 FROM "public"."quantity_entries" WHERE "id" = ${entry.id}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
      const before = await tx.quantityEntry.findFirstOrThrow({ where: { id: entry.id } });
      // The worksite read again under a share lock: a closure in progress waits
      // for this correction, or this correction sees the worksite closed.
      if (await isCompleted(tx, organizationId, before.worksiteId)) {
        throw new WorksiteCompletedException();
      }
      // Then, as a first entry does: the task, then the item, shared.
      await lockTask(tx, organizationId, entry.taskId);
      const share = await tx.taskContractItem.findUniqueOrThrow({ where: { id: before.taskContractItemId }, select: { contractItemId: true } });
      await lockItem(tx, organizationId, share.contractItemId, 'share');
      await tx.quantityCorrection.create({
        data: {
          organizationId,
          quantityEntryId: entry.id,
          correctedById: corrector.id,
          correctedByLabel: corrector.label,
          previousDoneOn: before.doneOn,
          previousQuantity: before.quantity,
          previousPkStartM: before.pkStartM,
          previousPkEndM: before.pkEndM,
          doneOn: asDay(correction.doneOn),
          quantity: correction.quantity,
          pkStartM: correction.pkStartM,
          pkEndM: correction.pkEndM,
          reason: correction.reason,
        },
      });
      const row = await tx.quantityEntry.update({
        where: { id: entry.id },
        data: {
          doneOn: asDay(correction.doneOn),
          quantity: correction.quantity,
          pkStartM: correction.pkStartM,
          pkEndM: correction.pkEndM,
        },
        include: entryInclude,
      });
      await recomputeProgress(tx, organizationId, [entry.taskId]);
      return toEntry(row);
    });
  }

  async linearView(organizationId: string, worksiteId: string, page: number, limit: number): Promise<ILinearView> {
    const where = { task: { worksiteId }, contractItem: current };
    const [total, rows, planned, recorded] = await Promise.all([
      this.prisma.taskContractItem.count({ where }),
      this.prisma.taskContractItem.findMany({
        where,
        select: {
          id: true,
          taskId: true,
          contractItemId: true,
          plannedPkStartM: true,
          plannedPkEndM: true,
          task: { select: { label: true } },
          contractItem: { select: { number: true, label: true, unit: true } },
        },
        orderBy: [{ contractItem: { position: 'asc' } }, { task: { sortOrder: 'asc' } }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      // The extent is the whole worksite's, so that every page shares one axis.
      this.prisma.taskContractItem.aggregate({ where, _min: { plannedPkStartM: true }, _max: { plannedPkEndM: true } }),
      this.prisma.quantityEntry.aggregate({
        where: { worksiteId, quantity: { gt: 0 }, share: { contractItem: current } },
        _min: { pkStartM: true },
        _max: { pkEndM: true },
      }),
    ]);
    const { done, withoutPk } = await this.doneByLayer(
      organizationId,
      rows.map((row) => row.id),
    );
    return {
      worksiteId,
      extent: extentOf([
        pkStretch(planned._min.plannedPkStartM, planned._max.plannedPkEndM),
        pkStretch(recorded._min.pkStartM, recorded._max.pkEndM),
      ]),
      layers: rows.map((row) => ({
        taskContractItemId: row.id,
        taskId: row.taskId,
        taskLabel: row.task.label,
        contractItemId: row.contractItemId,
        number: row.contractItem.number,
        label: row.contractItem.label,
        unit: row.contractItem.unit,
        ...layerProgressOf(row.plannedPkStartM, row.plannedPkEndM, done.get(row.id) ?? [], withoutPk.get(row.id) ?? 0),
      })),
      total,
      page,
      limit,
    };
  }

  /**
   * What is done on each share, merged by the database: one row per stretch
   * of road, however many days it took — never the entries themselves, of
   * which a long worksite has thousands. Stretches that overlap or touch are
   * one (as `mergeStretches`); a cancelled entry (0) does not count; one with
   * no PK is only counted. Raw SQL: the company is named here too.
   */
  private async doneByLayer(
    organizationId: string,
    shareIds: readonly string[],
  ): Promise<{ done: Map<string, IPkStretch[]>; withoutPk: Map<string, number> }> {
    const done = new Map<string, IPkStretch[]>();
    const withoutPk = new Map<string, number>();
    if (shareIds.length === 0) {
      return { done, withoutPk };
    }
    const ids = [...shareIds];
    const [stretches, missing] = await Promise.all([
      this.prisma.$queryRaw<{ share: string; startM: number; endM: number }[]>`
        WITH "entry" AS (
          SELECT "task_contract_item_id" AS "share",
                 LEAST("pk_start_m", "pk_end_m") AS "s",
                 GREATEST("pk_start_m", "pk_end_m") AS "e"
          FROM "public"."quantity_entries"
          WHERE "task_contract_item_id" = ANY(${ids}::uuid[])
            AND "organization_id" = ${organizationId}::uuid
            AND "quantity" > 0
            AND "pk_start_m" IS NOT NULL
            AND "pk_end_m" IS NOT NULL
        ), "reach" AS (
          SELECT "share", "s", "e",
                 MAX("e") OVER (PARTITION BY "share" ORDER BY "s", "e" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS "before"
          FROM "entry"
        ), "piece" AS (
          SELECT "share", "s", "e",
                 SUM(CASE WHEN "before" IS NULL OR "s" > "before" THEN 1 ELSE 0 END) OVER (PARTITION BY "share" ORDER BY "s", "e") AS "n"
          FROM "reach"
        )
        SELECT "share"::text AS "share", MIN("s")::int AS "startM", MAX("e")::int AS "endM"
        FROM "piece"
        GROUP BY "share", "n"
        ORDER BY "share", MIN("s")`,
      this.prisma.$queryRaw<{ share: string; n: number }[]>`
        SELECT "task_contract_item_id"::text AS "share", count(*)::int AS "n"
        FROM "public"."quantity_entries"
        WHERE "task_contract_item_id" = ANY(${ids}::uuid[])
          AND "organization_id" = ${organizationId}::uuid
          AND "quantity" > 0
          AND ("pk_start_m" IS NULL OR "pk_end_m" IS NULL)
        GROUP BY "task_contract_item_id"`,
    ]);
    for (const { share, startM, endM } of stretches) {
      done.set(share, [...(done.get(share) ?? []), { startM, endM }]);
    }
    for (const { share, n } of missing) {
      withoutPk.set(share, n);
    }
    return { done, withoutPk };
  }

  async listCorrections(entryId: string): Promise<IQuantityCorrection[]> {
    const rows = await this.prisma.quantityCorrection.findMany({
      where: { quantityEntryId: entryId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toCorrection);
  }

  private async clashing<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isNumberClash(error)) {
        throw new ContractItemNumberTakenException();
      }
      throw error;
    }
  }
}
