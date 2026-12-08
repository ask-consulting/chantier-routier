'use client';

import { useTranslations } from 'next-intl';
import { BottomTabBar } from '@/shared/ui';
import { CalendarIcon, CreateIcon, HomeIcon, MoreIcon, WorkerIcon } from '@/shared/lib/icons';
import { useSession } from '@/features/auth';
import { useAddSheet } from './add-sheet';

/**
 * The phone's navigation, filled in: four places of the current worksite and
 * the « + » in the middle. The worksite itself is switched from the top bar.
 *
 * « Menu » holds the worksite's other sections, Paramètres and the account.
 */
const TABS = [
  { href: '/', key: 'home', icon: HomeIcon },
  { href: '/planning', key: 'planning', icon: CalendarIcon },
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
