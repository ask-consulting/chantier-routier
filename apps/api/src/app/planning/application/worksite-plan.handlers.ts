import { randomUUID } from 'node:crypto';
import { Inject, Logger } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  IWorksitePlan,
  IWorksiteTask,
  PlanNodeLevel,
  proposeSchedule,
  rollUpProgress,
  rollUpSchedule,
} from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  AfterNotSiblingException,
  InvalidLineChangeException,
  InvalidPlanSourceException,
  InvalidTaskDatesException,
  PlanOfCompletedWorksiteException,
  TaskHasRecordsException,
  TaskInUseException,
  TaskTooDeepException,
  TaskDatesFromChildrenException,
  WorksitePeriodRequiredException,
  PlanHasContractItemsException,
  PlanHasExpensesException,
  PlanHasRecordsException,
  PlanPaidException,
  WorksitePlanExistsException,
} from '../domain/exceptions/worksite-plan.exceptions';
import { NewTask, SourceNode, SourcePlan } from '../domain/plan-tree';
import { PLAN_SOURCE_PORT, PlanSourcePort } from '../domain/ports/plan-source.port';
import {
  WORKSITE_PLAN_REPOSITORY_PORT,
  WorksitePlanRepositoryPort,
} from '../domain/ports/worksite-plan-repository.port';
import {
  AddWorksiteTaskCommand,
  DeleteWorksitePlanCommand,
  DeleteWorksiteTaskCommand,
  GetWorksitePlanQuery,
  InitializeWorksitePlanCommand,
  UpdateWorksiteTaskCommand,
} from './worksite-plan.messages';

const LEVELS = [PlanNodeLevel.PHASE, PlanNodeLevel.TASK, PlanNodeLevel.SUBTASK];
const DEFAULT_LOCALE = 'fr';

@QueryHandler(GetWorksitePlanQuery)
export class GetWorksitePlanHandler implements IQueryHandler<GetWorksitePlanQuery> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT)
    private readonly repository: WorksitePlanRepositoryPort,
  ) {}

  async execute({ worksiteId, external }: GetWorksitePlanQuery): Promise<IWorksitePlan> {
    if (!(await this.repository.findPeriod(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    const tasks = rollUpProgress(rollUpSchedule(await this.repository.findTree(worksiteId)));
    return { tasks: external ? asAnOutsideParty(tasks) : tasks };
  }
}

/**
 * What an outside party reads: not when each line really started and ended
 * (docs/33 §3.3), nor who marked it done (docs/27) — the company's to show,
 * for now. A control keeps who made it: a check is a proof.
 */
const asAnOutsideParty = (lines: readonly IWorksiteTask[]): IWorksiteTask[] =>
  lines.map(({ doneByLabel: _doneByLabel, ...line }) => ({ ...line, actualStart: null, actualEnd: null, children: asAnOutsideParty(line.children) }));

function flatten(
  nodes: readonly SourceNode[],
  dates: ReturnType<typeof proposeSchedule<SourceNode>>,
): NewTask[] {
  const tasks: NewTask[] = [];
  const visit = (children: readonly SourceNode[], parentId: string | null, depth: number): void => {
    children.forEach((node, index) => {
      const id = randomUUID();
      const planned = dates.get(node);
      tasks.push({
        id,
        parentId,
        level: LEVELS[depth] ?? PlanNodeLevel.SUBTASK,
        label: node.label,
        sortOrder: index + 1,
        isControl: node.isControl,
        sourceCode: node.code,
        plannedStart: planned?.plannedStart ?? null,
        plannedEnd: planned?.plannedEnd ?? null,
      });
      visit(node.children, id, depth + 1);
    });
  };
  visit(nodes, null, 0);
  return tasks;
}

/**
 * Starts a worksite's planning from a plan of the library. A copy: the source
 * can change afterwards without touching a planning already under way.
 */
@CommandHandler(InitializeWorksitePlanCommand)
export class InitializeWorksitePlanHandler implements ICommandHandler<InitializeWorksitePlanCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT)
    private readonly repository: WorksitePlanRepositoryPort,
    @Inject(PLAN_SOURCE_PORT) private readonly sources: PlanSourcePort,
  ) {}

  async execute({
    organizationId,
    worksiteId,
    data,
  }: InitializeWorksitePlanCommand): Promise<IWorksitePlan> {
    if (Boolean(data.templateId) === Boolean(data.organizationPlanId)) {
      throw new InvalidPlanSourceException();
    }
    const period = await this.repository.findPeriod(worksiteId);
    if (!period) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    if (!period.start || !period.end) {
      throw new WorksitePeriodRequiredException();
    }

    const source = await this.findSource(data.templateId, data.organizationPlanId, data.locale);
    const dates = proposeSchedule(source.nodes, period.start, period.end);
    const created = await this.repository.createIfEmpty(
      organizationId,
      worksiteId,
      flatten(source.nodes, dates),
    );
    if (created === 'completed') {
      throw new PlanOfCompletedWorksiteException();
    }
    if (created === 'exists') {
      throw new WorksitePlanExistsException();
    }
    return { tasks: rollUpProgress(rollUpSchedule(await this.repository.findTree(worksiteId))) };
  }

  private async findSource(
    templateId: string | undefined,
    organizationPlanId: string | undefined,
    locale: string | undefined,
  ): Promise<SourcePlan> {
    const source = templateId
      ? await this.sources.findTemplate(templateId, locale ?? DEFAULT_LOCALE)
      : await this.sources.findOrganizationPlan(organizationPlanId as string);
    if (!source) {
      throw new ResourceNotFoundException('Plan', templateId ?? (organizationPlanId as string));
    }
    return source;
  }
}

