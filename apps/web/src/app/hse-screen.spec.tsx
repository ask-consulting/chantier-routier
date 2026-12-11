import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { renderWithProviders } from '@/test/render';

/**
 * The safety page's roll calls (docs/36 §3): the talk's is asked under
 * timesheet:read only — without it, nothing is asked, and the form says why.
 */

const state = vi.hoisted(() => ({ held: [] as string[], asked: [] as (string | null)[], talkTeam: undefined as unknown }));
vi.mock('@/features/auth', async (actual) => ({
  ...(await actual<object>()),
  usePermission: (permission: string) => state.held.includes(permission),
}));
vi.mock('@/features/team', async (actual) => ({
  ...(await actual<object>()),
  useAttendanceDay: (worksiteId: string | null) => {
    state.asked.push(worksiteId);
    return { isSuccess: worksiteId !== null, data: { entries: [{ workerId: 'w-1', workerName: 'Karim', present: true }] } };
  },
}));
vi.mock('@/features/my-worksites', async (actual) => ({
  ...(await actual<object>()),
  CurrentWorksite: ({ children }: { children: (worksite: { id: string; name: string }) => React.ReactNode }) => children({ id: 'ws-1', name: 'RN7' }),
}));
vi.mock('@/features/hse', async (actual) => ({
  ...(await actual<object>()),
  HseEvents: () => null,
  SafetyTalks: ({ team }: { team: unknown }) => {
    state.talkTeam = team;
    return null;
  },
}));
import { HseScreen } from './worksite-screens';

afterEach(() => {
  cleanup();
  state.asked = [];
  state.talkTeam = undefined;
});

describe('the safety page’s roll calls', () => {
  it('without timesheet:read: the talk’s roll call never asked, no team handed over', () => {
    state.held = [Permission.HSE_REPORT];
    renderWithProviders(<HseScreen />);
    // Each render reads the report's roll call, then the talk's: the talk's always null — nothing asked.
    const talks = state.asked.filter((_, index) => index % 2 === 1);
    expect(talks.length).toBeGreaterThan(0);
    expect(talks.every((id) => id === null)).toBe(true);
    expect(state.talkTeam).toBeNull();
  });

  it('with it: the chosen day’s roll call asked, its present marked', () => {
    state.held = [Permission.HSE_REPORT, Permission.TIMESHEET_READ];
    renderWithProviders(<HseScreen />);
    expect(state.asked.filter((_, index) => index % 2 === 1).every((id) => id === 'ws-1')).toBe(true);
    expect(state.talkTeam).toEqual([{ workerId: 'w-1', name: 'Karim', present: true }]);
  });
});
