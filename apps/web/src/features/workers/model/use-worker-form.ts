'use client';

import { useCallback, useState } from 'react';
import { grantAllowsCompanyWide, PayBasis, Permission, siteToday, type IWorker } from '@chantia/shared';
import { useAccessGrant } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { foundRow, leftUnknown } from '@/shared/api/create-again';
import { isStaleEdit } from '@/shared/api/stale-edit';
import { fromStoredAmount, toStoredAmount } from '@/shared/lib/currency';
import { useCreateWorker, useUpdateWorker } from '../api/worker.queries';
import { payBody, payFailure, payProblem, WORKER_PAY_READY, type CurrentPay, type PayProblemKey } from './worker-pay';

/**
 * Why a worker could not be saved, as a key under `workers.*`.
 *
 * A key rather than a sentence, like `use-invite-form`: the hook decides *what
 * happened*, the component decides *how it reads*.
 */
export type WorkerErrorKey = 'invalidInput' | 'unknown' | 'stale' | 'rateNeedsPayroll';

export interface WorkerFormValues {
  name: string;
  qualification: string;
  /**
   * The amount, kept as the raw input string; parsed at submission. Empty is
   * not zero. By the hour while the file does not say the way
   * (`WORKER_PAY_READY` closed); else by `payBasis`.
   */
  rate: string;
  /** How they are paid — only offered with `WORKER_PAY_READY`. */
  payBasis: PayBasis;
  /** `YYYY-MM-DD`, the site's today or later: when a new pay starts, on a change. */
  effectiveFrom: string;
  /** Why the pay changes: asked on a change, not for a first pay. */
  reason: string;
  active: boolean;
}

function valuesOf(worker: IWorker | null, current: CurrentPay | null | undefined, today: string): WorkerFormValues {
  const pay = { payBasis: current?.payBasis ?? PayBasis.HOUR, effectiveFrom: today, reason: '' };
  // Closed, the box is the hourly rate: a file paid otherwise leaves it blank.
  const shown = current && (WORKER_PAY_READY || current.payBasis === PayBasis.HOUR) ? current : null;
  return worker
    ? {
        name: worker.name,
        qualification: worker.qualification ?? '',
        // The rate comes from the pay (`GET /payroll/rates`), not the worker:
        // not read, or still to be set — blank either way, « unchanged ».
        rate: shown === null ? '' : String(fromStoredAmount(shown.rate)),
        ...pay,
        active: worker.active,
      }
    : { name: '', qualification: '', rate: '', ...pay, active: true };
}

/**
 * One form for both doors: create when `worker` is `null`, edit otherwise.
 *
 * A single hook rather than two, because the fields and their validation are
 * the same act either way — only which mutation fires, and what the payload
 * contains, differs. The caller is expected to remount this (a `key` on the
 * drawer, keyed by the worker's id) when it switches from one worker to
 * another, or from editing to creating; this hook does not watch `worker` for
 * changes itself, the same way `useInviteForm` never has to.
 *
 * **Client-side validation stops at "is it filled in and a positive number".**
 * The rate feeds every labour cost computed from this person's hours, so a
 * zero or a blank is refused before it ever reaches the network — but the API
 * remains the only source of truth for anything past that.
 */
