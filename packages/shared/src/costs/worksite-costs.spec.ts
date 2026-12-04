import { describe, expect, it } from 'vitest';
import {
  calculateActualCost,
  calculateEquipmentCost,
  calculateExpensesCost,
  calculateLaborCost,
} from './worksite-costs';
import { PayMode } from '../enums/plan.enums';

/** A day worked by the hour, at the rate frozen on it. */
const hour = (hours: number, rate: number) => ({ present: true, hours, payMode: PayMode.HOUR, rate });

describe('calculateLaborCost', () => {
  it('sums each day at its own frozen rate', () => {
    expect(
      calculateLaborCost([
        hour(8, 20),
        hour(4, 25),
      ]),
    ).toBe(260);
  });

  it('pays a day rate for a full day, and nothing for an absence', () => {
    expect(
      calculateLaborCost([
        { present: true, hours: 8, payMode: PayMode.DAY, rate: 128_000 },
        { present: false, hours: 0, payMode: PayMode.DAY, rate: 128_000 },
      ]),
    ).toBe(128_000);
  });

  it('returns 0 with no timesheet', () => {
    expect(calculateLaborCost([])).toBe(0);
  });
});

describe('calculateExpensesCost', () => {
  it('sums amounts', () => {
    expect(calculateExpensesCost([{ amount: 100.5 }, { amount: 49.5 }])).toBe(150);
  });
});

describe('calculateActualCost', () => {
  it('adds labor and expenses and computes budget variance', () => {
    const result = calculateActualCost({
      worksiteId: 'w1',
      timesheets: [hour(10, 20)],
      expenses: [{ amount: 300 }],
      totalBudget: 1000,
    });

    expect(result.laborCost).toBe(200);
    expect(result.expensesCost).toBe(300);
    expect(result.actualCost).toBe(500);
    expect(result.variance).toBe(500);
  });

  it('counts the days worked at no rate, without pricing them', () => {
    const result = calculateActualCost({
      worksiteId: 'w1',
      timesheets: [
        hour(8, 20),
        { present: true, hours: 8, payMode: null, rate: null },
        { present: true, hours: 4, payMode: null, rate: null },
        { present: false, hours: 0, payMode: null, rate: null },
      ],
      expenses: [],
    });
    expect(result.laborCost).toBe(160);
    expect(result.unratedDays).toBe(2);
  });

  it('counts the machines assigned at no price, without pricing them', () => {
    const result = calculateActualCost({
      worksiteId: 'w1',
      timesheets: [],
      expenses: [],
      equipment: [{ cost: 900, priced: true }, { cost: 0, priced: false }, { cost: 300 }],
    });
    expect(result.equipmentCost).toBe(1_200);
    expect(result.unpricedAssignments).toBe(1);
  });

  it('returns a null variance when there is no budget', () => {
    const result = calculateActualCost({
      worksiteId: 'w1',
      timesheets: [],
      expenses: [],
    });
    expect(result.totalBudget).toBeNull();
    expect(result.variance).toBeNull();
  });

  it('detects a budget overrun (negative variance)', () => {
    const result = calculateActualCost({
      worksiteId: 'w1',
      timesheets: [hour(100, 30)],
      expenses: [{ amount: 500 }],
      totalBudget: 1000,
    });
    expect(result.actualCost).toBe(3500);
    expect(result.variance).toBe(-2500);
  });
});

describe('the equipment in a worksite’s cost', () => {
  it('sums the costs stored on the assignments — never recomputed', () => {
    expect(calculateEquipmentCost([{ cost: 10_000 }, { cost: 905 }])).toBe(10_905);
  });

  it('adds up with labour and expenses, against the budget', () => {
    const costs = calculateActualCost({
      worksiteId: 'w-1',
      timesheets: [hour(10, 20)],
      expenses: [{ amount: 300 }],
      equipment: [{ cost: 900 }],
      totalBudget: 2_000,
    });

    expect(costs.equipmentCost).toBe(900);
    expect(costs.actualCost).toBe(1_400);
    expect(costs.variance).toBe(600);
  });

  it('counts no equipment when none is given', () => {
    expect(
      calculateActualCost({ worksiteId: 'w-1', timesheets: [], expenses: [] }).equipmentCost,
    ).toBe(0);
  });

  it('rounds labour once per line, to a whole millime', () => {
    expect(
      calculateLaborCost([
        hour(7.25, 3333),
        hour(7.25, 3333),
      ]),
    ).toBe(48328);
  });
});
