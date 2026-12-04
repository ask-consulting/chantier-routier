import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { normalizeTaxId } from '@chantia/shared';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Supplier } from '../../domain/entities/supplier.entity';
import { SupplierTaxIdTakenException } from '../../domain/exceptions/supplier.exceptions';
import { SupplierRepositoryPort } from '../../domain/ports/supplier-repository.port';
import { SupplierMapper } from '../mappers/supplier.mapper';

/**
 * A unique violation on the tax id index — named or by its columns, depending
 * on how the driver reports it. Any other one stays an error of its own.
 */
function isTaxIdClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return Array.isArray(target) ? target.includes('tax_id') || target.includes('taxId') : String(target).includes('tax_id');
}

@Injectable()
export class SupplierRepository implements SupplierRepositoryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async search(params: SearchParams): Promise<SearchResult<Supplier>> {
    const { skip, take, page } = getPrismaPagination(params);
    // No tenant clause: the extension adds it.
    const { where, orderBy } = buildPrismaSearchQuery(params, 'name', {
      searchableFields: ['name', 'phone'],
    });
    // The tax id is stored normalized: « 1234567 a/m » is looked up as « 1234567A/M ».
    const taxId = typeof params.filters?.search === 'string' ? normalizeTaxId(params.filters.search) : null;
    if (taxId && Array.isArray(where.OR)) {
      where.OR.push({ taxId: { contains: taxId } });
    }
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
      if (isTaxIdClash(error)) {
        throw new SupplierTaxIdTakenException();
      }
      throw error;
    }
  }
}
