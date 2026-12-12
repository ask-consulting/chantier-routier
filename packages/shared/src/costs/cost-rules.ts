import { ControlResult } from '../enums/control.enums';
import { CostPost, FinanceAlertKind } from '../enums/cost.enums';
import { ExpenseType } from '../enums/expense.enums';
import { equipmentCostOverPeriod, type EquipmentCostInput } from '../equipment/equipment-costs';
import { purchaseLineTotal } from '../purchases/purchase-rules';

/**
 * The rules of a worksite's cost (docs/20), pure: every day is given, in
 * Tunis, as `YYYY-MM-DD`. Fixed thresholds in this step (question 7).
 */

/** The pre-alert: cost to date at 90 % of the budget. */
export const OVERRUN_WARNING_PERCENT = 90;
/** Drift: the share of the budget spent passes the progress by more than this many points. */
export const DRIFT_POINTS = 10;
/** Under this progress, a forecast is fragile. */
export const FRAGILE_PROGRESS = 10;

const DAY_MS = 86_400_000;
const time = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const addDays = (day: string, days: number): string => new Date(time(day) + days * DAY_MS).toISOString().slice(0, 10);
const earlier = (a: string, b: string): string => (a < b ? a : b);

/**
 * The post an expense counts in; null for an advance on pay, already paid in
 * the roll call (question 2). Fuel, rental and repair are the machines'.
 */
export function postOfExpense(type: ExpenseType): CostPost | null {
  switch (type) {
    case ExpenseType.LABOR:
      return CostPost.LABOR;
    case ExpenseType.MATERIALS:
      return CostPost.MATERIALS;
    case ExpenseType.EQUIPMENT:
    case ExpenseType.FUEL:
    case ExpenseType.RENTAL:
    case ExpenseType.REPAIR:
      return CostPost.EQUIPMENT;
    case ExpenseType.SUBCONTRACTING:
      return CostPost.SUBCONTRACTING;
    case ExpenseType.OTHER:
      return CostPost.OTHER;
    case ExpenseType.ADVANCE:
      return null;
  }
}

/**
 * A machine's stay split at `today` (question 5): the days passed cost, the
 * days to come are committed. Worked day by day on the pricing frozen on the
 * assignment, as its stored cost was; the committed part is what remains of
 * that stored cost, so the two always add up to it.
 */
export function equipmentCostToDate(
  assignment: { pricing: EquipmentCostInput; startDate: string; endDate: string; cost: number },
  today: string,
): { costToDate: number; committed: number } {
  if (today < assignment.startDate) {
    return { costToDate: 0, committed: assignment.cost };
  }
  const costToDate = Math.min(assignment.cost, equipmentCostOverPeriod(assignment.pricing, assignment.startDate, earlier(today, assignment.endDate)));
  return { costToDate, committed: assignment.cost - costToDate };
}

/**
 * What an open order still commits: what is ordered and not received yet, at
 * its line's price. A cancelled or closed order commits nothing — the caller
 * leaves it out. More received than ordered commits nothing more.
 */
export function purchasesCommitted(lines: readonly { ordered: number; received: number; unitPrice: number }[]): number {
  return lines.reduce((total, line) => total + purchaseLineTotal(Math.max(0, line.ordered - line.received), line.unitPrice), 0);
}

/**
 * A subcontract (docs/35 §3.5): it cost what is certified, never what is paid.
 * Its price is fixed: it is forecast at its amount, the rest of it committed.
 * On a worksite completed nothing more will be certified: what is certified
 * is all it will cost.
 */
export function subcontractCostToDate(contract: { amount: number; certified: number }, completed: boolean): { costToDate: number; committed: number; forecast: number } {
  const forecast = completed ? contract.certified : Math.max(contract.amount, contract.certified);
  return { costToDate: contract.certified, committed: forecast - contract.certified, forecast };
}

/**
 * A task's forecast at the current pace (question 6): its end, its start plus
 * the time elapsed × 100 / progress; its cost, the cost to date × 100 /
 * progress. With no progress, its planned end and its budget. Fragile under
 * `FRAGILE_PROGRESS`.
 */
