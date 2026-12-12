import { Inject, Injectable } from '@nestjs/common';
import {
  BASE_PROFILES,
  PRESET_PROFILES,
  baseProfileFor,
  COMPANY_PRIVILEGES,
  externalGrant,
  isUsableAccount,
  IAccessGrant,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  normalizePermissions,
  Permission,
  UserRole,
  ExternalRole,
  ADMINISTRATOR_GRANTS,
  externalRoleGrantedByAdministratorsOnly,
} from '@chantia/shared';
import { USABLE_ACCOUNT } from '@shared/accounts/usable-account';
import { IAccountStanding, Transaction } from '@shared/auth';
import { TENANT_PRISMA, TenantPrismaClient, TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { AccessRepositoryPort } from '../domain/access-repository.port';

/** A stored permission the code no longer knows grants nothing. */
const known = normalizePermissions;

type ProfileRow = {
  id: string;
  name: string;
  description: string | null;
  permissions: string[];
  isAdmin: boolean;
  baseKey: string | null;
  accesses: { userId: string }[];
};

function toProfile(row: ProfileRow): IAccessProfile {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    // The administrator's holds every permission, including ones added after it was stored.
    permissions: row.isAdmin ? Object.values(Permission) : known(row.permissions),
    isAdmin: row.isAdmin,
    baseKey: (row.baseKey as UserRole | null) ?? null,
    userCount: new Set(row.accesses.map((access) => access.userId)).size,
  };
}

const WITH_HOLDERS = { accesses: { select: { userId: true } } } as const;

