'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CONTRACT_ITEM_UNIT_MAX, CONTRACT_QUANTITY_MAX, Permission, PLAN_EDIT_ERRORS, type IUpdateTaskOwnMeasure, type IWorksiteTask } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, Dialog, Field, useToast } from '@/shared/ui';
import { typed } from '@/shared/lib/typed';
import { usePermission } from '@/features/auth';
import { useOwnMeasure } from '../api/my-worksites.queries';
import { quantity } from '../model/done';

/** A task in a sentence: isolated, so an Arabic one never turns the French round, nor the reverse. */
const isolate = (text: string) => `\u2068${text}\u2069`;

/**
 * Who may give a line its own quantity, and which: a lowest line ticked by
 * hand (`done`, `requalify`) and not marked done gets one (`give`); a line
 * measured by its own quantity has it changed (`change`). Never a line with
 * items of the schedule — mixed units included, which has no `measure` but
 * `progressBy: 'quantities'` (docs/27).
 */
export function ownMeasureAction(line: IWorksiteTask): 'give' | 'change' | null {
  if (line.isControl || line.children.length > 0) {
    return null;
  }
  if (line.progressBy === 'quantities') {
    return line.measure?.ownMeasure === true ? 'change' : null;
  }
  return (line.progressBy === 'done' || line.progressBy === 'requalify') && !line.doneAt ? 'give' : null;
}

/** The button and its dialog: a unit and what is planned, never a price — it never reaches the schedule, a statement or the cost. */
export function OwnMeasure({ line, worksiteId, busy }: { line: IWorksiteTask; worksiteId: string; busy: boolean }) {
  const t = useTranslations('myWorksites.ownMeasure');
  const tForm = useTranslations('form.errors');
  const toast = useToast();
  // The planning's right on this worksite, not the schedule's (docs/27).
  const canPlan = usePermission(Permission.WORKSITE_MANAGE, worksiteId);
  const save = useOwnMeasure();
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState('');
  const [planned, setPlanned] = useState('');
  const action = ownMeasureAction(line);
  if (action === null || !canPlan) {
    return null;
  }
  const before = action === 'change' ? line.measure! : null;
  // Recorded on already: the unit stays (409 otherwise).
  const unitLocked = before !== null && before.done > 0;

  const show = () => {
    setUnit(before?.unit ?? '');
    setPlanned(before ? quantity(before.planned) : '');
    save.reset();
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    save.reset();
  };
  const trimmedUnit = unit.trim();
  const plannedQuantity = typed(planned, 0);
  const plannedValid = plannedQuantity !== null && plannedQuantity > 0 && plannedQuantity <= CONTRACT_QUANTITY_MAX;
  const valid = trimmedUnit.length > 0 && trimmedUnit.length <= CONTRACT_ITEM_UNIT_MAX && plannedValid;

  const submit = () => {
    if (!valid) {
      return;
    }
    const done = () => {
      setOpen(false);
      toast(t(action === 'give' ? 'given' : 'changed', { task: isolate(line.label) }));
    };
    if (before === null) {
      save.mutate({ taskId: line.id, give: { unit: trimmedUnit, plannedQuantity: plannedQuantity! } }, { onSuccess: done });
      return;
    }
    // Only what changed: the unit is never sent once locked, nor unchanged.
    const change: IUpdateTaskOwnMeasure = {
      ...(!unitLocked && trimmedUnit !== before.unit ? { unit: trimmedUnit } : {}),
      ...(plannedQuantity !== before.planned ? { plannedQuantity: plannedQuantity! } : {}),
    };
    if (Object.keys(change).length === 0) {
      setOpen(false);
      return;
    }
    save.mutate({ taskId: line.id, change }, { onSuccess: done });
  };

  /** What a refusal says, in the reader's words. */
  const refusal = (error: unknown) => {
    const field = error instanceof ApiError ? (error.fields ?? [])[0] : undefined;
    if (field?.code === 'form.errors.contractItemMeasured') {
      return t('unitLocked');
    }
    const known = [PLAN_EDIT_ERRORS.taskDone, PLAN_EDIT_ERRORS.taskIsControl, PLAN_EDIT_ERRORS.taskMeasureMixed, PLAN_EDIT_ERRORS.worksiteCompleted] as string[];
    if (field && known.includes(field.code)) {
      return tForm(field.code.slice('form.errors.'.length));
    }
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      return t('forbidden');
    }
    return t('failed');
  };

  return (
    <>
      <Button size="sm" variant="ghost" aria-label={t(action === 'give' ? 'giveLabel' : 'changeLabel', { task: line.label })} disabled={busy || save.isPending} onClick={show}>
        {t(action === 'give' ? 'give' : 'change')}
      </Button>
      <Dialog
        open={open}
        title={t('title')}
        onClose={close}
        busy={save.isPending}
        closeLabel={t('cancel')}
        size="md"
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={close} disabled={save.isPending}>
              {t('cancel')}
            </Button>
            <Button variant="primary" onClick={submit} disabled={save.isPending || !valid}>
              {t('save')}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-muted">
            <span dir="auto" className="font-medium text-fg">
              {line.label}
            </span>{' '}
            — {t('hint')}
          </p>
          <Field
            label={t('unit')}
            value={unit}
            maxLength={CONTRACT_ITEM_UNIT_MAX}
            disabled={unitLocked}
            hint={unitLocked ? t('unitLocked') : t('unitHint')}
            onChange={(event) => setUnit(event.target.value)}
          />
          <Field
            label={t('planned')}
            value={planned}
            inputMode="decimal"
            error={planned.trim() !== '' && !plannedValid ? t('plannedInvalid') : undefined}
            onChange={(event) => setPlanned(event.target.value)}
          />
          {save.isError && <Alert tone="danger">{refusal(save.error)}</Alert>}
        </div>
      </Dialog>
    </>
  );
}
