import Image from 'next/image';
import type { Lang } from '@/content/copy';
import { legal, LEGAL_UPDATED, type LegalPageId } from '@/content/legal';
import { config } from '@/lib/config';
import { withEmail, mailtoOf } from '@/lib/legal';
import { LANGS, pathOf } from '@/lib/languages';
import { SiteFooter } from './site-footer';

/**
 * The privacy policy or the account deletion page, in one language: plain
 * text, no script, no form — the only way to write is the visitor's own mail app.
 */
export function LegalPageView({ lang, page }: { lang: Lang; page: LegalPageId }) {
  const text = legal[lang][page];
  const email = config.email;
  const mail = (
    <p>
      <a className="btn btn-yellow btn-small" href={mailtoOf(email, text.mail.subject)}>
        {/* The address stays left to right in an Arabic sentence. */}
        {withEmail(text.mail.label, '')}
        <bdi dir="ltr">{email}</bdi>
      </a>
    </p>
  );
  return (
    <div id="top">
      <header className="wrap header">
        <a className="brand" href={pathOf(lang, 'home')}>
          <Image src="/logo.svg" alt="" width={42} height={42} />
          <span>Chantia</span>
        </a>
        <div className="nav">
          <div className="langs" role="group" aria-label="Langue">
            {LANGS.map((item) => (
              <a
                key={item.id}
                href={pathOf(item.id, page)}
                hrefLang={item.html}
                lang={item.html}
                className="lang"
                aria-current={lang === item.id ? 'page' : undefined}
              >
                {item.label}
              </a>
            ))}
          </div>
        </div>
      </header>

      <main className="wrap legal">
        <h1 className="display">{text.title}</h1>
        <p className="muted-on-ink">
          <time dateTime={LEGAL_UPDATED}>{text.updated}</time>
        </p>
        <p className="lead">{text.intro}</p>
        {page === 'deletion' && mail}
        {text.sections.map((section) => {
          const List = section.ordered ? 'ol' : 'ul';
          return (
            <section key={section.title}>
              <h2>{section.title}</h2>
              <List>
                {section.items.map((item) => (
                  <li key={item}>{withEmail(item, email)}</li>
                ))}
              </List>
            </section>
          );
        })}
        {page === 'privacy' && mail}
      </main>

      <SiteFooter lang={lang} />
    </div>
  );
}
