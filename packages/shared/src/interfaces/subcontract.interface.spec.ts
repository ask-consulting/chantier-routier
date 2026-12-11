import { describe, expect, it } from 'vitest';
import {
  isSubcontractAmount,
  isSubcontractPercent,
  isSubcontractRetentionRate,
  statementAmount,
  SUBCONTRACT_AMOUNT_MAX,
  SUBCONTRACT_ERRORS,
  SUBCONTRACT_RETENTION_MAX_BP,
  subcontractBalance,
  subcontractStatementView,
  subcontractView,
  type ISubcontract,
  type ISubcontractStatement,
} from './subcontract.interface';

/** Every key that says money, or derives from it: none may appear without `budget:read` (docs/35 §4, condition 1). */
const MONEY_KEYS = ['amount', 'retentionRateBp', 'certified', 'retention', 'paid', 'due', 'previousAmount'];

const FULL: Required<ISubcontract> = {
  id: 's1',
  supplierId: 'f1',
  supplierName: 'Société X',
  label: 'Bordures PK 2+000 – 4+500',
  taskIds: ['t1', 't2'],
  lastStatement: { percent: 40, on: '2026-12-10', byLabel: 'Amel B.' },
  version: 3,
  amount: 85_000_000,
  retentionRateBp: 500,
  certified: 34_000_000,
  retention: 1_700_000,
  paid: 40_000_000,
  due: -7_700_000,
};
const STATEMENT: Required<ISubcontractStatement> = { id: 'st1', percent: 40, on: '2026-12-10', reason: null, byLabel: 'Amel B.', amount: 34_000_000 };

/** Every key, at every depth, of what would be serialised. */
const keysOf = (value: unknown): string[] => (value && typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]) : []);

describe('a contract without budget:read (docs/35 §4)', () => {
  it('sends the work — supplier, label, lines, last percent — and not one key of money, at any depth', () => {
    const view = subcontractView(FULL, false);
    expect(view).toEqual({ id: 's1', supplierId: 'f1', supplierName: 'Société X', label: 'Bordures PK 2+000 – 4+500', taskIds: ['t1', 't2'], lastStatement: { percent: 40, on: '2026-12-10', byLabel: 'Amel B.' }, version: 3 });
    expect(keysOf(JSON.parse(JSON.stringify(view))).filter((key) => MONEY_KEYS.includes(key))).toEqual([]);
  });

  it('builds from the whitelist: a key added to the full answer stays out until listed', () => {
    const withMore = { ...FULL, marginBp: 1200, lastStatement: { ...FULL.lastStatement, amount: 34_000_000 } } as Required<ISubcontract>;
    const view = subcontractView(withMore, false) as unknown as Record<string, unknown>;
    expect('marginBp' in view).toBe(false);
    expect(view.lastStatement).toEqual({ percent: 40, on: '2026-12-10', byLabel: 'Amel B.' });
  });

  it('keeps the percent: progress, not money', () => {
    expect(subcontractView(FULL, false).lastStatement?.percent).toBe(40);
    expect(subcontractView({ ...FULL, lastStatement: null }, false).lastStatement).toBeNull();
  });

  it('sends a statement without its amount', () => {
    const view = subcontractStatementView(STATEMENT, false);
    expect(view).toEqual({ id: 'st1', percent: 40, on: '2026-12-10', reason: null, byLabel: 'Amel B.' });
    expect('amount' in view).toBe(false);
  });

  it('sends it all with budget:read, as a copy', () => {
    const view = subcontractView(FULL, true);
    expect(view).toEqual(FULL);
    expect(view.taskIds).not.toBe(FULL.taskIds);
    expect(subcontractStatementView(STATEMENT, true)).toEqual(STATEMENT);
  });
});

describe('the money of a contract (docs/35 §3.3, §3.4)', () => {
  it('fixes a statement’s amount once, rounded by roundMinor', () => {
    expect(statementAmount(85_000_000, 40)).toBe(34_000_000);
    expect(statementAmount(1_000_001, 50)).toBe(500_001);
    expect(statementAmount(85_000_000, 0)).toBe(0);
    expect(statementAmount(85_000_000, 100)).toBe(85_000_000);
  });

  it('owes the certified less the retention less the paid — and says paid ahead, never 0', () => {
    expect(subcontractBalance({ amount: 85_000_000, retentionRateBp: 500 }, 34_000_000, 10_000_000)).toEqual({ certified: 34_000_000, retention: 1_700_000, paid: 10_000_000, due: 22_300_000, toCommit: 51_000_000, overpaid: false });
    const ahead = subcontractBalance({ amount: 85_000_000, retentionRateBp: 500 }, 34_000_000, 40_000_000);
    expect(ahead.due).toBe(-7_700_000);
    expect(ahead.overpaid).toBe(true);
  });

  it('is overpaid only past the certified less the retention, to the millime', () => {
    expect(subcontractBalance({ amount: 100_000, retentionRateBp: 1000 }, 50_000, 45_000).overpaid).toBe(false);
    expect(subcontractBalance({ amount: 100_000, retentionRateBp: 1000 }, 50_000, 45_001).overpaid).toBe(true);
  });

  it('with no statement: nothing certified, a payment is paid ahead', () => {
    expect(subcontractBalance({ amount: 85_000_000, retentionRateBp: 0 }, 0, 5_000_000)).toEqual({ certified: 0, retention: 0, paid: 5_000_000, due: -5_000_000, toCommit: 85_000_000, overpaid: true });
  });

  it('rounds the retention by roundMinor', () => {
    expect(subcontractBalance({ amount: 1000, retentionRateBp: 333 }, 1001, 0).retention).toBe(33);
  });
});

describe('the bounds, as the DTO and the CHECK read them', () => {
  it('takes an amount of 1 to the max, whole', () => {
    expect([1, SUBCONTRACT_AMOUNT_MAX].map(isSubcontractAmount)).toEqual([true, true]);
    expect([0, SUBCONTRACT_AMOUNT_MAX + 1, 1.5, Number.NaN, '5'].map(isSubcontractAmount)).toEqual([false, false, false, false, false]);
  });

  it('takes a retention of 0 to 100 %, a percent of 0 to 100, whole', () => {
    expect([0, SUBCONTRACT_RETENTION_MAX_BP].map(isSubcontractRetentionRate)).toEqual([true, true]);
    expect([-1, SUBCONTRACT_RETENTION_MAX_BP + 1, 2.5].map(isSubcontractRetentionRate)).toEqual([false, false, false]);
    expect([0, 100].map(isSubcontractPercent)).toEqual([true, true]);
    expect([-1, 101, 50.5, null].map(isSubcontractPercent)).toEqual([false, false, false, false]);
  });

  it('names each refusal under subcontracts.errors, the shared ones aside', () => {
    const own = Object.entries(SUBCONTRACT_ERRORS).filter(([, code]) => !code.startsWith('form.errors.'));
    expect(own.every(([key, code]) => code === `subcontracts.errors.${key}`)).toBe(true);
    expect(own).toHaveLength(10);
  });
});
