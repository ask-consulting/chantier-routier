import { Worker as PrismaWorker, Prisma } from '@prisma/client';
import { PAYROLL_AMOUNT_MAX, PayBasis } from '@chantia/shared';
import { Worker, type WorkerPay } from '../../domain/entities/worker.entity';

export class WorkerMapper {
  /**
   * The file's pay: the history's due today (`filePayInForce`), else the
   * columns, else an old hourly rate alone — by the hour.
   */
  /**
   * The pay in force, else the file's columns, else the old `hourly_rate` by
   * the hour — the first a pay can hold (above 0, at most `PAYROLL_AMOUNT_MAX`).
   * `hourly_rate` never had a bound, and the history copied it as it was: a
   * rate out of bounds is no pay, to set again by hand (docs/21).
   */
  static payOf(row: Pick<PrismaWorker, 'payBasis' | 'rate' | 'hourlyRate'>, inForce?: WorkerPay): WorkerPay | null {
    const candidates: (WorkerPay | null)[] = [
      inForce ?? null,
      row.payBasis !== null && row.rate !== null ? { payBasis: row.payBasis as PayBasis, rate: Number(row.rate) } : null,
      row.hourlyRate === null ? null : { payBasis: PayBasis.HOUR, rate: Number(row.hourlyRate) },
    ];
    return candidates.find((pay): pay is WorkerPay => pay !== null && pay.rate > 0 && pay.rate <= PAYROLL_AMOUNT_MAX) ?? null;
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
