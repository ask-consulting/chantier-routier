import { ApiError } from '@chantia/shared';
import { QueryClient } from '@tanstack/react-query';
import { SessionChangedError } from './http-client';

/**
 * Whether a reading that failed is asked again. Once: a worksite's network
 * drops, a second try often passes. Never for a session that gave way to
 * another: asked again, it would be the next account's. Never a refusal (403):
 * asked again it is refused again, and a screen left in between would put back
 * what was read before.
 */
export const readAgain = (failed: number, error: Error): boolean => failed < 1 && !(error instanceof SessionChangedError) && !(error instanceof ApiError && error.status === 403);

/**
 * The app's one cache of what the API answered. Emptied whenever the account
 * changes — a session that ends, a switch to another company — so that
 * nothing of one company is ever shown in the other.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: readAgain, staleTime: 30_000 },
  },
});
