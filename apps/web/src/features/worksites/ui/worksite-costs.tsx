'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Alert, Badge, Skeleton } from '@/shared/ui';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useWorksiteCosts } from '../api/worksite.queries';
import { varianceTone } from '../model/worksite-display';

/**
 * What the worksite costs, by source, against its budget — labour, expenses,
 * the machines assigned to it over their whole booked period, and what was
 * received on order.
 *
 * Mounted only for a reader with `budget:read`; the API refuses anyone else.
 * Refreshed on its own when a machine is booked or moved: its query key sits
 * under `['worksites']`, which the planning invalidates.
 */
export function WorksiteCosts({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('worksites');
  const locale = useLocale() as Locale;
  const { data, isPending, isError } = useWorksiteCosts(worksiteId, true);

  if (isPending) {
    return <Skeleton className="h-28" />;
  }
  if (isError || !data) {
    return <Alert tone="danger">{t('costsError')}</Alert>;
  }

  const lines: [label: string, amount: number, hint?: string][] = [
    [t('laborCost'), data.laborCost],
    // Not the sum of the expenses listed: a subcontract counts by its certified work (docs/35 §3.5).
    [t('expensesCost'), data.expensesCost, t('expensesCostHint')],
    [t('equipmentCost'), data.equipmentCost],
    // What was received on order, at the order's price: part of the total, so shown with it.
    [t('purchasesCost'), data.purchasesCost],
  ];

  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
      {lines.map(([label, amount, hint]) => (
        <div key={label} className="contents">
          <dt className="text-fg-muted">
            {label}
            {hint && <span className="block text-xs">{hint}</span>}
          </dt>
          <dd className="text-end tabular-nums">{formatAmount(amount, locale)}</dd>
        </div>
      ))}
      <dt className="border-t border-border pt-1 font-medium">{t('actualCost')}</dt>
      <dd className="border-t border-border pt-1 text-end font-medium tabular-nums">
        {formatAmount(data.actualCost, locale)}
      </dd>
      <dt className="text-fg-muted">{t('budget')}</dt>
      <dd className="text-end tabular-nums">{formatAmount(data.totalBudget, locale)}</dd>
      {data.unratedDays > 0 && (
        <p className="col-span-2 pt-1 text-xs text-fg-muted">{t('unratedDays', { count: data.unratedDays })}</p>
      )}
      {data.unpricedAssignments > 0 && (
        <p className="col-span-2 pt-1 text-xs text-fg-muted">{t('unpricedAssignments', { count: data.unpricedAssignments })}</p>
      )}
      {data.variance !== null && (
        <>
          <dt className="text-fg-muted">{t('variance')}</dt>
          <dd className="text-end">
            <Badge tone={varianceTone(data.variance)}>{formatAmount(data.variance, locale)}</Badge>
          </dd>
        </>
      )}
    </dl>
  );
}
