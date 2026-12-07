/** The longest wait between two sends. */
export const MAX_RETRY_DELAY_MS = 5 * 60_000;

/** After a failed send: first wait 5 s, doubled each time, at most 5 min. */
export function retryDelay(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempts - 1), MAX_RETRY_DELAY_MS);
}

/**
 * Whether a queued write may go now. Never tried: at once. Tried: once its
 * wait is over — or at once when the wait reads longer than any wait can be,
 * the phone's clock set back since (a network or hand correction).
 */
export function isDue(write: { attempts: number; nextTryAt: number }, now: number): boolean {
  return write.attempts === 0 || write.nextTryAt <= now || write.nextTryAt - now > MAX_RETRY_DELAY_MS;
}

/**
 * A queued write's dates, read again after the phone's clock was set back:
 * one past `now` is brought back to it — the write kept, never thrown away
 * as a date to come — and its seven days count from there.
 */
export function settled<T extends { queuedAt: number; nextTryAt: number }>(write: T, now: number): T {
  return write.queuedAt <= now && write.nextTryAt <= now ? write : { ...write, queuedAt: Math.min(write.queuedAt, now), nextTryAt: Math.min(write.nextTryAt, now) };
}
