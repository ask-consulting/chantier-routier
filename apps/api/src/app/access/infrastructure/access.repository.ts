import { Inject, Injectable } from '@nestjs/common';
import {
  BASE_PROFILES,
  baseProfileFor,
  IAccessGrant,
  IAccessProfile,
  Permission,
  UserRole,
} from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AccessRepositoryPort } from '../domain/access-repository.port';

const PERMISSIONS: ReadonlySet<string> = new Set(Object.values(Permission));

/** A stored permission the code no longer knows grants nothing. */
const known = (permissions: readonly string[]): Permission[] =>
  permissions.filter((permission): permission is Permission => PERMISSIONS.has(permission));

@Injectable()
export class AccessRepository implements AccessRepositoryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async loadGrant(userId: string): Promise<IAccessGrant> {
    const accesses = await this.prisma.userAccess.findMany({
      where: { userId },
      include: { profile: true, worksites: { select: { worksiteId: true } } },
    });
    return {
      accesses: accesses.map((access) => ({
        // The administrator's profile holds every permission, including ones
        // added after it was stored.
        permissions: access.profile.isAdmin ? Object.values(Permission) : known(access.profile.permissions),
        allWorksites: access.allWorksites,
        worksiteIds: access.worksites.map((scope) => scope.worksiteId),
      })),
    };
  }

  async listProfiles(): Promise<IAccessProfile[]> {
    const rows = await this.prisma.accessProfile.findMany({
      orderBy: [{ isAdmin: 'desc' }, { name: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      permissions: row.isAdmin ? Object.values(Permission) : known(row.permissions),
      isAdmin: row.isAdmin,
      baseKey: (row.baseKey as UserRole | null) ?? null,
    }));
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
