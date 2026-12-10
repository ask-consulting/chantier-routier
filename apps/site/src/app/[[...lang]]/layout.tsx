import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
// Bundled rather than fetched: the build must not depend on a font server.
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/readex-pro';
import '../globals.css';
import { legal } from '@/content/legal';
import { LANGS, REDIRECT_SCRIPT, ROUTES, langInfo, pathOf, routeOf } from '@/lib/languages';

type Params = Promise<{ lang?: string[] }>;

/** Each page in `/`, `/la` and `/fr`, and nothing else: the site is exported as plain files. */
export function generateStaticParams() {
  return ROUTES.map((lang) => ({ lang }));
}
export const dynamicParams = false;

const OG_LOCALE = { ar: 'ar_TN', la: 'fr_TN', fr: 'fr_TN' } as const;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang, page } = routeOf((await params).lang) ?? { lang: 'ar', page: 'home' };
  const text = page === 'home' ? null : legal[lang][page];
  return {
    metadataBase: new URL('https://chantia.tn'),
    title: text ? (text.title.includes('Chantia') ? text.title : `${text.title} · Chantia`) : 'Chantia · شوف التأخير قبل ما يكلّفك',
    description:
      text?.description ??
      'Planning, pointage, paie, matières, engins et contrôle : le coût réel de chaque chantier en Tunisie, tâche par tâche.',
    alternates: {
      canonical: pathOf(lang, page),
      // One page per language: search engines show each reader theirs.
      languages: Object.fromEntries(LANGS.map((item) => [item.html, pathOf(item.id, page)])),
    },
    openGraph: {
      title: 'Chantia',
      description: 'Voyez le retard avant qu’il vous coûte.',
      url: `https://chantia.tn${pathOf(lang, page)}`,
      siteName: 'Chantia',
      locale: OG_LOCALE[lang],
      type: 'website',
    },
  };
}

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Params;
}) {
  const route = routeOf((await params).lang);
  if (!route) {
    notFound();
  }
  const { lang, page } = route;
  return (
    <html lang={langInfo(lang).html} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <head>
        {/* Only on `/`: a link to a page in a language opens it in that language. */}
        {lang === 'ar' && page === 'home' && <script dangerouslySetInnerHTML={{ __html: REDIRECT_SCRIPT }} />}
      </head>
      <body>{children}</body>
    </html>
  );
}
