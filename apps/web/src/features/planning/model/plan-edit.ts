import { ApiError } from '@/shared/api/http-client';

/**
 * The planning editor (docs/22): adding, renaming and deleting a line, served
 * by the API since #338 and #345. Kept as a switch: should the editor misbehave
 * on a worksite, one commit puts it back to `false` and hides every edit button,
 * the chart and the restart untouched.
 */
export const PLAN_EDIT_READY = true as boolean;

/**
 * Which message says why the API refused an edit, under `planning.editErrors`.
 * `changed`: what the screen built no longer fits the planning — another
 * person edited it meanwhile; the planning is read again.
 */
export function editErrorKey(error: unknown): 'label' | 'taskInUse' | 'hasRecords' | 'completed' | 'gone' | 'changed' | 'failed' {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  // Deleted meanwhile — the line, or the one it was added under.
  if (error.status === 404) {
    return 'gone';
  }
  const field = error.fields?.[0];
  // The DTO's own refusals come as `form.errors.label.<rule>`: any of them on the label says the same.
  if (field?.field === 'label') {
    return 'label';
  }
  switch (field?.code) {
    case 'form.errors.taskInUse':
      return 'taskInUse';
    case 'form.errors.taskHasRecords':
      return 'hasRecords';
    case 'form.errors.worksiteCompleted':
      return 'completed';
    case 'form.errors.taskTooDeep':
    case 'form.errors.afterNotSibling':
      return 'changed';
    default:
      return 'failed';
  }
}

/** How many lines a deletion takes under the line itself — counted on the tree already read; the API says nothing more. */
export function linesBelow(task: { children: readonly { children: readonly unknown[] }[] }): number {
  return task.children.reduce((sum, child) => sum + 1 + linesBelow(child as typeof task), 0);
}
