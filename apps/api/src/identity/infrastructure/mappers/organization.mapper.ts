import { Organization as PrismaOrganization, Prisma } from '@prisma/client';
import { Organization } from '../../domain/entities/organization.entity';

export class OrganizationMapper {
  static toDomain(row: PrismaOrganization): Organization {
    return Organization.create({
      id: row.id,
      name: row.name,
      currency: row.currency,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      legalName: row.legalName,
      taxId: row.taxId,
      address: row.address,
      phone: row.phone,
      email: row.email,
    });
  }

  static toPersistence(organization: Organization): Prisma.OrganizationUncheckedCreateInput {
    return {
      id: organization.id,
      name: organization.name,
      currency: organization.currency,
      legalName: organization.legalName,
      taxId: organization.taxId,
      address: organization.address,
      phone: organization.phone,
      email: organization.email,
    };
  }
}
