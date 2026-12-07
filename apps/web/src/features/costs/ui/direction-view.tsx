'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Alert, Badge, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useDirection } from '../api/cost.queries';
import { byRisk, spentShare, partialTotal } from '../model/cost-view';

/**
 * The direction's view (docs/20, screen 4): the worksites in progress where
 * the reader holds `budget:read` — the API sends no other, and sums none —
 * the most at risk first, with their totals. Empty for one who holds it
 * nowhere: nothing to show, and nothing hidden.
 */
export function DirectionView() {
  const t = useTranslations('direction');
  const risks = useTranslations('direction.risk');
  const locale = useLocale() as Locale;
  const direction = useDirection();
  const money = (value: number | null) => formatAmount(value, locale);

  if (direction.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (direction.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const rows = byRisk(direction.data);
  if (rows.length === 0) {
    return <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />;
  }
  const budget = partialTotal(rows.map((row) => row.budget));
  const costToDate = rows.reduce((sum, row) => sum + row.costToDate, 0);
  const margin = partialTotal(rows.map((row) => row.expectedMargin));
  /** A total, said for what it holds: « on N worksites of M » when some have none. */
  const total = (part: ReturnType<typeof partialTotal>) =>
    part.sum === null ? (
      '—'
    ) : (
      <>
        {money(part.sum)}
        {part.counted < part.of && <div className="text-xs font-normal text-fg-muted">{t('totalOn', { counted: part.counted, of: part.of })}</div>}
      </>
    );
  return (
    <div className="flex flex-col gap-section">
      <p className="text-sm text-fg-muted">{t('scope', { count: rows.length })}</p>
      <Table>
        <THead>
          <tr>
            <TH>{t('worksite')}</TH>
            <TH numeric>{t('budget')}</TH>
            <TH numeric>{t('costToDate')}</TH>
            <TH numeric>{t('progress')}</TH>
            <TH numeric>{t('expectedMargin')}</TH>
            <TH>{t('end')}</TH>
            <TH>{t('alerts')}</TH>
          </tr>
        </THead>
        <tbody>
          {rows.map((row) => {
            const share = spentShare(row.costToDate, row.budget);
            const late = row.forecastEnd !== null && row.plannedEnd !== null && row.forecastEnd > row.plannedEnd;
            return (
              <TRow key={row.worksiteId}>
                <TD>
                  <Link href={`/worksites/${encodeURIComponent(row.worksiteId)}`} className="font-medium hover:text-primary hover:underline">
                    {row.name}
                  </Link>
                  <div className="font-mono text-xs text-fg-muted">{row.code}</div>
                </TD>
                <TD className="text-end tabular-nums">{row.budget === null ? t('noBudget') : money(row.budget)}</TD>
                <TD className="text-end tabular-nums">
                  {money(row.costToDate)}
                  {share !== null && <div className="text-xs text-fg-muted">{t('share', { share })}</div>}
                </TD>
                <TD className="text-end tabular-nums">{row.progress} %</TD>
                <TD className="text-end tabular-nums">{row.expectedMargin === null ? '—' : money(row.expectedMargin)}</TD>
                <TD>
                  <span className="text-sm">{formatDate(row.plannedEnd, locale)}</span>
                  {row.forecastEnd && (
                    <div className={late ? 'text-xs font-semibold text-danger' : 'text-xs text-fg-muted'}>{t('forecast', { date: formatDate(row.forecastEnd, locale) })}</div>
                  )}
                </TD>
                <TD>
                  <div className="flex flex-wrap items-center gap-1">
                    {row.risk !== null && <Badge tone={row.risk === 'late' ? 'signal' : 'danger'}>{risks(row.risk)}</Badge>}
                    {row.alertCount > 0 && <span className="text-xs text-fg-muted">{t('alertCount', { count: row.alertCount })}</span>}
                  </div>
                </TD>
              </TRow>
            );
          })}
          <TRow>
            <TD className="font-semibold">{t('total')}</TD>
            <TD className="text-end font-semibold tabular-nums">{total(budget)}</TD>
            <TD className="text-end font-semibold tabular-nums">{money(costToDate)}</TD>
            <TD />
            <TD className="text-end font-semibold tabular-nums">{total(margin)}</TD>
            <TD />
            <TD />
          </TRow>
        </tbody>
      </Table>
    </div>
  );
}
