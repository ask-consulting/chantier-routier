import { Inject, Injectable } from '@nestjs/common';
import { UserRole } from '@chantia/shared';
import { ACCESS_SYNC, AccessSync, Transaction } from '@shared/auth';
import { Organization } from '../../domain/entities/organization.entity';
import { User } from '../../domain/entities/user.entity';
import { OrganizationRepositoryPort } from '../../domain/ports/organization-repository.port';
import { EmailAlreadyUsedException } from '../../domain/exceptions/identity.exceptions';
import { OrganizationMapper } from '../mappers/organization.mapper';
import { UserMapper, WITH_PERSON } from '../mappers/user.mapper';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { isUniqueViolationOn } from '../persistence/prisma-error';

@Injectable()
export class OrganizationRepository implements OrganizationRepositoryPort {
  constructor(
    private readonly prisma: IdentityPrismaService,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
  ) {}

  async findById(id: string): Promise<Organization | null> {
    const row = await this.prisma.organization.findUnique({ where: { id } });
    return row ? OrganizationMapper.toDomain(row) : null;
  }

  async save(organization: Organization): Promise<Organization> {
    const data = OrganizationMapper.toPersistence(organization);
    const row = await this.prisma.organization.upsert({
      where: { id: organization.id },
      create: data,
      update: data,
    });
    return OrganizationMapper.toDomain(row);
  }

  async createWithOwner(
    organization: Organization,
    owner: User,
  ): Promise<{ organization: Organization; owner: User }> {
    try {
      return await this.prisma.transaction(async (tx) => {
        const organizationRow = await tx.organization.create({
          data: OrganizationMapper.toPersistence(organization),
        });
        // The owner's person comes with their first account.
        await tx.person.create({ data: UserMapper.toPerson(owner) });
        const ownerRow = await tx.user.create({
          data: { ...UserMapper.toAccount(owner), personId: owner.personId },
          ...WITH_PERSON,
        });
        // The company's base profiles, and the owner's: the administrator's,
        // on every worksite — in the same transaction, or no company at all.
        await this.access.fromRole({ id: ownerRow.id, organizationId: ownerRow.organizationId, role: UserRole.ADMIN }, tx as unknown as Transaction);

        return {
          organization: OrganizationMapper.toDomain(organizationRow),
          owner: UserMapper.toDomain(ownerRow),
        };
      });
    } catch (error) {
      if (isUniqueViolationOn(error, 'email')) {
        throw new EmailAlreadyUsedException(owner.email);
      }
      throw error;
    }
  }
}
