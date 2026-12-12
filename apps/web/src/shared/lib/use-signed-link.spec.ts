import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINK_SHOWN_AT_LEAST_MS, useSignedLink } from './use-signed-link';

describe('useSignedLink', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('a computer set ahead of the API: the link just received is offered all the same, then goes', async () => {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    const { result } = renderHook(() => useSignedLink(async () => ({ url: 'https://store.test/f', expiresAt: tenMinutesAgo })));
    await act(() => result.current.ask());
    await act(() => vi.advanceTimersByTimeAsync(LINK_SHOWN_AT_LEAST_MS - 1_000));
    expect(result.current.url).toBe('https://store.test/f');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.url).toBeNull();
  });
});
