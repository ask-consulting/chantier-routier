import { describe, expect, it } from 'vitest';
import { FigureAlertKind } from '../enums/cost.enums';
import { MaterialUnit } from '../enums/material.enums';
import type { IWorksiteFigures, IWorksiteFinances } from '../interfaces/cost-report.interface';
import { moneyKeysIn, type MONEY_WORDS } from './cost-rules';

/** Every key of a type, at any depth, that names money. */
type MoneyWord = (typeof MONEY_WORDS)[number];
type Named<K> = K extends string ? (Lowercase<K> extends `${string}${MoneyWord}${string}` ? K : never) : never;
type MoneyKeys<T> = T extends readonly (infer U)[]
  ? MoneyKeys<U>
  : T extends object
    ? { [K in keyof T]-?: Named<K> | MoneyKeys<NonNullable<T[K]>> }[keyof T]
    : never;

// Compiled, not run: a money field added to the figures breaks the typecheck.
const figuresHoldNoMoney: [MoneyKeys<IWorksiteFigures>] extends [never] ? true : false = true;
// The check bites: the finances do name money.
const financesHoldMoney: [MoneyKeys<IWorksiteFinances>] extends [never] ? false : true = true;

describe('the two reads of a worksite’s cost (docs/20)', () => {
  it('keeps every amount out of the figures, on the type', () => {
    expect(figuresHoldNoMoney && financesHoldMoney).toBe(true);
  });

  it('finds no money in a full response of figures, and finds it where it is', () => {
    const figures: IWorksiteFigures = {
      worksiteId: 'w',
      asOf: '2026-12-06',
      gaps: { unvalidatedDays: 2, unassignedDays: 1, unassignedExpenses: 0 },
      plan: {
        progress: 40,
        plannedEnd: '2027-03-01',
        forecastEnd: '2027-03-20',
        fragile: false,
        tasks: [{ taskId: 't', parentId: null, label: 'Couche de base', isControl: false, progress: 40, plannedStart: '2026-11-01', plannedEnd: '2027-03-01', forecastEnd: '2027-03-20', fragile: false }],
        alerts: [{ kind: FigureAlertKind.LATE, taskId: 't', materialId: null, label: 'Couche de base' }],
      },
      materials: {
        materials: [{ materialId: 'm', labels: { fr: 'Grave', ar: 'حصى' }, label: null, unit: MaterialUnit.TONNE, received: 42, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: true, overconsumed: true }],
        alerts: [{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: 'm', label: null }],
      },
    };
    expect(moneyKeysIn(figures)).toEqual([]);
    expect(moneyKeysIn({ posts: [{ costToDate: 1, budget: 2 }], unitPrice: 3 })).toEqual(['posts[0].costToDate', 'posts[0].budget', 'unitPrice']);
    expect(moneyKeysIn({ monthPay: 1, dailyWage: 2, salaryNet: 3 })).toEqual(['monthPay', 'dailyWage', 'salaryNet']);
  });
});
