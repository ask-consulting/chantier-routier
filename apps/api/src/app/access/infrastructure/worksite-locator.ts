import { Inject, Injectable } from '@nestjs/common';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksiteLocator, WorksiteResource } from '@shared/auth';

/**
 * One query per lookup, scoped to the tenant: another company's id finds
 * nothing. Nor does anything of a deleted worksite: once a worksite is gone,
 * its tasks, its team and its files answer 404 at the guard — no handler has
 * to remember it.
 */
@Injectable()
export class PrismaWorksiteLocator implements WorksiteLocator {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async worksiteOf(resource: WorksiteResource, id: string): Promise<string | null> {
    const live = { worksite: { deletedAt: null } } as const;
    const viaTask = { select: { task: { select: { worksiteId: true } } } } as const;
    const ofLiveTask = (where: { id: string }) => ({ ...where, task: live });
    switch (resource) {
      case 'worksite':
        return (await this.prisma.worksite.findFirst({ where: { id, deletedAt: null }, select: { id: true } }))?.id ?? null;
      case 'worksiteTask':
        return (await this.prisma.worksiteTask.findFirst({ where: { id, ...live }, select: { worksiteId: true } }))
          ?.worksiteId ?? null;
      case 'file':
        return (
          await this.prisma.storedFile.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'worksiteWorker':
        return (await this.prisma.worksiteWorker.findFirst({ where: { id, ...live }, select: { worksiteId: true } }))
          ?.worksiteId ?? null;
      case 'subcontract':
        return (
          await this.prisma.subcontract.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'purchaseOrder':
        // On a live worksite only: a deleted worksite's orders are not read any more.
        return (
          await this.prisma.purchaseOrder.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'delivery':
        return (
          await this.prisma.delivery.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'expense':
        return (
          await this.prisma.expense.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'journalEntry':
        return (
          await this.prisma.journalEntry.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'contractItem':
        return (
          await this.prisma.contractItem.findFirst({
            where: { id, deletedAt: null, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'taskContractItem':
        return (
          await this.prisma.taskContractItem.findFirst({
            where: { id, task: { worksite: { deletedAt: null } } },
            select: { task: { select: { worksiteId: true } } },
          })
        )?.task.worksiteId ?? null;
      case 'materialConsumption':
        return (
          await this.prisma.materialConsumption.findFirst({
            where: { id, task: live },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'quantityEntry':
        return (
          await this.prisma.quantityEntry.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'measurementStatement':
        return (
          await this.prisma.measurementStatement.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'taskMaterial':
        return (await this.prisma.taskMaterial.findFirst({ where: ofLiveTask({ id }), ...viaTask }))?.task.worksiteId ?? null;
      case 'taskWorker':
        return (await this.prisma.taskWorker.findFirst({ where: ofLiveTask({ id }), ...viaTask }))?.task.worksiteId ?? null;
      case 'taskEquipment':
        return (await this.prisma.taskEquipment.findFirst({ where: ofLiveTask({ id }), ...viaTask }))?.task.worksiteId ?? null;
    }
  }
}
