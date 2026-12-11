import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, grantedPermissions, Permission, UserRole, type IAccessGrant } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { MY_ACCESS_KEY, usePermission } from '@/features/auth';
import { useWorksiteContractAmounts } from './contract.queries';

/**
 * The window back in focus (testeur, #713): react-query reads `/me/access`
 * and every stale query in the same pass. The amounts must not leave with
 * it — the right may be what that reading takes away (a 403 each time).
 * They are read once the rights have answered, and only if they still hold.
 */
vi.mock('@/features/auth/model/session-provider', () => ({
  useSession: () => ({ user: { id: 'u', role: UserRole.SITE_MANAGER } }),
}));

const AMOUNTS = '/worksites/ws-1/contract/amounts';
let api: MockAdapter;
let grant: IAccessGrant;
/** Each request as it leaves, in order. */
let sent: string[];

beforeEach(() => {
  sent = [];
  grant = baseGrant(UserRole.SITE_MANAGER, 'all');
  api = new MockAdapter(apiClient);
  api.onGet('/me/access').reply(() => {
    sent.push('access');
    return [200, { ...grant, permissions: grantedPermissions(grant) }];
  });
  api.onGet(AMOUNTS).reply(() => {
    sent.push('amounts');
    return grantedPermissions(grant).includes(Permission.BUDGET_READ) ? [200, { amountExclTax: 1 }] : [403, { statusCode: 403, message: 'Forbidden' }];
  });
});
afterEach(() => {
  api.restore();
  cleanup();
  focusManager.setFocused(undefined);
});

function Amounts() {
  const amounts = useWorksiteContractAmounts('ws-1', true);
  return <p>{amounts.data ? 'amounts' : 'none'}</p>;
}
/** As the screens do: the card only under budget:read on the worksite. */
function Screen() {
  return usePermission(Permission.BUDGET_READ, 'ws-1') ? <Amounts /> : <p>gone</p>;
}

async function opened() {
  const view = renderWithProviders(<Screen />);
  expect(await screen.findByText('amounts')).toBeTruthy();
  // The rights as they are a minute later: stale, so a focus back reads them again.
  for (const query of view.queryClient.getQueryCache().findAll({ queryKey: MY_ACCESS_KEY })) {
    view.queryClient.setQueryData(query.queryKey, query.state.data, { updatedAt: 0 });
  }
  sent = [];
  return view;
}

async function focusBack() {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

describe('the market amounts on a focus back', () => {
  it('budget:read taken away meanwhile: the rights are read, the amounts never asked — no 403', async () => {
    await opened();
    grant = baseGrant(UserRole.FOREMAN, 'all');
    await focusBack();
    expect(await screen.findByText('gone')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toEqual(['access']);
  });

  it('budget:read still held: the amounts read again, after the rights answered — never alongside', async () => {
    await opened();
    // The rights' answer held back: nothing else may leave meanwhile.
    let answer: (() => void) | null = null;
    api.onGet('/me/access').reply(() => {
      sent.push('access');
      return new Promise((resolve) => {
        answer = () => resolve([200, { ...grant, permissions: grantedPermissions(grant) }]);
      });
    });
    await focusBack();
    await waitFor(() => expect(sent).toEqual(['access']));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toEqual(['access']);
    await act(async () => answer!());
    await waitFor(() => expect(sent).toEqual(['access', 'amounts']));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sent).toEqual(['access', 'amounts']);
  });
});
