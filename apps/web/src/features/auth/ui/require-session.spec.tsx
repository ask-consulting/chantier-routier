import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { RETRY_EVERY_MS, SessionProvider } from '../model/session-provider';
import { RequireSession } from './require-session';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const SESSION = { accessToken: 'access-1', expiresIn: 300, user: { id: 'u-1' }, currency: 'TND' };
const SILENT = 'Le serveur ne répond pas. On réessaie : cette page s’ouvrira dès qu’il répondra.';
let auth: MockAdapter;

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
  auth = new MockAdapter(authClient);
});
afterEach(() => {
  cleanup();
  auth.restore();
  vi.useRealTimers();
});

describe('a page loaded while the server does not answer', () => {
  it.each([
    ['no network', null],
    ['the server down', 503],
    ['a fault', 500],
    ['an answer too late', 408],
    ['a limit', 429],
  ])('%s: says so at its own address, and opens by itself when it answers', async (_, status) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    down(status);
    load();
    expect(await screen.findByText(SILENT)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(RETRY_EVERY_MS));
    expect(screen.getByText(SILENT)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();

    back();
    await act(() => vi.advanceTimersByTimeAsync(RETRY_EVERY_MS));
    expect(screen.getByText('the page asked for')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();

    // Answered: no longer asked every few seconds.
    const asked = auth.history.post.length;
    await act(() => vi.advanceTimersByTimeAsync(RETRY_EVERY_MS * 3));
    expect(auth.history.post).toHaveLength(asked);
  });

  it('« Réessayer » asks at once, and so does the network coming back', async () => {
    down(null);
    load();
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    await waitFor(() => expect(auth.history.post).toHaveLength(2));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Réessayer' }) as HTMLButtonElement).disabled).toBe(false));

    back();
    act(() => void window.dispatchEvent(new Event('online')));
    expect(await screen.findByText('the page asked for')).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('someone already on the page: an outage later leaves it as it is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    back();
    load();
    expect(await screen.findByText('the page asked for')).toBeTruthy();
    down(503);
    const asked = auth.history.post.length;
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000 + RETRY_EVERY_MS * 2));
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
