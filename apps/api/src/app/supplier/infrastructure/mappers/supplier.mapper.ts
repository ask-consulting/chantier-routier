import { Prisma, Supplier as SupplierRow } from '@prisma/client';
import { Supplier } from '../../domain/entities/supplier.entity';

export class SupplierMapper {
  static toDomain(row: SupplierRow): Supplier {
    return Supplier.create({
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      taxId: row.taxId,
      phone: row.phone,
      email: row.email,
      address: row.address,
      notes: row.notes,
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  static toPersistence(supplier: Supplier): Prisma.SupplierUncheckedCreateInput {
    return {
      id: supplier.id,
      organizationId: supplier.organizationId,
      ...supplier.fields,
      deletedAt: supplier.deletedAt,
    };
  }
}
