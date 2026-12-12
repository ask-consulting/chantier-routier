/**
 * Sent with `POST /auth/refresh` and `POST /auth/switch` by a client that can
 * keep a value on the device: 32 random bytes in lower-case hexadecimal, drawn
 * just before the request, written down before it leaves, sent unchanged until
 * an answer arrives, then erased. An answer lost on the way is then given
 * again, the same.
 *
 * A header, so that an API that does not know it ignores it. Optional: absent,
 * sent twice or malformed, the request is handled as without it. Never logged.
 * Not for a page: it is not among the headers one may send. The web's server
 * sends its own, of the form `isWebSessionAttempt` says.
 */
export const SESSION_ATTEMPT_HEADER = 'x-session-attempt';

export function isSessionAttempt(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** The web's, sent by its server with `POST /auth/refresh` only: `b`, then 32 bytes in lower-case hexadecimal. */
export function isWebSessionAttempt(value: unknown): value is string {
  return typeof value === 'string' && /^b[0-9a-f]{64}$/.test(value);
}
