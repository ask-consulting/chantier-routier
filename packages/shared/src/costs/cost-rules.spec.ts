import { describe, expect, it } from 'vitest';
import { CostPost, FinanceAlertKind } from '../enums/cost.enums';
import { ExpenseType } from '../enums/expense.enums';
import { equipmentCostOverPeriod, type EquipmentCostInput } from '../equipment/equipment-costs';
import {
  equipmentCostToDate,
  financeAlerts,
  isControlMissing,
  isLate,
  overconsumption,
  postOfExpense,
  purchasesCommitted,
  taskForecast,
} from './cost-rules';

describe('the post of an expense', () => {
  it('puts each type in its post, the machines’ fuel, rental and repair with them', () => {
    expect(postOfExpense(ExpenseType.LABOR)).toBe(CostPost.LABOR);
    expect(postOfExpense(ExpenseType.MATERIALS)).toBe(CostPost.MATERIALS);
    for (const type of [ExpenseType.EQUIPMENT, ExpenseType.FUEL, ExpenseType.RENTAL, ExpenseType.REPAIR]) {
      expect(postOfExpense(type)).toBe(CostPost.EQUIPMENT);
    }
    expect(postOfExpense(ExpenseType.SUBCONTRACTING)).toBe(CostPost.SUBCONTRACTING);
    expect(postOfExpense(ExpenseType.OTHER)).toBe(CostPost.OTHER);
  });

  it('leaves an advance on pay out: the roll call pays it already', () => {
    expect(postOfExpense(ExpenseType.ADVANCE)).toBeNull();
  });
});

describe('a machine’s stay, split at today', () => {
  const pricing = { acquisitionMethod: 'short_term_rental', acquisitionDate: '2026-01-01', dailyRate: 450_000 } as unknown as EquipmentCostInput;
  const stay = { pricing, startDate: '2026-12-01', endDate: '2026-12-10', cost: equipmentCostOverPeriod(pricing, '2026-12-01', '2026-12-10') };

  it('costs the days passed, today included, and commits the rest — the two make the stored cost', () => {
    const split = equipmentCostToDate(stay, '2026-12-04');
    expect(split.costToDate).toBe(equipmentCostOverPeriod(pricing, '2026-12-01', '2026-12-04'));
    expect(split.costToDate + split.committed).toBe(stay.cost);
    expect(split.committed).toBeGreaterThan(0);
  });

  it('commits all of a stay to come, and costs all of one ended', () => {
    expect(equipmentCostToDate(stay, '2026-11-30')).toEqual({ costToDate: 0, committed: stay.cost });
    expect(equipmentCostToDate(stay, '2027-01-15')).toEqual({ costToDate: stay.cost, committed: 0 });
  });
});

describe('what open orders commit', () => {
  it('is what is ordered and not received, at the line’s price; never below nothing', () => {
    expect(purchasesCommitted([{ ordered: 200, received: 52.5, unitPrice: 45_000 }, { ordered: 10, received: 12, unitPrice: 9_000 }])).toBe(6_637_500);
  });
});

describe('a task’s forecast, at the current pace', () => {
  const base = { start: '2026-12-01', plannedEnd: '2026-12-20', costToDate: 4_000, budget: 9_000, today: '2026-12-10' };

  it('stretches time and cost by the progress: 10 days for 40 %, 25 days and 10 000 in all', () => {
    expect(taskForecast({ ...base, progress: 40 })).toEqual({ forecastEnd: '2026-12-25', forecastCost: 10_000, fragile: false });
  });

  it('keeps the plan and the budget with no progress, and says a thin progress is fragile', () => {
    expect(taskForecast({ ...base, progress: 0 })).toEqual({ forecastEnd: '2026-12-20', forecastCost: 9_000, fragile: true });
    expect(taskForecast({ ...base, progress: 5 }).fragile).toBe(true);
    expect(taskForecast({ ...base, progress: 10 }).fragile).toBe(false);
  });

  it('keeps the planned end for a task not started yet, or with no start', () => {
    expect(taskForecast({ ...base, start: null, progress: 50 }).forecastEnd).toBe('2026-12-20');
    expect(taskForecast({ ...base, start: '2026-12-15', progress: 50 }).forecastEnd).toBe('2026-12-20');
  });
});

