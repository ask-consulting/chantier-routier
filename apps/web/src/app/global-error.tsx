'use client';

import './globals.css';
import { GLOBAL_ERROR_WORDS } from './global-error-words';

/**
 * The application itself could not be drawn, menu included: this takes the place
 * of the whole document, with nothing of it left to lean on — no words bundle,
 * no session, no theme. So it is said in both languages, by plain elements.
 */
export default function GlobalError() {
  return (
    <html lang="fr">
      <body className="min-h-screen bg-surface text-fg">
        <title>Chantia</title>
        <main className="mx-auto flex max-w-xl flex-col gap-10 p-6" role="alert">
          {(['fr', 'ar'] as const).map((locale) => (
            <section key={locale} lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col items-start gap-4">
              <h1 className="text-lg font-semibold">{GLOBAL_ERROR_WORDS[locale].title}</h1>
              <p className="text-sm text-fg-muted">{GLOBAL_ERROR_WORDS[locale].description}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-control bg-primary px-4 py-2 text-sm font-medium text-fg-on-accent" onClick={() => window.location.reload()}>
                  {GLOBAL_ERROR_WORDS[locale].reload}
                </button>
                <button type="button" className="rounded-control border border-border px-4 py-2 text-sm font-medium" onClick={() => window.location.assign('/')}>
                  {GLOBAL_ERROR_WORDS[locale].home}
                </button>
              </div>
            </section>
          ))}
        </main>
      </body>
    </html>
  );
}
