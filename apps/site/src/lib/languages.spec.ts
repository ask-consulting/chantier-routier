import { describe, expect, it, vi } from 'vitest';
import { LANGS, REDIRECT_SCRIPT, ROUTES, STORAGE_KEY, langInfo, pathOf, routeOf } from './languages';

describe('routeOf', () => {
  it('reads the language of a path: none is the page in Arabic letters', () => {
    expect(routeOf(undefined)).toEqual({ lang: 'ar', page: 'home' });
    expect(routeOf([])).toEqual({ lang: 'ar', page: 'home' });
    expect(routeOf(['la'])).toEqual({ lang: 'la', page: 'home' });
    expect(routeOf(['fr'])).toEqual({ lang: 'fr', page: 'home' });
  });

  it('reads the two pages the stores ask for, in each language, at one address each', () => {
    expect(routeOf(['confidentialite'])).toEqual({ lang: 'ar', page: 'privacy' });
    expect(routeOf(['suppression-compte'])).toEqual({ lang: 'ar', page: 'deletion' });
    expect(routeOf(['fr', 'confidentialite'])).toEqual({ lang: 'fr', page: 'privacy' });
    expect(routeOf(['la', 'suppression-compte'])).toEqual({ lang: 'la', page: 'deletion' });
  });

  it('knows no other page', () => {
    expect(routeOf(['ar'])).toBeNull();
    expect(routeOf(['en'])).toBeNull();
    expect(routeOf(['fr', 'x'])).toBeNull();
    expect(routeOf(['fr', 'confidentialite', 'x'])).toBeNull();
    expect(routeOf(['confidentialite', 'fr'])).toBeNull();
  });
});

describe('pathOf and ROUTES', () => {
  it('gives each page its path in each language — the addresses given to the stores', () => {
    expect(pathOf('ar', 'home')).toBe('/');
    expect(pathOf('fr', 'home')).toBe('/fr');
    expect(pathOf('ar', 'privacy')).toBe('/confidentialite');
    expect(pathOf('ar', 'deletion')).toBe('/suppression-compte');
    expect(pathOf('la', 'privacy')).toBe('/la/confidentialite');
    expect(pathOf('fr', 'deletion')).toBe('/fr/suppression-compte');
  });

  it('builds every page in every language, and each path reads back to itself', () => {
    expect(ROUTES).toHaveLength(9);
    for (const segments of ROUTES) {
      const route = routeOf(segments)!;
      expect(pathOf(route.lang, route.page)).toBe('/' + segments.join('/'));
    }
  });
});

describe('langInfo', () => {
  it('gives each language its page and its HTML language', () => {
    expect(langInfo('ar')).toMatchObject({ path: '/', html: 'aeb' });
    expect(langInfo('la')).toMatchObject({ path: '/la', html: 'aeb-Latn' });
    expect(langInfo('fr')).toMatchObject({ path: '/fr', html: 'fr' });
    expect(LANGS.map((item) => item.path)).toEqual(['/', '/la', '/fr']);
  });
});

/** Runs the `<head>` script of `/` against a stored choice. */
function runRedirect(stored: string | null, { throws = false } = {}) {
  const replace = vi.fn();
  const localStorage = {
    getItem: (key: string) => {
      if (throws) throw new Error('private browsing');
      return key === STORAGE_KEY ? stored : null;
    },
  };
  const location = { replace, search: '?ref=fb', hash: '#signup' };
  new Function('localStorage', 'location', REDIRECT_SCRIPT)(localStorage, location);
  return replace;
}

describe('the redirect of /', () => {
  it('sends a visitor who chose another language to its page, keeping the query and the anchor', () => {
    expect(runRedirect('fr')).toHaveBeenCalledWith('/fr?ref=fb#signup');
    expect(runRedirect('la')).toHaveBeenCalledWith('/la?ref=fb#signup');
  });

  it('stays on / otherwise, storage blocked included', () => {
    expect(runRedirect(null)).not.toHaveBeenCalled();
    expect(runRedirect('ar')).not.toHaveBeenCalled();
    expect(runRedirect('<script>')).not.toHaveBeenCalled();
    expect(runRedirect('fr', { throws: true })).not.toHaveBeenCalled();
  });
});
