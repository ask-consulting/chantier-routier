export const THEME_STORAGE_KEY = 'chantia.theme';

/**
 * Runs before React hydrates, so the page never paints in the wrong theme.
 *
 * Inlined in the document head as a blocking script: anything asynchronous —
 * including a `useEffect` — happens after the first paint, and the flash of a
 * white page on a dark theme is exactly what we are avoiding. Kept to a few
 * lines for that reason.
 *
 * In a module of its own, never one marked `'use client'`: the layout would
 * then hand the browser a reference to load instead of the text, and React
 * would stop inside <head> to wait for it, resume at the wrong place and draw
 * the whole page again (#418, facebook/react#35494).
 */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem('${THEME_STORAGE_KEY}');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme = stored === 'light' || stored === 'dark' ? stored : (prefersDark ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
  } catch (e) {
    document.documentElement.dataset.theme = 'light';
  }
})();
`;
