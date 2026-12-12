/**
 * The longest a page waits for a call to the session routes: past it, the page
 * has given up, and takes it as a call without network. Known on both sides —
 * the page that stops waiting, and the route that must not hand it a session.
 *
 * Longer than the API takes to wake up (about 30 s, docs/07): a call given up
 * before is served all the same, and its answer lost.
 */
export const SESSION_CALL_TIMEOUT_MS = 60_000;

/** From then on the screen says the server is slow. The call goes on. */
export const SLOW_AFTER_MS = 15_000;
