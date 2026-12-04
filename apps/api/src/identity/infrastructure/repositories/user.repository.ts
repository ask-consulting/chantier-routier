import { Inject, Injectable } from '@nestjs/common';
import { UserKind, UserRole } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { User } from '../../domain/entities/user.entity';
import { AccountChanges, AccountFieldChanges, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { EmailAlreadyUsedException, WorkerAlreadyLinkedException } from '../../domain/exceptions/identity.exceptions';
import { UserMapper } from '../mappers/user.mapper';
import { ACCESS_SYNC, AccessSync, Transaction } from '@shared/auth';
import { TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { isUniqueViolationOn, isWorkerLinkClash } from '../persistence/prisma-error';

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
   * A new account, and only that: it gets its role's base profile. Every later
   * write names its columns — `change` for what an administrator edits,
   * `update` for what a person does to their own account — so that no write
   * puts back a column somebody else changed in the meantime.
   */
  async save(user: User): Promise<User> {
    try {
      const row = await this.prisma.user.create({ data: UserMapper.toPersistence(user) });
      // An outside party's accesses are chosen with its invitation, never derived from a role.
      if (user.kind === UserKind.STAFF) {
        await this.access.fromRole({ id: row.id, organizationId: row.organizationId, role: row.role as UserRole });
      }
      return UserMapper.toDomain(row);
    } catch (error) {
      if (isUniqueViolationOn(error, 'email')) {
        throw new EmailAlreadyUsedException(user.email);
      }
      if (isWorkerLinkClash(error)) {
        throw new WorkerAlreadyLinkedException();
      }
      throw error;
    }
  }

  /**
   * The fields present, and only them. A change of role or of activation may
   * take an administrator away: it is written under `keepingAnAdministrator`,
   * the account re-read there, under the lock, and `underLock` run on that
   * reading before anything is written — the role's base profile then follows
   * from what the account really was.
   */
  async change(
    id: string,
    changes: AccountChanges,
    underLock?: (current: User, tx: Transaction) => Promise<void>,
  ): Promise<User> {
    try {
      return await this.write(id, changes, underLock);
    } catch (error) {
      if (isWorkerLinkClash(error)) {
        throw new WorkerAlreadyLinkedException();
      }
      throw error;
    }
  }

  private async write(
    id: string,
    changes: AccountChanges,
    underLock?: (current: User, tx: Transaction) => Promise<void>,
  ): Promise<User> {
    const data = {
      firstName: changes.firstName?.trim(),
      lastName: changes.lastName?.trim(),
      role: changes.role,
      active: changes.active,
      workerId: changes.workerId,
    };
    if (changes.role === undefined && changes.active === undefined) {
      return UserMapper.toDomain(await this.prisma.user.update({ where: { id }, data }));
    }
    const located = await this.prisma.user.findUnique({ where: { id }, select: { organizationId: true } });
    if (!located) {
      throw new ResourceNotFoundException('User', id);
    }
    const row = await this.access.keepingAnAdministrator(located.organizationId, async (tx) => {
      const db = tx as unknown as TenantTransaction;
      const current = await db.user.findUnique({ where: { id } });
      if (!current) {
        throw new ResourceNotFoundException('User', id);
      }
      await underLock?.(UserMapper.toDomain(current), tx);
      const written = await db.user.update({ where: { id }, data });
      if (written.role !== current.role && written.kind === 'staff') {
        await this.access.fromRole(
          { id: written.id, organizationId: written.organizationId, role: written.role as UserRole },
          tx,
        );
      }
      return written;
    });
    return UserMapper.toDomain(row);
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
