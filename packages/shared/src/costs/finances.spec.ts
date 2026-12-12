import { describe, expect, it } from 'vitest';
import { CostPost, FinanceAlertKind } from '../enums/cost.enums';
import { ExpenseType } from '../enums/expense.enums';
import { PayMode } from '../enums/plan.enums';
import { equipmentCostOverPeriod, type EquipmentCostInput } from '../equipment/equipment-costs';
import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';
import { taskFinances, worksiteFinances, type WorksiteFinanceInputs } from './finances';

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

describe('the forecast of a worksite', () => {
  it('never falls below the cost to date — at 0 % neither', () => {
    const spent = worksiteFinances(inputs({ progress: 0, totalBudget: 1_000 }));
    expect(spent.forecastCost).toBe(spent.costToDate);
    expect(worksiteFinances(inputs({ progress: 0 })).forecastCost).toBe(10_000_000);
    expect(worksiteFinances(inputs({ progress: 0, totalBudget: null })).forecastCost).toBeNull();
  });
});

describe('the budget by task', () => {
  const posts = (over: Partial<Record<CostPost, number | null>>) => ({ labor: null, materials: null, equipment: null, subcontracting: null, other: null, ...over });

  it('makes the worksite’s budget the sum of the tasks’, post by post — the single figure only when no task has one', () => {
    const finances = worksiteFinances(
      inputs({
        taskBudgets: [
          { taskId: 'a', posts: posts({ labor: 100_000, materials: 2_000_000 }), version: 1 },
          { taskId: 'b', posts: posts({ labor: 50_000 }), version: 3 },
        ],
      }),
    );
    expect(finances.budget).toBe(2_150_000);
    expect(finances.posts.map((line) => [line.post, line.budget])).toEqual([
      [CostPost.LABOR, 150_000],
      [CostPost.MATERIALS, 2_000_000],
      [CostPost.EQUIPMENT, null],
      [CostPost.SUBCONTRACTING, null],
      [CostPost.OTHER, null],
    ]);
    // A budget row left empty everywhere is no budget.
    expect(worksiteFinances(inputs({ taskBudgets: [{ taskId: 'a', posts: posts({}), version: 2 }] })).budget).toBe(10_000_000);
  });

  it('alerts on a post over its own budget', () => {
    const finances = worksiteFinances(inputs({ taskBudgets: [{ taskId: 'a', posts: posts({ subcontracting: 200_000, labor: 1_000_000 }), version: 1 }] }));
    expect(finances.alerts).toContainEqual({ kind: FinanceAlertKind.OVERRUN, post: CostPost.SUBCONTRACTING, taskId: null, label: null });
    expect(finances.alerts.filter((alert) => alert.post === CostPost.LABOR)).toEqual([]);
  });
});

