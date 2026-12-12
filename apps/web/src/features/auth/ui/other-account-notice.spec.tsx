import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { OtherAccountNotice } from './other-account-notice';

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
afterEach(() => {
  cleanup();
  at.path = '/';
  window.history.replaceState(null, '', '/');
});
const WORDS = 'Un autre compte est ouvert dans ce navigateur.';

describe('why the tab started again', () => {
  it('is said once, taken off the address, and gone with the next page', () => {
    window.history.replaceState(null, '', '/?notice=otherAccount');
    const { unmount } = renderWithProviders(<OtherAccountNotice />);
    expect(screen.getByText(WORDS)).toBeTruthy();
    expect(window.location.search).toBe('');
    unmount();
    renderWithProviders(<OtherAccountNotice />);
    expect(screen.queryByText(WORDS)).toBeNull();
  });

  it('says too that the last entry may not have been saved, when something was being sent', () => {
    window.history.replaceState(null, '', '/?notice=otherAccountUnsure');
    renderWithProviders(<OtherAccountNotice />);
    expect(screen.getByText(/Un autre compte est ouvert.*n’a peut-être pas été enregistrée/)).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  it('only for its own word, and only on the page it came on', () => {
    window.history.replaceState(null, '', '/?notice=other');
    renderWithProviders(<OtherAccountNotice />);
    expect(screen.queryByText(WORDS)).toBeNull();
    cleanup();
    window.history.replaceState(null, '', '/?notice=otherAccount');
    at.path = '/planning';
    renderWithProviders(<OtherAccountNotice />);
    expect(screen.queryByText(WORDS)).toBeNull();
  });
});
