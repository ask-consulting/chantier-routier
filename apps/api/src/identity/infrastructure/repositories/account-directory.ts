import { Injectable } from '@nestjs/common';
import { AccountDirectory, AccountName } from '@shared/accounts/account-directory.port';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';

/**
 * From the accounts — tenant-filtered — to their people: a name is read only
 * for an account of the caller's company, never by looking a person up.
 */
@Injectable()
export class PrismaAccountDirectory implements AccountDirectory {
  constructor(private readonly prisma: IdentityPrismaService) {}

  async activeNames(accountIds: readonly string[], options: { staffOnly?: boolean } = {}): Promise<AccountName[]> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(accountIds)] }, active: true, ...(options.staffOnly ? { kind: 'staff' as const } : {}) },
      select: { id: true, person: { select: { firstName: true, lastName: true } } },
      orderBy: [{ person: { lastName: 'asc' } }, { person: { firstName: 'asc' } }],
    });
    return rows.map((row) => ({ id: row.id, firstName: row.person.firstName, lastName: row.person.lastName }));
  }
}
