import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

const state = vi.hoisted(() => ({ user: { id: 'u-1' } as { id: string } | null, chosen: [] as string[], switchTo: null as ((locale: string) => void) | null }));
vi.mock('./session-provider', () => ({ useSession: () => ({ user: state.user }) }));
// The server action that writes the cookie: recorded, never run.
vi.mock('@/shared/i18n/set-locale', () => ({
  setLocale: async (locale: string) => {
    state.chosen.push(locale);
    // As the application: the page drawn again in the language chosen.
    state.switchTo?.(locale);
  },
}));
import ar from '../../../../messages/ar.json';
import fr from '../../../../messages/fr.json';
import { ToastProvider } from '@/shared/ui/toast';
import { LocaleSwitcher } from '@/shared/i18n/locale-switcher';
import { useSaveLocale } from './use-save-locale';

function Switcher() {
  return <LocaleSwitcher onChosen={useSaveLocale()} />;
}

let api: MockAdapter;
beforeEach(() => {
  state.user = { id: 'u-1' };
  state.chosen = [];
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

const patched = () => api.history.patch.map((request) => ({ url: request.url, data: JSON.parse(request.data as string) }));

describe('the language kept on the account (PATCH /auth/preferences)', () => {
  it('nothing sent on loading — the switcher shown, no request', async () => {
    renderWithProviders(<Switcher />);
    await screen.findByRole('radio', { name: 'العربية' });
    expect(api.history.patch).toHaveLength(0);
  });

  it('another language chosen: sent once, with a value shared knows; the cookie written too', async () => {
    api.onPatch('/auth/preferences').reply(200, {});
    renderWithProviders(<Switcher />);
    fireEvent.click(await screen.findByRole('radio', { name: 'العربية' }));
    await waitFor(() => expect(patched()).toEqual([{ url: '/auth/preferences', data: { locale: 'ar' } }]));
    await waitFor(() => expect(state.chosen).toEqual(['ar']));
  });

  it('the language already in use clicked: no change, nothing sent', async () => {
    renderWithProviders(<Switcher />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Français' }));
    expect(api.history.patch).toHaveLength(0);
    expect(state.chosen).toEqual([]);
  });

  it('refused or cut: the language chosen stays, a discreet word says it is not kept — no second try', async () => {
    api.onPatch('/auth/preferences').reply(500);
    renderWithProviders(<Switcher />);
    fireEvent.click(await screen.findByRole('radio', { name: 'العربية' }));
    expect(await screen.findByText('La langue n’a pas pu être enregistrée sur votre compte. Réessayez plus tard.')).toBeTruthy();
    expect(state.chosen).toEqual(['ar']);
    expect(api.history.patch).toHaveLength(1);
  });

  it('the warning is worded in the language chosen, never the one left — and looks like a warning, not a success', async () => {
    api.onPatch('/auth/preferences').reply(500);
    function App() {
      const [locale, setLocale] = useState('fr');
      const [client] = useState(() => new QueryClient({ defaultOptions: { mutations: { retry: false } } }));
      state.switchTo = setLocale;
      return (
        <NextIntlClientProvider locale={locale} messages={locale === 'ar' ? ar : fr}>
          <QueryClientProvider client={client}>
            <ToastProvider>
              <Switcher />
            </ToastProvider>
          </QueryClientProvider>
        </NextIntlClientProvider>
      );
    }
    render(<App />);
    fireEvent.click(await screen.findByRole('radio', { name: 'العربية' }));
    const said = await screen.findByText(ar.settings.localeNotSaved);
    expect(screen.queryByText(fr.settings.localeNotSaved)).toBeNull();
    expect(said.closest('[data-tone]')?.getAttribute('data-tone')).toBe('warning');
    state.switchTo = null;
  });

  it('signed out: the cookie only — nothing sent', async () => {
    state.user = null;
    renderWithProviders(<Switcher />);
    fireEvent.click(await screen.findByRole('radio', { name: 'العربية' }));
    await waitFor(() => expect(state.chosen).toEqual(['ar']));
    expect(api.history.patch).toHaveLength(0);
  });
});
