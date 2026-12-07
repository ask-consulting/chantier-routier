'use client';

import type { ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Permission } from '@chantia/shared';
import { Alert, Badge, Button, Card, CardBody, EmptyState, Skeleton, Table, TD, TH, THead, TRow } from '@/shared/ui';
import { usePermission } from '@/features/auth';
import { forbidden } from './payroll-month';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePayStatement } from '../api/payroll.queries';
import { isolate } from '../model/isolate';
import { signed } from '../model/signed';
import { formatHours, monthLabel } from '../model/month-label';

/**
 * A worker's month, line by line (docs/21, screen 2): worksite by worksite and
 * task by task at the frozen rates, the lump sums of tasks validated, the
 * advances, what is paid back, the regularizations. A statement — not a legal
 * payslip until the accountant has said what one holds; the page says so.
 */
export function PayStatement(props: { month: string; workerId: string; onBack: () => void; owed?: ReactNode }) {
  const t = useTranslations('payroll');
  // A company permission, read here: no statement is asked without it.
  if (!usePermission(Permission.PAYROLL_READ)) {
    return <EmptyState title={t('noAccess')} description={t('noAccessDescription')} />;
  }
  return <Statement {...props} />;
}

function Statement({ month, workerId, onBack, owed }: { month: string; workerId: string; onBack: () => void; owed?: ReactNode }) {
  const t = useTranslations('payroll');
  const modes = useTranslations('payroll.modes');
  const locale = useLocale() as Locale;
  const statement = usePayStatement(month, workerId);
  const money = (value: number) => formatAmount(value, locale, 3);

  if (statement.isPending) {
    return <Skeleton className="h-40" />;
  }
  if (statement.isError) {
    return <Alert tone="danger">{t(forbidden(statement.error) ? 'forbidden' : 'loadError')}</Alert>;
  }
  const s = statement.data;
  // Taken off: its sign kept with its figure, one left-to-right piece, so an Arabic sentence
  // never parts them; with no author known, nobody is named rather than « — ».
  const off = (value: number) => `\u2066−\u00a0${money(value)}\u2069`;
  // A sum added, one left-to-right piece too: the figure and its currency never parted by an Arabic sentence.
  const sum = (value: number) => `\u2066${money(value)}\u2069`;
  const advanceLine = (advance: (typeof s.advances)[number]) => {
    const values = { date: formatDate(advance.date, locale), amount: off(advance.amount) };
    // Each name isolated only where its sentence says it.
    const on = advance.worksiteName ? { ...values, worksite: isolate(advance.worksiteName) } : null;
    if (advance.givenByLabel) {
      const name = isolate(advance.givenByLabel);
      return on ? t('advanceOn', { ...on, name }) : t('advance', { ...values, name });
    }
    return on ? t('advanceOnNoAuthor', on) : t('advanceNoAuthor', values);
  };
  // What the days not validated yet are worth: listed above, not in the due — said, so the lines add up.
  const waiting = s.lines.filter((line) => !line.validated).reduce((sum, line) => sum + line.amount, 0);
  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Button variant="secondary" onClick={onBack}>
          {t('backToMonth')}
        </Button>
        <Button variant="secondary" onClick={() => window.print()}>
          {t('print')}
        </Button>
        {owed}
      </div>
      <h3 className="text-lg font-semibold">{t('statementTitle', { name: isolate(s.workerName), month: monthLabel(s.month, locale) })}</h3>
      <Alert tone="info">{t('notAPayslip')}</Alert>
      {/* Closed, its totals are those frozen; the detail below is read again now (docs/21, D1). */}
      {s.recomputedDiffers && <Alert tone="signal">{t('recomputedDiffers')}</Alert>}
      <Table>
        <THead>
          <tr>
            <TH>{t('worksite')}</TH>
            <TH>{t('task')}</TH>
            <TH>{t('mode')}</TH>
            <TH numeric>{t('rate')}</TH>
            <TH numeric>{t('days')}</TH>
            <TH numeric>{t('hours')}</TH>
            <TH numeric>{t('amount')}</TH>
          </tr>
        </THead>
        <tbody>
          {/* Only lump sums this month, no day: said, rather than an empty table. */}
          {s.lines.length === 0 && (
            <TRow>
              <TD colSpan={7} className="text-fg-muted">
                {t('noDays')}
              </TD>
            </TRow>
          )}
          {s.lines.map((line) => (
            <TRow key={`${line.worksiteId}-${line.taskId ?? 'site'}-${line.payMode ?? 'none'}-${line.rate ?? 'none'}-${line.validated}`}>
              <TD>{line.worksiteName}</TD>
              <TD>
                {line.taskLabel ?? t('noTask')}
                {/* Shown, not paid yet: it enters the due once the foreman validates it. */}
                {!line.validated && (
                  <Badge tone="signal" className="ms-2">
                    {t('toValidate')}
                  </Badge>
                )}
              </TD>
              <TD>{line.payMode === null ? '—' : modes(line.payMode)}</TD>
              <TD className="text-end tabular-nums">{line.rate === null ? <span className="text-danger">{t('noRate')}</span> : money(line.rate)}</TD>
              <TD className="text-end tabular-nums">{line.days}</TD>
              <TD className="text-end tabular-nums">{formatHours(line.hours, locale)}</TD>
              <TD className={line.validated ? 'text-end tabular-nums' : 'text-end tabular-nums text-fg-muted line-through'}>
                {money(line.amount)}
              </TD>
            </TRow>
          ))}
        </tbody>
      </Table>
      <Card>
        <CardBody className="flex flex-col gap-1 text-sm">
          {s.lumpSums.map((lump) => (
            <p key={lump.taskId}>{t('lumpSum', { task: isolate(lump.taskLabel), worksite: isolate(lump.worksiteName), date: formatDate(lump.validatedOn, locale), amount: sum(lump.amount) })}</p>
          ))}
          {s.reimbursements.map((back) => (
            <p key={back.id}>{t('reimbursement', { date: formatDate(back.paidOn, locale), amount: money(back.amount) })}</p>
          ))}
          {s.regularizations.map((reg) => (
            <p key={reg.month}>{t('regularizationOf', { month: monthLabel(reg.month, locale), amount: signed(reg.amount, money) })}</p>
          ))}
          {s.advances.map((advance) => (
            <p key={advance.expenseId}>{advanceLine(advance)}</p>
          ))}
          {waiting > 0 && <p className="text-fg-muted">{t('unvalidatedAmount', { amount: money(waiting) })}</p>}
          {s.carriedOwed > 0 && <p>{t('carriedOwed', { amount: money(s.carriedOwed) })}</p>}
          <p className="pt-2 font-semibold">{t('netLine', { amount: money(s.net) })}</p>
          {s.owedNext > 0 && <p>{t('owedNext', { amount: money(s.owedNext) })}</p>}
        </CardBody>
      </Card>
    </div>
  );
}