describe('the finances by task', () => {
  const task = (id: string, progress: number, children: IWorksiteTask[] = []): IWorksiteTask =>
    ({ id, level: 'task', label: `Tâche ${id}`, isControl: false, plannedStart: null, plannedEnd: null, progress, children }) as unknown as IWorksiteTask;
  const tree = [{ ...task('lot', 0, [task('a', 50), task('b', 0)]), level: 'lot' } as unknown as IWorksiteTask];
  const posts = (over: Partial<Record<CostPost, number | null>>) => ({ labor: null, materials: null, equipment: null, subcontracting: null, other: null, ...over });
  const rows = taskFinances({
    ...inputs({
      timesheets: [
        { present: true, hours: 8, payMode: PayMode.DAY, rate: 60_000, taskId: 'a' },
        { present: true, hours: 8, payMode: PayMode.DAY, rate: 40_000, taskId: null },
      ],
      expenses: [
        { type: ExpenseType.SUBCONTRACTING, amount: 300_000, taskId: 'b' },
        // Materials are the worksite's, whatever task the expense names.
        { type: ExpenseType.MATERIALS, amount: 5_000, taskId: 'a' },
        { type: ExpenseType.ADVANCE, amount: 50_000, taskId: 'a' },
      ],
      equipment: [
        { ...stay, taskIds: ['a'] },
        { ...stay, taskIds: ['a', 'b'] },
      ],
      taskBudgets: [
        { taskId: 'a', posts: posts({ labor: 100_000, materials: 900_000 }), version: 4 },
        { taskId: 'b', posts: posts({ subcontracting: 250_000 }), version: 1 },
      ],
    }),
    tree,
  });
  const row = (taskId: string | null) => rows.find((line) => line.taskId === taskId)!;
  const post = (taskId: string | null, name: CostPost) => row(taskId).posts.find((line) => line.post === name)!;
  const toDate = equipmentCostOverPeriod(pricing, '2026-12-01', '2026-12-05');

  it('lists the planning in order, children under their parent, then the unassigned line', () => {
    expect(rows.map((line) => [line.taskId, line.parentId])).toEqual([
      ['lot', null],
      ['a', 'lot'],
      ['b', 'lot'],
      [null, null],
    ]);
  });

  it('gives each task its own days, expenses and single-task machines — the materials only as a budget', () => {
    expect(post('a', CostPost.LABOR).costToDate).toBe(60_000);
    expect(post('a', CostPost.EQUIPMENT)).toMatchObject({ costToDate: toDate, committed: stay.cost - toDate });
    expect(post('a', CostPost.MATERIALS)).toEqual({ post: CostPost.MATERIALS, costToDate: 0, committed: 0, budget: 900_000 });
    // The materials' 900 000 shows in its post, not in the task's budget: their cost is the worksite's.
    expect(row('a')).toMatchObject({ budget: 100_000, costToDate: 60_000 + toDate, variance: 100_000 - 60_000 - toDate, forecastCost: Math.round(((60_000 + toDate) * 100) / 50), version: 4 });
    // No progress: the budget — but never below what is spent already.
    expect(row('b')).toMatchObject({ costToDate: 300_000, budget: 250_000, variance: -50_000, forecastCost: 300_000, version: 1, budgetOnParent: false });
  });

  it('adds a parent up from its children, its version 0 while it holds no budget of its own', () => {
    expect(row('lot')).toMatchObject({ costToDate: row('a').costToDate + row('b').costToDate, budget: 350_000, version: 0, progress: 25, budgetOnParent: false });
    expect(post('lot', CostPost.MATERIALS).budget).toBe(900_000);
  });

  it('keeps the budget of a line given children since, counted once, and says so', () => {
    const [lot, , , rest] = taskFinances({
      ...inputs({ timesheets: [], expenses: [], purchases: [], openOrderLines: [], equipment: [], taskBudgets: [
        { taskId: 'lot', posts: posts({ labor: 70_000 }), version: 2 },
        { taskId: 'a', posts: posts({ labor: 30_000 }), version: 1 },
      ] }),
      tree,
    });
    expect(lot).toMatchObject({ taskId: 'lot', budget: 100_000, budgetOnParent: true });
    expect(rest!.budgetOnParent).toBe(false);
    // The worksite counts each row once: 70 000 + 30 000.
    expect(worksiteFinances(inputs({ taskBudgets: [
      { taskId: 'lot', posts: posts({ labor: 70_000 }), version: 2 },
      { taskId: 'a', posts: posts({ labor: 30_000 }), version: 1 },
    ] })).budget).toBe(100_000);
  });

  it('puts what has no single task on the unassigned line, so the lines add up to the worksite', () => {
    expect(post(null, CostPost.LABOR).costToDate).toBe(40_000);
    expect(post(null, CostPost.MATERIALS)).toMatchObject({ costToDate: 40 * 45_000 + 5_000, committed: 60 * 45_000 });
    expect(post(null, CostPost.EQUIPMENT).costToDate).toBe(toDate);
    expect(row(null)).toMatchObject({ label: null, progress: null, budget: null, version: 0 });
    const whole = rows.filter((line) => line.parentId === null).reduce((sum, line) => sum + line.costToDate, 0);
    expect(whole).toBe(60_000 + 40_000 + 300_000 + 5_000 + 40 * 45_000 + 2 * toDate);
  });
});

