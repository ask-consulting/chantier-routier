import { NextIntlClientProvider } from 'next-intl';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ar from '../../messages/ar.json';
import fr from '../../messages/fr.json';
import PageError from './error';
import GlobalError from './global-error';
import { GLOBAL_ERROR_WORDS } from './global-error-words';
import NotFound from './not-found';
import SettingsError from './settings/error';

const reload = vi.fn();
const assign = vi.fn();
beforeEach(() => {
  reload.mockReset();
  assign.mockReset();
  vi.stubGlobal('location', { ...window.location, reload, assign });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LANGUAGES = [
  ['fr', fr],
  ['ar', ar],
] as const;

describe('a page that could not be drawn', () => {
  it.each(LANGUAGES)('%s: says so, and both ways out load the page whole', (locale, messages) => {
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <PageError />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('alert').textContent).toContain(messages.pageError.description);
    fireEvent.click(screen.getByRole('button', { name: messages.pageError.reload }));
    expect(reload).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: messages.pageError.home }));
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('is the same inside « Paramètres », whose menu stays', () => {
    expect(SettingsError).toBe(PageError);
  });

  it.each(LANGUAGES)('%s: an unknown address leads back to the home', (locale, messages) => {
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <NotFound />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('heading').textContent).toBe(messages.pageError.notFound);
    expect(screen.getByRole('link', { name: messages.pageError.home }).getAttribute('href')).toBe('/');
  });
});

describe('the application itself could not be drawn', () => {
  it.each(LANGUAGES)('%s: the words are those of the bundle', (locale, messages) => {
    const { notFound: _title, notFoundDescription: _description, ...words } = messages.pageError;
    expect(GLOBAL_ERROR_WORDS[locale]).toEqual(words);
  });

  it('says it in both languages, with nothing around it', () => {
    // <html> inside the test's <div>: React says it does not nest, and draws it.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<GlobalError />);
    quiet.mockRestore();
    for (const { pageError } of [fr, ar]) {
      expect(screen.getByText(pageError.description)).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: pageError.reload }));
      fireEvent.click(screen.getByRole('button', { name: pageError.home }));
    }
    expect(reload).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledTimes(2);
    expect(screen.getByText(ar.pageError.description).closest('[dir]')?.getAttribute('dir')).toBe('rtl');
  });
});
