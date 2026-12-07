/** The smoke job's build only: every `*_READY` open, so each screen is rendered once on the server. */
export const ALL_READY: boolean = true;

// The proof, left in the build's code, that this module was swapped in:
// `scripts/smoke-pages.mjs` looks for it, and fails without it.
(globalThis as Record<string, unknown>).chantiaSmokeReadiness = true;
