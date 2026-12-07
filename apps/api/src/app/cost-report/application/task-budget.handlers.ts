import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { CostPost, ITaskFinance, siteToday, summarizePlan, taskFinances } from '@chantia/shared';
import { COST_FIGURES_PORT, CostFiguresPort } from '../domain/cost-figures.port';
import { COST_FINANCES_PORT, CostFinancesPort } from '../domain/cost-finances.port';
import { BudgetChangedException, BudgetOnParentException, OutsidePartyMoneyException, TaskNotFoundException } from '../domain/cost-report.exceptions';

export class GetTaskFinancesQuery {
  constructor(
    public readonly worksiteId: string,
    /** An outside party: no money, whatever its profile. */
    public readonly external: boolean,
  ) {}
}

/** Shared by the read and the write: the lines of a worksite, worked out today. */
async function linesOf(figures: CostFiguresPort, finances: CostFinancesPort, worksiteId: string): Promise<ITaskFinance[]> {
  const today = siteToday(new Date());
  const [inputs, tree, gaps] = await Promise.all([finances.inputs(worksiteId), figures.planTree(worksiteId), figures.gaps(worksiteId)]);
  return taskFinances({ ...inputs, today, progress: summarizePlan(tree, today).progress, gaps, tree });
}

/**
 * Budget against cost, line by line of the planning, then the unassigned line
 * (docs/20, screen 2) — for one with `budget:read` on the worksite, which the
 * guard checked. Never to an outside party.
 */
@QueryHandler(GetTaskFinancesQuery)
export class GetTaskFinancesHandler implements IQueryHandler<GetTaskFinancesQuery> {
  constructor(
    @Inject(COST_FIGURES_PORT) private readonly figures: CostFiguresPort,
    @Inject(COST_FINANCES_PORT) private readonly finances: CostFinancesPort,
  ) {}

  async execute({ worksiteId, external }: GetTaskFinancesQuery): Promise<ITaskFinance[]> {
    if (external) {
      throw new OutsidePartyMoneyException();
    }
    return linesOf(this.figures, this.finances, worksiteId);
  }
}

export class SetTaskBudgetCommand {
  constructor(
    public readonly taskId: string,
    public readonly posts: Record<CostPost, number | null>,
    /** The version read: 0 for a task with no budget yet. */
    public readonly version: number,
    public readonly caller: { id: string; organizationId: string; external: boolean },
  ) {}
}

/**
 * Enters a task's budget, by post, on the version read (docs/20, question 1);
 * `budget:manage` on its worksite, which the guard checked. A lowest line
 * only: 400 `budgetOnParent` otherwise. Changed meanwhile: 409
 * `budgetChanged`, to read again. Gives back the task's line.
 */
@CommandHandler(SetTaskBudgetCommand)
export class SetTaskBudgetHandler implements ICommandHandler<SetTaskBudgetCommand> {
  constructor(
    @Inject(COST_FIGURES_PORT) private readonly figures: CostFiguresPort,
    @Inject(COST_FINANCES_PORT) private readonly finances: CostFinancesPort,
  ) {}

  async execute({ taskId, posts, version, caller }: SetTaskBudgetCommand): Promise<ITaskFinance> {
    if (caller.external) {
      throw new OutsidePartyMoneyException();
    }
    const shape = await this.finances.taskShape(taskId);
    if (shape === null) {
      throw new TaskNotFoundException();
    }
    // A lowest line only: a parent is the sum of its children, nothing counted twice.
    // A line with children is their sum: no budget is entered there — but the
    // one it held before they came may be taken off, every post empty, so
    // that, spread over them, it is not counted twice.
    if (shape.hasChildren && Object.values(posts).some((amount) => amount !== null)) {
      throw new BudgetOnParentException();
    }
    const { worksiteId } = shape;
    if ((await this.finances.saveBudget(caller.organizationId, taskId, posts, version, caller.id)) === 'changed') {
      throw new BudgetChangedException();
    }
    const line = (await linesOf(this.figures, this.finances, worksiteId)).find((row) => row.taskId === taskId);
    if (line === undefined) {
      throw new TaskNotFoundException();
    }
    return line;
  }
}

export const TASK_BUDGET_HANDLERS = [GetTaskFinancesHandler, SetTaskBudgetHandler];