describe('the alerts without money', () => {
  it('says late when the forecast passes the plan, or the plan passed short of 100 %', () => {
    expect(isLate({ plannedEnd: '2026-12-20', forecastEnd: '2026-12-25', progress: 40 }, '2026-12-10')).toBe(true);
    expect(isLate({ plannedEnd: '2026-12-05', forecastEnd: '2026-12-05', progress: 90 }, '2026-12-10')).toBe(true);
    expect(isLate({ plannedEnd: '2026-12-05', forecastEnd: '2026-12-05', progress: 100 }, '2026-12-10')).toBe(false);
    // Finished after its plan: done, not late — its forecast at 100 % is only today.
    expect(isLate({ plannedEnd: '2026-12-05', forecastEnd: '2026-12-10', progress: 100 }, '2026-12-10')).toBe(false);
    expect(isLate({ plannedEnd: null, forecastEnd: '2027-01-01', progress: 10 }, '2026-12-10')).toBe(false);
  });

  it('says a control is missing once its planned start passed with no progress', () => {
    expect(isControlMissing({ isControl: true, plannedStart: '2026-12-01', progress: 0 }, '2026-12-10')).toBe(true);
    expect(isControlMissing({ isControl: true, plannedStart: '2026-12-10', progress: 0 }, '2026-12-10')).toBe(false);
    expect(isControlMissing({ isControl: true, plannedStart: '2026-12-01', progress: 5 }, '2026-12-10')).toBe(false);
    expect(isControlMissing({ isControl: false, plannedStart: '2026-12-01', progress: 0 }, '2026-12-10')).toBe(false);
  });

  it('compares a material in one unit only: tonnes against cubic metres raise nothing', () => {
    expect(overconsumption({ received: 42, unit: 't', needed: 35, neededUnit: 't' })).toEqual({ comparable: true, overconsumed: true });
    expect(overconsumption({ received: 30, unit: 't', needed: 35, neededUnit: 't' })).toEqual({ comparable: true, overconsumed: false });
    expect(overconsumption({ received: 42, unit: 't', needed: 35, neededUnit: 'm3' })).toEqual({ comparable: false, overconsumed: false });
    expect(overconsumption({ received: 42, unit: 't', needed: null, neededUnit: null })).toEqual({ comparable: false, overconsumed: false });
  });
});

describe('the alerts in money', () => {
  it('overruns above the budget, warns from 90 %, says nothing below or without a budget', () => {
    expect(financeAlerts({ costToDate: 1_001, budget: 1_000, progress: null })).toEqual([FinanceAlertKind.OVERRUN]);
    expect(financeAlerts({ costToDate: 900, budget: 1_000, progress: null })).toEqual([FinanceAlertKind.OVERRUN_WARNING]);
    expect(financeAlerts({ costToDate: 899, budget: 1_000, progress: null })).toEqual([]);
    expect(financeAlerts({ costToDate: 5_000, budget: null, progress: 10 })).toEqual([]);
  });

  it('drifts when the share spent passes the progress by more than 10 points', () => {
    expect(financeAlerts({ costToDate: 510, budget: 1_000, progress: 40 })).toEqual([FinanceAlertKind.DRIFT]);
    expect(financeAlerts({ costToDate: 500, budget: 1_000, progress: 40 })).toEqual([]);
    expect(financeAlerts({ costToDate: 950, budget: 1_000, progress: 50 })).toEqual([FinanceAlertKind.OVERRUN_WARNING, FinanceAlertKind.DRIFT]);
  });
});
