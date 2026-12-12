import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  defaultTaskRate,
  grantAllows,
  grantAllowsCompanyWide,
  IAccessGrant,
  IChangeRate,
  siteToday,
  isValidEffectiveDate,
  isWorksitePayMode,
  ITaskTeam,
  ITaskWorker,
  IWorksiteWorker,
  PayBasis,
  PayMode,
  Permission,
  PlanNodeLevel,
} from '@chantia/shared';
import { MonthlyWorkerModeException } from '@shared/domain/exceptions/monthly-worker-mode.exception';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  AlreadyOnTaskException,
  AlreadyOnWorksiteException,
  EquipmentNotOnWorksiteException,
  TaskNotAssignableException,
  TaskRateRequiredException,
  WorkerNotAvailableException,
  RateChangeInPastException,
  RateToSetException,
  TeamRateWithoutBudgetException,
  WorksitePayModeException,
} from '../domain/exceptions/worksite-plan.exceptions';
import {
  PaidAssignment,
  RateChange,
  TASK_TEAM_PORT,
  TaskTeamPort,
} from '../domain/ports/task-team.port';
import {
  WORKSITE_PLAN_REPOSITORY_PORT,
  WorksitePlanRepositoryPort,
} from '../domain/ports/worksite-plan-repository.port';
import {
  AssignTaskWorkerCommand,
  AttachWorksiteWorkerCommand,
  ChangeTaskWorkerRateCommand,
  ChangeWorksiteWorkerRateCommand,
  DetachWorksiteWorkerCommand,
  GetTaskTeamQuery,
  LinkTaskEquipmentCommand,
  RemoveTaskWorkerCommand,
  UnlinkTaskEquipmentCommand,
} from './task-team.messages';

/** A task or a subtask of the caller's: a phase only adds up the lines under it. */
async function assignableTask(team: TaskTeamPort, taskId: string) {
  const task = await team.findTask(taskId);
  if (!task) {
    throw new ResourceNotFoundException('WorksiteTask', taskId);
  }
  if (task.level === PlanNodeLevel.PHASE) {
    throw new TaskNotAssignableException();
  }
  return task;
}

/**
 * What a team's rate is to the caller. Given on a line, it is that worksite's
 * money: `budget:read` there. Copied from the worker's file, it would tell the
 * file's rate, the pay's: only for whoever holds `payroll:read` (docs/21) —
 * anybody else gives one, or is asked to.
 */
/**
 * The rate of an assignment of a worker paid by the month (docs/21): the
 * month and the file go together, both ways, and the salary is the file's —
 * never one given here. `undefined` for anybody else: the usual rules.
 */
function monthlyRate(worker: { payBasis: PayBasis | null; rate: number | null }, payMode: PayMode): number | undefined {
  const monthly = worker.payBasis === PayBasis.MONTH;
  if (monthly !== (payMode === PayMode.MONTH)) {
    throw new MonthlyWorkerModeException();
  }
  return monthly && worker.rate !== null ? worker.rate : undefined;
}

function teamRate(
  grant: IAccessGrant,
  worksiteId: string,
  payMode: PayMode,
  given: number | undefined,
  fileRate: number | null,
): number | null {
  if (given !== undefined && given !== null) {
    if (!grantAllows(grant, Permission.BUDGET_READ, worksiteId)) {
      throw new TeamRateWithoutBudgetException();
    }
    return given;
  }
  // Whoever reads the pay reads the file's rate: they may get it back here.
  return fileRate !== null && grantAllowsCompanyWide(grant, Permission.PAYROLL_READ)
    ? defaultTaskRate(payMode, fileRate)
    : null;
}

