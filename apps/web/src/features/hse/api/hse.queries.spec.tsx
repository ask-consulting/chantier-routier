import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { hseKeys, useHseEvents, useHseTeam, useSafetyTalks } from './hse.queries';

let api: MockAdapter;
let queries: QueryClient;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  api.restore();
  queries.clear();
});
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries}>{children}</QueryClientProvider>;

describe('hse:read taken back, hse:report kept', () => {
  const BOTH = { reports: true, reads: true };
  const OWN = { reports: true, reads: false };

  it.each([
    ['the reports', '/worksites/ws-1/hse-events', [{ id: 'e-1', victims: [{ name: 'Karim Benali' }] }], useHseEvents],
    ['the talks', '/worksites/ws-1/safety-talks?limit=50', { items: [{ id: 't-1', participants: [{ name: 'Karim Benali' }] }], nextCursor: null }, useSafetyTalks],
  ] as const)('%s: not one render gives back what was read under it', async (_what, url, body, useList) => {
    api.onGet(url).replyOnce(200, body);
    const underOwn: string[] = [];
    const { result, rerender } = renderHook(
      (rights: typeof BOTH) => {
        const list = useList('ws-1', rights);
        if (!rights.reads) {
          underOwn.push(JSON.stringify(list.data ?? null));
        }
        return list;
      },
      { wrapper, initialProps: BOTH },
    );
    await waitFor(() => expect(JSON.stringify(result.current.data)).toContain('Karim Benali'));
    api.onGet(url).reply(() => new Promise(() => undefined));
    rerender(OWN);
    await act(async () => undefined);
    expect(underOwn.length).toBeGreaterThan(0);
    expect(underOwn.join()).not.toContain('Karim');
  });

  it('the team an open form offers, read under hse:report, is left in place', async () => {
    api.onGet('/worksites/ws-1/hse-events').reply(200, []);
    api.onGet('/worksites/ws-1/hse-events/team?date=2026-12-12').reply(200, [{ workerId: 'w-1', name: 'Sami' }]);
    const { rerender } = renderHook(
      (rights: typeof BOTH) => {
        useHseEvents('ws-1', rights);
        useHseTeam('ws-1', '2026-12-12', true);
      },
      { wrapper, initialProps: BOTH },
    );
    const team = () => queries.getQueryData(hseKeys.team('ws-1', '2026-12-12'));
    await waitFor(() => expect(team()).toBeTruthy());
    rerender(OWN);
    expect(team()).toBeTruthy();
  });
});
