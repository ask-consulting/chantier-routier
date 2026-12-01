'use client';

import { Logo } from '@/shared/brand';
import { cn } from '@/shared/lib/cn';
import { LocaleSwitcher } from '@/shared/i18n/locale-switcher';
import { ThemeToggle } from '@/shared/theme/theme-toggle';
import { useSession } from '@/features/auth';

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
 * **Signed in on a phone, the bar holds the logo and nothing else.** The
 * navigation is the tab bar at the bottom (`bottom-nav.tsx`), under the thumb;
 * the account, the theme and the language are in its « Menu » tab. The drawer
 * that used to open from here is gone: it hid every destination behind a button.
 */
export function AppHeader() {
  const { user } = useSession();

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
        <Logo />

        {/* Signed out: no menu to hold them, so they stay in the bar. */}
        {!user && (
          <div className="flex items-center gap-2">
            <LocaleSwitcher />
            <ThemeToggle />
          </div>
        )}
      </div>
    </header>
  );
}