@CommandHandler(DeleteWorksitePlanCommand)
export class DeleteWorksitePlanHandler implements ICommandHandler<DeleteWorksitePlanCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT)
    private readonly repository: WorksitePlanRepositoryPort,
  ) {}

  async execute({ worksiteId }: DeleteWorksitePlanCommand): Promise<void> {
    if (!(await this.repository.findPeriod(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    const outcome = await this.repository.deleteAll(worksiteId);
    if (outcome === 'unknown') {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    if (outcome === 'completed') {
      throw new PlanOfCompletedWorksiteException();
    }
    if (outcome === 'contractItems') {
      throw new PlanHasContractItemsException();
    }
    if (outcome === 'expenses') {
      throw new PlanHasExpensesException();
    }
    if (outcome === 'paid') {
      throw new PlanPaidException();
    }
    if (outcome === 'records') {
      throw new PlanHasRecordsException();
    }
  }
}

/** Deletes a line and all under it (docs/22): never one a fact is recorded on. */
@CommandHandler(DeleteWorksiteTaskCommand)
export class DeleteWorksiteTaskHandler implements ICommandHandler<DeleteWorksiteTaskCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT)
    private readonly repository: WorksitePlanRepositoryPort,
  ) {}

  private readonly logger = new Logger(DeleteWorksiteTaskHandler.name);

  async execute({ id, by }: DeleteWorksiteTaskCommand): Promise<void> {
    const deleted = await this.repository.deleteLine(id);
    const outcome = deleted.kind;
    if (outcome === 'deleted') {
      // What cannot be undone leaves a trace: who, which line, how much went with it — ids only, never a label.
      this.logger.log({ event: 'worksiteTask.deleted', taskId: id, worksiteId: deleted.worksiteId, linesBelow: deleted.linesBelow, by });
      return;
    }
    if (outcome === 'unknown') {
      // Deleted meanwhile, or never the caller's: as unknown.
      throw new ResourceNotFoundException('WorksiteTask', id);
    }
    if (outcome === 'completed') {
      throw new PlanOfCompletedWorksiteException();
    }
    if (outcome === 'records') {
      throw new TaskHasRecordsException();
    }
  }
}

/** Dates both or neither, the start first: what a line is given, added or changed. */
function checkDates(plannedStart: string | undefined, plannedEnd: string | undefined): void {
  if ((plannedStart === undefined) !== (plannedEnd === undefined)) {
    throw new InvalidLineChangeException('plannedEnd', 'plannedStart and plannedEnd go together');
  }
  if (plannedStart !== undefined && plannedEnd! < plannedStart) {
    throw new InvalidTaskDatesException();
  }
}

/** Adds a line by hand, where the person puts it (docs/22). */
@CommandHandler(AddWorksiteTaskCommand)
export class AddWorksiteTaskHandler implements ICommandHandler<AddWorksiteTaskCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT)
    private readonly repository: WorksitePlanRepositoryPort,
  ) {}

  async execute({ organizationId, worksiteId, data }: AddWorksiteTaskCommand): Promise<IWorksiteTask> {
    checkDates(data.plannedStart, data.plannedEnd);
    const added = await this.repository.addLine(organizationId, worksiteId, {
      parentId: data.parentId ?? null,
      label: data.label,
      afterId: data.afterId ?? null,
      plannedStart: data.plannedStart ?? null,
      plannedEnd: data.plannedEnd ?? null,
    });
    switch (added.kind) {
      case 'added':
        return added.task;
      case 'unknown':
        // The worksite, the parent or the line to follow — named: not the caller's, as unknown.
        throw new ResourceNotFoundException(added.id === worksiteId ? 'Worksite' : 'WorksiteTask', added.id);
      case 'completed':
        throw new PlanOfCompletedWorksiteException();
      case 'tooDeep':
        throw new TaskTooDeepException();
      case 'afterNotSibling':
        throw new AfterNotSiblingException();
      case 'inUse':
        throw new TaskInUseException();
    }
  }
}

/** Renames a line, or moves a lowest one. Nothing keeps it inside the worksite: an overrun is a fact to show. */
@CommandHandler(UpdateWorksiteTaskCommand)
export class UpdateWorksiteTaskHandler implements ICommandHandler<UpdateWorksiteTaskCommand> {
  constructor(
    @Inject(WORKSITE_PLAN_REPOSITORY_PORT)
    private readonly repository: WorksitePlanRepositoryPort,
  ) {}

  async execute({ id, data }: UpdateWorksiteTaskCommand): Promise<void> {
    if (data.label === undefined && data.plannedStart === undefined && data.plannedEnd === undefined) {
      throw new InvalidLineChangeException('label', 'Nothing to change: a label, or dates');
    }
    checkDates(data.plannedStart, data.plannedEnd);
    const outcome = await this.repository.updateTask(id, data);
    if (outcome === 'unknown') {
      throw new ResourceNotFoundException('WorksiteTask', id);
    }
    if (outcome === 'completed') {
      throw new PlanOfCompletedWorksiteException();
    }
    if (outcome === 'hasChildren') {
      throw new TaskDatesFromChildrenException();
    }
  }
}
