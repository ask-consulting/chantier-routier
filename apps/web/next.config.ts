import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const nextConfig: NextConfig = {
  // Transpile the shared workspace package (types, enums, business calcs).
  transpilePackages: ['@chantia/shared'],

  /**
   * The invitation page carries a credential in its address — the token, in
   * the fragment now (#166), in the path for links sent before. No page of it
   * tells another site where it came from.
   */
  async headers() {
    return ['/invitation', '/invitation/:path*'].map((source) => ({
      source,
      headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
    }));
  },

  /**
   * The addresses that moved when the interface took a current worksite: the
   * company's lists went to Paramètres, and « Mes chantiers » became the
   * switcher. Bookmarks and links in old e-mails still land somewhere sensible.
   * Not permanent: these paths may mean something else one day.
   */
  async redirects() {
    return [
      { source: '/worksites', destination: '/settings/worksites', permanent: false },
      { source: '/my-worksites', destination: '/', permanent: false },
      { source: '/my-worksites/:id', destination: '/worksites/:id', permanent: false },
      { source: '/clients', destination: '/settings/clients', permanent: false },
      { source: '/workers', destination: '/settings/workers', permanent: false },
      { source: '/users/invitations', destination: '/settings/invitations', permanent: false },
    ];
  },
};

/** Points the plugin at our config, which resolves the locale from a cookie. */
const withNextIntl = createNextIntlPlugin('./src/shared/i18n/request.ts');

export default withNextIntl(nextConfig);
