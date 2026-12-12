import { NextIntlClientProvider } from 'next-intl';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, loading: true, unreachable: false, retrySession: vi.fn(), enterDemo: vi.fn() },
  replace: vi.fn(),
}));
vi.mock('../model/session-provider', () => ({ useSession: () => state.session }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: state.replace }) }));
import messages from '../../../../messages/fr.json';
import { DemoEntry } from './demo-entry';

beforeEach(() => {
  state.session = { user: null, loading: true, unreachable: false, retrySession: vi.fn(), enterDemo: vi.fn().mockResolvedValue(undefined) };
  state.replace.mockReset();
});
afterEach(cleanup);

describe('/demo', () => {
  it('waits for the page’s own session check, then asks for the demonstration once', async () => {
    const view = render(<DemoEntry />);
    expect(state.session.enterDemo).not.toHaveBeenCalled();
    state.session = { ...state.session, loading: false };
    view.rerender(<DemoEntry />);
    view.rerender(<DemoEntry />);
    await waitFor(() => expect(state.session.enterDemo).toHaveBeenCalledTimes(1));
  });

  it('sends someone signed in to the app, without asking for the demonstration', async () => {
    state.session = { ...state.session, loading: false, user: { id: 'a' } };
    render(<DemoEntry />);
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/'));
    expect(state.session.enterDemo).not.toHaveBeenCalled();
  });

  it('the server silent: waits and says so — someone may be signed in here', async () => {
    state.session = { ...state.session, loading: false, unreachable: true };
    const ui = () => (
      <NextIntlClientProvider locale="fr" messages={messages}>
        <DemoEntry />
      </NextIntlClientProvider>
    );
    const view = render(ui());
    expect(screen.getByText(/Le serveur ne répond pas/)).toBeTruthy();
    expect(state.session.enterDemo).not.toHaveBeenCalled();
    state.session = { ...state.session, unreachable: false };
    view.rerender(ui());
    await waitFor(() => expect(state.session.enterDemo).toHaveBeenCalledTimes(1));
  });

  it('sends to the sign-in page when there is no demonstration', async () => {
    state.session = { ...state.session, loading: false, enterDemo: vi.fn().mockRejectedValue(new Error('404')) };
    render(<DemoEntry />);
    await waitFor(() => expect(state.replace).toHaveBeenCalledWith('/login'));
  });
});
