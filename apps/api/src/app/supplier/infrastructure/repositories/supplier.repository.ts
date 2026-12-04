import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Supplier } from '../../domain/entities/supplier.entity';
import { SupplierTaxIdTakenException } from '../../domain/exceptions/supplier.exceptions';
import { SupplierRepositoryPort } from '../../domain/ports/supplier-repository.port';
import { SupplierMapper } from '../mappers/supplier.mapper';

@Injectable()
export class SupplierRepository implements SupplierRepositoryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async search(params: SearchParams): Promise<SearchResult<Supplier>> {
    const { skip, take, page } = getPrismaPagination(params);
    // No tenant clause: the extension adds it.
    const { where, orderBy } = buildPrismaSearchQuery(params, 'name', {
      searchableFields: ['name', 'taxId', 'phone'],
    });
    const current = { ...where, deletedAt: null };

    const [rows, total] = await Promise.all([
      this.prisma.supplier.findMany({ where: current, orderBy, skip, take }),
      this.prisma.supplier.count({ where: current }),
    ]);
    return { items: rows.map((row) => SupplierMapper.toDomain(row)), total, page, limit: take ?? total };
  }

  async findById(id: string): Promise<Supplier | null> {
    const row = await this.prisma.supplier.findFirst({ where: { id, deletedAt: null } });
    return row ? SupplierMapper.toDomain(row) : null;
  }

  async save(supplier: Supplier): Promise<Supplier> {
    const data = SupplierMapper.toPersistence(supplier);
    try {
      // Through the tenant filter: another organization's id is not matched by
      // the update, and its insert then fails on the primary key.
      const row = await this.prisma.supplier.upsert({ where: { id: supplier.id }, create: data, update: data });
      return SupplierMapper.toDomain(row);
    } catch (error) {
      // The only unique index besides the key is the current tax id.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new SupplierTaxIdTakenException();
      }
      throw error;
    }
  }
}
