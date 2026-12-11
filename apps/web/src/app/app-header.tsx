'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Logo } from '@/shared/brand';
import { NotificationIcon } from '@/shared/lib/icons';
import { DEMO_UNREAD } from '@/features/notifications';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { cn } from '@/shared/lib/cn';
import { LocaleSwitcher } from '@/shared/i18n/locale-switcher';
import { ThemeToggle } from '@/shared/theme/theme-toggle';
import { useSession, useSaveLocale } from '@/features/auth';
import { WorksiteSwitcher } from '@/features/my-worksites';

/**
 * The top bar — the logo on a phone, and the whole chrome of the signed-out
 * screens at any width.
 *
 * It hides itself on desktop *only once there is a session*, because that is
 * exactly when the rail appears and carries the same things. On the login page
 * there is no rail, so the bar stays: otherwise a visitor on a desktop would
 * lose the language and theme controls, which is the one screen where somebody
 * may badly need to switch to Arabic.
 *
 * **Signed in on a phone, the bar holds the current worksite and the bell.**
 * The worksite replaces the logo: it is what every tab below is about, and the
 * way to another worksite is one tap on it. The
 * navigation is the tab bar at the bottom (`bottom-nav.tsx`), under the thumb;
 * the account, the theme and the language are in its « Menu » tab. The drawer
 * that used to open from here is gone: it hid every destination behind a button.
 */
export function AppHeader() {
  // The language chosen, kept on the account too: notifications and emails follow it.
  const saveLocale = useSaveLocale();
  const { user } = useSession();
  const t = useTranslations('nav');

  return (
    <header
      className={cn(
        'border-b border-border bg-surface-raised',
        // Stays at the top while the feed scrolls under it, like the tab bar
        // stays at the bottom.
        user && 'sticky top-0 z-20 lg:hidden',
      )}
    >
      <div className="mx-auto flex max-w-content items-center justify-between px-gutter py-3 lg:px-gutter-lg">
        {user ? (
          <div className="min-w-0 flex-1 pe-3">
            <WorksiteSwitcher variant="bar" />
          </div>
        ) : (
          <Logo />
        )}

        {/* The bell: the one thing worth a glance before the tab bar. */}
        {/* Demo notifications, with no API behind them: no bell once the real feed is open (docs/26). */}
        {user && !ACTIVITY_FEED_READY && (
          <Link
            href="/notifications"
            aria-label={t('notificationsCount', { count: DEMO_UNREAD })}
            className="relative grid size-10 place-items-center rounded-full bg-surface-muted text-fg"
          >
            <NotificationIcon className="size-5" aria-hidden />
            {DEMO_UNREAD > 0 && (
              <span
                aria-hidden
                className="absolute -end-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-2xs font-semibold text-fg-on-accent"
              >
                {DEMO_UNREAD}
              </span>
            )}
          </Link>
        )}

        {/* Signed out: no menu to hold them, so they stay in the bar. */}
        {!user && (
          <div className="flex items-center gap-2">
            <LocaleSwitcher onChosen={saveLocale} />
            <ThemeToggle />
          </div>
        )}
      </div>
    </header>
  );
}
