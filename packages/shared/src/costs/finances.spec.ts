import { describe, expect, it } from 'vitest';
import { CostPost, FinanceAlertKind } from '../enums/cost.enums';
import { ExpenseType } from '../enums/expense.enums';
import { PayMode } from '../enums/plan.enums';
import { equipmentCostOverPeriod, type EquipmentCostInput } from '../equipment/equipment-costs';
import { worksiteFinances, type WorksiteFinanceInputs } from './finances';

const pricing = { acquisitionMethod: 'short_term_rental', acquisitionDate: '2026-01-01', dailyRate: 100_000 } as unknown as EquipmentCostInput;
const stay = { pricing, startDate: '2026-12-01', endDate: '2026-12-10', cost: equipmentCostOverPeriod(pricing, '2026-12-01', '2026-12-10'), priced: true };

const inputs = (over: Partial<WorksiteFinanceInputs> = {}): WorksiteFinanceInputs => ({
  worksiteId: 'w',
  today: '2026-12-05',
  progress: 50,
  totalBudget: 10_000_000,
  // One day at 60 000, one at no rate.
  timesheets: [
    { present: true, hours: 8, payMode: PayMode.DAY, rate: 60_000 },
    { present: true, hours: 8, payMode: PayMode.DAY, rate: null },
  ],
  expenses: [
    { type: ExpenseType.FUEL, amount: 20_000 },
    { type: ExpenseType.MATERIALS, amount: 5_000 },
    { type: ExpenseType.SUBCONTRACTING, amount: 300_000 },
    { type: ExpenseType.OTHER, amount: 1_000 },
    // Paid in the roll call already: counts nowhere.
    { type: ExpenseType.ADVANCE, amount: 50_000 },
  ],
  purchases: [{ quantity: 40, unitPrice: 45_000 }],
  openOrderLines: [{ ordered: 100, received: 40, unitPrice: 45_000 }],
  equipment: [stay],
  contractItems: [
    { contractQuantity: 100, done: 40, unitPrice: 100_000 },
    { contractQuantity: 10, done: 0, unitPrice: 50_000 },
  ],
  gaps: { unvalidatedDays: 2, unassignedDays: 1, unassignedExpenses: 0 },
  ...over,
});

describe('the finances of a worksite', () => {
  const finances = worksiteFinances(inputs());
  const post = (name: CostPost) => finances.posts.find((one) => one.post === name)!;

  it('puts each source in its post, the advance in none', () => {
    expect(finances.posts.map((one) => one.post)).toEqual(Object.values(CostPost));
    expect(post(CostPost.LABOR).costToDate).toBe(60_000);
    expect(post(CostPost.MATERIALS).costToDate).toBe(40 * 45_000 + 5_000);
    expect(post(CostPost.SUBCONTRACTING).costToDate).toBe(300_000);
    expect(post(CostPost.OTHER).costToDate).toBe(1_000);
    // Fuel, and the machine's five days passed.
    expect(post(CostPost.EQUIPMENT).costToDate).toBe(20_000 + equipmentCostOverPeriod(pricing, '2026-12-01', '2026-12-05'));
    expect(finances.costToDate).toBe(finances.posts.reduce((total, one) => total + one.costToDate, 0));
  });

  it('keeps what is committed apart: 60 t still to come, the machine’s days ahead', () => {
    expect(post(CostPost.MATERIALS).committed).toBe(60 * 45_000);
    expect(post(CostPost.EQUIPMENT).committed + post(CostPost.EQUIPMENT).costToDate - 20_000).toBe(stay.cost);
    expect(finances.committed).toBe(post(CostPost.MATERIALS).committed + post(CostPost.EQUIPMENT).committed);
  });

  it('gives the margins from the contract, and the forecast at the current pace', () => {
    expect(finances.producedValue).toBe(4_000_000);
    expect(finances.contractAmount).toBe(10_500_000);
    expect(finances.marginToDate).toBe(4_000_000 - finances.costToDate);
    expect(finances.forecastCost).toBe(finances.costToDate * 2);
    expect(finances.expectedMargin).toBe(10_500_000 - finances.costToDate * 2);
    expect(finances.variance).toBe(10_000_000 - finances.costToDate);
  });

  it('says what is short: the day at no rate, and the gaps without money', () => {
    expect(finances.gaps).toEqual({ unvalidatedDays: 2, unassignedDays: 1, unassignedExpenses: 0, unratedDays: 1, unpricedAssignments: 0 });
  });

  it('shows no margin without a contract, and keeps the budget as the forecast with no progress', () => {
    const none = worksiteFinances(inputs({ contractItems: [], progress: 0 }));
    expect([none.producedValue, none.contractAmount, none.marginToDate, none.expectedMargin]).toEqual([null, null, null, null]);
    expect(none.forecastCost).toBe(10_000_000);
    expect(none.fragile).toBe(true);
  });

  it('raises the money alerts of the worksite: overrun, drift', () => {
    const over = worksiteFinances(inputs({ totalBudget: 100_000, progress: 10 }));
    expect(over.alerts).toEqual([
      { kind: FinanceAlertKind.OVERRUN, post: null, taskId: null, label: null },
      { kind: FinanceAlertKind.DRIFT, post: null, taskId: null, label: null },
    ]);
    expect(worksiteFinances(inputs({ totalBudget: null })).alerts).toEqual([]);
  });
});
