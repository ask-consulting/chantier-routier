/** After a failed send: first wait 5 s, doubled each time, at most 5 min. */
export function retryDelay(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.max(0, attempts - 1), 5 * 60_000);
}
