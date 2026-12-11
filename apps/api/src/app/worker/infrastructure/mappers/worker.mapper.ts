import { Worker as PrismaWorker, Prisma } from '@prisma/client';
import { PayBasis } from '@chantia/shared';
import { Worker } from '../../domain/entities/worker.entity';

export class WorkerMapper {
  static toDomain(row: PrismaWorker): Worker {
    return Worker.create({
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      qualification: row.qualification,
      // Prisma hands back a BigInt; the domain works in numbers, and an hourly
      // rate at two decimals is nowhere near the precision that would hurt.
      hourlyRate: row.hourlyRate === null ? null : Number(row.hourlyRate),
      pay: row.payBasis !== null && row.rate !== null ? { payBasis: row.payBasis as PayBasis, rate: Number(row.rate) } : null,
      active: row.active,
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  static toPersistence(worker: Worker): Prisma.WorkerUncheckedCreateInput {
    return {
      id: worker.id,
      organizationId: worker.organizationId,
      name: worker.name,
      qualification: worker.qualification,
      hourlyRate: worker.hourlyRate,
      payBasis: worker.pay?.payBasis ?? null,
      rate: worker.pay?.rate ?? null,
      active: worker.active,
      deletedAt: worker.deletedAt,
    };
  }
}
