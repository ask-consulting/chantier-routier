'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  defaultTaskRate,
  PayMode,
  Permission,
  PlanNodeLevel,
  type IMyWorksite,
  type ITaskTeam,
  type IWorksiteTask,
} from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import {
  Alert,
  Button,
  ButtonLink,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Field,
  Select,
  Skeleton,
  useToast,
} from '@/shared/ui';
import { CloseIcon, RollerIcon, WorkerIcon } from '@/shared/lib/icons';
import { formatAmount, formatDate } from '@/shared/lib/format';
import { machineName } from '@/shared/lib/naming';
import { fromStoredAmount, toStoredAmount } from '@/shared/lib/currency';
import type { Locale } from '@/shared/i18n/config';
import { usePermission } from '@/features/auth';
import {
  useActiveWorkers,
  useAssignments,
  usePlan,
  useTaskTeam,
  useTaskTeamChanges,
} from '../api/my-worksites.queries';
import { currentPhaseIndex } from '../model/my-worksites';

/** A name in a sentence: isolated, so it keeps its place in an Arabic one. */
const isolate = (text: string) => `\u2068${text}\u2069`;
import { rateOf, usePayrollRates } from '@/shared/api/payroll-rates';

const PAY_MODES = [PayMode.TASK, PayMode.DAY, PayMode.HOUR];
/** On the worksite itself: a lump sum needs a task. */
const CREW_PAY_MODES = [PayMode.DAY, PayMode.HOUR];

/** The message for a refusal of the API. */
function errorKey(error: unknown): string {
  const code = error instanceof ApiError ? error.fields?.[0]?.code : undefined;
  switch (code) {
    case 'form.errors.alreadyOnTask':
      return 'teamErrors.already';
    case 'form.errors.alreadyOnWorksite':
      return 'teamErrors.alreadyOnWorksite';
    case 'form.errors.taskRateRequired':
      return 'teamErrors.rateRequired';
    case 'form.errors.rateToSet':
      return 'teamErrors.rateToSet';
    case 'form.errors.rateNeedsBudget':
      return 'teamErrors.rateNeedsBudget';
    case 'form.errors.equipmentNotOnWorksite':
      return 'teamErrors.notOnWorksite';
    default:
      return 'saveError';
  }
}

/** The default a worker's own rate proposes for a task, when there is one. */
const defaultFrom = (payMode: PayMode, hourlyRate: number | null | undefined) => (hourlyRate == null ? null : defaultTaskRate(payMode, hourlyRate));

