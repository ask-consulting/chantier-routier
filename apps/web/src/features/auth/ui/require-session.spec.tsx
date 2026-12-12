import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { SLOW_AFTER_MS } from '@/shared/api/session-call';
import { RETRY_AFTER_LIMIT_MS, RETRY_AFTER_MS, RETRY_GAP_MS, SessionProvider } from '../model/session-provider';
import { RequireSession } from './require-session';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const SESSION = { accessToken: 'access-1', expiresIn: 300, user: { id: 'u-1' }, currency: 'TND' };
const SILENT = 'Le serveur ne répond pas. On réessaie : cette page s’ouvrira dès qu’il répondra.';
const SLOW = 'Le serveur met du temps à répondre. Attendez un moment, sans fermer la page.';
let auth: MockAdapter;
const sent = () => auth.history.post.length;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = () => screen.queryByRole('button', { name: 'Réessayer' }) as HTMLButtonElement | null;

/** A page loaded under the real session provider: only the HTTP client answers for the server. */
const load = () =>
  renderWithProviders(
    <SessionProvider>
      <RequireSession>
        <p>the page asked for</p>
      </RequireSession>
    </SessionProvider>,
  );
const down = (status: number | null) => {
  const renewal = auth.onPost('refresh');
  return status === null ? renewal.networkError() : renewal.reply(status, {});
};
const back = () => auth.onPost('refresh').reply(200, SESSION);

beforeEach(() => {
  replace.mockClear();
  // No random lateness: the waits are exact.
  vi.spyOn(Math, 'random').mockReturnValue(0);
  auth = new MockAdapter(authClient);
});
afterEach(() => {
  cleanup();
  auth.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a page loaded while the server does not answer', () => {
  it.each([
    ['no network', null],
    ['the server down', 503],
    ['a fault', 500],
    ['an answer too late', 408],
  ])('%s: says so at its own address, and opens by itself when it answers', async (_, status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    down(status);
    load();
    expect(await screen.findByText(SILENT)).toBeTruthy();
    await wait(RETRY_AFTER_MS[0]);
    expect(sent()).toBe(2);
    expect(screen.getByText(SILENT)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();

    back();
    await wait(RETRY_AFTER_MS[1]);
    expect(screen.getByText('the page asked for')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();

    // Answered: no longer asked.
    const asked = sent();
    await wait(RETRY_AFTER_MS[3] * 2);
    expect(sent()).toBe(asked);
  });

  it('asks less and less often, and never the same for every tab', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    down(503);
    load();
    await screen.findByText(SILENT);
    for (const [index, after] of [...RETRY_AFTER_MS, RETRY_AFTER_MS[3]].entries()) {
      await wait(after - 1_000);
      expect(sent()).toBe(index + 1);
      await wait(1_000);
      expect(sent()).toBe(index + 2);
    }
    vi.mocked(Math.random).mockReturnValue(0.9);
    await wait(RETRY_AFTER_MS[3]);
    const before = sent();
    await wait(RETRY_AFTER_MS[3]);
    expect(sent()).toBe(before);
    await wait(RETRY_AFTER_MS[3] * 0.2);
    expect(sent()).toBe(before + 1);
  });

  it('past the limit of the API, waits much longer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    down(429);
    load();
    await screen.findByText(SILENT);
    await wait(RETRY_AFTER_LIMIT_MS - 1_000);
    expect(sent()).toBe(1);
    await wait(1_000);
    expect(sent()).toBe(2);
  });

  it('an answer after 30 s opens the page: said slow meanwhile, one call sent, nothing to press', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    auth.onPost('refresh').reply(() => new Promise((resolve) => setTimeout(() => resolve([200, SESSION]), 30_000)));
    load();
    await wait(SLOW_AFTER_MS - 1_000);
    expect(screen.queryByText(SLOW)).toBeNull();
    await wait(1_000);
    expect(screen.getByText(SLOW)).toBeTruthy();
    expect(button()).toBeNull();
    await act(async () => void window.dispatchEvent(new Event('online')));
    await wait(30_000 - SLOW_AFTER_MS);
    expect(await screen.findByText('the page asked for')).toBeTruthy();
    expect(sent()).toBe(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it('slow, then no answer: the wait for the next try counts from the end of that call', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    auth.onPost('refresh').reply(() => new Promise((resolve) => setTimeout(() => resolve([504, {}]), 40_000)));
    load();
    await wait(39_000);
    expect(sent()).toBe(1);
    await wait(1_000);
    expect(await screen.findByText(SILENT)).toBeTruthy();
    await wait(RETRY_AFTER_MS[0] - 1_000);
    expect(sent()).toBe(1);
    await wait(1_000);
    expect(sent()).toBe(2);
    // Being asked again: nothing to press either.
    expect(button()?.disabled).toBe(true);
  });

  it('« Réessayer » asks at once, and so does the network coming back — never in a burst', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    down(null);
    load();
    await screen.findByText(SILENT);
    await wait(RETRY_GAP_MS);
    fireEvent.click(button()!);
    await wait(0);
    expect(sent()).toBe(2);

    // Pressed again and again, and a network that comes and goes: one more try, a little later.
    for (let press = 0; press < 5; press += 1) {
      fireEvent.click(button()!);
      act(() => void window.dispatchEvent(new Event('online')));
      await wait(100);
    }
    expect(sent()).toBe(2);
    back();
    await wait(RETRY_GAP_MS);
    expect(screen.getByText('the page asked for')).toBeTruthy();
    expect(sent()).toBe(3);
    expect(replace).not.toHaveBeenCalled();
  });

  it('someone already on the page: an outage later leaves it as it is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    back();
    load();
    expect(await screen.findByText('the page asked for')).toBeTruthy();
    down(503);
    const asked = auth.history.post.length;
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000 + RETRY_AFTER_MS[3]));
    expect(auth.history.post).toHaveLength(asked + 1);
    expect(screen.getByText('the page asked for')).toBeTruthy();
    expect(screen.queryByText(SILENT)).toBeNull();
  });

  it('no session after all: to the sign-in page', async () => {
    down(503);
    load();
    await screen.findByText(SILENT);
    down(401);
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'));
    expect(screen.queryByText(SILENT)).toBeNull();
  });
});
