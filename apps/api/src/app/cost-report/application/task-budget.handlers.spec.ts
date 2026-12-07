import { describe, expect, it, vi } from 'vitest';
import { CostPost } from '@chantia/shared';
import { BudgetChangedException, BudgetOnParentException, OutsidePartyMoneyException, TaskNotFoundException } from '../domain/cost-report.exceptions';
import { GetTaskFinancesHandler, GetTaskFinancesQuery, SetTaskBudgetCommand, SetTaskBudgetHandler } from './task-budget.handlers';

const posts: Record<CostPost, number | null> = { labor: 100, materials: null, equipment: null, subcontracting: null, other: null };
const caller = (external = false) => ({ id: 'u', organizationId: 'o', external });
const ports = (worksiteId: string | null, saved: 'done' | 'changed' = 'done', hasChildren = false) => {
  const figures = { planTree: vi.fn(async () => []), planTrees: vi.fn(async () => new Map()), gaps: vi.fn(async () => ({ unvalidatedDays: 0, unassignedDays: 0, unassignedExpenses: 0 })), received: vi.fn(), needed: vi.fn() };
  const finances = {
    inputsOf: vi.fn(),
    worksitesInProgress: vi.fn(),
    inputs: vi.fn(async () => ({ worksiteId: 'w', totalBudget: null, timesheets: [], expenses: [], purchases: [], openOrderLines: [], equipment: [], contractItems: [], taskBudgets: [] })),
    taskShape: vi.fn(async () => (worksiteId === null ? null : { worksiteId, hasChildren })),
    saveBudget: vi.fn(async () => saved),
  };
  return { figures, finances };
};

describe('entering a task’s budget', () => {
  it('refuses an outside party before writing anything', async () => {
    const { figures, finances } = ports('w');
    await expect(new SetTaskBudgetHandler(figures, finances).execute(new SetTaskBudgetCommand('t', posts, 0, caller(true)))).rejects.toBeInstanceOf(OutsidePartyMoneyException);
    expect(finances.saveBudget).not.toHaveBeenCalled();
  });

  it('answers an unknown task as nothing', async () => {
    const { figures, finances } = ports(null);
    await expect(new SetTaskBudgetHandler(figures, finances).execute(new SetTaskBudgetCommand('t', posts, 0, caller()))).rejects.toBeInstanceOf(TaskNotFoundException);
    expect(finances.saveBudget).not.toHaveBeenCalled();
  });

  it('refuses a line with children before writing — 400 budgetOnParent', async () => {
    const { figures, finances } = ports('w', 'done', true);
    await expect(new SetTaskBudgetHandler(figures, finances).execute(new SetTaskBudgetCommand('t', posts, 0, caller()))).rejects.toBeInstanceOf(BudgetOnParentException);
    expect(finances.saveBudget).not.toHaveBeenCalled();
  });

  it('takes off the budget a line with children held before them — every post empty — and that only', async () => {
    const { figures, finances } = ports('w', 'done', true);
    const child = { id: 'c', parentId: 't', level: 'task', label: 'C', progress: 0, children: [] };
    figures.planTree.mockResolvedValue([{ id: 't', parentId: null, level: 'phase', label: 'T', progress: 0, children: [child] }] as never);
    const none = Object.fromEntries(Object.keys(posts).map((post) => [post, null])) as typeof posts;
    await expect(new SetTaskBudgetHandler(figures, finances).execute(new SetTaskBudgetCommand('t', none, 2, caller()))).resolves.toMatchObject({
      taskId: 't',
      budgetOnParent: false,
    });
    expect(finances.saveBudget).toHaveBeenCalledWith('o', 't', none, 2, 'u');
  });

  it('says 409 when the version read is no longer the budget’s', async () => {
    const { figures, finances } = ports('w', 'changed');
    await expect(new SetTaskBudgetHandler(figures, finances).execute(new SetTaskBudgetCommand('t', posts, 3, caller()))).rejects.toBeInstanceOf(BudgetChangedException);
    expect(finances.saveBudget).toHaveBeenCalledWith('o', 't', posts, 3, 'u');
  });

  it('answers 404 when the task is gone from the planning once saved', async () => {
    const { figures, finances } = ports('w');
    await expect(new SetTaskBudgetHandler(figures, finances).execute(new SetTaskBudgetCommand('t', posts, 0, caller()))).rejects.toBeInstanceOf(TaskNotFoundException);
  });
});

describe('the lines of a worksite', () => {
  it('give no money to an outside party', async () => {
    const { figures, finances } = ports('w');
    await expect(new GetTaskFinancesHandler(figures, finances).execute(new GetTaskFinancesQuery('w', true))).rejects.toBeInstanceOf(OutsidePartyMoneyException);
    expect(finances.inputs).not.toHaveBeenCalled();
  });

  it('end with the unassigned line', async () => {
    const { figures, finances } = ports('w');
    expect(await new GetTaskFinancesHandler(figures, finances).execute(new GetTaskFinancesQuery('w', false))).toMatchObject([{ taskId: null }]);
  });
});
