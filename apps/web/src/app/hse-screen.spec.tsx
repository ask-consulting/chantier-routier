import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';

/**
 * The safety page's roll calls (docs/36 §3, §5.7): each asked under hse:report
 * and timesheet:read only — the talk's, moreover, only while its form is open.
 * Without the right, nothing is asked, and each form says why.
 */

type Read = { worksiteId: string | null };
const state = vi.hoisted(() => ({
  held: [] as string[],
  reads: [] as { report: Read; talk: Read }[],
  pending: { report: null as Read | null },
  reportTeam: undefined as unknown,
  talkTeam: undefined as unknown,
  onHolding: undefined as ((open: boolean) => void) | undefined,
}));
vi.mock('@/features/auth', async (actual) => ({
  ...(await actual<object>()),
  usePermission: (permission: string) => state.held.includes(permission),
}));
vi.mock('@/features/team', async (actual) => ({
  ...(await actual<object>()),
  // HseOnSite reads the report's roll call, then the talk's: paired per render.
  useAttendanceDay: (worksiteId: string | null) => {
    if (state.pending.report === null) {
      state.pending.report = { worksiteId };
    } else {
      state.reads.push({ report: state.pending.report, talk: { worksiteId } });
      state.pending.report = null;
    }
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
  HseEvents: ({ team }: { team: unknown }) => {
    state.reportTeam = team;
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
  state.pending.report = null;
  state.reportTeam = undefined;
  state.talkTeam = undefined;
  state.onHolding = undefined;
});

const asked = (which: 'report' | 'talk') => state.reads.map((read) => read[which].worksiteId);

describe('the safety page’s roll calls', () => {
  it('without timesheet:read: neither roll call asked, even the talk’s form open — no team handed over', () => {
    state.held = [Permission.HSE_REPORT];
    renderWithProviders(<HseScreen />);
    act(() => state.onHolding?.(true));
    expect(state.reads.length).toBeGreaterThan(1);
    expect(asked('report').every((id) => id === null)).toBe(true);
    expect(asked('talk').every((id) => id === null)).toBe(true);
    expect(state.reportTeam).toBeNull();
    expect(state.talkTeam).toBeNull();
  });

  it('without hse:report: neither asked, even with timesheet:read', () => {
    state.held = [Permission.TIMESHEET_READ, Permission.HSE_READ];
    renderWithProviders(<HseScreen />);
    expect([...asked('report'), ...asked('talk')].every((id) => id === null)).toBe(true);
  });

  it('with both: today’s for the reports; the talk’s only once its form opens, and no longer once it closes', () => {
    state.held = [Permission.HSE_REPORT, Permission.TIMESHEET_READ];
    renderWithProviders(<HseScreen />);
    expect(asked('report').every((id) => id === 'ws-1')).toBe(true);
    expect(asked('talk').every((id) => id === null)).toBe(true);
    expect(state.reportTeam).toEqual([{ workerId: 'w-1', name: 'Karim' }]);
    // Still unread: said as being read, not as unreadable.
    expect(state.talkTeam).toBeUndefined();

    state.reads = [];
    act(() => state.onHolding?.(true));
    expect(asked('talk').at(-1)).toBe('ws-1');
    expect(state.talkTeam).toEqual([{ workerId: 'w-1', name: 'Karim', present: true }]);

    state.reads = [];
    act(() => state.onHolding?.(false));
    expect(asked('talk').at(-1)).toBeNull();
  });
});
