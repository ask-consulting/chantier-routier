import { legal } from '@/content/legal';
import type { Lang } from '@/content/copy';
import { pathOf } from '@/lib/languages';

/** The foot of every page: the two pages the stores link to, in the page's language. */
export function SiteFooter({ lang }: { lang: Lang }) {
  const t = legal[lang].footer;
  return (
    <footer className="wrap footer">
      <span>Chantia · chantia.tn</span>
      <nav className="footer-links" aria-label="Chantia">
        <a href={pathOf(lang, 'privacy')}>{t.privacy}</a>
        <a href={pathOf(lang, 'deletion')}>{t.deletion}</a>
      </nav>
    </footer>
  );
}
