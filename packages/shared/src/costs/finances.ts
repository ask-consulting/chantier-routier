import { CostPost } from '../enums/cost.enums';
import type { ExpenseType } from '../enums/expense.enums';
import type { EquipmentCostInput } from '../equipment/equipment-costs';
import { lineValue } from '../contract/contract-rules';
import type { IFigureGaps, IPostFinance, ITaskFinance, IWorksiteFinances } from '../interfaces/cost-report.interface';
import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';
import { rollUpSchedule } from '../planning/schedule';
import { rollUpProgress } from '../planning/summary';
import { dayCost, type PaidDay } from '../pay/rates';
import { equipmentCostToDate, financeAlerts, FRAGILE_PROGRESS, postOfExpense, purchasesCommitted, subcontractCostToDate } from './cost-rules';
import { calculatePurchasesCost, type PurchaseCost } from './worksite-costs';

/** What the finances of a worksite are made of (docs/20), as the API reads it. */
export interface WorksiteFinanceInputs {
  worksiteId: string;
  /** The day it is worked out, in Tunis. */
  today: string;
  /** The worksite's progress, as the planning screens give it. */
  progress: number;
  totalBudget: number | null;
  /** Every day of the roll call, validated or not — the unvalidated are counted, and said. */
  timesheets: readonly (PaidDay & { taskId?: string | null })[];
  /** Not cancelled, and paying no subcontract: that one costs what is certified, below. */
  expenses: readonly { type: ExpenseType; amount: number; taskId?: string | null }[];
  /** `certified`: the last statement's amount, 0 without one. `taskIds`: the lines it covers — its cost goes to one only when there is exactly one. */
  subcontracts?: readonly { amount: number; certified: number; taskIds: readonly string[] }[];
  /** The worksite is completed: its subcontracts commit nothing more. */
  completed?: boolean;
  /** Delivery lines received. */
  purchases: readonly PurchaseCost[];
  /** Lines of the orders neither cancelled nor closed. */
  openOrderLines: readonly { ordered: number; received: number; unitPrice: number }[];
  /** `taskIds`: the tasks it is assigned to — its cost goes to a task only when there is exactly one. */
  equipment: readonly { pricing: EquipmentCostInput; startDate: string; endDate: string; cost: number; priced: boolean; taskIds?: readonly string[] }[];
  /** The budgets entered on tasks. With one at least, the worksite's budget is their sum (question 1). */
  taskBudgets?: readonly TaskBudget[];
  /** The contract's items, not deleted; empty without a contract. */
  contractItems: readonly { contractQuantity: number; done: number; unitPrice: number }[];
  gaps: IFigureGaps;
}

/** A task's budget as stored: five amounts, each optional, and the version it is at. */
export interface TaskBudget {
  taskId: string;
  posts: Record<CostPost, number | null>;
  version: number;
}

const POSTS = Object.values(CostPost);
type ByPost = Record<CostPost, number>;
const zero = (): ByPost => ({ labor: 0, materials: 0, equipment: 0, subcontracting: 0, other: 0 });
const noBudget = (): Record<CostPost, number | null> => ({ labor: null, materials: null, equipment: null, subcontracting: null, other: null });
const plus = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b);

/**
 * The budget by post that the tasks' budgets add up to, or `null` when no
 * task holds one: then the worksite's single figure stands, without posts.
 */
export function budgetOfTasks(budgets: readonly TaskBudget[]): Record<CostPost, number | null> | null {
  const sum = budgets.reduce((total, budget) => {
    for (const post of POSTS) {
      total[post] = plus(total[post], budget.posts[post]);
    }
    return total;
  }, noBudget());
  return POSTS.some((post) => sum[post] !== null) ? sum : null;
}

/** Of a cost to date, the part certified on subcontracts, and what those are forecast to cost. */
interface ContractPart {
  certified: number;
  forecast: number;
}

/**
 * The cost forecast: at the current pace, but for the subcontracts, whose
 * price is fixed. With no progress, the budget. Never below what is spent
 * already and what the subcontracts still commit.
 */
function forecastOf(progress: number, costToDate: number, budget: number | null, contracts: ContractPart): number | null {
  const rest = costToDate - contracts.certified;
  const forecast = progress > 0 ? Math.round((rest * 100) / progress) + contracts.forecast : budget;
  return forecast === null ? null : Math.max(forecast, rest + contracts.forecast);
}

