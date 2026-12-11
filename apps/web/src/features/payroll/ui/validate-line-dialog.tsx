'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PAYROLL_REASON_MAX, parsePayrollAmount } from '@chantia/shared';
import { Alert, Button, Dialog, Field } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useValidatePayrollLine } from '../api/payroll.queries';
import { isolate } from '../model/isolate';
import { signed } from '../model/signed';
import { moved, validateFailure, validationBody, validationProblem, type IPayrollLineToValidate } from '../model/validation';

/** « 700.000 »: an amount as the field takes it — millimes written out. */
/** The amount as the field shows it: below 0 when the advances pass what was earned, its sign in front. */
const asTyped = (millimes: number) => {
  const size = Math.abs(millimes);
  return `${millimes < 0 ? '-' : ''}${Math.trunc(size / 1000)}.${String(size % 1000).padStart(3, '0')}`;
};

/**
 * The accountant validates a line (docs/21, « Mode de paie »): the amount
 * worked out, kept as is or corrected — a corrected one says why. The amount
 * read goes with it: if the pay moved meanwhile, the API refuses, the month
 * is read again, and the new amount is said here.
 *
 * `line` comes from the month as last read: after a refusal it carries the
 * new amount. An amount left untouched follows it; one typed stays.
 */
export function ValidateLineDialog({ month, line, onClose }: { month: string; line: IPayrollLineToValidate; onClose: () => void }) {
  const t = useTranslations('payroll.validation');
  const locale = useLocale() as Locale;
  const money = (value: number) => formatAmount(value, locale, 3);
  const validate = useValidatePayrollLine(month);
  // A refusal of an earlier opening is not this one's.
  useEffect(() => validate.reset(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [typed, setTyped] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);

  const computed = line.computedAmount;
  const amount = typed ?? asTyped(computed);
  const retained = parsePayrollAmount(amount);
  const problem = validationProblem(computed, retained, reason);
  const failure = validate.isError ? validateFailure(validate.error) : null;
  const gap = moved(line);

  const send = () => {
    setTried(true);
    if (problem !== null || retained === null) {
      return;
    }
    validate.mutate({ workerId: line.workerId, body: validationBody(computed, retained, reason) }, { onSuccess: onClose });
  };

  const said = (kind: 'reasonRequired' | 'reasonTooLong' | 'notAnAmount') => t(`problems.${kind}`, { max: PAYROLL_REASON_MAX });
  return (
    <Dialog
      open
      title={t('title', { name: isolate(line.workerName) })}
      closeLabel={t('cancel')}
      busy={validate.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={validate.isPending} loading={validate.isPending} onClick={send}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-stack">
        <p className="text-sm">{t('computed', { amount: money(computed) })}</p>
        {gap !== null && line.validation && (
          <Alert tone="info">
            {line.validation.by
              ? t('movedSince', {
                  gap: signed(gap, money),
                  amount: money(line.validation.retainedAmount),
                  name: isolate(line.validation.by.label),
                  date: formatDate(line.validation.at, locale),
                })
              : t('movedSinceNoAuthor', { gap: signed(gap, money), amount: money(line.validation.retainedAmount), date: formatDate(line.validation.at, locale) })}
          </Alert>
        )}
        <Field
          label={t('retained')}
          inputMode="decimal"
          autoComplete="off"
          required
          value={amount}
          onChange={(event) => setTyped(event.target.value)}
          error={tried && problem === 'notAnAmount' ? said('notAnAmount') : undefined}
          hint={retained !== null ? t('amountRead', { amount: money(retained) }) : t('amountHint')}
        />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {t(retained !== null && retained !== computed ? 'reasonRequired' : 'reason')}
          <textarea
            dir="auto"
            value={reason}
            rows={3}
            onChange={(event) => setReason(event.target.value)}
            className="rounded-control border border-border-strong bg-surface-raised px-3 py-2 font-normal"
          />
        </label>
        {tried && (problem === 'reasonRequired' || problem === 'reasonTooLong') && <Alert tone="danger">{said(problem)}</Alert>}
        {failure && (
          <Alert tone="danger">
            {failure.kind === 'computedChanged'
              ? failure.computed === null
                ? t('failures.computedChangedNoAmount')
                : t('failures.computedChanged', { amount: money(failure.computed) })
              : t(`failures.${failure.kind}`, { max: PAYROLL_REASON_MAX })}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}
