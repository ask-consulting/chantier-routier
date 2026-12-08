import { Inject } from '@nestjs/common';
import { CommandBus, CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EnterTaskPercentageCommand } from '../../progress/application/completion.handlers';
import type { PercentageOutcome } from '../../progress/domain/completion.port';
import {
  grantAllows,
  IMyWorksite,
  IWorksiteMember,
  Permission,
  summarizePlan,
  WorksiteHealth,
  worksitesAllowed,
} from '@chantia/shared';
import { ACCESS_GRANTS, AccessGrants } from '@shared/auth';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  InvalidWorksiteMembersException,
  ManualProgressRemovedException,
  PlanOfCompletedWorksiteException,
  TaskProgressFromChildrenException,
  ProgressByCheckException,
  ProgressChangedException,
  TaskProgressFromQuantitiesException,
  UnknownAccessProfileException,
} from '../domain/exceptions/worksite-plan.exceptions';
import {
  WORKSITE_PLAN_REPOSITORY_PORT,
  WorksitePlanRepositoryPort,
} from '../domain/ports/worksite-plan-repository.port';
import {
  WORKSITE_TEAM_PORT,
  WorksiteTeamPort,
  WorksiteWithPlan,
} from '../domain/ports/worksite-team.port';
import {
  Caller,
  GetMyWorksiteQuery,
  GetMyWorksitesQuery,
  GetWorksiteMembersQuery,
  SetWorksiteMembersCommand,
  UpdateTaskProgressCommand,
} from './worksite-plan.messages';

/** The worksites the caller's accesses let them read: all of them, or a list. */
const visibility = (caller: Caller) => ({
  worksiteIds: worksitesAllowed(caller.grant, Permission.WORKSITE_READ),
});

const HEALTH_ORDER: Record<WorksiteHealth, number> = { late: 0, control: 1, ok: 2 };

function toMyWorksite(worksite: WorksiteWithPlan, today: string): IMyWorksite {
  const { tasks, ...rest } = worksite;
  return { ...rest, ...summarizePlan(tasks, today) };
}

/** The worksites under way or upcoming the caller works on, those at risk first. */
@QueryHandler(GetMyWorksitesQuery)
export class GetMyWorksitesHandler implements IQueryHandler<GetMyWorksitesQuery> {
  constructor(@Inject(WORKSITE_TEAM_PORT) private readonly team: WorksiteTeamPort) {}

  async execute({ caller, today }: GetMyWorksitesQuery): Promise<IMyWorksite[]> {
    const worksites = await this.team.findVisible(visibility(caller));
    return worksites
      .map((worksite) => toMyWorksite(worksite, today))
      .sort((a, b) => HEALTH_ORDER[a.health] - HEALTH_ORDER[b.health]);
  }
}

/** One worksite, if the caller may see it: otherwise it does not exist for them. */
@QueryHandler(GetMyWorksiteQuery)
export class GetMyWorksiteHandler implements IQueryHandler<GetMyWorksiteQuery> {
  constructor(@Inject(WORKSITE_TEAM_PORT) private readonly team: WorksiteTeamPort) {}

  async execute({ caller, id, today }: GetMyWorksiteQuery): Promise<IMyWorksite> {
    const [worksite] = await this.team.findVisible({ ...visibility(caller), id });
    if (!worksite) {
      throw new ResourceNotFoundException('Worksite', id);
    }
    return toMyWorksite(worksite, today);
  }
}

/**
 * Enters the progress of a lowest line. On one's own worksites only, admin
 * aside: a line on another worksite does not exist for the caller.
 */
