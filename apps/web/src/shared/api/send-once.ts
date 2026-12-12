'use client';

import { useCallback, useRef } from 'react';
import { useMutation, type MutateOptions, type UseMutationOptions, type UseMutationResult } from '@tanstack/react-query';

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
): UseMutationResult<TData, TError, TVariables, TContext> {
  const mutation = useMutation(options);
  const onItsWay = useRef<Promise<TData> | null>(null);
  const { mutateAsync: send } = mutation;

  const mutateAsync = useCallback(
    (variables: TVariables, callbacks?: MutateOptions<TData, TError, TVariables, TContext>) => {
      onItsWay.current ??= send(variables, callbacks).finally(() => {
        onItsWay.current = null;
      });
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
  return { ...mutation, mutate, mutateAsync } as UseMutationResult<TData, TError, TVariables, TContext>;
}
