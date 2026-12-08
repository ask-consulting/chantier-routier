import { ApiError, CONTROL_ERRORS, PLAN_EDIT_ERRORS, PROGRESS_ERRORS, TASK_PATH_SEPARATOR } from '@chantia/shared';
import type { ITaskMeasureFigures } from '@chantia/shared';
import { measuredByQuantities, type PlanLine } from '@/features/planning/model/planning';

/** A lowest line of the plan, as the progress screen shows it: named with those above it. */
export interface ProgressLine {
  id: string;
  label: string;
  progress: number;
  isControl: boolean;
  /** Its progress comes from the quantities recorded: shown, never entered by hand. */
  fromQuantities: boolean;
  /** What its quantities say, done over planned: read only — the task's own quantity (docs/27) or its items in one unit; null otherwise. */
  measure: ITaskMeasureFigures | null;
  /** A control line's latest check; null while none was made. From the phone, only its result and day. */
  lastCheck: NonNullable<PlanLine['lastCheck']> | null;
  /** Where its progress comes from (docs/27); absent from an API that does not say it yet. */
  progressBy?: PlanLine['progressBy'];
  completionId: string | null;
  doneAt: string | null;
  /** Online only; `null` with a `doneAt`: taken over from before. */
  doneByLabel?: string | null;
}

/** The plan's lowest lines, in its order: only they take a progress entered by hand. */
export function progressLines(tasks: readonly PlanLine[], above: readonly string[] = []): ProgressLine[] {
  return tasks.flatMap((task) => {
    const path = [...above, task.label];
    if (task.children.length > 0) {
      return progressLines(task.children, path);
    }
    return [
      {
        id: task.id,
        label: path.join(TASK_PATH_SEPARATOR),
        progress: task.progress,
        isControl: task.isControl,
        fromQuantities: measuredByQuantities(task),
        measure: task.measure ? { planned: task.measure.planned, done: task.measure.done, unit: task.measure.unit } : null,
        lastCheck: task.lastCheck ?? null,
        ...(task.progressBy === undefined ? {} : { progressBy: task.progressBy }),
        completionId: task.completionId ?? null,
        doneAt: task.doneAt ?? null,
        ...(task.doneByLabel === undefined ? {} : { doneByLabel: task.doneByLabel }),
      },
    ];
  });
}

/** A step of the screen's buttons, kept within 0–100. */
export const stepped = (value: number, step: number) => Math.min(100, Math.max(0, value + step));

/** Why a progress was refused, as a key under `progress.errors` — never the API's own words. */
export function progressError(error: unknown): 'fromQuantities' | 'fromChildren' | 'controlByCheck' | 'progressChanged' | 'manualRemoved' | 'notYours' | 'failed' {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (codes.includes('form.errors.progressFromQuantities')) {
    return 'fromQuantities';
  }
  if (codes.includes('form.errors.taskProgressFromChildren')) {
    return 'fromChildren';
  }
  // A control line, set by its checks: the screen never offers it — a plan read before it became one.
  if (codes.includes(PROGRESS_ERRORS.controlByCheck)) {
    return 'controlByCheck';
  }
  // Changed elsewhere since it was read: nothing written; the screen reads the plan again.
  if (codes.includes(PROGRESS_ERRORS.progressChanged)) {
    return 'progressChanged';
  }
  // 410: a percentage no longer entered by hand (docs/27) — a done box lowered, or every one after step 4.
  // Final, nothing written: never « no answer », which would have the person try again.
  if (codes.includes(PROGRESS_ERRORS.manualRemoved) || error.status === 410) {
    return 'manualRemoved';
  }
  return error.status === 403 || error.status === 404 ? 'notYours' : 'failed';
}

/**
 * Why a reopening was refused, as a key under `progress.reopenErrors`.
 * « No answer » only without one, or for a server error: any other refusal is
 * said as one, never as « perhaps ».
 */
export function reopenError(error: unknown): 'changed' | 'alreadyReopened' | 'worksiteCompleted' | 'reasonRequired' | 'reasonTooLong' | 'notYours' | 'refused' | 'failed' {
  if (!(error instanceof ApiError) || error.status >= 500) {
    return 'failed';
  }
  const fields = error.fields ?? [];
  const codes = fields.map((field) => field.code);
  // Changed by someone else since it was read: nothing written; the screen reads the plan again.
  const changed = fields.find((field) => field.code === PROGRESS_ERRORS.doneChanged);
  if (changed) {
    return changed.params?.kind === 'reopened' ? 'alreadyReopened' : 'changed';
  }
  if (codes.includes(PROGRESS_ERRORS.notDone)) {
    return 'alreadyReopened';
  }
  if (codes.includes(PLAN_EDIT_ERRORS.worksiteCompleted)) {
    return 'worksiteCompleted';
  }
  if (codes.includes(PROGRESS_ERRORS.reasonRequired)) {
    return 'reasonRequired';
  }
  if (codes.includes(PROGRESS_ERRORS.reasonTooLong)) {
    return 'reasonTooLong';
  }
  return error.status === 403 || error.status === 404 ? 'notYours' : 'refused';
}

/**
 * Why a check was refused, as a key under `controls.errors`. The API answers
 * a known key first: a photo refused means nothing was taken under this key —
 * the photos go again; a key taken means the check starts again under a new one.
 */
export function controlError(error: unknown): 'photos' | 'clientIdTaken' | 'notAControl' | 'taskHasChildren' | 'notYours' | 'invalid' | 'failed' {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  const codes = (error.fields ?? []).map((field) => field.code);
  if (codes.includes(CONTROL_ERRORS.photoGone) || codes.includes(CONTROL_ERRORS.photoTaken)) {
    return 'photos';
  }
  if (codes.includes(CONTROL_ERRORS.clientIdTaken)) {
    return 'clientIdTaken';
  }
  if (codes.includes(CONTROL_ERRORS.notAControl)) {
    return 'notAControl';
  }
  // Lines added under it since the check was made (offline): nothing written, never sent again.
  if (codes.includes(PLAN_EDIT_ERRORS.taskHasChildren)) {
    return 'taskHasChildren';
  }
  if (error.status === 403 || error.status === 404) {
    return 'notYours';
  }
  return error.status === 400 ? 'invalid' : 'failed';
}
