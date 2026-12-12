import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SUBCONTRACT_ERRORS, WorksiteStatus } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { SubcontractRefusedException } from '../domain/subcontract.exceptions';
import { NewSubcontract, SubcontractChange, SubcontractKey, SubcontractPort, SubcontractRow } from '../domain/subcontract.port';

const day = (value: Date): string => value.toISOString().slice(0, 10);

/**
 * Every write here takes its locks in the planning's order (docs/22): the
 * worksite shared — a closure waits, or the write sees it closed — then the
 * contract, then its lines by id. Raw SQL escapes the tenant filter: the
 * company is named in each.
 */
async function openWorksite(tx: TenantTransaction, organizationId: string, worksiteId: string): Promise<void> {
  const [site] = await tx.$queryRaw<{ status: string }[]>`
    SELECT "status"::text AS "status" FROM "public"."worksites"
    WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR SHARE`;
  if (site?.status === WorksiteStatus.COMPLETED) {
    throw new SubcontractRefusedException('worksiteId', SUBCONTRACT_ERRORS.worksiteCompleted);
  }
}

/** The contract, locked until the end of the transaction; null: none of this company and worksite. */
async function lockContract(tx: TenantTransaction, organizationId: string, worksiteId: string, id: string) {
  const [held] = await tx.$queryRaw<{ version: number; amount: bigint }[]>`
    SELECT "version", "amount" FROM "public"."subcontracts"
    WHERE "id" = ${id}::uuid AND "organization_id" = ${organizationId}::uuid AND "worksite_id" = ${worksiteId}::uuid
    FOR UPDATE`;
  return held ?? null;
}

/**
 * The lines covered, locked as the planning locks them to add one below: a
 * line of another worksite or company is unknown (404); one with lines
 * under it, `taskNotLeaf` — and none can be added under it meanwhile.
 */
async function holdLeaves(tx: TenantTransaction, organizationId: string, worksiteId: string, taskIds: readonly string[]): Promise<void> {
  const ordered = [...taskIds].sort();
  const held = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "public"."worksite_tasks"
    WHERE "organization_id" = ${organizationId}::uuid AND "worksite_id" = ${worksiteId}::uuid AND "id" = ANY(${ordered}::uuid[])
    ORDER BY "id" FOR UPDATE`;
  const found = new Set(held.map((row) => row.id));
  const missing = ordered.find((id) => !found.has(id));
  if (missing !== undefined) {
    throw new ResourceNotFoundException('WorksiteTask', missing);
  }
  const [below] = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS "n" FROM "public"."worksite_tasks"
    WHERE "organization_id" = ${organizationId}::uuid AND "parent_id" = ANY(${ordered}::uuid[])`;
  if (below!.n > 0) {
    throw new SubcontractRefusedException('taskIds', SUBCONTRACT_ERRORS.taskNotLeaf);
  }
}

/** The last statement: the one received last. */
const LAST = [{ receivedAt: 'desc' }, { id: 'desc' }] satisfies Prisma.SubcontractStatementOrderByWithRelationInput[];

/** What is certified: the last statement's amount, 0 without one. */
async function certifiedOf(tx: TenantTransaction, subcontractId: string): Promise<number> {
  const last = await tx.subcontractStatement.findFirst({ where: { subcontractId }, orderBy: LAST, select: { amount: true } });
  return last ? Number(last.amount) : 0;
}

