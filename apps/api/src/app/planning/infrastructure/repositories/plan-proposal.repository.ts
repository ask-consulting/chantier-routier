import { Inject, Injectable } from '@nestjs/common';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { ProposalItem } from '../../domain/plan-proposal';
import { PlanProposalPort } from '../../domain/ports/plan-proposal.port';

/** The schedule as a proposal reads it, through the tenant filter: no price. */
@Injectable()
export class PlanProposalRepository implements PlanProposalPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async findItems(worksiteId: string): Promise<ProposalItem[] | null> {
    const worksite = await this.prisma.worksite.findFirst({ where: { id: worksiteId, deletedAt: null }, select: { id: true } });
    if (!worksite) {
      return null;
    }
    const rows = await this.prisma.contractItem.findMany({
      // The schedule's own items: a task's own quantity (docs/27) is not one.
      where: { worksiteId, deletedAt: null, origin: 'contract' },
      select: { id: true, number: true, label: true, unit: true, contractQuantity: true, position: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(({ contractQuantity, ...row }) => ({ ...row, quantity: contractQuantity.toNumber() }));
  }
}
