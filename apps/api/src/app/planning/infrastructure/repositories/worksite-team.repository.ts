import { Inject, Injectable } from '@nestjs/common';
import { IWorksiteMember, IWorksiteTask, PlanNodeLevel, WorksiteStatus } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { treeOf } from '../../domain/plan-tree';
import { WorksiteTeamPort, WorksiteWithPlan } from '../../domain/ports/worksite-team.port';

const day = (value: Date | null): string | null => value?.toISOString().slice(0, 10) ?? null;

/** Far more than any person works on at once; only here so a list stays bounded. */
const MAX_VISIBLE = 200;

@Injectable()
export class WorksiteTeamRepository implements WorksiteTeamPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async listMembers(worksiteId: string): Promise<IWorksiteMember[]> {
    const accesses = await this.prisma.userAccess.findMany({
      where: { OR: [{ allWorksites: true }, { worksites: { some: { worksiteId } } }] },
      include: { profile: { select: { id: true, name: true } } },
    });
    // Read across contexts on purpose, and only names: identity owns accounts.
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(accesses.map((access) => access.userId))] }, active: true },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    return users.flatMap((user) =>
      accesses
        .filter((access) => access.userId === user.id)
        // Those on this worksite alone first: they are its team; the others are on all.
        .sort((a, b) => Number(a.allWorksites) - Number(b.allWorksites))
        .map((access) => ({
          userId: user.id,
          firstName: user.firstName,
          lastName: user.lastName,
          profileId: access.profile.id,
          profileName: access.profile.name,
          allWorksites: access.allWorksites,
        })),
    );
  }

  async findActiveUserIds(userIds: string[]): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds }, active: true },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  async findProfileIds(profileIds: string[]): Promise<string[]> {
    const profiles = await this.prisma.accessProfile.findMany({
      where: { id: { in: profileIds } },
      select: { id: true },
    });
    return profiles.map((profile) => profile.id);
  }

  async replaceMembers(
    organizationId: string,
    worksiteId: string,
    members: { userId: string; profileId: string }[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // An access left with no worksite stays: it may still hold what is not
      // about a worksite (clients, workers), and its profile is the person's.
      await tx.userAccessWorksite.deleteMany({ where: { worksiteId } });
      for (const { userId, profileId } of members) {
        const access = await tx.userAccess.upsert({
          where: {
            userId_profileId_allWorksites: { userId, profileId, allWorksites: false },
          },
          create: { organizationId, userId, profileId, allWorksites: false },
          update: {},
        });
        await tx.userAccessWorksite.create({
          data: { organizationId, accessId: access.id, worksiteId },
        });
      }
    });
  }

  async findVisible(options: { worksiteIds: 'all' | string[]; id?: string }): Promise<WorksiteWithPlan[]> {
    const rows = await this.prisma.worksite.findMany({
      where: {
        deletedAt: null,
        // The list is what one can switch to: the worksites under way, and the ones
        // being prepared — a team is set up before the first day, not on it.
        ...(options.id
          ? { id: options.id }
          : { status: { in: [WorksiteStatus.UPCOMING, WorksiteStatus.IN_PROGRESS] } }),
        // Narrowed apart from `id`: one worksite named must still be one the viewer sees.
        ...(options.worksiteIds === 'all' ? {} : { AND: [{ id: { in: options.worksiteIds } }] }),
      },
      orderBy: { name: 'asc' },
      take: MAX_VISIBLE,
      include: {
        client: { select: { displayName: true } },
        worksiteTasks: { orderBy: { sortOrder: 'asc' }, include: { _count: { select: { contractItems: true } } } },
        // Its team: those whose access names it — not everyone who holds them all.
        _count: { select: { accessScopes: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      client: row.client?.displayName ?? null,
      plannedStartDate: day(row.plannedStartDate),
      plannedEndDate: day(row.plannedEndDate),
      memberCount: row._count.accessScopes,
      tasks: treeOf<(typeof row.worksiteTasks)[number], IWorksiteTask>(
        row.worksiteTasks,
        (task) => task.id,
        (task) => task.parentId,
        (task, children) => ({
          id: task.id,
          level: task.level as PlanNodeLevel,
          label: task.label,
          isControl: task.isControl,
          plannedStart: day(task.plannedStart),
          plannedEnd: day(task.plannedEnd),
          progress: task.progress,
          progressFromQuantities: task._count.contractItems > 0,
          children,
        }),
      ),
    }));
  }
}
