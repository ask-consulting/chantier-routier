'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Permission, RateChangeScope, type IRateChange } from '@chantia/shared';
import { Alert, Avatar, Badge, ButtonLink, Card, EmptyState, Skeleton, toneFor } from '@/shared/ui';
import { BackIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { rateOf, usePayrollRates } from '@/shared/api/payroll-rates';
import { usePermission } from '@/features/auth';
import { useRateHistory, useWorker } from '../api/team.queries';

/**
 * A worker's file, as a profile: the face, the trade, the rate — and the
 * history of every rate they have had, on their file, a worksite or a task,
 * with the day each started and why. Rates are pay: the rate and its history
 * are shown to whoever may read the pay (`payroll:read`), and to nobody else.
 */
export function MemberPage({ memberId }: { memberId: string }) {
  const t = useTranslations('member');
  const locale = useLocale() as Locale;
  // A worker's rates span every worksite they were on: that is the pay, a company permission —
  // never `budget:read` on some worksite, which would show rates paid elsewhere (docs/21).
  const seesMoney = usePermission(Permission.PAYROLL_READ);
  const rate = rateOf(usePayrollRates(seesMoney).data, memberId);
  const worker = useWorker(memberId);
  const history = useRateHistory(memberId, seesMoney);

  const back = (
    <ButtonLink href="/team" variant="ghost" size="sm" className="-ms-3">
      <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
      {t('back')}
    </ButtonLink>
  );

  if (worker.isPending) {
    return <Skeleton className="mx-auto h-80 w-full max-w-xl rounded-2xl" />;
  }
  if (!worker.data) {
    const missing = worker.error instanceof ApiError && worker.error.status === 404;
    return missing ? (
      <EmptyState title={t('notFound')} action={<ButtonLink href="/team">{t('back')}</ButtonLink>} />
    ) : (
      <Alert tone="danger">{t('loadError')}</Alert>
    );
  }

  const member = worker.data;
  const where = (line: IRateChange) =>
    line.scope === RateChangeScope.WORKER
      ? t('scope.worker')
      : line.scope === RateChangeScope.TASK
        ? `${line.worksiteName ?? ''} · ${line.taskLabel ?? t('scope.removedTask')}`
        : (line.worksiteName ?? '');

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <div>{back}</div>

      <Card className="flex flex-col items-center gap-3 p-5 text-center">
        <Avatar
          name={member.name}
          tone={toneFor(member.id)}
          size="xl"
          decorative
          className="size-24 text-3xl"
        />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{member.name}</h1>
          <p className="text-fg-muted">{member.qualification ?? t('noQualification')}</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Badge tone={member.active ? 'success' : 'neutral'} dot>
            {member.active ? t('active') : t('inactive')}
          </Badge>
          {seesMoney && rate != null && <Badge tone="info">{t('hourlyRate', { rate: formatAmount(rate, locale, 3) })}</Badge>}
        </div>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t('historyTitle')}</h2>
        {!seesMoney ? (
          <p className="text-sm text-fg-muted">{t('historyHidden')}</p>
        ) : history.isPending ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : history.isError ? (
          <Alert tone="danger">{t('loadError')}</Alert>
        ) : (history.data ?? []).length === 0 ? (
          <p className="text-sm text-fg-muted">{t('historyEmpty')}</p>
        ) : (
          <ol className="flex flex-col">
            {history.data!.map((line) => (
              <li key={line.id} className="flex flex-col gap-0.5 border-t border-border py-3 first:border-t-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{where(line)}</span>
                  <span className="text-sm text-fg-muted">
                    {t('from', { date: formatDate(line.effectiveFrom, locale) })}
                  </span>
                </div>
                <p className="text-sm">
                  {line.previousRate === null ? (
                    <span className="text-fg-muted">{t('started')} </span>
                  ) : (
                    <span className="text-fg-muted line-through">
                      {formatAmount(line.previousRate, locale, 3)}
                    </span>
                  )}{' '}
                  <span className="font-semibold">{formatAmount(line.rate, locale, 3)}</span>{' '}
                  <span className="text-fg-muted">{t(`per.${line.payMode}`)}</span>
                </p>
                {line.reason && <p className="text-sm text-fg-muted">« {line.reason} »</p>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
