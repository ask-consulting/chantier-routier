import { Inject, Injectable } from '@nestjs/common';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksiteLocator, WorksiteResource } from '@shared/auth';

/** One query per lookup, scoped to the tenant: another company's id finds nothing. */
@Injectable()
export class PrismaWorksiteLocator implements WorksiteLocator {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async worksiteOf(resource: WorksiteResource, id: string): Promise<string | null> {
    const viaTask = { select: { task: { select: { worksiteId: true } } } } as const;
    switch (resource) {
      case 'worksite':
        return (await this.prisma.worksite.findFirst({ where: { id, deletedAt: null }, select: { id: true } }))?.id ?? null;
      case 'worksiteTask':
        return (await this.prisma.worksiteTask.findFirst({ where: { id }, select: { worksiteId: true } }))
          ?.worksiteId ?? null;
      case 'file':
        return (
          await this.prisma.storedFile.findFirst({
            where: { id, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'worksiteWorker':
        return (await this.prisma.worksiteWorker.findFirst({ where: { id }, select: { worksiteId: true } }))
          ?.worksiteId ?? null;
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
      case 'contractItem':
        return (
          await this.prisma.contractItem.findFirst({
            where: { id, deletedAt: null, worksite: { deletedAt: null } },
            select: { worksiteId: true },
          })
        )?.worksiteId ?? null;
      case 'taskMaterial':
        return (await this.prisma.taskMaterial.findFirst({ where: { id }, ...viaTask }))?.task.worksiteId ?? null;
      case 'taskWorker':
        return (await this.prisma.taskWorker.findFirst({ where: { id }, ...viaTask }))?.task.worksiteId ?? null;
      case 'taskEquipment':
        return (await this.prisma.taskEquipment.findFirst({ where: { id }, ...viaTask }))?.task.worksiteId ?? null;
    }
  }
}
