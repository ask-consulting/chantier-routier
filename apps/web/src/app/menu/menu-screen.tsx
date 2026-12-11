'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Avatar, Button, Card } from '@/shared/ui';
import { LogoutIcon } from '@/shared/lib/icons';
import { LocaleSwitcher } from '@/shared/i18n/locale-switcher';
import { ThemeToggle } from '@/shared/theme/theme-toggle';
import { Can, CompanySwitcher, useAccountTitle, useSession } from '@/features/auth';
import { SETTINGS_LINK, shownNav } from '../nav';

/**
 * The « Menu » tab: who you are, the current worksite's other sections as
 * tiles, Paramètres, and the language and theme.
 *
 * The tiles are the side rail's list (`nav.tsx`), minus what the tab bar
 * already shows — one list, so a section added to the rail appears here too.
 * The same permissions hide the same tiles.
 */
const IN_TAB_BAR = new Set<string>(['/', '/planning', '/team']);

const TILE =
  'flex min-h-21 flex-col justify-between gap-2 rounded-xl bg-surface-raised p-3 font-semibold shadow-raised transition-shadow hover:shadow-overlay';

export function MenuScreen() {
  const t = useTranslations('worksiteNav');
  const tNav = useTranslations('nav');
  const tMenu = useTranslations('menu');
  const tRole = useTranslations('userRole');
  const tSession = useTranslations('session');
  const { user, signOut } = useSession();
  const title = useAccountTitle(user ? tRole(user.role) : '');

  if (!user) {
    return null;
  }

  const fullName = `${user.firstName} ${user.lastName}`;
  const sections = [...shownNav().filter(({ href }) => !IN_TAB_BAR.has(href)), SETTINGS_LINK];

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">{tNav('menu')}</h1>

      <Card className="flex items-center gap-3 p-3">
        <Avatar name={fullName} size="lg" decorative />
        <div className="flex min-w-0 flex-col">
          <span className="font-semibold">{fullName}</span>
          <span className="text-sm text-fg-muted">{title}</span>
        </div>
      </Card>

      <CompanySwitcher />

      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {sections.map(({ href, key, Icon, ...rest }) => {
          const tile = (
            <li key={href}>
              <Link href={href} className={TILE}>
                <Icon className="size-6 text-primary" aria-hidden />
                {t(key)}
              </Link>
            </li>
          );
          return 'permission' in rest ? (
            <Can key={href} permission={rest.permission}>
              {tile}
            </Can>
          ) : (
            tile
          );
        })}
      </ul>

      <Card className="flex flex-col gap-4 p-4">
        <h2 className="font-semibold">{tMenu('settings')}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{tMenu('language')}</span>
          <LocaleSwitcher />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-fg-muted">{tMenu('theme')}</span>
          <ThemeToggle />
        </div>
        {/* Not `UserMenu`: it repeats the name and the role, which the card at
          * the top of this page already shows. */}
        <div className="border-t border-border pt-3">
          <Button variant="ghost" className="w-full text-danger" onClick={() => void signOut()}>
            <LogoutIcon className="size-4" aria-hidden />
            {tSession('signOut')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
