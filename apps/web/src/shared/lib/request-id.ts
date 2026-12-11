'use client';

import { useCallback, useState } from 'react';
import { ApiError } from '@/shared/api/http-client';

/**
 * Whether a failed send is known to have saved nothing: the API answered
 * with a refusal (4xx). A network failure or a 5xx is not — the server may
 * have saved it before the answer was lost.
 */
export const savedNothing = (error: unknown): boolean => error instanceof ApiError && error.status >= 400 && error.status < 500;

/**
 * The idempotency key of a form that creates something (`requestId`).
 *
 * - **Kept after a failure without an answer** (network, 5xx), even when the
 *   draft changes: the first send may have been saved, and a new id would
 *   make a second one. The resend replays it, and the API gives back what it
 *   kept — the screen shows that, not the draft.
 * - **Renewed after a refusal** (4xx): nothing was saved, so the corrected
 *   draft is a new request.
 *
 * `afterFailure` goes in the mutation's `onError`.
 */
export function useRequestId(): { requestId: string; afterFailure: (error: unknown) => void } {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const afterFailure = useCallback((error: unknown) => {
    if (savedNothing(error)) {
      setRequestId(crypto.randomUUID());
    }
  }, []);
  return { requestId, afterFailure };
}
