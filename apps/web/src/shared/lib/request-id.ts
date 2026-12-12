'use client';

import { useCallback, useRef, useState } from 'react';
import { SEND_ERRORS } from '@chantia/shared';
import { ApiError, SessionUnreachableError } from '@/shared/api/http-client';

/**
 * Whether a failed send is known to have saved nothing: the API answered
 * with a refusal (4xx). A network failure, a 5xx or a 408 is not — the server
 * may have saved it before the answer was lost, or given up waiting. Nor is
 * the 409 that says so in words, of an earlier arrival of the same send.
 */
export const savedNothing = (error: unknown): boolean =>
  error instanceof SessionUnreachableError ||
  (error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.fields?.[0]?.code !== SEND_ERRORS.maybeRecorded);

/**
 * The idempotency key of a form that creates something (`requestId`).
 *
 * - **Kept after a failure without an answer** (network, 5xx), even when the
 *   draft changes: the first send may have been saved, and a new id would
 *   make a second one. The resend replays it, and the API gives back what it
 *   kept — the screen shows that, not the draft.
 * - **Renewed after a refusal** (4xx), nothing being saved — **unless a send
 *   was ever left without an answer**: then the id is kept for as long as the
 *   form is open. A cut, a draft changed, a 400 from the validation, which
 *   runs before the replay is looked up: that 400 says nothing of the first
 *   send, which may be saved — a new id would save it twice.
 *
 * `afterFailure` goes in the mutation's `onError`.
 */
export function useRequestId(): { requestId: string; afterFailure: (error: unknown) => void } {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  // Sticky: once a send may have been saved, this form's key never changes.
  const uncertain = useRef(false);
  const afterFailure = useCallback((error: unknown) => {
    if (!savedNothing(error)) {
      uncertain.current = true;
      return;
    }
    if (!uncertain.current) {
      setRequestId(crypto.randomUUID());
    }
  }, []);
  return { requestId, afterFailure };
}
