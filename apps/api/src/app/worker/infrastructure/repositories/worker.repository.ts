import { Inject, Injectable } from '@nestjs/common';
import { IRateChange, IWorkerRate, PayBasis, PayMode, RateChangeScope } from '@chantia/shared';
import {
  rateChangeData,
  today,
  toRateChange,
} from '@shared/infrastructure/rate-history/rate-history';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Worker } from '../../domain/entities/worker.entity';
import { WorkerRateChange, WorkerRepositoryPort } from '../../domain/ports/worker-repository.port';
import { WorkerMapper } from '../mappers/worker.mapper';

type TenantTransaction = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];

/**
 * A new worker is created. One read before (it carries the `updatedAt` it was
 * read at) is written only if its row is still as read: changed meanwhile by
 * someone else, it is refused rather than written over — nothing written.
 */
async function writeUnchanged(db: TenantPrismaClient | TenantTransaction, worker: Worker) {
  const data = WorkerMapper.toPersistence(worker);
  if (!worker.updatedAt) {
    return db.worker.create({ data });
  }
  const { count } = await db.worker.updateMany({ where: { id: worker.id, updatedAt: worker.updatedAt }, data });
  if (count !== 1) {
    throw new StaleEditException('worker');
  }
  return db.worker.findUniqueOrThrow({ where: { id: worker.id } });
}

@Injectable()
export class WorkerRepository implements WorkerRepositoryPort {
  constructor(
    @Inject(TENANT_PRISMA)
    private readonly prisma: TenantPrismaClient,
  ) {}

  async search(params: SearchParams): Promise<SearchResult<Worker>> {
    const { skip, take, page } = getPrismaPagination(params);
    // No tenant clause here: the extension adds it to both queries below.
    // Sorted by name rather than by creation: a payroll is read alphabetically,
    // and "who did we add last" is not a question anybody asks of it.
    const { where, orderBy } = buildPrismaSearchQuery(params, 'name', {
      searchableFields: ['name', 'qualification'],
    });
    // Not optional: a soft-deleted worker exists only to keep past timesheets
    // computable, and must never surface in a payroll listing.
    const notDeleted = { ...where, deletedAt: null };

    const [rows, total] = await Promise.all([
      this.prisma.worker.findMany({ where: notDeleted, orderBy, skip, take }),
      this.prisma.worker.count({ where: notDeleted }),
    ]);

    return {
      items: rows.map((row) => WorkerMapper.toDomain(row)),
      total,
      page,
      limit: take ?? total,
    };
  }

  async findById(id: string): Promise<Worker | null> {
    // A soft-deleted worker must read as gone here too — the same rule
    // `search` follows, so a caller cannot reach one by id that it would
    // never see in a list.
    const row = await this.prisma.worker.findUnique({ where: { id, deletedAt: null } });
    return row ? WorkerMapper.toDomain(row) : null;
  }

  async save(worker: Worker, rateChange?: WorkerRateChange): Promise<Worker> {
    // No rate yet, no line: the history starts with the first rate set.
    const pay = worker.pay;
    if (!rateChange || pay === null) {
      return WorkerMapper.toDomain(await writeUnchanged(this.prisma, worker));
    }
    // One transaction: a worker refused as changed meanwhile leaves no line
    // in the history either. The file's basis is the line's way of paying —
    // by the month, the salary — from the day given, today by default. The
    // file keeps the latest; what is in force on a day is read from here.
    const row = await this.prisma.$transaction(async (tx) => {
      const written = await writeUnchanged(tx, worker);
      await tx.workerRateChange.create({
        data: rateChangeData({
          organizationId: worker.organizationId,
          workerId: worker.id,
          scope: RateChangeScope.WORKER,
          payMode: pay.payBasis as unknown as PayMode,
          previousRate: rateChange.previousRate,
          rate: pay.rate,
          effectiveFrom: rateChange.effectiveFrom ?? today(),
          reason: rateChange.reason ?? null,
          changedById: rateChange.changedById,
        }),
      });
      return written;
    });
    return WorkerMapper.toDomain(row);
  }

  async listRates(): Promise<IWorkerRate[]> {
    const rows = await this.prisma.worker.findMany({
      where: { deletedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, hourlyRate: true, payBasis: true, rate: true },
    });
    return rows.map((row) => ({
      workerId: row.id,
      hourlyRate: row.hourlyRate === null ? null : Number(row.hourlyRate),
      payBasis: row.payBasis as PayBasis | null,
      rate: row.rate === null ? null : Number(row.rate),
    }));
  }

  async assignedOtherwise(workerId: string, payBasis: PayBasis): Promise<boolean> {
    // Going to the month: any other way is in the way. Leaving it: the month is.
    const payMode = payBasis === PayBasis.MONTH ? { not: PayMode.MONTH } : PayMode.MONTH;
    const [onWorksites, onTasks] = await Promise.all([
      this.prisma.worksiteWorker.count({ where: { workerId, payMode } }),
      this.prisma.taskWorker.count({ where: { workerId, payMode } }),
    ]);
    return onWorksites + onTasks > 0;
  }

  async listRateHistory(workerId: string): Promise<IRateChange[]> {
    const rows = await this.prisma.workerRateChange.findMany({
      where: { workerId },
      include: { worksite: { select: { name: true } }, task: { select: { label: true } } },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toRateChange);
  }
}
