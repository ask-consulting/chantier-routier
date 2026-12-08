/**
 * The current worksite — the one the whole interface is about, like the
 * profile one is using on a social network. Remembered in a cookie, not in the
 * address: the server reads it before the first paint, and the next visit opens
 * on the same worksite.
 */
export const WORKSITE_COOKIE = 'chantia.worksite';
const MAX_AGE = 60 * 60 * 24 * 365;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A cookie is input: anything but an id is ignored rather than sent to the API. */
export function storedWorksiteId(value: string | undefined | null): string | null {
  return value && UUID.test(value) ? value : null;
}

/** The worksite to show: the one chosen, else the first of the list (at risk first). */
export function chooseWorksite(
  chosen: string | null,
  list: readonly { id: string }[] | undefined,
): string | null {
  return chosen ?? list?.[0]?.id ?? null;
}

export function rememberWorksite(id: string | null): void {
  document.cookie = id
    ? `${WORKSITE_COOKIE}=${id}; path=/; max-age=${MAX_AGE}; samesite=lax`
    : `${WORKSITE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** The switcher's search: by name, code or client, accents and case ignored. */
export function matchesWorksite(
  worksite: { name: string; code: string; client: string | null },
  query: string,
): boolean {
  const fold = (value: string) =>
    value
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();
  const needle = fold(query.trim());
  return (
    needle === '' ||
    [worksite.name, worksite.code, worksite.client ?? ''].some((value) => fold(value).includes(needle))
  );
}
