import { Inject, Injectable } from '@nestjs/common';
import {
  BASE_PROFILES,
  baseProfileFor,
  IAccessGrant,
  IAccessProfile,
  ISaveAccessProfile,
  IUserAccess,
  IUserAccesses,
  normalizePermissions,
  Permission,
  UserRole,
} from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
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

  async loadStanding(userId: string): Promise<{ active: boolean; grant: IAccessGrant }> {
    const [account, accesses] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: userId }, select: { active: true } }),
      this.prisma.userAccess.findMany({
        where: { userId },
        include: { profile: true, worksites: { select: { worksiteId: true } } },
      }),
    ]);
    // A deactivated account — or one deleted since its token was signed — may
    // do nothing, whatever accesses are still stored for it.
    if (!account?.active) {
      return { active: false, grant: { accesses: [] } };
    }
    const grant: IAccessGrant = {
      accesses: accesses.map((access) => ({
        // The administrator's profile holds every permission, including ones
        // added after it was stored.
        permissions: access.profile.isAdmin ? Object.values(Permission) : known(access.profile.permissions),
        allWorksites: access.allWorksites,
        worksiteIds: access.worksites.map((scope) => scope.worksiteId),
        profileName: access.profile.name,
      })),
    };
    return { active: true, grant };
  }

  async listProfiles(): Promise<IAccessProfile[]> {
    const rows = await this.prisma.accessProfile.findMany({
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

  async updateProfile(id: string, data: ISaveAccessProfile): Promise<IAccessProfile> {
    const row = await this.prisma.accessProfile.update({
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

  async findWorksiteIds(ids: string[]): Promise<string[]> {
    const rows = await this.prisma.worksite.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async isActiveUser(userId: string): Promise<boolean> {
    // Read across contexts on purpose: identity owns accounts.
    return (await this.prisma.user.count({ where: { id: userId, active: true } })) > 0;
  }

  async findAdministrators(): Promise<string[]> {
    const rows = await this.prisma.userAccess.findMany({
      where: { profile: { isAdmin: true } },
      select: { userId: true },
    });
    const holders = [...new Set(rows.map((row) => row.userId))];
    const active = await this.prisma.user.findMany({
      where: { id: { in: holders }, active: true },
      select: { id: true },
    });
    return active.map((user) => user.id);
  }

  async replaceUserAccesses(organizationId: string, userId: string, accesses: IUserAccess[]): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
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
  private async ensureBaseProfiles(organizationId: string): Promise<void> {
    await this.prisma.accessProfile.createMany({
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
  }

  async syncFromRole(user: { id: string; organizationId: string; role: UserRole }): Promise<void> {
    await this.ensureBaseProfiles(user.organizationId);
    const base = baseProfileFor(user.role);
    const profile = await this.prisma.accessProfile.findFirstOrThrow({
      where: { organizationId: user.organizationId, baseKey: base.key },
    });
    await this.prisma.$transaction(async (tx) => {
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

  async forget(userId: string): Promise<void> {
    await this.prisma.userAccess.deleteMany({ where: { userId } });
  }
}
