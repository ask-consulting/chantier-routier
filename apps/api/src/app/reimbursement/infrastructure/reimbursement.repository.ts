import { Inject, Injectable } from '@nestjs/common';
import type { ExpenseReimbursement } from '@prisma/client';
import type { IReimbursement } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AskedReimbursement, OwnPocketExpense, sameAsked } from '../domain/reimbursement';
import { Cancelled, Recorded, ReimbursementPort } from '../domain/reimbursement.port';

type Tx = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];

const day = (value: Date) => value.toISOString().slice(0, 10);

function toReimbursement(row: ExpenseReimbursement): IReimbursement {
  return {
    id: row.id,
    userId: row.userId,
    amount: Number(row.amount),
    paidOn: day(row.paidOn),
    via: row.via,
    byLabel: row.byLabel,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelledByLabel: row.cancelledByLabel,
    cancelReason: row.cancelReason,
  };
}

const OWN_POCKET = { paidFrom: 'own_pocket', cancelledAt: null } as const;

@Injectable()
export class ReimbursementRepository implements ReimbursementPort {
  // The tenant-filtered client, by its token: its reads by id and by key count on the filter.
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async ownPocket(userId?: string): Promise<OwnPocketExpense[]> {
    const rows = await this.prisma.expense.findMany({
      where: { ...OWN_POCKET, ...(userId ? { recordedById: userId } : {}) },
      select: { id: true, recordedById: true, date: true, label: true, amount: true, worksite: { select: { name: true } } },
    });
    return rows.map((row) => ({
      id: row.id,
      userId: row.recordedById,
      spentOn: day(row.date),
      label: row.label,
      amount: Number(row.amount),
      worksiteName: row.worksite.name,
    }));
  }

  async people(userId?: string): Promise<{ userId: string; label: string }[]> {
    const rows = await this.prisma.expense.findMany({
      where: { paidFrom: 'own_pocket', recordedById: userId ?? { not: null } },
      distinct: ['recordedById'],
      orderBy: [{ recordedById: 'asc' }, { createdAt: 'desc' }],
      select: { recordedById: true, recordedByLabel: true },
    });
    return rows.map((row) => ({ userId: row.recordedById!, label: row.recordedByLabel ?? '' }));
  }

  async reimbursements(userId?: string): Promise<IReimbursement[]> {
    const rows = await this.prisma.expenseReimbursement.findMany({
      where: userId ? { userId } : {},
      orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toReimbursement);
  }

  async mine(userId: string, latest: number): Promise<{ expenses: OwnPocketExpense[]; reimbursedTotal: number; latest: IReimbursement[] }> {
    const [expenses, paid, rows] = await Promise.all([
      this.ownPocket(userId),
      this.prisma.expenseReimbursement.aggregate({ where: { userId, cancelledAt: null }, _sum: { amount: true } }),
      this.prisma.expenseReimbursement.findMany({ where: { userId }, orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }], take: latest }),
    ]);
    return { expenses, reimbursedTotal: Number(paid._sum.amount ?? 0n), latest: rows.map(toReimbursement) };
  }

  async monthAdvances(workerId: string, month: string, max: number): Promise<{ date: string; amount: number; worksiteName: string }[]> {
    if ((await this.prisma.payrollMonth.findFirst({ where: { month }, select: { id: true } })) !== null) {
      return [];
    }
    const first = new Date(`${month}-01T00:00:00Z`);
    const next = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1));
    const rows = await this.prisma.expense.findMany({
      where: { type: 'advance', cancelledAt: null, workerId, date: { gte: first, lt: next } },
      select: { date: true, amount: true, worksite: { select: { name: true } } },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: max,
    });
    return rows.map((row) => ({ date: day(row.date), amount: Number(row.amount), worksiteName: row.worksite.name }));
  }

  record(
    asked: AskedReimbursement & { organizationId: string; workerId: string | null; clientId: string; by: { id: string; label: string } },
  ): Promise<Recorded> {
    return this.underLock(asked.organizationId, async (tx) => {
      const found = await tx.expenseReimbursement.findFirst({ where: { clientId: asked.clientId } });
      if (found) {
        const reimbursement = toReimbursement(found);
        return sameAsked(reimbursement, asked) ? { reimbursement, replayed: true } : 'clientIdTaken';
      }
      if (asked.via === 'payroll' && (await this.closed(tx, asked.paidOn))) {
        return 'monthClosed';
      }
      const advanced = await tx.expense.aggregate({ where: { ...OWN_POCKET, recordedById: asked.userId }, _sum: { amount: true } });
      const paid = await tx.expenseReimbursement.aggregate({ where: { userId: asked.userId, cancelledAt: null }, _sum: { amount: true } });
      if (asked.amount > Number(advanced._sum.amount ?? 0n) - Number(paid._sum.amount ?? 0n)) {
        return 'overOwed';
      }
      const row = await tx.expenseReimbursement.create({
        data: {
          organizationId: asked.organizationId,
          userId: asked.userId,
          amount: BigInt(asked.amount),
          paidOn: new Date(`${asked.paidOn}T00:00:00Z`),
          via: asked.via,
          workerId: asked.workerId,
          clientId: asked.clientId,
          byId: asked.by.id,
          byLabel: asked.by.label,
        },
      });
      return { reimbursement: toReimbursement(row), replayed: false };
    });
  }

  cancel(id: string, organizationId: string, by: { id: string; label: string }, reason: string, at: Date): Promise<Cancelled> {
    return this.underLock(organizationId, async (tx) => {
      const found = await tx.expenseReimbursement.findFirst({ where: { id } });
      if (!found) {
        return 'unknown';
      }
      if (found.cancelledAt) {
        return 'alreadyCancelled';
      }
      if (found.via === 'payroll' && (await this.closed(tx, day(found.paidOn)))) {
        return 'monthClosed';
      }
      const row = await tx.expenseReimbursement.update({
        where: { id },
        data: { cancelledAt: at, cancelledById: by.id, cancelledByLabel: by.label, cancelReason: reason },
      });
      return toReimbursement(row);
    });
  }

  /** The closing's lock (`PayrollRepository.close`): a paying back and a closing pass one after the other. */
  private underLock<T>(organizationId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll:${organizationId}`}))`;
      return work(tx);
    });
  }

  private async closed(tx: Tx, paidOn: string): Promise<boolean> {
    return (await tx.payrollMonth.findFirst({ where: { month: paidOn.slice(0, 7) }, select: { id: true } })) !== null;
  }
}
