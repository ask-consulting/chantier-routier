import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { attendanceKeys } from './team.keys';
import { useAttendanceDay } from './team.queries';

/** A day's roll call read for another screen is kept apart, and only briefly (security, #635). */

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  api.onGet(/\/attendance/).reply(200, { date: '2026-12-11', entries: [] });
});
afterEach(() => api.restore());

const wrapper = (client: QueryClient) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

describe('useAttendanceDay', () => {
  it('reads a brief copy under the day, dropped a minute after its screen — the roll call itself keeps the default', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const brief = renderHook(() => useAttendanceDay('ws-1', '2026-12-11', { brief: true }), { wrapper: wrapper(client) });
    const full = renderHook(() => useAttendanceDay('ws-1', '2026-12-11'), { wrapper: wrapper(client) });
    await waitFor(() => expect(brief.result.current.isSuccess && full.result.current.isSuccess).toBe(true));

    const day = attendanceKeys.day('ws-1', '2026-12-11');
    const briefQuery = client.getQueryCache().find({ queryKey: [...day, 'brief'], exact: true });
    const fullQuery = client.getQueryCache().find({ queryKey: day, exact: true });
    expect(briefQuery?.gcTime).toBe(60_000);
    expect(fullQuery?.gcTime).toBe(5 * 60_000);
    // Under the day: the day's invalidation reaches it.
    const before = api.history.get.length;
    await client.invalidateQueries({ queryKey: day });
    expect(api.history.get.length).toBe(before + 2);
  });
});
