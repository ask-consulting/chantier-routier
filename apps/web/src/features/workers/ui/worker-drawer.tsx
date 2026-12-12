'use client';

import { useLocale, useTranslations } from 'next-intl';
import { PayBasis, Permission, PAYROLL_AMOUNT_MAX, PAYROLL_REASON_MAX, type IWorker } from '@chantia/shared';
import { Alert, Button, Checkbox, CreationNotice, Drawer, Field, Select, Skeleton } from '@/shared/ui';
import { isolate } from '@/shared/lib/told-apart';
import { formatAmount } from '@/shared/lib/format';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import { usePayrollRates } from '@/shared/api/payroll-rates';
import { useNameTaken } from '../model/use-name-taken';
import { useWorkerForm } from '../model/use-worker-form';
import { currentPayOf, PAY_BASES, payDayLabel, WORKER_PAY_READY, type CurrentPay, type PayProblemKey } from '../model/worker-pay';

/** Where a refusal of the pay is said: under the box it is about. */
const PAY_FIELD: Record<PayProblemKey, 'rate' | 'payBasis' | 'effectiveFrom' | 'reason'> = {
  rateInvalid: 'rate',
  hourlyRateOnOther: 'rate',
  monthlyWorkerMode: 'payBasis',
  effectiveFromPast: 'effectiveFrom',
  basisChangeFromToday: 'effectiveFrom',
  reasonRequired: 'reason',
  reasonTooLong: 'reason',
};

/**
 * The form that adds somebody to the payroll, or edits them — one drawer, two
 * doors, chosen by whether `worker` is set.
 *
 * **A drawer, not a centred box.** The list stays visible beside it, matching
 * `InviteDrawer`'s reasoning: a form gets the full height of the screen
 * instead of a box that scrolls inside itself.
 *
 * **No second state to show afterwards.** Unlike an invitation, a worker
 * produces nothing to hand over — the drawer simply closes on success, and
 * the new or changed row appears in the list behind it.
 *
 * **`key` is the caller's job.** This component does not watch `worker` for
 * changes; the page remounts it (keyed by the worker's id, or a constant for
 * "create") when it should start over with different values. See
 * `use-worker-form.ts`.
 */
export function WorkerDrawer(props: {
  open: boolean;
  /** `null` creates; anything else edits that worker. */
  worker?: IWorker | null;
  onClose: () => void;
  /** To a worker found in the list, instead of a creation. */
  onOpen: (worker: IWorker) => void;
}) {
  const t = useTranslations('workers');
  const worker = props.worker ?? null;
  // The current rate is pay: read from the pay, by one who reads it — and the
  // form starts only once it is there, so it never opens blank on a rate that exists.
  const readsRates = usePermission(Permission.PAYROLL_READ);
  const rates = usePayrollRates(props.open && worker !== null && readsRates);
  if (props.open && worker !== null && readsRates && rates.isPending) {
    return (
      <Drawer open title={t('editTitle')} closeLabel={t('close')} onClose={props.onClose}>
        <Skeleton className="h-40" />
      </Drawer>
    );
  }
  return <WorkerForm {...props} worker={worker} current={worker === null ? undefined : currentPayOf(rates.data, worker.id)} />;
}

