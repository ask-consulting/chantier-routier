'use client';

import { useState, type FormEvent } from 'react';
import { pickerLabels, supplierDetail } from '@/shared/lib/naming';
import { useRequestId } from '@/shared/lib/request-id';
import { useTranslations } from 'next-intl';
import { SUBCONTRACT_LABEL_MAX, SUBCONTRACT_REASON_MAX } from '@chantia/shared';
import { Alert, Button, Checkbox, Drawer, Field, Select } from '@/shared/ui';
import { useCreateSubcontract, useSupplierOptions } from '../api/subcontract.queries';
import { contractBody, contractProblems, type ContractDraft, type ContractField, type LeafLine } from '../model/subcontract-form';
import { shownProblems } from './use-problems';

const FIELDS: readonly ContractField[] = ['supplierId', 'label', 'amount', 'retention', 'taskIds'];
const ALIASES = { retentionRateBp: 'retention' } as const;

/**
 * Works handed to a company (docs/35 §3.2): a supplier of the directory, a
 * label, the contract's own amount — never computed from the schedule — a
 * retention rate, 0 unless typed, and the lowest lines of the planning it
 * covers. The request id is kept after a send without an answer, and
 * renewed after a refusal (`useRequestId`): never two contracts for one.
 */
export function ContractDrawer({ worksiteId, leaves, onClose }: { worksiteId: string; leaves: readonly LeafLine[]; onClose: () => void }) {
  const t = useTranslations('subcontracts');
  const suppliers = useSupplierOptions();
  const supplierNames = pickerLabels(suppliers.data ?? [], (supplier) => supplier.name, supplierDetail);
  const create = useCreateSubcontract(worksiteId);
  const { requestId, afterFailure } = useRequestId();
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<ContractDraft>({ supplierId: '', label: '', amount: '', retention: '', taskIds: [] });
  const set = (patch: Partial<ContractDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const local = contractProblems(draft);
  const problems = shownProblems(tried, local, create.error, FIELDS, ALIASES);
  const errorOf = (field: ContractField) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, { max: problem.field === 'label' ? SUBCONTRACT_LABEL_MAX : SUBCONTRACT_REASON_MAX }) : undefined;
  };
  const general = problems.filter((one) => one.field === 'form');

  const toggle = (id: string, on: boolean) =>
    set({ taskIds: on ? [...draft.taskIds, id] : draft.taskIds.filter((one) => one !== id) });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (local.length > 0) {
      return;
    }
    create.mutate(contractBody(draft, requestId), { onSuccess: onClose, onError: afterFailure });
  };

  return (
    <Drawer
      open
      title={t('createTitle')}
      closeLabel={t('close')}
      onClose={onClose}
      busy={create.isPending}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="subcontract-form" loading={create.isPending}>
            {t('createSubmit')}
          </Button>
        </div>
      }
    >
      <form id="subcontract-form" noValidate onSubmit={submit} className="flex flex-col gap-section">
        {general.map((problem) => (
          <Alert key={problem.key} tone="danger">
            {t(`errors.${problem.key}`)}
          </Alert>
        ))}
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
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label={t('amount')} required inputMode="decimal" value={draft.amount} onChange={(event) => set({ amount: event.target.value })} hint={t('amountHint')} error={errorOf('amount')} />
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
      </form>
    </Drawer>
  );
}
