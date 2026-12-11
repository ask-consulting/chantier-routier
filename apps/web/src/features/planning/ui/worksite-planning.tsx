'use client';

import { useMemo, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { PLAN_EDIT_ERRORS, Permission, translated, type IWorksiteTask } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { Alert, Button, ConfirmDialog, Dialog, Field, Select, Skeleton } from '@/shared/ui';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import {
  useDeleteWorksitePlan,
  useInitializeWorksitePlan,
  usePlanSources,
  useUpdateWorksiteTask,
  useWorksitePlan,
} from '../api/planning.queries';
import { PLAN_LINKS_READY } from '../model/links';
import { PLAN_EDIT_READY } from '../model/plan-edit';
import { GanttChart } from './gantt-chart';
import { PlanningBoard } from './planning-board';
import { PLANNING_V2_READY } from '../model/timeline';
import { PlanEditor } from './plan-editor';
import { PlanProposal } from './plan-proposal';
import { PLAN_PROPOSAL_READY } from '../model/proposal';

const TEMPLATE = 'template:';
const OWN_PLAN = 'plan:';

/** Which message explains a refusal from the API. */
function errorKey(error: unknown): string {
  const code = error instanceof ApiError ? error.fields?.[0]?.code : undefined;
  if (code === 'form.errors.worksitePeriodRequired') {
    return 'errorPeriod';
  }
  if (code === 'form.errors.worksitePlanExists') {
    return 'errorExists';
  }
  if (code === 'form.errors.taskEndBeforeStart') {
    return 'errorDates';
  }
  // Completed since the screen was read: its planning no longer changes.
  if (code === 'form.errors.worksiteCompleted') {
    return 'editErrors.completed';
  }
  // A day's history (a correction, a move) names one of its lines: kept whole, edited line by line (docs/22).
  if (code === PLAN_EDIT_ERRORS.planHasRecords) {
    return 'editErrors.planHasRecords';
  }
  return 'errorUnknown';
}

function StartPlan({
  worksiteId,
  onFromScratch,
  onFromContract,
}: {
  worksiteId: string;
  onFromScratch?: () => void;
  /** Proposed from the schedule (docs/28): nothing written before the person validates it. */
  onFromContract?: () => void;
}) {
  const t = useTranslations('planning');
  const locale = useLocale() as Locale;
  const { templates, organizationPlans } = usePlanSources(true);
  const initialize = useInitializeWorksitePlan(worksiteId);
  const [choice, setChoice] = useState('');

  const options = useMemo(
    () => [
      { value: '', label: t('choosePlan') },
      ...(organizationPlans.data ?? []).map((plan) => ({
        value: `${OWN_PLAN}${plan.id}`,
        label: t('ownPlan', { name: plan.name }),
      })),
      ...(templates.data ?? []).map((template) => ({
        value: `${TEMPLATE}${template.id}`,
        label: translated(template.labels, locale, template.code),
      })),
    ],
    [organizationPlans.data, templates.data, locale, t],
  );

  const start = () =>
    initialize.mutate(
      choice.startsWith(TEMPLATE)
        ? { templateId: choice.slice(TEMPLATE.length), locale }
        : { organizationPlanId: choice.slice(OWN_PLAN.length) },
    );

  return (
    <div className="flex max-w-xl flex-col gap-3">
      {onFromContract && (
        // First: the worksite's own schedule says what its planning holds; a template is the other way in.
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
          <Button variant="primary" onClick={onFromContract}>
            {t('proposal.open')}
          </Button>
          <span className="text-sm text-fg-muted">{t('proposal.openHint')}</span>
        </div>
      )}
      <p className="text-sm text-fg-muted">{t('startHint')}</p>
      <Select
        label={t('planLabel')}
        options={options}
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
      />
      {initialize.isError && <Alert tone="danger">{t(errorKey(initialize.error))}</Alert>}
      <div>
        <Button variant="primary" disabled={choice === '' || initialize.isPending} onClick={start}>
          {t('start')}
        </Button>
      </div>
      {onFromScratch && (
        // Its own button, beside the list: a template stays the way in, starting bare a choice made on purpose.
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button onClick={onFromScratch}>{t('edit.fromScratch')}</Button>
          <span className="text-sm text-fg-muted">{t('edit.fromScratchHint')}</span>
        </div>
      )}
    </div>
  );
}

function EditDates({
  worksiteId,
  task,
  onClose,
}: {
  worksiteId: string;
  task: IWorksiteTask;
  onClose: () => void;
}) {
  const t = useTranslations('planning');
  const update = useUpdateWorksiteTask(worksiteId);
  const [plannedStart, setStart] = useState(task.plannedStart ?? '');
  const [plannedEnd, setEnd] = useState(task.plannedEnd ?? '');

  const save = () =>
    update.mutate({ id: task.id, data: { plannedStart, plannedEnd } }, { onSuccess: onClose });

  return (
    <Dialog
      open
      title={task.label}
      closeLabel={t('close')}
      busy={update.isPending}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button
            variant="primary"
            disabled={update.isPending || plannedStart === '' || plannedEnd === ''}
            onClick={save}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-stack">
        <div className="grid gap-stack sm:grid-cols-2">
          <Field
            label={t('startDate')}
            type="date"
            required
            value={plannedStart}
            onChange={(event) => setStart(event.target.value)}
          />
          <Field
            label={t('endDate')}
            type="date"
            required
            min={plannedStart}
            value={plannedEnd}
            onChange={(event) => setEnd(event.target.value)}
          />
        </div>
        {update.isError && <Alert tone="danger">{t(errorKey(update.error))}</Alert>}
      </div>
    </Dialog>
  );
}

/**
 * A worksite's planning: started from the plan library, then shown as a Gantt
 * chart. Whoever only reads it sees the chart, or that there is none yet.
 */
export function WorksitePlanning({
  worksiteId,
  completed = false,
  onCompleted,
  contractualEnd = null,
}: {
  worksiteId: string;
  /** The market's last day, drawn on the chart — `null` when unknown or not to be seen. */
  contractualEnd?: string | null;
  /** Its worksite is completed: the planning is only read. */
  completed?: boolean;
  /** Learnt from a refusal while editing: whoever passed `completed` reads it again. */
  onCompleted?: () => void;
}) {
  const t = useTranslations('planning');
  const plan = useWorksitePlan(worksiteId);
  const canManage = usePermission(Permission.WORKSITE_MANAGE, worksiteId);
  // The proposal reads the schedule and links its items to the tasks: the contract's own right too (#426).
  const canManageContract = usePermission(Permission.CONTRACT_MANAGE, worksiteId);
  const remove = useDeleteWorksitePlan(worksiteId);
  const [editing, setEditing] = useState<IWorksiteTask | null>(null);
  const [confirming, setConfirming] = useState(false);
  // Not before the API adds and renames a line (docs/22); never on a completed worksite, whose
  // planning no longer changes (409 `worksiteCompleted`).
  const canEdit = PLAN_EDIT_READY && canManage && !completed;
  // Started, restarted or dated: none of it on a completed worksite either.
  const canChange = canManage && !completed;
  const [editMode, setEditMode] = useState<'off' | 'on' | 'fromScratch' | 'proposal'>('off');
  const [completedMeanwhile, setCompletedMeanwhile] = useState(false);
  const endOnCompleted = () => {
    setEditing(null);
    setEditMode('off');
    setCompletedMeanwhile(true);
    onCompleted?.();
  };

  if (plan.isLoading) {
    return <Skeleton className="h-40 w-full" />;
  }
  if (plan.isError) {
    return <Alert tone="danger">{t('loadError')}</Alert>;
  }
  const tasks = plan.data?.tasks ?? [];
  const canPropose = PLAN_PROPOSAL_READY && canChange && canManageContract;
  if (canPropose && editMode === 'proposal') {
    // Leaves on « Créer », on cancel, or when someone else started a planning meanwhile: the planning read again shows it.
    return <PlanProposal worksiteId={worksiteId} onDone={() => setEditMode('off')} onCompleted={endOnCompleted} />;
  }
  if (canEdit && (editMode === 'on' || editMode === 'fromScratch')) {
    return (
      <>
        <PlanEditor
          worksiteId={worksiteId}
          tasks={tasks}
          startEmpty={editMode === 'fromScratch'}
          onDates={setEditing}
          onCompleted={endOnCompleted}
          onDone={() => setEditMode('off')}
        />
        {editing && <EditDates worksiteId={worksiteId} task={editing} onClose={() => setEditing(null)} />}
      </>
    );
  }
  const notice = completedMeanwhile && <Alert tone="info">{t('editErrors.completed')}</Alert>;
  if (tasks.length === 0) {
    if (notice) {
      return notice;
    }
    return canChange ? (
      // Clicking « Partir de zéro » sends nothing: the first phase added starts the planning.
      <StartPlan
        worksiteId={worksiteId}
        onFromScratch={canEdit ? () => setEditMode('fromScratch') : undefined}
        onFromContract={canPropose ? () => setEditMode('proposal') : undefined}
      />
    ) : (
      <p className="text-sm text-fg-muted">{t('empty')}</p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {notice}
      {canChange && <p className="text-sm text-fg-muted">{t('proposedHint')}</p>}
      {/* Keyed by shape: a restarted planning opens collapsed again. */}
      {PLANNING_V2_READY ? (
        <PlanningBoard
          key={tasks[0]?.id}
          tasks={tasks}
          contractualEnd={contractualEnd}
          onEdit={canChange ? setEditing : undefined}
          links={PLAN_LINKS_READY ? (plan.data?.links ?? []) : undefined}
        />
      ) : (
        <GanttChart key={tasks[0]?.id} tasks={tasks} contractualEnd={contractualEnd} onEdit={canChange ? setEditing : undefined} />
      )}
      {canChange && (
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button size="sm" variant="primary" onClick={() => setEditMode('on')}>
              {t('edit.open')}
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => {
              remove.reset();
              setConfirming(true);
            }}
          >
            {t('restart')}
          </Button>
        </div>
      )}
      {editing && (
        <EditDates worksiteId={worksiteId} task={editing} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={confirming}
        title={t('restartTitle')}
        description={
          <>
            {t('restartDescription')}
            {/* Refused — completed meanwhile, or anything else: said in the dialog, which stays open. */}
            {remove.isError && (
              <Alert tone="danger" className="mt-2">
                {t(errorKey(remove.error))}
              </Alert>
            )}
          </>
        }
        confirmLabel={t('restartConfirm')}
        cancelLabel={t('cancel')}
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
