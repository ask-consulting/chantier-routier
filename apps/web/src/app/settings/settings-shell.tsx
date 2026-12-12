'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import { useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import {
  AccountIcon,
  BackIcon,
  BudgetIcon,
  ClientIcon,
  CostIcon,
  DeliveryIcon,
  DevicesIcon,
  EmailIcon,
  ExpenseIcon,
  MaterialIcon,
  OrganizationIcon,
  PasswordIcon,
  PreferencesIcon,
  RollerIcon,
  WorkerIcon,
  WorksiteIcon,
} from '@/shared/lib/icons';
import { cn } from '@/shared/lib/cn';
import { Can } from '@/features/auth';
import { StorageNotice } from '@/features/organization';
import { REIMBURSEMENTS_READY } from '@/features/reimbursements';

interface Entry {
  href: string;
  key: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  permission?: Permission;
}

/**
 * Everything that is not about one worksite, grouped like an administration
 * area: the company's worksites and clients, its people, machines and
 * materials, who has an account, and one's own preferences.
 *
 * Each entry is gated by the permission its screen already needs: a section
 * whose page would answer 403 is not shown.
 */
export const SETTINGS: readonly { group: string; entries: readonly Entry[] }[] = [
  {
    group: 'company',
    entries: [
      {
        href: '/settings/organization',
        key: 'organization',
        Icon: OrganizationIcon,
        permission: Permission.ORGANIZATION_READ,
      },
      { href: '/settings/worksites', key: 'worksites', Icon: WorksiteIcon },
      // The worksites' money, side by side: shown to one who holds budget:read somewhere; the list holds only those.
      { href: '/settings/direction', key: 'direction', Icon: CostIcon, permission: Permission.BUDGET_READ },
      { href: '/settings/clients', key: 'clients', Icon: ClientIcon, permission: Permission.CLIENT_READ },
      {
        href: '/settings/suppliers',
        key: 'suppliers',
        Icon: DeliveryIcon,
        permission: Permission.SUPPLIER_READ,
      },
    ],
  },
  {
    group: 'resources',
    entries: [
      { href: '/settings/workers', key: 'workers', Icon: WorkerIcon, permission: Permission.WORKER_READ },
      // A company permission: budget:read on every worksite does not open it (docs/21).
      { href: '/settings/payroll', key: 'payroll', Icon: BudgetIcon, permission: Permission.PAYROLL_READ },
      // What the company owes those who paid from their pocket: company-wide too (docs/21, step E).
      ...(REIMBURSEMENTS_READY ? [{ href: '/settings/reimbursements', key: 'reimbursements', Icon: ExpenseIcon, permission: Permission.PAYROLL_READ }] : []),
      {
        href: '/settings/equipment',
        key: 'equipment',
        Icon: RollerIcon,
        permission: Permission.EQUIPMENT_READ,
      },
      {
        href: '/settings/materials',
        key: 'materials',
        Icon: MaterialIcon,
        permission: Permission.MATERIAL_READ,
      },
    ],
  },
  {
    group: 'access',
    entries: [
      { href: '/settings/users', key: 'users', Icon: WorkerIcon, permission: Permission.USER_READ },
      {
        href: '/settings/profiles',
        key: 'profiles',
        Icon: AccountIcon,
        permission: Permission.USER_READ,
      },
      {
        href: '/settings/externals',
        key: 'externals',
        Icon: ClientIcon,
        permission: Permission.USER_READ,
      },
      {
        href: '/settings/invitations',
        key: 'invitations',
        Icon: EmailIcon,
        permission: Permission.USER_READ,
      },
    ],
  },
  {
    group: 'me',
    entries: [
      { href: '/settings/preferences', key: 'preferences', Icon: PreferencesIcon },
      { href: '/settings/password', key: 'password', Icon: PasswordIcon },
      { href: '/settings/devices', key: 'devices', Icon: DevicesIcon },
    ],
  },
];

function gated(entry: Entry, node: ReactNode) {
  return entry.permission ? (
    <Can key={entry.href} permission={entry.permission}>
      {node}
    </Can>
  ) : (
    node
  );
}

/** The sections, as a menu beside the page (`rail`) or as the index's tiles (`tiles`). */
export function SettingsNav({ variant }: { variant: 'rail' | 'tiles' }) {
  const t = useTranslations('settingsNav');
  const pathname = usePathname();

  return (
    <nav aria-label={t('title')} className="flex flex-col gap-5">
      {SETTINGS.map(({ group, entries }) => (
        <div key={group} className="flex flex-col gap-1">
          <h2 className="px-3 text-2xs font-bold uppercase tracking-wide text-fg-muted">
            {t(`group.${group}`)}
          </h2>
          <ul className={cn(variant === 'tiles' ? 'grid gap-2 sm:grid-cols-2' : 'flex flex-col gap-0.5')}>
            {entries.map((entry) => {
              const active = pathname === entry.href || pathname.startsWith(`${entry.href}/`);
              const { Icon } = entry;
              return gated(
                entry,
                <li key={entry.href}>
                  <Link
                    href={entry.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-3 font-medium transition-colors',
                      variant === 'rail' && 'h-10 rounded-control px-3 text-sm',
                      variant === 'rail' &&
                        (active
                          ? 'bg-primary-subtle text-primary-on-subtle'
                          : 'text-fg-muted hover:bg-surface-muted hover:text-fg'),
                      variant === 'tiles' &&
                        'rounded-xl bg-surface-raised p-4 shadow-raised hover:shadow-overlay',
                    )}
                  >
                    <Icon
                      className={cn('shrink-0', variant === 'tiles' ? 'size-5 text-primary' : 'size-4')}
                      aria-hidden
                    />
                    <span className="flex flex-col">
                      {t(`entry.${entry.key}`)}
                      {variant === 'tiles' && (
                        <span className="text-sm font-normal text-fg-muted">{t(`hint.${entry.key}`)}</span>
                      )}
                    </span>
                  </Link>
                </li>,
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * The area's frame: on a wide screen its menu stays beside every page, like an
 * administration area; on a phone the index is the menu, and each page has its
 * way back to it.
 */
export function SettingsShell({ children }: { children: ReactNode }) {
  const t = useTranslations('settingsNav');
  const pathname = usePathname();
  const index = pathname === '/settings';

  return (
    <div className="flex flex-col gap-section lg:flex-row lg:items-start">
      {!index && (
        <aside className="hidden w-60 shrink-0 lg:sticky lg:top-section lg:block">
          <p className="mb-4 px-3 text-lg font-semibold">{t('title')}</p>
          <SettingsNav variant="rail" />
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {!index && (
          <Link
            href="/settings"
            className="-ms-1 flex w-fit items-center gap-1.5 text-sm font-medium text-fg-muted hover:text-fg lg:hidden"
          >
            <BackIcon className="size-4 rtl:rotate-180" aria-hidden />
            {t('title')}
          </Link>
        )}
        {/* That page says it itself, with the figures. */}
        {pathname !== '/settings/organization' && <StorageNotice />}
        {children}
      </div>
    </div>
  );
}
