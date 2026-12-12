import { describe, expect, it } from 'vitest';
import { FigureAlertKind, FinanceAlertKind } from '../enums/cost.enums';
import { byRisk, partialTotal, spentShare } from './finance-view';

describe('the part of a budget spent', () => {
  it('in whole percent, past 100 when overspent', () => {
    expect(spentShare(333, 1_000)).toBe(33);
    expect(spentShare(1_205, 1_000)).toBe(121);
    expect(spentShare(0, 1_000)).toBe(0);
  });

  it('none without a budget, or with one of nothing', () => {
    expect(spentShare(500, null)).toBeNull();
    expect(spentShare(500, 0)).toBeNull();
  });
});

describe('a total over several worksites', () => {
  it('holds the known values only, and says how many of how many — 0 is one, a missing value is not', () => {
    expect(partialTotal([100, null, 0, -30])).toEqual({ sum: 70, counted: 3, of: 4 });
  });

  it('is no sum at all when none is known, never 0', () => {
    expect(partialTotal([null, null])).toEqual({ sum: null, counted: 0, of: 2 });
    expect(partialTotal([])).toEqual({ sum: null, counted: 0, of: 0 });
  });
});

describe('the most at risk first', () => {
  const row = (name: string, risk: FinanceAlertKind.OVERRUN | FinanceAlertKind.DRIFT | FigureAlertKind.LATE | null, alertCount = 0) => ({ name, risk, alertCount });
  const names = (rows: readonly { name: string }[]) => rows.map(({ name }) => name);

  it('an overrun, a drift, a delay, then the rest — whatever their alerts', () => {
    expect(names(byRisk([row('none', null, 9), row('late', FigureAlertKind.LATE, 5), row('drift', FinanceAlertKind.DRIFT, 3), row('overrun', FinanceAlertKind.OVERRUN, 1)]))).toEqual(['overrun', 'drift', 'late', 'none']);
  });

  it('among equals, the most alerts, then by name', () => {
    expect(names(byRisk([row('Villa', null, 1), row('Pont', null, 1), row('RN7', null, 2)]))).toEqual(['RN7', 'Pont', 'Villa']);
  });

  it('gives the rows back as they are, whatever else they hold, and leaves the list read untouched', () => {
    const rows = [{ ...row('b', null), worksiteId: 'w-b' }, { ...row('a', null), worksiteId: 'w-a' }];
    expect(byRisk(rows)).toEqual([rows[1], rows[0]]);
    expect(names(rows)).toEqual(['b', 'a']);
  });
});
