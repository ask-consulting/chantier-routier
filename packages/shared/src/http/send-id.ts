/**
 * A browser whose connection is cut sends a request again on its own: one
 * press may arrive several times. On the creations that have no key of their
 * own, the client sends this header — a UUID drawn once per call, and kept
 * when the client itself sends the call again (after a 401, say). The first
 * arrival runs; a later one is never run again, and answers one of
 * `SEND_ERRORS`, field `request`, with no data.
 *
 * A safety net, not a key: forgotten after a few minutes and when the API
 * restarts, and a new press draws a new id.
 */
export const SEND_ID_HEADER = 'x-send-id';

export const SEND_ERRORS = {
  /** 409: the first arrival succeeded. For the client, a success: read again, and say so. */
  alreadyRecorded: 'request.errors.alreadyRecorded',
  /** 409: the first arrival failed in an unknown way, or has not ended: read again before entering it anew. */
  maybeRecorded: 'request.errors.maybeRecorded',
  /** 409: the same id with another content or address. Nothing is run: the client must draw one id per call. */
  keyReused: 'request.errors.keyReused',
} as const;

export type SendErrorCode = (typeof SEND_ERRORS)[keyof typeof SEND_ERRORS];
