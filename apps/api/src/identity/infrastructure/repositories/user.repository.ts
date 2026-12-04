import { Inject, Injectable } from '@nestjs/common';
import { UserKind, UserRole } from '@chantia/shared';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { User } from '../../domain/entities/user.entity';
import { AccountFieldChanges, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { EmailAlreadyUsedException } from '../../domain/exceptions/identity.exceptions';
import { UserMapper } from '../mappers/user.mapper';
import { ACCESS_SYNC, AccessSync, Transaction } from '@shared/auth';
import { TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { isUniqueViolationOn } from '../persistence/prisma-error';

@Injectable()
export class UserRepository implements UserRepositoryPort {
  constructor(
    private readonly prisma: IdentityPrismaService,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
  ) {}

  async findByEmail(email: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { email } });
    return row ? UserMapper.toDomain(row) : null;
  }

  async findById(id: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? UserMapper.toDomain(row) : null;
  }

  async findByWorkerId(workerId: string): Promise<User | null> {
    const row = await this.prisma.user.findUnique({ where: { workerId } });
    return row ? UserMapper.toDomain(row) : null;
  }

  async search(params: SearchParams): Promise<SearchResult<User>> {
    const { skip, take, page } = getPrismaPagination(params);
    // No tenant clause here: the extension adds it to both queries below, and
    // it wins over anything a caller-supplied filter might try to say.
    const { where, orderBy } = buildPrismaSearchQuery(params, 'lastName', {
      searchableFields: ['firstName', 'lastName', 'email'],
    });

    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy, skip, take }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items: rows.map((row) => UserMapper.toDomain(row)),
      total,
      page,
      limit: take ?? total,
    };
  }

  /**
   * A new account, or a change of role, gives the account its role's base
   * profile — the role is still what an invitation names. Any other save (a
   * name, the last sign-in) leaves its accesses as they are.
   *
   * A change of role or of activation may take an administrator away: it is
   * written, accesses included, under `keepingAnAdministrator`, which refuses
   * to leave the company without one.
   */
  async save(user: User): Promise<User> {
    const data = UserMapper.toPersistence(user);
    try {
      const before = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { role: true, active: true },
      });
      const write = async (tx?: Transaction) => {
        const row = await (tx ? (tx as unknown as TenantTransaction) : this.prisma).user.upsert({
          where: { id: user.id },
          create: data,
          update: data,
        });
        // An outside party's accesses are chosen with its invitation, never derived from a role.
        if (before?.role !== row.role && user.kind === UserKind.STAFF) {
          await this.access.fromRole(
            { id: row.id, organizationId: row.organizationId, role: row.role as UserRole },
            tx,
          );
        }
        return row;
      };
      const row =
        before && (before.role !== data.role || before.active !== data.active)
          ? await this.access.keepingAnAdministrator(user.organizationId, write)
          : await write();
      return UserMapper.toDomain(row);
    } catch (error) {
      if (isUniqueViolationOn(error, 'email')) {
        throw new EmailAlreadyUsedException(user.email);
      }
      throw error;
    }
  }

  async update(id: string, changes: AccountFieldChanges): Promise<User> {
    const row = await this.prisma.user.update({
      where: { id },
      data: {
        lastLoginAt: changes.lastLoginAt,
        passwordHash: changes.passwordHash,
        locale: changes.locale,
        workerId: changes.workerId,
      },
    });
    return UserMapper.toDomain(row);
  }

  /** The account and its accesses together, never leaving the company without an administrator. */
  async delete(id: string): Promise<void> {
    const row = await this.prisma.user.findUnique({ where: { id }, select: { organizationId: true } });
    if (!row) {
      return;
    }
    await this.access.keepingAnAdministrator(row.organizationId, async (tx) => {
      await (tx as unknown as TenantTransaction).user.delete({ where: { id } });
      await this.access.forget(id, tx);
    });
  }
}
