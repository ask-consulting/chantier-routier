import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { Supplier } from '../../domain/entities/supplier.entity';
import { SUPPLIER_REPOSITORY_PORT, SupplierRepositoryPort } from '../../domain/ports/supplier-repository.port';
import { CreateSupplierCommand, DeleteSupplierCommand, UpdateSupplierCommand } from './supplier.commands';

@CommandHandler(CreateSupplierCommand)
export class CreateSupplierHandler implements ICommandHandler<CreateSupplierCommand> {
  constructor(@Inject(SUPPLIER_REPOSITORY_PORT) private readonly repository: SupplierRepositoryPort) {}

  execute({ organizationId, data }: CreateSupplierCommand): Promise<Supplier> {
    return this.repository.save(Supplier.create({ id: randomUUID(), organizationId, ...data }));
  }
}

@CommandHandler(UpdateSupplierCommand)
export class UpdateSupplierHandler implements ICommandHandler<UpdateSupplierCommand> {
  constructor(@Inject(SUPPLIER_REPOSITORY_PORT) private readonly repository: SupplierRepositoryPort) {}

  async execute({ supplierId, data }: UpdateSupplierCommand): Promise<Supplier> {
    const supplier = await this.repository.findById(supplierId);
    if (!supplier) {
      // Another tenant's row is not found either — the filter saw to that.
      throw new ResourceNotFoundException('Supplier', supplierId);
    }
    return this.repository.save(supplier.with(data));
  }
}

/**
 * Removes a supplier from every list and lookup, without a `DELETE`. Nothing
 * points at suppliers yet; once orders do, they keep their supplier's name.
 */
@CommandHandler(DeleteSupplierCommand)
export class DeleteSupplierHandler implements ICommandHandler<DeleteSupplierCommand> {
  constructor(@Inject(SUPPLIER_REPOSITORY_PORT) private readonly repository: SupplierRepositoryPort) {}

  async execute({ supplierId }: DeleteSupplierCommand): Promise<Supplier> {
    const supplier = await this.repository.findById(supplierId);
    if (!supplier) {
      throw new ResourceNotFoundException('Supplier', supplierId);
    }
    return this.repository.save(supplier.deleted());
  }
}