@Injectable()
export class SubcontractRepository implements SubcontractPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async byRequestId(requestId: string): Promise<SubcontractKey | null> {
    return this.prisma.subcontract.findFirst({ where: { requestId }, select: { id: true, worksiteId: true, createdById: true, requestDigest: true } });
  }

  async worksiteOf(id: string): Promise<string | null> {
    return (await this.prisma.subcontract.findFirst({ where: { id, worksite: { deletedAt: null } }, select: { worksiteId: true } }))?.worksiteId ?? null;
  }

  async supplierLive(supplierId: string): Promise<boolean> {
    return (await this.prisma.supplier.count({ where: { id: supplierId, deletedAt: null } })) > 0;
  }

  /** Three reads, whatever the number of contracts: the contracts, their last statements, what was paid. */
  async list(worksiteId: string): Promise<SubcontractRow[]> {
    const contracts = await this.prisma.subcontract.findMany({
      where: { worksiteId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { supplier: { select: { name: true } }, tasks: { select: { taskId: true }, orderBy: { taskId: 'asc' } } },
    });
    const ids = contracts.map((contract) => contract.id);
    if (ids.length === 0) {
      return [];
    }
    const [statements, payments] = await Promise.all([
      this.prisma.subcontractStatement.findMany({
        where: { subcontractId: { in: ids } },
        distinct: ['subcontractId'],
        orderBy: [{ subcontractId: 'asc' }, ...LAST],
        select: { id: true, subcontractId: true, percent: true, statedOn: true, byId: true, amount: true },
      }),
      this.prisma.expense.groupBy({
        by: ['subcontractId'],
        where: { subcontractId: { in: ids }, cancelledAt: null },
        _sum: { amount: true },
      }),
    ]);
    const last = new Map(statements.map((one) => [one.subcontractId, one]));
    const paid = new Map(payments.map((one) => [one.subcontractId, Number(one._sum.amount ?? 0n)]));
    return contracts.map((contract) => {
      const statement = last.get(contract.id);
      return {
        id: contract.id,
        worksiteId: contract.worksiteId,
        supplierId: contract.supplierId,
        supplierName: contract.supplier.name,
        label: contract.label,
        amount: Number(contract.amount),
        retentionRateBp: contract.retentionRateBp,
        version: contract.version,
        taskIds: contract.tasks.map((task) => task.taskId),
        lastStatement: statement
          ? { id: statement.id, percent: statement.percent, statedOn: day(statement.statedOn), byId: statement.byId, amount: Number(statement.amount) }
          : null,
        paid: paid.get(contract.id) ?? 0,
      };
    });
  }

  async create(contract: NewSubcontract): Promise<string> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await openWorksite(tx, contract.organizationId, contract.worksiteId);
        await holdLeaves(tx, contract.organizationId, contract.worksiteId, contract.taskIds);
        const created = await tx.subcontract.create({
          data: {
            organizationId: contract.organizationId,
            worksiteId: contract.worksiteId,
            supplierId: contract.supplierId,
            label: contract.label,
            amount: BigInt(contract.amount),
            retentionRateBp: contract.retentionRateBp,
            requestId: contract.requestId,
            requestDigest: contract.requestDigest,
            createdById: contract.createdById,
            tasks: { create: contract.taskIds.map((taskId) => ({ taskId })) },
          },
          select: { id: true },
        });
        return created.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new SubcontractRefusedException('requestId', SUBCONTRACT_ERRORS.requestIdTaken);
      }
      throw error;
    }
  }

  async change(change: SubcontractChange): Promise<'changed' | null> {
    return this.prisma.$transaction(async (tx) => {
      await openWorksite(tx, change.organizationId, change.worksiteId);
      const held = await lockContract(tx, change.organizationId, change.worksiteId, change.id);
      if (!held) {
        return null;
      }
      if (held.version !== change.version) {
        throw new SubcontractRefusedException('version', SUBCONTRACT_ERRORS.stale);
      }
      const amended = change.amendment !== undefined && BigInt(change.amendment.amount) !== held.amount;
      if (amended && change.amendment!.amount < (await certifiedOf(tx, change.id))) {
        throw new SubcontractRefusedException('amount', SUBCONTRACT_ERRORS.amountBelowCertified);
      }
      if (change.taskIds !== undefined) {
        await holdLeaves(tx, change.organizationId, change.worksiteId, change.taskIds);
        await tx.subcontractTask.deleteMany({ where: { subcontractId: change.id } });
        await tx.subcontractTask.createMany({
          data: change.taskIds.map((taskId) => ({ subcontractId: change.id, taskId, organizationId: change.organizationId, worksiteId: change.worksiteId })),
        });
      }
      if (amended) {
        await tx.subcontractAmendment.create({
          data: {
            organizationId: change.organizationId,
            worksiteId: change.worksiteId,
            subcontractId: change.id,
            previousAmount: held.amount,
            amount: BigInt(change.amendment!.amount),
            reason: change.amendment!.reason,
            byId: change.byId,
          },
        });
      }
      await tx.subcontract.update({
        where: { id: change.id },
        data: {
          version: { increment: 1 },
          ...(amended ? { amount: BigInt(change.amendment!.amount) } : {}),
          ...(change.label !== undefined ? { label: change.label } : {}),
        },
      });
      return 'changed';
    });
  }

  async remove(organizationId: string, worksiteId: string, id: string): Promise<'removed' | null> {
    return this.prisma.$transaction(async (tx) => {
      await openWorksite(tx, organizationId, worksiteId);
      if (!(await lockContract(tx, organizationId, worksiteId, id))) {
        return null;
      }
      // A payment, cancelled or not, a statement, an amendment: each holds it (restrict) — said before writing.
      const held = await Promise.all([
        tx.subcontractStatement.count({ where: { subcontractId: id } }),
        tx.subcontractAmendment.count({ where: { subcontractId: id } }),
        tx.expense.count({ where: { subcontractId: id } }),
      ]);
      if (held.some((count) => count > 0)) {
        throw new SubcontractRefusedException('id', SUBCONTRACT_ERRORS.subcontractInUse);
      }
      await tx.subcontract.delete({ where: { id } });
      return 'removed';
    });
  }
}
