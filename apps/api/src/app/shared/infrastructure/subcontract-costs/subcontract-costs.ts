import type { Prisma } from '@prisma/client';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';

/** A subcontract as a cost reads it (docs/35 §3.5): its amount, what is certified, the lines it covers. */
export interface SubcontractCostRow {
  worksiteId: string;
  amount: number;
  /** The last statement's amount, 0 without one. */
  certified: number;
  taskIds: string[];
}

/** The expenses a cost adds up: not cancelled, and paying no subcontract — that one costs what is certified. */
export const COUNTED_EXPENSES = { cancelledAt: null, subcontractId: null } as const satisfies Prisma.ExpenseWhereInput;

/**
 * The subcontracts of these worksites, for both cost routes: read in one
 * place, so a payment linked to a contract never counts on one screen and
 * not on the other. Two reads, whatever the number of contracts.
 */
export async function subcontractCosts(prisma: TenantPrismaClient, worksiteIds: readonly string[]): Promise<SubcontractCostRow[]> {
  const worksiteId = { in: [...worksiteIds] };
  const [contracts, statements] = await Promise.all([
    prisma.subcontract.findMany({ where: { worksiteId }, select: { id: true, worksiteId: true, amount: true, tasks: { select: { taskId: true } } } }),
    // The last one received holds, as on the contract's own screen.
    prisma.subcontractStatement.findMany({
      where: { worksiteId },
      distinct: ['subcontractId'],
      orderBy: [{ subcontractId: 'asc' }, { receivedAt: 'desc' }, { id: 'desc' }],
      select: { subcontractId: true, amount: true },
    }),
  ]);
  const certified = new Map(statements.map((one) => [one.subcontractId, Number(one.amount)]));
  return contracts.map((contract) => ({
    worksiteId: contract.worksiteId,
    amount: Number(contract.amount),
    certified: certified.get(contract.id) ?? 0,
    taskIds: contract.tasks.map((task) => task.taskId),
  }));
}
