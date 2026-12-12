import { NextIntlClientProvider } from 'next-intl';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, loading: true, silence: null as 'failed' | 'slow' | null, retrySession: vi.fn(), enterDemo: vi.fn() },
  replace: vi.fn(),
}));
vi.mock('../model/session-provider', () => ({ useSession: () => state.session, retryWait: (tries: number, limited: boolean) => (limited ? 300_000 : tries * 5_000) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: state.replace }) }));
import messages from '../../../../messages/fr.json';
import { ApiError } from '@/shared/api/http-client';
import { DemoEntry } from './demo-entry';

const ui = () => (
  <NextIntlClientProvider locale="fr" messages={messages}>
    <DemoEntry />
  </NextIntlClientProvider>
);

beforeEach(() => {
  state.session = { user: null, loading: true, silence: null, retrySession: vi.fn(), enterDemo: vi.fn().mockResolvedValue(undefined) };
  state.replace.mockReset();
});
afterEach(cleanup);

describe('/demo', () => {
  it('waits for the page’s own session check, then asks for the demonstration once', async () => {
    const view = render(ui());
    expect(state.session.enterDemo).not.toHaveBeenCalled();
    state.session = { ...state.session, loading: false };
    view.rerender(ui());
    view.rerender(ui());
    await waitFor(() => expect(state.session.enterDemo).toHaveBeenCalledTimes(1));
  });

  it('sends someone signed in to the app, without asking for the demonstration', async () => {
    state.session = { ...state.session, loading: false, user: { id: 'a' } };
    render(ui());
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/'));
    expect(state.session.enterDemo).not.toHaveBeenCalled();
  });

  it('the server silent: waits and says so — someone may be signed in here', async () => {
    state.session = { ...state.session, loading: false, silence: 'failed' };
    const view = render(ui());
    expect(screen.getByText(/Le serveur ne répond pas/)).toBeTruthy();
    expect(state.session.enterDemo).not.toHaveBeenCalled();
    state.session = { ...state.session, silence: null };
    view.rerender(ui());
    await waitFor(() => expect(state.session.enterDemo).toHaveBeenCalledTimes(1));
  });

  it('sends to the sign-in page when there is no demonstration', async () => {
    state.session = { ...state.session, loading: false, enterDemo: vi.fn().mockRejectedValue(new ApiError(404, 'x')) };
    render(ui());
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/login'));
  });

  it.each([
    ['no network', new Error('cut'), 5_000],
    ['the server stopped', new ApiError(502, 'x'), 5_000],
    ['given up at the limit', new ApiError(408, 'x'), 5_000],
    ['the API’s own limit', new ApiError(429, 'x'), 300_000],
  ])('%s: stays, says so, and asks again by itself — the session first', async (_what, error, wait) => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      state.session.loading = false;
      state.session.retrySession.mockImplementation(async () => void order.push('session'));
      state.session.enterDemo.mockImplementationOnce(async () => Promise.reject(error)).mockImplementation(async () => void order.push('demo'));
      render(ui());
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('alert').textContent).toMatch(/Le serveur ne répond pas. On réessaie/);
      expect(state.replace).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(wait - 1));
      expect(order).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(order).toEqual(['session', 'demo']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asked again at once on demand; someone signed in meanwhile in another tab goes to the app', async () => {
    state.session = { ...state.session, loading: false, enterDemo: vi.fn().mockRejectedValue(new Error('cut')) };
    const view = render(ui());
    const button = await screen.findByRole('button', { name: 'Réessayer' });
    state.session.retrySession.mockImplementation(async () => {
      state.session = { ...state.session, user: { id: 'a' } };
      view.rerender(ui());
    });
    fireEvent.click(button);
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/'));
    expect(state.session.enterDemo).toHaveBeenCalledTimes(1);
  });

  it('a session opened meanwhile in another tab: read, then the app — never the sign-in page', async () => {
    state.session = { ...state.session, loading: false, enterDemo: vi.fn().mockRejectedValue(new ApiError(409, 'x')) };
    state.session.retrySession.mockImplementation(async () => {
      state.session = { ...state.session, user: { id: 'a' } };
      view.rerender(ui());
    });
    const view = render(ui());
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/'));
    expect(state.replace).not.toHaveBeenCalledWith('/login');
    expect(state.session.enterDemo).toHaveBeenCalledTimes(1);
  });

  it('a session said open that is not there once read: the sign-in page, not round and round', async () => {
    state.session = { ...state.session, loading: false, enterDemo: vi.fn().mockRejectedValue(new ApiError(409, 'x')) };
    render(ui());
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/login'));
    expect(state.session.enterDemo).toHaveBeenCalledTimes(2);
    expect(state.session.retrySession).toHaveBeenCalledTimes(1);
  });
});
