/**
 * The smoke job's build (`scripts/smoke-pages.mjs`): the pages rendered on the
 * server with every `*_READY` open, so a defect behind a switch — a function
 * passed from a server page to a client component (#370) — fails the CI
 * before the switch is turned.
 *
 * Asked by `CHANTIA_SMOKE_BUILD=1`, and refused on Vercel whatever is set:
 * the swap is done at build time, so no variable can open a switch on a
 * deployed site. Its output goes to its own folder, never over `.next`.
 */
export const SMOKE_DIST_DIR = '.next-smoke';

export function isSmokeBuild(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.CHANTIA_SMOKE_BUILD === '1' && env.VERCEL !== '1';
}

/** The request of the module swapped: by its alias or relative, never anything else. */
export const READINESS_REQUEST = /(^|[\\/])shared[\\/]config[\\/]readiness$|^\.\/readiness$/;

/** What the replacement does to a request it matches. */
export function toSmokeReadiness(resource: { request: string }): void {
  resource.request = `${resource.request}.smoke`;
}