const total = (posts: Record<CostPost, number | null>): number | null => POSTS.reduce<number | null>((sum, post) => plus(sum, posts[post]), null);

/**
 * The money of a worksite on `today`, by post: cost to date against what is
 * committed, the budget, the margins, the forecast and the alerts. An
 * advance on pay counts nowhere (question 2); a machine counts its days
 * passed, its days to come are committed (question 5).
 */
export function worksiteFinances(input: WorksiteFinanceInputs): IWorksiteFinances {
  const cost: Record<CostPost, number> = { labor: 0, materials: 0, equipment: 0, subcontracting: 0, other: 0 };
  const committed: Record<CostPost, number> = { labor: 0, materials: 0, equipment: 0, subcontracting: 0, other: 0 };

  cost.labor += input.timesheets.reduce((sum, day) => sum + dayCost(day), 0);
  for (const expense of input.expenses) {
    const post = postOfExpense(expense.type);
    if (post !== null) {
      cost[post] += expense.amount;
    }
  }
  cost.materials += calculatePurchasesCost([...input.purchases]);
  committed.materials += purchasesCommitted(input.openOrderLines);
  for (const stay of input.equipment) {
    const split = equipmentCostToDate(stay, input.today);
    cost.equipment += split.costToDate;
    committed.equipment += split.committed;
  }
  const contracts: ContractPart = { certified: 0, forecast: 0 };
  for (const contract of input.subcontracts ?? []) {
    const split = subcontractCostToDate(contract, input.completed ?? false);
    cost.subcontracting += split.costToDate;
    committed.subcontracting += split.committed;
    contracts.certified += split.costToDate;
    contracts.forecast += split.forecast;
  }

  const byTasks = budgetOfTasks(input.taskBudgets ?? []);
  const posts: IPostFinance[] = POSTS.map((post) => ({ post, costToDate: cost[post], committed: committed[post], budget: byTasks?.[post] ?? null }));
  const costToDate = posts.reduce((sum, post) => sum + post.costToDate, 0);
  const budget = byTasks === null ? input.totalBudget : total(byTasks);
  const hasContract = input.contractItems.length > 0;
  const producedValue = hasContract ? input.contractItems.reduce((sum, item) => sum + lineValue(item.done, item.unitPrice), 0) : null;
  const contractAmount = hasContract ? input.contractItems.reduce((sum, item) => sum + lineValue(item.contractQuantity, item.unitPrice), 0) : null;
  const forecastCost = forecastOf(input.progress, costToDate, budget, contracts);

  return {
    worksiteId: input.worksiteId,
    asOf: input.today,
    posts,
    costToDate,
    committed: posts.reduce((sum, post) => sum + post.committed, 0),
    budget,
    variance: budget === null ? null : budget - costToDate,
    producedValue,
    contractAmount,
    marginToDate: producedValue === null ? null : producedValue - costToDate,
    expectedMargin: contractAmount === null || forecastCost === null ? null : contractAmount - forecastCost,
    forecastCost,
    fragile: input.progress < FRAGILE_PROGRESS,
    alerts: [
      ...financeAlerts({ costToDate, budget, progress: input.progress }).map((kind) => ({ kind, post: null, taskId: null, label: null })),
      // A post against its own budget: no drift there, the progress is the worksite's.
      ...posts.flatMap((line) => financeAlerts({ costToDate: line.costToDate, budget: line.budget, progress: null }).map((kind) => ({ kind, post: line.post, taskId: null, label: null }))),
    ],
    gaps: {
      ...input.gaps,
      // As `calculateActualCost` counts them: the two screens give the same number.
      unratedDays: input.timesheets.filter((day) => day.present && day.rate === null).length,
      unpricedAssignments: input.equipment.filter((stay) => !stay.priced).length,
    },
  };
}

/**
 * Budget against cost, line by line of the planning (docs/20, screen 2), then
 * the « unassigned » line: what has no task. A line counts its own and its
 * children's. The materials are the worksite's (question 4): on a task, only
 * their budget shows, their cost is on the unassigned line — as is a machine
 * assigned to several tasks, or to none, and a subcontract covering several
 * lines. The lines add up to the worksite.
 */