@Injectable()
export class AccessRepository implements AccessRepositoryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async loadStanding(userId: string): Promise<IAccountStanding> {
    const [account, accesses] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: userId },
        select: { active: true, kind: true, externalRole: true, joinedAt: true, person: { select: { passwordHash: true } } },
      }),
      this.prisma.userAccess.findMany({
        where: { userId },
        include: { profile: true, worksites: { select: { worksiteId: true } } },
      }),
    ]);
    // A deactivated account — or one deleted since its token was signed — may
    // do nothing, whatever accesses are still stored for it.
    // Nor an account that cannot be used — an invitation not yet accepted, a
    // person without a password: the one rule, isUsableAccount.
    if (!account || !isUsableAccount({ ...account, passwordHash: account.person.passwordHash })) {
      return {
        active: false,
        grant: { accesses: [] },
        external: account?.kind === 'external',
        externalRole: account?.kind === 'external' ? ((account.externalRole as ExternalRole | null) ?? null) : null,
      };
    }
    const grant: IAccessGrant = {
      accesses: accesses.map((access) => {
        // The administrator's profile holds every permission, including ones
        // added after it was stored.
        const held = access.profile.isAdmin ? Object.values(Permission) : known(access.profile.permissions);
        return {
          // On a list of worksites, nothing that changes the company: asked
          // « anywhere? », a grant would say yes. Whatever a row says.
          permissions: access.allWorksites ? held : held.filter((permission) => !COMPANY_PRIVILEGES.has(permission)),
          allWorksites: access.allWorksites,
          worksiteIds: access.worksites.map((scope) => scope.worksiteId),
          profileName: access.profile.name,
        };
      }),
    };
    // An outside party's grant is cut to its role's boundary whatever is
    // stored: a row written past `check` — by hand, by a migration, a
    // laboratory given the engineer's profile — still opens nothing more.
    const external = account.kind === 'external';
    const externalRole = external ? ((account.externalRole as ExternalRole | null) ?? null) : null;
    return { active: true, grant: external ? externalGrant(grant, externalRole) : grant, external, externalRole };
  }

  async listProfiles(tx?: Transaction): Promise<IAccessProfile[]> {
    const rows = await (tx ? prismaOf(tx) : this.prisma).accessProfile.findMany({
      orderBy: [{ isAdmin: 'desc' }, { name: 'asc' }],
      include: WITH_HOLDERS,
    });
    return rows.map(toProfile);
  }

  async findProfile(id: string): Promise<IAccessProfile | null> {
    const row = await this.prisma.accessProfile.findFirst({ where: { id }, include: WITH_HOLDERS });
    return row ? toProfile(row) : null;
  }

  async findProfileIdByName(name: string): Promise<string | null> {
    const row = await this.prisma.accessProfile.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async createProfile(organizationId: string, data: ISaveAccessProfile): Promise<IAccessProfile> {
    const row = await this.prisma.accessProfile.create({
      data: {
        organizationId,
        name: data.name,
        description: data.description ?? null,
        permissions: known(data.permissions),
      },
      include: WITH_HOLDERS,
    });
    return toProfile(row);
  }

  /**
   * Runs `work` on the profile as it is once its row is locked — so what a
   * change adds is reckoned on what is really there, and two changes of one
   * profile run one after the other. `null` for an unknown profile (or
   * another company's: the tenant filter hides it).
   */
  async withProfileLocked<T>(
    id: string,
    work: (profile: IAccessProfile | null, tx: Transaction) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const located = await tx.accessProfile.findFirst({ where: { id }, select: { organizationId: true } });
      if (located) {
        // The company's lock first — the one every change of who holds what
        // takes — then the profile's row: always in this order, so a profile
        // widened and a profile handed out wait for each other, and never
        // for each other in a circle.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`administrators:${located.organizationId}`}))`;
        // Raw SQL escapes the tenant filter: the company is named here too.
        await tx.$executeRaw`SELECT 1 FROM "public"."access_profiles" WHERE "id" = ${id}::uuid AND "organization_id" = ${located.organizationId}::uuid FOR UPDATE`;
      }
      const row = located ? await tx.accessProfile.findFirst({ where: { id }, include: WITH_HOLDERS }) : null;
      return work(row ? toProfile(row) : null, tx as unknown as Transaction);
    });
  }

  async updateProfile(id: string, data: ISaveAccessProfile, tx?: Transaction): Promise<IAccessProfile> {
    const row = await (tx ? prismaOf(tx) : this.prisma).accessProfile.update({
      where: { id },
      data: {
        name: data.name,
        description: data.description ?? null,
        permissions: known(data.permissions),
      },
      include: WITH_HOLDERS,
    });
    return toProfile(row);
  }

  async deleteProfile(id: string): Promise<void> {
    await this.prisma.accessProfile.delete({ where: { id } });
  }

  async listUserAccesses(): Promise<IUserAccesses[]> {
    const rows = await this.prisma.userAccess.findMany({
      include: { worksites: { select: { worksiteId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const byUser = new Map<string, IUserAccess[]>();
    for (const row of rows) {
      byUser.set(row.userId, [
        ...(byUser.get(row.userId) ?? []),
        {
          profileId: row.profileId,
          allWorksites: row.allWorksites,
          worksiteIds: row.worksites.map((scope) => scope.worksiteId),
        },
      ]);
    }
    return [...byUser].map(([userId, accesses]) => ({ userId, accesses }));
  }

  async findProfileIds(ids: string[]): Promise<string[]> {
    const rows = await this.prisma.accessProfile.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return rows.map((row) => row.id);
  }

  async findWorksiteIds(ids: string[], tx?: Transaction): Promise<string[]> {
    const rows = await (tx ? prismaOf(tx) : this.prisma).worksite.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async isActiveUser(userId: string): Promise<boolean> {
    // Read across contexts on purpose: identity owns accounts.
    return (await this.prisma.user.count({ where: { id: userId, active: true } })) > 0;
  }

  async outsideParty(userId: string): Promise<{ role: ExternalRole | null } | null> {
    const account = await this.prisma.user.findFirst({ where: { id: userId, kind: 'external' }, select: { externalRole: true } });
    return account ? { role: (account.externalRole as ExternalRole | null) ?? null } : null;
  }

  async outsideRolesHolding(profileId: string, tx?: Transaction): Promise<(ExternalRole | null)[]> {
    const db = tx ? prismaOf(tx) : this.prisma;
    const holders = await db.userAccess.findMany({ where: { profileId }, select: { userId: true } });
    const outside = await db.user.findMany({
      where: { id: { in: holders.map((h) => h.userId) }, kind: 'external' },
      select: { externalRole: true },
    });
    return outside.map((account) => (account.externalRole as ExternalRole | null) ?? null);
  }

  async holdsProfile(userId: string, profileId: string): Promise<boolean> {
    return (await this.prisma.userAccess.count({ where: { userId, profileId } })) > 0;
  }

  async holdsAdministratorProfile(userId: string, tx?: Transaction): Promise<boolean> {
    const db = tx ? prismaOf(tx) : this.prisma;
    // Staff only: an outside party never acts as one, whatever a row says.
    if ((await db.user.count({ where: { id: userId, kind: 'staff' } })) === 0) {
      return false;
    }
    return (await db.userAccess.count({ where: { userId, profile: { isAdmin: true } } })) > 0;
  }

  async isAdministratorsToManage(userId: string, tx?: Transaction): Promise<boolean> {
    const db = tx ? prismaOf(tx) : this.prisma;
    if (await this.holdsAdministratorProfile(userId, tx)) {
      return true;
    }
    const account = await db.user.findFirst({ where: { id: userId }, select: { kind: true, externalRole: true } });
    if (account?.kind === 'external' && externalRoleGrantedByAdministratorsOnly(account.externalRole as ExternalRole | null)) {
      return true;
    }
    return (await db.userAccess.count({ where: { userId, profile: { permissions: { hasSome: [...ADMINISTRATOR_GRANTS] } } } })) > 0;
  }

  /**
   * One lock per company, taken in the transaction and released with it: two
   * writes that might each take an administrator away run one after the other,
   * and the second counts what the first left.
   */
  async underAdministratorsLock<T>(
    organizationId: string,
    write: (tx: Transaction) => Promise<T>,
    verify: (before: number, after: number) => void,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`administrators:${organizationId}`}))`;
      const before = await activeAdministrators(tx, organizationId);
      const result = await write(tx as unknown as Transaction);
      verify(before, await activeAdministrators(tx, organizationId));
      return result;
    });
  }

  async worksiteMembers(worksiteId: string, tx: Transaction): Promise<{ userId: string; profileId: string }[]> {
    const rows = await prismaOf(tx).userAccess.findMany({
      where: { allWorksites: false, worksites: { some: { worksiteId } } },
      select: { userId: true, profileId: true },
    });
    return rows;
  }

  async applyWorksiteMembers(
    organizationId: string,
    worksiteId: string,
    changes: {
      remove: readonly { userId: string; profileId: string }[];
      add: readonly { userId: string; profileId: string }[];
    },
    tx: Transaction,
  ): Promise<void> {
    const db = prismaOf(tx);
    for (const { userId, profileId } of changes.remove) {
      await db.userAccessWorksite.deleteMany({
        where: { worksiteId, access: { userId, profileId, allWorksites: false } },
      });
    }
    for (const { userId, profileId } of changes.add) {
      // An access left with no worksite stays: its profile is the person's,
      // and it may still hold what is not about a worksite.
      const access = await db.userAccess.upsert({
        where: { userId_profileId_allWorksites: { userId, profileId, allWorksites: false } },
        create: { organizationId, userId, profileId, allWorksites: false },
        update: {},
      });
      await db.userAccessWorksite.create({ data: { organizationId, accessId: access.id, worksiteId } });
    }
  }

  async replaceUserAccesses(
    organizationId: string,
    userId: string,
    accesses: IUserAccess[],
    tx?: Transaction,
  ): Promise<void> {
    await this.inTransaction(tx, async (tx) => {
      await tx.userAccess.deleteMany({ where: { userId } });
      for (const access of accesses) {
        await tx.userAccess.create({
          data: {
            organizationId,
            userId,
            profileId: access.profileId,
            allWorksites: access.allWorksites,
            worksites: access.allWorksites
              ? undefined
              : { create: access.worksiteIds.map((worksiteId) => ({ organizationId, worksiteId })) },
          },
        });
      }
    });
  }

  /**
   * The base profiles of an organization, created the first time one is
   * needed: a company registered after the migration gets them with its first
   * account.
   */
  private async ensureBaseProfiles(organizationId: string, tx?: TenantTransaction): Promise<void> {
    await (tx ?? this.prisma).accessProfile.createMany({
      data: BASE_PROFILES.map((profile) => ({
        organizationId,
        name: profile.name,
        description: profile.description,
        permissions: [...profile.permissions],
        isAdmin: profile.key === UserRole.ADMIN,
        baseKey: profile.key,
      })),
      skipDuplicates: true,
    });
    // Found again by key: a company that renamed it is not given a second one,
    // and one that named another profile so keeps its own.
    await (tx ?? this.prisma).accessProfile.createMany({
      data: PRESET_PROFILES.map((profile) => ({
        organizationId,
        name: profile.name,
        description: profile.description,
        permissions: [...profile.permissions],
        presetKey: profile.key,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * Replaces every access of the account by its role's base profile — on its
   * creation, and when its role changes. **Without a base profile (`worker`),
   * it removes them all**: never to be called on an existing `worker` account
   * holding accesses chosen for it. The callers keep to that: a new account
   * (its invitation's accesses follow), a role actually changed, and no change
   * ever moves an account to `worker` (`RoleWithoutProfileException`).
   */
  async syncFromRole(user: { id: string; organizationId: string; role: UserRole }, tx?: Transaction): Promise<void> {
    const base = baseProfileFor(user.role);
    // Everything on the one connection of the caller's transaction, when there
    // is one: it holds the lock, and a second connection would wait on it.
    await this.inTransaction(tx, async (tx) => {
      await this.ensureBaseProfiles(user.organizationId, tx);
      // No base profile (`worker`): no access from the role — never another
      // profile in its place. The accesses chosen with an invitation follow.
      if (!base) {
        await tx.userAccess.deleteMany({ where: { userId: user.id } });
        return;
      }
      const profile = await tx.accessProfile.findFirstOrThrow({
        where: { organizationId: user.organizationId, baseKey: base.key },
      });
      const previous = await tx.userAccess.findMany({
        where: { userId: user.id },
        include: { worksites: { select: { worksiteId: true } } },
      });
      // A change of role keeps the worksites the account worked on.
      const worksiteIds = [
        ...new Set(previous.flatMap((access) => access.worksites.map((scope) => scope.worksiteId))),
      ];
      await tx.userAccess.deleteMany({ where: { userId: user.id } });
      await tx.userAccess.create({
        data: {
          organizationId: user.organizationId,
          userId: user.id,
          profileId: profile.id,
          allWorksites: base.allWorksites,
          worksites: base.allWorksites
            ? undefined
            : {
                create: worksiteIds.map((worksiteId) => ({
                  organizationId: user.organizationId,
                  worksiteId,
                })),
              },
        },
      });
    });
  }

  async forget(userId: string, tx?: Transaction): Promise<void> {
    await (tx ? prismaOf(tx) : this.prisma).userAccess.deleteMany({ where: { userId } });
  }

  /** Inside the caller's transaction when there is one, in a new one otherwise. */
  private inTransaction<T>(tx: Transaction | undefined, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return tx ? work(prismaOf(tx)) : this.prisma.$transaction(work);
  }
}

/** The Prisma client behind an opaque transaction: this repository opened it. */
function prismaOf(tx: Transaction): TenantTransaction {
  return tx as unknown as TenantTransaction;
}

/**
 * Accounts of the company that can act as administrator: holding its profile,
 * active, and able to sign in — an invited one who has not set a password yet
 * cannot, and does not count. The one test of « administrator ».
 * (A company's first administrator signs up with a password.) The company is named, not left to the tenant
 * filter: the lock above is per company, and so must be what it protects.
 */
async function activeAdministrators(tx: TenantTransaction, organizationId: string): Promise<number> {
  const holders = await tx.userAccess.findMany({
    where: { organizationId, profile: { isAdmin: true } },
    select: { userId: true },
    distinct: ['userId'],
  });
  return tx.user.count({
    where: {
      organizationId,
      // Staff only: an outside party is never the company's administrator.
      kind: 'staff',
      // Usable: active, joined, a person with a password — an invitation does not count.
      ...USABLE_ACCOUNT,
      id: { in: holders.map((holder) => holder.userId) },
    },
  });
}
