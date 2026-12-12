import { ApiError } from '@chantia/shared';
import { NetworkError, SessionChangedError } from './http-client';
import { queryClient } from './query-client';

describe('a reading that failed, asked again or not', () => {
  const again = (failed: number, error: Error) => (queryClient.getDefaultOptions().queries!.retry as (failed: number, error: Error) => boolean)(failed, error);

  it.each([
    ['no answer', new NetworkError(false), true],
    ['a server error', new ApiError(500, 'x'), true],
    ['refused', new ApiError(403, 'x'), false],
    ['the session gave way to another', new SessionChangedError(), false],
  ])('%s', (_what, error, asked) => {
    expect(again(0, error)).toBe(asked);
    expect(again(1, error)).toBe(false);
  });
});
