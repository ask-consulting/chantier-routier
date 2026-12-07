'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { monthOf, nextMonth, Permission, previousMonth, type IPayrollLine, type PayrollNotClosable } from '@chantia/shared';
import { Alert, Badge, Button, ButtonLink, ConfirmDialog, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { usePermission } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useClosePayrollMonth, usePayrollMonth } from '../api/payroll.queries';
import { isolate } from '../model/isolate';
import { signed } from '../model/signed';
import { formatHours, monthLabel } from '../model/month-label';

/** A 403: the right to the pay was taken back since the screen was opened — said as such, not as a failure. */
export const forbidden = (error: unknown) => error instanceof ApiError && error.status === 403;

/**
 * Why a closing was refused, as a message key. The server checks again when it
 * closes: something changed since the page was read — a day to validate, a
 * month closed meanwhile (`notReady`) — or someone closed it first
 * (`alreadyClosed`). The month is read again either way, and says why.
 */
function closeRefusal(error: unknown): string {
  const codes = error instanceof ApiError ? (error.fields ?? []).map((field) => field.code) : [];
  if (codes.includes('payroll.errors.notReady')) {
    return 'errors.notReady';
  }
  if (codes.includes('payroll.errors.alreadyClosed')) {
    return 'errors.alreadyClosed';
  }
  return forbidden(error) ? 'forbidden' : 'closeFailed';
}

/** What keeps a line from being right: counted, said, and — while any is there — the month is not closed. */
const issuesOf = (line: IPayrollLine) => line.unvalidatedDays + line.unratedDays;

/**
 * The company's pay for a month (docs/21, screen 1): a line by worker, all
 * worksites together, what is due and what is taken off. Closing freezes it;
 * not while a day is still to validate or to rate.
 */
export function PayrollMonth(props: { month: string; onMonth: (month: string) => void; onWorker: (workerId: string) => void; owed?: ReactNode }) {
  const t = useTranslations('payroll');
  // A company permission, read here: `budget:read` on every worksite does not open it (docs/21).
  const reads = usePermission(Permission.PAYROLL_READ);
  if (!reads) {
    return <EmptyState title={t('noAccess')} description={t('noAccessDescription')} />;
  }
  return <Month {...props} />;
}