function WorkerForm({
  open,
  worker,
  current,
  onClose,
  onOpen,
}: {
  open: boolean;
  worker: IWorker | null;
  current: CurrentPay | null | undefined;
  onClose: () => void;
  onOpen: (worker: IWorker) => void;
}) {
  const t = useTranslations('workers');
  const locale = useLocale();
  const form = useWorkerForm(worker, current);
  // Nor under « it may be recorded already »: the name found could be this very worker's, and the advice would add them twice.
  const nameTaken = useNameTaken(form.values.name, worker?.id ?? null, open && !form.pending && form.unanswered === null);
  const payErrorOn = (field: (typeof PAY_FIELD)[PayProblemKey]): string | undefined =>
    form.payError !== null && PAY_FIELD[form.payError] === field ? t(`payErrors.${form.payError}`, { max: PAYROLL_REASON_MAX, amountMax: formatAmount(PAYROLL_AMOUNT_MAX, locale as Locale) }) : undefined;

  const close = (): void => {
    onClose();
    // After the close, so the form does not blink back to its defaults in
    // front of the reader while the panel is still on screen.
    form.reset();
  };
  const closeWhen = async (sent: Promise<boolean>): Promise<void> => {
    if (await sent) {
      close();
    }
  };

  return (
    <Drawer
      open={open}
      title={form.isEditing ? t('editTitle') : t('createTitle')}
      closeLabel={t('close')}
      onClose={close}
      busy={form.pending}
      notice={
        form.error ? (
          <Alert tone="danger">{t(`error.${form.error}`)}</Alert>
        ) : (
          form.unanswered && (
            <CreationNotice
              error={form.unanswered}
              found={t('foundAgain', { name: isolate(form.found?.name ?? '') })}
              onOpen={() => form.found && onOpen(form.found)}
              onAnother={() => void closeWhen(form.addAnother())}
              disabled={!form.isComplete || form.pending}
            />
          )
        )
      }
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={form.pending}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="worker-form"
            loading={form.pending}
            disabled={!form.isComplete}
          >
            {t('save')}
          </Button>
        </div>
      }
    >
      {/* The form lives outside the footer, so `form="worker-form"` on the
        * submit button is what ties them — Enter in any field then submits. */}
      <form
        id="worker-form"
        onSubmit={(event) => {
          void closeWhen(form.submit(event));
        }}
        className="flex flex-col gap-stack"
      >
        <Field
          label={t('name')}
          required
          value={form.values.name}
          onChange={(event) => form.setValue('name', event.target.value)}
        />
        {/* Advice, never a refusal: two people may have the same name. */}
        <div role="status" className="-mt-2 text-xs text-fg-muted empty:hidden">
          {nameTaken && t('nameTaken')}
        </div>

        <Field
          label={t('qualification')}
          hint={t('qualificationHint')}
          value={form.values.qualification}
          onChange={(event) => form.setValue('qualification', event.target.value)}
        />

        {/* How they are paid (docs/21): offered once the file says it. */}
        {WORKER_PAY_READY && form.maySetRate && (
          <Select
            label={t('payBasis')}
            options={PAY_BASES.map((basis) => ({ value: basis, label: t(`basis.${basis}`) }))}
            value={form.values.payBasis}
            error={payErrorOn('payBasis')}
            onChange={(event) => form.setValue('payBasis', event.target.value as PayBasis)}
          />
        )}

        <Field
          label={WORKER_PAY_READY ? t(`rateLabel.${form.values.payBasis}`) : t('hourlyRate')}
          type="number"
          inputMode="decimal"
          min="0"
          step="0.001"
          required={form.maySetRate && !form.isEditing}
          disabled={!form.maySetRate}
          hint={form.paidOtherwise ? t('paidOtherwise') : form.maySetRate ? t(WORKER_PAY_READY ? `rateHint.${form.values.payBasis}` : 'hourlyRateHint') : t('hourlyRateHidden')}
          error={payErrorOn('rate')}
          value={form.values.rate}
          onChange={(event) => form.setValue('rate', event.target.value)}
        />

        {/* A change of a pay that exists: from which day, and why — a first pay starts today, with no reason. */}
        {form.changesPay && (
          <>
            <Field
              label={t('effectiveFrom')}
              type="date"
              min={form.today}
              required
              hint={form.startsLater ? t('startsLater', { date: payDayLabel(form.values.effectiveFrom, locale) }) : undefined}
              error={payErrorOn('effectiveFrom')}
              value={form.values.effectiveFrom}
              onChange={(event) => form.setValue('effectiveFrom', event.target.value)}
            />
            <Field
              label={t('payReason')}
              required
              maxLength={PAYROLL_REASON_MAX * 2}
              error={payErrorOn('reason')}
              value={form.values.reason}
              onChange={(event) => form.setValue('reason', event.target.value)}
            />
          </>
        )}

        {/* Only when editing: a new worker starts active, and asking about a
          * state they cannot have yet would be a question with no wrong answer
          * that still has to be answered. */}
        {form.isEditing && (
          <Checkbox
            label={t('activeLabel')}
            hint={t('activeHint')}
            checked={form.values.active}
            onChange={(event) => form.setValue('active', event.target.checked)}
          />
        )}
      </form>
    </Drawer>
  );
}