@QueryHandler(GetTaskTeamQuery)
export class GetTaskTeamHandler implements IQueryHandler<GetTaskTeamQuery> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT) private readonly plans: WorksitePlanRepositoryPort,
    @Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort,
  ) {}

  async execute({ worksiteId, withRates }: GetTaskTeamQuery): Promise<ITaskTeam> {
    if (!(await this.plans.findPeriod(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    const team = await this.team.findTeam(worksiteId);
    return withRates
      ? team
      : {
          ...team,
          workers: team.workers.map(({ rate: _money, ...worker }) => worker),
          crew: team.crew.map(({ rate: _money, ...worker }) => worker),
        };
  }
}

/**
 * Puts a worker on a task, with how they are paid for it. The rate is frozen
 * now: a raise later does not rewrite what this task costs.
 */
@CommandHandler(AssignTaskWorkerCommand)
export class AssignTaskWorkerHandler implements ICommandHandler<AssignTaskWorkerCommand> {
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({
    organizationId,
    taskId,
    data,
    grant,
    changedById,
  }: AssignTaskWorkerCommand): Promise<ITaskWorker> {
    const task = await assignableTask(this.team, taskId);
    const worker = await this.team.findActiveWorker(data.workerId);
    if (!worker) {
      throw new WorkerNotAvailableException();
    }
    if (await this.team.isWorkerOnTask(taskId, data.workerId)) {
      throw new AlreadyOnTaskException('workerId');
    }
    const rate = monthlyRate(worker, data.payMode) ?? teamRate(grant, task.worksiteId, data.payMode, data.rate, worker.hourlyRate);
    if (rate === null) {
      // By the task there is never a default; otherwise, none the caller may use.
      throw data.payMode === PayMode.TASK ? new TaskRateRequiredException() : new RateToSetException();
    }
    return this.team.addWorker({
      organizationId,
      taskId,
      workerId: data.workerId,
      payMode: data.payMode,
      rate,
      changedById,
    });
  }
}

@CommandHandler(RemoveTaskWorkerCommand)
export class RemoveTaskWorkerHandler implements ICommandHandler<RemoveTaskWorkerCommand> {
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({ id }: RemoveTaskWorkerCommand): Promise<void> {
    if (!(await this.team.removeWorker(id))) {
      throw new ResourceNotFoundException('TaskWorker', id);
    }
  }
}

/** Puts one of the machines booked on the worksite on one of its tasks. */
@CommandHandler(LinkTaskEquipmentCommand)
export class LinkTaskEquipmentHandler implements ICommandHandler<LinkTaskEquipmentCommand> {
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({
    organizationId,
    taskId,
    equipmentAssignmentId,
  }: LinkTaskEquipmentCommand): Promise<void> {
    const task = await assignableTask(this.team, taskId);
    const booking = await this.team.findEquipmentAssignment(equipmentAssignmentId);
    if (!booking || booking.worksiteId !== task.worksiteId) {
      throw new EquipmentNotOnWorksiteException();
    }
    if (await this.team.isEquipmentOnTask(taskId, equipmentAssignmentId)) {
      throw new AlreadyOnTaskException('equipmentAssignmentId');
    }
    await this.team.linkEquipment(organizationId, taskId, equipmentAssignmentId);
  }
}

@CommandHandler(UnlinkTaskEquipmentCommand)
export class UnlinkTaskEquipmentHandler implements ICommandHandler<UnlinkTaskEquipmentCommand> {
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({ id }: UnlinkTaskEquipmentCommand): Promise<void> {
    if (!(await this.team.unlinkEquipment(id))) {
      throw new ResourceNotFoundException('TaskEquipment', id);
    }
  }
}

/**
 * Attaches a worker to the worksite itself, on no task — the guard, the
 * driver. By the day or the hour, the rate frozen now, the worker's own by
 * default.
 */
@CommandHandler(AttachWorksiteWorkerCommand)
export class AttachWorksiteWorkerHandler implements ICommandHandler<AttachWorksiteWorkerCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT) private readonly plans: WorksitePlanRepositoryPort,
    @Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort,
  ) {}

  async execute({
    organizationId,
    worksiteId,
    data,
    grant,
    changedById,
  }: AttachWorksiteWorkerCommand): Promise<IWorksiteWorker> {
    if (!(await this.plans.findPeriod(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    if (!isWorksitePayMode(data.payMode)) {
      throw new WorksitePayModeException();
    }
    const worker = await this.team.findActiveWorker(data.workerId);
    if (!worker) {
      throw new WorkerNotAvailableException();
    }
    if (await this.team.isWorkerOnWorksite(worksiteId, data.workerId)) {
      throw new AlreadyOnWorksiteException();
    }
    const rate = monthlyRate(worker, data.payMode) ?? teamRate(grant, worksiteId, data.payMode, data.rate, worker.hourlyRate);
    if (rate === null) {
      throw new RateToSetException();
    }
    return this.team.attachWorker({
      organizationId,
      worksiteId,
      workerId: data.workerId,
      payMode: data.payMode,
      rate,
      changedById,
    });
  }
}

@CommandHandler(DetachWorksiteWorkerCommand)
export class DetachWorksiteWorkerHandler implements ICommandHandler<DetachWorksiteWorkerCommand> {
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({ id }: DetachWorksiteWorkerCommand): Promise<void> {
    if (!(await this.team.detachWorker(id))) {
      throw new ResourceNotFoundException('WorksiteWorker', id);
    }
  }
}

/**
 * The change as the history writes it: from today unless said otherwise,
 * never before — a raise does not rewrite days already worked. The way of
 * paying stays as it was unless it changes too.
 */
function rateChange(
  assignment: PaidAssignment,
  data: IChangeRate,
  changedById: string | null,
): RateChange {
  // The salary of a worker paid by the month is the file's: never raised, nor
  // taken to or from the month, on an assignment.
  if (assignment.payMode === PayMode.MONTH || data.payMode === PayMode.MONTH) {
    throw new MonthlyWorkerModeException();
  }
  const today = siteToday(new Date());
  const effectiveFrom = data.effectiveFrom ?? today;
  if (!isValidEffectiveDate(effectiveFrom, today)) {
    throw new RateChangeInPastException();
  }
  return {
    payMode: data.payMode ?? assignment.payMode,
    rate: data.rate,
    effectiveFrom,
    reason: data.reason?.trim() || null,
    changedById,
  };
}

/**
 * A raise on a task. The assignment keeps one row, with the latest rate; the
 * history keeps every rate and the day it starts, and the roll call reads the
 * rate of each day from it.
 */
@CommandHandler(ChangeTaskWorkerRateCommand)
export class ChangeTaskWorkerRateHandler implements ICommandHandler<ChangeTaskWorkerRateCommand> {
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({ id, data, changedById }: ChangeTaskWorkerRateCommand): Promise<ITaskWorker> {
    const assignment = await this.team.findTaskWorker(id);
    if (!assignment) {
      throw new ResourceNotFoundException('TaskWorker', id);
    }
    return this.team.changeTaskWorkerRate(assignment, rateChange(assignment, data, changedById));
  }
}

/** A raise on an attachment to the worksite — by the day or the hour only. */
@CommandHandler(ChangeWorksiteWorkerRateCommand)
export class ChangeWorksiteWorkerRateHandler
  implements ICommandHandler<ChangeWorksiteWorkerRateCommand>
{
  constructor(@Inject(TASK_TEAM_PORT) private readonly team: TaskTeamPort) {}

  async execute({
    id,
    data,
    changedById,
  }: ChangeWorksiteWorkerRateCommand): Promise<IWorksiteWorker> {
    const assignment = await this.team.findWorksiteWorker(id);
    if (!assignment) {
      throw new ResourceNotFoundException('WorksiteWorker', id);
    }
    const change = rateChange(assignment, data, changedById);
    if (!isWorksitePayMode(change.payMode)) {
      throw new WorksitePayModeException();
    }
    return this.team.changeWorksiteWorkerRate(assignment, change);
  }
}
