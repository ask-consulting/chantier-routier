import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission } from '@chantia/shared';
import { subcontractKeys } from '../api/subcontract.api';
import { ForgetContracts } from './forget-contracts';

/** What was read of the contracts goes with the right it was read under, at once. */
const rights = vi.hoisted(() => ({ reads: true, money: true, settled: true }));
vi.mock('@/features/auth', () => ({
  useAccessSettled: () => rights.settled,
  usePermission: (permission: Permission) => (permission === Permission.PURCHASE_READ ? rights.reads : permission === Permission.BUDGET_READ && rights.money),
}));

const LIST = subcontractKeys.forWorksite('w');
const STATED = subcontractKeys.statements('c');
const AMENDED = subcontractKeys.amendments('c');
const OPEN = subcontractKeys.statements('without-sums');
const read = vi.fn<() => Promise<unknown>>();

let client: QueryClient;
function Shown() {
  const list = useQuery({ queryKey: LIST, queryFn: read, staleTime: Infinity });
  return <p>{list.data ? JSON.stringify(list.data) : 'nothing'}</p>;
}
const page = () => (
  <QueryClientProvider client={client}>
    <ForgetContracts worksiteId="w" />
    {rights.reads && <Shown />}
  </QueryClientProvider>
);

beforeEach(() => {
  Object.assign(rights, { reads: true, money: true, settled: true });
  client = new QueryClient();
  client.setQueryData(LIST, [{ id: 'c', amount: 5 }]);
  client.setQueryData(STATED, [{ id: 's', percent: 10, amount: 5 }]);
  client.setQueryData(AMENDED, [{ id: 'a', previousAmount: 4, amount: 5 }]);
  client.setQueryData(OPEN, [{ id: 's', percent: 10 }]);
  client.setQueryData(['suppliers', 'options'], [{ id: 's' }]);
  read.mockReset().mockReturnValue(new Promise(() => undefined));
});
afterEach(cleanup);
const kept = () => [LIST, STATED, AMENDED, OPEN].map((key) => client.getQueryData(key) !== undefined);

describe('ForgetContracts', () => {
  it('both rights held, or not read yet: nothing goes', () => {
    const view = render(page());
    expect(kept()).toEqual([true, true, true, true]);
    Object.assign(rights, { reads: false, money: false, settled: false });
    view.rerender(page());
    expect(kept()).toEqual([true, true, true, true]);
  });

  it('purchase:read gone: the contracts, their statements and amendments go — nothing else', async () => {
    const view = render(page());
    rights.reads = false;
    view.rerender(page());
    await waitFor(() => expect(kept()).toEqual([false, false, false, false]));
    expect(client.getQueryData(['suppliers', 'options'])).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
  });

  it('budget:read gone: no sum stays on screen nor in memory, even before the list is read again', async () => {
    const view = render(page());
    expect(screen.getByText(/"amount":5/)).toBeTruthy();
    rights.money = false;
    view.rerender(page());
    await waitFor(() => expect(screen.getByText('nothing')).toBeTruthy());
    expect(kept()).toEqual([false, false, false, true]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('never held budget:read: what holds no sum is not read again', () => {
    client.setQueryData(LIST, [{ id: 'c' }]);
    rights.money = false;
    render(page());
    expect(kept()[0]).toBe(true);
    expect(read).not.toHaveBeenCalled();
  });
});
