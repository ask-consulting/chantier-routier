'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { HSE_LIMITS, type IHseEvent } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button } from '@/shared/ui';
import { useCloseHseEvent } from '../api/hse.queries';
import { closeBody, closeReasonProblems, hseErrorKey, type HseFormProblem } from '../model/hse-form';
import { TextArea } from './hse-report-form';

/**
 * Close an accident that calls for no action (docs/36 §2.2), under
 * `hse:manage`, with why. An action added later opens it again: the state is
 * the API's, worked out, never set here. Refused when it no longer applies
 * (409 `notClosable`), and the list read again.
 */
export function HseCloseForm({ worksiteId, event, onDone }: { worksiteId: string; event: IHseEvent; onDone: () => void }) {
  const t = useTranslations('hse.closeForm');
  const form = useTranslations('hse.form');
  const errors = useTranslations('hse.form.errors');
  const close = useCloseHseEvent(worksiteId, event.id);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);

  const local = tried ? closeReasonProblems(reason) : [];
  const fromApi: HseFormProblem[] =
    close.error instanceof ApiError ? (close.error.fields ?? []).map((field) => ({ field: field.field === 'reason' ? 'reason' : 'form', key: hseErrorKey(field.code) })) : [];
  const problems = local.length > 0 ? local : fromApi;
  const onReason = problems.find((problem) => problem.field === 'reason');
  const elsewhere = problems.filter((problem) => problem.field !== 'reason');

  const submit = (submitted: FormEvent) => {
    submitted.preventDefault();
    setTried(true);
    close.reset();
    if (closeReasonProblems(reason).length > 0) {
      return;
    }
    close.mutate(closeBody(reason), { onSuccess: onDone });
  };

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <p className="text-sm">{t('explain')}</p>
      <TextArea label={t('reason')} value={reason} onChange={setReason} error={onReason ? errors(onReason.key, { max: HSE_LIMITS.actionTextMax }) : undefined} />
      {elsewhere.map((problem) => (
        <Alert key={problem.key} tone="danger">
          {errors(problem.key)}
        </Alert>
      ))}
      {close.isError && fromApi.length === 0 && <Alert tone="danger">{form('failed')}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('keep')}
        </Button>
        <Button type="submit" variant="primary" loading={close.isPending}>
          {t('confirm')}
        </Button>
      </div>
    </form>
  );
}
