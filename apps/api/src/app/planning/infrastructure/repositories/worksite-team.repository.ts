import { Inject, Injectable } from '@nestjs/common';
import { IWorksiteMember, IWorksiteTask, PlanNodeLevel, WorksiteStatus } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { treeOf } from '../../domain/plan-tree';
import { BOX_READ, boxOf, doneByShare } from './task-box';
import { WorksiteTeamPort, WorksiteWithPlan } from '../../domain/ports/worksite-team.port';

const day = (value: Date | null): string | null => value?.toISOString().slice(0, 10) ?? null;

/** Far more than any person works on at once; only here so a list stays bounded. */
const MAX_VISIBLE = 200;

@Injectable()
export class WorksiteTeamRepository implements WorksiteTeamPort {
  constructor(
    @Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async listMembers(worksiteId: string, options: { staffOnly?: boolean } = {}): Promise<IWorksiteMember[]> {
    const accesses = await this.prisma.userAccess.findMany({
      where: { OR: [{ allWorksites: true }, { worksites: { some: { worksiteId } } }] },
      include: { profile: { select: { id: true, name: true } } },
    });
    // Names are identity's: asked through its directory, never read from its tables.
    const users = await this.accounts.activeNames(
      accesses.map((access) => access.userId),
      { staffOnly: options.staffOnly ?? false },
    );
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
        // With each line's box, as the plan reads it (docs/27): the screen marks it from here.
        worksiteTasks: { orderBy: { sortOrder: 'asc' }, include: BOX_READ },
        // Its team: those whose access names it — not everyone who holds them all.
        _count: { select: { accessScopes: true } },
      },
    });
    // What every share measured so far, for all the worksites in one read.
    const done = await doneByShare(
      this.prisma,
      rows.flatMap((row) => row.worksiteTasks.flatMap((task) => task.contractItems.map((share) => share.id))),
    );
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
          ...boxOf(task, done),
          children,
        }),
      ),
    }));
  }
}
