import { Injectable } from '@nestjs/common';
import { AccountDirectory, AccountName } from '@shared/accounts/account-directory.port';
import type { AccountNames } from '@shared/accounts/account-names.port';
import { AccountWorkers } from '@shared/accounts/account-workers.port';
import { visibleIdentity } from '../mappers/visible-identity';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

/**
 * From the accounts — tenant-filtered — to their people: a name is read only
 * for an account of the caller's company, never by looking a person up.
 */
@Injectable()
export class PrismaAccountDirectory implements AccountDirectory, AccountWorkers, AccountNames {
  constructor(private readonly prisma: IdentityPrismaService) {}

  async activeNames(accountIds: readonly string[], options: { staffOnly?: boolean } = {}): Promise<AccountName[]> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(accountIds)] }, active: true, ...(options.staffOnly ? { kind: 'staff' as const } : {}) },
      select: {
        id: true,
        joinedAt: true,
        invitedFirstName: true,
        invitedLastName: true,
        invitedLocale: true,
        person: { select: { firstName: true, lastName: true, locale: true, lastLoginAt: true } },
      },
    });
    // The names the company may see (visibleIdentity), sorted on them — never
    // on a name it did not type.
    return rows
      .map((row) => ({ id: row.id, ...visibleIdentity(row) }))
      .map(({ id, firstName, lastName }) => ({ id, firstName, lastName }))
      .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  }

  async names(accountIds: readonly string[]): Promise<AccountName[]> {
    if (accountIds.length === 0) {
      return [];
    }
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(accountIds)] } },
      select: { id: true, joinedAt: true, invitedFirstName: true, invitedLastName: true, invitedLocale: true, person: { select: { firstName: true, lastName: true, locale: true, lastLoginAt: true } } },
    });
    return rows.map((row) => {
      const { firstName, lastName } = visibleIdentity(row);
      return { id: row.id, firstName, lastName };
    });
  }

  async linkedWorkers(accountIds: readonly string[]): Promise<{ id: string; workerId: string }[]> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(accountIds)] }, workerId: { not: null } },
      select: { id: true, workerId: true },
    });
    return rows.map((row) => ({ id: row.id, workerId: row.workerId! }));
  }
}