@CommandHandler(UpdateTaskProgressCommand)
export class UpdateTaskProgressHandler implements ICommandHandler<UpdateTaskProgressCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT) private readonly plans: WorksitePlanRepositoryPort,
    @Inject(WORKSITE_TEAM_PORT) private readonly team: WorksiteTeamPort,
    private readonly commandBus: CommandBus,
  ) {}

  async execute({ caller, id, progress, previousProgress }: UpdateTaskProgressCommand): Promise<void> {
    const shape = await this.plans.findTaskShape(id);
    const allowed = shape && grantAllows(caller.grant, Permission.PROGRESS_RECORD, shape.worksiteId);
    if (!shape || !allowed) {
      throw new ResourceNotFoundException('WorksiteTask', id);
    }
    if (shape.hasChildren) {
      throw new TaskProgressFromChildrenException();
    }
    // A control line is closed by an accepted check, never by hand (docs/02 §6).
    if (shape.isControl) {
      throw new ProgressByCheckException();
    }
    // Through the box, under its lock (docs/27, provisional until step 4): a
    // percentage at 100 is a mark, as `done` writes it; the codes stay the
    // ones the apps already installed read.
    const outcome = await this.commandBus.execute<EnterTaskPercentageCommand, PercentageOutcome>(
      new EnterTaskPercentageCommand(id, caller.id, progress, previousProgress),
    );
    switch (outcome) {
      case 'unknown':
        throw new ResourceNotFoundException('WorksiteTask', id);
      case 'measured':
        throw new TaskProgressFromQuantitiesException();
      case 'changed':
        throw new ProgressChangedException();
      case 'manualRemoved':
        throw new ManualProgressRemovedException();
      case 'completed':
        throw new PlanOfCompletedWorksiteException();
      case 'children':
        throw new TaskProgressFromChildrenException();
      case 'control':
        throw new ProgressByCheckException();
    }
  }
}

@QueryHandler(GetWorksiteMembersQuery)
export class GetWorksiteMembersHandler implements IQueryHandler<GetWorksiteMembersQuery> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT) private readonly plans: WorksitePlanRepositoryPort,
    @Inject(WORKSITE_TEAM_PORT) private readonly team: WorksiteTeamPort,
  ) {}

  async execute({ worksiteId, forOutsideParty }: GetWorksiteMembersQuery): Promise<IWorksiteMember[]> {
    if (!(await this.plans.findPeriod(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    if (!forOutsideParty) {
      return this.team.listMembers(worksiteId);
    }
    // An outside party sees the company's people by name, and the name of
    // what they do — not how the company files its profiles, and not the
    // other outside parties.
    return (await this.team.listMembers(worksiteId, { staffOnly: true })).map(
      ({ profileId: _profileId, ...member }) => member,
    );
  }
}

/**
 * Sets who works on a worksite, and with which profile: the list sent replaces
 * the one stored. It is their access that changes — the team and the rights on
 * the worksite are one thing.
 */
@CommandHandler(SetWorksiteMembersCommand)
export class SetWorksiteMembersHandler implements ICommandHandler<SetWorksiteMembersCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT) private readonly plans: WorksitePlanRepositoryPort,
    @Inject(WORKSITE_TEAM_PORT) private readonly team: WorksiteTeamPort,
    @Inject(ACCESS_GRANTS) private readonly access: AccessGrants,
  ) {}

  async execute({ organizationId, callerId, worksiteId, members }: SetWorksiteMembersCommand): Promise<void> {
    if (!(await this.plans.findPeriod(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    // One profile per person and worksite: the last one sent wins.
    const unique = [...new Map(members.map((member) => [member.userId, member])).values()];
    const users = unique.map((member) => member.userId);
    const profiles = [...new Set(unique.map((member) => member.profileId))];
    // Each id exactly as the database has it — not merely as many: an id that
    // matches a row only by ignoring its case would be another string.
    const accounts = new Set(await this.team.findActiveUserIds(users));
    if (users.some((id) => !accounts.has(id))) {
      throw new InvalidWorksiteMembersException();
    }
    const known = new Set(await this.team.findProfileIds(profiles));
    if (profiles.some((id) => !known.has(id))) {
      throw new UnknownAccessProfileException();
    }
    // Written as each person's accesses, by the access module's one path —
    // with its rules — never by a second path of this module's own.
    await this.access.setWorksiteMembers({ id: callerId, organizationId }, worksiteId, unique);
  }
}
