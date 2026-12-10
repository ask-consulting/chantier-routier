import { describe, expect, it } from 'vitest';
import { MY_REIMBURSEMENTS_LIMITS } from '../index';

describe('my reimbursements, as the person reads them', () => {
  it('bounds the lists in one place, for the API to apply', () => {
    expect(MY_REIMBURSEMENTS_LIMITS).toEqual({ expensesDays: 90, expensesMax: 200, reimbursementsMax: 50 });
  });
});
