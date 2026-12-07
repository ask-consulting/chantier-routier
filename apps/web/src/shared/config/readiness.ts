/**
 * Whether every switch of a screen still waiting for its API (`*_READY`) is
 * forced open. Always `false` here: only the smoke job's build swaps this
 * module for `readiness.smoke.ts` (see `smoke-build.ts`), never a build on
 * Vercel, never a build that does not ask for it.
 */
export const ALL_READY: boolean = false;
