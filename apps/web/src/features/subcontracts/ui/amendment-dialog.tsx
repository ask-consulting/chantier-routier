'use client';

import { useState, type FormEvent } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { SUBCONTRACT_REASON_MAX, type ISubcontract } from '@chantia/shared';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { Alert, Button, Drawer, Field } from '@/shared/ui';
import { useUpdateSubcontract } from '../api/subcontract.queries';
import { amendmentBody, isolate, amendmentProblems, type AmendmentDraft, type AmendmentField } from '../model/subcontract-form';
import { shownProblems } from './use-problems';
import { TextArea } from './text-area';

const FIELDS: readonly AmendmentField[] = ['amount', 'reason'];
const ALIASES = { amendmentReason: 'reason' } as const;

/**
 * An amendment: the contract's new amount, with its reason, traced. Offered
 * only when the contract came with its amount — `budget:read` on this
 * worksite; without it the API refuses before any comparison. A change in
 * between (`version`) is refused with 409 `stale`, and the contract is read again.
 */
export function AmendmentDialog({ subcontract, onClose }: { subcontract: ISubcontract; onClose: () => void }) {
  const t = useTranslations('subcontracts');
  const locale = useLocale() as Locale;
  const update = useUpdateSubcontract(subcontract.id);
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<AmendmentDraft>({ amount: '', reason: '' });
  const set = (patch: Partial<AmendmentDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const local = amendmentProblems(draft, subcontract.certified);
  const problems = shownProblems(tried, local, update.error, FIELDS, ALIASES);
  const errorOf = (field: AmendmentField) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, { max: SUBCONTRACT_REASON_MAX }) : undefined;
  };
  const general = problems.filter((one) => one.field === 'form');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (local.length > 0) {
      return;
    }
    update.mutate(amendmentBody(draft, subcontract.version), { onSuccess: onClose });
  };

  return (
    <Drawer
      open
      title={t('amendmentTitle', { label: isolate(subcontract.label) })}
      closeLabel={t('close')}
      onClose={onClose}
      busy={update.isPending}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={update.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="amendment-form" loading={update.isPending}>
            {t('amendmentSubmit')}
          </Button>
        </div>
      }
    >
      <form id="amendment-form" noValidate onSubmit={submit} className="flex flex-col gap-section">
        {general.map((problem) => (
          <Alert key={problem.key} tone="danger">
            {t(`errors.${problem.key}`)}
          </Alert>
        ))}
        <p className="text-sm text-fg-muted">{t('currentAmount', { amount: formatAmount(subcontract.amount, locale, 3) })}</p>
        <Field label={t('newAmount')} required inputMode="decimal" value={draft.amount} onChange={(event) => set({ amount: event.target.value })} error={errorOf('amount')} />
        <TextArea label={t('amendmentReason')} required value={draft.reason} onChange={(reason) => set({ reason })} error={errorOf('reason')} />
      </form>
    </Drawer>
  );
}
