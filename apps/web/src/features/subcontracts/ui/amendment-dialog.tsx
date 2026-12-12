'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { SUBCONTRACT_REASON_MAX, type ISubcontract } from '@chantia/shared';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { Field } from '@/shared/ui';
import { useUpdateSubcontract } from '../api/subcontract.queries';
import { amendmentBody, isolate, amendmentProblems, storedAmount, type AmendmentDraft, type AmendmentField } from '../model/subcontract-form';
import { shownProblems } from './use-problems';
import { SendDrawer, useHeldSend } from './send-drawer';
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
  const sending = useHeldSend(update, onClose);
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<AmendmentDraft>({ amount: '', reason: '' });
  const set = (patch: Partial<AmendmentDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const read = storedAmount(draft.amount);
  const local = amendmentProblems(draft, subcontract.certified);
  const problems = shownProblems(sending.held, tried, local, update.error, FIELDS, ALIASES);
  const errorOf = (field: AmendmentField) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, { max: SUBCONTRACT_REASON_MAX }) : undefined;
  };
  const general = problems.filter((one) => one.field === 'form');

  const submit = () => {
    setTried(true);
    sending.submit(() => (local.length > 0 ? null : amendmentBody(draft, subcontract.version)));
  };

  return (
    <SendDrawer id="amendment-form" title={t('amendmentTitle', { label: isolate(subcontract.label) })} submitLabel={t('amendmentSubmit')} sending={sending} general={general.map((problem) => t(`errors.${problem.key}`))} onSubmit={submit}>
      <p className="text-sm text-fg-muted">{t('currentAmount', { amount: formatAmount(subcontract.amount, locale) })}</p>
      <Field label={t('newAmount')} required inputMode="decimal" value={draft.amount} onChange={(event) => set({ amount: event.target.value })} hint={read === null ? undefined : t('amountRead', { amount: formatAmount(read, locale) })} error={errorOf('amount')} />
      <TextArea label={t('amendmentReason')} required value={draft.reason} onChange={(reason) => set({ reason })} error={errorOf('reason')} />
    </SendDrawer>
  );
}
