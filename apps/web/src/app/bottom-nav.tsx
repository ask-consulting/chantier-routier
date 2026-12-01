'use client';

import { useTranslations } from 'next-intl';
import { BottomTabBar } from '@/shared/ui';
import { CreateIcon, HomeIcon, MoreIcon, WorkerIcon, WorksiteIcon } from '@/shared/lib/icons';
import { useSession } from '@/features/auth';
import { useAddSheet } from './add-sheet';

/**
 * The phone's navigation, filled in: four places and the « + » in the middle.
 *
 * « Menu » is where everything else went — clients, equipment, materials,
 * invitations, the account, the theme and the language. They were in the
 * drawer; a drawer hides them behind a button just as well, but a page can be
 * reached with the same single tap as the four others.
 */
const TABS = [
  { href: '/', key: 'home', icon: HomeIcon },
  { href: '/my-worksites', key: 'worksitesTab', icon: WorksiteIcon },
  { href: '/team', key: 'team', icon: WorkerIcon },
  { href: '/menu', key: 'menu', icon: MoreIcon },
] as const;

export function BottomNav() {
  const t = useTranslations('nav');
  const { user } = useSession();
  const { open } = useAddSheet();

  // Signed out, there is nowhere to go: the login screen is the whole app.
  if (!user) {
    return null;
  }

  return (
    <BottomTabBar
      label={t('main')}
      items={TABS.map(({ href, key, icon }) => ({ href, icon, label: t(key) }))}
      action={
        <button
          type="button"
          onClick={open}
          aria-label={t('add')}
          className="-mt-5 grid size-14 place-items-center rounded-full border-4 border-surface-raised bg-primary text-fg-on-accent shadow-overlay transition-colors hover:bg-primary-hover"
        >
          <CreateIcon className="size-7" aria-hidden />
        </button>
      }
    />
  );
}
