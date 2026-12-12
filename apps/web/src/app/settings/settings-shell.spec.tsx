import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';
import { SETTINGS, SettingsShell } from './settings-shell';

let pathname = '/settings';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/features/auth', () => ({ Can: () => null }));
vi.mock('@/features/organization', () => ({ StorageNotice: () => <p>espace presque plein</p> }));
afterEach(cleanup);

describe('Paramètres', () => {
  it('shows the pay under payroll:read — budget:read on every worksite does not open it (docs/21)', () => {
    const entry = SETTINGS.flatMap((group) => group.entries).find((e) => e.href === '/settings/payroll');
    expect(entry?.permission).toBe(Permission.PAYROLL_READ);
  });

  it.each([
    ['/settings', 1],
    ['/settings/users', 1],
    // The figures are on that page: said once.
    ['/settings/organization', 0],
  ])('says the space runs out, but not twice: %s', (at, times) => {
    pathname = at;
    renderWithProviders(<SettingsShell>la page</SettingsShell>);
    expect(screen.queryAllByText('espace presque plein')).toHaveLength(times);
  });
});