export function taskFinances(input: WorksiteFinanceInputs & { tree: readonly IWorksiteTask[] }): ITaskFinance[] {
  const known = new Set<string>();
  const walk = (lines: readonly IWorksiteTask[]) => lines.forEach((line) => (known.add(line.id), walk(line.children)));
  walk(input.tree);
  const own = new Map<string | null, { cost: ByPost; committed: ByPost; contracts: ContractPart }>();
  const of = (taskId: string | null | undefined) => {
    const key = taskId !== null && taskId !== undefined && known.has(taskId) ? taskId : null;
    const found = own.get(key) ?? { cost: zero(), committed: zero(), contracts: { certified: 0, forecast: 0 } };
    own.set(key, found);
    return found;
  };

  for (const day of input.timesheets) {
    of(day.taskId).cost.labor += dayCost(day);
  }
  for (const expense of input.expenses) {
    const post = postOfExpense(expense.type);
    if (post !== null) {
      of(post === CostPost.MATERIALS ? null : expense.taskId).cost[post] += expense.amount;
    }
  }
  of(null).cost.materials += calculatePurchasesCost([...input.purchases]);
  of(null).committed.materials += purchasesCommitted(input.openOrderLines);
  for (const stay of input.equipment) {
    const split = equipmentCostToDate(stay, input.today);
    const line = of(stay.taskIds?.length === 1 ? stay.taskIds[0] : null);
    line.cost.equipment += split.costToDate;
    line.committed.equipment += split.committed;
  }
  for (const contract of input.subcontracts ?? []) {
    const split = subcontractCostToDate(contract, input.completed ?? false);
    const line = of(contract.taskIds.length === 1 ? contract.taskIds[0] : null);
    line.cost.subcontracting += split.costToDate;
    line.committed.subcontracting += split.committed;
    line.contracts.certified += split.costToDate;
    line.contracts.forecast += split.forecast;
  }
  const budgets = new Map((input.taskBudgets ?? []).map((budget) => [budget.taskId, budget]));

  const rows: ITaskFinance[] = [];
  const build = (line: IWorksiteTask, parentId: string | null): { cost: ByPost; committed: ByPost; contracts: ContractPart; budget: Record<CostPost, number | null> } => {
    const index = rows.length;
    rows.push(undefined as unknown as ITaskFinance);
    const mine = own.get(line.id);
    const sum = { cost: { ...(mine?.cost ?? zero()) }, committed: { ...(mine?.committed ?? zero()) }, contracts: { certified: mine?.contracts.certified ?? 0, forecast: mine?.contracts.forecast ?? 0 }, budget: { ...(budgets.get(line.id)?.posts ?? noBudget()) } };
    for (const child of line.children) {
      const part = build(child, line.id);
      for (const post of POSTS) {
        sum.cost[post] += part.cost[post];
        sum.committed[post] += part.committed[post];
        sum.budget[post] = plus(sum.budget[post], part.budget[post]);
      }
      sum.contracts.certified += part.contracts.certified;
      sum.contracts.forecast += part.contracts.forecast;
    }
    const costToDate = POSTS.reduce((all, post) => all + sum.cost[post], 0);
    // Materials apart: their budget shows in the posts, their cost is the worksite's.
    const budget = total({ ...sum.budget, materials: null });
    rows[index] = {
      taskId: line.id,
      parentId,
      label: line.label,
      progress: line.progress,
      posts: POSTS.map((post) => ({ post, costToDate: sum.cost[post], committed: sum.committed[post], budget: sum.budget[post] })),
      costToDate,
      budget,
      variance: budget === null ? null : budget - costToDate,
      forecastCost: forecastOf(line.progress, costToDate, budget, sum.contracts),
      version: budgets.get(line.id)?.version ?? 0,
      budgetOnParent: line.children.length > 0 && budgets.has(line.id) && total(budgets.get(line.id)!.posts) !== null,
    };
    return sum;
  };
  for (const line of rollUpProgress(rollUpSchedule([...input.tree]))) {
    build(line, null);
  }

  const rest = own.get(null) ?? { cost: zero(), committed: zero() };
  rows.push({
    taskId: null,
    parentId: null,
    label: null,
    progress: null,
    posts: POSTS.map((post) => ({ post, costToDate: rest.cost[post], committed: rest.committed[post], budget: null })),
    costToDate: POSTS.reduce((all, post) => all + rest.cost[post], 0),
    budget: null,
    variance: null,
    forecastCost: null,
    version: 0,
    budgetOnParent: false,
  });
  return rows;
}
