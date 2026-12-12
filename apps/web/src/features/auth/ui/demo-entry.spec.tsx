import { NextIntlClientProvider } from 'next-intl';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, loading: true, silence: null as 'failed' | 'slow' | null, retrySession: vi.fn(), enterDemo: vi.fn() },
  replace: vi.fn(),
}));
vi.mock('../model/session-provider', () => ({ useSession: () => state.session }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: state.replace }) }));
import messages from '../../../../messages/fr.json';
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
    state.session = { ...state.session, loading: false, enterDemo: vi.fn().mockRejectedValue(new Error('404')) };
    render(ui());
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/login'));
  });
});
