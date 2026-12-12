import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const rights = vi.hoisted(() => ({ held: [] as string[], outside: false }));
vi.mock('@/features/auth', () => ({
  usePermissions: () => rights.held,
  useOutsideParty: () => rights.outside,
  Can: ({ permission, children }: { permission: string | readonly string[]; children: React.ReactNode }) =>
    (Array.isArray(permission) ? permission : [permission]).every((one) => rights.held.includes(one)) ? <>{children}</> : null,
}));
import { NAV, NavGate } from './nav';

afterEach(() => {
  cleanup();
  rights.held = [];
  rights.outside = false;
});

describe('the worksite’s sections', () => {
  it('has no safety entry while HSE_READY is closed', () => {
    expect(NAV.map((entry) => entry.href)).not.toContain('/hse');
  });

  it('has no equipment log entry while EQUIPMENT_LOGS_READY is closed', () => {
    expect(NAV.map((entry) => entry.href)).not.toContain('/equipment-logs');
  });

  it('shows an entry with any one of its permissions, and hides it with none', () => {
    const entry = { href: '/hse', anyPermission: ['hse:report', 'hse:read'] } as unknown as Parameters<typeof NavGate>[0]['entry'];
    for (const held of [['hse:report'], ['hse:read'], ['hse:read', 'hse:report']]) {
      rights.held = held;
      const view = render(<NavGate entry={entry}>shown</NavGate>);
      expect(screen.getByText('shown')).toBeTruthy();
      view.unmount();
    }
    rights.held = ['worksite:read', 'hse:manage'];
    render(<NavGate entry={entry}>shown</NavGate>);
    expect(screen.queryByText('shown')).toBeNull();
  });

  it('hides the company’s own pages from an outside party, whatever its profile', () => {
    const entry = NAV.find(({ href }) => href === '/materials')!;
    rights.held = ['material:read'];
    const view = render(<NavGate entry={entry}>shown</NavGate>);
    expect(screen.getByText('shown')).toBeTruthy();
    view.unmount();
    rights.outside = true;
    render(<NavGate entry={entry}>shown</NavGate>);
    expect(screen.queryByText('shown')).toBeNull();
  });

  it('still asks every permission of an entry that lists them', () => {
    const entry = { href: '/linear', permission: ['worksite:read', 'contract:read'] } as unknown as Parameters<typeof NavGate>[0]['entry'];
    rights.held = ['worksite:read'];
    const view = render(<NavGate entry={entry}>shown</NavGate>);
    expect(screen.queryByText('shown')).toBeNull();
    view.unmount();
    rights.held = ['worksite:read', 'contract:read'];
    render(<NavGate entry={entry}>shown</NavGate>);
    expect(screen.getByText('shown')).toBeTruthy();
  });
});