export function useWorkerForm(worker: IWorker | null = null, current?: CurrentPay | null) {
  const [today] = useState(() => siteToday(new Date()));
  const [values, setValues] = useState<WorkerFormValues>(() => valuesOf(worker, current, today));
  const [error, setError] = useState<WorkerErrorKey | null>(null);
  const [payError, setPayError] = useState<PayProblemKey | null>(null);
  const create = useCreateWorker();
  const update = useUpdateWorker();
  const pending = create.isPending || update.isPending;
  const isEditing = worker !== null;

  const setValue = useCallback(<K extends keyof WorkerFormValues>(
    field: K,
    value: WorkerFormValues[K],
  ) => {
    setValues((previous) => ({ ...previous, [field]: value }));
    // The refusal was about what was in the boxes; the moment one changes, it
    // is stale. A send with no answer is not about them (`unanswered`): the
    // worker may be there already, whatever is typed next.
    setError(null);
    setPayError(null);
  }, []);

  const reset = useCallback(() => {
    setValues(valuesOf(worker, current, today));
    setError(null);
    setPayError(null);
    create.reset();
    create.forget();
    update.reset();
  }, [worker, current, today, create, update]);

  const grant = useAccessGrant();
  // A rate is pay (docs/21): set by whoever manages the pay. Anybody else adds
  // or edits the person, and the rate stays as it is — still to be set, for a
  // new one.
  // Closed, a file paid by the day or the month keeps its pay: the hourly box
  // would only be refused (`hourlyRateOnDaily`, `hourlyRateOnMonthly`).
  const paidOtherwise = !WORKER_PAY_READY && current != null && current.payBasis !== PayBasis.HOUR;
  const maySetRate = grant !== null && grantAllowsCompanyWide(grant, Permission.PAYROLL_MANAGE) && !paidOtherwise;
  const parsedRate = Number(values.rate);
  const rateBlank = !maySetRate || values.rate.trim().length === 0;
  // Blank is « unchanged » on an edit, « still to be set » on a creation by
  // somebody who may not set it; whoever may, gives one to a new worker.
  const rateOk = rateBlank ? isEditing || !maySetRate : Number.isFinite(parsedRate) && parsedRate > 0;
  const pay =
    WORKER_PAY_READY && !rateBlank && rateOk
      ? payBody({ payBasis: values.payBasis, rate: toStoredAmount(parsedRate), effectiveFrom: values.effectiveFrom, reason: values.reason }, current, isEditing)
      : undefined;
  // A change of a pay that exists: from a day, with a reason (docs/21).
  const changesPay = pay !== undefined && isEditing && current != null;
  const problem = payProblem(pay, current, today);
  const isComplete = values.name.trim().length > 0 && rateOk && problem === null;

  /**
   * Returns whether it worked, so the drawer knows to close — there is no
   * second state to show afterwards, unlike an invitation's link.
   */
  async function submit(event?: React.FormEvent): Promise<boolean> {
    event?.preventDefault();
    if (!isComplete || pending) {
      return false;
    }
    setError(null);
    setPayError(null);

    // The rate goes only when it changed: sent as it was read, an old copy of
    // it would come back in silence, with a line of history nobody asked for.
    const rate = rateBlank ? undefined : toStoredAmount(parsedRate);
    const rateChanged = rate !== undefined && !(isEditing && rate === current?.rate);
    const payload = {
      // One space between words: searched as it reads, « Ali  Ben Salah » would be found by nobody.
      name: values.name.trim().replace(/\s+/g, ' '),
      qualification: values.qualification.trim() || null,
      // Open, the way and the amount go together as `pay`; closed, the hourly rate as before.
      ...(WORKER_PAY_READY ? (pay ? { pay } : {}) : rateChanged ? { hourlyRate: rate } : {}),
      active: values.active,
    };

    try {
      if (isEditing) {
        // The copy this change was made on: changed by someone else since,
        // the API refuses it (409) rather than write over theirs.
        const edited = worker.updatedAt ? { ...payload, expectedUpdatedAt: worker.updatedAt } : payload;
        await update.mutateAsync({ id: worker.id, data: edited });
      } else {
        await create.mutateAsync(payload);
      }
      return true;
    } catch (caught) {
      const refused = payFailure(caught);
      if (refused !== null) {
        setPayError(refused);
      } else {
        setError(isEditing || leftUnknown(caught) === null ? toErrorKey(caught) : null);
      }
      return false;
    }
  }

  return {
    values,
    setValue,
    reset,
    submit,
    isComplete,
    pending,
    error,
    /** A creation's failure that leaves it unknown whether it was recorded. */
    unanswered: leftUnknown(create.error) === null ? null : create.error,
    found: foundRow<IWorker>(create.error),
    /** The one found is somebody else: this one goes all the same. */
    addAnother: (): Promise<boolean> => {
      create.another();
      return submit();
    },
    isEditing,
    maySetRate,
    paidOtherwise,
    today,
    changesPay,
    /** The screen's own check first, then the API's — the same rule. */
    payError: problem ?? payError,
    /** A new pay dated later: the file keeps the one in force until then. */
    startsLater: changesPay && values.effectiveFrom > today,
  };
}

function toErrorKey(caught: unknown): WorkerErrorKey {
  if (isStaleEdit(caught)) {
    return 'stale';
  }
  if (caught instanceof ApiError && (caught.fields ?? []).some((field) => field.code === 'form.errors.rateNeedsPayroll')) {
    return 'rateNeedsPayroll';
  }
  return caught instanceof ApiError && caught.status === 400 ? 'invalidInput' : 'unknown';
}
