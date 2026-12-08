import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { Supplier } from '../../domain/entities/supplier.entity';
import { SUPPLIER_REPOSITORY_PORT, SupplierRepositoryPort } from '../../domain/ports/supplier-repository.port';

export class GetSuppliersQuery {
  constructor(public readonly params: SearchParams) {}
}

export class GetSupplierByIdQuery {
  constructor(public readonly supplierId: string) {}
}

@QueryHandler(GetSuppliersQuery)
export class GetSuppliersHandler implements IQueryHandler<GetSuppliersQuery> {
  constructor(@Inject(SUPPLIER_REPOSITORY_PORT) private readonly repository: SupplierRepositoryPort) {}

  execute({ params }: GetSuppliersQuery): Promise<SearchResult<Supplier>> {
    return this.repository.search(params);
  }
}

@QueryHandler(GetSupplierByIdQuery)
export class GetSupplierByIdHandler implements IQueryHandler<GetSupplierByIdQuery> {
  constructor(@Inject(SUPPLIER_REPOSITORY_PORT) private readonly repository: SupplierRepositoryPort) {}

  async execute({ supplierId }: GetSupplierByIdQuery): Promise<Supplier> {
    const supplier = await this.repository.findById(supplierId);
    if (!supplier) {
      throw new ResourceNotFoundException('Supplier', supplierId);
    }
    return supplier;
  }
}
