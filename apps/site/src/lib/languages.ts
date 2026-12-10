import type { Lang } from '@/content/copy';

/**
 * The showcase's three languages, each a page of its own: `/` in Tunisian
 * written in Arabic letters, `/la` in Latin letters, `/fr` in French. Built as
 * three static files, each already in its language, its `lang` and its
 * direction: nothing switches after the first paint.
 */
export const LANGS: readonly { id: Lang; label: string; html: string; path: string }[] = [
  { id: 'ar', label: 'تونسي', html: 'aeb', path: '/' },
  { id: 'la', label: 'Tounsi', html: 'aeb-Latn', path: '/la' },
  { id: 'fr', label: 'Français', html: 'fr', path: '/fr' },
];

/** Where the visitor's choice is kept, to bring them back to it on `/`. */
export const STORAGE_KEY = 'chantia-lang';

/** The showcase's pages: the landing, and the two the stores ask for. */
export type PageId = 'home' | 'privacy' | 'deletion';
/** Each page's path segment, the same in every language: the stores keep one address. */
export const PAGE_SLUGS: Record<Exclude<PageId, 'home'>, string> = {
  privacy: 'confidentialite',
  deletion: 'suppression-compte',
};

/**
 * The language and the page of a path: `/confidentialite` in Arabic letters,
 * `/la/…` and `/fr/…` in the others. Anything else is no page.
 */
export function routeOf(segments: readonly string[] | undefined): { lang: Lang; page: PageId } | null {
  const parts = [...(segments ?? [])];
  const lang: Lang = parts[0] === 'la' || parts[0] === 'fr' ? (parts.shift() as Lang) : 'ar';
  if (parts.length === 0) {
    return { lang, page: 'home' };
  }
  if (parts.length > 1) {
    return null;
  }
  const page = (Object.keys(PAGE_SLUGS) as Exclude<PageId, 'home'>[]).find((id) => PAGE_SLUGS[id] === parts[0]);
  return page ? { lang, page } : null;
}

/** The path of a page in a language. */
export function pathOf(lang: Lang, page: PageId): string {
  const base = langInfo(lang).path;
  if (page === 'home') {
    return base;
  }
  return `${base === '/' ? '' : base}/${PAGE_SLUGS[page]}`;
}

/** Every page in every language, as the static export builds them. */
export const ROUTES: readonly string[][] = LANGS.flatMap((item) =>
  (['home', 'privacy', 'deletion'] as const).map((page) => pathOf(item.id, page).split('/').filter(Boolean)),
);

export function langInfo(lang: Lang) {
  return LANGS.find((item) => item.id === lang) ?? LANGS[0]!;
}

/**
 * Run in `<head>` of `/`, before anything is painted: a visitor who chose
 * another language goes straight to its page. Only on `/` — a link to `/fr`
 * opens in French whatever was chosen before.
 */
export const REDIRECT_SCRIPT = `try{var l=localStorage.getItem('${STORAGE_KEY}');if(l==='la'||l==='fr'){location.replace('/'+l+location.search+location.hash)}}catch(e){}`;
