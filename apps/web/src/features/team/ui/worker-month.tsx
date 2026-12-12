'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { isMonth, monthOf, nextMonth, Permission, previousMonth, siteToday } from '@chantia/shared';
import { Alert, Badge, ButtonLink, Card, Dialog, EmptyState, Skeleton } from '@/shared/ui';
import { BackIcon, CheckIcon, ChevronRightIcon, ErrorIcon, SuccessIcon, WarningIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { intlLocale, type Locale } from '@/shared/i18n/config';
import { ApiError } from '@/shared/api/http-client';
import { usePermission } from '@/features/auth';
import { useAttendanceDay, useWorkerMonth } from '../api/team.queries';
import { autoReason } from '../model/absence';
import { monthSummary, monthWeeks, type CalendarDay, type DayStatus } from '../model/month-calendar';

/**
 * The month asked for in the address, if it is one — or this month, on the
 * site's clock. A value that is not a month never reaches the API.
 */
export function monthAsked(raw: string | null, now: Date = new Date()): string {
  return isMonth(raw) ? raw : monthOf(now);
}

/** A name or a date in a sentence: isolated, so it keeps its place in an Arabic one. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/** Each status has its colour, its icon and its word: never the colour alone. */
const LOOK: Record<DayStatus, { cell: string; Icon: typeof SuccessIcon | null }> = {
  present: { cell: 'bg-success-subtle text-success-on-subtle', Icon: SuccessIcon },
  absent: { cell: 'bg-danger-subtle text-danger-on-subtle', Icon: ErrorIcon },
  unrecorded: { cell: 'bg-signal-subtle text-signal-on-subtle', Icon: WarningIcon },
  nonWorking: { cell: 'bg-surface-muted text-fg-muted', Icon: null },
  upcoming: { cell: 'bg-surface-raised text-fg-subtle', Icon: null },
};

/**
 * A worker's month on the current worksite, as a calendar from Monday to
 * Sunday: each day present, absent, not recorded, at rest or to come, with
 * its task and whether it is validated; a day opens its detail. On a narrow
 * screen, the days recorded as a list.
 *
 * What the month comes to is shown only to one who reads the pay
 * (`payroll:read`), and only as the API computed it at the rates frozen on
 * the days. The kind of an absence and the half-day (docs/21) will sit under
 * the status word; nothing of them is guessed here.
 */
export function WorkerMonth({ worksiteId, workerId }: { worksiteId: string; workerId: string }) {
  const t = useTranslations('workerMonth');
  const locale = useLocale() as Locale;
  const current = monthOf(new Date());
  const today = siteToday(new Date());
  const month = monthAsked(useSearchParams().get('month'));
  const data = useWorkerMonth(worksiteId, workerId, month);
  const readsPay = usePermission(Permission.PAYROLL_READ);
  const [opened, setOpened] = useState<CalendarDay | null>(null);
  const href = (to: string) => `/team/${encodeURIComponent(workerId)}/month?month=${to}`;
  const label = new Intl.DateTimeFormat(intlLocale(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    // 2026-11-30 is a Monday.
    new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 30 + index))),
  );

  const absenceOf = useAbsenceWords();
  // Absent: on no worksite — a task only if the day kept one.
  const placeOf = ({ record }: CalendarDay) => record?.task?.label ?? (record?.present ? t('onWorksite') : null);

  const back = (
    <ButtonLink href="/team" variant="ghost" size="sm" className="-ms-3">
      <BackIcon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
      {t('back')}
    </ButtonLink>
  );

  if (data.isPending) {
    return <Skeleton className="mx-auto h-80 w-full max-w-3xl rounded-2xl" />;
  }
  if (data.isError) {
    const missing = data.error instanceof ApiError && data.error.status === 404;
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
        <div>{back}</div>
        {missing ? <EmptyState title={t('notFound')} /> : <Alert tone="danger">{t('loadError')}</Alert>}
      </div>
    );
  }

  const worker = data.data;
  const weeks = monthWeeks(month, worker.days, today);
  const summary = monthSummary(weeks);
  const dayLabel = (cell: CalendarDay) =>
    [
      formatDate(cell.date, locale),
      t(`status.${cell.status}`),
      absenceOf(cell),
      placeOf(cell),
      cell.record ? (cell.record.validated ? t('validated') : t('pending')) : null,
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
      <div>{back}</div>
      <header className="flex flex-col gap-0.5">
        <h1 className="text-2xl font-semibold tracking-tight">{worker.workerName}</h1>
        {worker.qualification && <p className="text-sm text-fg-muted">{worker.qualification}</p>}
      </header>

      <nav className="flex items-center justify-between gap-2" aria-label={t('months')}>
        <Link href={href(previousMonth(month))} className="flex min-h-11 items-center gap-1 text-sm font-medium" aria-label={t('previous')}>
          <ChevronRightIcon className="size-4 rotate-180 rtl:rotate-0" aria-hidden />
          {t('previous')}
        </Link>
        <span className="font-semibold capitalize" aria-live="polite">
          {label}
        </span>
        {month < current ? (
          <Link href={href(nextMonth(month))} className="flex min-h-11 items-center gap-1 text-sm font-medium" aria-label={t('next')}>
            {t('next')}
            <ChevronRightIcon className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        ) : (
          <span aria-hidden className="w-16" />
        )}
      </nav>

      <Card className="flex flex-wrap gap-x-6 gap-y-1 p-4 text-sm">
        <p>{t('daysPresent', { count: summary.present })}</p>
        <p>{t('daysAbsent', { count: summary.absent })}</p>
        {summary.unrecorded > 0 && <p className="text-signal-on-subtle">{t('daysUnrecorded', { count: summary.unrecorded })}</p>}
        {summary.recorded > 0 && <p>{t('validatedOf', { validated: summary.validated, recorded: summary.recorded })}</p>}
        {readsPay && worker.pay && (
          <p className="basis-full">
            {t('pay')} <span className="font-semibold tabular-nums">{formatAmount(worker.pay.total, locale)}</span>
            {worker.pay.daysByTask > 0 && <span className="block text-xs text-fg-muted">{t('daysByTask', { count: worker.pay.daysByTask })}</span>}
          </p>
        )}
      </Card>

      <table className="hidden w-full table-fixed border-separate border-spacing-1 sm:table">
        <caption className="sr-only">{t('calendar', { month: label })}</caption>
        <thead>
          <tr>
            {weekdays.map((weekday) => (
              <th key={weekday} scope="col" className="pb-1 text-xs font-medium text-fg-muted">
                {weekday}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, index) => (
            <tr key={index}>
              {week.map((cell, at) => (
                <td key={cell?.date ?? `blank-${at}`} className="h-24 p-0 align-top">
                  {cell && <DayCell cell={cell} label={dayLabel(cell)} onOpen={() => setOpened(cell)} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {worker.days.length === 0 ? (
        <div className="sm:hidden">
          <EmptyState title={t('empty')} />
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-surface border border-border sm:hidden" aria-label={t('days')}>
          {weeks
            .flat()
            .filter((cell): cell is CalendarDay => cell?.record != null)
            .map((cell) => (
              <li key={cell.date}>
                <button type="button" onClick={() => setOpened(cell)} className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2.5 text-start">
                  <span className="flex flex-col">
                    <span className="text-sm font-medium">{formatDate(cell.date, locale)}</span>
                    <span className="text-xs text-fg-muted">{[placeOf(cell), absenceOf(cell)].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge tone={cell.record!.present ? 'success' : 'danger'}>{t(`status.${cell.status}`)}</Badge>
                    <Badge tone="neutral">{cell.record!.validated ? t('validated') : t('pending')}</Badge>
                  </span>
                </button>
              </li>
            ))}
        </ul>
      )}

      <DayDetail worksiteId={worksiteId} workerId={workerId} day={opened} onClose={() => setOpened(null)} />
    </div>
  );
}

/** Why absent, and for how much of the day — `null` for none, or for one nobody gave a reason to. */
function useAbsenceWords(): (cell: CalendarDay) => string | null {
  const t = useTranslations('team.absence');
  return ({ record }) => (record?.absence ? `${t(`kind.${record.absence.kind}`)} · ${t(`part.${record.absence.part}`)}` : null);
}

function DayCell({ cell, label, onOpen }: { cell: CalendarDay; label: string; onOpen: () => void }) {
  const t = useTranslations('workerMonth');
  const { cell: look, Icon } = LOOK[cell.status];
  const absence = useAbsenceWords()(cell);
  const body = (
    <>
      <span className="text-sm font-semibold tabular-nums">{cell.day}</span>
      <span className="flex items-center gap-1 text-xs font-medium">
        {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
        {t(`status.${cell.status}`)}
      </span>
      {absence && <span className="w-full text-[11px] leading-tight">{absence}</span>}
      {cell.record && (
        <span className="flex items-center gap-1 text-[11px]">
          {cell.record.validated && <CheckIcon className="size-3 shrink-0" aria-hidden />}
          {cell.record.validated ? t('validated') : t('pending')}
        </span>
      )}
    </>
  );
  const box = `flex h-full w-full flex-col items-start gap-0.5 rounded-control p-1.5 text-start ${look}`;
  // To come: nothing to open yet.
  return cell.status === 'upcoming' ? (
    <div className={box} aria-label={label}>
      {body}
    </div>
  ) : (
    <button type="button" className={`${box} hover:ring-2 hover:ring-border-strong focus-visible:ring-2 focus-visible:ring-primary`} aria-label={label} onClick={onOpen}>
      {body}
    </button>
  );
}

/** A day opened: its task, its hours, who validated it, what was corrected — read from the roll call of that day. */
function DayDetail({ worksiteId, workerId, day, onClose }: { worksiteId: string; workerId: string; day: CalendarDay | null; onClose: () => void }) {
  const t = useTranslations('workerMonth');
  const locale = useLocale() as Locale;
  const roll = useAttendanceDay(day ? worksiteId : null, day?.date ?? '');
  const mayRecord = usePermission(Permission.TIMESHEET_MANAGE, worksiteId);
  const mayCorrect = usePermission(Permission.TIMESHEET_CORRECT, worksiteId);
  const absenceOf = useAbsenceWords();
  const absence = day ? absenceOf(day) : null;
  const tTeam = useTranslations('team');
  const entry = roll.data?.entries.find((candidate) => candidate.workerId === workerId);
  const validated = Boolean(roll.data?.validatedAt);
  const mayChange = validated ? mayCorrect : mayRecord;

  return (
    <Dialog open={day !== null} title={day ? formatDate(day.date, locale) : ''} closeLabel={t('close')} onClose={onClose}>
      {day && (
        <div className="flex flex-col gap-3 text-sm">
          <p className="font-medium">{[t(`status.${day.status}`), absence].filter(Boolean).join(' · ')}</p>
          {day.record ? (
            <>
              {(day.record.task || day.record.present) && <p>{day.record.task?.label ?? t('onWorksite')}</p>}
              {roll.isPending && <Skeleton className="h-10 w-full" />}
              {entry?.hours != null && entry.present && <p>{t('hours', { hours: entry.hours })}</p>}
              {roll.data &&
                (validated ? (
                  <p>{t('validatedBy', { name: isolate(roll.data.validatedBy ?? '—'), at: isolate(formatDate(roll.data.validatedAt, locale)) })}</p>
                ) : (
                  <p className="text-fg-muted">{t('notValidated')}</p>
                ))}
              {entry && entry.corrections.length > 0 && (
                <div className="flex flex-col gap-1">
                  <h3 className="font-semibold">{t('corrections')}</h3>
                  <ul className="flex flex-col gap-1">
                    {entry.corrections.map(({ id, correctedBy, correctedAt, reason }) => {
                      const auto = autoReason(reason);
                      return (
                        <li key={id}>
                          {t('correction', {
                            name: isolate(correctedBy),
                            at: isolate(formatDate(correctedAt, locale)),
                            reason: isolate(auto ? tTeam(auto) : reason),
                          })}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          ) : (
            day.status !== 'nonWorking' && <p className="text-fg-muted">{t('nothingKept')}</p>
          )}
          {mayChange && day.status !== 'upcoming' && (
            <div>
              <ButtonLink href={`/team?date=${day.date}`} variant="secondary" size="sm">
                {validated ? t('correctInRollCall') : t('openRollCall')}
              </ButtonLink>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