function Month({ month, onMonth, onWorker, owed }: { month: string; onMonth: (month: string) => void; onWorker: (workerId: string) => void; owed?: ReactNode }) {
  const t = useTranslations('payroll');
  const managesPay = usePermission(Permission.PAYROLL_MANAGE);
  // Both company-wide, as the API asks (docs/21): this screen is only reached with `payroll:read`.
  const canClose = managesPay;
  const locale = useLocale() as Locale;
  const payroll = usePayrollMonth(month);
  const close = useClosePayrollMonth(month);
  const [confirming, setConfirming] = useState(false);
  const current = monthOf(new Date());
  const money = (value: number) => formatAmount(value, locale, 3);

  const moves = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={() => onMonth(previousMonth(month))}>
        {t('previous')}
      </Button>
      <span className="font-semibold">{monthLabel(month, locale)}</span>
      {month < current && (
        <Button variant="secondary" onClick={() => onMonth(nextMonth(month))}>
          {t('next')}
        </Button>
      )}
    </div>
  );

  if (payroll.isPending) {
    return (
      <div className="flex flex-col gap-3">
        {moves}
        <Skeleton className="h-40" />
      </div>
    );
  }
  if (payroll.isError) {
    return (
      <div className="flex flex-col gap-3">
        {moves}
        <Alert tone="danger">{t(forbidden(payroll.error) ? 'forbidden' : 'loadError')}</Alert>
      </div>
    );
  }
  const { lines, closedAt, closedByLabel, unassignedAdvances, closable } = payroll.data;
  // The API says why not (`closable`); from before it did, the days are all this screen knows.
  const why: PayrollNotClosable | null = closable
    ? closable.ok
      ? null
      : (closable.reason ?? 'daysPending')
    : lines.some((line) => issuesOf(line) > 0)
      ? 'daysPending'
      : null;
  return (
    <div className="flex flex-col gap-section">
      {moves}
      <div className="flex flex-wrap items-center gap-2">
        {closedAt ? (
          <Badge tone="success">{closedByLabel
              ? t('closed', { name: isolate(closedByLabel), date: formatDate(closedAt, locale) })
              : t('closedNoAuthor', { date: formatDate(closedAt, locale) })}</Badge>
        ) : (
          <>
            <Badge tone="neutral">{t('open')}</Badge>
            {canClose && (
              <Button
                variant="primary"
                // An empty month closes too: months close in order, and one with no pay must not hold the next.
                // Not `disabled`: a disabled button leaves the tab order, and with it the reason it is off.
                aria-disabled={why !== null ? true : undefined}
                className={why !== null ? 'cursor-not-allowed opacity-50' : undefined}
                aria-describedby={why !== null ? 'payroll-not-closable' : undefined}
                onClick={() => {
                  if (why !== null) {
                    return;
                  }
                  close.reset();
                  setConfirming(true);
                }}
              >
                {t('close')}
              </Button>
            )}
          </>
        )}
        {owed}
      </div>
      {!closedAt && why !== null && why !== 'alreadyClosed' && (
        <Alert tone="info">
          <span id="payroll-not-closable">{t(`notClosable.${why}`)}</span>
        </Alert>
      )}
      {unassignedAdvances > 0 && (
        <Alert tone="info">
          <span className="flex flex-wrap items-center gap-2">
            {t('unassignedAdvances', { count: unassignedAdvances })}
            <ButtonLink href="/expenses" variant="ghost" size="sm">
              {t('toExpenses')}
            </ButtonLink>
          </span>
        </Alert>
      )}
      {close.isError && <Alert tone="danger">{t(closeRefusal(close.error))}</Alert>}
      {lines.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyDescription')} />
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>{t('worker')}</TH>
              <TH numeric>{t('days')}</TH>
              <TH numeric>{t('hours')}</TH>
              <TH numeric>{t('gross')}</TH>
              <TH numeric>{t('advances')}</TH>
              <TH numeric>{t('net')}</TH>
              <TH />
            </tr>
          </THead>
          <tbody>
            {lines.map((line) => (
              <TRow key={line.workerId}>
                <TD>
                  <button type="button" className="text-start font-medium underline-offset-2 hover:underline" onClick={() => onWorker(line.workerId)}>
                    {line.workerName}
                  </button>
                </TD>
                <TD className="text-end tabular-nums">{line.presentDays}</TD>
                <TD className="text-end tabular-nums">
                  {formatHours(line.hours, locale)}
                  {line.extraHours > 0 && <span className="text-xs text-fg-muted"> {t('extra', { hours: formatHours(line.extraHours, locale) })}</span>}
                </TD>
                <TD className="text-end tabular-nums">{money(line.gross + line.lumpSums)}</TD>
                <TD className="text-end tabular-nums">{money(line.advances + line.carriedOwed)}</TD>
                <TD className="text-end font-semibold tabular-nums">
                  {money(line.net)}
                  {line.owedNext > 0 && <div className="text-xs font-normal text-fg-muted">{t('owedNext', { amount: money(line.owedNext) })}</div>}
                </TD>
                <TD>
                  <div className="flex flex-wrap gap-1">
                    {/* Each leads where it is put right (docs/21): the roll call, the rates, the plan. */}
                    {line.unvalidatedDays > 0 && (
                      <Link href="/team">
                        <Badge tone="signal" className="whitespace-nowrap">{t('unvalidated', { count: line.unvalidatedDays })}</Badge>
                      </Link>
                    )}
                    {line.unratedDays > 0 && (
                      <Link href={`/team/${encodeURIComponent(line.workerId)}`}>
                        <Badge tone="danger" className="whitespace-nowrap">{t('unrated', { count: line.unratedDays })}</Badge>
                      </Link>
                    )}
                    {line.pendingLumpSumTasks > 0 && (
                      <Link href="/planning">
                        <Badge tone="info" className="whitespace-nowrap">{t('pendingLumpSums', { count: line.pendingLumpSumTasks })}</Badge>
                      </Link>
                    )}
                    {line.regularization !== 0 && <Badge tone="neutral" className="whitespace-nowrap">{t('regularization', { amount: signed(line.regularization, money) })}</Badge>}
                  </div>
                </TD>
              </TRow>
            ))}
          </tbody>
        </Table>
      )}
      <ConfirmDialog
        open={confirming}
        title={t('closeTitle', { month: monthLabel(month, locale) })}
        description={
          <>
            {t('closeDescription')} {t('closeFirst')}
          </>
        }
        confirmLabel={t('close')}
        cancelLabel={t('keepOpen')}
        pending={close.isPending}
        onConfirm={() => close.mutate(undefined, { onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
