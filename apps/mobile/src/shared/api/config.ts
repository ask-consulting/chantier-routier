/**
 * Where the API is. `EXPO_PUBLIC_API_URL` is set per build profile in
 * eas.json (and in `.env.local` when developing): the only value of the
 * environment this app reads, and a public one — nothing secret ships in the
 * bundle.
 *
 * HTTPS everywhere but on a developer's machine: an `http://` address outside
 * `__DEV__` stops the app at start-up, rather than sending a password or a
 * token in clear.
 */
export function resolveApiUrl(raw: string | undefined, dev: boolean): string {
  const url = raw?.trim().replace(/\/+$/, '');
  if (!url) {
    throw new Error('EXPO_PUBLIC_API_URL is not set: no API to talk to.');
  }
  if (!/^https?:\/\//.test(url)) {
    throw new Error('EXPO_PUBLIC_API_URL must be an http(s) address.');
  }
  if (url.startsWith('http://') && !dev) {
    throw new Error('EXPO_PUBLIC_API_URL must use https outside development.');
  }
  return url;
}

/** Per request: a slow network is not a lost session. Uploads get longer. */
export const REQUEST_TIMEOUT_MS = 15_000;
export const UPLOAD_TIMEOUT_MS = 30_000;
