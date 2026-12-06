import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/api/http-client', () => ({
  apiFetch: vi.fn(),
  authFetch: vi.fn(async () => ({})),
}));

import { authFetch } from '@/shared/api/http-client';
import { refreshSession, signOut, switchAccount } from './auth.api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the calls that present the refresh cookie', () => {
  it('each go under the one lock shared by every tab', async () => {
    const request = vi.fn((_name: string, _options: unknown, work: () => Promise<unknown>) => work());
    vi.stubGlobal('navigator', { locks: { request } });

    await refreshSession();
    await switchAccount('account-2');
    await signOut();

    // The sign-out needs no access token: the refresh cookie names the session.
    expect(authFetch).toHaveBeenLastCalledWith('logout', undefined, expect.not.objectContaining({ withAccess: true }));
    expect(request.mock.calls.map(([name]) => name)).toEqual([
      'chantia:session-refresh-token',
      'chantia:session-refresh-token',
      'chantia:session-refresh-token',
    ]);
  });
});
