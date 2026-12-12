'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { formatQuantity, isMonth, monthOf, nextMonth, Permission, previousMonth, siteToday, type IEquipmentPeriodMachine } from '@chantia/shared';
import { Alert, Badge, Button, Card, CardBody, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { ChevronDownIcon, ChevronRightIcon } from '@/shared/lib/icons';
import { formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { useEquipmentLogs } from '../api/equipment-logs.queries';
import { logDays, logSummary, type LogDay, type LogSummary } from '../model/log-days';

/** The sums shown over the days, in order, and the unit each is read in. */
const SUMS: readonly (keyof LogSummary)[] = ['runningHours', 'breakdownHours', 'tankLiters', 'stationLiters', 'litersPerHour'];

/**
 * The worksite's equipment log (docs/30 §12.1), under `worksite:read`: a month
 * at a time, and by machine what it ran, broke down and was given, then its
 * days. Read only, and never an amount nor anything that comes from one.
 *
 * A day without a log is said; a value not noted is a dash, never 0.
 */
export function EquipmentLogs({ worksiteId }: { worksiteId: string }) {
  const t = useTranslations('equipmentLogs');
  const locale = useLocale() as Locale;
  const allowed = usePermission(Permission.WORKSITE_READ, worksiteId);
  const now = new Date();
  const current = monthOf(now);
  const asked = useSearchParams().get('month');
  const month = isMonth(asked) && asked <= current ? asked : current;
  const logs = useEquipmentLogs(worksiteId, month, allowed);

  if (!allowed) {
    return null;
  }
  // The months as Tunisia names them (« نوفمبر »), in Latin digits like every figure here.
  const label = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-TN-u-nu-latn' : 'fr-TN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
  const href = (to: string) => `/equipment-logs?month=${to}`;

  return (
    <div className="flex flex-col gap-section">
      <nav className="flex items-center justify-between gap-2" aria-label={t('months')}>
        <Link href={href(previousMonth(month))} className="flex min-h-11 items-center gap-1 text-sm font-medium">
          <ChevronRightIcon className="size-4 rotate-180 rtl:rotate-0" aria-hidden />
          {t('previous')}
        </Link>
        <span className="font-semibold capitalize" aria-live="polite">
          {label}
        </span>
        {month < current ? (
          <Link href={href(nextMonth(month))} className="flex min-h-11 items-center gap-1 text-sm font-medium">
            {t('next')}
            <ChevronRightIcon className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        ) : (
          <span aria-hidden className="w-16" />
        )}
      </nav>
      {logs.isPending ? (
        <Skeleton className="h-48" />
      ) : logs.isError ? (
        <div className="flex flex-col items-start gap-3">
          <Alert tone="danger">{t('loadError')}</Alert>
          <Button variant="secondary" loading={logs.isFetching} onClick={() => void logs.refetch()}>
            {t('retry')}
          </Button>
        </div>
      ) : logs.data.machines.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <>
          <p className="text-sm text-fg-muted">{t('gapHint')}</p>
          {logs.data.machines.map((machine) => (
            <MachineLogs key={machine.equipmentId} machine={machine} today={siteToday(now)} />
          ))}
        </>
      )}
    </div>
  );
}

function MachineLogs({ machine, today }: { machine: IEquipmentPeriodMachine; today: string }) {
  const t = useTranslations('equipmentLogs');
  const figure = useFigure();
  const days = logDays(machine, today);
  const missing = days.filter((day) => day.log === null).length;
  const summary = logSummary(machine.logs);
  const titleId = `machine-${machine.equipmentId}`;

  return (
    <Card role="region" aria-labelledby={titleId}>
      <CardBody className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 id={titleId} className="min-w-0 break-words font-semibold">
            {machine.fleetNumber && (
              <span className="font-mono text-xs text-fg-muted">
                <bdi>{machine.fleetNumber}</bdi> ·{' '}
              </span>
            )}
            <bdi>{machine.designation}</bdi>
          </h2>
          {missing > 0 && <Badge tone="signal">{t('missingDays', { count: missing })}</Badge>}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-5">
          {SUMS.map((sum) => (
            <div key={sum}>
              <dt className="text-xs text-fg-muted">{t(sum)}</dt>
              <dd className="font-medium tabular-nums">{figure(summary[sum])}</dd>
            </div>
          ))}
        </dl>
        {days.length > 0 && (
          <details className="group text-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium [&::-webkit-details-marker]:hidden">
              <ChevronDownIcon className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
              {t('showDays', { count: days.length })}
            </summary>
            <DayTable days={days} />
            <DayCards days={days} />
          </details>
        )}
      </CardBody>
    </Card>
  );
}

/** A figure as noted; a dash when it was not. */
function useFigure(): (value: number | null) => string {
  const locale = useLocale() as Locale;
  return (value) => (value === null ? '—' : formatQuantity(value, locale));
}

/** The gap with its sign: the meter ran more (+) or less (-) than the hours logged. Set left to right, or Arabic moves the sign. */
function Gap({ value }: { value: number | null }) {
  const figure = useFigure();
  return (
    <span dir="ltr">
      {value !== null && value > 0 && '+'}
      {figure(value)}
    </span>
  );
}

/** From `xl`: nine columns beside the side menu, which a tablet would have to scroll sideways for. */
function DayTable({ days }: { days: LogDay[] }) {
  const t = useTranslations('equipmentLogs');
  const locale = useLocale() as Locale;
  const figure = useFigure();
  return (
    <div className="hidden xl:block">
      <Table>
        <THead>
          <tr>
            <TH>{t('day')}</TH>
            <TH numeric>{t('meter')}</TH>
            <TH numeric>{t('gap')}</TH>
            <TH numeric>{t('runningHours')}</TH>
            <TH numeric>{t('breakdownHours')}</TH>
            <TH numeric>{t('tankLiters')}</TH>
            <TH numeric>{t('stationLiters')}</TH>
            <TH>{t('note')}</TH>
            <TH>{t('by')}</TH>
          </tr>
        </THead>
        <tbody>
          {days.map(({ date, log, gap }) => (
            <TRow key={date}>
              <TD className="whitespace-nowrap">{formatDate(date, locale)}</TD>
              {log === null ? (
                <TD colSpan={8} className="text-signal-on-subtle">
                  {t('noLog')}
                </TD>
              ) : (
                <>
                  <TD numeric>{figure(log.meterReading)}</TD>
                  <TD numeric>
                    <Gap value={gap} />
                  </TD>
                  <TD numeric>{figure(log.runningHours)}</TD>
                  <TD numeric>{figure(log.breakdownHours)}</TD>
                  <TD numeric>{figure(log.tankLiters)}</TD>
                  <TD numeric>{figure(log.stationLiters)}</TD>
                  <TD className="min-w-40 whitespace-pre-wrap break-words">{log.note ? <bdi>{log.note}</bdi> : '—'}</TD>
                  <TD>{log.byLabel === null ? t('deletedAccount') : <bdi>{log.byLabel}</bdi>}</TD>
                </>
              )}
            </TRow>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function DayCards({ days }: { days: LogDay[] }) {
  const t = useTranslations('equipmentLogs');
  const locale = useLocale() as Locale;
  const figure = useFigure();
  return (
    <ul className="flex flex-col divide-y divide-border xl:hidden">
      {days.map(({ date, log, gap }) => (
        <li key={date} className="flex flex-col gap-2 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{formatDate(date, locale)}</span>
            {log === null && <span className="text-signal-on-subtle">{t('noLog')}</span>}
          </div>
          {log !== null && (
            <>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                {(
                  [
                    ['meter', figure(log.meterReading)],
                    ['gap', <Gap key="gap" value={gap} />],
                    ['runningHours', figure(log.runningHours)],
                    ['breakdownHours', figure(log.breakdownHours)],
                    ['tankLiters', figure(log.tankLiters)],
                    ['stationLiters', figure(log.stationLiters)],
                  ] as const
                ).map(([name, value]) => (
                  <div key={name}>
                    <dt className="text-xs text-fg-muted">{t(name)}</dt>
                    <dd className="tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {log.note && (
                <p className="whitespace-pre-wrap break-words">
                  <bdi>{log.note}</bdi>
                </p>
              )}
              <p className="text-xs text-fg-muted">
                {t('by')} : {log.byLabel === null ? t('deletedAccount') : <bdi>{log.byLabel}</bdi>}
              </p>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
