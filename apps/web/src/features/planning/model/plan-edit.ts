import { ApiError } from '@/shared/api/http-client';

/**
 * Adding and renaming a line need `POST /worksites/:id/plan/tasks` and `label`
 * on `PATCH /worksite-tasks/:id`, served once the back's planning edit is
 * merged (docs/22). Until then the buttons would fail on develop, which also
 * carries the public demo: they are not shown.
 *
 * Retirée par la PR qui suit la fusion des routes du back, avec ses tests.
 */
export const PLAN_EDIT_READY = false as boolean;

/**
 * Which message says why the API refused an edit, under `planning.editErrors`.
 * `changed`: what the screen built no longer fits the planning — another
 * person edited it meanwhile; the planning is read again.
 */
export function editErrorKey(error: unknown): 'label' | 'taskInUse' | 'completed' | 'changed' | 'failed' {
  if (!(error instanceof ApiError)) {
    return 'failed';
  }
  if (error.status === 404) {
    return 'changed';
  }
  const field = error.fields?.[0];
  switch (field?.code) {
    case 'form.errors.taskInUse':
      return 'taskInUse';
    case 'form.errors.worksiteCompleted':
      return 'completed';
    case 'form.errors.taskTooDeep':
    case 'form.errors.afterNotSibling':
      return 'changed';
    case 'form.errors.invalid':
      return field.field === 'label' ? 'label' : 'failed';
    default:
      return 'failed';
  }
}
