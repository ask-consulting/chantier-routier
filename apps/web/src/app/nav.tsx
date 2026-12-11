'use client';

import { useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import {
  AttendanceIcon,
  CalendarIcon,
  ChecklistIcon,
  CostIcon,
  ExpenseIcon,
  JournalIcon,
  HomeIcon,
  LinearIcon,
  MaterialIcon,
  MeasurementIcon,
  NotificationIcon,
  PhotoIcon,
  PurchaseIcon,
  RollerIcon,
  SettingsIcon,
  SubcontractIcon,
  WorksiteIcon,
} from '@/shared/lib/icons';
import { SidebarNavItem } from '@/shared/ui';
import { Can } from '@/features/auth';
import { SUBCONTRACTS_READY } from '@/features/subcontracts';

/**
 * The current worksite's sections — the one list, rendered by the desktop rail
 * and, minus what the tab bar holds, by the phone's « Menu ».
 *
 * Everything here is about the worksite chosen in the switcher. What is not —
 * the company's worksites, clients, workers, fleet, catalogue, accounts — is in
 * Paramètres (`settings/settings-shell.tsx`), reached from the bottom of the
 * rail.
 *
 * An entry with a permission is hidden from whoever lacks it: its page would
 * only answer 403.
 */
export const NAV = [
  // Exact match only: `/` would otherwise prefix every path — see `SidebarNavItem`.
  { href: '/', key: 'home', Icon: HomeIcon },
  { href: '/planning', key: 'planning', Icon: CalendarIcon },
  { href: '/team', key: 'team', Icon: AttendanceIcon },
  { href: '/equipment', key: 'equipment', Icon: RollerIcon, permission: Permission.EQUIPMENT_READ },
  { href: '/materials', key: 'materials', Icon: MaterialIcon, permission: Permission.MATERIAL_READ },
  { href: '/purchases', key: 'purchases', Icon: PurchaseIcon, permission: Permission.PURCHASE_READ },
  // Behind its flag until the API serves the contracts (docs/35, step 3).
  ...(SUBCONTRACTS_READY
    ? ([{ href: '/subcontracts', key: 'subcontracts', Icon: SubcontractIcon, permission: Permission.PURCHASE_READ }] as const)
    : []),
  { href: '/expenses', key: 'expenses', Icon: ExpenseIcon, permission: Permission.EXPENSE_READ },
  { href: '/journal', key: 'journal', Icon: JournalIcon, permission: Permission.JOURNAL_READ },
  { href: '/contract', key: 'contract', Icon: ChecklistIcon, permission: Permission.CONTRACT_READ },
  { href: '/measurements', key: 'measurements', Icon: MeasurementIcon, permission: Permission.MEASUREMENT_READ },
  // The schedule's items along the road: the worksite and its schedule both read.
  {
    href: '/linear',
    key: 'linear',
    Icon: LinearIcon,
    permission: [Permission.WORKSITE_READ, Permission.CONTRACT_READ],
  },
  // The figures for whoever reads the worksite; the money inside, only with budget:read.
  { href: '/costs', key: 'costs', Icon: CostIcon, permission: Permission.WORKSITE_READ },
  { href: '/worksite', key: 'worksite', Icon: WorksiteIcon },
  { href: '/feed', key: 'feed', Icon: PhotoIcon },
  { href: '/notifications', key: 'notifications', Icon: NotificationIcon },
] as const;

export const SETTINGS_LINK = { href: '/settings', key: 'settings', Icon: SettingsIcon } as const;

export function NavLinks() {
  const t = useTranslations('worksiteNav');

  return (
    <>
      {NAV.map(({ href, key, Icon, ...rest }) => {
        const item = <SidebarNavItem key={href} href={href} label={t(key)} icon={Icon} />;
        return 'permission' in rest ? (
          <Can key={href} permission={rest.permission}>
            {item}
          </Can>
        ) : (
          item
        );
      })}
    </>
  );
}

/** Paramètres, at the foot of the rail: away from the worksite's sections, like an administration area. */
export function SettingsLink() {
  const t = useTranslations('worksiteNav');
  return (
    <SidebarNavItem href={SETTINGS_LINK.href} label={t(SETTINGS_LINK.key)} icon={SETTINGS_LINK.Icon} />
  );
}
