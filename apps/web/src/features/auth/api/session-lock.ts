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

export function underSessionLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks?.request) {
    return work();
  }
  return locks.request(LOCK, { mode: 'exclusive' }, () => work()) as Promise<T>;
}
