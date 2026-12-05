'use client';

import { useCallback, useState } from 'react';
import { grantAllowsCompanyWide, Permission, type IWorker } from '@chantia/shared';
import { useAccessGrant } from '@/features/auth';
import { ApiError } from '@/shared/api/http-client';
import { isStaleEdit } from '@/shared/api/stale-edit';
import { fromStoredAmount, toStoredAmount } from '@/shared/lib/currency';
import { useCreateWorker, useUpdateWorker } from '../api/worker.queries';

/**
 * Why a worker could not be saved, as a key under `workers.*`.
 *
 * A key rather than a sentence, like `use-invite-form`: the hook decides *what
 * happened*, the component decides *how it reads*.
 */
export type WorkerErrorKey = 'invalidInput' | 'unknown' | 'stale';

export interface WorkerFormValues {
  name: string;
  qualification: string;
  /** Kept as the raw input string; parsed at submission. Empty is not zero. */
  hourlyRate: string;
  active: boolean;
}

function valuesOf(worker: IWorker | null): WorkerFormValues {
  return worker
    ? {
        name: worker.name,
        qualification: worker.qualification ?? '',
        // Absent for whoever does not read the budget everywhere, null while
        // still to be set: blank either way.
        hourlyRate: worker.hourlyRate == null ? '' : String(fromStoredAmount(worker.hourlyRate)),
        active: worker.active,
      }
    : { name: '', qualification: '', hourlyRate: '', active: true };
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
export function useWorkerForm(worker: IWorker | null = null) {
  const [values, setValues] = useState<WorkerFormValues>(() => valuesOf(worker));
  const [error, setError] = useState<WorkerErrorKey | null>(null);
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
    // is stale.
    setError(null);
  }, []);

  const reset = useCallback(() => {
    setValues(valuesOf(worker));
    setError(null);
    create.reset();
    update.reset();
  }, [worker, create, update]);

  const grant = useAccessGrant();
  // A rate is the company's money: set by whoever reads the budget everywhere.
  // Anybody else adds or edits the person, and the rate stays as it is — still
  // to be set, for a new one.
  const maySetRate = grant !== null && grantAllowsCompanyWide(grant, Permission.BUDGET_READ);
  const parsedRate = Number(values.hourlyRate);
  const rateBlank = !maySetRate || values.hourlyRate.trim().length === 0;
  // Blank is « unchanged » on an edit, « still to be set » on a creation by
  // somebody who may not set it; whoever may, gives one to a new worker.
  const rateOk = rateBlank ? isEditing || !maySetRate : Number.isFinite(parsedRate) && parsedRate > 0;
  const isComplete = values.name.trim().length > 0 && rateOk;

  /**
   * Returns whether it worked, so the drawer knows to close — there is no
   * second state to show afterwards, unlike an invitation's link.
   */
  async function submit(event: React.FormEvent): Promise<boolean> {
    event.preventDefault();
    if (!isComplete || pending) {
      return false;
    }
    setError(null);

    const payload = {
      name: values.name.trim(),
      qualification: values.qualification.trim() || null,
      ...(rateBlank ? {} : { hourlyRate: toStoredAmount(parsedRate) }),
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
      setError(toErrorKey(caught));
      return false;
    }
  }

  return { values, setValue, reset, submit, isComplete, pending, error, isEditing, maySetRate };
}

function toErrorKey(caught: unknown): WorkerErrorKey {
  if (isStaleEdit(caught)) {
    return 'stale';
  }
  return caught instanceof ApiError && caught.status === 400 ? 'invalidInput' : 'unknown';
}