export function taskForecast(task: {
  start: string | null;
  plannedEnd: string | null;
  progress: number;
  costToDate: number;
  budget: number | null;
  today: string;
}): { forecastEnd: string | null; forecastCost: number | null; fragile: boolean } {
  const fragile = task.progress < FRAGILE_PROGRESS;
  if (task.progress <= 0) {
    return { forecastEnd: task.plannedEnd, forecastCost: task.budget, fragile };
  }
  const forecastCost = Math.round((task.costToDate * 100) / task.progress);
  if (task.start === null || task.today < task.start) {
    return { forecastEnd: task.plannedEnd, forecastCost, fragile };
  }
  const elapsed = (time(task.today) - time(task.start)) / DAY_MS + 1;
  return { forecastEnd: addDays(task.start, Math.ceil((elapsed * 100) / task.progress) - 1), forecastCost, fragile };
}

/** Late: the forecast passes the planned end, or the planned end passed short of 100 %. Never a finished task. */
export function isLate(task: { plannedEnd: string | null; forecastEnd: string | null; progress: number }, today: string): boolean {
  if (task.plannedEnd === null || task.progress >= 100) {
    return false;
  }
  return (task.forecastEnd !== null && task.forecastEnd > task.plannedEnd) || (task.plannedEnd < today && task.progress < 100);
}

/** A control task whose planned start passed, still at no progress. */
export function isControlMissing(task: { isControl: boolean; plannedStart: string | null; progress: number }, today: string): boolean {
  return task.isControl && task.plannedStart !== null && task.plannedStart < today && task.progress === 0;
}

/** A control line whose latest check — the one that holds — is a refusal. */
export function isControlRefused(task: { isControl: boolean; lastCheck?: { result: ControlResult } | null }): boolean {
  return task.isControl && task.lastCheck?.result === ControlResult.REFUSED;
}

/**
 * More received than the tasks need — compared only in one unit: received in
 * tonnes against needs in cubic metres says nothing, and raises nothing.
 */
export function overconsumption<U extends string>(material: { received: number; unit: U; needed: number | null; neededUnit: U | null }): {
  comparable: boolean;
  overconsumed: boolean;
} {
  const comparable = material.needed !== null && material.neededUnit === material.unit;
  return { comparable, overconsumed: comparable && material.received > (material.needed ?? 0) };
}

/**
 * The money alerts of one scope — the worksite, a post, a task: overrun above
 * the budget, the pre-alert from `OVERRUN_WARNING_PERCENT`, drift when the
 * share spent passes the progress by more than `DRIFT_POINTS`. Nothing
 * without a budget; drift only where progress means something (not a post).
 */
export function financeAlerts(scope: { costToDate: number; budget: number | null; progress: number | null }): FinanceAlertKind[] {
  if (scope.budget === null || scope.budget <= 0) {
    return [];
  }
  const alerts: FinanceAlertKind[] = [];
  if (scope.costToDate > scope.budget) {
    alerts.push(FinanceAlertKind.OVERRUN);
  } else if (scope.costToDate * 100 >= scope.budget * OVERRUN_WARNING_PERCENT) {
    alerts.push(FinanceAlertKind.OVERRUN_WARNING);
  }
  if (scope.progress !== null && (scope.costToDate * 100) / scope.budget > scope.progress + DRIFT_POINTS) {
    alerts.push(FinanceAlertKind.DRIFT);
  }
  return alerts;
}

/** The words that name money in a field: none may appear, at any depth, in the figures (docs/20). */
export const MONEY_WORDS = ['amount', 'cost', 'price', 'budget', 'margin', 'rate', 'value', 'pay', 'wage', 'salary'] as const;

/** The keys of `value`, at any depth, that name money — empty for a response of figures. */
export function moneyKeysIn(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => moneyKeysIn(item, `${path}[${index}]`));
  }
  if (value === null || typeof value !== 'object') {
    return [];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
    const here = path ? `${path}.${key}` : key;
    return [...(MONEY_WORDS.some((word) => key.toLowerCase().includes(word)) ? [here] : []), ...moneyKeysIn(item, here)];
  });
}
