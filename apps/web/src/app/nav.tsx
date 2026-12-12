'use client';

import type { ReactNode } from 'react';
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
  EquipmentLogIcon,
  LinearIcon,
  MaterialIcon,
  MeasurementIcon,
  NotificationIcon,
  PhotoIcon,
  PurchaseIcon,
  RollerIcon,
  SafetyIcon,
  SettingsIcon,
  SubcontractIcon,
  WorksiteIcon,
} from '@/shared/lib/icons';
import { SidebarNavItem } from '@/shared/ui';
import { Can, useOutsideParty, usePermissions } from '@/features/auth';
import { ACTIVITY_FEED_READY } from '@/features/activity';
import { EQUIPMENT_LOGS_READY } from '@/features/equipment-logs';
import { HSE_READY } from '@/features/hse';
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
 * only answer 403. `companyOnly`: hidden from an outside party too.
 */
export const NAV = [
  // Exact match only: `/` would otherwise prefix every path — see `SidebarNavItem`.
  { href: '/', key: 'home', Icon: HomeIcon },
  { href: '/planning', key: 'planning', Icon: CalendarIcon },
  { href: '/team', key: 'team', Icon: AttendanceIcon },
  { href: '/equipment', key: 'equipment', Icon: RollerIcon, permission: Permission.EQUIPMENT_READ },
  // Behind its flag until the API serves the logs (docs/30 §12.1).
  ...(EQUIPMENT_LOGS_READY ? [{ href: '/equipment-logs', key: 'equipmentLogs', Icon: EquipmentLogIcon, permission: Permission.WORKSITE_READ, companyOnly: true }] : []),
  { href: '/materials', key: 'materials', Icon: MaterialIcon, permission: Permission.MATERIAL_READ, companyOnly: true },
  { href: '/purchases', key: 'purchases', Icon: PurchaseIcon, permission: Permission.PURCHASE_READ },
  // Behind its flag until the API serves the contracts (docs/35, step 3).
  ...(SUBCONTRACTS_READY ? [{ href: '/subcontracts', key: 'subcontracts', Icon: SubcontractIcon, permission: Permission.PURCHASE_READ }] : []),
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
  // Whoever reports or reads the safety reports (docs/36); nothing of it while HSE_READY is closed.
  ...(HSE_READY ? [{ href: '/hse', key: 'hse', Icon: SafetyIcon, anyPermission: [Permission.HSE_REPORT, Permission.HSE_READ] }] : []),
  { href: '/worksite', key: 'worksite', Icon: WorksiteIcon },
  { href: '/feed', key: 'feed', Icon: PhotoIcon },
  { href: '/notifications', key: 'notifications', Icon: NotificationIcon },
] as const;

/** The demo's screens, with no API behind them: shown only until the real feed is open (docs/26). */
const DEMO_HREFS: ReadonlySet<string> = new Set(['/feed', '/notifications']);

/** The sections offered: the demo's left out once the real feed is open — nothing invented is shown. */
export const shownNav = () => NAV.filter(({ href }) => !(ACTIVITY_FEED_READY && DEMO_HREFS.has(href)));

/** An entry shown with any one of its permissions, held somewhere — the page itself checks this worksite. */
function AnyOf({ permissions, children }: { permissions: readonly Permission[]; children: ReactNode }) {
  const held = usePermissions();
  return <>{permissions.some((permission) => held.includes(permission)) ? children : null}</>;
}

/** An entry as its permissions allow: all of `permission`, or one of `anyPermission`, or none asked. */
export function NavGate({ entry, children }: { entry: { href: string; permission?: Permission | readonly Permission[]; anyPermission?: readonly Permission[]; companyOnly?: boolean }; children: ReactNode }) {
  const outside = useOutsideParty();
  if (entry.companyOnly && outside) {
    return null;
  }
  if (entry.permission !== undefined) {
    return <Can permission={entry.permission}>{children}</Can>;
  }
  if (entry.anyPermission !== undefined) {
    return <AnyOf permissions={entry.anyPermission}>{children}</AnyOf>;
  }
  return <>{children}</>;
}

export const SETTINGS_LINK = { href: '/settings', key: 'settings', Icon: SettingsIcon } as const;

export function NavLinks() {
  const t = useTranslations('worksiteNav');

  return (
    <>
      {shownNav().map((entry) => (
        <NavGate key={entry.href} entry={entry}>
          <SidebarNavItem href={entry.href} label={t(entry.key)} icon={entry.Icon} />
        </NavGate>
      ))}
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
