import { QueryClient } from '@tanstack/react-query';

/**
 * The app's one cache of what the API answered. Emptied whenever the account
 * changes — a session that ends, a switch to another company — so that
 * nothing of one company is ever shown in the other.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    // Once again on failure: a worksite's network drops, a second try often passes.
    queries: { retry: 1, staleTime: 30_000 },
  },
});
