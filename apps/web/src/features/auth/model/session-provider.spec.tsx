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
  enterDemo: vi.fn(),
}));
vi.mock('../api/auth.api', () => authApi);
const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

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

  it('stops what was under way as soon as the switch is asked, before the API answers — a refusal leaves a fresh signal', async () => {
    let answer!: (value: unknown) => void;
    authApi.switchAccount
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = () => reject(new ApiError(404, 'not yours')); }));
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));
    const before = session!.sessionSignal();

    let switching!: Promise<void>;
    act(() => {
      switching = session!.switchAccount('x');
    });
    // The API has not answered yet: the work of this account already stopped.
    expect(before.aborted).toBe(true);

    answer(undefined);
    await expect(act(() => switching)).rejects.toBeInstanceOf(ApiError);
    expect(session!.sessionSignal().aborted).toBe(false);
    expect(assign).not.toHaveBeenCalled();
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

  it('signs out without renewing anything, however long the tab slept — the cookie names the session', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));
    authApi.refreshSession.mockClear();
    authApi.signOut.mockResolvedValue(undefined);

    vi.setSystemTime(Date.now() + 60 * 60_000);
    await act(() => session!.signOut());

    expect(authApi.refreshSession).not.toHaveBeenCalled();
    expect(authApi.signOut).toHaveBeenCalledTimes(1);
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
});

describe('opening a session (fewer calls when it starts)', () => {
  it('signs in and goes on without a reload: the first page is not renewed again', async () => {
    authApi.refreshSession.mockRejectedValue(new ApiError(401, 'none'));
    authApi.signIn.mockResolvedValue(SESSION);
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );
    await waitFor(() => expect(session?.loading).toBe(false));
    const renewals = authApi.refreshSession.mock.calls.length;

    await act(() => session!.signIn('a@b.tn', 'secret'));

    expect(session?.user).toEqual(SESSION.user);
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(router.refresh).toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(authApi.refreshSession).toHaveBeenCalledTimes(renewals);
  });

  it('keeps a session opened while the page’s first check was still on its way', async () => {
    let refuse!: () => void;
    authApi.refreshSession.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = () => reject(new ApiError(401, 'none')); }));
    authApi.enterDemo.mockResolvedValue(SESSION);
    render(
      <SessionProvider>
        <Probe />
      </SessionProvider>,
    );

    await act(() => session!.enterDemo());
    await act(async () => refuse());

    expect(session?.user).toEqual(SESSION.user);
  });
});
