import { Inject, Injectable } from '@nestjs/common';
import { IRateChange, PayMode, RateChangeScope } from '@chantia/shared';
import {
  rateChangeData,
  today,
  toRateChange,
} from '@shared/infrastructure/rate-history/rate-history';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Worker } from '../../domain/entities/worker.entity';
import { WorkerRateChange, WorkerRepositoryPort } from '../../domain/ports/worker-repository.port';
import { WorkerMapper } from '../mappers/worker.mapper';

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
    const data = WorkerMapper.toPersistence(worker);
    const upsert = this.prisma.worker.upsert({
      where: { id: worker.id },
      create: data,
      update: data,
    });
    // No rate yet, no line: the history starts with the first rate set.
    if (!rateChange || worker.hourlyRate === null) {
      return WorkerMapper.toDomain(await upsert);
    }
    // The worker's own rate is by the hour; it applies from today.
    const [row] = await this.prisma.$transaction([
      upsert,
      this.prisma.workerRateChange.create({
        data: rateChangeData({
          organizationId: worker.organizationId,
          workerId: worker.id,
          scope: RateChangeScope.WORKER,
          payMode: PayMode.HOUR,
          previousRate: rateChange.previousRate,
          rate: worker.hourlyRate,
          effectiveFrom: today(),
          changedById: rateChange.changedById,
        }),
      }),
    ]);
    return WorkerMapper.toDomain(row);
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
