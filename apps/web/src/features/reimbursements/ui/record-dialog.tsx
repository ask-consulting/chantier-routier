'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { parseExpenseAmount, REIMBURSEMENT_EARLIEST_DAY, siteToday, type IReimbursementBalance, type ReimbursementVia } from '@chantia/shared';
import { Alert, Button, Dialog, Field } from '@/shared/ui';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useRecordReimbursement } from '../api/reimbursements.queries';
import { isolate, recordRefusal, REIMBURSE_VIA_PAYROLL_READY } from '../model/reimbursements';

/** « 35.000 »: what is owed, as the field takes it — millimes written out. */
const asTyped = (millimes: number) => `${Math.trunc(millimes / 1000)}.${String(millimes % 1000).padStart(3, '0')}`;

/**
 * Paying a person back (docs/21, step E): what is owed by default, part of it
 * allowed; by hand, or on the pay when the account is linked to a worker.
 * One key per attempt, kept for every try of it: a double click, or a try again
 * after a cut, never pays twice.
 */
export function RecordDialog({ person, onClose }: { person: IReimbursementBalance; onClose: () => void }) {
  const t = useTranslations('reimbursements');
  const locale = useLocale() as Locale;
  const record = useRecordReimbursement();
  const today = siteToday(new Date());
  const [amount, setAmount] = useState(asTyped(Math.max(person.owed, 0)));
  const [paidOn, setPaidOn] = useState(today);
  const [via, setVia] = useState<ReimbursementVia>('hand');
  const clientId = useRef(crypto.randomUUID());
  // A refusal of an earlier opening is not this one's.
  useEffect(() => record.reset(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const millimes = parseExpenseAmount(amount);
  const above = millimes !== null && millimes > person.owed;
  const refusal = record.isError ? recordRefusal(record.error) : null;
  const ready = millimes !== null && millimes > 0 && !above && paidOn >= REIMBURSEMENT_EARLIEST_DAY && paidOn <= today;
  /** Sent again after a cut, and found cancelled meanwhile: said, never taken for a paying back done. */
  const [cancelledMeanwhile, setCancelledMeanwhile] = useState(false);

  const send = () => {
    if (!ready || millimes === null) {
      return;
    }
    record.mutate(
      { userId: person.userId, amount: millimes, paidOn, via, clientId: clientId.current },
      {
        onSuccess: (recorded) => {
          if (!recorded.cancelledAt) {
            onClose();
            return;
          }
          // That key names a cancelled one now: a new click is a new paying back, with its own key.
          clientId.current = crypto.randomUUID();
          setCancelledMeanwhile(true);
        },
      },
    );
  };

  return (
    <Dialog
      open
      title={t('recordTitle', { name: isolate(person.name) })}
      closeLabel={t('close')}
      busy={record.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={!ready || record.isPending} loading={record.isPending} onClick={send}>
            {t('recordConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-stack">
        <p className="text-sm text-fg-muted">{t('owedNow', { amount: formatAmount(person.owed, locale, 3) })}</p>
        <Field
          label={t('amount')}
          inputMode="decimal"
          autoComplete="off"
          required
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          error={above ? t('aboveOwed') : undefined}
          hint={millimes !== null ? t('amountRead', { amount: formatAmount(millimes, locale, 3) }) : t('amountHint')}
        />
        <Field label={t('paidOn')} type="date" required min={REIMBURSEMENT_EARLIEST_DAY} max={today} value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">{t('via')}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="via" value="hand" checked={via === 'hand'} onChange={() => setVia('hand')} />
            {t('viaHand')}
          </label>
          {/* On the pay only for an account linked to a worker (question 9), and once the statement shows it (E2). */}
          {!REIMBURSE_VIA_PAYROLL_READY ? null : person.workerId ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="via" value="payroll" checked={via === 'payroll'} onChange={() => setVia('payroll')} />
              {t('viaPayroll')}
            </label>
          ) : (
            <p className="text-xs text-fg-muted">{t('notAWorkerHint')}</p>
          )}
        </fieldset>
        {refusal && <Alert tone="danger">{t(`errors.${refusal}`)}</Alert>}
        {cancelledMeanwhile && <Alert tone="info">{t('cancelledMeanwhile')}</Alert>}
      </div>
    </Dialog>
  );
}
