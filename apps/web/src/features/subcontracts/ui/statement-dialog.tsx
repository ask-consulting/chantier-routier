'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { SUBCONTRACT_REASON_MAX, type ISubcontract } from '@chantia/shared';
import { today } from '@/shared/lib/typed';
import { Field } from '@/shared/ui';
import { useCreateStatement } from '../api/subcontract.queries';
import { isolate, statementBody, statementProblems, type StatementDraft, type StatementField } from '../model/subcontract-form';
import { shownProblems } from './use-problems';
import { SendDrawer, useHeldSend } from './send-drawer';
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
  const sending = useHeldSend(create, onClose);
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<StatementDraft>({ percent: '', on: today(), reason: '' });
  const set = (patch: Partial<StatementDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const todayIs = today();
  const local = statementProblems(draft, subcontract.lastStatement, todayIs);
  const problems = shownProblems(tried && !sending.held, local, sending.held ? null : create.error, FIELDS);
  const errorOf = (field: StatementField) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? t(`errors.${problem.key}`, { max: SUBCONTRACT_REASON_MAX }) : undefined;
  };
  const general = problems.filter((one) => one.field === 'form');

  const submit = () => {
    setTried(true);
    sending.submit(() => (local.length > 0 ? null : statementBody(draft, basedOn, crypto.randomUUID())));
  };

  return (
    <SendDrawer id="statement-form" title={t('statementTitle', { label: isolate(subcontract.label) })} submitLabel={t('statementSubmit')} sending={sending} general={general.map((problem) => t(`errors.${problem.key}`))} onSubmit={submit}>
      {subcontract.lastStatement && <p className="text-sm text-fg-muted">{t('lastPercent', { percent: subcontract.lastStatement.percent })}</p>}
      <div className="grid grid-cols-1 gap-stack sm:grid-cols-2">
        <Field label={t('percent')} required inputMode="numeric" value={draft.percent} onChange={(event) => set({ percent: event.target.value })} hint={t('percentHint')} error={errorOf('percent')} />
        <Field label={t('on')} required type="date" max={todayIs} value={draft.on} onChange={(event) => set({ on: event.target.value })} error={errorOf('on')} />
      </div>
      <TextArea label={t('reason')} value={draft.reason} onChange={(reason) => set({ reason })} hint={t('reasonNoAmount')} error={errorOf('reason')} />
    </SendDrawer>
  );
}
