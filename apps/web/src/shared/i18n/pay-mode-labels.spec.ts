import { describe, expect, it } from 'vitest';
import { PayMode } from '@chantia/shared';
import ar from '../../../messages/ar.json';
import fr from '../../../messages/fr.json';

/**
 * Every pay mode named wherever a screen names one — the assignment's choice,
 * the member's rate, the statement's line — in both languages. `month` is
 * listed ahead of the contract (docs/21, « Mode de paie »): a line paid by
 * the month must never meet a missing key.
 */
const MODES = [...new Set<string>([...Object.values(PayMode), 'month'])];

describe('the pay modes’ names', () => {
  it.each([
    ['fr', fr],
    ['ar', ar],
  ] as const)('%s: each mode has its name in the three places', (_locale, messages) => {
    for (const labels of [messages.myWorksites.pay, messages.member.per, messages.payroll.modes] as Record<string, string>[]) {
      for (const mode of MODES) {
        expect(labels[mode]?.trim(), mode).toBeTruthy();
      }
    }
  });

  it('the right to validate the month’s pay has its name in both languages', () => {
    expect(fr.access.permission.payroll_validate).toBeTruthy();
    expect(ar.access.permission.payroll_validate).toBeTruthy();
  });
});
