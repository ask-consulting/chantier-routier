'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { EXPENSE_REASON_MAX, type IReimbursement } from '@chantia/shared';
import { Alert, Button, Dialog, Field } from '@/shared/ui';
import { formatAmount, formatDate } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { useCancelReimbursement } from '../api/reimbursements.queries';
import { cancelRefusal } from '../model/reimbursements';

/** A paying back is never changed: cancelled, with a reason, and entered again. */
export function CancelDialog({ reimbursement, onClose }: { reimbursement: IReimbursement; onClose: () => void }) {
  const t = useTranslations('reimbursements');
  const locale = useLocale() as Locale;
  const cancel = useCancelReimbursement();
  const [reason, setReason] = useState('');
  useEffect(() => cancel.reset(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const refusal = cancel.isError ? cancelRefusal(cancel.error) : null;
  const ready = reason.trim() !== '';

  return (
    <Dialog
      open
      title={t('cancelTitle', { amount: formatAmount(reimbursement.amount, locale, 3), date: formatDate(reimbursement.paidOn, locale) })}
      closeLabel={t('close')}
      busy={cancel.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('keep')}</Button>
          <Button
            variant="danger"
            disabled={!ready || cancel.isPending}
            loading={cancel.isPending}
            onClick={() => ready && cancel.mutate({ id: reimbursement.id, body: { reason: reason.trim() } }, { onSuccess: onClose })}
          >
            {t('cancelConfirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-stack">
        <p className="text-sm text-fg-muted">{t('cancelHint')}</p>
        <Field label={t('reason')} required maxLength={EXPENSE_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
        {refusal && <Alert tone="danger">{t(`errors.${refusal}`, { max: EXPENSE_REASON_MAX })}</Alert>}
      </div>
    </Dialog>
  );
}
