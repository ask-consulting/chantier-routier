'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { IHseEvent } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button } from '@/shared/ui';
import { useCancelHseEvent } from '../api/hse.queries';
import { cancelBody, hseErrorKey, reasonProblems, type HseFormProblem } from '../model/hse-form';
import { TextArea } from './hse-report-form';

/**
 * Cancel a report made by mistake (docs/36 §2.1), under `hse:manage`: never
 * deleted — cancelled, with why, and kept as cancelled. A change in between
 * is refused (409 `stale`), and the list read again.
 */
export function HseCancelForm({ worksiteId, event, onDone }: { worksiteId: string; event: IHseEvent; onDone: () => void }) {
  const t = useTranslations('hse.cancelForm');
  const form = useTranslations('hse.form');
  const errors = useTranslations('hse.form.errors');
  const cancel = useCancelHseEvent(worksiteId, event.id);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);

  const local = tried ? reasonProblems(reason) : [];
  const fromApi: HseFormProblem[] =
    cancel.error instanceof ApiError ? (cancel.error.fields ?? []).map((field) => ({ field: field.field === 'reason' ? 'reason' : 'form', key: hseErrorKey(field.code) })) : [];
  const problems = local.length > 0 ? local : fromApi;
  const onReason = problems.find((problem) => problem.field === 'reason');
  const elsewhere = problems.filter((problem) => problem.field !== 'reason');

  const submit = (submitted: FormEvent) => {
    submitted.preventDefault();
    setTried(true);
    cancel.reset();
    if (reasonProblems(reason).length > 0) {
      return;
    }
    cancel.mutate(cancelBody(reason), { onSuccess: onDone });
  };

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <p className="text-sm">{t('explain')}</p>
      <TextArea label={t('reason')} value={reason} onChange={setReason} error={onReason ? errors(onReason.key) : undefined} />
      {elsewhere.map((problem) => (
        <Alert key={problem.key} tone="danger">
          {errors(problem.key)}
        </Alert>
      ))}
      {cancel.isError && fromApi.length === 0 && <Alert tone="danger">{form('failed')}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          {t('keep')}
        </Button>
        <Button type="submit" variant="danger" loading={cancel.isPending}>
          {t('confirm')}
        </Button>
      </div>
    </form>
  );
}
