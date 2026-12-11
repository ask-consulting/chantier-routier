import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';

/**
 * The safety page's roll call (docs/36 §3, §5.7): the talk's only, asked under
 * hse:report and timesheet:read while its form is open. The report never reads
 * it — its victims come from `…/hse-events/team`, under hse:report alone.
 */

const state = vi.hoisted(() => ({
  held: [] as string[],
  reads: [] as (string | null)[],
  talkTeam: undefined as unknown,
  reportProps: undefined as Record<string, unknown> | undefined,
  onHolding: undefined as ((open: boolean) => void) | undefined,
}));
vi.mock('@/features/auth', async (actual) => ({
  ...(await actual<object>()),
  usePermission: (permission: string) => state.held.includes(permission),
}));
vi.mock('@/features/team', async (actual) => ({
  ...(await actual<object>()),
  useAttendanceDay: (worksiteId: string | null) => {
    state.reads.push(worksiteId);
    return worksiteId === null
      ? { isSuccess: false, isError: false }
      : { isSuccess: true, isError: false, data: { entries: [{ workerId: 'w-1', workerName: 'Karim', present: true }] } };
  },
}));
vi.mock('@/features/my-worksites', async (actual) => ({
  ...(await actual<object>()),
  CurrentWorksite: ({ children }: { children: (worksite: { id: string; name: string }) => React.ReactNode }) => children({ id: 'ws-1', name: 'RN7' }),
}));
vi.mock('@/features/hse', async (actual) => ({
  ...(await actual<object>()),
  HseEvents: (props: Record<string, unknown>) => {
    state.reportProps = props;
    return null;
  },
  SafetyTalks: ({ team, onHolding }: { team: unknown; onHolding?: (open: boolean) => void }) => {
    state.talkTeam = team;
    state.onHolding = onHolding;
    return null;
  },
}));
import { HseScreen } from './worksite-screens';

afterEach(() => {
  cleanup();
  state.reads = [];
  state.talkTeam = undefined;
  state.reportProps = undefined;
  state.onHolding = undefined;
});

describe('the safety page’s roll call', () => {
  it('the reports get no team from the page: they read their own route', () => {
    state.held = [Permission.HSE_REPORT, Permission.TIMESHEET_READ];
    renderWithProviders(<HseScreen />);
    expect(state.reportProps).toEqual({ worksiteId: 'ws-1' });
  });

  it('without timesheet:read: no roll call asked, even the talk’s form open — the talk says why', () => {
    state.held = [Permission.HSE_REPORT];
    renderWithProviders(<HseScreen />);
    act(() => state.onHolding?.(true));
    expect(state.reads.length).toBeGreaterThan(0);
    expect(state.reads.every((id) => id === null)).toBe(true);
    expect(state.talkTeam).toBeNull();
  });

  it('without hse:report: none asked, even with timesheet:read', () => {
    state.held = [Permission.TIMESHEET_READ, Permission.HSE_READ];
    renderWithProviders(<HseScreen />);
    act(() => state.onHolding?.(true));
    expect(state.reads.every((id) => id === null)).toBe(true);
  });

  it('with both: none on opening the page; the talk’s once its form opens, and no longer once it closes', () => {
    state.held = [Permission.HSE_REPORT, Permission.TIMESHEET_READ];
    renderWithProviders(<HseScreen />);
    expect(state.reads.every((id) => id === null)).toBe(true);
    // Still unread: said as being read, not as unreadable.
    expect(state.talkTeam).toBeUndefined();

    state.reads = [];
    act(() => state.onHolding?.(true));
    expect(state.reads.at(-1)).toBe('ws-1');
    expect(state.talkTeam).toEqual([{ workerId: 'w-1', name: 'Karim', present: true }]);

    state.reads = [];
    act(() => state.onHolding?.(false));
    expect(state.reads.at(-1)).toBeNull();
  });
});