/** Putting a worker — or a machine — on a task; or a worker on the worksite itself, when `task` is null. */
function AssignDialog({
  worksiteId,
  task,
  onClose,
  onDone,
}: {
  worksiteId: string;
  task: IWorksiteTask | null;
  onClose: () => void;
  /** Added: the window closes, and this says what was done. */
  onDone: (message: string) => void;
}) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  // A rate on this worksite is its money; the worker's own rate, the company's.
  const seesMoney = usePermission(Permission.BUDGET_READ, worksiteId);
  // The worker's own rate is pay (docs/21): proposed as a default only to one who reads the pay.
  const seesWorkerRates = usePermission(Permission.PAYROLL_READ);
  const workerRates = usePayrollRates(seesWorkerRates).data;
  const seesEquipment = usePermission(Permission.EQUIPMENT_READ) && task !== null;
  const workers = useActiveWorkers(true);
  const bookings = useAssignments(worksiteId, seesEquipment);
  const changes = useTaskTeamChanges(worksiteId);
  const [workerId, setWorkerId] = useState('');
  const [payMode, setPayMode] = useState<PayMode>(PayMode.DAY);
  const [rate, setRate] = useState('');
  const [bookingId, setBookingId] = useState('');

  const chosen = bookings.data?.find((booking) => booking.id === bookingId);
  const worker = workers.data?.find((candidate) => candidate.id === workerId);
  // The worker's rate is a default only for whoever reads it — the API's rule.
  const proposed =
    seesWorkerRates && worker ? defaultFrom(payMode, rateOf(workerRates, worker.id)) : null;
  const typed = rate.trim() === '' ? null : Number(rate.replace(',', '.'));
  // No rate field to fill (no budget:read): nothing here to wait for — the API decides, and its
  // refusal (`rateToSet`) is said under the button rather than a button that never wakes.
  const rateOk = !seesMoney || (typed === null ? proposed !== null : Number.isFinite(typed) && typed >= 0);

  const saving = task ? changes.assignWorker : changes.attachWorker;
  const addWorker = () => {
    const data = { workerId, payMode, ...(typed === null ? {} : { rate: toStoredAmount(typed) }) };
    const name = isolate(worker?.name ?? '');
    // Done: the window closes and says so — a refusal keeps it open, its error under the button.
    const done = {
      onSuccess: () =>
        onDone(task ? t('assignedToTask', { name, task: isolate(task.label) }) : t('attachedToWorksite', { name })),
    };
    if (task) {
      changes.assignWorker.mutate({ taskId: task.id, data }, done);
    } else {
      changes.attachWorker.mutate(data, done);
    }
  };
  const addMachine = () => {
    if (!task) {
      return;
    }
    // Named as it was chosen: the list may refresh before the answer comes.
    const machine = chosen ? machineName(chosen.equipment) : '';
    changes.linkEquipment.mutate(
      { taskId: task.id, bookingId },
      {
        onSuccess: () => onDone(t('machineOnTask', { name: isolate(machine), task: isolate(task.label) })),
      },
    );
  };

  return (
    <Dialog
      open
      title={task ? t('assignTitle', { label: task.label }) : t('crewTitle')}
      closeLabel={t('close')}
      onClose={onClose}
    >
      <div className="flex flex-col gap-section">
        <section className="flex flex-col gap-3">
          <h3 className="flex items-center gap-2 font-semibold">
            <WorkerIcon className="size-4" aria-hidden />
            {t('addWorker')}
          </h3>
          {workers.isPending && <Skeleton className="h-10 w-full" />}
          <Select
            label={t('worker')}
            options={[
              { value: '', label: t('chooseWorker') },
              ...(workers.data ?? []).map((w) => ({
                value: w.id,
                label: w.qualification ? `${w.name} · ${w.qualification}` : w.name,
              })),
            ]}
            value={workerId}
            onChange={(event) => setWorkerId(event.target.value)}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select
              label={t('payMode')}
              options={(task ? PAY_MODES : CREW_PAY_MODES).map((mode) => ({ value: mode, label: t(`pay.${mode}`) }))}
              value={payMode}
              onChange={(event) => setPayMode(event.target.value as PayMode)}
            />
            {seesMoney && (
              <Field
                label={t(`rateLabel.${payMode}`)}
                inputMode="decimal"
                placeholder={proposed === null ? '' : String(fromStoredAmount(proposed))}
                hint={
                  payMode === PayMode.TASK
                    ? t('rateRequiredHint')
                    : // No worker chosen yet: their rate will be the default — « nothing to take » would be false.
                      proposed === null && (worker || !seesWorkerRates)
                      ? t('rateToSetHint')
                      : t('rateDefaultHint')
                }
                value={rate}
                onChange={(event) => setRate(event.target.value)}
              />
            )}
          </div>
          {!seesMoney && <p className="text-sm text-fg-muted">{t('teamErrors.rateNeedsBudget')}</p>}
          {saving.isError && (
            <Alert tone="danger">
              {/* « Indiquez le tarif » to one with no field to type it in: who sets it, instead. */}
              {t(!seesMoney && errorKey(saving.error) === 'teamErrors.rateToSet' ? 'teamErrors.rateNeedsBudget' : errorKey(saving.error))}
            </Alert>
          )}
          <div>
            <Button
              variant="primary"
              disabled={!workerId || !rateOk || saving.isPending}
              onClick={addWorker}
            >
              {t('addWorker')}
            </Button>
          </div>
        </section>

        {seesEquipment && (
          <section className="flex flex-col gap-3 border-t border-border pt-section">
            <h3 className="flex items-center gap-2 font-semibold">
              <RollerIcon className="size-4" aria-hidden />
              {t('addMachine')}
            </h3>
            {bookings.data?.length === 0 ? (
              <p className="text-sm text-fg-muted">{t('noEquipment')}</p>
            ) : (
              <Select
                label={t('machine')}
                options={[
                  { value: '', label: t('chooseMachine') },
                  ...(bookings.data ?? []).map((booking) => ({
                    value: booking.id,
                    // One machine may be booked twice: its days tell which.
                    label: t('bookedMachine', {
                      name: isolate(machineName(booking.equipment)),
                      from: formatDate(booking.startDate, locale),
                      to: formatDate(booking.endDate, locale),
                    }),
                  })),
                ]}
                value={bookingId}
                // On a phone the box cuts the days off: said whole under it.
                hint={chosen && t('bookedDays', { from: formatDate(chosen.startDate, locale), to: formatDate(chosen.endDate, locale) })}
                onChange={(event) => setBookingId(event.target.value)}
              />
            )}
            {changes.linkEquipment.isError && (
              <Alert tone="danger">{t(errorKey(changes.linkEquipment.error))}</Alert>
            )}
            <div>
              <Button disabled={!bookingId || changes.linkEquipment.isPending} onClick={addMachine}>
                {t('addMachine')}
              </Button>
            </div>
          </section>
        )}
      </div>
    </Dialog>
  );
}

