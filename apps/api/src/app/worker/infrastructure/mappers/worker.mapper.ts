import { Worker as PrismaWorker, Prisma } from '@prisma/client';
import { payInForce } from '@shared/infrastructure/rate-history/rate-history';
import { Worker, type WorkerPay } from '../../domain/entities/worker.entity';

export class WorkerMapper {
  /** The file's pay (`payInForce`, the rule every module reads it by). */
  static payOf(row: Pick<PrismaWorker, 'payBasis' | 'rate' | 'hourlyRate'>, inForce?: WorkerPay): WorkerPay | null {
    return payInForce(row, inForce);
  }

  static toDomain(row: PrismaWorker, inForce?: WorkerPay): Worker {
    return Worker.create({
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      qualification: row.qualification,
      // The pay decides, the old hourly rate included (`payInForce`): given
      // here, the entity would make a pay of a rate out of bounds again.
      hourlyRate: null,
      pay: WorkerMapper.payOf(row, inForce),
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
