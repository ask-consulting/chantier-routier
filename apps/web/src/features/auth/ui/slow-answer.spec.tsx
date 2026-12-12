import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SLOW_AFTER_MS } from '@/shared/api/session-call';
import messages from '../../../../messages/fr.json';
import { SlowAnswer } from './slow-answer';

const ui = (pending: boolean) => (
  <NextIntlClientProvider locale="fr" messages={messages}>
    <SlowAnswer pending={pending} />
  </NextIntlClientProvider>
);
const said = () => screen.queryByText(/Le serveur met du temps à répondre/) !== null;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('says a call is slow only while it lasts, each one counted from its own start', async () => {
  const view = render(ui(false));
  await wait(SLOW_AFTER_MS);
  expect(said()).toBe(false);
  view.rerender(ui(true));
  await wait(SLOW_AFTER_MS - 1);
  expect(said()).toBe(false);
  await wait(1);
  expect(said()).toBe(true);
  view.rerender(ui(false));
  expect(said()).toBe(false);
  view.rerender(ui(true));
  expect(said()).toBe(false);
});
