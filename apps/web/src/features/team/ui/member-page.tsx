'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Avatar, Button, ButtonLink, Card, EmptyState } from '@/shared/ui';
import { BackIcon, BudgetIcon, MobilePhoneIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { cn } from '@/shared/lib/cn';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { amountDue, daysWorked, DEMO_TEAM, detailsOf, monthGrid, type DayState } from '../model/team';

/** The month shown: the last full one of the demonstration. */
const YEAR = 2026;
const MONTH = 10;

const DAY: Record<DayState, string> = {
  present: 'bg-success text-fg-on-accent',
  absent: 'border border-danger bg-danger-subtle text-danger-on-subtle',
  rest: 'bg-surface-muted text-fg-muted',
  blank: '',
};

/**
 * A worker's page, as a profile: the face, what they do and where, two
 * buttons — call, give an advance — then the month: days worked, what is owed,
 * and a calendar where present days are filled and absent ones outlined.
 */
export function MemberPage({ memberId }: { memberId: string }) {
  const t = useTranslations('member');
  const locale = useLocale() as Locale;
  const member = DEMO_TEAM.find((candidate) => candidate.id === memberId);

  if (!member) {
    return <EmptyState title={t('notFound')} action={<ButtonLink href="/team">{t('back')}</ButtonLink>} />;
  }

  const details = detailsOf(member.id);
  const cells = monthGrid(YEAR, MONTH, details.absentDays);
  const days = daysWorked(cells);
  const monthName = new Intl.DateTimeFormat(intlLocale(locale), { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(YEAR, MONTH, 1)),
  );
  // Monday first, in the reader's language: 2026-11-02 is a Monday.
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'narrow', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2026, 10, 2 + index)),
    ),
  );

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-3">
      <div>
        <ButtonLink href="/team" variant="ghost" size="sm" className="-ms-3">
          <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
          {t('back')}
        </ButtonLink>
      </div>
      <p className="text-xs text-fg-muted">{t('demoNotice')}</p>

      <Card className="flex flex-col items-center gap-3 p-5 text-center">
        <Avatar name={member.name} tone={member.tone} size="xl" decorative className="size-24 text-3xl" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{member.name}</h1>
          <p className="text-fg-muted">
            {member.role} · {details.worksites.find((worksite) => worksite.current)?.name}
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2">
          <ButtonLink href={`tel:${details.phone.replace(/\s/g, '')}`} variant="primary" className="h-11">
            <MobilePhoneIcon className="size-4 shrink-0" aria-hidden />
            {t('call')}
          </ButtonLink>
          <Button className="h-11" disabled title={t('soon')}>
            <BudgetIcon className="size-4 shrink-0" aria-hidden />
            {t('advance')}
          </Button>
        </div>
      </Card>

      {/* A list on a phone, three columns from `sm`: three amounts side by side
        * do not fit 360px without running into each other. */}
      <Card className="p-4">
        <dl className="grid gap-3 sm:grid-cols-3">
          {[
            [t('days', { count: days }), t('worked', { month: monthName })],
            [
              formatAmount(amountDue(days, details.dailyRate, details.advance), locale),
              t('due', { rate: formatAmount(details.dailyRate, locale) }),
            ],
            [formatAmount(details.advance, locale), t('advanced')],
          ].map(([value, label]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 sm:flex-col sm:justify-start sm:gap-0">
              <dt className="order-2 text-sm text-fg-muted sm:text-xs">{label}</dt>
              <dd className="order-1 text-xl font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="font-semibold">{t('presence', { month: monthName })}</h2>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-fg-muted" aria-hidden>
          {weekdays.map((day, index) => (
            <span key={index}>{day}</span>
          ))}
        </div>
        <ol className="grid grid-cols-7 gap-1">
          {cells.map((cell, index) => (
            <li
              key={index}
              className={cn('grid h-9 place-items-center rounded-control text-sm font-semibold', DAY[cell.state])}
            >
              {cell.day !== null && (
                <>
                  <span aria-hidden>{cell.day}</span>
                  <span className="sr-only">
                    {cell.day} {monthName} : {t(`state.${cell.state}`)}
                  </span>
                </>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-4 text-xs text-fg-muted">
          {(['present', 'absent', 'rest'] as const).map((state) => (
            <span key={state} className="flex items-center gap-1.5">
              <span className={cn('size-3 rounded-sm', DAY[state])} aria-hidden />
              {t(`state.${state}`)}
            </span>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col p-4">
        <h2 className="mb-1 font-semibold">{t('worksites')}</h2>
        <ul>
          {details.worksites.map((worksite) => (
            <li key={worksite.name} className="flex items-center gap-3 border-t border-border py-3 first:border-t-0">
              <Avatar name={worksite.name} tone={worksite.current ? 'info' : 'neutral'} decorative />
              <span className="flex flex-col">
                <span className="font-medium">{worksite.name}</span>
                <span className="text-sm text-fg-muted">
                  {t(worksite.current ? 'since' : 'past', { date: formatDate(worksite.since, locale) })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
