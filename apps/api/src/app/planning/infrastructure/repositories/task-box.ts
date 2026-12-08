import { Prisma } from '@prisma/client';
import { IWorksiteTask, TaskProgressBy } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';

/** What a line's box needs, read with it: its counts, its shares in their unit, its latest event (docs/27). */
export const BOX_READ = {
  _count: { select: { contractItems: true, children: true } },
  // Its quantities' shares, for `measure`: planned, in the item's unit.
  contractItems: { select: { id: true, plannedQuantity: true, contractItem: { select: { unit: true, origin: true } } } },
  // The box's latest event: its state, and the `basedOn` to send back.
  completions: { orderBy: { seq: 'desc' }, take: 1, select: { id: true, kind: true, at: true, byLabel: true } },
} as const satisfies Prisma.WorksiteTaskInclude;

/** A new line: a box, never marked. */
export const NEW_BOX = { progressBy: 'done', measure: null, doneAt: null, doneByLabel: null, completionId: null } as const;

/** What each share of a task's quantities has recorded so far. */
export async function doneByShare(db: Pick<TenantPrismaClient, 'quantityEntry'>, shareIds: string[]): Promise<Map<string, number>> {
  if (shareIds.length === 0) {
    return new Map();
  }
  const sums = await db.quantityEntry.groupBy({ by: ['taskContractItemId'], where: { taskContractItemId: { in: shareIds } }, _sum: { quantity: true } });
  return new Map(sums.map((sum) => [sum.taskContractItemId, sum._sum.quantity?.toNumber() ?? 0]));
}

/**
 * Where a line's progress comes from, and what the box shows (docs/27):
 * said outright, never left for the client to infer.
 */
export function boxOf(
  row: {
    isControl: boolean;
    requalify: boolean;
    _count: { children: number };
    contractItems: { id: string; plannedQuantity: Prisma.Decimal; contractItem: { unit: string; origin: string } }[];
    completions: { id: string; kind: string; at: Date; byLabel: string | null }[];
  },
  done: Map<string, number>,
): Pick<IWorksiteTask, 'progressBy' | 'measure' | 'doneAt' | 'doneByLabel' | 'completionId'> {
  const latest = row.completions[0];
  const marked = latest?.kind === 'done' ? latest : undefined;
  const units = new Set(row.contractItems.map((share) => share.contractItem.unit));
  const progressBy: TaskProgressBy =
    row._count.children > 0 ? 'children' : row.isControl ? 'control' : row.contractItems.length > 0 ? 'quantities' : row.requalify ? 'requalify' : 'done';
  return {
    progressBy,
    // One unit: the shares add up. Mixed: no figure, the percentage says it.
    measure:
      progressBy === 'quantities' && units.size === 1
        ? {
            planned: row.contractItems.reduce((sum, share) => sum + share.plannedQuantity.toNumber(), 0),
            done: row.contractItems.reduce((sum, share) => sum + (done.get(share.id) ?? 0), 0),
            unit: [...units][0]!,
            // Its own quantity (docs/27): never mixed with items, so the only share.
            ownMeasure: row.contractItems.some((share) => share.contractItem.origin === 'task'),
          }
        : null,
    doneAt: marked?.at.toISOString() ?? null,
    doneByLabel: marked?.byLabel ?? null,
    completionId: latest?.id ?? null,
  };
}

