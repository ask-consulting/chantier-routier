import { Inject, Injectable } from '@nestjs/common';
import { WorkerLookup } from '@shared/workers/worker-lookup.port';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';

/** Tenant-scoped like every read: a worker of another company is simply not found. */
@Injectable()
export class PrismaWorkerLookup implements WorkerLookup {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async isCompanyWorker(workerId: string): Promise<boolean> {
    return (await this.prisma.worker.count({ where: { id: workerId, deletedAt: null } })) > 0;
  }
}
