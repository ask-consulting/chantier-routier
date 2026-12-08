import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { CreateSupplierHandler, DeleteSupplierHandler, UpdateSupplierHandler } from './application/commands/supplier.handlers';
import { GetSupplierByIdHandler, GetSuppliersHandler } from './application/queries/supplier.queries';
import { SUPPLIER_REPOSITORY_PORT } from './domain/ports/supplier-repository.port';
import { SupplierRepository } from './infrastructure/repositories/supplier.repository';
import { SupplierController } from './presentation/controllers/supplier.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [SupplierController],
  providers: [
    CreateSupplierHandler,
    UpdateSupplierHandler,
    DeleteSupplierHandler,
    GetSuppliersHandler,
    GetSupplierByIdHandler,
    { provide: SUPPLIER_REPOSITORY_PORT, useClass: SupplierRepository },
  ],
})
export class SupplierModule {}
