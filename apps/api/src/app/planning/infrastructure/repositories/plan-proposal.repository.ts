import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PlanNodeLevel, WorksiteStatus } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { contractVersionOf, PlanToCreate, ProposalItem } from '../../domain/plan-proposal';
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
    return (await readItems(this.prisma, worksiteId)).map(({ contractQuantity, ...row }) => ({ ...row, quantity: contractQuantity.toNumber() }));
  }

  async createFromProposal(worksiteId: string, contractVersion: string, plan: PlanToCreate): Promise<'created' | 'unknown' | 'completed' | 'planExists' | 'contractChanged'> {
    const seen = await this.prisma.worksite.findFirst({ where: { id: worksiteId, deletedAt: null }, select: { organizationId: true } });
    if (!seen) {
      return 'unknown';
    }
    const organizationId = seen.organizationId;
    return this.prisma.$transaction(async (tx) => {
      // The worksite's lock, as every edit of its planning (`NO KEY`, as adding a
      // line): two validations, or one and a line added, never make two plannings.
      // Raw SQL escapes the tenant filter: the company is named (docs/09).
      const [site] = await tx.$queryRaw<{ status: string }[]>`
        SELECT "status"::text AS "status" FROM "public"."worksites"
        WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL
        FOR NO KEY UPDATE`;
      if (!site) {
        return 'unknown';
      }
      if (site.status === WorksiteStatus.COMPLETED) {
        return 'completed';
      }
      if ((await tx.worksiteTask.count({ where: { worksiteId } })) > 0) {
        return 'planExists';
      }
      // The items held while they are linked: one changed meanwhile waits, or came first and changed the version.
      await tx.$queryRaw`
        SELECT 1 FROM "public"."contract_items"
        WHERE "worksite_id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL
        FOR SHARE`;
      const items = await readItems(tx, worksiteId);
      if (contractVersionOf(items.map(({ contractQuantity, ...row }) => ({ ...row, quantity: contractQuantity.toNumber() }))) !== contractVersion) {
        return 'contractChanged';
      }
      const quantityOf = new Map(items.map((item) => [item.id, item.contractQuantity]));
      const lines: Prisma.WorksiteTaskCreateManyInput[] = [];
      const links: Prisma.TaskContractItemCreateManyInput[] = [];
      plan.phases.forEach((phase, phaseIndex) => {
        const phaseId = randomUUID();
        lines.push({ id: phaseId, organizationId, worksiteId, parentId: null, level: PlanNodeLevel.PHASE, label: phase.label, sortOrder: phaseIndex + 1 });
        phase.tasks.forEach((task, taskIndex) => {
          const taskId = randomUUID();
          lines.push({ id: taskId, organizationId, worksiteId, parentId: phaseId, level: PlanNodeLevel.TASK, label: task.label, sortOrder: taskIndex + 1 });
          links.push({ organizationId, taskId, contractItemId: task.contractItemId, plannedQuantity: quantityOf.get(task.contractItemId)! });
        });
      });
      await tx.worksiteTask.createMany({ data: lines });
      await tx.taskContractItem.createMany({ data: links });
      return 'created';
    });
  }
}

type Db = Pick<TenantPrismaClient, 'contractItem'>;

/** The schedule's own items, current, in its order: a task's own quantity (docs/27) is not one. */
function readItems(db: Db, worksiteId: string) {
  return db.contractItem.findMany({
    where: { worksiteId, deletedAt: null, origin: 'contract' },
    select: {
      id: true,
      number: true,
      label: true,
      unit: true,
      contractQuantity: true,
      position: true,
      // Through the item's own link: the composite key keeps it on its worksite and company.
      section: { select: { id: true, number: true, label: true, position: true } },
    },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
}
