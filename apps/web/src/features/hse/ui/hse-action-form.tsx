'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { HSE_LIMITS, type IHseEvent } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { useRequestId } from '@/shared/lib/request-id';
import { Alert, Button, Field, Select } from '@/shared/ui';
import { useAddHseAction, useHseOwners } from '../api/hse.queries';
import { actionBody, actionProblems, hseErrorKey, isolate, type HseActionDraft, type HseFormProblem } from '../model/hse-form';
import { TextArea } from './hse-report-form';

const FIELDS = new Set<HseFormProblem['field']>(['text', 'ownerId', 'dueOn']);

/**
 * An action decided after a report (docs/36 §2.2), under `hse:manage`: what,
 * who — one of `GET …/owners`, by name; the id names them, never shown, and
 * dropped with the form — and for when. The owners unread, the action is still
 * added, with nobody yet.
 */
/** `onDone(replayed)`: `true` when the API gave back an action it already had — the screen says so, the list shows it. */
export function HseActionForm({ worksiteId, event, onDone }: { worksiteId: string; event: IHseEvent; onDone: (replayed?: boolean) => void }) {
  const t = useTranslations('hse.actionForm');
  const form = useTranslations('hse.form');
  const errors = useTranslations('hse.form.errors');
  const owners = useHseOwners(worksiteId, true);
  const add = useAddHseAction(worksiteId, event.id);
  // Kept after a cut or a 5xx, for as long as the form is open: sent again, it is the same action.
  const { requestId, afterFailure } = useRequestId();
  const [draft, setDraft] = useState<HseActionDraft>({ text: '', ownerId: '', dueOn: '' });
  const [tried, setTried] = useState(false);

  const local = tried ? actionProblems(draft) : [];
  const fromApi: HseFormProblem[] =
    add.error instanceof ApiError
      ? (add.error.fields ?? []).map((field) => ({
          field: FIELDS.has(field.field as HseFormProblem['field']) ? (field.field as HseFormProblem['field']) : 'form',
          key: hseErrorKey(field.code),
        }))
      : [];
  const problems = local.length > 0 ? local : fromApi;
  const errorOf = (field: HseFormProblem['field']) => {
    const problem = problems.find((one) => one.field === field);
    return problem ? errors(problem.key, { max: HSE_LIMITS.actionTextMax }) : undefined;
  };
  const elsewhere = problems.filter((problem) => !FIELDS.has(problem.field));

  const submit = (submitted: FormEvent) => {
    submitted.preventDefault();
    setTried(true);
    add.reset();
    if (actionProblems(draft).length > 0) {
      return;
    }
    add.mutate(actionBody(draft, requestId), {
      onSuccess: (answer) => onDone(answer.replayed === true),
      onError: (error) => {
        afterFailure(error);
        // Gone from the worksite in between: the choice taken off. The owners are read again with the reports (their key is under the reports').
        if (error instanceof ApiError && error.status === 400 && error.fields?.some((field) => field.field === 'ownerId')) {
          setDraft((current) => ({ ...current, ownerId: '' }));
        }
      },
    });
  };

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <TextArea label={t('text')} value={draft.text} onChange={(text) => setDraft({ ...draft, text })} error={errorOf('text')} />
      {owners.isError ? (
        <Alert tone="signal">{t('ownersUnreadable')}</Alert>
      ) : (
        <Select
          label={t('owner')}
          value={draft.ownerId}
          disabled={owners.isPending}
          options={[{ value: '', label: t('ownerNone') }, ...(owners.data ?? []).map((owner) => ({ value: owner.id, label: isolate(owner.label) }))]}
          onChange={(changed) => setDraft({ ...draft, ownerId: changed.target.value })}
          error={errorOf('ownerId')}
        />
      )}
      <Field label={t('dueOn')} type="date" value={draft.dueOn} onChange={(changed) => setDraft({ ...draft, dueOn: changed.target.value })} error={errorOf('dueOn')} />
      {elsewhere.map((problem) => (
        <Alert key={problem.key} tone="danger">
          {errors(problem.key)}
        </Alert>
      ))}
      {add.isError && fromApi.length === 0 && <Alert tone="danger">{form('failed')}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => onDone()}>
          {form('cancel')}
        </Button>
        <Button type="submit" variant="primary" loading={add.isPending}>
          {t('send')}
        </Button>
      </div>
    </form>
  );
}
