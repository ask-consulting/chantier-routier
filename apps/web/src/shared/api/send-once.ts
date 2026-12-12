'use client';

import { useCallback, useRef } from 'react';
import { useMutation, useQueryClient, type MutateOptions, type UseMutationOptions, type UseMutationResult } from '@tanstack/react-query';

export type SendOnce<TData, TError, TVariables, TContext> = UseMutationResult<TData, TError, TVariables, TContext> & {
  /**
   * Takes back a send still held for want of network: nothing has left, and
   * nothing will. False once it has gone, or when there is none.
   */
  takeBack: () => boolean;
};

/**
 * `useMutation`, for what creates something: while a send is on its way, a
 * second one is not made. Two presses in one frame, a machine too slow to grey
 * the button: the pending state is drawn after the fact, this is not — and
 * each send would create its own.
 *
 * The second press is the first one again: `mutate` does nothing, its
 * callbacks included; `mutateAsync` gives back the send on its way.
 */
export function useSendOnce<TData, TError = Error, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
): SendOnce<TData, TError, TVariables, TContext> {
  const queryClient = useQueryClient();
  const mutation = useMutation(options);
  const onItsWay = useRef<Promise<TData> | null>(null);
  const sent = useRef<TVariables | null>(null);
  const { mutateAsync: send, reset } = mutation;

  const mutateAsync = useCallback(
    (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
      if (onItsWay.current === null) {
        sent.current = variables;
        onItsWay.current = send(variables, callbacks).finally(() => {
          onItsWay.current = null;
        });
      }
      return onItsWay.current;
    },
    [send],
  );
  const mutate = useCallback(
    (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
      // A failure is read on the mutation, as with react-query's own.
      mutateAsync(variables, callbacks).catch(() => undefined);
    },
    [mutateAsync],
  );
  const takeBack = useCallback(() => {
    const cache = queryClient.getMutationCache();
    const held = onItsWay.current && cache.find({ predicate: ({ state }) => state.isPaused && state.failureCount === 0 && state.variables === sent.current });
    if (!held) {
      return false;
    }
    // Out of the cache, react-query has nothing to resume when the network is back.
    cache.remove(held);
    onItsWay.current = null;
    reset();
    return true;
  }, [queryClient, reset]);
  return { ...mutation, mutate, mutateAsync, takeBack } as SendOnce<TData, TError, TVariables, TContext>;
}
