'use client';

import { useState } from 'react';
import { pickerLabels, supplierDetail } from '@/shared/lib/naming';
import { useLocale, useTranslations } from 'next-intl';
import type { Locale } from '@/shared/i18n/config';
import { formatAmount } from '@/shared/lib/format';
import { SUBCONTRACT_LABEL_MAX, SUBCONTRACT_REASON_MAX } from '@chantia/shared';
import { Checkbox, Field, Select } from '@/shared/ui';
import { useCreateSubcontract, useSupplierOptions } from '../api/subcontract.queries';
import { contractBody, contractProblems, storedAmount, type ContractDraft, type ContractField, type LeafLine } from '../model/subcontract-form';
import { shownProblems } from './use-problems';
import { SendDrawer, useHeldSend } from './send-drawer';

const FIELDS: readonly ContractField[] = ['supplierId', 'label', 'amount', 'retention', 'taskIds'];
const ALIASES = { retentionRateBp: 'retention' } as const;

/**
 * Works handed to a company (docs/35 §3.2): a supplier of the directory, a
 * label, the contract's own amount — never computed from the schedule — a
 * retention rate, 0 unless typed, and the lowest lines of the planning it
 * covers. Sent without an answer, it goes again as it was (`useHeldSend`):
 * never two contracts for one.
 */
export function ContractDrawer({ worksiteId, leaves, onClose }: { worksiteId: string; leaves: readonly LeafLine[]; onClose: () => void }) {
  const t = useTranslations('subcontracts');
  const locale = useLocale() as Locale;
  const suppliers = useSupplierOptions();
  const supplierNames = pickerLabels(suppliers.data ?? [], (supplier) => supplier.name, supplierDetail);
  const create = useCreateSubcontract(worksiteId);
  const sending = useHeldSend(create, onClose);
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<ContractDraft>({ supplierId: '', label: '', amount: '', retention: '', taskIds: [] });
  const set = (patch: Partial<ContractDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const read = storedAmount(draft.amount);
  const local = contractProblems(draft);
  const problems = shownProblems(sending.held, tried, local, create.error, FIELDS, ALIASES);
  const errorOf = (field: ContractField) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, { max: problem.field === 'label' ? SUBCONTRACT_LABEL_MAX : SUBCONTRACT_REASON_MAX }) : undefined;
  };
  const general = problems.filter((one) => one.field === 'form');

  const toggle = (id: string, on: boolean) =>
    set({ taskIds: on ? [...draft.taskIds, id] : draft.taskIds.filter((one) => one !== id) });

  const submit = () => {
    setTried(true);
    sending.submit(() => (local.length > 0 ? null : contractBody(draft, crypto.randomUUID())));
  };

  return (
    <SendDrawer id="subcontract-form" title={t('createTitle')} submitLabel={t('createSubmit')} sending={sending} general={general.map((problem) => t(`errors.${problem.key}`))} onSubmit={submit}>
      <Select
        label={t('supplier')}
        required
        options={[
          { value: '', label: t('pickSupplier') },
          ...(suppliers.data ?? []).map((supplier, index) => ({ value: supplier.id, label: supplierNames[index]! })),
        ]}
        value={draft.supplierId}
        onChange={(event) => set({ supplierId: event.target.value })}
        hint={suppliers.data?.length === 0 ? t('noSupplier') : undefined}
        error={errorOf('supplierId')}
      />
      <Field label={t('label')} required dir="auto" value={draft.label} onChange={(event) => set({ label: event.target.value })} hint={t('labelHint')} error={errorOf('label')} />
      <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
        <Field label={t('amount')} required inputMode="decimal" value={draft.amount} onChange={(event) => set({ amount: event.target.value })} hint={read === null ? t('amountHint') : t('amountRead', { amount: formatAmount(read, locale) })} error={errorOf('amount')} />
        <Field label={t('retention')} inputMode="decimal" value={draft.retention} onChange={(event) => set({ retention: event.target.value })} hint={t('retentionHint')} error={errorOf('retention')} />
      </div>
      <fieldset className="flex flex-col gap-2" aria-describedby={errorOf('taskIds') ? 'subcontract-tasks-error' : undefined}>
        <legend className="mb-1 text-sm font-semibold">{t('tasks')}</legend>
        {leaves.length === 0 && <p className="text-sm text-fg-muted">{t('noTasks')}</p>}
        {leaves.map((leaf) => (
          <Checkbox key={leaf.id} label={leaf.label} checked={draft.taskIds.includes(leaf.id)} onChange={(event) => toggle(leaf.id, event.target.checked)} />
        ))}
        {errorOf('taskIds') && (
          <p id="subcontract-tasks-error" className="text-xs text-danger">
            {errorOf('taskIds')}
          </p>
        )}
      </fieldset>
    </SendDrawer>
  );
}
