import { Worker as PrismaWorker, Prisma } from '@prisma/client';
import { PayBasis } from '@chantia/shared';
import { Worker, type WorkerPay } from '../../domain/entities/worker.entity';

export class WorkerMapper {
  /**
   * The file's pay: the history's due today (`filePayInForce`), else the
   * columns, else an old hourly rate alone — by the hour.
   */
  static payOf(row: Pick<PrismaWorker, 'payBasis' | 'rate' | 'hourlyRate'>, inForce?: WorkerPay): WorkerPay | null {
    if (inForce) {
      return inForce;
    }
    if (row.payBasis !== null && row.rate !== null) {
      return { payBasis: row.payBasis as PayBasis, rate: Number(row.rate) };
    }
    return row.hourlyRate === null ? null : { payBasis: PayBasis.HOUR, rate: Number(row.hourlyRate) };
  }

  static toDomain(row: PrismaWorker, inForce?: WorkerPay): Worker {
    return Worker.create({
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      qualification: row.qualification,
      // Prisma hands back a BigInt; the domain works in numbers, and an hourly
      // rate at two decimals is nowhere near the precision that would hurt.
      hourlyRate: row.hourlyRate === null ? null : Number(row.hourlyRate),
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
