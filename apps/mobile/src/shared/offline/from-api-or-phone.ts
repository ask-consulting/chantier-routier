import { NetworkError } from '@/shared/api/http-client';

/** What a screen shows, and when it was read when it comes from the phone rather than the API. */
export interface Read<T> {
  value: T;
  /** `null`: just answered by the API. */
  keptAt: number | null;
}

/**
 * From the API, kept on the phone as it comes; without network, what was kept
 * last. Run it even offline (`networkMode: 'always'`): that is when the
 * phone's copy is wanted.
 */
export async function fromApiOrPhone<T, K>(
  fetch: () => Promise<T>,
  keepIt: (value: T) => Promise<unknown>,
  reduce: (value: T) => K,
  readIt: () => Promise<{ value: K; savedAt: number } | null>,
): Promise<Read<K>> {
  try {
    const value = await fetch();
    await keepIt(value);
    return { value: reduce(value), keptAt: null };
  } catch (error) {
    const stored = error instanceof NetworkError ? await readIt() : null;
    if (stored) {
      return { value: stored.value, keptAt: stored.savedAt };
    }
    throw error;
  }
}
