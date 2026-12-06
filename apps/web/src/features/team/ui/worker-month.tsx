'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { isMonth, monthOf, nextMonth, previousMonth } from '@chantia/shared';
import { Alert, Badge, ButtonLink, Card, EmptyState, Skeleton } from '@/shared/ui';
import { BackIcon, ChevronRightIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { useWorkerMonth } from '../api/team.queries';

/**
 * The month asked for in the address, if it is one — or this month, on the
 * site's clock. A value that is not a month never reaches the API.
 */
export function monthAsked(raw: string | null, now: Date = new Date()): string {
  return isMonth(raw) ? raw : monthOf(now);
}

/**
 * A worker's month on the current worksite: the days recorded, present or
 * not, on which task, validated or not — and what they come to, only when the
 * API says it (`pay`, for those who read budgets). Nothing of pay is worked
 * out here: the web shows what the API computed at the rates frozen on the
 * days.
 */
export function WorkerMonth({ worksiteId, workerId }: { worksiteId: string; workerId: string }) {
  const t = useTranslations('workerMonth');
  const locale = useLocale() as Locale;
  const current = monthOf(new Date());
  const month = monthAsked(useSearchParams().get('month'));
  const data = useWorkerMonth(worksiteId, workerId, month);
  const href = (to: string) => `/team/${encodeURIComponent(workerId)}/month?month=${to}`;
  const label = new Intl.DateTimeFormat(intlLocale(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );

  const back = (
    <ButtonLink href="/team" variant="ghost" size="sm" className="-ms-3">
      <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
      {t('back')}
    </ButtonLink>
  );

  if (data.isPending) {
    return <Skeleton className="mx-auto h-80 w-full max-w-xl rounded-2xl" />;
  }
  if (data.isError) {
    const missing = data.error instanceof ApiError && data.error.status === 404;
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
        <div>{back}</div>
        {missing ? <EmptyState title={t('notFound')} /> : <Alert tone="danger">{t('loadError')}</Alert>}
      </div>
    );
  }

  const worker = data.data;
  const present = worker.days.filter((day) => day.present).length;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <div>{back}</div>
      <header className="flex flex-col gap-0.5">
        <h1 className="text-2xl font-semibold tracking-tight">{worker.workerName}</h1>
        {worker.qualification && <p className="text-sm text-fg-muted">{worker.qualification}</p>}
      </header>

      <nav className="flex items-center justify-between gap-2" aria-label={t('months')}>
        <Link href={href(previousMonth(month))} className="flex items-center gap-1 text-sm font-medium" aria-label={t('previous')}>
          <ChevronRightIcon className="size-4 rotate-180 rtl:rotate-0" aria-hidden />
          {t('previous')}
        </Link>
        <span className="font-semibold capitalize" aria-live="polite">
          {label}
        </span>
        {month < current ? (
          <Link href={href(nextMonth(month))} className="flex items-center gap-1 text-sm font-medium" aria-label={t('next')}>
            {t('next')}
            <ChevronRightIcon className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        ) : (
          <span aria-hidden className="w-16" />
        )}
      </nav>

      <Card className="flex flex-col gap-1 p-4">
        <p className="text-sm">{t('daysPresent', { count: present })}</p>
        {worker.pay && (
          <p className="text-sm">
            {t('pay')} <span className="font-semibold tabular-nums">{formatAmount(worker.pay.total, locale, 3)}</span>
            {worker.pay.daysByTask > 0 && <span className="block text-xs text-fg-muted">{t('daysByTask', { count: worker.pay.daysByTask })}</span>}
          </p>
        )}
      </Card>

      {worker.days.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-surface border border-border" aria-label={t('days')}>
          {worker.days.map((day) => (
            <li key={day.date} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="flex flex-col">
                <span className="text-sm font-medium">{formatDate(day.date, locale)}</span>
                <span className="text-xs text-fg-muted">{day.task?.label ?? t('onWorksite')}</span>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={day.present ? 'success' : 'danger'}>{day.present ? t('present') : t('absent')}</Badge>
                {day.validated && <Badge tone="neutral">{t('validated')}</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
