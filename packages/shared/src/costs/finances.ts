import { CostPost } from '../enums/cost.enums';
import type { ExpenseType } from '../enums/expense.enums';
import type { EquipmentCostInput } from '../equipment/equipment-costs';
import { lineValue } from '../contract/contract-rules';
import type { IFigureGaps, IPostFinance, IWorksiteFinances } from '../interfaces/cost-report.interface';
import { dayCost, type PaidDay } from '../pay/rates';
import { equipmentCostToDate, financeAlerts, FRAGILE_PROGRESS, postOfExpense, purchasesCommitted } from './cost-rules';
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
  timesheets: readonly PaidDay[];
  /** Not cancelled. */
  expenses: readonly { type: ExpenseType; amount: number }[];
  /** Delivery lines received. */
  purchases: readonly PurchaseCost[];
  /** Lines of the orders neither cancelled nor closed. */
  openOrderLines: readonly { ordered: number; received: number; unitPrice: number }[];
  equipment: readonly { pricing: EquipmentCostInput; startDate: string; endDate: string; cost: number; priced: boolean }[];
  /** The contract's items, not deleted; empty without a contract. */
  contractItems: readonly { contractQuantity: number; done: number; unitPrice: number }[];
  gaps: IFigureGaps;
}

const POSTS = Object.values(CostPost);

/**
 * The money of a worksite on `today`, by post: cost to date against what is
 * committed, the budget, the margins, the forecast and the alerts. An
 * advance on pay counts nowhere (question 2); a machine counts its days
 * passed, its days to come are committed (question 5).
 */
export function worksiteFinances(input: WorksiteFinanceInputs): IWorksiteFinances {
  const cost: Record<CostPost, number> = { labor: 0, materials: 0, equipment: 0, subcontracting: 0, other: 0 };
  const committed: Record<CostPost, number> = { labor: 0, materials: 0, equipment: 0, subcontracting: 0, other: 0 };

  cost.labor += input.timesheets.reduce((total, day) => total + dayCost(day), 0);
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

  const posts: IPostFinance[] = POSTS.map((post) => ({ post, costToDate: cost[post], committed: committed[post], budget: null }));
  const costToDate = posts.reduce((total, post) => total + post.costToDate, 0);
  const budget = input.totalBudget;
  const hasContract = input.contractItems.length > 0;
  const producedValue = hasContract ? input.contractItems.reduce((total, item) => total + lineValue(item.done, item.unitPrice), 0) : null;
  const contractAmount = hasContract ? input.contractItems.reduce((total, item) => total + lineValue(item.contractQuantity, item.unitPrice), 0) : null;
  const forecastCost = input.progress > 0 ? Math.round((costToDate * 100) / input.progress) : budget;

  return {
    worksiteId: input.worksiteId,
    asOf: input.today,
    posts,
    costToDate,
    committed: posts.reduce((total, post) => total + post.committed, 0),
    budget,
    variance: budget === null ? null : budget - costToDate,
    producedValue,
    contractAmount,
    marginToDate: producedValue === null ? null : producedValue - costToDate,
    expectedMargin: contractAmount === null || forecastCost === null ? null : contractAmount - forecastCost,
    forecastCost,
    fragile: input.progress < FRAGILE_PROGRESS,
    alerts: financeAlerts({ costToDate, budget, progress: input.progress }).map((kind) => ({ kind, post: null, taskId: null, label: null })),
    gaps: {
      ...input.gaps,
      // As `calculateActualCost` counts them: the two screens give the same number.
      unratedDays: input.timesheets.filter((day) => day.present && day.rate === null).length,
      unpricedAssignments: input.equipment.filter((stay) => !stay.priced).length,
    },
  };
}
