/**
 * One use of the refresh token at a time, across every tab of the browser.
 *
 * The tabs share the refresh cookie, and each renews on load and every few
 * minutes: two at the same instant present the same token, and the API sees
 * the second as a token used twice — refused, or, past its short grace, taken
 * for a theft that signs the person out everywhere. Under one Web Lock, the
 * second waits for the first and presents the token the first was given.
 *
 * Without Web Locks (an old browser, a test), the work runs as it is: what it
 * was before this lock.
 */
const LOCK = 'chantia:session-refresh-token';

/**
 * The longest a call may hold the lock: one that never answers would otherwise
 * keep every tab from renewing. Past it the call is abandoned — it fails, as
 * a call without network does.
 */
export const SESSION_CALL_TIMEOUT_MS = 15_000;

function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

export function underSessionLock<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  // Counted from the moment the lock is held: waiting for another tab is not the call's time.
  const run = () => work(timeoutSignal(SESSION_CALL_TIMEOUT_MS));
  if (!locks?.request) {
    return run();
  }
  return locks.request(LOCK, { mode: 'exclusive' }, run) as Promise<T>;
}
