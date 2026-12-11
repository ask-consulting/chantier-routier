'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { SUBCONTRACT_REASON_MAX, type ISubcontract } from '@chantia/shared';
import { today } from '@/shared/lib/typed';
import { Alert, Button, Drawer, Field } from '@/shared/ui';
import { useCreateStatement } from '../api/subcontract.queries';
import { isolate, statementBody, statementProblems, type StatementDraft, type StatementField } from '../model/subcontract-form';
import { shownProblems } from './use-problems';
import { TextArea } from './text-area';

const FIELDS: readonly StatementField[] = ['percent', 'on', 'reason'];

/**
 * « Constater » (docs/35 §3.3): at a date, the contract is done to N %,
 * cumulative. Based on the newest statement read (`basedOn`): another one in
 * between is refused (409 `statementChanged`), and the history is read again.
 * The amount is computed and fixed by the API, never typed here.
 *
 * The reason is read by whoever reads the contract, money or not: the hint
 * under it says to write no amount there (docs/35 §4).
 */
export function StatementDialog({ subcontract, basedOn, onClose }: { subcontract: ISubcontract; basedOn: string | null; onClose: () => void }) {
  const t = useTranslations('subcontracts');
  const create = useCreateStatement(subcontract.id);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<StatementDraft>({ percent: '', on: today(), reason: '' });
  const set = (patch: Partial<StatementDraft>) => {
    if (create.isError) {
      setRequestId(crypto.randomUUID());
    }
    setDraft((current) => ({ ...current, ...patch }));
  };

  const todayIs = today();
  const local = statementProblems(draft, subcontract.lastStatement, todayIs);
  const problems = shownProblems(tried, local, create.error, FIELDS);
  const errorOf = (field: StatementField) => {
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
    create.mutate(statementBody(draft, basedOn, requestId), { onSuccess: onClose });
  };

  return (
    <Drawer
      open
      title={t('statementTitle', { label: isolate(subcontract.label) })}
      closeLabel={t('close')}
      onClose={onClose}
      busy={create.isPending}
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" form="statement-form" loading={create.isPending}>
            {t('statementSubmit')}
          </Button>
        </div>
      }
    >
      <form id="statement-form" noValidate onSubmit={submit} className="flex flex-col gap-section">
        {general.map((problem) => (
          <Alert key={problem.key} tone="danger">
            {t(`errors.${problem.key}`)}
          </Alert>
        ))}
        {subcontract.lastStatement && <p className="text-sm text-fg-muted">{t('lastPercent', { percent: subcontract.lastStatement.percent })}</p>}
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label={t('percent')} required inputMode="numeric" value={draft.percent} onChange={(event) => set({ percent: event.target.value })} hint={t('percentHint')} error={errorOf('percent')} />
          <Field label={t('on')} required type="date" max={todayIs} value={draft.on} onChange={(event) => set({ on: event.target.value })} error={errorOf('on')} />
        </div>
        <TextArea label={t('reason')} value={draft.reason} onChange={(reason) => set({ reason })} hint={t('reasonNoAmount')} error={errorOf('reason')} />
      </form>
    </Drawer>
  );
}