function TaskRow({
  worksiteId,
  task,
  depth,
  team,
  onAssign,
}: {
  worksiteId: string;
  task: IWorksiteTask;
  depth: number;
  team: ITaskTeam;
  onAssign: (task: IWorksiteTask) => void;
}) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  const canManage = usePermission(Permission.WORKSITE_MANAGE, worksiteId);
  const changes = useTaskTeamChanges(worksiteId);
  const workers = team.workers.filter((w) => w.taskId === task.id);
  // Asked first: a tap on the small cross would otherwise lose the rate typed for this task.
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const machines = team.equipment.filter((m) => m.taskId === task.id);
  const chip = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium';

  return (
    <li
      className="flex flex-col gap-2 border-t border-border py-3 first:border-t-0"
      style={{ paddingInlineStart: `${depth}rem` }}
    >
      <div className="flex items-center justify-between gap-3">
        <span className={depth === 0 ? 'font-semibold' : 'text-sm font-medium'}>{task.label}</span>
        {canManage && (
          <Button
            size="sm"
            onClick={() => onAssign(task)}
            aria-label={t('assignFor', { label: task.label })}
          >
            {t('assign')}
          </Button>
        )}
      </div>
      {workers.length + machines.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {workers.map((w) => (
            <li key={w.id} className={`${chip} bg-primary-subtle text-primary-on-subtle`}>
              <WorkerIcon className="size-3.5" aria-hidden />
              {w.workerName} · {t(`pay.${w.payMode}`)}
              {w.rate !== undefined && ` · ${formatAmount(w.rate, locale)}`}
              {canManage && (
                <button
                  type="button"
                  aria-label={t('removeFrom', { name: w.workerName, label: task.label })}
                  onClick={() => {
                    // A refusal of an earlier try is not this one's.
                    changes.removeWorker.reset();
                    setRemoving({ id: w.id, name: w.workerName });
                  }}
                >
                  <CloseIcon className="size-3.5" aria-hidden />
                </button>
              )}
            </li>
          ))}
          {machines.map((m) => (
            <li key={m.id} className={`${chip} bg-neutral-subtle text-neutral-on-subtle`}>
              <RollerIcon className="size-3.5" aria-hidden />
              {m.designation}
              {canManage && (
                <button
                  type="button"
                  aria-label={t('removeFrom', { name: m.designation, label: task.label })}
                  onClick={() => changes.unlinkEquipment.mutate(m.id)}
                >
                  <CloseIcon className="size-3.5" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        tone="danger"
        title={t('removeTitle', { name: removing?.name ?? '' })}
        description={
          <>
            {t('removeTaskDescription', { name: removing?.name ?? '', label: task.label })}
            {changes.removeWorker.isError && <Alert tone="danger">{t('saveError')}</Alert>}
          </>
        }
        confirmLabel={t('removeConfirm')}
        cancelLabel={t('cancel')}
        pending={changes.removeWorker.isPending}
        onCancel={() => setRemoving(null)}
        // Closed once done; refused, it stays open and says so.
        onConfirm={() => removing && changes.removeWorker.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </li>
  );
}

/**
 * The workers on the worksite itself, on no task — the guard, the driver:
 * their days go to the worksite's general costs.
 */
function Crew({ worksiteId, team, onAttach }: { worksiteId: string; team: ITaskTeam; onAttach: () => void }) {
  const t = useTranslations('myWorksites');
  const locale = useLocale() as Locale;
  const canManage = usePermission(Permission.WORKSITE_MANAGE, worksiteId);
  const changes = useTaskTeamChanges(worksiteId);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  if (team.crew.length === 0 && !canManage) {
    return null;
  }
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border p-4" aria-labelledby="crew-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="crew-title" className="font-semibold">
            {t('crewTitle')}
          </h3>
          <p className="text-sm text-fg-muted">{t('crewHint')}</p>
        </div>
        {canManage && (
          <Button size="sm" onClick={onAttach}>
            {t('crewAttach')}
          </Button>
        )}
      </div>
      {team.crew.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {team.crew.map((w) => (
            <li
              key={w.id}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary-subtle px-2.5 py-0.5 text-xs font-medium text-primary-on-subtle"
            >
              <WorkerIcon className="size-3.5" aria-hidden />
              {w.workerName} · {t(`pay.${w.payMode}`)}
              {w.rate !== undefined && ` · ${formatAmount(w.rate, locale)}`}
              {canManage && (
                <button
                  type="button"
                  aria-label={t('crewDetach', { name: w.workerName })}
                  onClick={() => {
                    // A refusal of an earlier try is not this one's.
                    changes.detachWorker.reset();
                    setRemoving({ id: w.id, name: w.workerName });
                  }}
                >
                  <CloseIcon className="size-3.5" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        tone="danger"
        title={t('removeTitle', { name: removing?.name ?? '' })}
        description={
          <>
            {t('removeCrewDescription', { name: removing?.name ?? '' })}
            {changes.detachWorker.isError && <Alert tone="danger">{t('saveError')}</Alert>}
          </>
        }
        confirmLabel={t('removeConfirm')}
        cancelLabel={t('cancel')}
        pending={changes.detachWorker.isPending}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && changes.detachWorker.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </section>
  );
}

/** Who and what works on each task of a phase, and on the worksite itself — and putting them there. */
export function TaskTeam({ worksite }: { worksite: IMyWorksite }) {
  const t = useTranslations('myWorksites');
  const plan = usePlan(worksite.id);
  const team = useTaskTeam(worksite.id);
  const [phaseIndex, setPhaseIndex] = useState(() => currentPhaseIndex(worksite));
  // A task, or the worksite itself: which the dialog puts someone on.
  const [assigning, setAssigning] = useState<IWorksiteTask | 'worksite' | null>(null);
  const toast = useToast();

  if (plan.isPending || team.isPending) {
    return <Skeleton className="h-40 w-full" />;
  }
  const phases = plan.data?.tasks ?? [];
  const crew = team.data && (
    <Crew worksiteId={worksite.id} team={team.data} onAttach={() => setAssigning('worksite')} />
  );
  const dialog = assigning && (
    <AssignDialog
      worksiteId={worksite.id}
      task={assigning === 'worksite' ? null : assigning}
      onClose={() => setAssigning(null)}
      onDone={(message) => {
        setAssigning(null);
        toast(message);
      }}
    />
  );
  if (phases.length === 0) {
    return (
      <div className="flex flex-col gap-section">
        {crew}
        <EmptyState
          title={t('noPlanTitle')}
          description={t('noPlanDescription')}
          action={<ButtonLink href="/planning">{t('openPlanning')}</ButtonLink>}
        />
        {dialog}
      </div>
    );
  }
  const phase = phases[Math.min(phaseIndex, phases.length - 1)];
  const rows = (phase?.children ?? []).flatMap((task) => [
    { task, depth: 0 },
    ...task.children
      .filter((child) => child.level === PlanNodeLevel.SUBTASK)
      .map((child) => ({ task: child, depth: 1 })),
  ]);

  return (
    <div className="flex flex-col gap-section">
      {crew}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-60 flex-1 sm:max-w-sm">
          <Select
            label={t('phase')}
            options={phases.map((p, index) => ({ value: String(index), label: p.label }))}
            value={String(phaseIndex)}
            onChange={(event) => setPhaseIndex(Number(event.target.value))}
          />
        </div>
        <p className="text-sm text-fg-muted">{t('tasksHint')}</p>
      </div>
      {team.data && (
        <ul>
          {rows.map(({ task, depth }) => (
            <TaskRow
              key={task.id}
              worksiteId={worksite.id}
              task={task}
              depth={depth}
              team={team.data}
              onAssign={setAssigning}
            />
          ))}
        </ul>
      )}
      {dialog}
    </div>
  );
}
