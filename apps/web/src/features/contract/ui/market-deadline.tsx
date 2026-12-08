'use client';

import { useLocale, useTranslations } from 'next-intl';
import { daysUntil, Permission, siteToday } from '@chantia/shared';
import { usePermission } from '@/features/auth';
import { formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import type { Locale } from '@/shared/i18n/config';
import { useWorksiteContract } from '../api/contract.queries';

/**
 * The market's last day and how far it is (docs/28), as the phone says it
 * (#476): « Fin du marché : … · J-12 », the last day said so, the days late
 * once past — on the site's calendar. Without the order to start, its time
 * alone. Nothing without `contract:read` on the worksite — never asked for —
 * nor without a market sheet, nor while it is read.
 */
export function MarketDeadline({ worksiteId }: { worksiteId: string }) {
  const sees = usePermission(Permission.CONTRACT_READ, worksiteId);
  return sees ? <Deadline worksiteId={worksiteId} /> : null;
}

function Deadline({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('contract.deadline');
  const locale = useLocale() as Locale;
  const sheet = useWorksiteContract(worksiteId).data;
  if (!sheet) {
    return null;
  }
  if (sheet.contractualEndDate === null) {
    return sheet.durationDays === null ? null : <p className="text-sm text-fg-muted">{`${t('duration', { count: sheet.durationDays })} · ${t('noOrder')}`}</p>;
  }
  const left = daysUntil(sheet.contractualEndDate, siteToday(new Date()));
  const when = left === null ? null : left > 0 ? t('left', { count: left }) : left === 0 ? t('lastDay') : t('late', { count: -left });
  const end = t('end', { day: formatDate(sheet.contractualEndDate, locale) });
  return <p className={cn('text-sm', left !== null && left < 0 ? 'font-medium text-danger' : 'text-fg-muted')}>{when ? `${end} · ${when}` : end}</p>;
}
