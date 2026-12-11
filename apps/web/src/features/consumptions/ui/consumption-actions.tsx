'use client';

import { useId, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { IMaterialConsumption } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { useRequestId } from '@/shared/lib/request-id';
import { Alert, Button, ConfirmDialog, Dialog, Field, Select } from '@/shared/ui';
import { useCancelConsumption, useReplaceConsumption } from '../api/consumptions.queries';
import { consumptionErrorKey, firstDayBack, quantityProblem, quantityText } from '../model/consumptions';

const codeOf = (error: unknown) => (error instanceof ApiError ? error.fields?.[0]?.code : undefined);
const alreadyCancelled = (error: unknown) => error instanceof ApiError && error.status === 409 && consumptionErrorKey(codeOf(error)) === 'alreadyCancelled';

/** Cancel a line: no body. Cancelled already — by another, from a phone — is taken as done. */
function CancelLine({ worksiteId, line, name, onDone }: { worksiteId: string; line: IMaterialConsumption; name: string; onDone: () => void }) {
  const t = useTranslations('consumptions.cancel');
  const errors = useTranslations('consumptions.errors');
  const cancel = useCancelConsumption(worksiteId, line.id);
  const failure = cancel.isError && !alreadyCancelled(cancel.error) ? errors(consumptionErrorKey(codeOf(cancel.error))) : null;
  return (
    <ConfirmDialog
      open
      title={t('title')}
      description={
        <span className="flex flex-col gap-2">
          <span>{t('description', { name })}</span>
          {failure && <Alert tone="danger">{failure}</Alert>}
        </span>
      }
      confirmLabel={t('confirm')}
      cancelLabel={t('keep')}
      tone="danger"
      pending={cancel.isPending}
      onConfirm={() => cancel.mutate(undefined, { onSuccess: onDone, onError: (error) => alreadyCancelled(error) && onDone() })}
      onCancel={onDone}
    />
  );
}

/**
 * Correct a line: its task, quantity and day, the material kept — another
 * material is another line, recorded from the phone. The key is the new
 * line's `clientId`, sticky after a cut like every form that creates.
 */
function CorrectLine({
  worksiteId,
  line,
  name,
  tasks,
  today,
  onDone,
}: {
  worksiteId: string;
  line: IMaterialConsumption;
  name: string;
  tasks: readonly { id: string; label: string }[];
  today: string;
  onDone: () => void;
}) {
  const t = useTranslations('consumptions.correct');
  const errors = useTranslations('consumptions.errors');
  const common = useTranslations('common');
  const formId = useId();
  const { requestId, afterFailure } = useRequestId();
  const replace = useReplaceConsumption(worksiteId, line.id);
  const [taskId, setTaskId] = useState(line.taskId);
  const [quantity, setQuantity] = useState(quantityText(line.quantity));
  const [usedOn, setUsedOn] = useState(line.usedOn);
  const [tried, setTried] = useState(false);
  const problem = quantityProblem(quantity);
  const failure = replace.isError ? errors(consumptionErrorKey(codeOf(replace.error))) : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem !== null || usedOn === '') {
      return;
    }
    replace.mutate(
      { clientId: requestId, taskId, materialId: line.materialId, quantity: Number(quantity.trim().replace(',', '.')), usedOn },
      { onSuccess: onDone, onError: afterFailure },
    );
  };

  return (
    <Dialog
      open
      size="md"
      title={t('title', { name })}
      closeLabel={common('cancel')}
      busy={replace.isPending}
      onClose={onDone}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onDone} disabled={replace.isPending}>
            {common('cancel')}
          </Button>
          <Button type="submit" form={formId} loading={replace.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={submit} className="flex flex-col gap-stack">
        <p className="text-sm text-fg-muted">{t('hint')}</p>
        <Select label={t('task')} value={taskId} onChange={(event) => setTaskId(event.target.value)} options={tasks.map((task) => ({ value: task.id, label: task.label }))} />
        <Field
          label={t('quantity')}
          inputMode="decimal"
          value={quantity}
          onChange={(event) => setQuantity(event.target.value)}
          error={tried && problem ? t(`quantityProblem.${problem}`) : undefined}
        />
        <Field label={t('usedOn')} type="date" min={firstDayBack(today)} max={today} value={usedOn} onChange={(event) => setUsedOn(event.target.value)} />
        {failure && <Alert tone="danger">{failure}</Alert>}
      </form>
    </Dialog>
  );
}

/** The two actions of a line still within reach — shown under `consumption:record` only. */
export function ConsumptionActions({
  worksiteId,
  line,
  name,
  tasks,
  today,
}: {
  worksiteId: string;
  line: IMaterialConsumption;
  name: string;
  tasks: readonly { id: string; label: string }[];
  today: string;
}) {
  const t = useTranslations('consumptions');
  const [open, setOpen] = useState<'cancel' | 'correct' | null>(null);
  return (
    <span className="flex gap-1">
      <Button size="sm" variant="ghost" onClick={() => setOpen('correct')} aria-label={t('correct.action', { name })}>
        {t('correct.short')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen('cancel')} aria-label={t('cancel.action', { name })}>
        {t('cancel.short')}
      </Button>
      {open === 'cancel' && <CancelLine worksiteId={worksiteId} line={line} name={name} onDone={() => setOpen(null)} />}
      {open === 'correct' && <CorrectLine worksiteId={worksiteId} line={line} name={name} tasks={tasks} today={today} onDone={() => setOpen(null)} />}
    </span>
  );
}