describe('the subcontracts in the cost (docs/35 §3.5)', () => {
  const contract = (amount: number, certified: number, taskIds: string[] = ['a']) => ({ amount, certified, taskIds });
  const post = (over: Partial<WorksiteFinanceInputs>) => {
    const finances = worksiteFinances(inputs(over));
    return { finances, one: finances.posts.find((line) => line.post === CostPost.SUBCONTRACTING)! };
  };
  const without = worksiteFinances(inputs());

  it('costs what is certified, commits the rest, beside the payments of no contract', () => {
    const { finances, one } = post({ subcontracts: [contract(8_000_000, 3_000_000), contract(1_000_000, 0)] });
    expect(one).toMatchObject({ costToDate: 300_000 + 3_000_000, committed: 5_000_000 + 1_000_000 });
    expect(finances.costToDate).toBe(without.costToDate + 3_000_000);
    expect(finances.committed).toBe(without.committed + 6_000_000);
  });

  it('forecasts a contract at its amount, only the rest at the current pace', () => {
    const { finances } = post({ subcontracts: [contract(8_000_000, 3_000_000)] });
    expect(finances.forecastCost).toBe(without.costToDate * 2 + 8_000_000);
  });

  it('forecasts the budget with no progress, never below the rest and the contracts; none without a budget', () => {
    const at = (totalBudget: number | null) => post({ progress: 0, totalBudget, subcontracts: [contract(8_000_000, 0)] }).finances.forecastCost;
    expect(at(90_000_000)).toBe(90_000_000);
    expect(at(1_000)).toBe(without.costToDate + 8_000_000);
    expect(at(null)).toBeNull();
  });

  it('stopped by an amendment down to what is certified: nothing left to commit, forecast at it', () => {
    const { finances, one } = post({ subcontracts: [contract(3_000_000, 3_000_000)] });
    expect(one.committed).toBe(0);
    expect(finances.forecastCost).toBe(without.costToDate * 2 + 3_000_000);
  });

  it('never commits below 0 when more is certified than the amount, and forecasts the larger', () => {
    const { finances, one } = post({ subcontracts: [contract(2_000_000, 3_000_000)] });
    expect(one).toMatchObject({ costToDate: 300_000 + 3_000_000, committed: 0 });
    expect(finances.forecastCost).toBe(without.costToDate * 2 + 3_000_000);
  });

  it('at 100 %, forecasts what is still to certify over the cost to date; completed, the cost to date itself', () => {
    const open = post({ progress: 100, subcontracts: [contract(8_000_000, 3_000_000)] }).finances;
    expect(open.forecastCost).toBe(open.costToDate + 5_000_000);
    const { finances, one } = post({ progress: 100, completed: true, subcontracts: [contract(8_000_000, 3_000_000), contract(1_000_000, 0)] });
    expect(one.committed).toBe(0);
    expect(finances.forecastCost).toBe(finances.costToDate);
  });

  it('puts a contract of one line on it, of several on the unassigned line; the lines add up to the worksite', () => {
    const line = (id: string, children: IWorksiteTask[] = [], progress = 50) => ({ id, label: id, progress, children, plannedStart: null, plannedEnd: null }) as unknown as IWorksiteTask;
    const over = { subcontracts: [contract(8_000_000, 3_000_000, ['a']), contract(1_000_000, 400_000, ['a', 'b'])] };
    const rows = taskFinances({ ...inputs(over), tree: [line('lot', [line('a'), line('b')])] });
    const row = (id: string | null) => rows.find((one) => one.taskId === id)!;
    const sub = (id: string | null) => row(id).posts.find((one) => one.post === CostPost.SUBCONTRACTING)!;
    expect(sub('a')).toMatchObject({ costToDate: 3_000_000, committed: 5_000_000 });
    expect(sub('b')).toMatchObject({ costToDate: 0, committed: 0 });
    expect(sub('lot')).toMatchObject({ costToDate: 3_000_000, committed: 5_000_000 });
    expect(sub(null)).toMatchObject({ costToDate: 300_000 + 400_000, committed: 600_000 });
    expect(row('a').forecastCost).toBe(8_000_000);
    expect(row('lot').forecastCost).toBe(8_000_000);
    expect(row('lot').costToDate + row(null).costToDate).toBe(worksiteFinances(inputs(over)).costToDate);
  });
});
