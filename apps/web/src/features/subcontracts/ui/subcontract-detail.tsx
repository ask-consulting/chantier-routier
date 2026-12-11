'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ISubcontract } from '@chantia/shared';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Skeleton } from '@/shared/ui';
import { useAmendments, type useStatements } from '../api/subcontract.queries';
import type { LeafLine } from '../model/subcontract-form';

/**
 * One contract, opened: the lines it covers with the planning's progress,
 * every statement, newest first, and — with the money only — its amendments.
 * Names and reasons are isolated (`<bdi>`): typed in one script, shown in another.
 */
export function SubcontractDetail({
  subcontract,
  leaves,
  statements,
}: {
  subcontract: ISubcontract;
  leaves: readonly LeafLine[];
  statements: ReturnType<typeof useStatements>;
}) {
  const t = useTranslations('subcontracts');
  const locale = useLocale() as Locale;
  const seesMoney = subcontract.amount !== undefined;
  const amendments = useAmendments(subcontract.id, seesMoney);
  const byLabel = (label: string | null) => (label === null ? t('deletedAccount') : <bdi>{label}</bdi>);

  return (
    <div className="flex flex-col gap-4 border-t border-border pt-4">
      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">{t('coveredTasks')}</h3>
        <ul className="flex flex-col gap-1 text-sm">
          {subcontract.taskIds.map((id) => {
            const leaf = leaves.find((one) => one.id === id);
            return (
              <li key={id} className="flex justify-between gap-3">
                {leaf ? <bdi>{leaf.label}</bdi> : <span className="text-fg-muted">{t('unknownTask')}</span>}
                {leaf && <span className="tabular-nums text-fg-muted">{t('percentValue', { percent: leaf.progress })}</span>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">{t('statements')}</h3>
        {statements.isPending && <Skeleton className="h-12" />}
        {statements.isError && <Alert tone="danger">{t('loadError')}</Alert>}
        {statements.data?.length === 0 && <p className="text-sm text-fg-muted">{t('noStatement')}</p>}
        <ol className="flex flex-col gap-2 text-sm">
          {statements.data?.map((statement) => (
            <li key={statement.id} className="flex flex-col gap-0.5">
              <span>
                <span className="font-medium tabular-nums">{t('percentValue', { percent: statement.percent })}</span>
                {' · '}
                {formatDate(statement.on, locale)}
                {' · '}
                {byLabel(statement.byLabel)}
                {statement.amount !== undefined && (
                  <span className="tabular-nums text-fg-muted"> · {formatAmount(statement.amount, locale, 3)}</span>
                )}
              </span>
              {statement.reason !== null && (
                <span className="text-fg-muted">
                  {t('reasonIs')} <bdi className="whitespace-pre-wrap">{statement.reason}</bdi>
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>

      {seesMoney && (
        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">{t('amendments')}</h3>
          {amendments.isPending && <Skeleton className="h-12" />}
          {amendments.isError && <Alert tone="danger">{t('loadError')}</Alert>}
          {amendments.data?.length === 0 && <p className="text-sm text-fg-muted">{t('noAmendment')}</p>}
          <ol className="flex flex-col gap-2 text-sm">
            {amendments.data?.map((amendment) => (
              <li key={amendment.id} className="flex flex-col gap-0.5">
                <span>
                  <span className="tabular-nums">
                    {t('amendmentFromTo', {
                      from: formatAmount(amendment.previousAmount, locale, 3),
                      to: formatAmount(amendment.amount, locale, 3),
                    })}
                  </span>
                  {' · '}
                  {formatDate(amendment.at, locale)}
                  {' · '}
                  {byLabel(amendment.byLabel)}
                </span>
                <span className="text-fg-muted">
                  {t('reasonIs')} <bdi className="whitespace-pre-wrap">{amendment.reason}</bdi>
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
