import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { ApiError, apiClient } from '@/shared/api/http-client';
import { SessionProvider, useSession } from './session-provider';

const authApi = vi.hoisted(() => ({
  refreshSession: vi.fn(),
  switchAccount: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  acceptInvitation: vi.fn(),
  acceptInvitationWithExistingAccount: vi.fn(),
}));
vi.mock('../api/auth.api', () => authApi);

const SESSION = { accessToken: 'access', expiresIn: 300, user: { id: 'a' }, currency: 'TND' };
const assign = vi.fn();

let session: ReturnType<typeof useSession> | null = null;
function Probe() {
  session = useSession();
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  authApi.refreshSession.mockResolvedValue(SESSION);
  vi.stubGlobal('location', { ...window.location, assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('switching company (PR 2b)', () => {
  it('renews an access token that ran out once, then switches — and starts the page again', async () => {
    authApi.switchAccount
      .mockRejectedValueOnce(new ApiError(401, 'expired'))
      .mockResolvedValueOnce({ ...SESSION, user: { id: 'b' } });
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));

    await act(() => session!.switchAccount('b'));

    expect(authApi.switchAccount).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('does not retry anything but a 401, and only once', async () => {
    authApi.switchAccount.mockRejectedValue(new ApiError(404, 'not yours'));
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));

    await expect(act(() => session!.switchAccount('x'))).rejects.toBeInstanceOf(ApiError);
    expect(authApi.switchAccount).toHaveBeenCalledTimes(1);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('signing out', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renews first an access token that ran out while the tab slept, then signs out — so that the API knows the session', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const order: string[] = [];
    authApi.refreshSession.mockImplementation(async () => {
      order.push('refresh');
      return SESSION;
    });
    authApi.signOut.mockImplementation(async () => {
      order.push('logout');
    });
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));
    order.length = 0;

    // Six minutes later: the five-minute access token is gone.
    vi.setSystemTime(Date.now() + 6 * 60_000);
    await act(() => session!.signOut());

    expect(order).toEqual(['refresh', 'logout']);
    expect(assign).toHaveBeenCalledWith('/login');
  });

  it('ends an expired session here without navigating — the guard of the page sends to /login, with no notice', async () => {
    const api = new MockAdapter(apiClient);
    try {
      render(
        <SessionProvider>
          <Probe />
        </SessionProvider>,
      );
      await waitFor(() => expect(session?.user).not.toBeNull());

      // A request meets a 401, and the renewal it asks for is refused: the session is over.
      api.onGet('/me/access').reply(401, {});
      authApi.refreshSession.mockRejectedValueOnce(new ApiError(401, 'over'));
      await act(async () => {
        await apiClient.get('/me/access').catch(() => undefined);
      });

      await waitFor(() => expect(session?.user).toBeNull());
      expect(assign).not.toHaveBeenCalled();
      expect(authApi.signOut).not.toHaveBeenCalled();
    } finally {
      api.restore();
    }
  });

  it('signs out at once with a token still fresh — and ends signed out even when the renewal is refused', async () => {
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));
    authApi.refreshSession.mockClear();

    await act(() => session!.signOut());
    expect(authApi.refreshSession).not.toHaveBeenCalled();
    expect(authApi.signOut).toHaveBeenCalledTimes(1);

    // Ran out, and the session already ended at the API: signed out all the same.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 6 * 60_000);
    authApi.refreshSession.mockRejectedValueOnce(new ApiError(401, 'over'));
    await act(() => session!.signOut());
    expect(authApi.signOut).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenLastCalledWith('/login');
  });
});
