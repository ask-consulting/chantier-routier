import { describe, expect, it } from 'vitest';
import { Permission } from '@chantia/shared';
import { SETTINGS } from './settings-shell';

describe('Paramètres', () => {
  it('shows the pay under payroll:read — budget:read on every worksite does not open it (docs/21)', () => {
    const entry = SETTINGS.flatMap((group) => group.entries).find((e) => e.href === '/settings/payroll');
    expect(entry?.permission).toBe(Permission.PAYROLL_READ);
  });
});
