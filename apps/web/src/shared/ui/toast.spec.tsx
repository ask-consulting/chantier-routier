import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOAST_MS, ToastProvider, useToast } from './toast';

function Done({ message }: { message: string }) {
  const toast = useToast();
  return <button onClick={() => toast(message)}>done</button>;
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('confirmations', () => {
  it('are said in a region there from the start, empty — then holding the words', () => {
    render(
      <ToastProvider>
        <Done message="Slim rattaché au chantier" />
      </ToastProvider>,
    );
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'done' }));
    // The same region, not a new one: that is what gets announced.
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('Slim rattaché au chantier');
  });

  it('go after a while, and a second one starts the time again — the same words too', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Done message="Slim rattaché au chantier" />
      </ToastProvider>,
    );
    const region = screen.getByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'done' }));
    act(() => vi.advanceTimersByTime(TOAST_MS - 1000));
    fireEvent.click(screen.getByRole('button', { name: 'done' }));
    act(() => vi.advanceTimersByTime(TOAST_MS - 1000));
    expect(region.textContent).toBe('Slim rattaché au chantier');
    act(() => vi.advanceTimersByTime(1000));
    expect(region.textContent).toBe('');
  });
});
