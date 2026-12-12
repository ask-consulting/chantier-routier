import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/api/http-client', () => ({
  apiFetch: vi.fn(),
  authFetch: vi.fn(async () => ({})),
}));

import { authFetch } from '@/shared/api/http-client';
import { acceptInvitation, acceptInvitationWithExistingAccount, enterDemo, refreshSession, signIn, signOut, switchAccount } from './auth.api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(authFetch).mockReset();
  vi.mocked(authFetch).mockImplementation(async () => ({}));
});

/** A Web Locks stand-in, shared by every tab as the browser's is: one holder at a time, the others queued in order. */
function sharedLocks() {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    request: vi.fn((_name: string, _options: unknown, work: () => Promise<unknown>) => {
      const run = queue.then(() => work(), () => work());
      queue = run.catch(() => undefined);
      return run;
    }),
  };
}

/**
 * The refresh cookie the tabs share, and an API that rotates it: a token
 * presented once more is refused, as the API does past its grace.
 */
function rotatingServer() {
  const presented: string[] = [];
  let cookie = 'refresh-1';
  let turn = 1;
  vi.mocked(authFetch).mockImplementation(async () => {
    const token = cookie;
    presented.push(token);
    // The round trip: long enough for another tab to start meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (token !== `refresh-${turn}`) {
      throw new Error('401: token used twice');
    }
    turn += 1;
    cookie = `refresh-${turn}`;
    return { accessToken: `access-${turn}` };
  });
  return presented;
}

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

  it('opening a session takes the lock too: it replaces the cookie the others present', async () => {
    const request = vi.fn((_name: string, _options: unknown, work: () => Promise<unknown>) => work());
    vi.stubGlobal('navigator', { locks: { request } });

    await signIn('a@b.test', 'x');
    await enterDemo();
    await acceptInvitation('t', '123456', 'x', { firstName: 'A', lastName: 'B' });
    await acceptInvitationWithExistingAccount('t', '123456', 'a@b.test', 'x');

    expect(request).toHaveBeenCalledTimes(4);
    expect(authFetch).toHaveBeenCalledTimes(4);
  });

  it('lets two tabs renew one after the other: the second presents the token the first was given', async () => {
    vi.stubGlobal('navigator', { locks: sharedLocks() });
    const presented = rotatingServer();

    // Two tabs, each with its own session: nothing shared but the lock and the cookie.
    const [first, second] = await Promise.all([refreshSession(), refreshSession()]);

    expect(presented).toEqual(['refresh-1', 'refresh-2']);
    expect([first.accessToken, second.accessToken]).toEqual(['access-2', 'access-3']);
  });

  it('without the lock, the two tabs present the same token — the second is refused (what the lock is for)', async () => {
    vi.stubGlobal('navigator', {});
    const presented = rotatingServer();

    const answers = await Promise.allSettled([refreshSession(), refreshSession()]);

    expect(presented).toEqual(['refresh-1', 'refresh-1']);
    expect(answers.map((answer) => answer.status)).toEqual(['fulfilled', 'rejected']);
  });
});
